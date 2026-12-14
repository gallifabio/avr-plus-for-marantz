import { Component, computed, inject, signal, viewChild } from '@angular/core';
import { MatButton, MatIconButton } from '@angular/material/button';
import { MatIcon } from '@angular/material/icon';
import { MatSlider, MatSliderThumb } from '@angular/material/slider';
import { RouterLink } from '@angular/router';
import { AvrService } from '../core/avr.service';
import { I18nService, TranslatePipe } from '../core/i18n/i18n';
import { SettingsService } from '../core/settings.service';
import { SOUND_CATEGORIES, channelLayout, describeSignal, isNoSignal, sampleRateLabel, soundFamily } from '../core/protocol';
import { DbPipe } from '../shared/db.pipe';
import { SliderGuard } from '../shared/slider-guard';

@Component({
  selector: 'app-home',
  imports: [MatButton, MatIconButton, MatIcon, MatSlider, MatSliderThumb, RouterLink, TranslatePipe, DbPipe, SliderGuard],
  template: `
    <div class="page grid">
      @if (avr.connected() && !avr.isOn()) {
        <section class="card power-card span-all">
          <mat-icon class="big">power_settings_new</mat-icon>
          <span>{{ 'home.offHint' | t }}</span>
          <button matButton="filled" (click)="avr.setPower(true)">
            <mat-icon>power_settings_new</mat-icon>{{ 'home.power' | t }}
          </button>
        </section>
      }

      <section class="card volume-card">
        <h2>{{ 'home.volume' | t }}</h2>
        <div class="volume-display" [class.muted]="s().mute">
          @if (s().mute) {
            <mat-icon>volume_off</mat-icon>
          }
          <span class="vol">{{ shownVolume() | db }}</span>
        </div>
        <div class="volume-controls">
          <button matIconButton (click)="avr.volumeStep(false)" [disabled]="!ready()" aria-label="Volume down">
            <mat-icon>remove</mat-icon>
          </button>
          <mat-slider appSliderGuard #guard="sliderGuard" min="-80" [max]="avr.volumeCeiling()" step="0.5" [disabled]="!ready()">
            <input
              matSliderThumb
              [value]="s().volumeDb ?? -80"
              (input)="onVolumeInput($event, guard)"
              (valueChange)="onVolumeChange($event, guard)"
              aria-label="Volume"
            />
          </mat-slider>
          <button
            matIconButton
            (click)="avr.volumeStep(true)"
            [disabled]="!ready() || atLimit()"
            aria-label="Volume up"
          >
            <mat-icon>add</mat-icon>
          </button>
        </div>
        @if (limit() !== null) {
          <a class="limit" routerLink="/settings">
            <mat-icon inline>shield</mat-icon>
            {{ 'home.volumeLimit' | t: { value: (avr.volumeCeiling() | db) } }}
          </a>
        }
        <button
          [matButton]="s().mute ? 'filled' : 'tonal'"
          class="mute"
          (click)="avr.setMute(!s().mute)"
          [disabled]="!ready()"
        >
          <mat-icon>{{ s().mute ? 'volume_up' : 'volume_off' }}</mat-icon>
          {{ (s().mute ? 'home.unmute' : 'home.mute') | t }}
        </button>
      </section>

      <section class="card">
        <h2>{{ 'home.soundMode' | t }}</h2>
        <a class="mode-link" routerLink="/sound">
          <mat-icon>{{ modeIcon() }}</mat-icon>
          <span class="mode">{{ s().soundMode ?? ('common.unknown' | t) }}</span>
          @if (s().surroundMode) {
            <span class="sub">{{ s().surroundMode }}</span>
          }
          <mat-icon class="chev">chevron_right</mat-icon>
        </a>
        <div class="quick">
          @for (cat of categories; track cat.key) {
            <button matButton="outlined" (click)="avr.selectSoundVariant(cat.variants[0])" [disabled]="!ready()">
              <mat-icon>{{ cat.icon }}</mat-icon>{{ 'sound.cat.' + cat.key | t }}
            </button>
          }
        </div>
      </section>

      <section class="card">
        <h2>{{ 'signal.title' | t }}</h2>
        @if (ready() && signalInfo(); as sig) {
          <div class="signal-main">
            <mat-icon>graphic_eq</mat-icon>
            <span class="sig-format">{{ sig.label }}</span>
            @if (layout() && !noSignal()) {
              <span class="sig-layout">{{ layout() }}</span>
            }
          </div>
          @if (sig.probable) {
            <p class="hint">{{ 'signal.probable' | t }}</p>
          }
          <dl class="signal-grid">
            <dt>{{ 'signal.input' | t }}</dt>
            <dd>{{ inputLabel() }}</dd>
            <dt>{{ 'signal.sampleRate' | t }}</dt>
            <dd>{{ noSignal() ? '—' : (rate() ?? ('common.unknown' | t)) }}</dd>
            <dt>{{ 'signal.channels' | t }}</dt>
            <dd>{{ noSignal() ? '—' : (s().signalChannels ?? ('common.unknown' | t)) }}</dd>
            <dt>{{ 'signal.decoder' | t }}</dt>
            <dd>{{ s().soundMode ?? ('common.unknown' | t) }}</dd>
          </dl>
        } @else {
          <p class="hint">{{ 'signal.none' | t }}</p>
        }
      </section>

      <section class="card span-all">
        <h2>{{ 'home.source' | t }}</h2>
        <div class="sources">
          @for (src of avr.sources(); track src.code) {
            <button
              class="source"
              [class.active]="src.code === s().source"
              [matButton]="src.code === s().source ? 'filled' : 'tonal'"
              (click)="avr.selectSource(src.code)"
              [disabled]="!ready()"
            >
              <mat-icon>{{ src.icon }}</mat-icon>
              <span>{{ src.label }}</span>
            </button>
          }
        </div>
      </section>
    </div>
  `,
  styles: `
    .power-card { flex-direction: row; align-items: center; flex-wrap: wrap; gap: 16px; }
    .power-card span { flex: 1; min-width: 160px; }
    .big { font-size: 36px; width: 36px; height: 36px; color: var(--mat-sys-outline); }
    .volume-display { display: flex; justify-content: center; align-items: center; gap: 8px; margin: 4px 0 8px; }
    .vol { font: var(--mat-sys-display-medium); font-variant-numeric: tabular-nums; color: var(--mat-sys-primary); }
    .volume-display.muted .vol { color: var(--mat-sys-outline); text-decoration: line-through; }
    .volume-controls { display: flex; align-items: center; }
    .volume-controls mat-slider { flex: 1; min-width: 0; }
    .mute { align-self: center; margin-top: 8px; }
    .limit {
      align-self: center; display: inline-flex; align-items: center; gap: 4px; margin-top: 4px;
      font: var(--mat-sys-label-medium); color: var(--mat-sys-on-surface-variant); text-decoration: none;
    }
    .mode-link {
      display: flex; align-items: center; gap: 12px; padding: 12px 16px; border-radius: 16px;
      background: var(--mat-sys-surface-container-high); color: inherit; text-decoration: none;
    }
    .mode { font: var(--mat-sys-title-medium); }
    .sub { font: var(--mat-sys-label-medium); color: var(--mat-sys-on-surface-variant); }
    .chev { margin-left: auto; }
    .quick { display: grid; grid-template-columns: repeat(2, 1fr); gap: 8px; margin-top: 12px; }
    .sources { display: grid; grid-template-columns: repeat(auto-fill, minmax(140px, 1fr)); gap: 8px; }
    .source { height: 56px; justify-content: flex-start; border-radius: 16px; }
    .source span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .signal-main {
      display: flex; align-items: center; gap: 12px; padding: 12px 16px; border-radius: 16px;
      background: var(--mat-sys-primary-container); color: var(--mat-sys-on-primary-container);
    }
    .sig-format { font: var(--mat-sys-title-medium); }
    .sig-layout {
      margin-left: auto; padding: 2px 10px; border-radius: 8px; font: var(--mat-sys-label-large);
      background: var(--mat-sys-surface); color: var(--mat-sys-on-surface);
    }
    .signal-grid { display: grid; grid-template-columns: auto 1fr; gap: 6px 16px; margin: 12px 4px 0; }
    .signal-grid dt { font: var(--mat-sys-label-large); color: var(--mat-sys-on-surface-variant); }
    .signal-grid dd { margin: 0; font: var(--mat-sys-body-medium); text-align: right; }
  `,
})
export class HomePage {
  protected readonly avr = inject(AvrService);
  private readonly i18n = inject(I18nService);
  protected readonly s = this.avr.state;
  protected readonly categories = SOUND_CATEGORIES;
  protected readonly ready = computed(() => this.avr.connected() && this.avr.isOn());

  protected readonly limit = inject(SettingsService).volumeLimitDb;
  protected readonly atLimit = computed(() => (this.s().volumeDb ?? -Infinity) >= this.avr.volumeCeiling());

  /** Input signal information (audio only: the receiver does not report video details). */
  protected readonly noSignal = computed(() => isNoSignal(this.s().sampleRate));
  protected readonly signalInfo = computed(() =>
    this.noSignal() ? { label: this.i18n.t('signal.noAudio'), probable: false } : describeSignal(this.s().signalCode),
  );
  protected readonly layout = computed(() => channelLayout(this.s().signalChannels));
  protected readonly rate = computed(() => sampleRateLabel(this.s().sampleRate));
  /** "Blu-ray · HDMI", "TV Audio · ARC" */
  protected readonly inputLabel = computed(() => {
    const { source, inputMode } = this.s();
    const name = this.avr.sources().find((src) => src.code === source)?.label ?? source ?? '—';
    return inputMode ? `${name} · ${inputMode}` : name;
  });

  protected readonly dragVolume = signal<number | null>(null);
  private readonly volumeThumb = viewChild.required(MatSliderThumb);

  protected onVolumeInput(ev: Event, guard: SliderGuard): void {
    if (guard.preview()) this.dragVolume.set((ev.target as HTMLInputElement).valueAsNumber);
  }

  /** Commit only deliberate gestures: scrolling the page over the slider must never change the volume. */
  protected onVolumeChange(value: number, guard: SliderGuard): void {
    this.dragVolume.set(null);
    if (guard.accept()) {
      this.avr.setVolume(value);
    } else {
      this.volumeThumb().value = this.s().volumeDb ?? -80;
    }
  }
  protected readonly shownVolume = computed(() => this.dragVolume() ?? this.s().volumeDb);

  protected readonly modeIcon = computed(() => {
    const fam = soundFamily(this.s().soundMode ?? '');
    return fam === 'STEREO' ? 'speaker' : fam === 'DIRECT' || fam === 'PURE' ? 'graphic_eq' : 'surround_sound';
  });
}
