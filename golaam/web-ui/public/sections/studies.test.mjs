import { describe, expect, test } from 'bun:test';
import { YOU_FIELDS, youLine } from './studies.mjs';

// Board "Applications: find, check, track" (3.1, step 2a): the "You" line, both screens.
describe('the You line', () => {
  test('the fields, in the order they read', () => {
    expect(YOU_FIELDS.map(f => f.key)).toEqual(['citizenship', 'now', 'results', 'tests', 'want', 'field', 'where', 'when', 'budget']);
    for (const f of YOU_FIELDS) expect(f.label && f.example).toBeTruthy();
  });

  test('your own words, joined', () => {
    expect(youLine({ citizenship: 'Bangladesh', now: 'finishing HSC (science) in 2027', tests: 'IELTS 7.0; SAT not taken yet', want: 'an undergraduate degree', field: 'Computer Science', where: 'the USA or Canada', when: 'autumn 2028', budget: 'about $20,000 a year', updated: 1 }))
      .toBe('Citizen of Bangladesh · finishing HSC (science) in 2027 · IELTS 7.0; SAT not taken yet · looking for an undergraduate degree · Computer Science · in the USA or Canada · start: autumn 2028 · budget about $20,000 a year');
  });

  test('nothing yet', () => {
    expect(youLine({})).toBe('');
    expect(youLine(undefined)).toBe('');
  });
});
