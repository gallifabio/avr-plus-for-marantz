import { inject } from '@angular/core';
import { Router, Routes } from '@angular/router';
import { SettingsService } from './core/settings.service';

/** Send first-time users to the settings page. */
const requireConfig = () => inject(SettingsService).configured || inject(Router).parseUrl('/settings');

export const routes: Routes = [
  { path: '', pathMatch: 'full', redirectTo: 'home' },
  { path: 'home', canActivate: [requireConfig], loadComponent: () => import('./pages/home').then((m) => m.HomePage) },
  { path: 'sound', canActivate: [requireConfig], loadComponent: () => import('./pages/sound').then((m) => m.SoundPage) },
  { path: 'channels', canActivate: [requireConfig], loadComponent: () => import('./pages/channels').then((m) => m.ChannelsPage) },
  { path: 'setup', canActivate: [requireConfig], loadComponent: () => import('./pages/setup').then((m) => m.SetupPage) },
  { path: 'settings', loadComponent: () => import('./pages/settings').then((m) => m.SettingsPage) },
  { path: '**', redirectTo: 'home' },
];
