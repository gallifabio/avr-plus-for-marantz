/**
 * The receiver also accepts Telnet-syntax commands over its HTTP interface (port 80),
 * even while its single Telnet slot is taken by another client. Used by "Unlock".
 */

const HTTP_TIMEOUT_MS = 3000;

/** URL of the HTTP endpoint that executes one Telnet-syntax command. */
export function receiverCommandUrl(ip, command, port = 80) {
  const host = ip.includes(':') ? `[${ip}]` : ip;
  return `http://${host}:${port}/goform/formiPhoneAppDirect.xml?${encodeURIComponent(command)}`;
}

/** Send one command through the receiver's HTTP interface. Resolves with the HTTP status. */
export async function sendHttpCommand(ip, command, port = 80) {
  const res = await fetch(receiverCommandUrl(ip, command, port), {
    signal: AbortSignal.timeout(HTTP_TIMEOUT_MS),
  });
  await res.arrayBuffer(); // drain the body
  return res.status;
}
