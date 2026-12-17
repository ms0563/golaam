// ─────────────────────────────────────────────────────────────────────────────
// /btw: a side question that does not derail the chat (board "Batch 1", C)
// ─────────────────────────────────────────────────────────────────────────────
// POST /api/btw { chat | session + directory, question, provider?, model? }:
// { ok, answer }. Answered knowing the chat so far, in a copy of it (OpenCode's
// fork, engine.talk), with no tools (C1a: the talk agent may use none), and the
// copy deleted: the question and its answer never enter the chat, which carries
// on as if it never happened, even while it is answering something else. The
// model is the one picked on that screen, else the one that last answered.
// Behind the page's token, like every /api route.
// ─────────────────────────────────────────────────────────────────────────────
import { bodyParams, chatSession, lastAnswer } from './chat-session.mjs';

/** What the model is told about a side question. */
export const BTW_RULE = 'A side question asked during the conversation above. Answer it directly and briefly, knowing the conversation. Your answer is shown on its own and is not added to the conversation.';
const MAX_QUESTION = 4000;

export function createBtwRoutes({ engine, readJson }) {
  return {
    async handle(req, res, url) {
      if (url.pathname !== '/api/btw' || req.method !== 'POST') return false;
      const json = (status, body) => { res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(body)); return true; };
      const body = await readJson(req).catch(() => ({}));
      const question = typeof body?.question === 'string' ? body.question.trim().slice(0, MAX_QUESTION) : '';
      if (!question) return json(400, { ok: false, error: 'Type the question after /btw.' });
      // No chat named at all (the terminal's home screen, before any chat): a plain question.
      const named = Boolean(body?.chat || body?.session);
      const session = named ? chatSession(engine, bodyParams(body)) : null;
      if (session === undefined) return json(400, { ok: false, error: 'That chat could not be found.' });
      try {
        let provider = typeof body.provider === 'string' && body.provider ? body.provider : undefined;
        let model = typeof body.model === 'string' && body.model ? body.model : undefined;
        if ((!provider || !model) && session) {
          const last = await lastAnswer(engine, session);
          provider = last?.providerID;
          model = last?.modelID;
        }
        const answer = await engine.talk({ cwd: session?.directory, provider, model, system: BTW_RULE, message: question, fork: session?.sessionID });
        return json(200, { ok: true, answer });
      } catch (err) {
        return json(502, { ok: false, error: `The side question was not answered: ${err?.message ?? err}` });
      }
    },
  };
}
