import { EventEmitter } from 'node:events';
import net from 'node:net';

const CONNECT_TIMEOUT_MS = 4000;
/** Minimum gap between commands written to the receiver. */
const COMMAND_GAP_MS = 60;
/** Keep the Telnet session open briefly after the last client leaves (page reloads). */
const IDLE_CLOSE_MS = 5000;
/** Liveness check: after this much silence send a query; close if it gets no answer. */
const IDLE_PROBE_MS = 45_000;
const PROBE_TIMEOUT_MS = 6_000;
const WATCHDOG_TICK_MS = 3_000;

/**
 * One Telnet session to a receiver, shared by every client that targets it.
 * The receiver accepts a single Telnet connection, so sharing is required for
 * several browsers to work at the same time.
 *
 * Events: 'line' (string), 'connected', 'closed' (error message | undefined)
 */
export class TelnetSession extends EventEmitter {
  /** @param {string} ip @param {number} port */
  constructor(ip, port) {
    super();
    this.ip = ip;
    this.port = port;
    this.connected = false;
    this.closed = false;
    this.users = 0;
    this.buffer = '';
    this.queue = [];
    this.writing = false;
    this.idleTimer = undefined;
    this.lastRx = Date.now();
    this.probeAt = 0;
    this.watchdog = setInterval(() => this.checkAlive(), WATCHDOG_TICK_MS);
    this.watchdog.unref();

    this.socket = net.createConnection({ host: ip, port });
    this.socket.setEncoding('latin1');
    this.socket.setNoDelay(true);
    this.socket.setKeepAlive(true, 30_000);
    this.socket.setTimeout(CONNECT_TIMEOUT_MS, () => {
      if (!this.connected) this.socket.destroy(new Error(`Timeout connecting to ${ip}:${port}`));
    });

    this.socket.on('connect', () => {
      this.connected = true;
      this.lastRx = Date.now();
      this.socket.setTimeout(0);
      this.emit('connected');
      void this.flush();
    });
    this.socket.on('data', (chunk) => this.onData(chunk));
    this.socket.on('error', (err) => this.close(err.message));
    this.socket.on('close', () => this.close());
  }

  /**
   * A TCP connection can stay "open" after the receiver stopped answering (power loss,
   * network drop). Probe after a quiet period and close the session if there is no answer,
   * so clients reconnect to a fresh one.
   */
  checkAlive() {
    if (!this.connected) return;
    const now = Date.now();
    if (this.probeAt && this.lastRx < this.probeAt) {
      if (now - this.probeAt > PROBE_TIMEOUT_MS) this.close('Receiver not responding');
    } else if (now - this.lastRx > IDLE_PROBE_MS) {
      this.probeAt = now;
      this.send('PW?');
    }
  }

  onData(chunk) {
    this.lastRx = Date.now();
    this.buffer += chunk;
    const parts = this.buffer.split('\r');
    this.buffer = parts.pop() ?? '';
    for (const part of parts) {
      const line = part.replace(/\n/g, '').trim();
      if (line) this.emit('line', line);
    }
  }

  send(command) {
    this.queue.push(command);
    void this.flush();
  }

  async flush() {
    if (this.writing || !this.connected) return;
    this.writing = true;
    while (this.queue.length && !this.closed) {
      this.socket.write(`${this.queue.shift()}\r`);
      await new Promise((r) => setTimeout(r, COMMAND_GAP_MS));
    }
    this.writing = false;
  }

  retain() {
    this.users++;
    clearTimeout(this.idleTimer);
  }

  release() {
    this.users = Math.max(0, this.users - 1);
    if (this.users === 0) {
      clearTimeout(this.idleTimer);
      this.idleTimer = setTimeout(() => this.close(), IDLE_CLOSE_MS);
    }
  }

  close(error) {
    if (this.closed) return;
    this.closed = true;
    this.connected = false;
    clearTimeout(this.idleTimer);
    clearInterval(this.watchdog);
    this.socket.destroy();
    this.emit('closed', error);
  }
}

/** Registry of sessions keyed by "ip:port". */
export class TelnetHub {
  constructor() {
    /** @type {Map<string, TelnetSession>} */
    this.sessions = new Map();
  }

  /** @returns {TelnetSession} */
  get(ip, port) {
    const key = `${ip}:${port}`;
    let session = this.sessions.get(key);
    if (!session || session.closed) {
      session = new TelnetSession(ip, port);
      session.setMaxListeners(50);
      session.once('closed', () => {
        if (this.sessions.get(key) === session) this.sessions.delete(key);
      });
      this.sessions.set(key, session);
    }
    return session;
  }

  closeAll() {
    for (const s of this.sessions.values()) s.close('Server shutting down');
  }
}
