// ─────────────────────────────────────────────────────────────────────────────
// One-time codes: Golaam's page opened without its key in the address
// (security L2). The key (the token every /api request needs) used to travel
// as ?token= in the address every opener gave a browser: the Start menu's
// Golaam (open-golaam.ps1), the Next terminal's doors (terminal/page.ts), the
// app (app/main.cjs). There it sits on the browser's command line (other
// accounts see command lines on Mac and Linux) and in that browser's history.
// Now an opener, which has the key (web-server.json, owner-only), asks for a
// code here and opens the page with ?code=; the page swaps it for the key
// once (public/page-token.mjs). A code works once, for a minute.
//
// A link code does the same for one picture opened in a new tab (in the app,
// that tab is the user's own browser): ?once= opens that one address, nothing
// else, for a minute.
//
//   POST /api/open-code          {to?}  (with the key)  -> { code }
//   POST /api/open-code/redeem   {code} (no key: the code is the proof) -> { token }
// ─────────────────────────────────────────────────────────────────────────────

import crypto from 'node:crypto';

export const PAGE = 'page';
const MINUTE = 60_000;
/** What a link code may open: a chat's picture (transcript.mjs). Nothing that changes anything. */
const LINKABLE = new Set(['/api/image']);

/** An address as what it asks for: its path and its parameters, whatever their spelling. */
function asked(pathname, params) {
  const entries = [...params].filter(([name]) => name !== 'once' && name !== 'token').sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return JSON.stringify([pathname, entries]);
}

export function createOpenCodes({ token, readJson, now = Date.now, ttlMs = MINUTE }) {
  const codes = new Map(); // code -> { to: PAGE | asked(...), until }

  const sweep = () => {
    const t = now();
    for (const [code, entry] of codes) if (entry.until <= t) codes.delete(code);
  };
  const live = code => {
    if (typeof code !== 'string' || !code) return undefined;
    const entry = codes.get(code);
    if (!entry) return undefined;
    if (entry.until <= now()) {
      codes.delete(code);
      return undefined;
    }
    return entry;
  };

  /** A new code for the page (to: 'page') or for one linkable address; null for anything else. */
  function mint(to = PAGE, ms = ttlMs) {
    let target = PAGE;
    if (to !== PAGE) {
      let url;
      try {
        url = new URL(String(to), 'http://golaam.invalid');
      } catch {
        return null;
      }
      if (url.origin !== 'http://golaam.invalid' || !LINKABLE.has(url.pathname)) return null;
      target = asked(url.pathname, url.searchParams);
    }
    sweep();
    const code = crypto.randomBytes(24).toString('base64url');
    codes.set(code, { to: target, until: now() + ms });
    return code;
  }

  /** The key, for a page code, once; null otherwise. */
  function redeem(code) {
    const entry = live(code);
    if (!entry || entry.to !== PAGE) return null;
    codes.delete(code);
    return token;
  }

  /** Whether a request is a GET of the very address a link code was made for (?once=). */
  function opens(method, url) {
    if (method !== 'GET' && method !== 'HEAD') return false;
    const entry = live(url.searchParams.get('once'));
    return Boolean(entry && entry.to !== PAGE && entry.to === asked(url.pathname, url.searchParams));
  }

  const send = (res, status, body) => {
    res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(body));
  };

  /** Before the key check: the page swapping its code. */
  async function handleRedeem(req, res, url) {
    if (req.method !== 'POST' || url.pathname !== '/api/open-code/redeem') return false;
    const body = await readJson(req).catch(() => ({}));
    const key = redeem(body?.code);
    if (key) send(res, 200, { token: key });
    else send(res, 403, { error: 'That code has been used or is too old. Open Golaam again.' });
    return true;
  }

  /** After the key check: an opener asking for a code. */
  async function handleMint(req, res, url) {
    if (req.method !== 'POST' || url.pathname !== '/api/open-code') return false;
    const body = await readJson(req).catch(() => ({}));
    const code = mint(body?.to ?? PAGE);
    if (code) send(res, 200, { code });
    else send(res, 400, { error: 'Only the page or a picture can be opened with a code.' });
    return true;
  }

  return { mint, redeem, opens, handleRedeem, handleMint };
}

/** The line a start prints: the key only on a screen a person watches, never into a log file. */
export function readyLine({ host, port, token, screen }) {
  const base = `http://${host}:${port}/`;
  return screen
    ? [`golaam-web ready at ${base}?token=${token}`, '  ^ open this exact URL — the token is required.']
    : [`golaam-web ready at ${base}`, "  Its key is kept out of this log: open Golaam from the Start menu, the app or the Next terminal (they read web-server.json)."];
}
