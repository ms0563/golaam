// ─────────────────────────────────────────────────────────────────────────────
// /stats: your usage at a glance (board "Batch 1, drawn", D; D1a: no money)
// ─────────────────────────────────────────────────────────────────────────────
// Counted the way OpenCode's own `stats` command counts (packages/opencode/src/
// cli/cmd/stats.ts): every session's messages, its assistant messages by
// provider/model, its tool parts by tool, its token totals (input, output,
// reasoning, cache), helpers' sessions included. "Chats" are yours only (not
// the helpers Golaam starts). No money: the catalogue prices models you use for
// free too, so a total would be wrong (the usage strip shows none either).
// Each chat is summed once, when it changes (routes/history.mjs keeps the sums
// in its index); statsFrom adds them up for a period.
// ─────────────────────────────────────────────────────────────────────────────

const DAY_MS = 86_400_000;
const STRIP_DAYS = 84;

/** "2026-10-13": a moment's local date. */
export function dayKey(ms) {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/**
 * One chat's messages summed: how many, which models answered, which tools ran,
 * which days; and for /insights (board "Batch 2", B): the hours and weekdays you
 * wrote (local time), the answers that failed by model, and its tidy-ups; and for
 * the spend warning (board "Batch 2", C) each answer's cost by day and provider.
 */
export function summarizeChat(messages) {
  const models = {};
  const tools = {};
  const errors = {};
  const days = new Set();
  const costs = {};
  const dayTokens = {};
  const hours = Array(24).fill(0);
  const weekdays = Array(7).fill(0);
  let tidied = 0;
  for (const m of messages) {
    const created = m?.info?.time?.created;
    if (created) days.add(dayKey(created));
    if (m?.info?.role === 'user' && created) {
      const d = new Date(created);
      hours[d.getHours()]++;
      weekdays[d.getDay()]++;
    }
    if (m?.info?.role === 'assistant' && m.info.modelID) {
      const key = `${m.info.providerID}/${m.info.modelID}`;
      models[key] = (models[key] ?? 0) + 1;
      if (m.info.error && m.info.error.name !== 'MessageAbortedError') errors[key] = (errors[key] ?? 0) + 1;
      const t = m.info.tokens;
      const used = t ? t.total || (t.input ?? 0) + (t.output ?? 0) + (t.reasoning ?? 0) + (t.cache?.read ?? 0) + (t.cache?.write ?? 0) : 0;
      if (used > 0 && created) dayTokens[dayKey(created)] = (dayTokens[dayKey(created)] ?? 0) + used;
      if (m.info.cost > 0 && created) {
        const day = (costs[dayKey(created)] ??= {});
        day[m.info.providerID] = (day[m.info.providerID] ?? 0) + m.info.cost;
      }
    }
    for (const p of m?.parts ?? []) {
      if (p?.type === 'tool' && p.tool) tools[p.tool] = (tools[p.tool] ?? 0) + 1;
      if (p?.type === 'compaction') tidied++;
    }
  }
  return { messages: messages.length, models, tools, days: [...days].sort(), hours, weekdays, errors, tidied, costs, dayTokens };
}

/**
 * The spend warning (board "Batch 2", C; C1a, C2c): what the providers you
 * ticked as paid cost this day or this month, at the catalogue's prices (the
 * engine's cost per answer). Off until an amount is set and a provider ticked.
 */
/** Every answer's tokens today, across the chats (board "Batch 3, drawn", B: the status line). */
export function tokensToday(chats, now = Date.now()) {
  const today = dayKey(now);
  return Object.values(chats ?? {}).reduce((sum, c) => sum + (c?.dayTokens?.[today] ?? 0), 0);
}

export function spendFrom(chats, { amount, period, providers } = {}, now = Date.now()) {
  if (!(amount > 0) || !Array.isArray(providers) || !providers.length) return { on: false };
  const key = period === 'month' ? dayKey(now).slice(0, 7) : dayKey(now);
  const by = {};
  for (const c of Object.values(chats)) {
    for (const [day, costs] of Object.entries(c.costs ?? {})) {
      if (!day.startsWith(key)) continue;
      for (const p of providers) if (costs[p]) by[p] = (by[p] ?? 0) + costs[p];
    }
  }
  const spent = Math.round(Object.values(by).reduce((a, b) => a + b, 0) * 100) / 100;
  return { on: true, spent, amount, period: period === 'month' ? 'month' : 'day', key, over: spent > amount, providers: providers.filter(p => by[p] > 0) };
}

const sumTokens = t => (t?.input ?? 0) + (t?.output ?? 0) + (t?.reasoning ?? 0) + (t?.cache?.read ?? 0) + (t?.cache?.write ?? 0);
const add = (into, from) => { for (const [k, v] of Object.entries(from ?? {})) into[k] = (into[k] ?? 0) + v; };

/**
 * The numbers for a period: `days` (the last N days, by when a chat was last
 * active, as OpenCode filters) or all time. `chats`: { id: { updated, parent,
 * tokens, messages, models, tools, days } }.
 */
export function statsFrom(chats, { days, now = Date.now() } = {}) {
  const since = days ? now - days * DAY_MS : 0;
  const picked = Object.values(chats).filter(c => (c.updated ?? 0) >= since);
  const models = {};
  const tools = {};
  const active = new Set();
  let messages = 0;
  let tokens = 0;
  for (const c of picked) {
    messages += c.messages ?? 0;
    tokens += sumTokens(c.tokens);
    add(models, c.models);
    add(tools, c.tools);
    for (const d of c.days ?? []) if (!since || d >= dayKey(since)) active.add(d);
  }
  const answers = Object.values(models).reduce((a, b) => a + b, 0) || 1;
  const byCount = (a, b) => b[1] - a[1] || a[0].localeCompare(b[0]);
  const today = new Date(now);
  const strip = Array.from({ length: STRIP_DAYS }, (_, i) => {
    const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() - (STRIP_DAYS - 1 - i));
    return Object.values(chats).some(c => (c.days ?? []).includes(dayKey(d.getTime())));
  });
  return {
    chats: picked.filter(c => !c.parent).length,
    messages,
    tokens,
    activeDays: active.size,
    models: Object.entries(models).sort(byCount).slice(0, 4).map(([key, n]) => ({ name: key.slice(key.indexOf('/') + 1), share: Math.round((n / answers) * 100) })),
    tools: Object.entries(tools).sort(byCount).slice(0, 4).map(([name, count]) => ({ name, count })),
    strip,
  };
}
