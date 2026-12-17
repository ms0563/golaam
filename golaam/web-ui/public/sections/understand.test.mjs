import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { ASK_EXAMPLES, understoodCard } from './understand.mjs';

// Board "Applications: find, check, track" (3.1, step 2b): "Here is what I understood", the
// words both screens show, from what the model answered (routes/understand.mjs).
const ROAD = {
  kind: 'road', title: 'Your road to MIT', summary: 'An undergraduate degree in Computer Science at MIT, starting autumn 2028.',
  forYou: 'Your citizenship (Bangladesh), from your profile.', reads: "MIT's own pages and the US student visa pages for citizens of Bangladesh.",
  alsoCards: true, ask: { question: 'Start in 2028, or take a gap year?', choices: ['2028', 'A gap year', 'Not sure'], field: 'when' }, learned: {}, jobQuery: '', saved: { now: 'finishing school in 2027' },
};

describe('Here is what I understood', () => {
  test('a road: what it understood, what it will read, its cost on the model, one question', () => {
    const card = understoodCard(ROAD, 'Claude Opus 5.5');
    expect(card.heading).toBe('Here is what I understood');
    expect(card.title).toBe('Your road to MIT');
    expect(card.lines).toEqual([
      'An undergraduate degree in Computer Science at MIT, starting autumn 2028.',
      'For you: Your citizenship (Bangladesh), from your profile.',
      "It will read: MIT's own pages and the US student visa pages for citizens of Bangladesh.",
      'With it: aid and scholarships for this road, as cards.',
      'Saved to You: finishing school in 2027.',
    ]);
    expect(card.ask).toEqual(ROAD.ask);
    expect(card.cost).toBe('About 10–15 min · ~30 AI calls on Claude Opus 5.5 · reads the official pages properly');
    // Step 2c: a road starts, with its name and what it is for.
    expect(card.start).toEqual({ label: 'Start', ready: true, note: '', run: { kind: 'road', topic: 'Your road to MIT', target: 'An undergraduate degree in Computer Science at MIT, starting autumn 2028.' } });
  });

  test('a job goes to Job search, with the words to search', () => {
    const card = understoodCard({ ...ROAD, kind: 'job', title: 'Data analyst jobs in Toronto', jobQuery: 'data analyst Toronto', alsoCards: false, ask: null, saved: {} }, 'Claude Opus 5.5');
    // Board "One look, one road" (B1a): no new chat; true on both screens.
    expect(card.cost).toBe("Job search's /scrape, with your words");
    expect(card.start).toEqual({ label: 'Start', ready: true, note: '', send: '/scrape data analyst Toronto' });
    expect(card.lines).not.toContain('With it: aid and scholarships for this road, as cards.');
  });

  test('unclear: what is missing, and only Change something', () => {
    const card = understoodCard({ kind: 'unclear', title: '', summary: 'Which country do you want to study in?', forYou: '', reads: '', alsoCards: false, ask: null, learned: {}, jobQuery: '', saved: {} }, 'X');
    expect(card.title).toBe('Not sure yet');
    expect(card.lines).toEqual(['Which country do you want to study in?']);
    expect(card.start).toBeNull();
    expect(card.cost).toBe('');
  });

  test("its own class names, never another card's", () => {
    // Found live: "ask-card" is also the chat's question card (sections/approvals.mjs), so the
    // box's styles changed that card and its styles narrowed the box's. Every class here is "apps-".
    const source = readFileSync(new URL('./understand.mjs', import.meta.url), 'utf8');
    const classes = [...source.matchAll(/el\('[a-z]+', '([^']+)'/g)].flatMap(m => m[1].split(' ')).filter(c => !['btn', 'primary', 'ghost', 'chip'].includes(c));
    expect(classes.length).toBeGreaterThan(5);
    expect(classes.filter(c => !c.startsWith('apps-'))).toEqual([]);
  });

  test('the box says what it takes', () => {
    expect(ASK_EXAMPLES).toEqual(['Undergrad CS at MIT', "a fully funded master's in Germany", 'data analyst jobs in Toronto']);
  });
  // Step 4: options start now, as a research run of kind "options", named and for what it understood.
  test('options: Start is ready, as a run of kind "options"', () => {
    const card = understoodCard({ kind: 'options', title: "Master's scholarships in Germany", summary: "A fully funded master's in AI in Germany.", forYou: '', reads: '', alsoCards: false, ask: null, saved: {} }, 'Claude Opus 5.5');
    expect(card.start).toEqual({ label: 'Start', ready: true, note: '', run: { kind: 'options', topic: "Master's scholarships in Germany", target: "A fully funded master's in AI in Germany." } });
    expect(card.cost).toBe('About 3–5 min · ~10 AI calls on Claude Opus 5.5');
  });
  // Board "Prepare" (3): people to write to, a research run of kind "people", found from their own papers.
  test('people: Start is ready, as a run of kind "people"; its cost says where they come from', () => {
    const card = understoodCard({ kind: 'people', title: 'PhD supervisors in water engineering', summary: 'People to write to about a PhD in water engineering in the Netherlands.', forYou: '', reads: '', alsoCards: false, ask: null, saved: {} }, 'Claude Opus 5.5');
    expect(card.start).toEqual({ label: 'Start', ready: true, note: '', run: { kind: 'people', topic: 'PhD supervisors in water engineering', target: 'People to write to about a PhD in water engineering in the Netherlands.' } });
    expect(card.cost).toBe('About 2–4 min · 2 AI calls on Claude Opus 5.5 · from their own papers');
  });
});
