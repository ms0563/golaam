import { describe, expect, test } from 'bun:test';
import { createInsightsRoutes, INSIGHTS_RULE, insightsInput } from './insights.mjs';

// Board "Batch 2, drawn", B (B1a): /insights, written by the model you picked, from the numbers and each
// chat's title and your first question in it; nothing else from your chats is sent.
const DAY = 86_400_000;
const now = Date.parse('2026-10-14T12:00:00');
const hours = (h, n = 1) => Object.assign(Array(24).fill(0), { [h]: n });
const weekdays = (d, n = 1) => Object.assign(Array(7).fill(0), { [d]: n });
const chats = {
  ses_a: { updated: now - DAY, parent: false, title: 'How computers work', messages: 6, tokens: null, models: { 'nvidia/nemotron': 3 }, tools: {}, days: ['2026-10-13'], hours: hours(21, 2), weekdays: weekdays(2, 2), errors: { 'nvidia/nemotron': 2 }, tidied: 1,
    entries: [{ text: 'and GPUs?', at: now - DAY + 5000 }, { text: 'Tell me how computers work, from zero, I know nothing at all about the inside of them', at: now - DAY }] },
  ses_h: { updated: now - DAY, parent: true, title: 'helper', messages: 2, models: { 'nvidia/nemotron': 1 }, tools: {}, days: [], hours: hours(0, 0), weekdays: weekdays(0, 0), errors: {}, tidied: 0, entries: [{ text: 'a task prompt', at: now - DAY }] },
  ses_old: { updated: now - 60 * DAY, parent: false, title: 'Old chat', messages: 2, models: {}, tools: {}, days: [], hours: hours(9), weekdays: weekdays(1), errors: {}, tidied: 0, entries: [{ text: 'long ago', at: now - 60 * DAY }] },
};

describe('what the model is given', () => {
  test("the last 30 days' numbers, and per chat only its title, date and your first question (clipped)", () => {
    const text = insightsInput(chats, now);
    expect(text).toContain('Chats: 1');
    expect(text).toContain('Busiest hours: 21:00');
    expect(text).toContain('Busiest day: Tuesday');
    expect(text).toContain('Answers that failed: nemotron 2');
    expect(text).toContain('Chats tidied up because they were full: 1');
    expect(text).toContain('- "How computers work" (2026-10-13): Tell me how computers work, from zero, I know nothing at all about the inside of them');
    // Not a later message, not a helper's prompt, not an old chat.
    expect(text).not.toContain('and GPUs?');
    expect(text).not.toContain('a task prompt');
    expect(text).not.toContain('long ago');
  });

  test("the rule: four parts, the board's headings, only this data", () => {
    for (const heading of ['What you ask about', 'When', 'What gets in the way', 'Try']) expect(INSIGHTS_RULE).toContain(heading);
    expect(INSIGHTS_RULE).toContain('only');
  });
});

describe('POST /api/insights', () => {
  function engine(fail) {
    const talked = [];
    return {
      talked,
      catalog: async () => ({ all: [{ id: 'chatgpt-web', models: { 'gpt-5.6-luna-low': { name: 'Luna · Standard' } } }] }),
      async talk(args) { talked.push(args); if (fail) throw new Error(fail); return 'What you ask about\nComputers.'; },
    };
  }
  const call = async (routes, body, method = 'POST') => {
    const res = { status: 0, body: '', writeHead(s) { this.status = s; return this; }, end(c = '') { this.body += c; return this; } };
    const handled = await routes.handle({ method, body }, res, new URL('http://x/api/insights'));
    return { handled, status: res.status, json: res.status ? JSON.parse(res.body) : undefined };
  };
  const routesFor = e => createInsightsRoutes({ engine: e, chats: async () => chats, readJson: async req => req.body, now: () => now });

  test('one call to the model you picked, with the rule and the data; its words back, and its name', async () => {
    const e = engine();
    const { json } = await call(routesFor(e), { provider: 'chatgpt-web', model: 'gpt-5.6-luna-low' });
    expect(json).toEqual({ ok: true, text: 'What you ask about\nComputers.', model: 'Luna · Standard', chats: 1 });
    expect(e.talked).toHaveLength(1);
    expect(e.talked[0]).toMatchObject({ provider: 'chatgpt-web', model: 'gpt-5.6-luna-low', system: INSIGHTS_RULE });
    expect(e.talked[0].message).toContain('How computers work');
  });

  test('no chats in 30 days: said, and no model call', async () => {
    const e = engine();
    const routes = createInsightsRoutes({ engine: e, chats: async () => ({}), readJson: async req => req.body, now: () => now });
    expect((await call(routes, { provider: 'a', model: 'b' })).json).toEqual({ ok: false, error: 'No chats in the last 30 days yet.' });
    expect(e.talked).toHaveLength(0);
  });

  test("the model failing: its words; only POST", async () => {
    const { status, json } = await call(routesFor(engine('rate limited')), { provider: 'a', model: 'b' });
    expect(status).toBe(502);
    expect(json.error).toContain('rate limited');
    expect((await call(routesFor(engine()), {}, 'GET')).handled).toBe(false);
  });
});
