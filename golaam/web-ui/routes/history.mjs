// ─────────────────────────────────────────────────────────────────────────────
// History search: everything you sent, page and terminal, every chat
// ─────────────────────────────────────────────────────────────────────────────
// GET /api/history?q=<words>&limit=<n>: { ok, total, matches: [{ text, at,
// where, title }] }, newest first, a message you sent more than once listed
// once (its newest). Board "Batch 1, drawn", B (B1a), for Ctrl+R on both
// screens and the page's ↑ ↓ recall.
//
// The engine keeps every chat (OpenCode's sessions); this keeps one index of
// them, <home>/history-index.json, and reads again only the chats that changed
// since (a session's time.updated), so a search is instant after the first. Per
// chat: your own messages (text parts the engine did not add) for search, and
// its sums for /stats (routes/chat-stats.mjs: GET /api/stats?days=30, board
// "Batch 1", D). Helpers' sessions are in it for /stats, as OpenCode counts
// them; search leaves them out (their messages are Golaam's task prompts). Where: the screen the chat was
// started on (routes/chat-screens.mjs), "phone" for a message from Telegram,
// none for a chat older than that note.
// A chat off the record (golaam/memory/off-record.mjs), and its helpers: only
// its numbers are kept (costs and tokens by day: never a word, a title or a
// tool), for the spend warning and tokens today (board "One Golaam", step 3,
// T1a); kept after it is erased, until those numbers are too old to count.
// Search, /stats and /insights never see it.
// Behind the page's token, like every /api route.
// ─────────────────────────────────────────────────────────────────────────────
import fs from 'node:fs';
import path from 'node:path';
import { readScreens } from './chat-screens.mjs';
import { statsFrom, summarizeChat } from './chat-stats.mjs';

export const INDEX_FILE = 'history-index.json';
/** 2: chats' sums for /stats and helpers' sessions joined the index; 3: /insights' hours,
 * weekdays, failed answers and tidy-ups; 4: costs by day and provider for the spend
 * warning (an older index is read again once). */
const INDEX_VERSION = 5;
/** The hidden first line of a message from the phone (routes/opencode.mjs PHONE_MARK). */
const PHONE_MARK = '<!-- golaam: from=telegram -->';
const READ_AT_ONCE = 4;
/** An erased off-the-record chat's numbers, kept this long: a month's spend, with room. */
const OFF_KEEP_MS = 62 * 86_400_000;

/** The sessions off the record among the engine's rows: listed ones and every helper under them. */
function offRecordIds(rows, offRecord) {
  const listed = new Set((offRecord?.list() ?? []).map(c => c.session));
  if (!listed.size) return listed;
  const parent = new Map(rows.map(r => [r.id, r.parentID]));
  const off = new Set();
  for (const r of rows) {
    let id = r.id;
    for (let depth = 0; id && depth < 16; depth++) {
      if (listed.has(id)) { off.add(r.id); break; }
      id = parent.get(id);
    }
  }
  return off;
}

/** What you typed in one message: its own text parts, joined. */
export function userText(message) {
  if (message?.info?.role !== 'user') return '';
  return (message.parts ?? [])
    .filter(p => p?.type === 'text' && !p.synthetic && !p.ignored && typeof p.text === 'string')
    .map(p => p.text)
    .join('\n')
    .trim();
}

/** Newest first, each message once (its newest); `q` matched in any case. */
export function searchSent(entries, q, limit) {
  const newest = [...entries].sort((a, b) => b.at - a.at);
  const seen = new Set();
  const unique = newest.filter(e => (seen.has(e.text) ? false : (seen.add(e.text), true)));
  const needle = String(q ?? '').trim().toLowerCase();
  const matches = needle ? unique.filter(e => e.text.toLowerCase().includes(needle)) : unique;
  return { total: unique.length, matches: matches.slice(0, limit) };
}

export function createHistoryRoutes({ engine, home, offRecord = null, now = () => Date.now() }) {
  const file = path.join(home, INDEX_FILE);
  let index = null;
  let updating = null;

  function load() {
    if (index) return index;
    try {
      const kept = JSON.parse(fs.readFileSync(file, 'utf8'));
      index = kept?.v === INDEX_VERSION && kept.sessions && typeof kept.sessions === 'object' ? kept : { v: INDEX_VERSION, sessions: {} };
    } catch {
      index = { v: INDEX_VERSION, sessions: {} };
    }
    return index;
  }

  function save() {
    try {
      const tmp = `${file}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(index), 'utf8');
      fs.renameSync(tmp, file);
    } catch { /* kept in memory; written next time */ }
  }

  async function readChat(row, off) {
    const list = await engine.request(`/session/${row.id}/message`, { directory: row.directory ?? undefined }).catch(() => null);
    if (!Array.isArray(list)) return null;
    if (off) {
      const { costs, dayTokens } = summarizeChat(list);
      return { offRecord: true, updated: row.time?.updated ?? 0, parent: Boolean(row.parentID), costs, dayTokens };
    }
    const entries = [];
    for (const m of list) {
      let text = userText(m);
      if (!text) continue;
      const phone = text.startsWith(PHONE_MARK);
      if (phone) text = text.slice(PHONE_MARK.length).trim();
      if (text) entries.push({ text, at: m.info?.time?.created ?? 0, ...(phone ? { phone: true } : {}) });
    }
    return { updated: row.time?.updated ?? 0, title: row.title ?? '', parent: Boolean(row.parentID), tokens: row.tokens ?? null, ...summarizeChat(list), entries };
  }

  /** Read again the chats that changed; forget the ones that are gone. */
  function update() {
    if (updating) return updating;
    updating = (async () => {
      const current = load();
      const rows = await engine.request('/experimental/session?limit=20000').catch(() => null);
      if (!Array.isArray(rows)) return;
      const live = rows.filter(r => r?.id);
      const off = offRecordIds(live, offRecord);
      const changed = live.filter(r => current.sessions[r.id]?.updated !== (r.time?.updated ?? 0) || (off.has(r.id) && !current.sessions[r.id]?.offRecord));
      for (let i = 0; i < changed.length; i += READ_AT_ONCE) {
        const read = await Promise.all(changed.slice(i, i + READ_AT_ONCE).map(row => readChat(row, off.has(row.id))));
        changed.slice(i, i + READ_AT_ONCE).forEach((row, k) => { if (read[k]) current.sessions[row.id] = read[k]; });
      }
      const ids = new Set(live.map(r => r.id));
      let removed = false;
      for (const [id, s] of Object.entries(current.sessions)) {
        if (ids.has(id)) continue;
        // An erased off-the-record chat's numbers stay while they still count.
        if (s.offRecord && now() - (s.updated ?? 0) < OFF_KEEP_MS) continue;
        delete current.sessions[id];
        removed = true;
      }
      if (changed.length || removed) save();
    })().finally(() => { updating = null; });
    return updating;
  }

  async function search(q, limit) {
    await update();
    const screens = readScreens(home);
    const sessions = load().sessions;
    const entries = Object.entries(sessions).filter(([, s]) => !s.parent && !s.offRecord).flatMap(([sessionID, s]) => s.entries.map(e => ({ ...e, sessionID })));
    const { total, matches } = searchSent(entries, q, limit);
    return {
      ok: true,
      total,
      matches: matches.map(e => ({ text: e.text, at: e.at, where: e.phone ? 'phone' : screens[e.sessionID] ?? null, title: sessions[e.sessionID]?.title ?? '' })),
    };
  }

  /** /stats for the last `days` days, or all time. */
  async function stats(days) {
    return { ok: true, ...statsFrom(await chats(), { days }) };
  }

  /** The index's chats, read up to date, none off the record (/stats, /insights: routes/insights.mjs). */
  async function chats() {
    await update();
    return Object.fromEntries(Object.entries(load().sessions).filter(([, s]) => !s.offRecord));
  }

  /** Every chat's numbers, off the record too (the spend warning, tokens today). */
  async function usage() {
    await update();
    return load().sessions;
  }

  return {
    search,
    stats,
    chats,
    usage,
    // Read now (an off-the-record chat's last numbers, before it is erased).
    update,
    async handle(req, res, url) {
      if (url.pathname === '/api/stats' && req.method === 'GET') {
        const days = Number(url.searchParams.get('days')) || undefined;
        const answer = await stats(days).catch(err => ({ ok: false, error: `Golaam could not read your chats: ${err?.message ?? err}` }));
        res.writeHead(answer.ok ? 200 : 502, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify(answer));
        return true;
      }
      if (url.pathname !== '/api/history' || req.method !== 'GET') return false;
      const limit = Math.min(200, Math.max(1, Number(url.searchParams.get('limit')) || 50));
      const answer = await search(url.searchParams.get('q') ?? '', limit).catch(err => ({ ok: false, error: `Golaam could not read your chats: ${err?.message ?? err}` }));
      res.writeHead(answer.ok ? 200 : 502, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(answer));
      return true;
    },
  };
}
