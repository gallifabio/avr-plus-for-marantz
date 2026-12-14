/**
 * Minimal NR1506 Telnet simulator for development and tests: no real receiver needed.
 *
 *   node tools/fake-avr.js [port=2323]
 *
 * - Behaves like the receiver: CR-terminated lines, echoes changes, answers the queries
 *   the app uses, and accepts a SINGLE client (others are refused, like the real device).
 * - Logs every command it receives ("<<") and every line it sends (">>") with a timestamp,
 *   so unexpected commands sent by the app are easy to spot.
 */
import net from 'node:net';

const PORT = Number(process.argv[2] ?? process.env.FAKE_AVR_PORT ?? 2323);

const state = {
  PW: 'ON',
  ZM: 'ON',
  MV: '50',
  MU: 'OFF',
  SI: 'BD',
  MS: 'MULTI CH IN',
  ECO: 'AUTO',
  DIM: 'BRI',
  cv: { FL: '50', FR: '50', C: '50', SW: '50', SL: '50', SR: '50' },
};

const ts = () => new Date().toISOString().slice(11, 23);
let client = null;

function send(socket, line) {
  console.log(`${ts()} >> ${line}`);
  socket.write(`${line}\r`);
}

function handle(socket, cmd) {
  console.log(`${ts()} << ${cmd}`);
  const reply = (l) => send(socket, l);
  let m;
  if (cmd === 'PW?') return reply(`PW${state.PW}`);
  if (cmd === 'ZM?') return reply(`ZM${state.ZM}`);
  if (cmd === 'MV?') return reply(`MV${state.MV}`), reply('MVMAX 98');
  if (cmd === 'MU?') return reply(`MU${state.MU}`);
  if (cmd === 'SI?') return reply(`SI${state.SI}`);
  if (cmd === 'MS?') return reply(`MS${state.MS}`);
  if (cmd === 'ECO?') return reply(`ECO${state.ECO}`);
  if (cmd === 'DIM ?') return reply(`DIM ${state.DIM}`);
  if (cmd === 'SSSPC ?') return ['FRO SMA', 'CEN SMA', 'SUA SMA', 'SWF YES'].forEach((v) => reply(`SSSPC${v}`));
  if (cmd === 'SD?') return reply('SDHDMI');
  if (cmd === 'SSINFAISSIG ?') return reply('SSINFAISSIG 02');
  if (cmd === 'SSINFAISFOR ?') return reply('SSINFAISFOR 3/2/.1');
  if (cmd === 'SSINFAISFSV ?') return reply('SSINFAISFSV 48K');
  if (cmd === 'CV?') {
    for (const [ch, v] of Object.entries(state.cv)) reply(`CV${ch} ${v}`);
    return reply('CVEND');
  }
  if ((m = /^CV(\w+) (\d{2,3})$/.exec(cmd)) && m[1] in state.cv) {
    // Like the real NR1506: any channel level change is answered with the FULL list.
    state.cv[m[1]] = m[2];
    for (const [ch, v] of Object.entries(state.cv)) reply(`CV${ch} ${v}`);
    return reply('CVEND');
  }
  if ((m = /^MV(\d{2,3})$/.exec(cmd))) return (state.MV = m[1]), reply(`MV${state.MV}`);
  if (cmd === 'MUON' || cmd === 'MUOFF') return (state.MU = cmd.slice(2)), reply(cmd);
  if (cmd.startsWith('SI') && !cmd.endsWith('?')) return (state.SI = cmd.slice(2)), reply(cmd);
  // Anything else: no answer, like the real receiver for unsupported commands.
}

const server = net.createServer((socket) => {
  if (client) {
    console.log(`${ts()} !! refused second client ${socket.remoteAddress}`);
    socket.resetAndDestroy();
    return;
  }
  client = socket;
  console.log(`${ts()} ++ client connected ${socket.remoteAddress}`);
  let buffer = '';
  socket.setEncoding('latin1');
  socket.on('data', (chunk) => {
    buffer += chunk;
    const parts = buffer.split('\r');
    buffer = parts.pop() ?? '';
    for (const p of parts) if (p.trim()) handle(socket, p.trim());
  });
  socket.on('close', () => {
    console.log(`${ts()} -- client disconnected`);
    if (client === socket) client = null;
  });
  socket.on('error', () => undefined);
});

server.listen(PORT, () => console.log(`${ts()} fake AVR listening on ${PORT}`));
