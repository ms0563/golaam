import { describe, expect, test } from 'bun:test';
import { escapeHtml } from '../chat-format.mjs';
import { clock, statusLineFormHtml, statusLineText } from './status-line.mjs';

// Board "Batch 3, drawn", B (B1c): the words for both screens and the page's form.
const at = new Date('2026-10-14T09:05:00').getTime();

describe('your own status line, in words', () => {
  test('the pieces in order, joined; the time drawn now, by the screen', () => {
    expect(clock(at)).toBe('09:05');
    expect(statusLineText([{ key: 'branch', text: '⎇ main' }, { key: 'folder', text: 'golaam-next' }, { key: 'time' }, { key: 'command', text: 'Fix the invoice' }], at)).toBe('⎇ main · golaam-next · 09:05 · Fix the invoice');
    expect(statusLineText([], at)).toBe('');
  });
  test('Settings › Usage: a tick per piece with an example, and your own command', () => {
    const html = statusLineFormHtml({ settings: { pieces: ['branch'], command: 'git log -1 --format=%s' } }, escapeHtml);
    expect(html).toContain('<h3 class="block-label">Status bar</h3>');
    expect(html).toContain('<input type="checkbox" class="status-piece" value="branch" checked> Git branch <span class="status-example">⎇ main</span>');
    expect(html).toContain('<input type="checkbox" class="status-piece" value="time"> Time');
    expect(html).toContain('id="status-command" type="text" value="git log -1 --format=%s"');
    expect(html).toContain("Only what you type here runs");
  });
});
