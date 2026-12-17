import { describe, expect, test } from 'bun:test';
import { btwCardHtml, btwQuestion } from './btw.mjs';

// Board "Batch 1, drawn", C: the /btw card on the page.
describe('/btw on the page', () => {
  test('what is typed after /btw, or nothing', () => {
    expect(btwQuestion('/btw what does RAM stand for?')).toBe('what does RAM stand for?');
    expect(btwQuestion('/btw   ')).toBe('');
    expect(btwQuestion('/btw')).toBe('');
    expect(btwQuestion('/btwx hi')).toBeNull();
    expect(btwQuestion('tell me /btw')).toBeNull();
  });

  test('the card: btw, the question, then the answer as Markdown, "Not added to the chat.", Close', () => {
    const html = btwCardHtml({ question: 'what does <RAM> stand for?', state: 'answer', text: '**Random** Access Memory' });
    expect(html).toContain('<span class="btw-eb">btw</span>');
    expect(html).toContain('<b class="btw-q">what does &lt;RAM&gt; stand for?</b>');
    expect(html).toContain('<strong>Random</strong> Access Memory');
    expect(html).toContain('Not added to the chat.');
    expect(html).toContain('data-act="close"');
  });

  test('while it asks, and when it fails: said in words', () => {
    expect(btwCardHtml({ question: 'x', state: 'asking' })).toContain('Thinking…');
    expect(btwCardHtml({ question: 'x', state: 'error', text: 'The side question was not answered: <b>busy</b>' })).toContain('The side question was not answered: &lt;b&gt;busy&lt;/b&gt;');
  });
});
