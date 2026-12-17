import { afterAll, describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createUnderstandRoutes, parseUnderstood, UNDERSTAND_RULE, understandInput } from './understand.mjs';
import { readYou } from './studies.mjs';

// Board "Applications: find, check, track" (3.1, step 2b): the one box. One model call reads what
// the person typed and their profile and answers in a fixed shape; Golaam's code reads that
// strictly and shows it as "Here is what I understood". No rules about any language or country.
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'gn-understand-'));
afterAll(() => fs.rmSync(home, { recursive: true, force: true }));

const ROAD = {
  kind: 'road', title: 'Your road to MIT', place: 'MIT', course: 'Computer Science', level: 'undergraduate', start: 'autumn 2028',
  summary: 'An undergraduate degree in Computer Science at MIT, starting autumn 2028.',
  forYou: 'Your citizenship (Kenya) and that you finish school in 2027.',
  reads: "MIT's admissions, testing, aid and international pages; the US government's student visa pages for citizens of Kenya.",
  alsoCards: true,
  ask: { question: 'Start in 2028, or take a gap year?', choices: ['2028', 'A gap year', 'Not sure'], field: 'when' },
  learned: { citizenship: 'Kenya', now: 'finishing school in 2027', nonsense: 'x' },
  jobQuery: '',
};

describe('what the model is told', () => {
  test('one JSON object in a fixed shape, in the language the person wrote in, nothing guessed', () => {
    for (const word of ['"kind"', '"road"', '"options"', '"people"', '"job"', '"unclear"', '"ask"', '"learned"', '"jobQuery"', 'ONE JSON object', 'language the person wrote in', 'Never guess']) expect(UNDERSTAND_RULE).toContain(word);
    for (const key of ['citizenship', 'now', 'results', 'tests', 'want', 'field', 'where', 'when', 'budget']) expect(UNDERSTAND_RULE).toContain(key);
  });

  test('what it is given: the words, the profile as typed, earlier answers', () => {
    const input = understandInput({ text: 'Undergrad CS at MIT', you: { citizenship: 'Kenya', updated: 5 }, answers: [{ question: 'When?', answer: '2028' }] });
    expect(input).toContain('Undergrad CS at MIT');
    expect(input).toContain('citizenship: Kenya');
    expect(input).not.toContain('updated');
    expect(input).toContain('When? → 2028');
    expect(understandInput({ text: 'x', you: {} })).toContain('(nothing saved yet)');
  });
});

describe("reading the model's answer", () => {
  test('a good answer, kept to the shape', () => {
    const u = parseUnderstood(`Sure! Here it is:\n\`\`\`json\n${JSON.stringify(ROAD)}\n\`\`\``);
    expect(u.kind).toBe('road');
    expect(u.ask).toEqual({ question: 'Start in 2028, or take a gap year?', choices: ['2028', 'A gap year', 'Not sure'], field: 'when' });
    expect(u.learned).toEqual({ citizenship: 'Kenya', now: 'finishing school in 2027' });
    expect(u.alsoCards).toBe(true);
  });

  test('anything off the shape is cut back, never trusted', () => {
    const u = parseUnderstood(JSON.stringify({ ...ROAD, kind: 'teleport', alsoCards: 'yes', ask: { question: '', choices: ['a'] }, learned: { citizenship: 7, field: 'y'.repeat(300) }, summary: 's'.repeat(900), jobQuery: 3 }));
    expect(u.kind).toBe('unclear');
    expect(u.alsoCards).toBe(false);
    expect(u.ask).toBeNull();
    expect(u.learned).toEqual({});
    expect(u.summary.length).toBeLessThanOrEqual(300);
    expect(u.jobQuery).toBe('');
    const many = parseUnderstood(JSON.stringify({ ...ROAD, ask: { question: 'Q?', choices: ['1', '2', '3', '4', '5', '6'], field: 'shoe size' } }));
    expect(many.ask).toEqual({ question: 'Q?', choices: ['1', '2', '3', '4'], field: '' });
  });

  // Found live 2026-10-20 (step 3): ChatGPT Web hands the answer back as the page's Markdown, which
  // escapes inline brackets, so Luna's good answer read "The model's answer could not be read".
  test('an answer through ChatGPT Web, its brackets escaped by the page, is read', () => {
    const luna = String.raw`{ "kind": "road", "title": "MIT Computer Science", "place": "MIT", "course": "computer science", "level": "", "start": "autumn 2027", "summary": "You want to study computer science at MIT.", "forYou": "", "reads": "MIT's official admissions pages.", "alsoCards": true, "ask": { "question": "Undergraduate or graduate study?", "choices": \[ "Undergraduate bachelor's degree", "Graduate study (master's or PhD)" \], "field": "" }, "learned": { "when": "autumn 2027" }, "jobQuery": "" }`;
    const u = parseUnderstood(luna);
    expect(u?.title).toBe('MIT Computer Science');
    expect(u?.ask?.choices).toEqual(["Undergraduate bachelor's degree", "Graduate study (master's or PhD)"]);
  });

  test('no JSON at all is no answer', () => {
    expect(parseUnderstood('I think they want MIT.')).toBeNull();
    expect(parseUnderstood('{ broken')).toBeNull();
    expect(parseUnderstood('')).toBeNull();
  });
});

describe('POST /api/applications/understand', () => {
  const told = [];
  let answer = JSON.stringify(ROAD);
  const engine = { talk: async args => { told.push(args); return answer; } };
  const routes = createUnderstandRoutes({ home, engine, readJson: async req => req.body });
  const call = async (method, url, body) => {
    let status, out;
    const res = { writeHead: s => { status = s; }, end: t => { out = JSON.parse(t); } };
    const handled = await routes.handle({ method, body }, res, new URL(`http://x${url}`));
    return handled ? { status, ...out } : null;
  };

  test('asks the picked model once, with the rule, and says what it understood', async () => {
    const a = await call('POST', '/api/applications/understand', { text: 'Undergrad CS at MIT', provider: 'p1', model: 'm1' });
    expect(a.status).toBe(200);
    expect(a.ok).toBe(true);
    expect(a.understood.title).toBe('Your road to MIT');
    expect(told).toHaveLength(1);
    expect(told[0]).toMatchObject({ provider: 'p1', model: 'm1', system: UNDERSTAND_RULE });
    expect(told[0].message).toContain('Undergrad CS at MIT');
  });

  test('what the person said fills empty fields of You, never overwrites one', async () => {
    expect(readYou(home)).toMatchObject({ citizenship: 'Kenya', now: 'finishing school in 2027' });
    fs.writeFileSync(path.join(home, 'job-search', 'studies', 'you.json'), JSON.stringify({ citizenship: 'Bangladesh' }));
    const a = await call('POST', '/api/applications/understand', { text: 'Undergrad CS at MIT, I am from Kenya' });
    expect(readYou(home).citizenship).toBe('Bangladesh');
    expect(a.understood.saved).toEqual({ now: 'finishing school in 2027' });
  });

  test("an answer to its question about them is saved to the field it named, if empty, and given to the next call", async () => {
    fs.writeFileSync(path.join(home, 'job-search', 'studies', 'you.json'), JSON.stringify({}));
    answer = JSON.stringify({ ...ROAD, learned: {}, ask: null });
    const a = await call('POST', '/api/applications/understand', { text: 'Undergrad CS at MIT', answers: [{ question: 'Which country are you a citizen of?', answer: 'Kenya', field: 'citizenship' }] });
    expect(readYou(home).citizenship).toBe('Kenya');
    expect(a.understood.saved).toEqual({ citizenship: 'Kenya' });
    expect(told.at(-1).message).toContain('Which country are you a citizen of? → Kenya');
  });

  // Found live 2026-10-21 (step 3): after asking about MIT, "where: MIT" stayed in the profile, and the
  // TUM and Oxford roads said "your profile names MIT as your goal". The box saves facts about the
  // person only; what they are after (looking for, subject, where, starting) is theirs to set in You:
  // each question in the box is about another place, and its answers shape that road only.
  test('what they are after is never saved from the box: that question, that road', async () => {
    fs.writeFileSync(path.join(home, 'job-search', 'studies', 'you.json'), JSON.stringify({}));
    answer = JSON.stringify({ ...ROAD, ask: null, learned: { citizenship: 'Kenya', where: 'MIT', want: 'an undergraduate degree', field: 'Computer Science', when: 'autumn 2027' } });
    const a = await call('POST', '/api/applications/understand', { text: 'Undergrad CS at MIT', answers: [{ question: 'Start in 2028, or take a gap year?', answer: 'A gap year', field: 'when' }] });
    const you = readYou(home);
    expect(you.citizenship).toBe('Kenya');
    for (const wish of ['where', 'want', 'field', 'when']) expect(you[wish]).toBeUndefined();
    expect(a.understood.saved).toEqual({ citizenship: 'Kenya' });
    // The answer still shapes this road.
    expect(told.at(-1).message).toContain('Start in 2028, or take a gap year? → A gap year');
    // The model is told which fields it may fill.
    expect(UNDERSTAND_RULE).toContain('learned: facts about the person they stated in the box, by these field names: citizenship, now, results, tests, budget.');
  });

  test('says which model a run would use (step 2c: a run uses the model last chatted with, as Research does)', async () => {
    answer = JSON.stringify(ROAD);
    const withRun = createUnderstandRoutes({ home, engine, readJson: async req => req.body, runsOn: () => ({ provider: 'anthropic', model: 'claude-opus-5-5' }) });
    let out;
    await withRun.handle({ method: 'POST', body: { text: 'Undergrad CS at MIT', provider: 'p1', model: 'm1' } }, { writeHead: () => {}, end: t => { out = JSON.parse(t); } }, new URL('http://x/api/applications/understand'));
    expect(out.runsOn).toBe('claude-opus-5-5');
  });

  test('an answer it cannot read is said plainly', async () => {
    answer = 'I am not sure what you mean.';
    const a = await call('POST', '/api/applications/understand', { text: 'hello' });
    expect(a.status).toBe(502);
    expect(a.error).toBe("The model's answer could not be read. Try again, or pick another model.");
  });

  test('a model that fails is said plainly', async () => {
    const failing = createUnderstandRoutes({ home, engine: { talk: async () => { throw new Error('Rate limited'); } }, readJson: async req => req.body });
    let status, out;
    await failing.handle({ method: 'POST', body: { text: 'x' } }, { writeHead: s => { status = s; }, end: t => { out = JSON.parse(t); } }, new URL('http://x/api/applications/understand'));
    expect(status).toBe(502);
    expect(out.error).toBe('The model did not answer: Rate limited');
  });

  test('refused: nothing typed, too long, bad answers', async () => {
    expect((await call('POST', '/api/applications/understand', { text: '  ' })).status).toBe(400);
    expect((await call('POST', '/api/applications/understand', { text: 'x'.repeat(501) })).status).toBe(400);
    expect((await call('POST', '/api/applications/understand', { text: 'x', answers: 'yes' })).status).toBe(400);
    expect(await call('GET', '/api/applications/understand')).toBeNull();
  });
});
