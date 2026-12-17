// ─────────────────────────────────────────────────────────────────────────────
// Which requests the server answers at all: only ones addressed to this computer
// ─────────────────────────────────────────────────────────────────────────────
// Golaam listens on 127.0.0.1, and every /api route needs the token. A web page
// can still try DNS rebinding: its own name (evil.example) made to point at
// 127.0.0.1, so the browser sends Golaam requests "from" that site with
// `Host: evil.example:3747`. Without the token it gets nothing secret, but it
// should get nothing at all. So while Golaam listens on this computer only, a
// request is answered only when its Host names this computer: 127.0.0.1,
// localhost or [::1] (the launchers print localhost), on any port (the name is
// what rebinding changes). When Golaam is put on the network on purpose
// (GOLAAM_WEB_HOST=0.0.0.0 or an address), the check is off: people reach it by
// other names, and the token is the gate (security review L1, 2026-11-05).
//
// Tested in request-guard.test.mjs and server-start.test.mjs.
// ─────────────────────────────────────────────────────────────────────────────

const THIS_COMPUTER = new Set(['127.0.0.1', 'localhost', '[::1]', '::1']);

/** Whether the server listens on this computer only (the Host check is on). */
export function listensLocally(bindHost) {
  return THIS_COMPUTER.has(String(bindHost ?? '').toLowerCase());
}

/** A Host header's name, without its port: "localhost:3747" → "localhost", "[::1]:3747" → "[::1]". */
export function hostName(host) {
  const h = String(host ?? '').trim().toLowerCase();
  if (h.startsWith('[')) {
    const end = h.indexOf(']');
    return end > 0 ? h.slice(0, end + 1) : '';
  }
  return h.split(':')[0];
}

/** Whether a request with this Host header is answered, for a server bound to `bindHost`. */
export function hostAllowed(host, bindHost) {
  if (!listensLocally(bindHost)) return true;
  return THIS_COMPUTER.has(hostName(host));
}

/** What a refused request is told. */
export const NOT_THIS_COMPUTER = 'Golaam answers only at its own address on this computer (http://127.0.0.1 or http://localhost).';
