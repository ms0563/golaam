// Break-it H5 (2026-10-30), board "H5: Which chat am I in" (R1, T1, C1).
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { STILL_ANSWERING, TAB_KEYS, createTabChat } from './tab-chat.mjs';

/** A stand-in for one tab's sessionStorage. */
function tabStorage() {
  const m = new Map();
  return { getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k) };
}

describe("a tab's chat (T1: each tab its own; R1: a reload keeps it)", () => {
  test("the page's id and the engine's id, kept in the tab's own storage; cleared for a new chat", () => {
    const store = tabStorage();
    const tab = createTabChat(store);
    expect([tab.pageChat(), tab.engineChat()]).toEqual([null, null]);
    tab.setPageChat('s_one');
    tab.setEngineChat('ses_abc');
    // A reload: the same tab's storage, read again.
    const reloaded = createTabChat(store);
    expect([reloaded.pageChat(), reloaded.engineChat()]).toEqual(['s_one', 'ses_abc']);
    reloaded.setEngineChat(null);
    expect(reloaded.engineChat()).toBeNull();
    // Another tab: its own storage, a fresh chat.
    expect(createTabChat(tabStorage()).pageChat()).toBeNull();
  });

  test('a storage that refuses (a private window) never breaks the page', () => {
    const refusing = { getItem() { throw new Error('denied'); }, setItem() { throw new Error('denied'); }, removeItem() { throw new Error('denied'); } };
    const tab = createTabChat(refusing);
    expect(() => tab.setPageChat('s_x')).not.toThrow();
    expect(tab.pageChat()).toBeNull();
    expect(createTabChat(undefined).engineChat()).toBeNull();
  });

  test("the page keeps its chat per tab, never in the storage every tab shares", () => {
    const chat = readFileSync(new URL('../chat.js', import.meta.url), 'utf8');
    expect(chat).not.toMatch(/localStorage\.(get|set)Item\(SESSION_KEY/);
    expect(TAB_KEYS.chat).toBe('golaam:session');
    expect(STILL_ANSWERING).toBe('Golaam is still answering this. It shows here when it is done.');
  });
});
