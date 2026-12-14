import { lookup } from 'node:dns/promises';
import net from 'node:net';

/**
 * The proxy accepts the receiver address from the browser, so without a check it
 * could be used to open connections anywhere. Only private / local addresses are
 * allowed unless ALLOW_ANY_TARGET=1.
 */
const PRIVATE_V4 = [
  ['10.0.0.0', 8],
  ['172.16.0.0', 12],
  ['192.168.0.0', 16],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
];

function v4ToInt(ip) {
  return ip.split('.').reduce((acc, part) => (acc << 8) + Number(part), 0) >>> 0;
}

export function isPrivateAddress(ip) {
  if (net.isIPv4(ip)) {
    const n = v4ToInt(ip);
    return PRIVATE_V4.some(([base, bits]) => {
      const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0;
      return (n & mask) === (v4ToInt(base) & mask);
    });
  }
  if (net.isIPv6(ip)) {
    const lower = ip.toLowerCase();
    if (lower === '::1') return true;
    if (lower.startsWith('::ffff:')) return isPrivateAddress(lower.slice(7));
    return lower.startsWith('fc') || lower.startsWith('fd') || lower.startsWith('fe80:');
  }
  return false;
}

const HOST_RE = /^[a-zA-Z0-9]([a-zA-Z0-9.-]{0,251}[a-zA-Z0-9])?$/;

/**
 * Validate and resolve a target. Returns the IP to connect to.
 * @param {string} host
 * @param {number} port
 */
export async function resolveTarget(host, port) {
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid port');
  if (!host || (!net.isIP(host) && !HOST_RE.test(host))) throw new Error('Invalid host');

  const ip = net.isIP(host) ? host : (await lookup(host)).address;
  if (process.env.ALLOW_ANY_TARGET !== '1' && !isPrivateAddress(ip)) {
    throw new Error('Target must be on the local network');
  }
  return ip;
}

/** Commands are short printable ASCII strings; CR/LF would allow injecting extra commands. */
export function isValidCommand(cmd) {
  return typeof cmd === 'string' && cmd.length > 0 && cmd.length <= 64 && /^[\x20-\x7e]+$/.test(cmd);
}
