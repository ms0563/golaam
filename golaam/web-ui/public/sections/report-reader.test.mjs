import { describe, expect, test } from 'bun:test';
import { renderMarkdown } from '../chat-format.mjs';
import { askAboutText, askAboutTwo, digSections, makeMenuHtml, readerHtml, saveMenuHtml, savedLine, saveName, updatesMenuHtml } from './report-reader.mjs';
import { reportHtml } from './report.mjs';

// Board "Reading a research report" (R1b): a reading view over the page.
const job = { topic: 'CJP', started: new Date('2026-10-10T21:39:00').getTime(), report: 'C:/Users/me/.golaam-next/reach/research/r1/report.md' };
const md = '## Summary\n\nA movement [1].\n\n## Sources\n\n1. [Who are the CJP?](https://www.thehindu.com/news/cjp)\n';

describe('the reading view', () => {
  test('the top: the topic, what it is, how many sources; Ask about this, Copy, Save, close', () => {
    const html = readerHtml(job, md, renderMarkdown, reportHtml);
    expect(html).toContain('<div class="rr-title long-title" data-long-title="CJP">CJP</div>');
    expect(html).toContain('research · Oct 10 · 1 source');
    expect(html).toContain('data-rr="ask"');
    expect(html).toContain('>Copy</button>');
    expect(html).toContain('data-rr="save" aria-expanded="false">Save as ▾</button>');
    expect(html).toContain('aria-label="Close the report"');
  });
  test("the sections listed to jump to; the report itself, its source numbers linked", () => {
    const html = readerHtml(job, md, renderMarkdown, reportHtml);
    expect(html).toContain('<a href="#report-summary" data-rr-jump="report-summary">Summary</a>');
    expect(html).toContain('<a href="#report-sources" data-rr-jump="report-sources">Sources (1)</a>');
    expect(html).toContain('<sup class="cite"><a href="https://www.thehindu.com/news/cjp"');
  });
  test('Ask about this: the same words the terminal puts in its box; Save: a plain file name', () => {
    expect(askAboutText(job)).toBe('Read my research report "CJP" (C:/Users/me/.golaam-next/reach/research/r1/report.md) and ');
    expect(saveName('CJP: what is it? / 2026')).toBe('CJP what is it 2026.md');
  });
});

// Board "Save as PDF, Word or Markdown": one Save, three kinds, a look.
describe('save as', () => {
  const looks = [{ id: 'academic', name: 'Academic paper' }, { id: 'clean', name: 'Clean report' }, { id: 'thesis', name: 'Thesis, with a title page' }];
  test('the kinds (PDF says how long the first time), then the look, the one picked marked', () => {
    const html = saveMenuHtml(looks, 'clean');
    expect(html).toContain('<button type="button" class="rr-save-kind" data-rr-as="pdf"><span>PDF</span><small>about 20 s the first time</small></button>');
    expect(html).toContain('data-rr-as="docx"><span>Word (.docx)</span>');
    expect(html).toContain('data-rr-as="md"><span>Markdown (.md)</span>');
    expect(html).toContain('<button type="button" class="rr-save-look" data-rr-look="clean" aria-pressed="true">● Clean report</button>');
    expect(html).toContain('<button type="button" class="rr-save-look" data-rr-look="academic" aria-pressed="false">○ Academic paper</button>');
  });
  test('what happened, in a line: pages and the check; a heading or a character the PDF lacks, named; a Word file; an error as it is', () => {
    expect(savedLine({ ok: true, name: 'Ageing.pdf', pages: 7, missingHeadings: [], missingChars: [] })).toEqual({ ok: true, text: '✓ Ageing.pdf, 7 pages: checked, every heading in it' });
    expect(savedLine({ ok: true, name: 'Ageing.pdf', pages: 1, missingHeadings: ['Gaps'], missingChars: ['ঌ', 'ঽ'] })).toEqual({ ok: false, text: '✓ Ageing.pdf, 1 page: 1 heading not found in it (Gaps) · 2 characters no font here has (ঌ ঽ)' });
    expect(savedLine({ ok: true, name: 'Ageing.docx' })).toEqual({ ok: true, text: '✓ Ageing.docx' });
    expect(savedLine({ ok: false, error: 'PDF needs LaTeX, which is not installed.' })).toEqual({ ok: false, text: 'PDF needs LaTeX, which is not installed.' });
  });
});

// Board "After a research is done": two ticked in the library, asked about together.
describe('ask about these two', () => {
  test('the same words as Ask about this, for both reports', () => {
    expect(askAboutTwo({ topic: 'A', report: 'C:/r/a/report.md' }, { topic: 'B', report: 'C:/r/b/report.md' })).toBe('Read my research reports "A" (C:/r/a/report.md) and "B" (C:/r/b/report.md), and ');
  });
});

// Board "After a research is done" (A3a): any section can be dug into; its list of sources cannot.
describe('dig deeper', () => {
  test('the sections, in their words; the title, Sources and References are none', () => {
    expect(digSections('# Battery ageing\n\n## Summary\n\nx\n\n## Chemical *ageing*\n\n### Detail\n\n## Sources\n\n1. a\n\n## References\n\nb')).toEqual(['Summary', 'Chemical ageing', 'Detail']);
  });
});

// Board "After a research is done" (A2a): Keep me updated ▾ in the reader.
describe('keep me updated', () => {
  test('every week, every month, off; the one set marked', () => {
    const html = updatesMenuHtml('month');
    expect(html).toContain('<button type="button" class="rr-save-look" data-rr-every="week" aria-pressed="false">○ Every week <small>Mondays 08:00</small></button>');
    expect(html).toContain('<button type="button" class="rr-save-look" data-rr-every="month" aria-pressed="true">● Every month <small>the 1st, 08:00</small></button>');
    expect(html).toContain('data-rr-every="off" aria-pressed="false">○ Off');
    expect(updatesMenuHtml(undefined)).toContain('data-rr-every="off" aria-pressed="true">● Off');
  });
});

// Board "After a research is done" (Make ▾, A1a): other shapes of a report.
describe('make', () => {
  test('slides, a spoken summary, a paper draft from it; send to my phone only with Telegram connected', () => {
    const shapes = html => [...html.matchAll(/data-rr-make="([a-z]+)"/g)].map(m => m[1]);
    expect(shapes(makeMenuHtml(true))).toEqual(['slides', 'spoken', 'phone', 'paper']);
    expect(shapes(makeMenuHtml(false))).toEqual(['slides', 'spoken', 'paper']);
    expect(makeMenuHtml(true)).toContain('<span>Slides</span><small>PDF and PowerPoint</small>');
    expect(makeMenuHtml(true)).toContain('<span>Spoken summary</span><small>in Studio&#039;s voice</small>');
  });
});

// Board "Make slides" (S1a): what the line says while each shape is made, the same words on both screens.
test('the waiting words: slides say the AI call and the time', async () => {
  const { MAKING } = await import('./report-reader.mjs');
  expect(MAKING.slides).toBe('Writing the slides · 1 AI call · about a minute');
  const { readFileSync } = await import('node:fs');
  expect(readFileSync(new URL('../../../terminal/golaam-terminal.tsx', import.meta.url), 'utf8')).toContain('MAKING[option.value');
});
