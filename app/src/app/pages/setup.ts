import { Component, computed, inject } from '@angular/core';
import { MatButtonToggle, MatButtonToggleGroup } from '@angular/material/button-toggle';
import { MatFormField, MatHint, MatLabel } from '@angular/material/form-field';
import { MatIcon } from '@angular/material/icon';
import { MatOption, MatSelect } from '@angular/material/select';
import { AvrService } from '../core/avr.service';
import { I18nService, OptionPipe, TranslatePipe } from '../core/i18n/i18n';
import { CROSSOVER_FREQS, CROSSOVER_GROUPS, DIMMER_LEVELS, ECO_MODES, LPF_FREQS, SLEEP_OPTIONS } from '../core/protocol';

@Component({
  selector: 'app-setup',
  imports: [
    MatButtonToggleGroup, MatButtonToggle, MatFormField, MatLabel, MatHint, MatSelect, MatOption, MatIcon,
    TranslatePipe, OptionPipe,
  ],
  template: `
    <div class="page grid">
      <section class="card">
        <h2>{{ 'setup.general' | t }}</h2>

        <span class="field-label">{{ 'setup.eco' | t }}</span>
        <mat-button-toggle-group [value]="s().eco" (change)="avr.setEco($event.value)" [disabled]="!avr.connected()">
          @for (m of ecoModes; track m) {
            <mat-button-toggle [value]="m">{{ m | opt }}</mat-button-toggle>
          }
        </mat-button-toggle-group>

        <span class="field-label">{{ 'setup.dimmer' | t }}</span>
        <mat-button-toggle-group [value]="s().dimmer" (change)="avr.setDimmer($event.value)" [disabled]="!ready()">
          @for (d of dimmerLevels; track d) {
            <mat-button-toggle [value]="d">{{ d | opt }}</mat-button-toggle>
          }
        </mat-button-toggle-group>

        <mat-form-field appearance="outline" class="top-gap">
          <mat-label>{{ 'setup.sleep' | t }}</mat-label>
          <mat-select [value]="s().sleep" (selectionChange)="avr.setSleep($event.value)" [disabled]="!ready()">
            @for (o of sleepOptions; track o) {
              <mat-option [value]="o">{{ o === 'OFF' ? ('opt.OFF' | t) : ('setup.minutes' | t: { n: +o }) }}</mat-option>
            }
          </mat-select>
        </mat-form-field>
      </section>

      <section class="card">
        <h2>{{ 'setup.speakers' | t }}</h2>
        <p class="hint">{{ 'setup.speakersHint' | t }}</p>
        <div class="speakers">
          @for (entry of speakers(); track entry.group) {
            <div class="spk">
              <mat-icon>speaker</mat-icon>
              <span>{{ 'spk.' + entry.group | t }}</span>
              <span class="val">{{ speakerValue(entry.value) }}</span>
            </div>
          } @empty {
            <p class="hint">{{ 'common.unknown' | t }}</p>
          }
        </div>
      </section>

      <section class="card">
        <h2>{{ 'setup.crossover' | t }}</h2>
        <p class="hint warn"><mat-icon inline>warning</mat-icon> {{ 'setup.crossoverWarn' | t }}</p>
        @for (group of crossoverGroups(); track group) {
          <mat-form-field appearance="outline">
            <mat-label>{{ 'spk.' + group | t }}</mat-label>
            <mat-select [value]="s().crossover[group]" (selectionChange)="avr.setCrossover(group, $event.value)" [disabled]="!ready()">
              @for (f of crossoverFreqs; track f) {
                <mat-option [value]="f">{{ +f }} Hz</mat-option>
              }
            </mat-select>
          </mat-form-field>
        }
        <mat-form-field appearance="outline">
          <mat-label>{{ 'setup.lpf' | t }}</mat-label>
          <mat-select [value]="s().lpf" (selectionChange)="avr.setLpf($event.value)" [disabled]="!ready()">
            @for (f of lpfFreqs; track f) {
              <mat-option [value]="f">{{ +f }} Hz</mat-option>
            }
          </mat-select>
          <mat-hint>LFE</mat-hint>
        </mat-form-field>
      </section>
    </div>
  `,
  styles: `
    .field-label { display: block; font: var(--mat-sys-label-large); color: var(--mat-sys-on-surface-variant); margin: 8px 0 6px; }
    mat-button-toggle-group { width: 100%; display: flex; margin-bottom: 8px; }
    mat-button-toggle { flex: 1; }
    .top-gap { margin-top: 16px; }
    .speakers { display: flex; flex-direction: column; gap: 4px; }
    .spk { display: flex; align-items: center; gap: 12px; padding: 10px 8px; border-radius: 12px; }
    .spk:nth-child(odd) { background: var(--mat-sys-surface-container-high); }
    .spk mat-icon { color: var(--mat-sys-primary); }
    .val { margin-left: auto; font: var(--mat-sys-label-large); color: var(--mat-sys-on-surface-variant); }
    .warn { color: var(--mat-sys-error); }
  `,
})
export class SetupPage {
  protected readonly avr = inject(AvrService);
  private readonly i18n = inject(I18nService);
  protected readonly s = this.avr.state;
  protected readonly ready = computed(() => this.avr.connected() && this.avr.isOn());

  protected readonly ecoModes = ECO_MODES;
  protected readonly dimmerLevels = DIMMER_LEVELS;
  protected readonly sleepOptions = SLEEP_OPTIONS;
  protected readonly crossoverFreqs = CROSSOVER_FREQS;
  protected readonly lpfFreqs = LPF_FREQS;

  protected readonly speakers = computed(() =>
    Object.entries(this.s().speakers).map(([group, value]) => ({ group, value })),
  );

  /** Crossover is only meaningful for speaker groups that exist (and are reported). */
  protected readonly crossoverGroups = computed(() => {
    const { speakers, crossover } = this.s();
    return CROSSOVER_GROUPS.filter((g) => crossover[g] !== undefined && speakers[g] !== 'NON');
  });

  protected speakerValue(value: string): string {
    const key = `spk.${value}`;
    const text = this.i18n.t(key);
    return text === key ? value : text;
  }
}
