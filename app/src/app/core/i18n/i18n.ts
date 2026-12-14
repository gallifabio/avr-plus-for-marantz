import { Injectable, Pipe, PipeTransform, computed, inject } from '@angular/core';
import { SettingsService } from '../settings.service';
import { EN, TranslationKey } from './en';
import { IT } from './it';

const DICTIONARIES: Record<string, Record<string, string>> = { en: EN, it: IT };

/** Minimal runtime i18n: language can be switched without reloading the app. */
@Injectable({ providedIn: 'root' })
export class I18nService {
  private readonly settings = inject(SettingsService);
  private readonly dict = computed(() => DICTIONARIES[this.settings.language()] ?? EN);

  t(key: TranslationKey | string, params?: Record<string, string | number>): string {
    let text = this.dict()[key] ?? (EN as Record<string, string>)[key] ?? key;
    if (params) for (const [k, v] of Object.entries(params)) text = text.replaceAll(`{${k}}`, String(v));
    return text;
  }

  /** Translate an option value (e.g. "BRI"), falling back to the raw value. */
  opt(value: string | null | undefined): string {
    if (!value) return '—';
    const key = `opt.${value}`;
    const text = this.t(key);
    return text === key ? value : text;
  }
}

@Pipe({ name: 't', pure: false })
export class TranslatePipe implements PipeTransform {
  private readonly i18n = inject(I18nService);
  transform(key: TranslationKey | string, params?: Record<string, string | number>): string {
    return this.i18n.t(key, params);
  }
}

@Pipe({ name: 'opt', pure: false })
export class OptionPipe implements PipeTransform {
  private readonly i18n = inject(I18nService);
  transform(value: string | null | undefined): string {
    return this.i18n.opt(value);
  }
}
