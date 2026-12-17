// ─────────────────────────────────────────────────────────────────────────────
// The usage strip: what each provider can say about its own limits
// ─────────────────────────────────────────────────────────────────────────────
// The page's shape is unchanged from the old Golaam (sections/usage.mjs reads
// it): {plan, buckets: [{label, used, limit, unit, percent, resetsAt}], note}.
// Each provider fills in what it actually has; none means a note, never a
// meter that looks empty.
//
// What golaam-next's providers can answer (measured, 2026-10-01):
//   claude-plan  Claude reports its plan limits with every message (the
//                Agent SDK's rate_limit_event, kept by routes/claude-plan.mjs
//                createClaudeLimits): the 5-hour and weekly windows, how full,
//                and when each resets.
//   openrouter   the account's credit balance and this key's cap, from its
//                two documented endpoints (the old Golaam's reading), kept a
//                minute unless the page asks afresh.
//   ollama, groq the old Golaam's measured notes (no limits; Groq only on
//                live requests).
//   others       OpenCode's providers publish nothing usable here (NVIDIA:
//                200 OK and no headers, measured for the old Golaam). Said so
//                plainly rather than "usage unavailable".
//   github-copilot  not yet: the old Golaam read its quota with VS Code's
//                sign-in; OpenCode signs in with its own GitHub app, and
//                whether GitHub answers that one is unmeasured (needs the
//                user's Copilot sign-in; PROGRESS.md).
// The old Golaam read Claude's usage through Claude Code's own login; golaam-
// next never reads Claude Code's files (golaam/DEVELOPING.md, 2026-10-01).
// ─────────────────────────────────────────────────────────────────────────────

// Shortest window first: it is the one that stops you soonest. The labels are
// the old Golaam's.
const WINDOWS = [
  ['five_hour', '5-hour limit'],
  ['seven_day', 'Weekly · all models'],
  ['seven_day_opus', 'Weekly · Opus'],
  ['seven_day_sonnet', 'Weekly · Sonnet'],
];

const iso = seconds => (typeof seconds === 'number' && seconds > 0 ? new Date(seconds * 1000).toISOString() : null);
const pct = utilization => Math.max(0, Math.min(100, Math.round(utilization * 100)));

/** Buckets from one rate_limit_event's info, in the old order and labels. */
export function claudeBuckets(info) {
  const windows = { ...(info?.unifiedWindows ?? {}) };
  // The event's own window, when it is not already among the unified ones.
  if (info?.rateLimitType && typeof info.utilization === 'number' && !windows[info.rateLimitType]) {
    windows[info.rateLimitType] = { utilization: info.utilization, resetsAt: info.resetsAt };
  }
  return WINDOWS.flatMap(([key, label]) => {
    const w = windows[key];
    if (!w || typeof w.utilization !== 'number') return [];
    return [{ label, percent: pct(w.utilization), used: null, limit: null, unit: 'percent', resetsAt: iso(w.resetsAt) }];
  });
}

/** "just now", "5 min ago", "2 h ago": how old the reading is. */
export function ago(ms) {
  const min = Math.round(ms / 60_000);
  if (min < 1) return 'just now';
  if (min < 60) return `${min} min ago`;
  return `${Math.round(min / 60)} h ago`;
}

const toPercent = (used, limit) =>
  typeof used !== 'number' || typeof limit !== 'number' || limit <= 0 ? null : Math.max(0, Math.min(100, Math.round((used / limit) * 100)));

/**
 * OpenRouter needs BOTH of its endpoints (the old Golaam's openRouterBuckets).
 * /key describes the KEY: a spend cap set on this key, usually none. /credits
 * describes the ACCOUNT: credits bought against credits spent, the number
 * that decides whether the next paid request works. Reading only /key showed
 * "$5.49 used" with no ceiling while the account was already over its $5.00.
 */
export function openRouterBuckets(key = {}, credits = {}) {
  const out = [];
  if (typeof credits.total_credits === 'number' && typeof credits.total_usage === 'number') {
    out.push({
      label: 'Credit balance',
      percent: toPercent(credits.total_usage, credits.total_credits),
      used: credits.total_usage,
      limit: credits.total_credits,
      unit: 'usd',
      resetsAt: null,
      hint: credits.total_usage >= credits.total_credits ? 'Balance spent — free models still work, paid ones will refuse.' : null,
    });
  }
  // A per-key cap only when one is set: an empty bar would imply a ceiling
  // that does not exist.
  if (typeof key.limit === 'number') {
    out.push({
      label: 'This key',
      percent: toPercent(key.usage, key.limit),
      used: typeof key.usage === 'number' ? key.usage : null,
      limit: key.limit,
      unit: 'usd',
      resetsAt: typeof key.limit_reset === 'string' ? key.limit_reset : null,
    });
  } else if (typeof key.usage === 'number' && out.length === 0) {
    out.push({ label: 'Spent on this key', percent: null, used: key.usage, limit: null, unit: 'usd', resetsAt: null });
  }
  return out;
}

/** GET a JSON answer, or null for anything else (down, refused, slow). */
async function getJson(url, headers) {
  try {
    const res = await fetch(url, { headers, signal: AbortSignal.timeout(8_000) });
    return res.ok ? await res.json() : null;
  } catch {
    return null;
  }
}

// Why a provider has nothing to report: the old Golaam's words, measured on
// live accounts (noteForProvider). Anything else says so by name.
const NOTES = {
  ollama: 'Ollama runs on this machine — there are no limits.',
  // Groq publishes limits only on completion responses; showing them means
  // reading headers inside a turn, not a probe that spends a request.
  groq: 'Groq reports limits only on live requests; not shown yet.',
};

/** How long an OpenRouter reading stands before the strip asks again (the page asks afresh after a turn). */
const OPENROUTER_FRESH_MS = 60_000;

/**
 * @param {{ limits: { latest: () => Promise<{info, at} | null> },
 *           providerName?: (id: string) => Promise<string | null> | string | null,
 *           key?: (name: string) => string,
 *           fetchJson?: (url: string, headers: Record<string, string>) => Promise<any>,
 *           now?: () => number }} deps
 */
export function createUsage({ limits, providerName = () => null, key = name => process.env[name] ?? '', fetchJson = getJson, now = () => Date.now() }) {
  let openRouterRead = null; // { key, at, payload }

  async function readOpenRouter(force) {
    const apiKey = String(key('OPENROUTER_API_KEY') ?? '').trim();
    if (!apiKey) return { plan: null, buckets: [], note: 'No OpenRouter key saved (Settings > Keys).' };
    if (!force && openRouterRead?.key === apiKey && now() - openRouterRead.at < OPENROUTER_FRESH_MS) return openRouterRead.payload;
    const auth = { authorization: `Bearer ${apiKey}` };
    const [keyRes, creditRes] = await Promise.all([
      fetchJson('https://openrouter.ai/api/v1/key', auth),
      fetchJson('https://openrouter.ai/api/v1/credits', auth),
    ]);
    if (!keyRes && !creditRes) return { plan: null, buckets: [], note: 'OpenRouter did not respond.' };
    const k = keyRes?.data ?? {};
    const payload = { plan: k.is_free_tier ? 'free tier' : 'pay as you go', buckets: openRouterBuckets(k, creditRes?.data ?? {}), note: null };
    openRouterRead = { key: apiKey, at: now(), payload };
    return payload;
  }

  return async function readUsage(provider, { force = false } = {}) {
    if (provider === 'openrouter') return readOpenRouter(force);
    if (NOTES[provider]) return { plan: null, buckets: [], note: NOTES[provider] };
    if (provider === 'claude-plan') {
      const latest = await limits.latest().catch(() => null);
      if (!latest) return { plan: 'Claude (your plan)', buckets: [], note: 'Shown after your first Claude message.' };
      const buckets = claudeBuckets(latest.info);
      return {
        plan: 'Claude (your plan)',
        buckets,
        note: buckets.length ? `As of your last Claude message, ${ago(now() - latest.at)}.` : 'Claude did not report its limits.',
      };
    }
    const name = (await providerName(provider)) || provider || 'This provider';
    return { plan: null, buckets: [], note: `${name} does not publish usage.` };
  };
}
