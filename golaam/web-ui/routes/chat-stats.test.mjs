import { describe, expect, test } from 'bun:test';
import { dayKey, spendFrom, statsFrom, summarizeChat, tokensToday } from './chat-stats.mjs';

// Board "Batch 1, drawn", D (D1a: no money): /stats, counted the way OpenCode's own `stats` counts
// (packages/opencode/src/cli/cmd/stats.ts): every session's messages, its assistant messages by
// provider/model, its tool parts by tool, its token totals.
const at = (iso) => Date.parse(iso);
const msg = (role, iso, extra = {}, parts = []) => ({ info: { role, time: { created: at(iso) }, ...extra }, parts });

describe('one chat, summed up', () => {
  test('messages, which models answered, which tools ran, which days it was active', () => {
    const summary = summarizeChat([
      msg('user', '2026-10-12T10:00:00'),
      msg('assistant', '2026-10-12T10:00:05', { providerID: 'nvidia', modelID: 'nemotron' }, [{ type: 'tool', tool: 'webfetch' }, { type: 'tool', tool: 'webfetch' }, { type: 'text', text: 'x' }]),
      msg('user', '2026-10-13T09:00:00'),
      msg('assistant', '2026-10-13T09:00:05', { providerID: 'github-copilot', modelID: 'gpt-4.1' }, [{ type: 'tool', tool: 'read' }]),
    ]);
    expect(summary).toEqual({
      messages: 4,
      models: { 'nvidia/nemotron': 1, 'github-copilot/gpt-4.1': 1 },
      tools: { webfetch: 2, read: 1 },
      days: ['2026-10-12', '2026-10-13'],
      hours: Object.assign(Array(24).fill(0), { 10: 1, 9: 1 }),
      weekdays: Object.assign(Array(7).fill(0), { 1: 1, 2: 1 }),
      errors: {},
      tidied: 0,
      costs: {},
      dayTokens: {},
    });
  });

  // Board "Batch 2, drawn", C: the spend warning counts each answer's cost by day and provider.
  test("each answer's cost, by day and provider (only answers that cost something)", () => {
    const summary = summarizeChat([
      msg('assistant', '2026-10-13T21:00:00', { providerID: 'openrouter', modelID: 'gpt-5', cost: 0.5 }),
      msg('assistant', '2026-10-13T22:00:00', { providerID: 'openrouter', modelID: 'gpt-5', cost: 0.25 }),
      msg('assistant', '2026-10-14T08:00:00', { providerID: 'nvidia', modelID: 'nemotron', cost: 0.001 }),
      msg('assistant', '2026-10-14T09:00:00', { providerID: 'github-copilot', modelID: 'gpt-4.1', cost: 0 }),
    ]);
    expect(summary.costs).toEqual({ '2026-10-13': { openrouter: 0.75 }, '2026-10-14': { nvidia: 0.001 } });
  });

  // Board "Batch 3, drawn", B: the status line's "tokens today" counts each answer's tokens by day.
  test("each answer's tokens, by day (the engine's total, else its parts)", () => {
    const summary = summarizeChat([
      msg('assistant', '2026-10-13T21:00:00', { providerID: 'nvidia', modelID: 'nemotron', tokens: { total: 1200, input: 1, output: 1 } }),
      msg('assistant', '2026-10-14T08:00:00', { providerID: 'nvidia', modelID: 'nemotron', tokens: { input: 300, output: 50, reasoning: 10, cache: { read: 100, write: 0 } } }),
      msg('user', '2026-10-14T09:00:00'),
    ]);
    expect(summary.dayTokens).toEqual({ '2026-10-13': 1200, '2026-10-14': 460 });
    expect(tokensToday({ a: summary, b: { dayTokens: { '2026-10-14': 40 } }, c: {} }, new Date('2026-10-14T12:00:00').getTime())).toBe(500);
  });

  // Board "Batch 2, drawn", B: /insights says when you use Golaam and what gets in the way.
  test('when you wrote (hour, weekday), answers that failed by model, and tidy-ups', () => {
    const summary = summarizeChat([
      msg('user', '2026-10-13T21:15:00'),
      msg('assistant', '2026-10-13T21:15:05', { providerID: 'nvidia', modelID: 'nemotron', error: { name: 'APIError', data: { message: 'busy' } } }),
      msg('user', '2026-10-13T21:20:00', {}, [{ type: 'compaction' }]),
      msg('assistant', '2026-10-13T21:20:05', { providerID: 'github-copilot', modelID: 'gpt-4.1' }),
    ]);
    expect(summary.hours[21]).toBe(2);
    expect(summary.weekdays[2]).toBe(2); // 13 October 2026 is a Tuesday
    expect(summary.errors).toEqual({ 'nvidia/nemotron': 1 });
    expect(summary.tidied).toBe(1);
  });
});

describe('statsFrom', () => {
  const now = at('2026-10-14T12:00:00');
  const tokens = (n) => ({ input: n, output: 0, reasoning: 0, cache: { read: 0, write: 0 } });
  const chats = {
    ses_a: { updated: at('2026-10-13T09:00:00'), parent: false, tokens: tokens(1000), messages: 4, models: { 'nvidia/nemotron': 3, 'github-copilot/gpt-4.1': 1 }, tools: { webfetch: 2, read: 1 }, days: ['2026-10-12', '2026-10-13'] },
    // A helper chat Golaam started: counted (OpenCode counts every session), not a chat of yours.
    ses_h: { updated: at('2026-10-13T09:01:00'), parent: true, tokens: tokens(500), messages: 2, models: { 'nvidia/nemotron': 1 }, tools: { read: 1 }, days: ['2026-10-13'] },
    ses_old: { updated: at('2026-07-01T09:00:00'), parent: false, tokens: tokens(9000), messages: 10, models: { 'claude-plan/claude-opus-5-5': 5 }, tools: { bash: 4 }, days: ['2026-07-01'] },
  };

  test('the last 30 days: your chats, every message and token, active days, models and tools by share', () => {
    const s = statsFrom(chats, { days: 30, now });
    expect(s).toMatchObject({ chats: 1, messages: 6, tokens: 1500, activeDays: 2 });
    expect(s.models).toEqual([{ name: 'nemotron', share: 80 }, { name: 'gpt-4.1', share: 20 }]);
    expect(s.tools).toEqual([{ name: 'read', count: 2 }, { name: 'webfetch', count: 2 }]);
  });

  test('all time takes everything; at most four models and four tools', () => {
    const s = statsFrom(chats, { now });
    expect(s).toMatchObject({ chats: 2, messages: 16, tokens: 10_500, activeDays: 3 });
    expect(s.models.map(m => m.name)).toEqual(['claude-opus-5-5', 'nemotron', 'gpt-4.1']);
    expect(s.tools[0]).toEqual({ name: 'bash', count: 4 });
  });

  test('the strip: the last 12 weeks, one mark a day, oldest first, today last', () => {
    const s = statsFrom(chats, { now });
    expect(s.strip).toHaveLength(84);
    expect(s.strip.at(-1)).toBe(false);
    expect(s.strip.at(-2)).toBe(true);
    expect(s.strip.at(-3)).toBe(true);
    expect(s.strip.filter(Boolean)).toHaveLength(2);
  });

  test('day keys are the local date', () => {
    expect(dayKey(at('2026-10-13T23:30:00'))).toBe('2026-10-13');
  });
});

describe('spendFrom (board "Batch 2, drawn", C; C1a, C2c)', () => {
  const now = at('2026-10-14T12:00:00');
  const chats = {
    a: { costs: { '2026-10-14': { openrouter: 5.12, nvidia: 0.2 }, '2026-10-13': { openrouter: 3 }, '2026-09-30': { openrouter: 9 } } },
    b: { costs: { '2026-10-14': { groq: 0.5 } } },
  };
  test('a day: only the providers you ticked, today', () => {
    expect(spendFrom(chats, { amount: 5, period: 'day', providers: ['openrouter'] }, now)).toEqual({ on: true, spent: 5.12, amount: 5, period: 'day', key: '2026-10-14', over: true, providers: ['openrouter'] });
  });
  test('a month: this month so far, every ticked provider that spent', () => {
    expect(spendFrom(chats, { amount: 50, period: 'month', providers: ['openrouter', 'groq'] }, now)).toMatchObject({ spent: 8.62, key: '2026-10', over: false, providers: ['openrouter', 'groq'] });
  });
  test('off until a provider is ticked and an amount set', () => {
    expect(spendFrom(chats, { amount: 5, period: 'day', providers: [] }, now)).toEqual({ on: false });
    expect(spendFrom(chats, { amount: 0, period: 'day', providers: ['openrouter'] }, now)).toEqual({ on: false });
  });
});
