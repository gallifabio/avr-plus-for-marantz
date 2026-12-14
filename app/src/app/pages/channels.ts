import { Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { MatButton, MatIconButton } from '@angular/material/button';
import { MatDialog } from '@angular/material/dialog';
import { MatFormField, MatLabel } from '@angular/material/form-field';
import { MatIcon } from '@angular/material/icon';
import { MatProgressSpinner } from '@angular/material/progress-spinner';
import { MatOption, MatSelect } from '@angular/material/select';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MatTooltip } from '@angular/material/tooltip';
import { AvrService } from '../core/avr.service';
import { I18nService, TranslatePipe } from '../core/i18n/i18n';
import { PresetsService } from '../core/presets.service';
import { DbPipe } from '../shared/db.pipe';
import { ConfirmData, ConfirmDialog, SavePresetDialog } from '../shared/dialogs';
import { LevelSlider } from '../shared/level-slider';

@Component({
  selector: 'app-channels',
  imports: [
    MatButton, MatIconButton, MatIcon, MatFormField, MatLabel, MatSelect, MatOption, MatTooltip, MatProgressSpinner,
    LevelSlider, TranslatePipe, DbPipe,
  ],
  template: `
    <div class="page grid" [class.busy]="busy()" [attr.aria-busy]="busy()">
      <section class="card">
        <h2>{{ 'channels.presets' | t }}</h2>
        <div class="preset-row">
          <mat-form-field appearance="outline" class="preset-select" subscriptSizing="dynamic">
            <mat-label>{{ 'channels.preset' | t }}</mat-label>
            <mat-select [value]="selected()" (selectionChange)="selected.set($event.value)" [disabled]="!presets.presets().length || busy()">
              @for (p of presets.presets(); track p.name) {
                <mat-option [value]="p.name">{{ p.name }}</mat-option>
              } @empty {
                <mat-option disabled>{{ 'channels.noPresets' | t }}</mat-option>
              }
            </mat-select>
          </mat-form-field>
          <button matIconButton (click)="deletePreset()" [disabled]="!selectedPreset() || busy()" [matTooltip]="'common.delete' | t">
            <mat-icon>delete</mat-icon>
          </button>
        </div>

        @if (selectedPreset(); as p) {
          @if (presetState(); as st) {
            <span class="state" [class.active]="st === 'active'">
              <mat-icon inline>{{ st === 'active' ? 'check_circle' : 'edit' }}</mat-icon>
              {{ (st === 'active' ? 'channels.stateActive' : 'channels.stateModified') | t }}
            </span>
          }
          <div class="preset-content" [attr.aria-label]="'channels.presetContent' | t">
            @for (entry of presetEntries(); track entry.code) {
              <span class="chip" [class.zero]="entry.db === 0">{{ entry.code }} {{ entry.db | db }}</span>
            }
          </div>
        }

        <div class="actions">
          <button matButton="filled" (click)="applyPreset()" [disabled]="!selectedPreset() || !ready() || busy()">
            <mat-icon>playlist_play</mat-icon>{{ 'common.apply' | t }}
          </button>
          <button matButton="tonal" (click)="saveAs()" [disabled]="busy()">
            <mat-icon>save</mat-icon>{{ 'channels.saveAs' | t }}
          </button>
        </div>
      </section>

      <section class="card span-2">
        <div class="title-row">
          <h2>{{ 'channels.title' | t }}</h2>
          <button matButton="outlined" (click)="resetAll()" [disabled]="!ready() || busy()">
            <mat-icon>restart_alt</mat-icon>{{ 'channels.resetAll' | t }}
          </button>
        </div>
        <p class="hint">{{ 'channels.hint' | t }}</p>
        @for (code of avr.channels(); track code) {
          @let inactive = activeKnown() && !s().activeChannels.includes(code);
          <app-level-slider
            [label]="'ch.' + code | t"
            [note]="inactive ? ('channels.inactive' | t) : null"
            [muted]="inactive"
            [value]="s().channelLevels[code] ?? 0"
            [disabled]="!ready() || busy()"
            (changed)="avr.setChannelLevel(code, $event)"
          />
        }
      </section>
    </div>

    @if (busy()) {
      <div class="blocker" role="status" aria-live="polite">
        <div class="blocker-box">
          <mat-progress-spinner mode="indeterminate" diameter="40" />
          <span>{{ 'channels.applying' | t }}</span>
        </div>
      </div>
    }
  `,
  styles: `
    :host { display: block; position: relative; }
    .preset-row { display: flex; align-items: center; gap: 8px; }
    .preset-select { flex: 1; }
    .state {
      display: inline-flex; align-items: center; gap: 4px; margin-top: 10px; align-self: flex-start;
      padding: 2px 10px; border-radius: 8px; font: var(--mat-sys-label-medium);
      background: var(--mat-sys-surface-container-highest); color: var(--mat-sys-on-surface-variant);
    }
    .state.active { background: var(--mat-sys-tertiary-container); color: var(--mat-sys-on-tertiary-container); }
    .preset-content { display: flex; flex-wrap: wrap; gap: 6px; margin: 12px 0 4px; }
    .chip {
      padding: 4px 10px; border-radius: 8px; font: var(--mat-sys-label-medium); font-variant-numeric: tabular-nums;
      background: var(--mat-sys-secondary-container); color: var(--mat-sys-on-secondary-container);
    }
    .chip.zero { background: var(--mat-sys-surface-container-highest); color: var(--mat-sys-on-surface-variant); }
    .actions { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 16px; }
    .title-row { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; justify-content: space-between; }
    .title-row h2 { margin: 0; }
    .page.busy { pointer-events: none; }
    .blocker {
      position: fixed; inset: 0; z-index: 1000; display: grid; place-items: center;
      background: color-mix(in srgb, var(--mat-sys-scrim) 40%, transparent);
    }
    .blocker-box {
      display: flex; align-items: center; gap: 16px; padding: 20px 24px; border-radius: 24px;
      background: var(--mat-sys-surface-container-high); color: var(--mat-sys-on-surface);
      font: var(--mat-sys-body-large); box-shadow: var(--mat-sys-level3);
    }
  `,
})
export class ChannelsPage {
  protected readonly avr = inject(AvrService);
  protected readonly presets = inject(PresetsService);
  private readonly dialog = inject(MatDialog);
  private readonly snack = inject(MatSnackBar);
  private readonly i18n = inject(I18nService);

  protected readonly s = this.avr.state;
  protected readonly ready = computed(() => this.avr.connected() && this.avr.isOn());
  protected readonly busy = this.avr.applyingLevels;
  /** Only grey out channels once the receiver has told us which ones are active. */
  protected readonly activeKnown = computed(() => this.s().activeChannels.length > 0);

  /** Preselect the last applied preset (if it still exists). */
  protected readonly selected = signal<string | null>(
    this.presets.lastApplied() && this.presets.find(this.presets.lastApplied()!) ? this.presets.lastApplied() : null,
  );
  protected readonly selectedPreset = computed(() => {
    const name = this.selected();
    return name ? this.presets.find(name) : undefined;
  });
  protected readonly presetEntries = computed(() => {
    const p = this.selectedPreset();
    if (!p) return [];
    const order = this.avr.channels();
    return Object.entries(p.levels)
      .map(([code, db]) => ({ code, db }))
      .sort((a, b) => order.indexOf(a.code) - order.indexOf(b.code));
  });

  /** For the last applied preset: 'active' if the receiver still matches it, 'modified' otherwise. */
  protected readonly presetState = computed<'active' | 'modified' | null>(() => {
    const p = this.selectedPreset();
    if (!p || p.name !== this.presets.lastApplied() || !Object.keys(this.s().channelLevels).length) return null;
    return this.presets.matches(p, this.s().channelLevels) ? 'active' : 'modified';
  });

  constructor() {
    // Always show what the receiver really holds: re-read the levels every time the page opens
    // (and whenever the connection comes back while it is open).
    effect(() => {
      if (this.avr.connected()) untracked(() => this.avr.refreshChannelLevels());
    });
  }

  protected async applyPreset(): Promise<void> {
    const p = this.selectedPreset();
    if (!p) return;
    await this.avr.applyChannelLevels(p.levels);
    this.presets.lastApplied.set(p.name);
    this.toast('channels.applied', p.name);
  }

  protected saveAs(): void {
    this.dialog
      .open(SavePresetDialog, { data: this.selected() ?? '' })
      .afterClosed()
      .subscribe((name?: string) => {
        if (!name) return;
        const levels = Object.fromEntries(this.avr.channels().map((c) => [c, this.s().channelLevels[c] ?? 0]));
        this.presets.save(name, levels);
        this.selected.set(this.presets.find(name)?.name ?? name);
        this.toast('channels.saved', name);
      });
  }

  protected deletePreset(): void {
    const p = this.selectedPreset();
    if (!p) return;
    this.confirm(this.i18n.t('channels.deleteConfirm', { name: p.name }), this.i18n.t('common.delete'), () => {
      this.presets.remove(p.name);
      this.selected.set(null);
      this.toast('channels.deleted', p.name);
    });
  }

  protected resetAll(): void {
    this.confirm(this.i18n.t('channels.resetConfirm'), this.i18n.t('common.reset'), async () => {
      await this.avr.resetChannelLevels();
      // Back to the default: no preset applied and none selected.
      this.presets.lastApplied.set(null);
      this.selected.set(null);
      this.snack.open(this.i18n.t('channels.resetDone'), undefined, { duration: 2500 });
    });
  }

  private confirm(message: string, confirm: string, action: () => void | Promise<void>): void {
    this.dialog
      .open<ConfirmDialog, ConfirmData, boolean>(ConfirmDialog, { data: { message, confirm } })
      .afterClosed()
      .subscribe((ok) => ok && void action());
  }

  private toast(key: string, name: string): void {
    this.snack.open(this.i18n.t(key, { name }), undefined, { duration: 2500 });
  }
}
