import { signal } from '@angular/core';
import { Subject } from 'rxjs';
import { AvrTransport, ConnectionStatus, RetryPolicy } from './transport';

/** Messages exchanged with the Node.js proxy (see server/src/index.js). */
type ServerMessage = { t: 'line'; d: string } | { t: 'status'; s: 'connected' | 'disconnected'; e?: string };

/**
 * Browser transport: a WebSocket to the Node.js backend, which keeps the Telnet
 * connection to the receiver and relays lines in both directions.
 */
export class WsProxyTransport implements AvrTransport {
  readonly kind = 'proxy' as const;
  readonly status = signal<ConnectionStatus>('idle');
  readonly lastError = signal<string | null>(null);
  readonly gaveUp = signal(false);
  readonly lines$ = new Subject<string>();
  readonly connected$ = new Subject<void>();

  private socket: WebSocket | null = null;
  private target: { host: string; port: number } | null = null;
  private readonly retry = new RetryPolicy();
  private retryTimer: ReturnType<typeof setTimeout> | undefined;

  connect(host: string, port: number): void {
    this.disconnect();
    this.target = { host, port };
    this.retry.reset();
    this.gaveUp.set(false);
    this.open();
  }

  disconnect(): void {
    this.target = null;
    clearTimeout(this.retryTimer);
    const s = this.socket;
    this.socket = null;
    s?.close();
    this.status.set('idle');
  }

  send(command: string): void {
    if (this.socket?.readyState === WebSocket.OPEN) {
      this.socket.send(JSON.stringify({ t: 'cmd', d: command }));
    }
  }

  private open(): void {
    if (!this.target) return;
    const { host, port } = this.target;
    const scheme = location.protocol === 'https:' ? 'wss' : 'ws';
    const url = `${scheme}://${location.host}/ws?host=${encodeURIComponent(host)}&port=${port}`;
    this.status.set('connecting');

    const socket = new WebSocket(url);
    this.socket = socket;

    socket.onmessage = (ev) => {
      let msg: ServerMessage;
      try {
        msg = JSON.parse(String(ev.data));
      } catch {
        return;
      }
      if (msg.t === 'line') {
        this.lines$.next(msg.d);
      } else if (msg.t === 'status') {
        if (msg.s === 'connected') {
          this.retry.reset();
          this.lastError.set(null);
          this.status.set('connected');
          this.connected$.next();
        } else {
          this.lastError.set(msg.e ?? null);
        }
      }
    };

    socket.onclose = (ev) => {
      if (this.socket !== socket) return; // replaced or closed on purpose
      this.socket = null;
      if (ev.reason) this.lastError.set(ev.reason);
      this.status.set('error');
      this.scheduleRetry();
    };
  }

  private scheduleRetry(): void {
    if (!this.target) return;
    clearTimeout(this.retryTimer);
    const wait = this.retry.fail();
    if (wait === null) {
      this.gaveUp.set(true); // stop: the user retries from the UI
      return;
    }
    this.retryTimer = setTimeout(() => this.open(), wait);
  }

  async httpCommand(host: string, command: string): Promise<void> {
    const res = await fetch('/api/http-command', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ host, command }),
    });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      throw new Error(body.error ?? `HTTP ${res.status}`);
    }
  }

  /** Retry immediately (e.g. when the page becomes visible again). */
  retryNow(): void {
    if (this.target && this.status() !== 'connected' && this.status() !== 'connecting') {
      clearTimeout(this.retryTimer);
      this.retry.reset();
      this.gaveUp.set(false);
      this.open();
    }
  }
}
