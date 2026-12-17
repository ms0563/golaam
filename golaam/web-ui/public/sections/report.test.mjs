import { describe, expect, test } from 'bun:test';
import { renderMarkdown } from '../chat-format.mjs';
import { parseSources, reportHtml, reportLines } from './report.mjs';

// Board "Reading a research report" (R1b, R2a, R3a): a report drawn to be read, on both screens.
const REPORT = `## Summary

The Cockroach Janta Party (CJP) is a viral movement [1][2].

## Key Findings

- Founded in May 2026 after a remark about "cockroaches"[2][9].
- Not officially registered [1].

## Details

### Origins
It began online. See \`[3]\` in code, which stays as it is.

## Sources

1. [Who are the CJP?](https://www.thehindu.com/news/cjp)
2. [India's cockroach protest](https://bbc.com/news/x?a=1&b=2)
`;

describe('a report, read properly', () => {
  test('its sources, by number: title, address, site', () => {
    const s = parseSources(REPORT);
    expect(s.get(1)).toEqual({ n: 1, title: 'Who are the CJP?', url: 'https://www.thehindu.com/news/cjp', host: 'thehindu.com' });
    expect(s.get(2).host).toBe('bbc.com');
    expect(s.has(9)).toBe(false);
  });
  test('the page: headings with places to jump to, and each [n] a small link to source n that names it', () => {
    const { html, contents } = reportHtml(REPORT, renderMarkdown);
    expect(contents).toEqual([
      { id: 'report-summary', title: 'Summary' },
      { id: 'report-key-findings', title: 'Key Findings' },
      { id: 'report-details', title: 'Details' },
      { id: 'report-sources', title: 'Sources' },
    ]);
    expect(html).toContain('<h2 id="report-summary">Summary</h2>');
    expect(html).toContain('<sup class="cite"><a href="https://www.thehindu.com/news/cjp" target="_blank" rel="noopener noreferrer" title="1 · thehindu.com — Who are the CJP?">1</a></sup>');
    expect(html).toContain('title="2 · bbc.com — India&#039;s cockroach protest">2</a></sup>');
    // A number with no source stays as it was written; code is left alone.
    expect(html).toContain('[9]');
    expect(html).toContain('<code>[3]</code>');
  });
  test('the terminal: headings, bullets, the numbers kept, the sources as site — title with the address under it', () => {
    const lines = reportLines(REPORT);
    expect(lines.slice(0, 3)).toEqual([
      { kind: 'heading', text: 'Summary' },
      { kind: 'text', text: 'The Cockroach Janta Party (CJP) is a viral movement [1] [2].' },
      { kind: 'blank', text: '' },
    ]);
    expect(lines).toContainEqual({ kind: 'bullet', text: '• Founded in May 2026 after a remark about "cockroaches" [2] [9].' });
    expect(lines).toContainEqual({ kind: 'sub', text: 'Origins' });
    expect(lines).toContainEqual({ kind: 'source', text: ' 1  thehindu.com — Who are the CJP?' });
    expect(lines).toContainEqual({ kind: 'url', text: '    https://www.thehindu.com/news/cjp' });
  });
  test("the terminal: _italic_ marks dropped as the page drops them (seen on a road and a review's first line); snake_case kept", () => {
    const lines = reportLines('_Road · 3 steps · checked 2026-10-20_\n\n- A claim. "Words." [1] _(not found on the page)_\n\nA snake_case name stays.');
    expect(lines[0]).toEqual({ kind: 'text', text: 'Road · 3 steps · checked 2026-10-20' });
    expect(lines).toContainEqual({ kind: 'bullet', text: '• A claim. "Words." [1] (not found on the page)' });
    expect(lines).toContainEqual({ kind: 'text', text: 'A snake_case name stays.' });
  });
  test('the terminal: a table as aligned columns, not its raw | and --- lines', () => {
    const lines = reportLines('## What helps\n\n| Habit | Effect |\n|---|---|\n| Keep between 20% and 80% | less stress [3] |\n| Avoid heat | slower |\n');
    expect(lines.filter(l => l.kind === 'tablehead' || l.kind === 'tablerow')).toEqual([
      { kind: 'tablehead', text: 'Habit                      Effect' },
      { kind: 'tablerow', text: 'Keep between 20% and 80%   less stress [3]' },
      { kind: 'tablerow', text: 'Avoid heat                 slower' },
    ]);
    expect(lines.some(l => l.text.includes('|'))).toBe(false);
  });
});
