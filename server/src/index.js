import express from 'express';
import { existsSync } from 'node:fs';
import { createServer } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { isValidCommand, resolveTarget } from './net-guard.js';
import { sendHttpCommand } from './receiver-http.js';
import { TelnetHub } from './telnet-hub.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT ?? 3000);
const HOST = process.env.HOST ?? '0.0.0.0';
const PUBLIC_DIR = path.resolve(
  process.env.PUBLIC_DIR ??
    [path.join(here, '../public'), path.join(here, '../../app/dist/avr-plus/browser')].find((p) => existsSync(p)) ??
    path.join(here, '../public'),
);

const hub = new TelnetHub();
const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '4kb' }));

app.get('/api/health', (_req, res) => res.json({ ok: true, sessions: hub.sessions.size }));

/**
 * One-shot command for scripts / home automation:
 * POST /api/command { "host": "192.168.1.50", "port": 23, "command": "MV?" }
 * Returns the lines the receiver sends back within `waitMs` (default 400 ms).
 */
app.post('/api/command', async (req, res) => {
  const { host, port = 23, command, waitMs = 400 } = req.body ?? {};
  if (!isValidCommand(command)) return res.status(400).json({ error: 'Invalid command' });
  let ip;
  try {
    ip = await resolveTarget(String(host ?? ''), Number(port));
  } catch (e) {
    return res.status(400).json({ error: e.message });
  }

  const session = hub.get(ip, Number(port));
  session.retain();
  const lines = [];
  const onLine = (l) => lines.push(l);
  const finish = (status, body) => {
    session.off('line', onLine);
    session.off('closed', onClosed);
    session.release();
    if (!res.headersSent) res.status(status).json(body);
  };
  const onClosed = (err) => finish(502, { error: err ?? 'Connection closed', lines });
  session.on('line', onLine);
  session.once('closed', onClosed);

  const run = () => {
    session.send(command);
    setTimeout(() => finish(200, { lines }), Math.min(Math.max(Number(waitMs) || 0, 0), 3000));
  };
  session.connected ? run() : session.once('connected', run);
});

/**
 * Send one command through the receiver's HTTP interface (port 80), which keeps working
 * while the Telnet slot is taken. Used by "Unlock" to make the receiver push an update to a
 * stale Telnet connection, so that it gets reset and the slot is freed.
 * POST /api/http-command { "host": "192.168.1.50", "command": "MVUP" }
 */
app.post('/api/http-command', async (req, res) => {
  const { host, command } = req.body ?? {};
  if (!isValidCommand(command)) return res.status(400).json({ error: 'Invalid command' });
  let ip;
  try {
    ip = await resolveTarget(String(host ?? ''), 80);
  } catch (e) {
    return res.status(400).json({ error: e.message });
  }
  try {
    const status = await sendHttpCommand(ip, command);
    res.status(status >= 200 && status < 300 ? 200 : 502).json({ status });
  } catch (e) {
    res.status(502).json({ error: e.message });
  }
});

app.use(express.static(PUBLIC_DIR, { index: 'index.html', maxAge: '1h', setHeaders: noCacheIndex }));

function noCacheIndex(res, filePath) {
  if (filePath.endsWith('index.html')) res.setHeader('Cache-Control', 'no-cache');
}

const server = createServer(app);
const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 4096 });

/**
 * WebSocket protocol (JSON):
 *   client -> server  { t: "cmd", d: "MV50" }
 *   server -> client  { t: "line", d: "MV50" } | { t: "status", s: "connected" | "disconnected", e?: string }
 */
wss.on('connection', async (ws, req) => {
  const url = new URL(req.url ?? '/', 'http://localhost');
  const host = url.searchParams.get('host') ?? '';
  const port = Number(url.searchParams.get('port') ?? 23);

  let ip;
  try {
    ip = await resolveTarget(host, port);
  } catch (e) {
    ws.close(1008, e.message.slice(0, 120));
    return;
  }
  if (ws.readyState !== ws.OPEN) return; // client left while resolving

  const session = hub.get(ip, port);
  session.retain();
  const send = (msg) => ws.readyState === ws.OPEN && ws.send(JSON.stringify(msg));

  const onLine = (line) => send({ t: 'line', d: line });
  const onConnected = () => send({ t: 'status', s: 'connected' });
  const onClosed = (err) => {
    send({ t: 'status', s: 'disconnected', e: err });
    ws.close(1011, (err ?? 'Receiver connection closed').slice(0, 120));
  };

  session.on('line', onLine);
  session.on('connected', onConnected);
  session.once('closed', onClosed);
  if (session.connected) onConnected();

  ws.on('message', (data) => {
    let msg;
    try {
      msg = JSON.parse(String(data));
    } catch {
      return;
    }
    if (msg?.t === 'cmd' && isValidCommand(msg.d)) session.send(msg.d);
  });

  ws.on('close', () => {
    session.off('line', onLine);
    session.off('connected', onConnected);
    session.off('closed', onClosed);
    session.release();
  });
});

server.listen(PORT, HOST, () => {
  console.log(`AVR+ for Marantz listening on http://${HOST}:${PORT} (static files: ${PUBLIC_DIR})`);
});

const shutdown = () => {
  hub.closeAll();
  wss.close();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 2000).unref();
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
