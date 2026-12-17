import { describe, expect, test } from 'bun:test';
import { foundOf, foundSummary, keepLooking } from './found.mjs';

// Board "Applications: find, check, track" (3.1, step 4): "Found for you", from Research's run list
// (options are a research run of kind "options"; its cards are options.json, every check already done).
const day = (y, m, d, year = false) => new Date(y, m - 1, d).toLocaleDateString(undefined, { day: 'numeric', month: 'short', ...(year ? { year: 'numeric' } : {}) });
const said = (quote, confirmed = true) => ({ text: 't', quote, source: 1, confirmed });
const card = (over = {}) => ({
  name: 'DAAD study scholarship for graduates of all disciplines', kind: 'scholarship', provider: 'DAAD', level: "master's", where: 'Germany', source: 1, url: 'https://daad.example/s',
  sourceKind: 'official', trust: 'strong', canApply: 'yes', why: said('Applicants from all countries may apply.'),
  funding: { ...said('It pays a monthly stipend.'), text: 'A monthly stipend, travel, health insurance' },
  deadline: { ...said('Applications close on 15 November 2026.'), by: '2026-11-15', checked: true }, closed: false, warnings: [], ...over,
});
const job = (cards, over = {}) => ({ dir: 'd1', id: 'r1', kind: 'options', status: 'done', topic: "a fully funded master's in AI in Germany", started: new Date(2026, 9, 20).getTime(), options: { title: 'Found', summary: '', cards, unknowns: [] }, ...over });
const today = new Date(2026, 9, 20);

describe('Found for you', () => {
  test('only options, newest first', () => {
    const jobs = [{ dir: 'a', kind: 'options', started: 1 }, { dir: 'b', kind: 'road', started: 3 }, { dir: 'c', kind: 'options', started: 2 }];
    expect(foundOf(jobs).map(j => j.dir)).toEqual(['c', 'a']);
  });

  test('a card in the board\'s words: can you apply with the page\'s sentence, funding, deadline, source', () => {
    const s = foundSummary(job([card()]), today);
    // The block is labelled "Found for you" already (found live: it read twice); each search names what was asked.
    expect(s.heading).toBe(`"a fully funded master's in AI in Germany" · ${day(2026, 10, 20)} · 1`);
    expect(s.cards[0]).toMatchObject({
      name: 'DAAD study scholarship for graduates of all disciplines', about: "master's · Germany", url: 'https://daad.example/s', greyed: false,
      apply: { mark: '✓', word: 'Yes', state: 'yes', quote: 'Applicants from all countries may apply.', note: 'found on the official page' },
      funding: 'A monthly stipend, travel, health insurance',
      // The date itself too (found live: "Add to my calendar" needs it, and the words alone hid it).
      deadline: { by: '2026-11-15', day: day(2026, 11, 15, true), left: 'in 26 days', closed: false, unchecked: false },
      source: `Official page · strong · checked ${day(2026, 10, 20)}`,
      warnings: [],
    });
  });

  test('open to you first, then unclear; not open and closed after, greyed, with the sentence; your "not for me" hidden', () => {
    const cards = [
      card({ name: 'C', canApply: 'no', why: said('Only for citizens of the EU.') }),
      card({ name: 'B', canApply: 'unclear', why: said('Nothing like that on the page.', false) }),
      card({ name: 'A' }),
      card({ name: 'D', closed: true }),
      card({ name: 'E' }),
    ];
    const s = foundSummary(job(cards, { dismissed: ['E'] }), today);
    expect(s.cards.map(c => [c.name, c.greyed])).toEqual([['A', false], ['B', false], ['C', true], ['D', true]]);
    expect(s.cards[1].apply).toMatchObject({ mark: '?', word: 'Unclear', note: 'not found on the page' });
    expect(s.cards[2].apply).toMatchObject({ mark: '✗', word: 'No', quote: 'Only for citizens of the EU.' });
    expect(s.cards[3].deadline).toMatchObject({ closed: true, left: 'Closed' });
    expect(s.counts).toBe('✓ 1 open to you · ? 1 unclear · ✗ 1 not open to you · 1 closed · 1 not for you');
  });

  // Found live: an agent's "Guaranteed scholarship" (a fee, no official page, a weak source) sat above an
  // honest Unclear because its own page said "every student". Warning signs go after the clean ones.
  test('a card with warning signs comes after the clean ones, before the ones not open to you', () => {
    const cards = [
      card({ name: 'Scam', warnings: ['No official page'] }),
      card({ name: 'Unclear', canApply: 'unclear', why: said('x', false) }),
      card({ name: 'Clean' }),
      card({ name: 'No', canApply: 'no' }),
    ];
    expect(foundSummary(job(cards), today).cards.map(c => c.name)).toEqual(['Clean', 'Unclear', 'Scam', 'No']);
  });

  // Track it (step 4): a card tracked says so, from the run list's own record (its schedule).
  test('a tracked card says so', () => {
    const s = foundSummary(job([card({ name: 'A' }), card({ name: 'B' })], { tracked: ['B'] }), today);
    expect(s.cards.map(c => [c.name, c.tracked])).toEqual([['A', false], ['B', true]]);
  });

  // Board "Prepare": a tracked card's checklist, from its page, ticked as you go; applying last.
  test("a tracked card's checklist: what its page asks, each with its sentence, ticked; then applying by its deadline", () => {
    const asks = [{ ...said('a curriculum vitae in Europass format'), text: 'Your CV, in Europass form' }, { ...said('two references', false), text: 'Two references' }];
    const s = foundSummary(job([card({ name: 'DAAD', asks })], { tracked: ['DAAD'], ticked: { DAAD: [1] } }), today);
    expect(s.cards[0].checklist).toEqual({
      done: '1 of 3 done',
      items: [
        { n: 1, text: 'Your CV, in Europass form', quote: 'a curriculum vitae in Europass format', note: '', done: true },
        { n: 2, text: 'Two references', quote: 'two references', note: 'not found on the page', done: false },
        { n: 3, text: `Apply by ${day(2026, 11, 15, true)}`, quote: '', note: 'in 26 days', done: false },
      ],
    });
    // Not tracked: no checklist yet.
    expect(foundSummary(job([card({ name: 'DAAD', asks })]), today).cards[0].checklist).toBeNull();
  });

  // Board "Prepare" (4, writing): an item that is a document: "Write the …" starts /prepare for it; drafted once its PDF is there.
  test("a document on the checklist: its /prepare line (the option, its page, its folder), and drafted", () => {
    const asks = [{ ...said('a letter of motivation (max. 2 pages)'), text: 'A letter of motivation', doc: 'motivation-letter' }, { ...said('two references'), text: 'Two references' }];
    const documents = { DAAD: { folder: 'C:/h/job-search/studies/documents/daad', kinds: [{ file: 'motivation-letter', words: 'motivation letter', drafted: true }, { file: 'academic-cv', words: 'academic CV', drafted: false }] } };
    const [item, refs] = foundSummary(job([card({ name: 'DAAD', url: 'https://www.daad.de/x', asks })], { tracked: ['DAAD'], documents }), today).cards[0].checklist.items;
    expect(item.doc).toEqual({ file: 'motivation-letter', words: 'motivation letter', drafted: true, write: '/prepare motivation letter · DAAD · page https://www.daad.de/x · save to C:/h/job-search/studies/documents/daad' });
    expect(refs.doc).toBeUndefined();
    // The kinds and the folder are the listing's (studies.ts, one list): without them, no button.
    expect(foundSummary(job([card({ name: 'DAAD', url: 'https://www.daad.de/x', asks })], { tracked: ['DAAD'] }), today).cards[0].checklist.items[0].doc).toBeUndefined();
  });

  // Board "Prepare" (3): people to write to, from their own papers (a research run of kind "people", people.ts).
  const person = (over = {}) => ({
    name: 'Zoran S. Kapelan', openalex: 'https://openalex.org/A1', institution: 'Delft University of Technology', homepage: 'https://www.tudelft.nl/', page: 'https://www.tudelft.nl/en/staff/z.kapelan',
    topics: ['Water Systems and Optimization', 'Urban Stormwater'], worksOn: 'Sensor faults in water networks', why: 'Your SMS gauge thesis is the same problem at network scale', whyPaper: 1,
    papers: [{ title: 'Sensor fault detection in water networks', year: '2026', url: 'https://j.test/1', confirmed: true }, { title: 'Leak detection', year: '2025', url: 'https://j.test/2', confirmed: true }], ...over,
  });
  const peopleJob = (people, over = {}) => ({ dir: 'p1', id: 'r2', kind: 'people', status: 'done', topic: 'PhD supervisors in water engineering, Netherlands', started: new Date(2026, 9, 22).getTime(), people: { title: 'x', field: 'flood', country: 'NL', people }, ...over });

  test('people runs are found too, newest first', () => {
    expect(foundOf([{ dir: 'a', kind: 'options', started: 1 }, { dir: 'p', kind: 'people', started: 2 }]).map(j => j.dir)).toEqual(['p', 'a']);
  });

  test('a person as the board draws them: where, what they work on, their papers confirmed, why you with their paper, their page', () => {
    const s = foundSummary(peopleJob([person(), person({ name: 'Set Aside', page: '' })], { dismissed: ['Set Aside'] }), today);
    expect(s.counts).toBe('1 person · from their own papers · 1 not for you');
    const [c] = s.cards;
    expect([c.name, c.about]).toEqual(['Zoran S. Kapelan', 'Delft University of Technology · Water Systems and Optimization']);
    expect(c.person).toEqual({
      worksOn: 'Sensor faults in water networks',
      papers: '2026 · 2025 · ✓ confirmed in two databases',
      why: 'Your SMS gauge thesis is the same problem at network scale',
      whyPaper: 'Sensor fault detection in water networks',
      page: 'https://www.tudelft.nl/en/staff/z.kapelan',
      pageNote: '',
      // Found in a real run: genders guessed from names. The draft addresses them as their own page does.
      draft: `Draft an email to Zoran S. Kapelan (Delft University of Technology) in my Drafts, and never send it: I want to ask about a PhD with them. Mention their paper "Sensor fault detection in water networks" (2026) and what I have done, from my profile; nothing about me that is not there. Under 200 words. Address them by the title and name their own page gives, never Mr or Ms (never guess anyone's gender). Their email address only from their own page: https://www.tudelft.nl/en/staff/z.kapelan. If no mailbox is set, give me the text to copy.`,
    });
    expect(c.checklist).toBeNull();
  });

  test('a paper not confirmed is said; no page on their institution\'s site is said', () => {
    const c = foundSummary(peopleJob([person({ page: '', papers: [{ title: 'A', year: '2026', url: '', confirmed: true }, { title: 'B', year: '2024', url: '', confirmed: false }] })]), today).cards[0];
    expect(c.person.papers).toBe('2026 · 2024 · 1 of 2 confirmed in two databases');
    expect(c.person.pageNote).toBe('none found on tudelft.nl');
    expect(c.person.draft).toContain('Find their email address only on their institution\'s site, tudelft.nl.');
  });

  test('written to (tracked): one step, a reply from them, the follow-up day said', () => {
    const job = peopleJob([person()], { tracked: ['Zoran S. Kapelan'], ticked: { 'Zoran S. Kapelan': [] }, follow: undefined, trackBy: { 'Zoran S. Kapelan': '2026-11-01' } });
    expect(foundSummary(job, today).cards[0].checklist).toEqual({ done: '0 of 1 done', items: [{ n: 1, text: 'A reply from Zoran S. Kapelan', quote: '', note: `no reply yet? a follow-up on ${day(2026, 11, 1, true)}`, done: false }] });
  });

  test('warning signs on the card; an unchecked deadline says so', () => {
    const s = foundSummary(job([card({ warnings: ['No official page', 'A weak source'], sourceKind: 'blog', trust: 'weak', deadline: { ...said('Deadline 30 December.'), by: '2026-12-30', checked: false } })]), today);
    expect(s.cards[0].warnings).toEqual(['No official page', 'A weak source']);
    expect(s.cards[0].deadline.unchecked).toBe(true);
    expect(s.cards[0].source).toBe(`blog page · weak · checked ${day(2026, 10, 20)}`);
    expect(s.counts).toBe('✓ 1 open to you · ⚠ 1 with warning signs');
  });

  // Keep looking (step 4e, A5a): weekly or monthly, only new ones.
  test("a later look shows only what is new since, under the search's own words", () => {
    const later = job([card({ name: 'Old', fresh: false }), card({ name: 'New one', fresh: true }), card({ name: 'New two', canApply: 'unclear', why: said('x', false), fresh: true })], { topic: "a fully funded master's in AI in Germany (update)" });
    later.options.update = { since: '2026-10-14', fresh: 2, line: '2 new: New one, New two' };
    const s = foundSummary(later, today);
    expect(s.heading).toBe(`"a fully funded master's in AI in Germany" · new since ${day(2026, 10, 14)} · 2`);
    expect(s.cards.map(c => c.name)).toEqual(['New one', 'New two']);
    expect(s.counts).toBe('✓ 1 open to you · ? 1 unclear');
  });

  test('a later look with nothing new is not shown; one still working is', () => {
    const quiet = job([card({ name: 'Old', fresh: false })], { dir: 'q' });
    quiet.options.update = { since: '2026-10-14', fresh: 0, line: 'Nothing new since 2026-10-14.' };
    const running = { dir: 'r', kind: 'options', status: 'running', started: 5 };
    expect(foundOf([quiet, running, job([card()], { dir: 'first', started: 1 })]).map(j => j.dir)).toEqual(['r', 'first']);
  });

  test('Keep looking: its words, and how it stands', () => {
    expect(keepLooking({ updates: undefined })).toEqual({ label: 'Keep looking ▾', state: '' });
    expect(keepLooking({ updates: 'week' })).toEqual({ label: 'Keep looking ▾', state: 'Looking again every week (Mondays 08:00): only new ones are shown.' });
    expect(keepLooking({ updates: 'month' })).toEqual({ label: 'Keep looking ▾', state: 'Looking again every month (the 1st, 08:00): only new ones are shown.' });
  });

  test('still working, failed, stopped, or done with no cards', () => {
    expect(foundSummary(job([], { status: 'running', stage: 'reading 4 of 16', options: undefined }), today).working).toBe('Working on it · reading 4 of 16 · Activity shows what it reads');
    expect(foundSummary(job([], { status: 'failed', error: 'The model is busy.', options: undefined }), today).working).toBe('It did not finish: The model is busy.');
    expect(foundSummary(job([], { status: 'stopped', options: undefined }), today).working).toBe('Stopped, as you asked.');
    expect(foundSummary(job([], { options: undefined }), today).working).toBe('Done, but no options could be listed: read it for what was found.');
  });
});
