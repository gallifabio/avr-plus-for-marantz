import { DOCUMENT, DestroyRef, Injectable, computed, effect, inject, signal, untracked } from '@angular/core';
import { Capacitor } from '@capacitor/core';
import { Subject, firstValueFrom, race, take, timer } from 'rxjs';
import {
  AvrState,
  CHANNEL_MAX_DB,
  CHANNEL_MIN_DB,
  SIGNAL_QUERIES,
  SOURCES,
  STATUS_QUERIES,
  SoundVariant,
  VOLUME_MIN_DB,
  channelsFromSpeakers,
  clamp,
  cmdChannelLevel,
  dbToLevel,
  dbToVolume,
  encodeHalfStep,
  initialState,
  parseLine,
  volumeCeiling,
  volumeUpAction,
} from './protocol';
import { SettingsService } from './settings.service';
import { NativeTcpTransport } from './transport/native-tcp.transport';
import { AvrTransport } from './transport/transport';
import { WsProxyTransport } from './transport/ws-proxy.transport';

/** Minimum gap between two commands: the receiver drops commands sent too fast. */
const COMMAND_GAP_MS = 120;
/** Watchdog timing (see checkAlive). */
const WATCHDOG_TICK_MS = 3000;
const IDLE_PROBE_MS = 45000;
const PROBE_TIMEOUT_MS = 6000;
/** Unlock: gap between MVUP and MVDOWN, then wait for the receiver to reset the stale socket. */
const UNLOCK_GAP_MS = 400;
/** Preset apply: max wait for the receiver's CVEND after each channel, then a short pause. */
const CV_ANSWER_TIMEOUT_MS = 1500;
const CV_STEP_PAUSE_MS = 150;
/** How long a sent channel level wins over stale values in the receiver's answers. */
const PENDING_WRITE_MS = 2500;
/** Signal information poll interval while the receiver is on. */
const SIGNAL_POLL_MS = 15000;
const UNLOCK_SETTLE_MS = 1500;

const delay = (ms: number) => new Promise((r) => setTimeout(r, ms));

@Injectable({ providedIn: 'root' })
export class AvrService {
  private readonly settings = inject(SettingsService);
  private readonly document = inject(DOCUMENT);

  readonly transport: AvrTransport = Capacitor.isNativePlatform() ? new NativeTcpTransport() : new WsProxyTransport();
  readonly status = this.transport.status;
  readonly lastError = this.transport.lastError;
  /** True after 3 failed connection attempts: the user must retry manually. */
  readonly gaveUp = this.transport.gaveUp;
  readonly connected = computed(() => this.status() === 'connected');

  private readonly _state = signal<AvrState>(initialState());
  readonly state = this._state.asReadonly();

  readonly isOn = computed(() => this._state().power === 'ON' && this._state().zoneOn !== false);

  /** Highest volume the app will set (user limit from Settings, capped by the receiver maximum). */
  readonly volumeCeiling = computed(() => volumeCeiling(this.settings.volumeLimitDb(), this._state().volumeMaxDb));

  /** Channels available with the current speaker configuration. */
  readonly channels = computed(() => channelsFromSpeakers(this._state().speakers));

  /** Sources visible in the source picker (deleted ones hidden, renamed ones relabelled). */
  readonly sources = computed(() => {
    const s = this._state();
    return SOURCES.filter((src) => !s.hiddenSources.includes(src.code)).map((src) => ({
      ...src,
      label: s.sourceNames[src.code] ?? src.label,
    }));
  });

  /** True after the user pressed "Disconnect": no automatic (re)connection until "Connect". */
  readonly manuallyDisconnected = signal(false);
  /** True while the Android app is in the background (connection released on purpose). */
  private suspended = false;

  /** The receiver is "busy": it refuses connections while another client holds its only Telnet slot. */
  readonly busy = computed(() => this.status() === 'error' && /refused/i.test(this.lastError() ?? ''));

  private queue: string[] = [];
  private draining = false;
  private pendingCv = new Set<string>();
  private readonly cvEnd$ = new Subject<void>();
  /** Channel levels just sent and not yet confirmed by the receiver (see onLine). */
  private readonly pendingCvWrites = new Map<string, { db: number; until: number }>();
  private cvRefreshTimer: ReturnType<typeof setTimeout> | undefined;

  /* Watchdog: detects connections that are open but no longer answered by the receiver. */
  private lastLineAt = 0;
  private probeAt = 0;
  private lastSignalPollAt = 0;

  constructor() {
    const sub1 = this.transport.lines$.subscribe((line) => this.onLine(line));
    const sub2 = this.transport.connected$.subscribe(() => {
      this.queue = [];
      this.lastLineAt = 0;
      this.probeAt = Date.now(); // the status queries below act as the first probe
      this.refresh();
    });

    // (Re)connect whenever the configured receiver changes.
    effect(() => {
      this.settings.connection();
      untracked(() => {
        this._state.set(initialState());
        this.applyConnection();
      });
    });

    const onVisible = () => {
      // Retry when the page comes back, unless the user has to retry manually (gave up).
      if (this.document.visibilityState === 'visible' && !this.suspended && !this.transport.gaveUp()) {
        this.transport.retryNow();
      }
    };
    // Browser tab / window being closed: release the receiver's only Telnet slot right away.
    const onPageHide = () => this.transport.disconnect();
    // Page restored from the back/forward cache after pagehide: connect again.
    const onPageShow = (ev: PageTransitionEvent) => ev.persisted && this.applyConnection();
    this.document.addEventListener('visibilitychange', onVisible);
    this.document.defaultView?.addEventListener('pagehide', onPageHide);
    this.document.defaultView?.addEventListener('pageshow', onPageShow);

    const watchdog = setInterval(() => this.checkAlive(), WATCHDOG_TICK_MS);
    const lifecycle = this.watchAppLifecycle();

    inject(DestroyRef).onDestroy(() => {
      sub1.unsubscribe();
      sub2.unsubscribe();
      clearInterval(watchdog);
      void lifecycle.then((remove) => remove());
      this.document.removeEventListener('visibilitychange', onVisible);
      this.document.defaultView?.removeEventListener('pagehide', onPageHide);
      this.document.defaultView?.removeEventListener('pageshow', onPageShow);
      this.transport.disconnect();
    });
  }

  /* ---------------------------------------------------------------- */
  /* Connection control                                                */
  /* ---------------------------------------------------------------- */

  /** Close the connection and stay disconnected until connect() is called. */
  disconnect(): void {
    this.manuallyDisconnected.set(true);
    this.applyConnection();
  }

  /** Connect (again) to the configured receiver. */
  connect(): void {
    this.manuallyDisconnected.set(false);
    this.applyConnection();
  }

  /** True while an unlock attempt is running. */
  readonly unlocking = signal(false);

  /**
   * Try to free the receiver's Telnet slot when it is held by a connection that is no longer
   * alive (e.g. an app that was killed). Through the HTTP interface, which works while the
   * Telnet slot is taken, the volume is nudged by 0.5 dB and straight back: the receiver then
   * pushes the change to the Telnet client; if that client is gone, its device answers with a
   * TCP reset and the receiver frees the slot. A live client is not affected (it just sees the
   * volume change). Then reconnect immediately.
   * Down first, then up: the volume never goes above its current level (volume limit safe).
   */
  async unlock(): Promise<void> {
    const { host } = this.settings.connection();
    if (!host || this.unlocking()) return;
    this.unlocking.set(true);
    try {
      await this.transport.httpCommand(host, 'MVDOWN');
      await delay(UNLOCK_GAP_MS);
      await this.transport.httpCommand(host, 'MVUP');
      await delay(UNLOCK_SETTLE_MS);
      this.connect();
    } finally {
      this.unlocking.set(false);
    }
  }

  /** Open or close the transport according to settings, manual disconnect and app state. */
  private applyConnection(): void {
    const { host, port } = this.settings.connection();
    this.queue = [];
    if (host && !this.manuallyDisconnected() && !this.suspended) {
      this.transport.connect(host, port); // always a fresh connection
    } else {
      this.transport.disconnect();
    }
  }

  /**
   * Android: release the connection when the app goes to the background (and therefore also
   * before it is closed or killed from the recent apps list), reconnect when it comes back.
   * The receiver accepts a single Telnet client, so a connection left open would lock out
   * every other client, including this app after a restart.
   */
  private async watchAppLifecycle(): Promise<() => void> {
    if (!Capacitor.isNativePlatform()) return () => undefined;
    const { App } = await import('@capacitor/app');
    const handles = await Promise.all([
      App.addListener('pause', () => {
        this.suspended = true;
        this.applyConnection();
      }),
      App.addListener('resume', () => {
        this.suspended = false;
        this.applyConnection();
      }),
    ]);
    return () => handles.forEach((h) => void h.remove());
  }

  /**
   * A TCP connection can stay "open" after the receiver stopped answering (power loss, Wi-Fi
   * drop). After a quiet period send a cheap query; if nothing comes back, reconnect.
   */
  private checkAlive(): void {
    if (this.status() !== 'connected') return;
    const now = Date.now();
    // The receiver does not always push signal changes (e.g. playback started on the same
    // input): poll the signal information while it is on.
    if (this.isOn() && now - this.lastSignalPollAt > SIGNAL_POLL_MS) {
      this.lastSignalPollAt = now;
      this.send(SIGNAL_QUERIES);
    }
    const waitingProbe = this.probeAt > 0 && this.lastLineAt < this.probeAt;
    if (waitingProbe) {
      if (now - this.probeAt > PROBE_TIMEOUT_MS) {
        this.probeAt = 0;
        this.applyConnection();
      }
    } else if (now - this.lastLineAt > IDLE_PROBE_MS) {
      this.probeAt = now;
      this.send('PW?');
    }
  }

  /* ---------------------------------------------------------------- */
  /* Low level                                                         */
  /* ---------------------------------------------------------------- */

  /** Queue raw commands; an optional optimistic patch updates the UI immediately. */
  send(commands: string | string[], patch?: Partial<AvrState>): void {
    if (patch) this._state.update((s) => ({ ...s, ...patch }));
    this.queue.push(...(Array.isArray(commands) ? commands : [commands]));
    void this.drain();
  }

  /** Ask the receiver for its complete status. */
  refresh(): void {
    this.pendingCv.clear();
    this.send(STATUS_QUERIES);
  }

  private async drain(): Promise<void> {
    if (this.draining) return;
    this.draining = true;
    try {
      while (this.queue.length) {
        const cmd = this.queue.shift()!;
        this.transport.send(cmd);
        await new Promise((r) => setTimeout(r, COMMAND_GAP_MS));
      }
    } finally {
      this.draining = false;
    }
  }

  private onLine(line: string): void {
    this.lastLineAt = Date.now();
    const result = parseLine(line, this._state());
    if (!result) return;
    const patch = { ...result.patch };

    if (result.cvChannel) {
      // The receiver answers every CV command with the full channel list, which may still carry
      // the old value of a channel the user is changing right now: keep the value we sent
      // until the receiver confirms it (or the write expires).
      const code = result.cvChannel;
      const pending = this.pendingCvWrites.get(code);
      if (pending) {
        const reported = patch.channelLevels?.[code];
        if (reported === pending.db || Date.now() > pending.until) {
          this.pendingCvWrites.delete(code);
        } else {
          patch.channelLevels = { ...this._state().channelLevels, [code]: pending.db };
        }
      }
      this.pendingCv.add(result.cvChannel);
      const active = this._state().activeChannels;
      if (!active.includes(result.cvChannel)) patch.activeChannels = [...active, result.cvChannel];
    }
    if (result.cvEnd) {
      patch.activeChannels = [...this.pendingCv];
      queueMicrotask(() => this.cvEnd$.next());
      this.pendingCv.clear();
    }

    const sourceChanged = patch.source !== undefined && patch.source !== this._state().source;
    this._state.update((s) => ({ ...s, ...patch }));

    // Active channels and input signal information depend on the sound mode and the input:
    // re-read them once the receiver has settled after a change.
    if (result.soundModeChanged || sourceChanged) {
      clearTimeout(this.cvRefreshTimer);
      this.cvRefreshTimer = setTimeout(() => {
        this.pendingCv.clear();
        this.send(['CV?', ...SIGNAL_QUERIES]);
      }, 1500);
    }
  }

  /* ---------------------------------------------------------------- */
  /* Main zone                                                         */
  /* ---------------------------------------------------------------- */

  setPower(on: boolean): void {
    this.send(on ? 'PWON' : 'PWSTANDBY', { power: on ? 'ON' : 'STANDBY', zoneOn: on });
    if (on) setTimeout(() => this.refresh(), 3000);
  }

  setVolume(db: number): void {
    const value = clamp(db, VOLUME_MIN_DB, this.volumeCeiling());
    this.send(`MV${encodeHalfStep(dbToVolume(value))}`, { volumeDb: value });
  }

  volumeStep(up: boolean): void {
    if (!up) {
      this.send('MVDOWN');
      return;
    }
    // Never step past the user limit (also when the current volume is unknown).
    const action = volumeUpAction(this._state().volumeDb, this.volumeCeiling());
    if (action === 'step') this.send('MVUP');
    else if (action !== null) this.setVolume(action);
  }

  setMute(mute: boolean): void {
    this.send(mute ? 'MUON' : 'MUOFF', { mute });
  }

  selectSource(code: string): void {
    this.send(`SI${code}`, { source: code });
  }

  /* ---------------------------------------------------------------- */
  /* Sound                                                             */
  /* ---------------------------------------------------------------- */

  selectSoundVariant(variant: SoundVariant): void {
    this.send(variant.commands, variant.psMode ? { surroundMode: variant.psMode } : undefined);
    // Some receivers do not echo PSMODE: ask explicitly once the mode is applied.
    setTimeout(() => this.send(['MS?', 'PSMODE: ?']), 1200);
  }

  setMultEq(mode: string) { this.send(`PSMULTEQ:${mode}`, { multEq: mode }); }
  setDynamicEq(on: boolean) { this.send(`PSDYNEQ ${on ? 'ON' : 'OFF'}`, { dynamicEq: on }); }
  setRefLevel(level: string) { this.send(`PSREFLEV ${level}`, { refLevel: level }); }
  setDynamicVolume(mode: string) { this.send(`PSDYNVOL ${mode}`, { dynamicVolume: mode }); }
  setCinemaEq(on: boolean) { this.send(`PSCINEMA EQ.${on ? 'ON' : 'OFF'}`, { cinemaEq: on }); }
  setMdax(mode: string) { this.send(`PSMDAX ${mode}`, { mdax: mode }); }
  setDrc(mode: string) { this.send(`PSDRC ${mode}`, { drc: mode }); }

  setLfe(db: number) {
    const att = clamp(Math.round(-db), 0, 10);
    this.send(`PSLFE ${String(att).padStart(2, '0')}`, { lfeDb: -att });
  }

  setToneControl(on: boolean) { this.send(`PSTONE CTRL ${on ? 'ON' : 'OFF'}`, { toneControl: on }); }

  setBass(db: number) {
    const v = clamp(Math.round(db), -6, 6);
    this.send(`PSBAS ${encodeHalfStep(dbToLevel(v))}`, { bassDb: v });
  }

  setTreble(db: number) {
    const v = clamp(Math.round(db), -6, 6);
    this.send(`PSTRE ${encodeHalfStep(dbToLevel(v))}`, { trebleDb: v });
  }

  setDialogLevelOn(on: boolean) { this.send(`PSDIL ${on ? 'ON' : 'OFF'}`, { dialogLevelOn: on }); }
  setDialogLevel(db: number) {
    const v = clamp(db, -12, 12);
    this.send(`PSDIL ${encodeHalfStep(dbToLevel(v))}`, { dialogLevelDb: v });
  }

  setSubLevelOn(on: boolean) { this.send(`PSSWL ${on ? 'ON' : 'OFF'}`, { subLevelOn: on }); }
  setSubLevel(db: number) {
    const v = clamp(db, -12, 12);
    this.send(`PSSWL ${encodeHalfStep(dbToLevel(v))}`, { subLevelDb: v });
  }

  /* ---------------------------------------------------------------- */
  /* Channel levels                                                    */
  /* ---------------------------------------------------------------- */

  setChannelLevel(code: string, db: number): void {
    const v = clamp(db, CHANNEL_MIN_DB, CHANNEL_MAX_DB);
    this.pendingCvWrites.set(code, { db: v, until: Date.now() + PENDING_WRITE_MS });
    this.send(cmdChannelLevel(code, v), { channelLevels: { ...this._state().channelLevels, [code]: v } });
  }

  /** True while a preset or reset is being applied (the UI is blocked meanwhile). */
  readonly applyingLevels = signal(false);

  /**
   * Apply many channel levels (preset or reset), one channel at a time.
   * The receiver answers every CV command with the full channel list (ending with CVEND);
   * sending the next command before that answer arrives makes answers with stale values
   * interleave with new commands. So each command waits for its CVEND (or a timeout), with a
   * short pause, and at the end the levels are read back.
   */
  async applyChannelLevels(levels: Record<string, number>): Promise<void> {
    const entries = Object.entries(levels);
    if (!entries.length || this.applyingLevels()) return;
    this.applyingLevels.set(true);
    try {
      for (const [code, db] of entries) {
        const v = clamp(db, CHANNEL_MIN_DB, CHANNEL_MAX_DB);
        const done = this.waitCvEnd(CV_ANSWER_TIMEOUT_MS);
        this.setChannelLevel(code, v);
        await done;
        await delay(CV_STEP_PAUSE_MS);
      }
      // Read back what the receiver actually holds.
      this.pendingCv.clear();
      const readBack = this.waitCvEnd(CV_ANSWER_TIMEOUT_MS);
      this.send('CV?');
      await readBack;
    } finally {
      this.applyingLevels.set(false);
    }
  }

  resetChannelLevels(): Promise<void> {
    return this.applyChannelLevels(Object.fromEntries(this.channels().map((c) => [c, 0])));
  }

  /** Re-read the channel levels from the receiver (e.g. when the Channels page opens). */
  refreshChannelLevels(): void {
    this.pendingCv.clear();
    this.send('CV?');
  }

  /** Resolves on the next CVEND from the receiver, or after `timeoutMs`. */
  private waitCvEnd(timeoutMs: number): Promise<unknown> {
    return firstValueFrom(race(this.cvEnd$.pipe(take(1)), timer(timeoutMs)));
  }

  /* ---------------------------------------------------------------- */
  /* Setup                                                             */
  /* ---------------------------------------------------------------- */

  setEco(mode: string) { this.send(`ECO${mode}`, { eco: mode }); }
  setDimmer(level: string) { this.send(`DIM ${level}`, { dimmer: level }); }
  setSleep(value: string) { this.send(`SLP${value}`, { sleep: value }); }

  setCrossover(group: string, freq: string) {
    this.send(`SSCFR${group} ${freq}`, { crossover: { ...this._state().crossover, [group]: freq } });
  }

  setLpf(freq: string) { this.send(`SSLFL ${freq}`, { lpf: freq }); }
}
