import { Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButton } from '@angular/material/button';
import { MatButtonToggle, MatButtonToggleGroup } from '@angular/material/button-toggle';
import { MatError, MatFormField, MatHint, MatLabel } from '@angular/material/form-field';
import { MatIcon } from '@angular/material/icon';
import { MatInput } from '@angular/material/input';
import { MatSlideToggle } from '@angular/material/slide-toggle';
import { LevelSlider } from '../shared/level-slider';
import { Router } from '@angular/router';
import { AvrService } from '../core/avr.service';
import { TranslatePipe } from '../core/i18n/i18n';
import { Language, SettingsService, ThemeMode } from '../core/settings.service';

const DEFAULT_VOLUME_LIMIT_DB = -20;

const HOST_RE = /^(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)$|^[a-zA-Z0-9]([a-zA-Z0-9.-]*[a-zA-Z0-9])?$/;

@Component({
  selector: 'app-settings',
  imports: [
    FormsModule, MatFormField, MatLabel, MatHint, MatError, MatInput, MatButton, MatButtonToggleGroup, MatButtonToggle,
    MatIcon, MatSlideToggle, LevelSlider, TranslatePipe,
  ],
  template: `
    <div class="page grid">
      <section class="card">
        <h2>{{ 'settings.connection' | t }}</h2>
        <form (ngSubmit)="save()" class="conn-form">
          <mat-form-field appearance="outline" class="host">
            <mat-label>{{ 'settings.host' | t }}</mat-label>
            <input matInput name="host" inputmode="decimal" placeholder="192.168.1.50" autocomplete="off"
                   [ngModel]="host()" (ngModelChange)="host.set($event.trim())" />
            @if (host() && !validHost()) {
              <mat-error>{{ 'settings.invalidHost' | t }}</mat-error>
            }
          </mat-form-field>
          <mat-form-field appearance="outline" class="port">
            <mat-label>{{ 'settings.port' | t }}</mat-label>
            <input matInput name="port" type="number" min="1" max="65535" [ngModel]="port()" (ngModelChange)="port.set($event)" />
            <mat-hint>{{ 'settings.portHint' | t }}</mat-hint>
          </mat-form-field>
          <button matButton="filled" type="submit" [disabled]="!validHost() || !validPort()">
            <mat-icon>link</mat-icon>{{ 'settings.connect' | t }}
          </button>
        </form>
        @if (settings.configured) {
          <div class="conn-actions">
            @if (avr.manuallyDisconnected()) {
              <button matButton="tonal" type="button" (click)="avr.connect()">
                <mat-icon>link</mat-icon>{{ 'conn.connect' | t }}
              </button>
            } @else {
              <button matButton="outlined" type="button" (click)="avr.disconnect()">
                <mat-icon>link_off</mat-icon>{{ 'conn.disconnect' | t }}
              </button>
            }
            <span class="hint">{{ 'conn.singleClientHint' | t }}</span>
          </div>
        }
        <div class="info">
          <mat-icon>{{ avr.transport.kind === 'native' ? 'smartphone' : 'dns' }}</mat-icon>
          <div>
            <div class="caption">{{ 'settings.mode' | t }}</div>
            <div>{{ 'settings.mode.' + avr.transport.kind | t }}</div>
          </div>
        </div>
      </section>

      <section class="card">
        <h2>{{ 'settings.volume' | t }}</h2>
        <mat-slide-toggle [checked]="settings.volumeLimitDb() !== null" (change)="toggleVolumeLimit($event.checked)">
          {{ 'settings.volumeLimit' | t }}
        </mat-slide-toggle>
        @if (settings.volumeLimitDb() !== null) {
          <app-level-slider
            [label]="'settings.volumeLimitValue' | t"
            [value]="settings.volumeLimitDb()"
            [min]="-80"
            [max]="18"
            [step]="0.5"
            [resettable]="false"
            (changed)="settings.volumeLimitDb.set($event)"
          />
        }
        <p class="hint">{{ 'settings.volumeLimitHint' | t }}</p>
      </section>

      <section class="card">
        <h2>{{ 'settings.appearance' | t }}</h2>
        <span class="field-label">{{ 'settings.theme' | t }}</span>
        <mat-button-toggle-group [value]="settings.theme()" (change)="setTheme($event.value)">
          <mat-button-toggle value="light"><mat-icon>light_mode</mat-icon> {{ 'settings.theme.light' | t }}</mat-button-toggle>
          <mat-button-toggle value="dark"><mat-icon>dark_mode</mat-icon> {{ 'settings.theme.dark' | t }}</mat-button-toggle>
          <mat-button-toggle value="system"><mat-icon>contrast</mat-icon> {{ 'settings.theme.system' | t }}</mat-button-toggle>
        </mat-button-toggle-group>

        <span class="field-label">{{ 'settings.language' | t }}</span>
        <mat-button-toggle-group [value]="settings.language()" (change)="setLanguage($event.value)">
          <mat-button-toggle value="en">English</mat-button-toggle>
          <mat-button-toggle value="it">Italiano</mat-button-toggle>
        </mat-button-toggle-group>
      </section>

      <section class="card">
        <h2>{{ 'settings.about' | t }}</h2>
        <p>{{ 'settings.aboutText' | t }}</p>
        <p class="hint">v{{ version }}</p>
      </section>
    </div>
  `,
  styles: `
    .conn-form { display: flex; flex-wrap: wrap; gap: 8px 12px; align-items: flex-start; }
    .host { flex: 2 1 200px; }
    .port { flex: 1 1 110px; }
    .conn-form button { margin-top: 8px; }
    .conn-actions { display: flex; align-items: center; flex-wrap: wrap; gap: 8px 12px; margin-top: 12px; }
    .conn-actions .hint { flex: 1; min-width: 180px; margin: 0; }
    .info { display: flex; gap: 12px; align-items: center; margin-top: 16px; padding: 12px; border-radius: 12px; background: var(--mat-sys-surface-container-high); }
    .caption { font: var(--mat-sys-label-medium); color: var(--mat-sys-on-surface-variant); }
    .field-label { display: block; font: var(--mat-sys-label-large); color: var(--mat-sys-on-surface-variant); margin: 8px 0 6px; }
    mat-button-toggle-group { width: 100%; display: flex; margin-bottom: 12px; }
    mat-button-toggle { flex: 1; }
    mat-button-toggle mat-icon { vertical-align: middle; }
    @media (max-width: 420px) { mat-button-toggle mat-icon { display: none; } }
  `,
})
export class SettingsPage {
  protected readonly settings = inject(SettingsService);
  protected readonly avr = inject(AvrService);
  private readonly router = inject(Router);
  protected readonly version = APP_VERSION;

  protected readonly host = signal(this.settings.connection().host);
  protected readonly port = signal<number>(this.settings.connection().port);

  protected validHost(): boolean {
    return HOST_RE.test(this.host());
  }

  protected validPort(): boolean {
    const p = Number(this.port());
    return Number.isInteger(p) && p > 0 && p < 65536;
  }

  protected save(): void {
    if (!this.validHost() || !this.validPort()) return;
    this.settings.connection.set({ host: this.host(), port: Number(this.port()) });
    this.avr.connect(); // also clears a manual disconnect
    void this.router.navigateByUrl('/home');
  }

  /** Enabling starts from a safe value: the current volume, but never above -20 dB. */
  protected toggleVolumeLimit(on: boolean): void {
    if (!on) {
      this.settings.volumeLimitDb.set(null);
      return;
    }
    const current = this.avr.state().volumeDb;
    this.settings.volumeLimitDb.set(Math.min(current ?? DEFAULT_VOLUME_LIMIT_DB, DEFAULT_VOLUME_LIMIT_DB));
  }

  protected setTheme(theme: ThemeMode): void {
    this.settings.theme.set(theme);
  }

  protected setLanguage(lang: Language): void {
    this.settings.language.set(lang);
  }
}
