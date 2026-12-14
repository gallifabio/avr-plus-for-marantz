import { Signal } from '@angular/core';
import { Observable } from 'rxjs';

export type ConnectionStatus = 'idle' | 'connecting' | 'connected' | 'error';

/**
 * A line-oriented channel to the receiver's Telnet control port.
 * - In the browser it goes through the Node.js proxy (WebSocket).
 * - In the Android app it uses a native TCP socket (Capacitor plugin).
 */
export interface AvrTransport {
  readonly kind: 'proxy' | 'native';
  readonly status: Signal<ConnectionStatus>;
  readonly lastError: Signal<string | null>;
  /** True after MAX_CONNECT_ATTEMPTS consecutive failures: no more automatic retries. */
  readonly gaveUp: Signal<boolean>;
  /** Lines received from the receiver (without the trailing CR) */
  readonly lines$: Observable<string>;
  /** Emits every time a connection is (re)established */
  readonly connected$: Observable<void>;
  /** Connect (resets the attempt counter). */
  connect(host: string, port: number): void;
  disconnect(): void;
  send(command: string): void;
  /** Skip the backoff wait and reconnect now, if not connected (also after giving up). */
  retryNow(): void;
  /**
   * Send one command through the receiver's HTTP interface (port 80), which works even when
   * the Telnet slot is taken by another client. Rejects on failure.
   */
  httpCommand(host: string, command: string): Promise<void>;
}

/**
 * Consecutive failed connection attempts before giving up and asking the user to retry
 * (e.g. phone on mobile data / another Wi-Fi: retrying forever would only drain the battery).
 */
export const MAX_CONNECT_ATTEMPTS = 3;

/** Backoff before the next attempt, after `failures` consecutive failures (ms). */
export function backoff(failures: number): number {
  return Math.min(1000 * 2 ** Math.max(0, failures - 1), 15000);
}

/**
 * Shared retry bookkeeping for the transports: counts consecutive failures and decides
 * whether to schedule another attempt or give up.
 */
export class RetryPolicy {
  private failures = 0;

  reset(): void {
    this.failures = 0;
  }

  /** Record a failure; returns the delay before the next attempt, or null to give up. */
  fail(): number | null {
    this.failures++;
    return this.failures >= MAX_CONNECT_ATTEMPTS ? null : backoff(this.failures);
  }
}
