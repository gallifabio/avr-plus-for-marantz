import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButton } from '@angular/material/button';
import { MAT_DIALOG_DATA, MatDialogActions, MatDialogClose, MatDialogContent, MatDialogRef, MatDialogTitle } from '@angular/material/dialog';
import { MatFormField, MatHint, MatLabel } from '@angular/material/form-field';
import { MatInput } from '@angular/material/input';
import { TranslatePipe } from '../core/i18n/i18n';
import { PresetsService } from '../core/presets.service';

export interface ConfirmData {
  message: string;
  confirm: string;
}

@Component({
  selector: 'app-confirm-dialog',
  imports: [MatDialogContent, MatDialogActions, MatDialogClose, MatButton, TranslatePipe],
  template: `
    <mat-dialog-content>{{ data.message }}</mat-dialog-content>
    <mat-dialog-actions align="end">
      <button matButton [mat-dialog-close]="false">{{ 'common.cancel' | t }}</button>
      <button matButton="filled" [mat-dialog-close]="true">{{ data.confirm }}</button>
    </mat-dialog-actions>
  `,
})
export class ConfirmDialog {
  protected readonly data = inject<ConfirmData>(MAT_DIALOG_DATA);
}

@Component({
  selector: 'app-save-preset-dialog',
  imports: [
    FormsModule, MatDialogTitle, MatDialogContent, MatDialogActions, MatDialogClose,
    MatFormField, MatLabel, MatHint, MatInput, MatButton, TranslatePipe,
  ],
  template: `
    <h2 mat-dialog-title>{{ 'channels.savePreset' | t }}</h2>
    <mat-dialog-content>
      <mat-form-field appearance="outline" class="full">
        <mat-label>{{ 'channels.nameLabel' | t }}</mat-label>
        <input matInput cdkFocusInitial maxlength="40" [ngModel]="name()" (ngModelChange)="name.set($event)" (keydown.enter)="save()" />
        <mat-hint>{{ (exists() ? 'channels.overwrite' : 'channels.nameHint') | t }}</mat-hint>
      </mat-form-field>
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button matButton mat-dialog-close>{{ 'common.cancel' | t }}</button>
      <button matButton="filled" [disabled]="!name().trim()" (click)="save()">{{ 'common.save' | t }}</button>
    </mat-dialog-actions>
  `,
  styles: `.full { width: 100%; min-width: 260px; }`,
})
export class SavePresetDialog {
  private readonly ref = inject(MatDialogRef<SavePresetDialog, string>);
  private readonly presets = inject(PresetsService);
  protected readonly name = signal<string>(inject<string>(MAT_DIALOG_DATA) ?? '');
  protected readonly exists = computed(() => !!this.name().trim() && !!this.presets.find(this.name()));

  protected save(): void {
    const name = this.name().trim();
    if (name) this.ref.close(name);
  }
}
