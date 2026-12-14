import { signal } from '@angular/core';
import { PluginListenerHandle, registerPlugin } from '@capacitor/core';
import { Subject } from 'rxjs';
import { AvrTransport, ConnectionStatus, RetryPolicy } from './transport';

/** Native plugin implemented in android/app/src/main/java/.../TelnetPlugin.java */
interface TelnetPlugin {
  connect(options: { host: string; port: number; timeoutMs?: number }): Promise<void>;
  send(options: { data: string }): Promise<void>;
  disconnect(): Promise<void>;
  httpCommand(options: { host: string; command: string; port?: number }): Promise<{ status: number }>;
  addListener(event: 'line', cb: (ev: { line: string }) => void): Promise<PluginListenerHandle>;
  addListener(event: 'closed', cb: (ev: { error?: string }) => void): Promise<PluginListenerHandle>;
}

const Telnet = registerPlugin<TelnetPlugin>('Telnet');

/**
 * Android transport: direct TCP connection from the device to the receiver,
 * no proxy and no CORS involved.
 */
export class NativeTcpTransport implements AvrTransport {
  readonly kind = 'native' as const;
  readonly status = signal<ConnectionStatus>('idle');
  readonly lastError = signal<string | null>(null);
  readonly gaveUp = signal(false);
  readonly lines$ = new Subject<string>();
  readonly connected$ = new Subject<void>();

  private target: { host: string; port: number } | null = null;
  private readonly retry = new RetryPolicy();
  private retryTimer: ReturnType<typeof setTimeout> | undefined;
  /** Incremented on every connect/disconnect so stale callbacks are ignored */
  private generation = 0;

  constructor() {
    void Telnet.addListener('line', (ev) => this.lines$.next(ev.line));
    void Telnet.addListener('closed', (ev) => {
      if (!this.target) return;
      if (ev.error) this.lastError.set(ev.error);
      this.status.set('error');
      this.scheduleRetry();
    });
  }

  connect(host: string, port: number): void {
    this.disconnect();
    this.target = { host, port };
    this.retry.reset();
    this.gaveUp.set(false);
    void this.open();
  }

  disconnect(): void {
    this.target = null;
    this.generation++;
    clearTimeout(this.retryTimer);
    void Telnet.disconnect().catch(() => undefined);
    this.status.set('idle');
  }

  send(command: string): void {
    if (this.status() === 'connected') {
      void Telnet.send({ data: command }).catch((e) => this.lastError.set(String(e?.message ?? e)));
    }
  }

  async httpCommand(host: string, command: string): Promise<void> {
    const { status } = await Telnet.httpCommand({ host, command });
    if (status < 200 || status >= 300) throw new Error(`HTTP ${status}`);
  }

  retryNow(): void {
    if (this.target && this.status() !== 'connected' && this.status() !== 'connecting') {
      clearTimeout(this.retryTimer);
      this.retry.reset();
      this.gaveUp.set(false);
      void this.open();
    }
  }

  private async open(): Promise<void> {
    if (!this.target) return;
    const gen = ++this.generation;
    this.status.set('connecting');
    try {
      await Telnet.connect({ ...this.target, timeoutMs: 4000 });
      if (gen !== this.generation) return;
      this.retry.reset();
      this.gaveUp.set(false);
      this.lastError.set(null);
      this.status.set('connected');
      this.connected$.next();
    } catch (e: unknown) {
      if (gen !== this.generation) return;
      this.lastError.set(e instanceof Error ? e.message : String(e));
      this.status.set('error');
      this.scheduleRetry();
    }
  }

  private scheduleRetry(): void {
    if (!this.target) return;
    clearTimeout(this.retryTimer);
    const wait = this.retry.fail();
    if (wait === null) {
      this.gaveUp.set(true); // stop: the user retries from the UI
      return;
    }
    this.retryTimer = setTimeout(() => void this.open(), wait);
  }
}
