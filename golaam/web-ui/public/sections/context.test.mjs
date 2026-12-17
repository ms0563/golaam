import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { contextHeader, contextLevel, contextParts, contextState, gridCells, NOTICE_AT, noticeLines, TIDIED, tidyUpAt, tokensUsed } from './context.mjs';

// The user, 2026-11-10: a tidy-up's summary came as the answer. The page says one line instead, live and in
// a past chat, and the server never sends the summary's words (routes/opencode.test.mjs).
test('a tidy-up Golaam did by itself is one line in the chat, live and in a past chat', () => {
  expect(TIDIED).toBe('Golaam tidied up this chat to make room: older parts became a summary.');
  const read = f => readFileSync(new URL(f, import.meta.url), 'utf8');
  expect(read('../chat.js')).toMatch(/case 'tidied':[^}]*?addNotice\(TIDIED\);/);
  expect(read('./transcript.mjs')).toMatch(/entry\.kind === 'tidied'\) \{[^}]*?addNotice\(TIDIED\);/);
});

// Board "Batch 1, drawn", A (the user, 2026-10-13: all recommended; "100% = tidy-up").
const tokens = (input, output = 0, extra = {}) => ({ input, output, reasoning: 0, cache: { read: 0, write: 0 }, ...extra });

describe('where OpenCode tidies a chat up (packages/opencode/src/session/overflow.ts usable, its defaults)', () => {
  test('no input limit: the window less the room for an answer (at most 32,000)', () => {
    // NVIDIA Nemotron as the catalogue gives it: a 131,072 window, a 131,072 answer limit.
    expect(tidyUpAt({ context: 131_072, output: 131_072 })).toBe(99_072);
    expect(tidyUpAt({ context: 128_000, output: 4_096 })).toBe(123_904);
  });
  test('an input limit: that, less at most 20,000 kept free', () => {
    expect(tidyUpAt({ context: 400_000, input: 272_000, output: 128_000 })).toBe(252_000);
    expect(tidyUpAt({ context: 200_000, input: 200_000, output: 8_000 })).toBe(192_000);
  });
  test('no window known: nothing to measure', () => {
    expect(tidyUpAt({ context: 0 })).toBe(0);
    expect(tidyUpAt(undefined)).toBe(0);
  });
  test("what counts is what OpenCode counts: the total, else input, output and cache (not reasoning)", () => {
    expect(tokensUsed(tokens(1000, 200, { reasoning: 50, cache: { read: 30, write: 20 } }))).toBe(1250);
    expect(tokensUsed({ ...tokens(1, 1), total: 9000 })).toBe(9000);
    expect(tokensUsed(undefined)).toBe(0);
  });
});

describe('how full: 100% is the tidy-up', () => {
  test('the percent of the way to the tidy-up, never over 100', () => {
    const limit = { context: 131_072, output: 131_072 };
    expect(contextState(tokens(85_000, 200), limit)).toMatchObject({ used: 85_200, tidyAt: 99_072, window: 131_072, percent: 86, level: 'warm' });
    expect(contextState(tokens(120_000), limit).percent).toBe(100);
    expect(contextState(tokens(0), limit)).toBeUndefined();
    expect(contextState(tokens(5), { context: 0 })).toBeUndefined();
  });
  test('colours: as it is under 70, amber from 70, red from 90', () => {
    expect(contextLevel(69)).toBe('calm');
    expect(contextLevel(70)).toBe('warm');
    expect(contextLevel(89)).toBe('warm');
    expect(contextLevel(90)).toBe('hot');
  });
  test("the notice: from 85%, the board's words; the terminal adds where to go", () => {
    expect(NOTICE_AT).toBe(85);
    expect(noticeLines(84)).toBeUndefined();
    expect(noticeLines(86)).toEqual([
      'This chat is 86% full. Near the limit Golaam tidies it up by itself: older parts become a summary.',
      '/compact does it now · /context shows what fills it',
    ]);
  });
});

describe('/context: what fills it', () => {
  const measured = { window: 131_072, tidyAt: 99_072, used: 90_000, instructions: 4_200, memory: 600, tools: 8_200, toolCount: 16 };
  test('the parts in the board\'s order; the conversation is what is left; the rest of the window is kept free', () => {
    expect(contextParts(measured).map(p => [p.key, p.label, p.tokens, p.about])).toEqual([
      ['instructions', "Instructions (Golaam's and the engine's)", 4_200, true],
      ['tools', 'Tools it can use (16)', 8_200, true],
      ['memory', 'Your memory', 600, true],
      ['conversation', 'This conversation', 77_000, true],
      ['free', 'Free', 9_072, true],
      ['kept', 'Kept free so the tidy-up has room', 32_000, false],
    ]);
  });
  test('no memory: no memory row; estimates over the total never make the conversation negative', () => {
    const parts = contextParts({ ...measured, memory: 0, used: 10_000 });
    expect(parts.map(p => p.key)).toEqual(['instructions', 'tools', 'conversation', 'free', 'kept']);
    expect(parts.find(p => p.key === 'conversation').tokens).toBe(0);
  });
  test('80 dots for the window, each part its share; a part with any tokens gets at least one', () => {
    const cells = gridCells(contextParts(measured), 80);
    expect(cells).toHaveLength(80);
    const count = key => cells.filter(c => c === key).length;
    expect(count('memory')).toBe(1);
    // 32,000 of 131,072 is 19.5 dots; the two largest remainders (instructions, free) round up first.
    expect(count('kept')).toBe(19);
    expect(count('instructions') + count('tools') + count('memory') + count('conversation') + count('free') + count('kept')).toBe(80);
    // In order, as the legend reads.
    expect(cells.indexOf('tools')).toBeGreaterThan(cells.lastIndexOf('instructions'));
  });
  test('the header line', () => {
    expect(contextHeader({ model: 'nemotron-3-super', used: 85_200, tidyAt: 99_072, window: 131_072, percent: 86 }))
      .toBe('nemotron-3-super · 85,200 of 99,072 tokens before a tidy-up (86%) · window 131,072');
  });
});
