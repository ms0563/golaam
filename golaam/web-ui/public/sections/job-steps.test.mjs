import { describe, expect, test } from 'bun:test';
import { dayWords, JOB_STEPS, jobSteps } from './job-steps.mjs';

// Board "Applications: find, check, track" (3.1, step 1): the six steps that work today, in
// the words both screens show. The dates in the computer's own way of writing them.
const day = (y, m, d) => new Date(y, m - 1, d).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
const NONE = { set: false, profile: { filled: 0, of: 0, updated: null }, boards: 0, found: { fresh: 0, lastFound: null }, ranked: 0, drafts: 0, interview: { now: 0, prepared: 0 }, results: { open: 0, quiet: 0, decided: 0 } };
const SOME = { set: true, profile: { filled: 2, of: 7, updated: new Date(2026, 9, 3).getTime() }, boards: 2, found: { fresh: 3, lastFound: '2026-10-18' }, ranked: 2, drafts: 2, interview: { now: 1, prepared: 1 }, results: { open: 2, quiet: 1, decided: 2 } };

describe("Job search's six steps", () => {
  test('in order, each with the command its button puts in the box', () => {
    expect(jobSteps(SOME).map(s => [s.n, s.name, s.cmd])).toEqual([
      [1, 'Your profile', '/setup'],
      [2, 'Find postings', '/scrape'],
      [3, 'Shortlist', '/rank'],
      [4, 'Apply', '/apply'],
      [5, 'Interview', '/interview'],
      [6, 'Results', '/outcome'],
    ]);
    expect(JOB_STEPS.map(s => s.cmd)).toEqual(['/setup', '/scrape', '/rank', '/apply', '/interview', '/outcome']);
  });

  test('what each has, read from the files', () => {
    expect(jobSteps(SOME).map(s => [s.line, s.button])).toEqual([
      ['2 of 7 parts filled', 'Finish'],
      [`2 job boards · last looked ${day(2026, 10, 18)} · 3 new`, 'Find now'],
      ['2 ranked', 'Rank'],
      ['2 drafted', 'Apply to one'],
      ['1 at the interview stage · 1 prepared', 'Prepare'],
      ['2 open · 1 quiet for 10+ days · 2 decided', 'Record'],
    ]);
  });

  test('nothing yet says what each step will do', () => {
    expect(jobSteps(NONE).map(s => [s.line, s.button])).toEqual([
      ['not set up yet: from your CV, your documents or a few questions', 'Set up'],
      ['not looked yet', 'Find now'],
      ['nothing to rank yet', 'Rank'],
      ['none yet: pick one from your shortlist', 'Apply to one'],
      ['none yet', 'Prepare'],
      ['nothing applied for yet', 'Record'],
    ]);
  });

  test('a finished profile, one board, postings waiting, nothing open', () => {
    const steps = jobSteps({ ...SOME, profile: { filled: 7, of: 7, updated: new Date(2026, 9, 3).getTime() }, boards: 1, ranked: 0, results: { open: 0, quiet: 0, decided: 3 } });
    expect(steps[0]).toMatchObject({ line: `ready · 7 parts · updated ${day(2026, 10, 3)}`, button: 'Update' });
    expect(steps[1].line).toBe(`1 job board · last looked ${day(2026, 10, 18)} · 3 new`);
    expect(steps[2].line).toBe('3 waiting to be ranked');
    expect(steps[5].line).toBe('3 decided');
    // Seen live on a home with one profile file: "ready · 1 parts".
    expect(jobSteps({ ...SOME, profile: { filled: 1, of: 1, updated: null } })[0].line).toBe('ready · 1 part');
  });

  test('a day from a file, in the computer\'s own words', () => {
    expect(dayWords('2026-10-18')).toBe(day(2026, 10, 18));
    expect(dayWords('not a date')).toBe('');
    expect(dayWords(new Date(2026, 9, 3).getTime())).toBe(day(2026, 10, 3));
  });
});
