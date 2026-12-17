import { describe, expect, test } from 'bun:test';
import { HINT_AFTER_MS, hintsFor, nextHint } from './hints.mjs';

// Board "Batch 2, drawn", D (D1a): one short tip while Golaam works, after 5 seconds.
describe('the hints while Golaam works', () => {
  test('after 5 seconds of working, so a short answer never shows one', () => {
    expect(HINT_AFTER_MS).toBe(5000);
  });
  test("each screen names only what it has: the terminal's /memory and /settings, the page's @plugin and Settings", () => {
    const terminal = hintsFor('terminal');
    const page = hintsFor('page');
    for (const both of ['/btw asks a side question without derailing this chat', 'Ctrl+R in the box finds anything you sent before', 'Esc stops an answer', '/tag puts a word on a chat to find it later']) {
      expect(terminal).toContain(both);
      expect(page).toContain(both);
    }
    expect(terminal).toContain('/memory shows what Golaam remembers about you');
    expect(terminal).toContain('/settings has your fallbacks and the phone');
    expect(terminal.some(h => h.includes('@'))).toBe(false);
    expect(page).toContain("@ and a plugin's name makes it use that plugin");
    expect(page).toContain('Settings has your fallbacks, the phone and your memory');
    expect(page.some(h => /^\/(memory|settings)\b/.test(h))).toBe(false);
  });
  test('a different one each time, never the same twice in a row', () => {
    const list = hintsFor('terminal');
    let last;
    for (const r of [0, 0, 0.5, 0.5, 0.99, 0.99]) {
      const next = nextHint('terminal', last, () => r);
      expect(list).toContain(next);
      expect(next).not.toBe(last);
      last = next;
    }
  });
});
