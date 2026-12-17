// The composer (the typing box and its chip row) floats over the bottom of the chat. A card brought into
// view (an ask card, "Send this email?", a question) must stop above it, not under it. Found live (board
// "Mail at the desk", 2026-10-27): the email card's Send sat under "Working in Golaam". The chat's bottom
// padding is its headroom, but scrolling an element into view ignores padding: scroll-padding-bottom does
// not. So wherever the chat sets its headroom, it sets the same scroll padding.
import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';

const css = readFileSync(new URL('./style.css', import.meta.url), 'utf8');

test('every headroom the chat sets is also its scroll padding', () => {
  const rules = [...css.matchAll(/(^|\n)\s*([^{}\n]*\.messages)\s*\{([^}]*)\}/g)]
    .map(m => ({ selector: m[2].trim(), body: m[3] }))
    .filter(r => /padding(-bottom)?\s*:/.test(r.body));
  expect(rules.length).toBeGreaterThanOrEqual(3);
  for (const { selector, body } of rules) {
    const padding = /padding\s*:\s*([^;]+);/.exec(body)?.[1]?.trim().split(/\s+(?![^(]*\))/);
    const bottom = /padding-bottom\s*:\s*([^;]+);/.exec(body)?.[1]?.trim() ?? (padding ? padding[2] ?? padding[0] : undefined);
    if (!bottom) continue;
    const scroll = /scroll-padding-bottom\s*:\s*([^;]+);/.exec(body)?.[1]?.trim();
    expect([selector, scroll]).toEqual([selector, bottom]);
  }
});

// Found live (board 5.1): Activity's "changed after this run" question opened under the typing box. A section
// (Activity, Research, Bots…) floats the same box over its bottom: its headroom is its scroll padding too.
test('every headroom a section sets is also its scroll padding', () => {
  const rules = [...css.matchAll(/(^|\n)\s*(\.section)\s*\{([^}]*)\}/g)].map(m => m[3]).filter(b => /padding-bottom\s*:/.test(b));
  expect(rules.length).toBeGreaterThanOrEqual(1);
  for (const body of rules) {
    const bottom = /padding-bottom\s*:\s*([^;]+);/.exec(body)[1].trim();
    expect(/scroll-padding-bottom\s*:\s*([^;]+);/.exec(body)?.[1]?.trim()).toBe(bottom);
  }
});
