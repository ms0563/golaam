import { describe, expect, test } from 'bun:test';
import { escapeHtml } from '../chat-format.mjs';
import { FILES_EMPTY, fileNote, filesPanelHtml } from './chat-files.mjs';

// Board "Batch 2, drawn", E (E1a): the words for both screens, and the page's panel.
const files = [
  { path: 'C:/p/src/app.ts', shown: 'src/app.ts', how: 'changed', additions: 12, deletions: 3, old: false, canOpen: true },
  { path: 'C:/p/notes/plan.md', shown: 'notes/plan.md', how: 'read', additions: 0, deletions: 0, old: false, canOpen: true },
  { path: 'C:/h/attachments/assignment.pdf', shown: '~/attachments/assignment.pdf', how: 'given', additions: 0, deletions: 0, note: 'as text', old: false, canOpen: true },
  { path: 'C:/p/old/draft.md', shown: 'old/draft.md', how: 'read', additions: 0, deletions: 0, old: true, canOpen: true },
  { path: null, shown: 'pasted.png', how: 'given', additions: 0, deletions: 0, old: false, canOpen: false },
];

describe('the files in this chat, in words', () => {
  test("what each row says on its right: the +/-, the note, or that only a summary is left", () => {
    expect(fileNote(files[0])).toBe('+12 −3');
    expect(fileNote(files[1])).toBe('');
    expect(fileNote(files[2])).toBe('as text');
    expect(fileNote({ ...files[0], additions: 3, deletions: 0, note: 'new' })).toBe('new · +3');
    expect(fileNote(files[3])).toBe('summary only');
    expect(fileNote(files[3], { long: true })).toBe('before the tidy-up: summary only');
  });
  test('the page: a title with the count, a row per file with its tag; a file opens with a click', () => {
    const html = filesPanelHtml({ ok: true, files }, escapeHtml);
    expect(html).toContain('<h3>Files in this chat</h3><span class="files-count">5</span>');
    expect(html).toContain('<button type="button" class="files-row" data-file-path="C:/p/src/app.ts" title="Open it"><span class="files-tag files-changed">changed</span><span class="files-name">src/app.ts</span><span class="files-note">+12 −3</span></button>');
    expect(html).toContain('class="files-row is-old"');
    expect(html).toContain('<div class="files-row is-plain"><span class="files-tag files-given">given</span><span class="files-name">pasted.png</span>');
  });
  test('nothing yet, or the chat could not be read', () => {
    expect(filesPanelHtml({ ok: true, files: [] }, escapeHtml)).toContain(FILES_EMPTY);
    expect(filesPanelHtml({ ok: false, error: 'Engine down' }, escapeHtml)).toContain('Engine down');
  });
});
