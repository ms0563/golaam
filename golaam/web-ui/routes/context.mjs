// ─────────────────────────────────────────────────────────────────────────────
// How full a chat is, and what fills it, for both screens (board "Batch 1", A)
// ─────────────────────────────────────────────────────────────────────────────
// GET /api/context?chat=<page chat id>, or ?session=<engine session>&directory=
// <its folder> (the Next terminal): { ok, model, used, tidyAt, window, percent,
// level, parts }, or { ok, percent: null } before the first answer. 100% is
// where OpenCode tidies the chat up (public/sections/context.mjs tidyUpAt).
// The whole is the provider's own count (the last answer's tokens); the parts
// are estimates, about 4 characters a token: the instructions and the memory as
// the engine sent them (plugins/context-meter.mjs), the tools from the engine's
// own list for that model (/experimental/tool, without the plugins' MCP tools,
// which fall into the conversation), the conversation what is left.
//
// POST /api/context/compact?chat=<id>: the page's "Tidy up now", OpenCode's
// summarize with the model that last answered (as a bot's "Tidy up chat",
// routes/bots.mjs). The terminal has OpenCode's own /compact.
// Behind the page's token, like every /api route.
// ─────────────────────────────────────────────────────────────────────────────
import { contextParts, contextState } from '../public/sections/context.mjs';
import { readMeter } from '../../plugins/context-meter.mjs';
import { chatSession, lastAnswer } from './chat-session.mjs';

const TOOLS_KEPT_MS = 10 * 60_000;
const tokensOf = chars => Math.round((Number(chars) || 0) / 4);

export function createContextRoutes({ engine, home, now = () => Date.now() }) {
  const toolsKept = new Map();

  async function toolsFor(provider, model, directory) {
    const key = `${provider}\n${model}\n${directory ?? ''}`;
    const kept = toolsKept.get(key);
    if (kept && now() - kept.at < TOOLS_KEPT_MS) return kept.value;
    const query = new URLSearchParams({ provider, model });
    const list = await engine.request(`/experimental/tool?${query}`, { directory }).catch(() => []);
    const tools = Array.isArray(list) ? list : [];
    const value = { count: tools.length, tokens: tokensOf(JSON.stringify(tools).length) };
    toolsKept.set(key, { at: now(), value });
    return value;
  }

  async function measure(session) {
    const last = await lastAnswer(engine, session);
    if (!last) return { ok: true, percent: null };
    const catalog = await engine.catalog();
    const model = catalog?.all?.find(p => p.id === last.providerID)?.models?.[last.modelID];
    const state = contextState(last.tokens, model?.limit);
    if (!state) return { ok: true, percent: null };
    const meter = readMeter(home, session.sessionID) ?? {};
    const tools = await toolsFor(last.providerID, last.modelID, session.directory);
    const parts = contextParts({ ...state, instructions: tokensOf(meter.instructions), memory: tokensOf(meter.memory), tools: tools.tokens, toolCount: tools.count });
    return { ok: true, model: model?.name || last.modelID, ...state, parts };
  }

  return {
    async handle(req, res, url) {
      const json = (status, body) => { res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(body)); return true; };
      const compact = url.pathname === '/api/context/compact';
      if (!(url.pathname === '/api/context' && req.method === 'GET') && !(compact && req.method === 'POST')) return false;
      const session = chatSession(engine, url.searchParams);
      if (session === undefined) return json(400, { ok: false, error: 'Needs a chat (chat=) or a session (session=ses_…).' });
      if (session === null) return compact ? json(409, { ok: false, error: 'There is nothing to tidy up in this chat yet.' }) : json(200, { ok: true, percent: null });
      try {
        if (!compact) return json(200, await measure(session));
        const last = await lastAnswer(engine, session);
        if (!last) return json(409, { ok: false, error: 'There is nothing to tidy up in this chat yet.' });
        await engine.request(`/session/${session.sessionID}/summarize`, { method: 'POST', body: { providerID: last.providerID, modelID: last.modelID }, directory: session.directory });
        return json(200, { ok: true });
      } catch (err) {
        return json(502, { ok: false, error: `Golaam could not read this chat: ${err?.message ?? err}` });
      }
    },
  };
}
