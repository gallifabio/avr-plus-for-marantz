import { Component, computed, effect, inject, signal } from '@angular/core';
import { MatButtonToggle, MatButtonToggleGroup } from '@angular/material/button-toggle';
import { MatFormField, MatLabel } from '@angular/material/form-field';
import { MatIcon } from '@angular/material/icon';
import { MatOption, MatSelect } from '@angular/material/select';
import { MatSlideToggle } from '@angular/material/slide-toggle';
import { AvrService } from '../core/avr.service';
import { OptionPipe, TranslatePipe } from '../core/i18n/i18n';
import {
  DRC_MODES,
  DYNVOL_MODES,
  MDAX_MODES,
  MULTEQ_MODES,
  REF_LEVELS,
  SOUND_CATEGORIES,
  SoundCategory,
  variantIsActive,
} from '../core/protocol';
import { LevelSlider } from '../shared/level-slider';

@Component({
  selector: 'app-sound',
  imports: [
    MatButtonToggleGroup, MatButtonToggle, MatIcon, MatSlideToggle, MatFormField, MatLabel, MatSelect, MatOption,
    LevelSlider, TranslatePipe, OptionPipe,
  ],
  template: `
    <div class="page grid">
      <section class="card span-all">
        <h2>{{ 'sound.modes' | t }}</h2>
        <div class="current">
          <span class="caption">{{ 'sound.current' | t }}</span>
          <span class="mode">{{ s().soundMode ?? ('common.unknown' | t) }}</span>
          @if (s().surroundMode) {
            <span class="pill">{{ s().surroundMode }}</span>
          }
        </div>

        <mat-button-toggle-group
          class="cats"
          hideSingleSelectionIndicator
          [value]="category().key"
          (change)="pickedCategory.set($event.value)"
        >
          @for (cat of categories; track cat.key) {
            <mat-button-toggle [value]="cat.key">
              <mat-icon>{{ cat.icon }}</mat-icon>
              <span class="cat-label">{{ 'sound.cat.' + cat.key | t }}</span>
            </mat-button-toggle>
          }
        </mat-button-toggle-group>

        <div class="variants">
          @for (variant of category().variants; track variant.id) {
            @let active = isActive(variant);
            <button class="variant" [class.active]="active" (click)="avr.selectSoundVariant(variant)" [disabled]="!ready()">
              <mat-icon>{{ active ? 'radio_button_checked' : 'radio_button_unchecked' }}</mat-icon>
              <span>{{ variant.label }}</span>
            </button>
          }
        </div>
        <p class="hint">{{ 'sound.signalHint' | t }}</p>
      </section>

      <section class="card">
        <h2>{{ 'sound.audyssey' | t }}</h2>
        <mat-form-field appearance="outline">
          <mat-label>{{ 'sound.multeq' | t }}</mat-label>
          <mat-select [value]="s().multEq" (selectionChange)="avr.setMultEq($event.value)" [disabled]="!ready()">
            @for (m of multEqModes; track m) {
              <mat-option [value]="m">{{ m | opt }}</mat-option>
            }
          </mat-select>
        </mat-form-field>
        <mat-slide-toggle [checked]="!!s().dynamicEq" (change)="avr.setDynamicEq($event.checked)" [disabled]="!ready()">
          {{ 'sound.dynamicEq' | t }}
        </mat-slide-toggle>
        <mat-form-field appearance="outline">
          <mat-label>{{ 'sound.refLevel' | t }}</mat-label>
          <mat-select [value]="s().refLevel" (selectionChange)="avr.setRefLevel($event.value)" [disabled]="!ready() || !s().dynamicEq">
            @for (r of refLevels; track r) {
              <mat-option [value]="r">{{ r }} dB</mat-option>
            }
          </mat-select>
        </mat-form-field>
        <mat-form-field appearance="outline">
          <mat-label>{{ 'sound.dynamicVolume' | t }}</mat-label>
          <mat-select [value]="s().dynamicVolume" (selectionChange)="avr.setDynamicVolume($event.value)" [disabled]="!ready()">
            @for (m of dynVolModes; track m) {
              <mat-option [value]="m">{{ m | opt }}</mat-option>
            }
          </mat-select>
        </mat-form-field>
      </section>

      <section class="card">
        <h2>{{ 'sound.processing' | t }}</h2>
        <mat-slide-toggle [checked]="!!s().cinemaEq" (change)="avr.setCinemaEq($event.checked)" [disabled]="!ready()">
          {{ 'sound.cinemaEq' | t }}
        </mat-slide-toggle>
        <mat-form-field appearance="outline">
          <mat-label>{{ 'sound.mdax' | t }}</mat-label>
          <mat-select [value]="s().mdax" (selectionChange)="avr.setMdax($event.value)" [disabled]="!ready()">
            @for (m of mdaxModes; track m) {
              <mat-option [value]="m">{{ m | opt }}</mat-option>
            }
          </mat-select>
        </mat-form-field>
        <mat-form-field appearance="outline">
          <mat-label>{{ 'sound.drc' | t }}</mat-label>
          <mat-select [value]="s().drc" (selectionChange)="avr.setDrc($event.value)" [disabled]="!ready()">
            @for (m of drcModes; track m) {
              <mat-option [value]="m">{{ m | opt }}</mat-option>
            }
          </mat-select>
        </mat-form-field>
        <app-level-slider
          [label]="'sound.lfe' | t"
          [value]="s().lfeDb"
          [min]="-10"
          [max]="0"
          [step]="1"
          [decimals]="0"
          [disabled]="!ready()"
          (changed)="avr.setLfe($event)"
        />
      </section>

      <section class="card">
        <h2>{{ 'sound.tone' | t }}</h2>
        <mat-slide-toggle [checked]="!!s().toneControl" (change)="avr.setToneControl($event.checked)" [disabled]="!ready()">
          {{ 'sound.tone' | t }}
        </mat-slide-toggle>
        <app-level-slider
          [label]="'sound.bass' | t"
          [value]="s().bassDb"
          [min]="-6"
          [max]="6"
          [step]="1"
          [decimals]="0"
          [disabled]="!ready() || !s().toneControl"
          (changed)="avr.setBass($event)"
        />
        <app-level-slider
          [label]="'sound.treble' | t"
          [value]="s().trebleDb"
          [min]="-6"
          [max]="6"
          [step]="1"
          [decimals]="0"
          [disabled]="!ready() || !s().toneControl"
          (changed)="avr.setTreble($event)"
        />
      </section>

      <section class="card">
        <h2>{{ 'sound.levels' | t }}</h2>
        <mat-slide-toggle [checked]="!!s().dialogLevelOn" (change)="avr.setDialogLevelOn($event.checked)" [disabled]="!ready()">
          {{ 'sound.dialog' | t }}
        </mat-slide-toggle>
        <app-level-slider
          [label]="'sound.dialog' | t"
          [value]="s().dialogLevelDb"
          [disabled]="!ready() || !s().dialogLevelOn"
          (changed)="avr.setDialogLevel($event)"
        />
        <mat-slide-toggle [checked]="!!s().subLevelOn" (change)="avr.setSubLevelOn($event.checked)" [disabled]="!ready()">
          {{ 'sound.subwoofer' | t }}
        </mat-slide-toggle>
        <app-level-slider
          [label]="'sound.subwoofer' | t"
          [value]="s().subLevelDb"
          [disabled]="!ready() || !s().subLevelOn"
          (changed)="avr.setSubLevel($event)"
        />
      </section>
    </div>
  `,
  styles: `
    .current { display: flex; align-items: center; flex-wrap: wrap; gap: 8px 12px; margin-bottom: 16px; }
    .caption { font: var(--mat-sys-label-large); color: var(--mat-sys-on-surface-variant); }
    .mode { font: var(--mat-sys-headline-small); color: var(--mat-sys-primary); }
    .pill { padding: 2px 10px; border-radius: 8px; background: var(--mat-sys-tertiary-container); color: var(--mat-sys-on-tertiary-container); font: var(--mat-sys-label-medium); }
    .cats { width: 100%; display: flex; }
    .cats mat-button-toggle { flex: 1; }
    .cats mat-icon { vertical-align: middle; margin-right: 6px; }
    @media (max-width: 480px) { .cat-label { display: none; } .cats mat-icon { margin: 0; } }
    .variants { display: grid; grid-template-columns: repeat(auto-fill, minmax(240px, 1fr)); gap: 8px; margin-top: 16px; }
    .variant {
      display: flex; align-items: center; gap: 12px; padding: 14px 16px; border-radius: 16px; border: 0;
      background: var(--mat-sys-surface-container-high); color: var(--mat-sys-on-surface);
      font: var(--mat-sys-body-large); text-align: left; cursor: pointer;
    }
    .variant:disabled { opacity: .5; cursor: default; }
    .variant.active { background: var(--mat-sys-primary-container); color: var(--mat-sys-on-primary-container); }
    .variant mat-icon { color: var(--mat-sys-primary); }
    mat-slide-toggle { margin: 8px 0 12px; }
  `,
})
export class SoundPage {
  protected readonly avr = inject(AvrService);
  protected readonly s = this.avr.state;
  protected readonly ready = computed(() => this.avr.connected() && this.avr.isOn());

  protected readonly categories = SOUND_CATEGORIES;
  protected readonly multEqModes = MULTEQ_MODES;
  protected readonly refLevels = REF_LEVELS;
  protected readonly dynVolModes = DYNVOL_MODES;
  protected readonly mdaxModes = MDAX_MODES;
  protected readonly drcModes = DRC_MODES;

  /** Category explicitly picked by the user; otherwise follow the active mode. */
  protected readonly pickedCategory = signal<SoundCategory['key'] | null>(null);

  private readonly activeCategory = computed(() => {
    const { soundMode, surroundMode } = this.s();
    let best = SOUND_CATEGORIES[0];
    if (!soundMode) return best;
    // Prefer a match on the surround parameter, then the category listing the mode first.
    let bestScore = Infinity;
    for (const cat of SOUND_CATEGORIES) {
      cat.variants.forEach((v, i) => {
        if (!variantIsActive(v, soundMode, surroundMode ?? '')) return;
        const score = (v.psMode ? 0 : 10) + i;
        if (score < bestScore) {
          bestScore = score;
          best = cat;
        }
      });
    }
    return best;
  });

  protected readonly category = computed(
    () => SOUND_CATEGORIES.find((c) => c.key === this.pickedCategory()) ?? this.activeCategory(),
  );

  constructor() {
    // When the receiver changes mode (remote control), follow it.
    effect(() => {
      this.s().soundMode;
      this.pickedCategory.set(null);
    });
  }

  protected isActive(variant: SoundCategory['variants'][number]): boolean {
    const { soundMode, surroundMode } = this.s();
    return !!soundMode && variantIsActive(variant, soundMode, surroundMode ?? '');
  }
}
