import { Directive } from '@angular/core';

/** Minimum horizontal travel (px) for a touch gesture to count as a deliberate slider drag. */
export const TOUCH_MIN_DX = 8;

/**
 * Decide whether a slider change comes from a deliberate gesture.
 * Mouse, pen and keyboard changes are always deliberate. A touch is deliberate only when it
 * was not cancelled (the browser took it over to scroll the page) and it moved mostly
 * horizontally: a finger passing over a slider while scrolling must not change the value.
 */
export function isDeliberateGesture(g: { touch: boolean; cancelled: boolean; dx: number; dy: number }): boolean {
  if (!g.touch) return true;
  return !g.cancelled && g.dx >= TOUCH_MIN_DX && g.dx >= g.dy;
}

/**
 * Put on a <mat-slider>: tracks the pointer gesture so the component can ignore changes that
 * come from scrolling the page on a touch screen (the slider would otherwise jump to the
 * touched position, typically near the maximum when scrolling with the right thumb).
 */
@Directive({
  selector: '[appSliderGuard]',
  exportAs: 'sliderGuard',
  host: {
    style: 'touch-action: pan-y',
    '(pointerdown)': 'onDown($event)',
    '(pointermove)': 'onMove($event)',
    '(pointercancel)': 'cancelled = true',
    '(keydown)': 'onKey()',
  },
})
export class SliderGuard {
  touch = false;
  cancelled = false;
  /** A user interaction (pointer or key) started on this slider and was not consumed yet. */
  private interacted = false;
  private startX = 0;
  private startY = 0;
  private dx = 0;
  private dy = 0;

  protected onKey(): void {
    this.interacted = true;
    this.touch = false;
    this.cancelled = false;
  }

  protected onDown(e: PointerEvent): void {
    this.interacted = true;
    this.touch = e.pointerType === 'touch';
    this.cancelled = false;
    this.startX = e.clientX;
    this.startY = e.clientY;
    this.dx = 0;
    this.dy = 0;
  }

  protected onMove(e: PointerEvent): void {
    this.dx = Math.max(this.dx, Math.abs(e.clientX - this.startX));
    this.dy = Math.max(this.dy, Math.abs(e.clientY - this.startY));
  }

  /**
   * True if the value change that just happened comes from the user and should be sent to the
   * receiver. Changes not preceded by a pointer/key interaction (programmatic updates) are
   * never accepted. Consumes the interaction.
   */
  accept(): boolean {
    const ok =
      this.interacted && isDeliberateGesture({ touch: this.touch, cancelled: this.cancelled, dx: this.dx, dy: this.dy });
    this.interacted = false; // the next keydown / pointerdown re-arms it
    return ok;
  }

  /** Same check as accept() without consuming it (for live previews while dragging). */
  preview(): boolean {
    return this.interacted && isDeliberateGesture({ touch: this.touch, cancelled: this.cancelled, dx: this.dx, dy: this.dy });
  }
}
