import { describe, expect, test } from 'bun:test';
import { byKind, costLine, deeperLine, depthNote, hitHtml, KIND_FILTERS, modelLabel, startQuery } from './research.mjs';

// Board "Research start box" (S1a, S2a): start a run here with Quick or
// Proper and its cost said first; /research in the chat box starts the same.
describe('the start box', () => {
  test('the cost before you start, on the model the run will use', () => {
    expect(costLine('quick', 'Claude Opus 5.5')).toBe('About 2–3 min · ~5 AI calls on Claude Opus 5.5');
    expect(costLine('proper', 'Claude Opus 5.5')).toBe('About 5–10 min · ~20–30 AI calls on Claude Opus 5.5');
    expect(costLine('quick', '')).toBe('About 2–3 min · ~5 AI calls');
  });
  test('the other depth in a line, and that /research in the chat box starts the same run', () => {
    expect(depthNote('quick')).toBe('Proper: about 5–10 min · ~20–30 AI calls; it reads 16–24 sources, judges each one and writes 1,500+ words. /research in the chat box starts the same run with these choices.');
    expect(depthNote('proper')).toBe('Quick: about 2–3 min · ~5 AI calls; it reads about 8 sources and writes a short report. /research in the chat box starts the same run with these choices.');
  });
  test("the model's name: a Claude id in words, any other as it is", () => {
    expect(modelLabel({ provider: 'claude-plan', model: 'claude-opus-5-5' })).toBe('Claude Opus 5.5');
    expect(modelLabel({ provider: 'github-copilot', model: 'gpt-5.1' })).toBe('gpt-5.1');
    expect(modelLabel({})).toBe('');
    expect(modelLabel(undefined)).toBe('');
  });
  // Board "Research with your own sources".
  test('the cost counts your own sources; the start request carries your links and files', () => {
    expect(costLine('quick', 'Claude Opus 5.5', 2)).toBe('About 2–3 min · ~5 AI calls, +1 for each of yours, on Claude Opus 5.5');
    expect(startQuery({ topic: 'tea', depth: 'quick', links: ['https://a.example/x'], files: ['C:/att/a.pdf', 'C:/att/b.txt'] })).toBe('topic=tea&depth=quick&link=https%3A%2F%2Fa.example%2Fx&file=C%3A%2Fatt%2Fa.pdf&file=C%3A%2Fatt%2Fb.txt');
  });
  // Board "Narrow a research".
  test('the start request carries how it is narrowed: two flags and a place as typed', () => {
    expect(startQuery({ topic: 'tea', depth: 'quick', lastYear: true, academic: true, place: ' Bangladesh ' })).toBe('topic=tea&depth=quick&lastYear=1&academic=1&place=Bangladesh');
    expect(startQuery({ topic: 'tea', depth: 'quick', lastYear: false, place: '' })).toBe('topic=tea&depth=quick');
  });
  test('the start request, the same from the box and from /research: the topic, the depth, an engine only when named', () => {
    expect(startQuery({ topic: 'green tea', depth: 'proper', engine: 'exa' })).toBe('topic=green+tea&depth=proper&engine=exa');
    expect(startQuery({ topic: 'green tea', depth: 'quick', engine: 'auto' })).toBe('topic=green+tea&depth=quick');
    expect(startQuery({ topic: ' tea ', depth: 'odd' })).toBe('topic=tea&depth=quick');
  });
  // Found live 2026-11-13: before any chat, a run used OpenCode's own default, not the model the page names.
  test('the start request carries the model picked on the page, as a pair only', () => {
    expect(startQuery({ topic: 'tea', depth: 'quick', provider: 'claude-plan', model: 'claude-sonnet-5-5' })).toBe('topic=tea&depth=quick&provider=claude-plan&model=claude-sonnet-5-5');
    expect(startQuery({ topic: 'tea', depth: 'quick', provider: 'claude-plan', model: '' })).toBe('topic=tea&depth=quick');
  });
});

// Board "Literature review": always Proper, academic only; References in place of "Search with".
describe('a literature review from the start box', () => {
  test('its cost, and its line under the box', () => {
    expect(costLine('proper', 'Claude Opus 5.5', 0, 'review')).toBe('About 10–15 min · ~25–35 AI calls on Claude Opus 5.5');
    expect(costLine('quick', '', 1, 'review')).toBe('About 10–15 min · ~25–35 AI calls, +1 for each of yours');
    expect(depthNote('quick', 'review')).toBe('A literature review reads 16–24 academic papers, checks each one is real in two databases, and lists its references in the style picked. /research in the chat box starts the same run with these choices.');
  });
  test('the start request: Proper and academic whatever the box held, no search engine, the kind and its style', () => {
    expect(startQuery({ topic: 'tea', depth: 'quick', engine: 'exa', lastYear: true, kind: 'review', style: 'ieee' })).toBe('topic=tea&depth=proper&lastYear=1&academic=1&kind=review&style=ieee');
    expect(startQuery({ topic: 'tea', depth: 'quick', kind: 'review', style: 'odd' })).toBe('topic=tea&depth=proper&academic=1&kind=review&style=apa');
    expect(startQuery({ topic: 'tea', depth: 'quick', kind: 'report', style: 'ieee' })).toBe('topic=tea&depth=quick');
  });
});

// Board "Paper draft": the third kind; its cost says it waits for your OK once.
describe('a paper draft from the start box', () => {
  test('its cost, its line, its start request', () => {
    expect(costLine('proper', 'Claude Opus 5.5', 0, 'paper')).toBe('About 15–25 min, and your OK on the outline · ~35–50 AI calls on Claude Opus 5.5');
    expect(depthNote('quick', 'paper')).toBe('A paper draft reads 16–24 academic papers, checks each one, brings you an outline to approve, then writes it section by section with references in the style picked. Have results or data of your own? Add them under "My own links or files": the outline builds on them.');
    expect(startQuery({ topic: 'tea', depth: 'quick', engine: 'exa', kind: 'paper', style: 'mla' })).toBe('topic=tea&depth=proper&academic=1&kind=paper&style=mla');
  });
});

// Board "After a research is done": the library.
describe('the library', () => {
  test('by kind: all, reports, literature reviews, paper drafts', () => {
    expect(KIND_FILTERS.map(k => k.name)).toEqual(['All', 'Reports', 'Literature reviews', 'Paper drafts']);
    const jobs = [{ id: 'r' }, { id: 'v', kind: 'review' }, { id: 'p', kind: 'paper' }];
    expect(byKind(jobs, 'all').map(j => j.id)).toEqual(['r', 'v', 'p']);
    expect(byKind(jobs, 'report').map(j => j.id)).toEqual(['r']);
    expect(byKind(jobs, 'paper').map(j => j.id)).toEqual(['p']);
  });
  test('the line it was found in, each word asked for marked, any case; the rest escaped', () => {
    expect(hitHtml('…Lithium Plating at <low> & cold…', 'plating cold')).toBe('…Lithium <mark>Plating</mark> at &lt;low&gt; &amp; <mark>cold</mark>…');
  });
});

describe('dig deeper, on the original\'s card', () => {
  test('its deeper runs named; none, nothing', () => {
    expect(deeperLine({ deeper: [{ dir: 'a', section: 'Chemical ageing' }, { dir: 'b', section: 'Mechanical ageing' }] })).toBe('Deeper: Chemical ageing · Mechanical ageing');
    expect(deeperLine({})).toBe('');
  });
});
