// ─────────────────────────────────────────────────────────────────────────────
// Off the record: the chats Golaam keeps nothing of
// ─────────────────────────────────────────────────────────────────────────────
// Board "One Golaam" step 3 (https://claude.ai/artifact/AuzRSkDArBhf9crE9m7ikB,
// the user's choices: the name "Off the record", T1a spend still counted, T3a a
// reload keeps it). One list in golaam-next's home, <home>/off-record.json, of
// the engine's sessions that are off the record while they are open: { session,
// chat (the page's chat id), cwd, window (the Next terminal's window that started
// it, /offrecord), at }. Read fresh every time, as other
// processes read it too (the memory plugin inside the engine; the server).
//
// A session is off the record when it, or a session above it (a helper's
// parent, at any depth), is on the list. Written synchronously, so a chat is on
// the list before its first message is sent. A chat leaves the list only when
// it is erased (web-ui/routes/off-record.mjs); whatever is still listed when
// Golaam starts was left by a stop that could not erase it, and goes then.
// ─────────────────────────────────────────────────────────────────────────────
import fs from 'node:fs';
import path from 'node:path';

export const OFF_RECORD_FILE = 'off-record.json';
const MAX_DEPTH = 16;

export function createOffRecord({ home, now = () => Date.now() }) {
  const file = path.join(home, OFF_RECORD_FILE);

  function list() {
    try {
      const kept = JSON.parse(fs.readFileSync(file, 'utf8'));
      return Array.isArray(kept?.chats) ? kept.chats.filter(c => c && typeof c.session === 'string' && c.session) : [];
    } catch {
      return [];
    }
  }

  function write(chats) {
    fs.mkdirSync(home, { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ chats }), 'utf8');
    fs.renameSync(tmp, file);
  }

  /** One session on the list (its page chat or terminal window, and its folder, with it). */
  function add({ session, chat = null, cwd = null, window = null }) {
    if (!session) return;
    const chats = list().filter(c => c.session !== session);
    chats.push({ session, chat, cwd, ...(window ? { window } : {}), at: now() });
    write(chats);
  }

  function remove(session) {
    const chats = list();
    const left = chats.filter(c => c.session !== session);
    if (left.length !== chats.length) write(left);
  }

  /** This very session is listed (no parents looked at). */
  function listed(session) {
    return Boolean(session) && list().some(c => c.session === session);
  }

  /** The listed entry for a page chat id, or null. */
  function ofChat(chat) {
    return chat ? list().find(c => c.chat === chat) ?? null : null;
  }

  /**
   * Off the record: the session or one above it is listed. `parentOf(id)`
   * gives a session's parent id (may be async); without it, the session alone.
   * A lookup that fails counts as not listed above, never as an error.
   */
  async function isOff(session, parentOf) {
    if (!session) return false;
    const ids = new Set(list().map(c => c.session));
    if (!ids.size) return false;
    let id = session;
    for (let depth = 0; id && depth < MAX_DEPTH; depth++) {
      if (ids.has(id)) return true;
      if (typeof parentOf !== 'function') return false;
      id = await Promise.resolve(parentOf(id)).catch(() => null);
    }
    return false;
  }

  return { file, list, add, remove, listed, ofChat, isOff };
}
