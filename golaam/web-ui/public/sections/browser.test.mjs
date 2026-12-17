// The browser card's words (board 16).
import { describe, expect, test } from 'bun:test';
import { askBoxHtml, parseWhere, placeOf, stepText } from './browser.mjs';

describe('the browser card', () => {
  test('where it is, as the board writes it', () => {
    expect(placeOf('https://jobs.bdjobs.com/search?q=x')).toBe('jobs.bdjobs.com › search');
    expect(placeOf('news.ycombinator.com')).toBe('news.ycombinator.com');
    expect(placeOf('about:blank')).toBe('');
  });
  test('a step: the model’s own words, else the action in plain words', () => {
    expect(stepText({ action: 'open', url: 'https://jobs.bdjobs.com/x', step: 'Searched this week’s postings' })).toBe('Searched this week’s postings');
    expect(stepText({ action: 'open', url: 'https://jobs.bdjobs.com/x' })).toBe('Opening jobs.bdjobs.com');
    expect(stepText({ action: 'snapshot', query: 'apply' })).toBe('Looking for “apply”');
    expect(stepText({ action: 'text' })).toBe('Reading the page');
  });
  test('the result’s first line says the tab, title and address', () => {
    expect(parseWhere('Tab 309f6c61 · Hacker News · https://news.ycombinator.com/\n\n[e1] link')).toEqual({ tab: '309f6c61', title: 'Hacker News', url: 'https://news.ycombinator.com/' });
    expect(parseWhere('Not opened: http://localhost is not public')).toBeNull();
  });
});

// Board H1: a step for real says so, lists why, and has no "Always on this site".
describe('the ask under the card', () => {
  const ask = { tab: 'ab12', host: 'shop.example', action: 'click', kind: 'button', question: 'Click “Place order” on shop.example?' };
  test('an ordinary step: as before, with "Always on this site"', () => {
    const html = askBoxHtml({ ask, question: ask.question, real: [] });
    expect(html).toContain('Click “Place order” on shop.example?');
    expect(html).toContain('The ringed button in the picture above.');
    expect(html).toContain('data-ask="always"');
    expect(html).toContain('>Allow<');
    expect(html).not.toContain('For real');
  });
  test('a step for real: its reasons, asked in every mode, Don’t or Do it only', () => {
    const html = askBoxHtml({ ask, question: ask.question, real: ['Golaam says: places the order <b>now</b>', 'It sends this page’s form to shop.example', 'This page takes card details'] });
    expect(html).toContain('<div class="browser-ask-real">For real</div>');
    expect(html).toContain('Asked in every mode, Bypass too. Each time is its own yes.');
    expect(html).not.toContain('data-ask="always"');
    expect(html).toContain('data-ask="deny">Don’t<');
    expect(html).toContain('data-ask="allow">Do it<');
  });
  // Board 7: the facts Golaam's code read apart from the AI's words; [no] [Take control] [yes]; the keys.
  test('a step for real: the site and what Golaam checked as facts, the AI’s reason as its own', () => {
    const html = askBoxHtml({ ask, question: ask.question, real: ['Golaam says: places the order <b>now</b>', 'It sends this page’s form to shop.example', 'This page takes card details'] });
    expect(html).toContain('<dt>On</dt><dd>shop.example</dd><dt>Golaam checked</dt><dd>It sends this page’s form to shop.example · This page takes card details</dd>');
    expect(html).toContain('<div class="trust-says"><b>Golaam says:</b> places the order &lt;b&gt;now&lt;/b&gt;</div>');
    expect([...html.matchAll(/data-ask="([a-z]+)"/g)].map(m => m[1])).toEqual(['deny', 'take', 'allow']);
    expect(html).toContain('for yes');
  });
  test('an ordinary step: no, always on this site, yes; its keys', () => {
    const html = askBoxHtml({ ask, question: ask.question, real: [] });
    expect([...html.matchAll(/data-ask="([a-z]+)"/g)].map(m => m[1])).toEqual(['deny', 'always', 'allow']);
    expect(html).toContain('for yes');
  });
});
