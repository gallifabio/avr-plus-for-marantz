import { Injectable, computed, effect, signal } from '@angular/core';

/** A named set of channel level overrides (dB per channel code). */
export interface ChannelPreset {
  name: string;
  levels: Record<string, number>;
  updatedAt: string;
}

const KEY = 'mr.channelPresets';
const LAST_KEY = 'mr.lastPreset';

function load(): ChannelPreset[] {
  try {
    const raw = localStorage.getItem(KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

@Injectable({ providedIn: 'root' })
export class PresetsService {
  private readonly store = signal<ChannelPreset[]>(load());

  readonly presets = computed(() => [...this.store()].sort((a, b) => a.name.localeCompare(b.name)));

  /** Name of the last preset applied with "Apply", restored when the Channels page opens. */
  readonly lastApplied = signal<string | null>(localStorage.getItem(LAST_KEY));

  constructor() {
    effect(() => localStorage.setItem(KEY, JSON.stringify(this.store())));
    effect(() => {
      const name = this.lastApplied();
      name ? localStorage.setItem(LAST_KEY, name) : localStorage.removeItem(LAST_KEY);
    });
  }

  find(name: string): ChannelPreset | undefined {
    const key = name.trim().toLowerCase();
    return this.store().find((p) => p.name.toLowerCase() === key);
  }

  /** Create or overwrite (case-insensitive name match). */
  save(name: string, levels: Record<string, number>): void {
    const clean = name.trim();
    if (!clean) return;
    const preset: ChannelPreset = { name: clean, levels: { ...levels }, updatedAt: new Date().toISOString() };
    this.store.update((list) => [...list.filter((p) => p.name.toLowerCase() !== clean.toLowerCase()), preset]);
  }

  remove(name: string): void {
    this.store.update((list) => list.filter((p) => p.name !== name));
    if (this.lastApplied() === name) this.lastApplied.set(null);
  }

  /** True when every level of the preset matches the given (receiver) levels. */
  matches(preset: ChannelPreset, levels: Record<string, number>): boolean {
    return Object.entries(preset.levels).every(([code, db]) => (levels[code] ?? 0) === db);
  }
}
