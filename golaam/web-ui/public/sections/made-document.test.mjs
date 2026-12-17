import { describe, expect, test } from 'bun:test';
import { escapeHtml } from '../chat-format.mjs';
import { FORM_OPEN } from './form-fill.mjs';
import { MADE_REVEAL, NO_MARKDOWN_YET, madeAnswer, madeCardHtml, madeStep, parseMade } from './made-document.mjs';

const made = { files: ['C:\\Users\\k\\Golaam\\workspace\\price-list.pdf'], pages: 1, words: 64, characters: 297, missingChars: [] };

// Step 7 (U8): Karim asked for a price list to print and got "C:\Users\…\workspace\price-list.pdf".
describe('a made document: one set of words for the model, both screens, /files and the card', () => {
  test("the model's answer: the files, the counts, and that the user has Open it (so no full path)", () => {
    expect(madeAnswer(made)).toBe([
      'Made: C:\\Users\\k\\Golaam\\workspace\\price-list.pdf',
      '1 page · 64 words · 297 characters without spaces',
      'The user sees the file under this step, with Open it and Show in folder: name it, without its full path.',
    ].join('\n'));
    expect(madeAnswer({ ...made, pages: undefined, missingChars: ['ক'] })).toContain('missing from the PDF: ক');
  });

  test('read back: the files (a PDF and a Word file, a path with spaces) and the pages; nothing made, null', () => {
    expect(parseMade(madeAnswer(made))).toEqual({ files: [made.files[0]], pages: 1 });
    const two = madeAnswer({ ...made, files: ['C:\\My Docs\\cv.pdf', 'C:\\My Docs\\cv.docx'], pages: 2 });
    expect(parseMade(two)).toEqual({ files: ['C:\\My Docs\\cv.pdf', 'C:\\My Docs\\cv.docx'], pages: 2 });
    expect(parseMade(madeAnswer({ ...made, files: ['/home/k/cv.docx'], pages: undefined }))).toEqual({ files: ['/home/k/cv.docx'], pages: undefined });
    expect(parseMade(NO_MARKDOWN_YET('C:\\w\\price-list.md'))).toBeNull();
    expect(parseMade('Not an application document: …')).toBeNull();
  });

  test('the step: what it makes while it runs, then what it made and its pages', () => {
    expect(madeStep({ file: 'C:\\w\\price-list.md' })).toEqual({ text: 'Making price-list.pdf', tail: '' });
    expect(madeStep({ file: '/w/cv.md', word: true })).toEqual({ text: 'Making cv.pdf and cv.docx', tail: '' });
    expect(madeStep({ file: '/w/cv.md', pdf: false, word: true })).toEqual({ text: 'Making cv.docx', tail: '' });
    expect(madeStep({ file: 'C:\\w\\price-list.md' }, madeAnswer(made))).toEqual({ text: 'Made price-list.pdf', tail: '1 page' });
  });

  test("the card, as the board drew it: the file and pages, Open it, Show in folder, the folder it is in", () => {
    const html = madeCardHtml(parseMade(madeAnswer(made)), escapeHtml);
    expect(html).toBe(
      '<div class="form-card-head">price-list.pdf · 1 page</div>'
      + '<div class="form-card-foot"><button type="button" class="btn" data-open-file="C:\\Users\\k\\Golaam\\workspace\\price-list.pdf">Open it</button>'
      + '<button type="button" class="btn ghost" data-reveal-file="C:\\Users\\k\\Golaam\\workspace\\price-list.pdf">Show in folder</button>'
      + '<span class="form-card-note">Saved in workspace</span></div>');
    // Two files: an Open for each, by what it is.
    const two = madeCardHtml({ files: ['/w/cv.pdf', '/w/cv.docx'], pages: 2 }, escapeHtml);
    expect(two).toContain('>Open the PDF</button>');
    expect(two).toContain('>Open the Word file</button>');
    // The page's one click handler finds both buttons (chat.js: the /files door).
    expect(FORM_OPEN).toBe('.form-card [data-open-file]');
    expect(MADE_REVEAL).toBe('.form-card [data-reveal-file]');
  });
});
