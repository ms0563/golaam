import { describe, expect, test } from 'bun:test';
import { roadSummary, roadsOf, UNCHECKED } from './roads.mjs';

// Board "Applications: find, check, track" (3.1, step 2c): "Your roads", from Research's run list
// (a road is a research run of kind "road"; its steps are road.json, quotes checked when written).
const day = (y, m, d) => new Date(y, m - 1, d).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
const fact = (confirmed = true) => ({ text: 't', quote: 'q', source: 1, confirmed, date: '' });
const ROAD = {
  title: 'Your road to MIT',
  summary: 'An undergraduate degree in Computer Science at MIT.',
  steps: [
    { title: 'How MIT admits', status: 'met', facts: [fact()], forYou: 'Nothing to do.', next: null },
    { title: 'Tests', status: 'todo', facts: [fact(), fact(false)], forYou: 'SAT not taken.', next: { text: 'Register for the 4 Oct SAT', by: '2027-09-05' } },
    { title: 'The application', status: 'todo', facts: [fact()], forYou: 'Essays to write.', next: null },
    { title: 'The F-1 visa', status: 'unknown', facts: [fact(false)], forYou: '', next: null },
  ],
  unknowns: [],
};

describe('Your roads', () => {
  test('only roads, newest first', () => {
    const jobs = [
      { dir: 'a', kind: 'road', status: 'done', topic: 'A', started: 1 },
      { dir: 'b', status: 'done', topic: 'a report', started: 3 },
      { dir: 'c', kind: 'road', status: 'running', topic: 'C', started: 2 },
    ];
    expect(roadsOf(jobs).map(j => j.dir)).toEqual(['c', 'a']);
  });

  test('a finished road: met, you are here, to come; each with its next step or what it means for you', () => {
    const s = roadSummary({ dir: 'a', kind: 'road', status: 'done', topic: 'Your road to MIT: …', road: ROAD });
    expect(s.title).toBe('Your road to MIT');
    expect(s.meta).toBe('4 steps, worked out for you · 2 facts not found on their page');
    expect(s.steps.map(x => [x.mark, x.state, x.title, x.line])).toEqual([
      ['✓', 'met', 'How MIT admits', 'Nothing to do.'],
      ['●', 'here', 'Tests', `Next: Register for the 4 Oct SAT, by ${day(2027, 9, 5)}`],
      ['○', 'todo', 'The application', 'Essays to write.'],
      ['○', 'unknown', 'The F-1 visa', ''],
    ]);
    expect(s.working).toBe('');
  });

  // Board "Unchecked dates" (D1a): a Next date no official page gives is marked; a checked one, or a
  // road written before the check (no `checked`), is not.
  test('a next date no official page gives is marked "date unchecked"', () => {
    const steps = [
      { title: 'Tests', status: 'todo', facts: [], forYou: '', next: { text: 'Register for an SAT sitting', by: '2026-10-23', checked: false } },
      { title: 'Aid', status: 'todo', facts: [], forYou: '', next: { text: 'Submit the CSS Profile', by: '2026-11-30', checked: true } },
      { title: 'Older', status: 'todo', facts: [], forYou: '', next: { text: 'Book it', by: '2026-12-01' } },
    ];
    const s = roadSummary({ dir: 'a', kind: 'road', status: 'done', topic: 'x', road: { ...ROAD, steps } });
    expect(s.steps.map(x => x.unchecked)).toEqual([true, false, false]);
    expect(s.steps[0].line).toBe(`Next: Register for an SAT sitting, by ${day(2026, 10, 23)}`);
    expect(UNCHECKED).toEqual({ words: 'date unchecked', why: 'No official page Golaam read gives this date. Check it before you rely on it.' });
  });

  test('still working, failed, stopped, or done with no road', () => {
    expect(roadSummary({ dir: 'c', kind: 'road', status: 'running', topic: 'Your road to Oxford', stage: 'weighing sources 6 of 16' })).toMatchObject({ title: 'Your road to Oxford', steps: [], working: 'Working on it · weighing sources 6 of 16 · Activity shows what it reads' });
    expect(roadSummary({ dir: 'd', kind: 'road', status: 'failed', topic: 'T', error: 'The model did not answer.' }).working).toBe('It did not finish: The model did not answer.');
    expect(roadSummary({ dir: 'e', kind: 'road', status: 'stopped', topic: 'T' }).working).toBe('Stopped, as you asked.');
    expect(roadSummary({ dir: 'f', kind: 'road', status: 'done', topic: 'T' }).working).toBe('Done, but its steps could not be laid out: read it for what was found.');
  });

  test('followed (step 2d): the next reminder; a step ticked done is ✓ and "you are here" moves on; each step with its number and day', () => {
    const next = new Date(2027, 7, 29, 9, 0).getTime();
    const s = roadSummary({ dir: 'a', kind: 'road', status: 'done', topic: 'T', road: ROAD, follow: { id: 's_x_000001', nextRunAt: next, done: [1, 2] } });
    expect(s.following).toBe(true);
    expect(s.meta).toBe(`4 steps, worked out for you · 2 facts not found on their page · Following · next reminder ${day(2027, 8, 29)}`);
    expect(s.steps.map(x => [x.mark, x.state, x.n, x.by, x.done])).toEqual([
      ['✓', 'met', 1, '', true],
      ['✓', 'met', 2, '2027-09-05', true],
      ['●', 'here', 3, '', false],
      ['○', 'unknown', 4, '', false],
    ]);
    expect(s.steps[1].line).toBe('done');
    expect(roadSummary({ dir: 'a', kind: 'road', status: 'done', topic: 'T', road: ROAD, follow: { id: 's', nextRunAt: null, done: [] } }).meta).toContain('Following · no reminders left');
    expect(roadSummary({ dir: 'a', kind: 'road', status: 'done', topic: 'T', road: ROAD }).following).toBe(false);
  });

  test('every step met: nothing is "here"', () => {
    const s = roadSummary({ dir: 'a', kind: 'road', status: 'done', topic: 'T', road: { ...ROAD, steps: [ROAD.steps[0]] } });
    expect(s.steps.map(x => x.state)).toEqual(['met']);
    expect(s.meta).toBe('1 step, worked out for you');
  });
});
