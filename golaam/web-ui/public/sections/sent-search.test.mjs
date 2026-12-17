import { describe, expect, test } from 'bun:test';
import { escapeHtml } from '../chat-format.mjs';
import { hintLine, isFindKey, markMatch, metaLine } from './sent-search.mjs';

// Board "Batch 1, drawn", B: Ctrl+R on the page, the Past chats panel's own rows.
describe('the search rows', () => {
  test('the match is marked, in any case, and everything else is escaped', () => {
    expect(markMatch('Nvidia <b>chips</b>', 'NVID', escapeHtml)).toBe('<mark>Nvid</mark>ia &lt;b&gt;chips&lt;/b&gt;');
    expect(markMatch('a & b', '', escapeHtml)).toBe('a &amp; b');
    expect(markMatch('no match here', 'zzz', escapeHtml)).toBe('no match here');
  });
  test('when, where and in which chat; nothing said where it is not known', () => {
    const now = Date.parse('2026-10-13T20:00:00Z');
    expect(metaLine({ at: now - 2 * 3_600_000, where: 'page', title: 'Hello' }, now)).toBe('2h ago · page · "Hello"');
    expect(metaLine({ at: now - 3 * 86_400_000, where: null, title: 'Greeting' }, now)).toBe('3d ago · "Greeting"');
    expect(metaLine({ at: now - 60_000, where: 'phone', title: '' }, now)).toBe('1m ago · phone');
  });
  test('the hint line counts what matched of everything you sent', () => {
    expect(hintLine(3, 412)).toBe('↑ ↓ choose · Enter puts it in the box · Esc closes · 3 of 412 messages');
    expect(hintLine(1, 1)).toBe('↑ ↓ choose · Enter puts it in the box · Esc closes · 1 of 1 message');
  });
});

// The user's choice (2026-11-04): Ctrl+R means "find something you sent" everywhere on the page (measured
// in the app: outside the box it reloaded the whole page).
describe('the find key', () => {
  test('Ctrl+R alone, in either case', () => {
    expect(isFindKey({ key: 'r', ctrlKey: true })).toBe(true);
    expect(isFindKey({ key: 'R', ctrlKey: true })).toBe(true);
  });
  test('never Ctrl+Shift+R, Alt, or a Mac\'s Cmd+R (the browser\'s own reload there)', () => {
    expect(isFindKey({ key: 'R', ctrlKey: true, shiftKey: true })).toBe(false);
    expect(isFindKey({ key: 'r', ctrlKey: true, altKey: true })).toBe(false);
    expect(isFindKey({ key: 'r', metaKey: true })).toBe(false);
    expect(isFindKey({ key: 'r' })).toBe(false);
  });
});
