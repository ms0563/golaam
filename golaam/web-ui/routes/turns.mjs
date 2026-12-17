// ─────────────────────────────────────────────────────────────────────────────
// Golaam-Web's chat turns: a tab's chat id, and the event stream a turn is sent on
// ─────────────────────────────────────────────────────────────────────────────
// A turn runs on the engine (routes/opencode.mjs: one OpenCode server, a
// session per chat). What is left here is what the page and the engine share:
// the id a browser tab's chat goes by, the check that keeps an id usable as a
// folder name (uploads), and the server-sent event stream. The old Golaam's
// warm CLI per tab, its launcher and its approver went with golaam-next's
// cleanup (2026-10-02). Covered by turns.test.mjs.
// ─────────────────────────────────────────────────────────────────────────────

import crypto from 'node:crypto';

/** A new chat id, in the shape chat.js's newSessionId() makes too: `s_<base36>_<hex>`. */
export function newClientSessionId() {
  return `s_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`;
}

/**
 * Whether a client-supplied chat id is safe to use as a directory name.
 *
 * REJECTS rather than sanitises. The id arrives in the X-Session-Id header and
 * is joined onto the attachments folder, so `X-Session-Id: ../../../foo` would
 * escape it. Stripping separators instead would silently retarget the write to
 * a different folder than the client named, so a mismatch is a 400, not a
 * guess. The length ceiling keeps a long id from pushing the path past the
 * filesystem's limit.
 */
export function isSafeSessionId(id) {
  return typeof id === 'string' && id.length <= 64 && /^[A-Za-z0-9_-]+$/.test(id);
}

/** The event stream a turn is sent on: one "event:" and one "data:" line per event. */
export function makeSSE(res) {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-store',
    'Connection': 'keep-alive',
  });
  return {
    send(event, data) {
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    },
    end() { res.end(); },
  };
}
