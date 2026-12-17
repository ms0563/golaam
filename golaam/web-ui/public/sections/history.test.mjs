import { describe, expect, test } from 'bun:test';
import { escapeHtml } from '../chat-format.mjs';
import { historyTitleHtml, matchesSession, tagChipsHtml, tagNotice } from './history.mjs';

// Board "Batch 2, drawn", A (A1a): tags in the Past chats panel.
describe('Past chats and tags', () => {
  const chat = { title: 'How computers work', cwd: 'C:/Users/me/Desktop', gitBranch: null, tags: ['study', 'computers'] };

  test("the search finds a chat by its tags too, as well as its title, folder and branch", () => {
    expect(matchesSession(chat, 'study')).toBe(true);
    expect(matchesSession(chat, 'COMPUTERS')).toBe(true);
    expect(matchesSession(chat, 'desktop')).toBe(true);
    expect(matchesSession(chat, 'cooking')).toBe(false);
    expect(matchesSession({ title: 'x' }, 'x')).toBe(true);
  });

  test('each tag in the row, with an × that takes it off (no button inside the row button)', () => {
    const html = tagChipsHtml(['study', '<b>'], 3, escapeHtml);
    expect(html).toContain('<span class="history-tag">study<span class="history-tag-x" data-index="3" data-tag="study" role="button" aria-label="Take the tag study off this chat" title="Take the tag off">×</span></span>');
    expect(html).toContain('&lt;b&gt;');
    expect(html).not.toContain('<button');
    expect(tagChipsHtml([], 0, escapeHtml)).toBe('');
  });

  test("what the chat says after /tag", () => {
    expect(tagNotice('study', ['computers', 'study'])).toBe('Tagged "study". This chat: computers · study');
  });
});

// Board "Batch 3, drawn", A: a chat's colour dot beside it in Past chats.
describe('a chat with a colour in Past chats', () => {
  test('its dot before the title; none without one', () => {
    expect(historyTitleHtml({ title: 'Essay', color: 'blue' })).toBe(`<span class="history-title"><span class="chat-dot" style="color:#82aaff" title="This chat's colour: blue">●</span>Essay</span>`);
    expect(historyTitleHtml({ title: 'Rice', color: null })).toBe('<span class="history-title">Rice</span>');
  });
});

// Board "The chat places" (C1a): Golaam's chat pinned at the top of Past chats, your chats under it.
describe("Golaam's chat at the top of Past chats", () => {
  test('pinned when the page can open it; then "Your chats"', async () => {
    const { deskTop } = await import('./history.mjs');
    const html = deskTop(() => {});
    expect(html).toContain('data-desk');
    expect(html).toContain("Golaam's chat");
    expect(html).toContain('Your chats');
    // Not a chat row: the rows' positions (data-index) and the arrow keys stay your chats'.
    expect(html).not.toContain('history-row"');
    expect(deskTop(null)).toBe('');
  });
});
