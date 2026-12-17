import { describe, expect, test } from 'bun:test';
import { escapeHtml } from '../chat-format.mjs';
import { PAGE_KEYS, keysPanelHtml } from './keybindings.mjs';

// Board "Batch 3, drawn", D: /keybindings on the page lists the page's own keys (fixed).
describe("the page's keys", () => {
  // + a card's yes and no (board 7, the user's choice 2026-11-04: Enter sends, Ctrl+Enter says yes).
  test('the keys the page answers, as drawn', () => {
    expect(PAGE_KEYS).toEqual([
      ['Stop the answer', 'Esc'],
      ['Say yes to a card (Golaam asks first)', 'Ctrl+Enter'],
      ['Say no to a card', 'Esc'],
      ['Change the mode (in the message box)', 'Shift+Tab'],
      ['Find something you sent', 'Ctrl+R'],
      ['New chat', 'Ctrl+L'],
      ['Talk instead of typing', 'Ctrl+Shift+Space'],
    ]);
  });
  test('a panel like /stats, and where the changeable keys are', () => {
    const html = keysPanelHtml(escapeHtml);
    expect(html).toContain("<h3>The page's keys</h3>");
    expect(html).toContain('<div class="key-row"><span>Find something you sent</span><kbd>Ctrl+R</kbd></div>');
    expect(html).toContain("The terminal's are yours to change: /keybindings there.");
  });
});
