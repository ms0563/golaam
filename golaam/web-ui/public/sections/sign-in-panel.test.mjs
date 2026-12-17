// One rule for every sign-in panel (sign-in-panel.mjs). 2026-12-16, the user, walking through the first
// setup: after a failed Claude sign-in it said "Press Sign in to try again", and pressing the row did
// nothing, however often (first-setup.mjs only started a sign-in in an empty slot; ChatGPT's and Copilot's
// panels refused while any panel was there).
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { endPanel, makeRoomForSignIn } from './sign-in-panel.mjs';

/** A stand-in slot holding at most one panel, as the page's are. */
function slot() {
  let panel = null;
  const wrap = {
    querySelector: sel => (sel === '.conn-signin' ? panel : null),
    add() { panel = { dataset: {}, remove() { panel = null; } }; return panel; },
    get panel() { return panel; },
  };
  return wrap;
}

const source = name => readFileSync(new URL(`./${name}`, import.meta.url), 'utf8');

describe('pressing Sign in again', () => {
  test('an empty slot: a sign-in starts', () => {
    expect(makeRoomForSignIn(slot())).toBe(true);
  });

  test('a sign-in still waiting stays, and no second one starts beside it', () => {
    const wrap = slot();
    const waiting = wrap.add();
    expect(makeRoomForSignIn(wrap)).toBe(false);
    expect(wrap.panel).toBe(waiting);
  });

  test('a sign-in that stopped gives way: its panel goes and a fresh one starts', () => {
    const wrap = slot();
    endPanel(wrap.add());
    expect(makeRoomForSignIn(wrap)).toBe(true);
    expect(wrap.panel).toBeNull();
  });

  test('every sign-in on the page keeps this one rule, and marks a panel that stopped', () => {
    const claude = source('claude-plan.mjs');
    expect(claude).toContain('makeRoomForSignIn(wrap)');
    expect(claude).toContain('endPanel(panel)');
    const accounts = source('connections.mjs');
    expect(accounts).toContain('if (!makeRoomForSignIn(wrap)) return;');
    expect(accounts).not.toContain("if (wrap.querySelector('.conn-signin')) return;");
    expect(accounts).toMatch(/const fail = message => \{[^}]*endPanel\(panel\)/);
    // The first setup hands every press to the sign-in, never only while its slot is empty.
    const setup = source('first-setup.mjs');
    expect(setup).toContain("if (wrap) kit.signIn(button.dataset.id, wrap);");
    expect(setup).not.toContain('!wrap.childElementCount');
  });
});
