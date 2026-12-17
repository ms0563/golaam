// ─────────────────────────────────────────────────────────────────────────────
// The engine session behind a request, for the routes that read a chat
// (/api/context, /api/btw): one way to find it, for both screens
// ─────────────────────────────────────────────────────────────────────────────
// The page names its chat (chat=<page chat id>), the Next terminal its engine
// session and folder (session=ses_…&directory=…). OpenCode files a session
// under its folder, so it is always asked in that folder.
// ─────────────────────────────────────────────────────────────────────────────
import { isSessionID } from './terminal.mjs';

/**
 * { sessionID, directory }; null when the page holds no such chat (yet);
 * undefined when the request names neither a chat nor a valid session.
 * `params` is anything with get(name): a URL's searchParams, or a body's.
 */
export function chatSession(engine, params) {
  const chat = params.get('chat');
  if (chat) {
    const sessionID = engine.sessionFor(chat);
    if (!sessionID) return null;
    return { sessionID, directory: engine.openChats().find(c => c.chatId === chat)?.cwd };
  }
  const sessionID = params.get('session');
  if (!isSessionID(sessionID)) return undefined;
  return { sessionID, directory: params.get('directory') || undefined };
}

/** The last answer with tokens, the way the terminal's own bar finds it. */
export async function lastAnswer(engine, { sessionID, directory }) {
  const list = await engine.request(`/session/${sessionID}/message`, { directory });
  return [...(Array.isArray(list) ? list : [])].reverse().map(m => m.info).find(i => i?.role === 'assistant' && (i.tokens?.output ?? 0) > 0);
}

/**
 * Change a chat's own slot (OpenCode's session metadata: /tag's words, /color):
 * the engine replaces it whole, so the rest is read and kept. `change` takes the
 * metadata and gives the new one; a key set to undefined is taken out. Nothing
 * is sent when nothing changed (a PATCH moves the chat to the top of Past chats).
 */
export async function changeMetadata(engine, { sessionID, directory }, change) {
  const s = await engine.request(`/session/${sessionID}`, { directory });
  const now = s?.metadata ?? {};
  const next = Object.fromEntries(Object.entries(change({ ...now })).filter(([, v]) => v !== undefined));
  if (JSON.stringify(next) !== JSON.stringify(now)) {
    await engine.request(`/session/${sessionID}`, { method: 'PATCH', directory, body: { metadata: next } });
  }
  return next;
}

/** A JSON body read as params (chat, session, directory). */
export const bodyParams = body => ({ get: name => (typeof body?.[name] === 'string' ? body[name] : null) });
