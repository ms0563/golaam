// ─────────────────────────────────────────────────────────────────────────────
// /insights: a report on how you use Golaam (board "Batch 2, drawn", B; B1a)
// ─────────────────────────────────────────────────────────────────────────────
// POST /api/insights { provider, model }: { ok, text, model, chats }. Written
// by the model you picked, in one call (engine.talk: text only, no tools), only
// when you ask. It is given the last 30 days' numbers from the chat index
// (routes/history.mjs, routes/chat-stats.mjs) and, for each of your chats then,
// its title, date and your first question in it, clipped. Nothing else from
// your chats is sent. The report is shown, never added to a chat.
// Behind the page's token, like every /api route.
// ─────────────────────────────────────────────────────────────────────────────
import { dayKey, statsFrom } from './chat-stats.mjs';

const DAY_MS = 86_400_000;
const PERIOD_DAYS = 30;
const MAX_CHATS = 80;
const MAX_QUESTION = 160;
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/** What the model is told to write. */
export const INSIGHTS_RULE = [
  "Write a short report for the user on how they used Golaam in the last 30 days, from the data in their message only. Do not guess beyond it.",
  'Four short parts, each under its own heading, in this order: "What you ask about" (the main topics, with how many chats each), "When" (the hours and day they use it most), "What gets in the way" (failed answers and chats that filled up; say so if nothing did), and "Try" (two or three suggestions, each naming a Golaam feature that fits: /btw for a side question, Ctrl+R to find something asked before, /context to see how full a chat is, /tag to find chats again, /research for deep searches, fallbacks in /settings for a busy model).',
  'Plain words, short lines, no tables, under 200 words. Write in the language the user mostly writes in.',
].join('\n');

const clip = (text, n) => {
  const line = String(text ?? '').replace(/\s+/g, ' ').trim();
  return line.length > n ? `${line.slice(0, n - 1).trimEnd()}…` : line;
};
const shortModel = key => key.slice(key.indexOf('/') + 1);
const sumInto = (into, from) => (from ?? []).forEach((v, i) => { into[i] += v; });

/** The data the model is given: the period's numbers, then one line per chat. */
export function insightsInput(chats, now = Date.now()) {
  const since = now - PERIOD_DAYS * DAY_MS;
  const mine = Object.values(chats).filter(c => !c.parent && (c.updated ?? 0) >= since).sort((a, b) => b.updated - a.updated);
  const stats = statsFrom(chats, { days: PERIOD_DAYS, now });
  const hours = Array(24).fill(0);
  const weekdays = Array(7).fill(0);
  const errors = {};
  let tidied = 0;
  for (const c of mine) {
    sumInto(hours, c.hours);
    sumInto(weekdays, c.weekdays);
    for (const [k, v] of Object.entries(c.errors ?? {})) errors[k] = (errors[k] ?? 0) + v;
    tidied += c.tidied ?? 0;
  }
  const busiestHours = hours.map((n, h) => [h, n]).filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([h]) => `${String(h).padStart(2, '0')}:00`);
  const busiestDay = weekdays.some(n => n > 0) ? WEEKDAYS[weekdays.indexOf(Math.max(...weekdays))] : 'none';
  const failed = Object.entries(errors).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${shortModel(k)} ${n}`);
  const lines = mine.slice(0, MAX_CHATS).map(c => {
    const first = [...(c.entries ?? [])].sort((a, b) => a.at - b.at)[0];
    return `- "${c.title || 'untitled chat'}" (${dayKey(c.updated)}): ${clip(first?.text, MAX_QUESTION)}`;
  });
  return [
    `Last ${PERIOD_DAYS} days.`,
    `Chats: ${stats.chats}. Messages: ${stats.messages}. Active days: ${stats.activeDays}.`,
    `Models that answered (share): ${stats.models.map(m => `${m.name} ${m.share}%`).join(', ') || 'none'}.`,
    `Busiest hours: ${busiestHours.join(', ') || 'none'}. Busiest day: ${busiestDay}.`,
    `Answers that failed: ${failed.join(', ') || 'none'}. Chats tidied up because they were full: ${tidied}.`,
    '',
    `Chats (title, date, the first question):`,
    ...lines,
  ].join('\n');
}

export function createInsightsRoutes({ engine, chats, readJson, now = () => Date.now() }) {
  return {
    async handle(req, res, url) {
      if (url.pathname !== '/api/insights' || req.method !== 'POST') return false;
      const json = (status, body) => { res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(body)); return true; };
      const body = await readJson(req).catch(() => ({}));
      const provider = typeof body?.provider === 'string' && body.provider ? body.provider : undefined;
      const model = typeof body?.model === 'string' && body.model ? body.model : undefined;
      try {
        const all = await chats();
        const since = now() - PERIOD_DAYS * DAY_MS;
        const count = Object.values(all).filter(c => !c.parent && (c.updated ?? 0) >= since).length;
        if (!count) return json(200, { ok: false, error: `No chats in the last ${PERIOD_DAYS} days yet.` });
        const text = await engine.talk({ provider, model, system: INSIGHTS_RULE, message: insightsInput(all, now()) });
        const catalog = provider && model ? await engine.catalog().catch(() => null) : null;
        const name = catalog?.all?.find(p => p.id === provider)?.models?.[model]?.name || model || 'the model';
        return json(200, { ok: true, text, model: name, chats: count });
      } catch (err) {
        return json(502, { ok: false, error: `The report was not written: ${err?.message ?? err}` });
      }
    },
  };
}
