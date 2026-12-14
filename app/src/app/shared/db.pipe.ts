import { Pipe, PipeTransform } from '@angular/core';

/** Formats a dB value: +3.5 dB, 0.0 dB, -12.0 dB */
@Pipe({ name: 'db' })
export class DbPipe implements PipeTransform {
  transform(value: number | null | undefined, decimals = 1): string {
    if (value === null || value === undefined) return '—';
    const sign = value > 0 ? '+' : '';
    return `${sign}${value.toFixed(decimals)} dB`;
  }
}
