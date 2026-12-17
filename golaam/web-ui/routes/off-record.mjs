// ─────────────────────────────────────────────────────────────────────────────
// Off the record: leaving such a chat erases it, with every copy Golaam has
// ─────────────────────────────────────────────────────────────────────────────
// Board "One Golaam" step 3 (https://claude.ai/artifact/AuzRSkDArBhf9crE9m7ikB).
// The list is golaam/memory/off-record.mjs; the engine starts such a chat
// (routes/opencode.mjs runTurn offRecord) and keeps it out of Past chats; the
// chat index keeps only its numbers (routes/history.mjs); Claude on the plan
// writes no transcript of it (providers/claude-plan persistSession).
//
// Erasing one: its last numbers into the chat index first (T1a: spend still
// counted), then the engine's session (OpenCode deletes its helpers with it),
// then the files attached to it (<home>/attachments/<page chat id>), and only
// then off the list; then the engine's database emptied of it (its deleted
// bytes are zeros with secure_delete; its log folded in and truncated). A session the engine could not delete stays listed, and
// the next sweep tries again. Swept: when Golaam stops, and when it starts
// (whatever a crash or a cut power left).
//
// The Next terminal's (/offrecord, board v3): erased when the terminal moves to
// another chat, a new one or its opening screen (POST /api/terminal/off-record/leave,
// routes/terminal.mjs), and when its window closes (its presence connection
// ends, routes/presence.mjs, which knows each terminal window by its id).
//
// GET /api/off-record?chat=<page chat id>: { ok, on, entries } — the page after
// a reload (T3a: a reload keeps it) draws it again, marked. Behind the token.
// ─────────────────────────────────────────────────────────────────────────────
import fsp from 'node:fs/promises';
import path from 'node:path';

const SAFE_CHAT = /^[A-Za-z0-9_-]{1,128}$/;

// `compact`: after an erase, the engine's database emptied of it (routes/engine-db.mjs).
export function createOffRecordRoutes({ engine, offRecord, history = null, attachDir = null, compact = null, log = () => {} }) {
  const tidy = async () => {
    if (compact && !(await compact().catch(() => false))) log('[off-record] the engine\'s database log could not be emptied yet; the next erase tries again');
  };
  const erasing = new Map(); // session -> Promise

  async function eraseNow(entry) {
    await history?.update().catch(() => {});
    if (entry.chat) engine.forget(entry.chat);
    try {
      await engine.request(`/session/${entry.session}`, { method: 'DELETE', ...(entry.cwd ? { directory: entry.cwd } : {}) });
    } catch (err) {
      // Already gone is erased; anything else is tried again at the next sweep.
      if (!/\b404\b/.test(String(err?.message))) {
        log(`[off-record] ${entry.session} not erased yet: ${err?.message ?? err}`);
        return false;
      }
    }
    if (attachDir && entry.chat && SAFE_CHAT.test(entry.chat)) {
      await fsp.rm(path.join(attachDir, entry.chat), { recursive: true, force: true }).catch(() => {});
    }
    offRecord.remove(entry.session);
    return true;
  }

  /** Erase one listed chat; the same erase is never run twice at once. */
  function erase(entry) {
    if (!erasing.has(entry.session)) {
      erasing.set(entry.session, eraseNow(entry).finally(() => erasing.delete(entry.session)));
    }
    return erasing.get(entry.session);
  }

  /** The page left its chat (New chat, another chat opened): erased if it was off the record. */
  async function leave(chat) {
    const entry = offRecord.ofChat(chat);
    if (!entry) return false;
    const done = await erase(entry);
    if (done) await tidy();
    return done;
  }

  /** `to` is `session` itself or a helper under it (at any depth); a failed lookup counts as not. */
  async function isWithin(to, session) {
    for (let id = to, depth = 0; id && depth < 16; depth++) {
      if (id === session) return true;
      id = (await engine.request(`/session/${id}`).catch(() => null))?.parentID ?? null;
    }
    return false;
  }

  /**
   * The Next terminal moved from `session` to `to` (another chat, a new one; null:
   * the opening screen): erased if it was off the record, unless `to` is a helper
   * inside it (a step's own chat, opened to look at).
   */
  async function leaveSession(session, to) {
    const entry = offRecord.list().find(c => c.session === session);
    if (!entry || (to && (await isWithin(to, session)))) return false;
    const done = await erase(entry);
    if (done) await tidy();
    return done;
  }

  /** A Next terminal window closed (its presence connection ended): the chats it started off the record. */
  async function leaveWindow(window) {
    const mine = window ? offRecord.list().filter(c => c.window === window) : [];
    if (!mine.length) return 0;
    const done = (await Promise.all(mine.map(erase))).filter(Boolean).length;
    if (done) await tidy();
    return done;
  }

  /** Every listed chat: at start (left by a stop that could not erase it) and at stop. */
  async function sweep() {
    const all = offRecord.list();
    if (!all.length) return 0;
    const done = (await Promise.all(all.map(erase))).filter(Boolean).length;
    if (done) await tidy();
    return done;
  }

  async function handle(req, res, url) {
    if (url.pathname !== '/api/off-record' || req.method !== 'GET') return false;
    const chat = url.searchParams.get('chat') ?? '';
    const entry = SAFE_CHAT.test(chat) ? offRecord.ofChat(chat) : null;
    // Only the chat the engine holds now: a listed one from before a restart is about to be erased.
    const held = entry && engine.sessionFor(chat) === entry.session;
    const shown = held ? await engine.transcript(entry.session, entry.cwd).catch(() => null) : null;
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify({ ok: true, on: Boolean(held), entries: shown?.ok ? shown.entries : [] }));
    return true;
  }

  return { leave, leaveSession, leaveWindow, sweep, erase, handle };
}
