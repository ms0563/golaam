import { describe, expect, test } from 'bun:test';
import { documentBlocks, inlineSpans, markdownBlocks } from './markdown-blocks.mjs';
import { escapeHtml, renderInline } from './chat-format.mjs';

// Board "Save as PDF, Word or Markdown": one reading of Markdown for the page,
// the PDF and the Word file, so the three never disagree about what a report says.

describe('the blocks of a report', () => {
  test('headings, paragraphs (lines kept), lists (a new kind starts a new list), quotes, rules', () => {
    const { blocks } = markdownBlocks('# Title\n\nOne line\nand the next\n\n- a\n- b\n1. c\n> said\n---\n### Deep');
    expect(blocks).toEqual([
      { type: 'heading', level: 1, text: 'Title' },
      { type: 'para', lines: ['One line', 'and the next'] },
      { type: 'list', ordered: false, items: ['a', 'b'] },
      { type: 'list', ordered: true, items: ['c'] },
      { type: 'quote', text: 'said' },
      { type: 'hr' },
      { type: 'heading', level: 3, text: 'Deep' },
    ]);
  });
  test('a table needs its separator row; alignment from the colons; a short row padded', () => {
    const { blocks } = markdownBlocks('| A | B |\n|:--|--:|\n| 1 |\n\nx | y without a separator');
    expect(blocks).toEqual([
      { type: 'table', align: ['left', 'right'], head: ['A', 'B'], rows: [['1', '']] },
      { type: 'para', lines: ['x | y without a separator'] },
    ]);
  });
  test('fenced code: its own block, never read as Markdown', () => {
    const { blocks, fences } = markdownBlocks('Before\n\n```js\n# not a heading\n```\n\nAfter');
    expect(blocks).toEqual([{ type: 'para', lines: ['Before'] }, { type: 'fence', index: 0 }, { type: 'para', lines: ['After'] }]);
    expect(fences).toEqual([{ lang: 'js', body: '# not a heading' }]);
  });
  test('for a document: fences as code blocks, even one written inside a paragraph', () => {
    expect(documentBlocks('Text ```py\nx = 1\n``` more')).toEqual([
      { type: 'para', lines: ['Text'] },
      { type: 'code', lang: 'py', text: 'x = 1' },
      { type: 'para', lines: ['more'] },
    ]);
  });
});

describe('the words of a line', () => {
  test('bold, italic, code, struck out, links; a backslash keeps a character as it is', () => {
    expect(inlineSpans('A **b** *i* `c*o*` ~~s~~ [l](https://x.example) \\*n\\*')).toEqual([
      { text: 'A ' }, { text: 'b', bold: true }, { text: ' ' }, { text: 'i', italic: true }, { text: ' ' },
      { text: 'c*o*', code: true }, { text: ' ' }, { text: 's', strike: true }, { text: ' ' },
      { text: 'l', href: 'https://x.example' }, { text: ' *n*' },
    ]);
  });
  test('a link that is no web or mail address stays as written; one to a file here shows where it is', () => {
    expect(inlineSpans('[x](javascript:alert(1))')).toEqual([{ text: '[x](javascript:alert(1))' }]);
    expect(inlineSpans('[a.pdf](C:/Users/me/a.pdf)')).toEqual([{ text: 'C:\\Users\\me\\a.pdf', code: true }]);
  });
  test('reads the words exactly as the page shows them', () => {
    const shown = s => renderInline(escapeHtml(s)).replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#039;/g, "'").replace(/&amp;/g, '&');
    for (const s of ['2 * 3 * 4', '**a** and *b* and ***c***', 'snake_case and \\_x\\_', 'a `**not bold**` b', '[Menye et al.](https://doi.org/10.1/a), 2025', 'C:\\\\path\\\\x', '~~gone~~ **[link](https://a.b)**']) {
      expect(inlineSpans(s).map(x => x.text).join('')).toBe(shown(s));
    }
  });
});

describe('italic with underscores, as the page shows it', () => {
  test('_words_ in italic; snake_case left alone', () => {
    expect(inlineSpans('_A draft_ and snake_case')).toEqual([{ text: 'A draft', italic: true }, { text: ' and snake_case' }]);
  });
});
