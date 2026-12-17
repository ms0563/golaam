// Break-it H4 (2026-10-30), board "H4: When Golaam has stopped" (A2, B1).
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { GONE_WORDS, createGolaamLink, goneCard } from './golaam-gone.mjs';

/** A stand-in EventSource: its events, and its readyState as the browser keeps it. */
function source() {
  const handlers = {};
  return {
    readyState: 1,
    addEventListener(name, fn) { (handlers[name] ??= []).push(fn); },
    emit(name, readyState) { this.readyState = readyState; for (const fn of handlers[name] ?? []) fn(); },
  };
}

describe('the pill knows when Golaam has stopped, and when it is back (B1)', () => {
  test('the presence line dropping says gone; opening again says back; each change told once', () => {
    const s = source();
    const told = [];
    const link = createGolaamLink({ source: s, onChange: gone => told.push(gone) });
    expect(link.isGone()).toBe(false);
    s.emit('error', 0);
    s.emit('error', 0);
    expect([link.isGone(), told]).toEqual([true, [true]]);
    s.emit('open', 1);
    expect([link.isGone(), told]).toEqual([false, [true, false]]);
  });

  test('an error while the line is still open is not "gone"', () => {
    const s = source();
    const link = createGolaamLink({ source: s });
    s.emit('error', 1);
    expect(link.isGone()).toBe(false);
  });

  test('a request that could not reach Golaam says gone too; no stream at all still works', () => {
    const told = [];
    const link = createGolaamLink({ onChange: gone => told.push(gone) });
    link.gone();
    link.back();
    expect(told).toEqual([true, false]);
  });
});

describe('the words (A2, and an answer cut short)', () => {
  test('plain words first; the technical ones only under Details', () => {
    expect(goneCard(GONE_WORDS.notSent, 'Failed to fetch')).toBe('Golaam has stopped, so this was not sent. Start Golaam again, then press Send again.\n\nFailed to fetch');
    expect(goneCard(GONE_WORDS.midway, '')).toBe(GONE_WORDS.midway);
    expect(GONE_WORDS.pill).toBe('Golaam stopped');
    expect(GONE_WORDS.pillTitle).toBe('Golaam is not running on this computer. Start it again; this page picks up by itself.');
  });

  // Seen in the first live screenshot: the dot had its class, and a rule hid every dot it did not know.
  test('the pill is drawn: its red dot shows, its edge is red', () => {
    const css = readFileSync(new URL('../style.css', import.meta.url), 'utf8');
    const hide = /\.conn-dot((?::not\(\.[a-z-]+\))+) \{ display: none; \}/.exec(css);
    expect(hide?.[1]).toContain(':not(.is-gone)');
    expect(css).toContain('.conn-dot.is-gone { background: var(--danger); }');
    expect(css).toMatch(/\.status-btn\.is-gone \{[^}]*var\(--danger\)/);
  });

  test("the page no longer shows the raw words", () => {
    const chat = readFileSync(new URL('../chat.js', import.meta.url), 'utf8');
    expect(chat).not.toContain('addError(`Request failed: ${err.message}`);\n    inflight = false;');
    expect(chat).not.toContain("addError(`Stream error: ${err.message}`);");
  });
});
