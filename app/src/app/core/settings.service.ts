import { DOCUMENT, Injectable, effect, inject, signal } from '@angular/core';

export type ThemeMode = 'light' | 'dark' | 'system';
export type Language = 'en' | 'it';

export interface ConnectionSettings {
  host: string;
  port: number;
}

const KEYS = {
  connection: 'mr.connection',
  theme: 'mr.theme',
  language: 'mr.language',
  volumeLimit: 'mr.volumeLimit',
} as const;

function read<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function write(key: string, value: unknown): void {
  localStorage.setItem(key, JSON.stringify(value));
}

/** User preferences persisted in localStorage. */
@Injectable({ providedIn: 'root' })
export class SettingsService {
  private readonly document = inject(DOCUMENT);

  readonly connection = signal<ConnectionSettings>(read(KEYS.connection, { host: '', port: 23 }));
  readonly theme = signal<ThemeMode>(read(KEYS.theme, 'system'));
  readonly language = signal<Language>(read(KEYS.language, 'en'));
  /** Highest volume (dB) the app may set; null = no limit (receiver maximum). */
  readonly volumeLimitDb = signal<number | null>(read(KEYS.volumeLimit, null));

  constructor() {
    effect(() => write(KEYS.connection, this.connection()));
    effect(() => write(KEYS.volumeLimit, this.volumeLimitDb()));
    effect(() => write(KEYS.language, this.language()));
    effect(() => {
      const theme = this.theme();
      write(KEYS.theme, theme);
      const root = this.document.documentElement;
      root.classList.toggle('theme-light', theme === 'light');
      root.classList.toggle('theme-dark', theme === 'dark');
    });
    effect(() => this.document.documentElement.setAttribute('lang', this.language()));
  }

  get configured(): boolean {
    return !!this.connection().host;
  }
}
