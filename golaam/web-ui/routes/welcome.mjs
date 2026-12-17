// ─────────────────────────────────────────────────────────────────────────────
// Welcome back: what the note says, put together from what is saved
// (board "Batch 1, drawn", E; E2a: no model call, nothing sent anywhere)
// ─────────────────────────────────────────────────────────────────────────────
// GET /api/welcome?since=<ms>&chat=<page chat id> (or session=…&directory=…,
// the Next terminal): { ok, chat: { title, model, asked, answered } | null,
// finished }. The chat: its title, the model that last answered (by its
// catalogue name), your last question and the answer to it. Finished: the
// background work that ended since you left (Activity's items, done or failed).
// The words are public/sections/welcome.mjs's, for both screens.
// Behind the page's token, like every /api route.
// ─────────────────────────────────────────────────────────────────────────────
import { chatSession } from './chat-session.mjs';
import { userText } from './history.mjs';

const answerText = m => (m?.parts ?? []).filter(p => p?.type === 'text' && !p.synthetic && typeof p.text === 'string').map(p => p.text).join('').trim();

export function createWelcomeRoutes({ engine, readActivity }) {
  async function recall(session) {
    const list = await engine.request(`/session/${session.sessionID}/message`, { directory: session.directory });
    const messages = Array.isArray(list) ? list : [];
    const lastAsked = messages.findLastIndex(m => userText(m));
    if (lastAsked < 0) return null;
    const answer = messages.slice(lastAsked + 1).filter(m => m.info?.role === 'assistant').findLast(m => answerText(m));
    const info = await engine.request(`/session/${session.sessionID}`, { directory: session.directory }).catch(() => null);
    const modelInfo = answer?.info ?? messages.findLast(m => m.info?.role === 'assistant')?.info;
    const catalog = modelInfo ? await engine.catalog().catch(() => null) : null;
    const name = catalog?.all?.find(p => p.id === modelInfo?.providerID)?.models?.[modelInfo?.modelID]?.name;
    return {
      title: info?.title ?? '',
      model: name || modelInfo?.modelID || '',
      asked: userText(messages[lastAsked]),
      answered: answer ? answerText(answer) : '',
    };
  }

  return {
    async handle(req, res, url) {
      if (url.pathname !== '/api/welcome' || req.method !== 'GET') return false;
      const json = (status, body) => { res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(body)); return true; };
      const since = Number(url.searchParams.get('since')) || 0;
      const named = url.searchParams.get('chat') || url.searchParams.get('session');
      const session = named ? chatSession(engine, url.searchParams) : null;
      const chat = session ? await recall(session).catch(() => null) : null;
      const today = await readActivity().catch(() => null);
      const done = (today?.items ?? []).filter(i => (i.status === 'done' || i.status === 'failed') && (i.ended ?? 0) >= since);
      // What those runs changed (board 5.1), not counting what was undone; the run with the most opens first.
      const counted = done.map(i => ({ id: i.id, n: (i.trail ?? []).filter(r => r.undo !== 'done').length })).filter(c => c.n);
      const changes = counted.reduce((sum, c) => sum + c.n, 0);
      const changedIn = counted.sort((a, b) => b.n - a.n)[0]?.id;
      return json(200, { ok: true, chat, finished: done.length, ...(changes ? { changes, changedIn } : {}) });
    },
  };
}
