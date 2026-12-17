// ─────────────────────────────────────────────────────────────────────────────
// /color: a colour for one chat (board "Batch 3, drawn", A; A1a)
// ─────────────────────────────────────────────────────────────────────────────
// Kept in the chat's own slot, OpenCode's session metadata, under golaamColor,
// beside /tag's words (routes/tags.mjs; both through chat-session.mjs
// changeMetadata). Like tagging, colouring marks the chat as just updated, so
// it moves to the top of Past chats (OpenCode's own behaviour).
//   POST /api/color { chat | session + directory, color }: 'none' takes it off
//   GET  /api/color?chat=|session=&directory=  → { ok, color }
// Past chats get it from routes/opencode.mjs listSessions. Behind the page's token.
// ─────────────────────────────────────────────────────────────────────────────
import { bodyParams, changeMetadata, chatSession } from './chat-session.mjs';
import { COLOR_CHOICES, COLOR_KEY, cleanColor } from '../public/sections/chat-color.mjs';

export function createChatColorRoutes({ engine, readJson }) {
  return {
    async handle(req, res, url) {
      if (url.pathname !== '/api/color' || !['GET', 'POST'].includes(req.method)) return false;
      const json = (status, body) => { res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(body)); return true; };
      const body = req.method === 'POST' ? await readJson(req).catch(() => ({})) : null;
      const session = chatSession(engine, body ? bodyParams(body) : url.searchParams);
      if (session === undefined) return json(400, { ok: false, error: 'That chat could not be found.' });
      if (session === null) return body ? json(404, { ok: false, error: 'Send a message first: then this chat can have a colour.' }) : json(200, { ok: true, color: null });
      try {
        if (!body) {
          const s = await engine.request(`/session/${session.sessionID}`, { directory: session.directory });
          return json(200, { ok: true, color: cleanColor(s?.metadata?.[COLOR_KEY]) });
        }
        const off = /^(none|off)$/i.test(String(body?.color ?? '').trim());
        const color = off ? null : cleanColor(body?.color);
        if (!off && !color) return json(400, { ok: false, error: COLOR_CHOICES });
        await changeMetadata(engine, session, meta => ({ ...meta, [COLOR_KEY]: color ?? undefined }));
        return json(200, { ok: true, color });
      } catch (err) {
        return json(502, { ok: false, error: `Golaam could not colour this chat: ${err?.message ?? err}` });
      }
    },
  };
}
