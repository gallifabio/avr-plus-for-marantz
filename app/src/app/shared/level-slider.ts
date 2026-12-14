import { Component, computed, input, output, signal, viewChild } from '@angular/core';
import { MatIconButton } from '@angular/material/button';
import { MatIcon } from '@angular/material/icon';
import { MatSlider, MatSliderThumb } from '@angular/material/slider';
import { DbPipe } from './db.pipe';
import { SliderGuard } from './slider-guard';

/**
 * Label + value + slider + optional reset.
 * - Emits only when the user commits a change (release or key press) after a real pointer or
 *   key interaction, never on programmatic updates, and not while dragging.
 * - On touch screens, changes caused by scrolling the page over the slider are discarded and
 *   the thumb is put back (see SliderGuard).
 */
@Component({
  selector: 'app-level-slider',
  imports: [MatSlider, MatSliderThumb, MatIcon, MatIconButton, DbPipe, SliderGuard],
  template: `
    <div class="row" [class.muted]="muted()">
      <div class="head">
        <span class="label">{{ label() }}</span>
        @if (note()) {
          <span class="note">{{ note() }}</span>
        }
        <span class="value">{{ display() | db: decimals() }}</span>
      </div>
      <div class="control">
        <mat-slider appSliderGuard #guard="sliderGuard" [min]="min()" [max]="max()" [step]="step()" [disabled]="disabled()">
          <input
            matSliderThumb
            [value]="value() ?? 0"
            (input)="onInput($event, guard)"
            (valueChange)="onChange($event, guard)"
            [attr.aria-label]="label()"
          />
        </mat-slider>
        @if (resettable()) {
          <button matIconButton type="button" (click)="commit(resetValue())" [disabled]="disabled() || value() === resetValue()" aria-label="Reset">
            <mat-icon>restart_alt</mat-icon>
          </button>
        }
      </div>
    </div>
  `,
  styles: `
    :host { display: block; }
    .row { padding: 4px 0; }
    .row.muted .label, .row.muted .value { color: var(--mat-sys-outline); }
    .head { display: flex; align-items: baseline; gap: 8px; padding: 0 8px; }
    .label { font: var(--mat-sys-body-large); }
    .note { font: var(--mat-sys-label-small); color: var(--mat-sys-outline); }
    .value { margin-left: auto; font: var(--mat-sys-title-small); font-variant-numeric: tabular-nums; color: var(--mat-sys-primary); }
    .control { display: flex; align-items: center; }
    mat-slider { flex: 1; min-width: 0; }
  `,
})
export class LevelSlider {
  readonly label = input.required<string>();
  readonly value = input<number | null>(null);
  readonly min = input(-12);
  readonly max = input(12);
  readonly step = input(0.5);
  readonly decimals = input(1);
  readonly disabled = input(false);
  readonly muted = input(false);
  readonly note = input<string | null>(null);
  readonly resettable = input(true);
  readonly resetValue = input(0);
  readonly changed = output<number>();

  private readonly thumb = viewChild.required(MatSliderThumb);

  protected readonly dragging = signal<number | null>(null);
  protected readonly display = computed(() => this.dragging() ?? this.value());

  protected onInput(ev: Event, guard: SliderGuard): void {
    // While a touch has not proven to be a horizontal drag, do not even preview the value.
    if (guard.preview()) this.dragging.set((ev.target as HTMLInputElement).valueAsNumber);
  }

  protected onChange(v: number, guard: SliderGuard): void {
    if (guard.accept()) {
      this.commit(v);
    } else {
      // Accidental touch while scrolling: put the thumb back where the receiver is.
      this.dragging.set(null);
      this.thumb().value = this.value() ?? 0;
    }
  }

  protected commit(v: number): void {
    this.dragging.set(null);
    this.changed.emit(v);
  }
}
