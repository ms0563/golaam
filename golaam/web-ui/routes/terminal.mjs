// ─────────────────────────────────────────────────────────────────────────────
// The Golaam terminal's doorway into Golaam (golaam/terminal/golaam-terminal.tsx)
// ─────────────────────────────────────────────────────────────────────────────
// POST /api/terminal/mode {sessionID, mode}: the mode picked in the terminal
// (shift+tab) for the chat it shows. Golaam then sets that mode's rules on the
// chat's engine session and answers its asks from the mode, exactly as for a
// page chat (routes/opencode.mjs setTerminalMode). The answer says which agent
// the terminal should send with (Plan first uses the plan agent), and, for a
// chat the page owns, the page's own mode, which the terminal cannot change.
//
// POST /api/terminal/fallback {sessionID, error}: a terminal chat failed (the
// engine's session.error): the card's rows. /refresh {sessionID}: the card again
// after a provider or key was added from it. /answer {sessionID, choice}: the
// choice (routes/fallback.mjs createTerminalFallback, board "Fallback, compared").
//
// POST /api/terminal/off-record {directory, window}: /offrecord (board "Off the
// record" v3), a new chat off the record in the terminal's folder, made by the
// engine (routes/opencode.mjs startOffRecord): { sessionID } to open. /leave
// {sessionID, to}: the terminal moved from it to `to` (another chat; null: its
// opening screen): erased unless `to` is inside it (routes/off-record.mjs).
// Behind the page's token, like every /api route.
// ─────────────────────────────────────────────────────────────────────────────
import path from 'node:path';
import { MODES } from './opencode-modes.mjs';

/** An engine session id as OpenCode makes them. */
export const isSessionID = id => typeof id === 'string' && /^ses_[A-Za-z0-9]{6,64}$/.test(id);

const SAFE_WINDOW = /^[A-Za-z0-9_-]{1,64}$/;

export function createTerminalRoutes({ readJson, setMode, fallback = null, offRecord = null }) {
  return {
    async handle(req, res, url) {
      const json = (status, body) => { res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(body)); };
      const card = /^\/api\/terminal\/fallback(\/(refresh|answer))?$/.exec(url.pathname);
      if (fallback && card && req.method === 'POST') {
        const body = await readJson(req).catch(() => ({}));
        if (!isSessionID(body?.sessionID)) return json(400, { ok: false, error: 'Needs a chat (sessionID).' }), true;
        try {
          const answer = card[2] === 'answer' ? await fallback.answer(body.sessionID, body.choice ?? {})
            : card[2] === 'refresh' ? await fallback.refresh(body.sessionID)
              : await fallback.failed(body.sessionID, body.error ?? null);
          return json(200, { ok: true, ...answer }), true;
        } catch (err) {
          return json(502, { ok: false, error: `Golaam could not answer for that model: ${err?.message ?? err}` }), true;
        }
      }
      const off = /^\/api\/terminal\/off-record(\/leave)?$/.exec(url.pathname);
      if (offRecord && off && req.method === 'POST') {
        const body = await readJson(req).catch(() => ({}));
        if (off[1]) {
          const to = body?.to ?? null;
          if (!isSessionID(body?.sessionID) || (to !== null && !isSessionID(to))) return json(400, { ok: false, error: 'Needs the chat left (sessionID).' }), true;
          return json(200, { ok: true, erased: Boolean(await offRecord.leave(body.sessionID, to).catch(() => false)) }), true;
        }
        const dir = body?.directory;
        if (typeof dir !== 'string' || dir.length > 1024 || !path.isAbsolute(dir) || !SAFE_WINDOW.test(body?.window ?? '')) {
          return json(400, { ok: false, error: "Needs the terminal's folder and window." }), true;
        }
        try {
          return json(200, { ok: true, ...(await offRecord.start({ cwd: dir, window: body.window })) }), true;
        } catch (err) {
          return json(502, { ok: false, error: `Golaam could not start a chat off the record: ${err?.message ?? err}` }), true;
        }
      }
      if (url.pathname !== '/api/terminal/mode' || req.method !== 'POST') return false;
      const body = await readJson(req).catch(() => ({}));
      if (!isSessionID(body?.sessionID) || !MODES.includes(body?.mode)) return json(400, { ok: false, error: 'Needs a chat (sessionID) and one of the modes.' }), true;
      try {
        return json(200, { ok: true, ...(await setMode(body.sessionID, body.mode)) }), true;
      } catch (err) {
        return json(502, { ok: false, error: `Golaam could not set the mode: ${err?.message ?? err}` }), true;
      }
    },
  };
}
