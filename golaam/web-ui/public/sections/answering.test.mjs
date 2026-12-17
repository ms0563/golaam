// Break-it H1 (2026-10-30), board "H1: Stop and switching chats" (A1, B1, Esc as drawn).
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { ANSWERING_WORDS, createAnswering, emptyAfterRetry, escStops, retryWords } from './answering.mjs';

describe('the answer running on the page', () => {
  test("Stop stops the answer's own chat, also after the screen moved on", () => {
    const a = createAnswering();
    expect([a.running(), a.chat()]).toEqual([false, null]);
    a.start('s_story');
    a.named('s_story');
    expect(a.chat()).toBe('s_story');
    // The server may run it under another id (a bot's chat): Stop follows it.
    a.named('bot_ada');
    expect(a.chat()).toBe('bot_ada');
    a.end();
    expect([a.running(), a.chat()]).toEqual([false, null]);
    // Nothing running: a late `session` event names nothing.
    a.named('s_late');
    expect(a.chat()).toBeNull();
  });

  test('each notice once per answer (A1, B1); a new answer may say it again', () => {
    const a = createAnswering();
    expect(a.once('switching')).toBeNull();
    a.start('s1');
    expect(a.once('switching')).toBe(ANSWERING_WORDS.switching);
    expect(a.once('switching')).toBeNull();
    expect(a.once('sending')).toBe(ANSWERING_WORDS.sending);
    expect(a.once('sending')).toBeNull();
    expect(a.once('other')).toBeNull();
    a.end();
    a.start('s1');
    expect(a.once('switching')).toBe(ANSWERING_WORDS.switching);
  });

  test("the words: a bot's chat keeps its own, and the page says them through the one notice", () => {
    expect(ANSWERING_WORDS.switching).toBe('Wait for the answer to finish, or press Stop, before opening another chat.');
    expect(ANSWERING_WORDS.sending).toBe('Golaam is still answering. Your message stays in the box: send it when the answer ends, or press Stop.');
    const chat = readFileSync(new URL('../chat.js', import.meta.url), 'utf8');
    // Not a red error card any more (A1): the words live here only.
    expect(chat).not.toContain("addError('Wait for the answer to finish");
  });
});

describe('Esc while answering (the board\'s table)', () => {
  test('in the chat with nothing open: stops', () => {
    expect(escStops({ running: true, section: 'chat', used: false })).toBe(true);
  });
  test('a panel, menu or card took the key: it closes only that', () => {
    expect(escStops({ running: true, section: 'chat', used: true })).toBe(false);
  });
  test('Settings or another section: nothing', () => {
    expect(escStops({ running: true, section: 'settings', used: false })).toBe(false);
    expect(escStops({ running: true, section: 'studio', used: false })).toBe(false);
  });
  test('no answer running: nothing', () => {
    expect(escStops({ running: false, section: 'chat', used: false })).toBe(false);
  });
});

// Every panel that closes on Esc must say it used the key, or the chat's Esc would also stop the answer
// (break-it H1: Past chats did). The ones that let it through were usage, the gallery, the folder menu,
// Settings' connections pop-up and Activity's card.
describe('every Esc that closes something marks the key as used', () => {
  for (const file of ['usage', 'gallery', 'workspace', 'settings', 'activity', 'history', 'provider-picker']) {
    test(file, () => {
      const src = readFileSync(new URL(`./${file}.mjs`, import.meta.url), 'utf8');
      // Each Esc check, and the few lines after it, where it closes what it closes.
      const handlers = [...src.matchAll(/(?:\.key|\.code) [!=]==? 'Escape'[^\n]*(?:\n[^\n]*){0,3}/g)].map(m => m[0]);
      expect(handlers.length).toBeGreaterThan(0);
      for (const h of handlers) expect([h, h.includes('preventDefault()')]).toEqual([h, true]);
    });
  }
});

// Break-it M11 (2026-10-30): the engine tried a slow model again and again while the page said only
// "Thinking", then "(no response)". The words the user OK'd on 2026-11-05.
describe('the engine trying again', () => {
  test('the live line names the try; the line under it, why the last one failed', () => {
    expect(retryWords({ attempt: 1, message: 'Provider response headers timed out after 300000ms' })).toEqual({
      label: 'Trying again, try 2',
      reason: 'The last try failed: Provider response headers timed out after 300000ms',
    });
    expect(retryWords({ attempt: 4, message: '' })).toEqual({ label: 'Trying again, try 5', reason: '' });
    expect(retryWords({})).toEqual({ label: 'Trying again', reason: '' });
  });

  test('an empty answer after a failed try says so, with the reason', () => {
    expect(emptyAfterRetry('Provider response headers timed out after 300000ms')).toBe('No answer came. The try before failed: Provider response headers timed out after 300000ms');
    expect(emptyAfterRetry('')).toBeNull();
    expect(emptyAfterRetry(undefined)).toBeNull();
  });
});
