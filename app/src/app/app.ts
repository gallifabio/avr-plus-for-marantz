import { BreakpointObserver } from '@angular/cdk/layout';
import { Component, computed, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { MatButton, MatIconButton } from '@angular/material/button';
import { MatIcon } from '@angular/material/icon';
import { MatProgressBar } from '@angular/material/progress-bar';
import { MatToolbar } from '@angular/material/toolbar';
import { MatTooltip } from '@angular/material/tooltip';
import { RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { map } from 'rxjs';
import { AvrService } from './core/avr.service';
import { MatSnackBar } from '@angular/material/snack-bar';
import { I18nService, TranslatePipe } from './core/i18n/i18n';
import { SettingsService } from './core/settings.service';

interface NavItem {
  path: string;
  icon: string;
  label: string;
}

@Component({
  selector: 'app-root',
  imports: [
    RouterOutlet, RouterLink, RouterLinkActive,
    MatToolbar, MatIcon, MatIconButton, MatButton, MatProgressBar, MatTooltip,
    TranslatePipe,
  ],
  templateUrl: './app.html',
  styleUrl: './app.scss',
})
export class App {
  protected readonly avr = inject(AvrService);
  protected readonly settings = inject(SettingsService);

  protected readonly wide = toSignal(
    inject(BreakpointObserver).observe('(min-width: 840px)').pipe(map((r) => r.matches)),
    { initialValue: false },
  );

  protected readonly nav: NavItem[] = [
    { path: '/home', icon: 'home', label: 'nav.home' },
    { path: '/sound', icon: 'surround_sound', label: 'nav.sound' },
    { path: '/channels', icon: 'tune', label: 'nav.channels' },
    { path: '/setup', icon: 'settings_input_component', label: 'nav.setup' },
    { path: '/settings', icon: 'settings', label: 'nav.settings' },
  ];

  private readonly snack = inject(MatSnackBar);
  private readonly i18n = inject(I18nService);

  protected async unlock(): Promise<void> {
    try {
      await this.avr.unlock();
      this.snack.open(this.i18n.t('conn.unlockSent'), undefined, { duration: 4000 });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      this.snack.open(this.i18n.t('conn.unlockFailed', { error: msg }), undefined, { duration: 5000 });
    }
  }

  protected readonly statusKey = computed(() => {
    const status = this.avr.status();
    if (status === 'idle') return this.settings.configured ? 'conn.disconnected' : 'conn.idle';
    if (this.avr.busy()) return 'conn.busy';
    return `conn.${status}`;
  });
}
