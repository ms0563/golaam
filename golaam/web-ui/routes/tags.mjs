// ─────────────────────────────────────────────────────────────────────────────
// /tag: a word on a chat, to find it again (board "Batch 2, drawn", A; A1a)
// ─────────────────────────────────────────────────────────────────────────────
// Tags live in OpenCode's own place for a chat, its session metadata
// (PATCH /session/:id { metadata }), under golaamTags, so they stay with the
// chat. The engine replaces the whole metadata, so the rest of it is read and
// kept. (It also marks the chat as just updated: tagging moves it to the top of
// Past chats. OpenCode's own behaviour.)
//   POST /api/tags { chat | session + directory, tag }: add; { ok, tags }
//   POST /api/tags/remove { … }: take one off
//   GET /api/tags[?chat=|session=]: { ok, tags: [{ tag, count }], mine }
//   GET /api/tags?tag=<tag>: { ok, chats: [{ id, title, updated, directory }] }
// Your chats only (helpers left out). Behind the page's token.
// ─────────────────────────────────────────────────────────────────────────────
import { bodyParams, changeMetadata, chatSession } from './chat-session.mjs';

export const TAGS_KEY = 'golaamTags';
const MAX_TAG = 32;

/** One word: lower case, any language's letters and digits, spaces as dashes. */
export function cleanTag(raw) {
  return String(raw ?? '').trim().toLowerCase()
    .replace(/\s+/g, '-')
    .replace(/[^\p{L}\p{M}\p{N}_-]/gu, '')
    .replace(/^-+|-+$/g, '')
    .slice(0, MAX_TAG);
}

const tagsOf = s => (Array.isArray(s?.metadata?.[TAGS_KEY]) ? s.metadata[TAGS_KEY].filter(t => typeof t === 'string') : []);

export function createTagRoutes({ engine, readJson }) {
  const yours = async () => {
    const rows = await engine.request('/experimental/session?roots=true&limit=5000');
    return (Array.isArray(rows) ? rows : []).filter(s => s?.id && !s.parentID);
  };

  async function change(session, tag, add) {
    const meta = await changeMetadata(engine, session, m => {
      const now = tagsOf({ metadata: m });
      return { ...m, [TAGS_KEY]: add ? (now.includes(tag) ? now : [...now, tag]) : now.filter(t => t !== tag) };
    });
    return tagsOf({ metadata: meta });
  }

  return {
    async handle(req, res, url) {
      const json = (status, body) => { res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(body)); return true; };
      const remove = url.pathname === '/api/tags/remove';
      if (url.pathname === '/api/tags' && req.method === 'GET') {
        try {
          const chats = await yours();
          const one = url.searchParams.get('tag');
          if (one) {
            const tag = cleanTag(one);
            return json(200, { ok: true, chats: chats.filter(s => tagsOf(s).includes(tag)).sort((a, b) => (b.time?.updated ?? 0) - (a.time?.updated ?? 0)).map(s => ({ id: s.id, title: s.title ?? '', updated: s.time?.updated ?? 0, directory: s.directory ?? null })) });
          }
          const counts = new Map();
          for (const s of chats) for (const t of tagsOf(s)) counts.set(t, (counts.get(t) ?? 0) + 1);
          const named = url.searchParams.get('chat') || url.searchParams.get('session');
          const session = named ? chatSession(engine, url.searchParams) : null;
          const mine = session ? tagsOf(chats.find(s => s.id === session.sessionID)) : [];
          return json(200, { ok: true, tags: [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([tag, count]) => ({ tag, count })), mine });
        } catch (err) {
          return json(502, { ok: false, error: `Golaam could not read your chats: ${err?.message ?? err}` });
        }
      }
      if (!((url.pathname === '/api/tags' || remove) && req.method === 'POST')) return false;
      const body = await readJson(req).catch(() => ({}));
      const tag = cleanTag(body?.tag);
      if (!tag) return json(400, { ok: false, error: 'Type a word after /tag, e.g. /tag study' });
      const session = chatSession(engine, bodyParams(body));
      if (session === undefined) return json(400, { ok: false, error: 'That chat could not be found.' });
      if (session === null) return json(409, { ok: false, error: 'Send a message first: then this chat can be tagged.' });
      try {
        return json(200, { ok: true, tags: await change(session, tag, !remove) });
      } catch (err) {
        return json(502, { ok: false, error: `Golaam could not tag this chat: ${err?.message ?? err}` });
      }
    },
  };
}
