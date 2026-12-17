import { describe, expect, test } from 'bun:test';
import { ago, claudeBuckets, createUsage } from './usage.mjs';

// A rate_limit_event's info exactly as the Agent SDK sent it on 2026-10-01
// (one tiny Haiku message on the user's plan).
const MEASURED = {
  status: 'allowed_warning', resetsAt: 1790829000, rateLimitType: 'five_hour', utilization: 0.9,
  isUsingOverage: false, surpassedThreshold: 0.9,
  unifiedWindows: { five_hour: { utilization: 0.9, resetsAt: 1790829000 }, seven_day: { utilization: 0.23, resetsAt: 1791266400 } },
};

describe("Claude's plan limits, as the strip shows them", () => {
  test('the measured report: 5-hour 90%, weekly 23%, with their resets, shortest first', () => {
    expect(claudeBuckets(MEASURED)).toEqual([
      { label: '5-hour limit', percent: 90, used: null, limit: null, unit: 'percent', resetsAt: new Date(1790829000 * 1000).toISOString() },
      { label: 'Weekly · all models', percent: 23, used: null, limit: null, unit: 'percent', resetsAt: new Date(1791266400 * 1000).toISOString() },
    ]);
  });

  test("a model's own weekly window shows when Claude reports it", () => {
    const info = { ...MEASURED, rateLimitType: 'seven_day_opus', utilization: 0.5, resetsAt: 1791266400 };
    expect(claudeBuckets(info).map(b => [b.label, b.percent])).toEqual([['5-hour limit', 90], ['Weekly · all models', 23], ['Weekly · Opus', 50]]);
  });

  test('nothing usable: no meters', () => {
    expect(claudeBuckets({ status: 'allowed' })).toEqual([]);
    expect(claudeBuckets(null)).toEqual([]);
  });
});

describe('the strip, per provider', () => {
  test('Claude: the last report, and how old it is', async () => {
    const readUsage = createUsage({ limits: { latest: async () => ({ info: MEASURED, at: 1_000 }) }, now: () => 1_000 + 5 * 60_000 });
    const u = await readUsage('claude-plan');
    expect(u.plan).toBe('Claude (your plan)');
    expect(u.buckets.map(b => b.percent)).toEqual([90, 23]);
    expect(u.note).toBe('As of your last Claude message, 5 min ago.');
  });

  test('Claude before any message: says when it will show, no empty meter', async () => {
    const u = await createUsage({ limits: { latest: async () => null } })('claude-plan');
    expect(u).toEqual({ plan: 'Claude (your plan)', buckets: [], note: 'Shown after your first Claude message.' });
  });

  test('a provider that publishes nothing says so, by name (not "usage unavailable")', async () => {
    const u = await createUsage({ limits: { latest: async () => null }, providerName: id => (id === 'nvidia' ? 'Nvidia' : null) })('nvidia');
    expect(u).toEqual({ plan: null, buckets: [], note: 'Nvidia does not publish usage.' });
  });

  test('Ollama and Groq say what is true of them (the old Golaam\'s notes)', async () => {
    const readUsage = createUsage({ limits: { latest: async () => null } });
    expect((await readUsage('ollama')).note).toBe('Ollama runs on this machine — there are no limits.');
    expect((await readUsage('groq')).note).toBe('Groq reports limits only on live requests; not shown yet.');
  });

  test('how old a reading is, in words', () => {
    expect(ago(10_000)).toBe('just now');
    expect(ago(12 * 60_000)).toBe('12 min ago');
    expect(ago(3 * 3_600_000)).toBe('3 h ago');
  });
});

describe('OpenRouter: the account balance and this key, from both endpoints', () => {
  // OpenRouter's own documented answers (GET /api/v1/credits, GET /api/v1/key).
  const asked = [];
  const openRouter = ({ credits, key, down = false }) => async (url, headers) => {
    asked.push([url, headers.authorization]);
    if (down) return null;
    return url.endsWith('/credits') ? { data: credits } : { data: key };
  };
  const usage = (fetchJson, key = 'or-test-key') => createUsage({ limits: { latest: async () => null }, key: name => (name === 'OPENROUTER_API_KEY' ? key : ''), fetchJson });

  test('credits bought against credits spent, and no key cap when none is set', async () => {
    asked.length = 0;
    const u = await usage(openRouter({ credits: { total_credits: 10, total_usage: 2.5 }, key: { limit: null, usage: 2.5, is_free_tier: false } }))('openrouter');
    expect(u).toEqual({
      plan: 'pay as you go',
      buckets: [{ label: 'Credit balance', percent: 25, used: 2.5, limit: 10, unit: 'usd', resetsAt: null, hint: null }],
      note: null,
    });
    expect(asked.map(([url]) => url).sort()).toEqual(['https://openrouter.ai/api/v1/credits', 'https://openrouter.ai/api/v1/key']);
    expect(asked.every(([, auth]) => auth === 'Bearer or-test-key')).toBe(true);
  });

  test('a spent balance says paid models will refuse; a key cap shows with its reset', async () => {
    const u = await usage(openRouter({
      credits: { total_credits: 5, total_usage: 5.49 },
      key: { limit: 3, usage: 1.5, limit_reset: '2026-11-01T00:00:00Z', is_free_tier: true },
    }))('openrouter');
    expect(u.plan).toBe('free tier');
    expect(u.buckets[0]).toMatchObject({ label: 'Credit balance', percent: 100, hint: 'Balance spent — free models still work, paid ones will refuse.' });
    expect(u.buckets[1]).toEqual({ label: 'This key', percent: 50, used: 1.5, limit: 3, unit: 'usd', resetsAt: '2026-11-01T00:00:00Z' });
  });

  test('no key saved, or OpenRouter not answering, says so', async () => {
    asked.length = 0;
    expect(await usage(openRouter({}), '')('openrouter')).toEqual({ plan: null, buckets: [], note: 'No OpenRouter key saved (Settings > Keys).' });
    expect(asked).toEqual([]);
    expect(await usage(openRouter({ down: true }))('openrouter')).toEqual({ plan: null, buckets: [], note: 'OpenRouter did not respond.' });
  });

  test('read again only when asked afresh, or after a minute', async () => {
    asked.length = 0;
    let t = 0;
    const readUsage = createUsage({ limits: { latest: async () => null }, key: () => 'k', fetchJson: openRouter({ credits: { total_credits: 1, total_usage: 0 }, key: {} }), now: () => t });
    await readUsage('openrouter');
    await readUsage('openrouter');
    expect(asked).toHaveLength(2);
    await readUsage('openrouter', { force: true });
    expect(asked).toHaveLength(4);
    t = 61_000;
    await readUsage('openrouter');
    expect(asked).toHaveLength(6);
  });
});
