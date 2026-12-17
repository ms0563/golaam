import { afterAll, describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createJobStepsRoutes, parseCsv, readJobSearch } from './job-steps.mjs';

// Board "Applications: find, check, track" (3.1, step 1): Job search's six steps in plain view,
// read from its own files and never written. A made-up workspace in a throwaway folder.
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'gn-job-steps-'));
afterAll(() => fs.rmSync(home, { recursive: true, force: true }));
const dir = path.join(home, 'job-search');
const put = (rel, text) => {
  fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
  fs.writeFileSync(path.join(dir, rel), text);
};

const NOW = new Date(2026, 9, 20, 12, 0).getTime();
const filled = new Date(2026, 9, 3, 9, 0);
put('profile/01-candidate-profile.md', '# Candidate Profile\n- **Name:** Sobhan\n');
put('profile/02-behavioral-profile.md', '# Behavioral\nCalm under pressure.\n');
for (const n of ['03-writing-style', '04-job-evaluation', '05-cv-templates', '06-cover-letter-templates', '07-interview-prep']) put(`profile/${n}.md`, '# Template\n- **Name:** [YOUR_NAME]\n');
put('profile/SKILL.md', '---\nname: profile\n---\n');
fs.utimesSync(path.join(dir, 'profile/01-candidate-profile.md'), filled, filled);
fs.utimesSync(path.join(dir, 'profile/02-behavioral-profile.md'), new Date(2026, 8, 1), new Date(2026, 8, 1));
put('portals/linkedin-search/SKILL.md', '---\nname: linkedin-search\n---\n');
put('portals/freehire-search/SKILL.md', '---\nname: freehire-search\n---\n');
put('portals/half-made/notes.md', 'not a portal yet');
put('job_scraper/seen_jobs.json', JSON.stringify({
  seen: {
    a: { title: 'Analyst', company: 'Northwind', first_seen: '2026-10-12', status: 'new' },
    b: { title: 'Data engineer', company: 'Acme', first_seen: '2026-10-18', status: 'new' },
    c: { title: 'BI developer', company: 'Contoso', first_seen: '2026-10-15', status: 'new' },
    d: { title: 'Analyst II', company: 'Fabrikam', first_seen: '2026-10-01', status: 'ranked', rank_score: 81 },
    e: { title: 'Scientist', company: 'Tailspin', first_seen: '2026-09-28', status: 'ranked', rank_score: 66 },
    f: { title: 'Old one', company: 'Litware', first_seen: '2026-09-01', status: 'expired' },
    g: { title: 'Not for me', company: 'Wingtip', first_seen: '2026-09-02', status: 'skipped' },
  },
}));
put('cv/main_example.tex', '% the example');
put('cv/main_Northwind_Analyst.tex', '% a draft');
put('cv/main_Acme_DataEngineer.tex', '% a draft');
put('cv/main_Acme_DataEngineer.pdf', '%PDF');
put('cover_letters/cover_Northwind_Analyst.tex', '% a letter');
put('documents/applications/Acme_DataEngineer/interview_prep_first.md', '# Prep');
put('job_search_tracker.csv', [
  'date,company,sector,role,role_type,channel,status,contact_person,fit_rating,notes,cv_file,cover_letter_file,source',
  '2026-10-05,Northwind,Retail,Analyst,full-time,LinkedIn,applied,,8,"followed up 2026-10-15",cv/main_Northwind_Analyst.tex,,https://x',
  '2026-10-01,Acme,Tech,Data engineer,full-time,email,interview,Ann,7,"first call\nwent well",,,',
  '2026-09-10,Contoso,Tech,BI developer,full-time,LinkedIn,rejected,,6,,,,',
  '2026-09-12,"Fabrikam, Inc.",Finance,Analyst II,full-time,portal,no_response,,7,"no answer, sadly",,,',
].join('\r\n') + '\r\n');

describe('reading Job search', () => {
  test('each step from its own file', () => {
    const facts = readJobSearch(dir, NOW);
    expect(facts.set).toBe(true);
    expect(facts.profile).toEqual({ filled: 2, of: 7, updated: filled.getTime() });
    expect(facts.boards).toBe(2);
    expect(facts.found).toEqual({ fresh: 3, lastFound: '2026-10-18' });
    expect(facts.ranked).toBe(2);
    expect(facts.drafts).toBe(2);
    expect(facts.interview).toEqual({ now: 1, prepared: 1 });
    // Northwind: 5 days since its follow-up; Acme: 19 days since its date and no follow-up.
    expect(facts.results).toEqual({ open: 2, quiet: 1, decided: 2 });
  });

  test('a Job search never set up, and broken files, read as nothing yet', () => {
    expect(readJobSearch(path.join(home, 'nowhere'), NOW)).toEqual({
      set: false, profile: { filled: 0, of: 0, updated: null }, boards: 0, found: { fresh: 0, lastFound: null }, ranked: 0, drafts: 0, interview: { now: 0, prepared: 0 }, results: { open: 0, quiet: 0, decided: 0 },
    });
    const broken = path.join(home, 'broken');
    fs.mkdirSync(path.join(broken, 'job_scraper'), { recursive: true });
    fs.writeFileSync(path.join(broken, 'job_scraper', 'seen_jobs.json'), '{ half a file');
    const facts = readJobSearch(broken, NOW);
    expect(facts.found).toEqual({ fresh: 0, lastFound: null });
    expect(facts.ranked).toBe(0);
  });

  test('it never writes: every file is as it was', () => {
    const before = fs.readdirSync(dir, { recursive: true }).map(f => [f, fs.statSync(path.join(dir, f)).mtimeMs]);
    readJobSearch(dir, NOW);
    const after = fs.readdirSync(dir, { recursive: true }).map(f => [f, fs.statSync(path.join(dir, f)).mtimeMs]);
    expect(after).toEqual(before);
  });

  test('the tracker as a spreadsheet writes it: quotes, commas and line breaks inside them', () => {
    expect(parseCsv('a,b\r\n1,"x, y"\n2,"one\ntwo"\n')).toEqual([['a', 'b'], ['1', 'x, y'], ['2', 'one\ntwo']]);
    expect(parseCsv('a\n"say ""hi"""\n')).toEqual([['a'], ['say "hi"']]);
  });
});

describe('GET /api/job-steps', () => {
  const routes = createJobStepsRoutes({ home, now: () => NOW });
  const call = async (method, url) => {
    let status, out;
    const res = { writeHead: s => { status = s; }, end: t => { out = JSON.parse(t); } };
    const handled = await routes.handle({ method }, res, new URL(`http://x${url}`));
    return handled ? { status, ...out } : null;
  };

  test('answers with the facts of the Job search in Golaam home', async () => {
    const a = await call('GET', '/api/job-steps');
    expect(a.status).toBe(200);
    expect(a.ok).toBe(true);
    expect(a.facts.ranked).toBe(2);
  });

  test('leaves every other address alone', async () => {
    expect(await call('GET', '/api/job-steps/x')).toBeNull();
    expect(await call('POST', '/api/job-steps')).toBeNull();
  });
});
