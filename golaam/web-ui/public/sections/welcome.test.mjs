import { describe, expect, test } from 'bun:test';
import { AWAY_MS, awayText, awayWatch, welcomeLines } from './welcome.mjs';

// Board "Batch 1, drawn", E (E1b: an hour away; E2a: put together from the saved chat, no model call).
const H = 3_600_000;

describe('when it counts as a break', () => {
  test('an hour away (E1b)', () => expect(AWAY_MS).toBe(H));

  test('the page: hidden for an hour or more, then shown again; once', () => {
    const w = awayWatch();
    w.left(0);
    expect(w.back(59 * 60_000)).toBeUndefined();
    w.left(100 * 60_000);
    expect(w.back(100 * 60_000 + 2 * H + 10 * 60_000)).toEqual({ since: 100 * 60_000, away: 2 * H + 10 * 60_000 });
    expect(w.back(10 * H)).toBeUndefined();
  });

  test('the terminal: its window left and came back; or, where the console never says so, the first key after an hour', () => {
    const quiet = awayWatch();
    expect(quiet.key(0)).toBeUndefined();
    expect(quiet.key(30 * 60_000)).toBeUndefined();
    expect(quiet.key(30 * 60_000 + H)).toEqual({ since: 30 * 60_000, away: H });
    // A console that reports focus: keys alone never count (a long read is not a break).
    const told = awayWatch();
    told.left(0);
    told.back(1000);
    told.key(2000);
    expect(told.key(2000 + 2 * H)).toBeUndefined();
  });
});

describe('the note', () => {
  test('how long', () => {
    expect(awayText(2 * H + 10 * 60_000)).toBe('away 2 h 10 min');
    expect(awayText(H)).toBe('away 1 h');
    expect(awayText(50 * H)).toBe('away 2 days');
    expect(awayText(26 * H)).toBe('away 1 day');
    // Under an hour (only when the hour is shortened, for checks): minutes, never "0 h".
    expect(awayText(5000)).toBe('away 1 min');
    expect(awayText(25 * 60_000)).toBe('away 25 min');
  });

  test("the board's words: the chat, your last question, the start of the answer, what finished", () => {
    const chat = { title: 'Hello', model: 'Luna', asked: 'Well Ummm, I dont know what to tell you, but yeah, maybe some basics', answered: "Let's start with the chips inside…\nMore lines." };
    expect(welcomeLines({ chat, finished: 1 })).toEqual([
      'You were in "Hello" with Luna. You asked: "Well Ummm, I dont know what to tell you, but yeah, maybe…". Golaam answered: "Let\'s start with the chips inside…"',
      'While you were away: 1 task finished.',
    ]);
    expect(welcomeLines({ chat, finished: 2 }, { terminal: true })[1]).toBe('While you were away: 2 tasks finished (/activity).');
  });

  test('only what there is; nothing to say, no note', () => {
    expect(welcomeLines({ chat: { title: 'T', model: 'm', asked: 'hi', answered: '' }, finished: 0 })).toEqual(['You were in "T" with m. You asked: "hi".']);
    expect(welcomeLines({ chat: null, finished: 3 })).toEqual(['While you were away: 3 tasks finished.']);
    expect(welcomeLines({ chat: null, finished: 0 })).toBeNull();
  });
});

// Board 5.1: Welcome back says how many changes the runs made, and opens them.
test('changes: counted in the same line', async () => {
  const { welcomeLines } = await import('./welcome.mjs');
  expect(welcomeLines({ chat: null, finished: 1, changes: 5 })).toEqual(['While you were away: 1 task finished · 5 changes.']);
  expect(welcomeLines({ chat: null, finished: 2, changes: 1 }, { terminal: true })).toEqual(['While you were away: 2 tasks finished · 1 change (/activity).']);
});
