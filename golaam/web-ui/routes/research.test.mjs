import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { RESEARCH_OFF_RECORD, createResearchRoutes } from './research.mjs';

// The routes spawn list-research.mjs from the folder they are given. Here that
// folder holds a stand-in: it lists the runs in jobs.json beside it, and
// answers "start" by repeating the arguments it was handed. The runs' folders
// are real, in a throwaway GOLAAM_CONFIG_DIR, because delete removes them.
const FAKE = `
import { readFileSync } from 'node:fs';
const [action, ...rest] = process.argv.slice(2);
if (action === 'document') process.stdout.write(JSON.stringify({ ok: true, file: rest[0] + '/documents/academic/document.pdf', name: 'x.pdf', job: { args: [action, ...rest] } }));
else if (action === 'make') process.stdout.write(JSON.stringify({ ok: true, files: [rest[0] + '/documents/slides/x.pdf'], line: '✓ x.pdf', job: { args: [action, ...rest] } }));
else if (['start', 'steer', 'looks', 'search', 'deeper', 'updates', 'follow', 'step', 'dismiss', 'track', 'watch'].includes(action)) process.stdout.write(JSON.stringify({ ok: true, job: { args: [action, ...rest] } }));
else process.stdout.write(readFileSync(new URL('./jobs.json', import.meta.url), 'utf8'));
`;

let dir;
let helperDir;
let root;
let savedHome;

function routes(extra = {}) {
  return createResearchRoutes({ dirname: helperDir, projectRoot: dir, attachDir: join(dir, 'attachments'), ...extra });
}

function response() {
  return {
    status: 0, body: '',
    writeHead(status, headers) { this.status = status; this.headers = headers; return this; },
    end(body = '') { this.body = String(body); return this; },
    get json() { try { return JSON.parse(this.body); } catch { return undefined; } },
  };
}

async function request(api, method, path) {
  const res = response();
  const handled = await api.handle({ method, headers: {} }, res, new URL(`http://x${path}`));
  return { handled, status: res.status, json: res.json, body: res.body, headers: res.headers };
}

/** A run folder in the research root, and the listing that names it. */
function run(name, { report } = {}) {
  const where = join(root, name);
  mkdirSync(where, { recursive: true });
  const job = { id: name, dir: where, topic: `topic ${name}`, status: report ? 'done' : 'failed' };
  if (report) {
    job.report = join(where, 'report.md');
    if (report !== 'missing') writeFileSync(job.report, report);
  }
  return job;
}
const listing = jobs => writeFileSync(join(helperDir, 'jobs.json'), JSON.stringify({ ok: true, jobs }));

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'golaam-research-'));
  helperDir = join(dir, 'web-ui');
  mkdirSync(helperDir, { recursive: true });
  writeFileSync(join(helperDir, 'list-research.mjs'), FAKE);
  listing([]);
  root = join(dir, 'reach', 'research');
  savedHome = process.env.GOLAAM_CONFIG_DIR;
  process.env.GOLAAM_CONFIG_DIR = dir;
});
afterEach(() => {
  if (savedHome === undefined) delete process.env.GOLAAM_CONFIG_DIR;
  else process.env.GOLAAM_CONFIG_DIR = savedHome;
  rmSync(dir, { recursive: true, force: true });
});

test('only /api/research paths it knows; anything else falls through', async () => {
  const api = routes();
  expect((await request(api, 'GET', '/api/renders')).handled).toBe(false);
  expect((await request(api, 'GET', '/api/research/nothing')).handled).toBe(false);
  expect((await request(api, 'GET', '/api/researchers')).handled).toBe(false);
});

// Board "Research start box": the cost line names the model a new run will use.
test('the list also says which model a new run will use: the one last chatted with', async () => {
  const { recordLastModel } = await import('./last-model.mjs');
  recordLastModel(dir, 'claude-plan', 'claude-opus-5-5');
  const { json } = await request(routes(), 'GET', '/api/research');
  expect(json.runsOn).toEqual({ provider: 'claude-plan', model: 'claude-opus-5-5' });
});

test('the list is what the CLI’s job reader says', async () => {
  listing([run('a', { report: '# A' })]);
  const { json } = await request(routes(), 'GET', '/api/research');
  expect(json.jobs.map(j => j.id)).toEqual(['a']);
});

describe('starting a run', () => {
  // Board "Off the record" v3, T6a: a research keeps its report, so it never starts from a chat off the record.
  test('typed in a chat off the record (the page\'s chat, or the terminal\'s): refused, nothing started', async () => {
    const asked = [];
    const api = routes({ isOffRecord: async ({ chat, session }) => { asked.push([chat, session]); return chat === 's_off' || session === 'ses_off123'; } });
    for (const from of ['chat=s_off', 'session=ses_off123']) {
      const { status, json } = await request(api, 'POST', `/api/research/start?topic=rice&${from}`);
      expect([status, json.ok, json.offRecord, json.error]).toEqual([409, false, true, RESEARCH_OFF_RECORD]);
    }
    expect((await request(api, 'POST', '/api/research/start?topic=rice&chat=s_plain')).json.job.args).toEqual(['start', 'rice']);
    // Started from Research itself (no chat): not asked.
    expect((await request(api, 'POST', '/api/research/start?topic=rice')).json.job.args).toEqual(['start', 'rice']);
    expect(asked).toEqual([['s_off', null], [null, 'ses_off123'], ['s_plain', null]]);
  });

  test("the page's fresh chat switched off the record (not begun yet, so not listed): refused too", async () => {
    const api = routes({ isOffRecord: async () => false });
    const { status, json } = await request(api, 'POST', '/api/research/start?topic=rice&chat=s_new&offRecord=1');
    expect([status, json.offRecord, json.error]).toEqual([409, true, RESEARCH_OFF_RECORD]);
  });

  test('needs a topic', async () => {
    const { status, json } = await request(routes(), 'POST', '/api/research/start?topic=%20');
    expect([status, json.error]).toEqual([400, 'a topic is required']);
  });

  test('passes on only rounds from 1 to 8 and the two engines it knows', async () => {
    const api = routes();
    const start = async query => (await request(api, 'POST', `/api/research/start?${query}`)).json.job.args;
    expect(await start('topic=solar+prices&rounds=3&engine=exa')).toEqual(['start', 'solar prices', '--rounds', '3', '--engine', 'exa']);
    expect(await start('topic=solar&rounds=2.6&engine=serper')).toEqual(['start', 'solar', '--rounds', '3', '--engine', 'serper']);
    expect(await start('topic=solar&rounds=99&engine=--evil')).toEqual(['start', 'solar']);
    // Board "Research, renovated", E2: Quick or Proper, and nothing else.
    expect(await start('topic=solar&depth=proper')).toEqual(['start', 'solar', '--depth', 'proper']);
    expect(await start('topic=solar&depth=--evil')).toEqual(['start', 'solar']);
  });

  // Found live 2026-11-13: a search started before any chat ran on OpenCode's own default.
  test("passes on the model picked on the page, only as plain ids", async () => {
    const api = routes();
    const start = async query => (await request(api, 'POST', `/api/research/start?${query}`)).json.job.args;
    expect(await start('topic=solar&provider=claude-plan&model=claude-sonnet-5-5')).toEqual(['start', 'solar', '--provider', 'claude-plan', '--model', 'claude-sonnet-5-5']);
    expect(await start(`topic=solar&provider=ollama&model=${encodeURIComponent('gpt-oss:20b')}`)).toEqual(['start', 'solar', '--provider', 'ollama', '--model', 'gpt-oss:20b']);
    expect(await start(`topic=solar&provider=openrouter&model=${encodeURIComponent('nvidia/nemotron-ultra:free')}`)).toEqual(['start', 'solar', '--provider', 'openrouter', '--model', 'nvidia/nemotron-ultra:free']);
    // Never a flag, a space or half a pair.
    expect(await start('topic=solar&provider=--evil&model=m')).toEqual(['start', 'solar']);
    expect(await start(`topic=solar&provider=p&model=${encodeURIComponent('a b')}`)).toEqual(['start', 'solar']);
    expect(await start('topic=solar&provider=claude-plan')).toEqual(['start', 'solar']);
  });
});

describe('deleting runs', () => {
  test('one run, however its path is spelt; a run the listing does not name is a 404', async () => {
    const a = run('a', { report: '# A' });
    const b = run('b');
    listing([a, b]);
    const api = routes();
    expect((await request(api, 'POST', `/api/research/delete?dir=${encodeURIComponent(join(root, 'nope'))}`)).status).toBe(404);
    const slashes = a.dir.replace(/\\/g, '/');
    expect((await request(api, 'POST', `/api/research/delete?dir=${encodeURIComponent(slashes)}`)).json).toEqual({ ok: true, removed: 1 });
    expect([existsSync(a.dir), existsSync(b.dir)]).toEqual([false, true]);
  });

  test('never a folder outside the research root, even one the listing names', async () => {
    const outside = join(dir, 'precious');
    mkdirSync(outside);
    const inside = run('a');
    listing([{ id: 'x', dir: outside, status: 'done' }, { id: 'root', dir: root, status: 'done' }, inside]);
    const api = routes();
    expect((await request(api, 'POST', `/api/research/delete?dir=${encodeURIComponent(outside)}`)).status).toBe(404);
    expect((await request(api, 'POST', '/api/research/delete?all=1')).json).toEqual({ ok: true, removed: 1 });
    expect([existsSync(outside), existsSync(root), existsSync(inside.dir)]).toEqual([true, true, false]);
  });
});

describe('reading a report', () => {
  test('only a finished run the listing names, by its exact folder', async () => {
    const a = run('a', { report: '# Solar\n\nPrices fell.' });
    const gone = run('gone', { report: 'missing' });
    const failed = run('failed');
    listing([a, gone, failed]);
    const api = routes();
    const read = d => request(api, 'GET', `/api/research/report?dir=${encodeURIComponent(d)}`);
    expect((await read(a.dir)).body).toBe('# Solar\n\nPrices fell.');
    expect((await read(failed.dir)).status).toBe(403);
    expect((await read(join(root, 'unlisted'))).status).toBe(403);
    expect((await read(gone.dir)).status).toBe(404);
  });
});

// Board "Steer a research run": the page and the terminal leave a note for a running run.
describe('steering a run', () => {
  test('a run id and one of its ways, with its words; nothing else reaches the helper', async () => {
    const api = routes();
    const steer = async query => (await request(api, 'POST', `/api/research/steer?${query}`));
    expect((await steer('id=2026-10-15-120840&action=more&text=battery+cold')).json.job.args).toEqual(['steer', '2026-10-15-120840', 'more', 'battery cold']);
    expect((await steer('id=2026-10-15-120840-2&action=write')).json.job.args).toEqual(['steer', '2026-10-15-120840-2', 'write']);
    expect((await steer('id=..%2F..%2Fetc&action=stop')).status).toBe(400);
    expect((await steer('id=2026-10-15-120840&action=jump')).status).toBe(400);
    // Board "Paper draft": an outline, whole (a long one is longer than a note).
    const outline = JSON.stringify({ title: 'T', sections: Array.from({ length: 12 }, (_, i) => ({ title: `Section ${i + 1}`, covers: 'what this section covers, in a line of words', papers: [1, 2, 3] })) });
    expect((await steer(`id=2026-10-15-120840&action=outline&text=${encodeURIComponent(outline)}`)).json.job.args).toEqual(['steer', '2026-10-15-120840', 'outline', outline]);
  });
});

// Board "Research with your own sources": links as they are; files only from Golaam-Next's own attachments.
describe('starting a run with your own sources', () => {
  test('http(s) links, and files that are in the attachments folder; nothing else reaches the helper', async () => {
    const attach = join(dir, 'attachments', 'web-1');
    mkdirSync(attach, { recursive: true });
    writeFileSync(join(attach, 'notes.pdf'), 'x');
    writeFileSync(join(dir, 'secret.txt'), 'x');
    const q = new URLSearchParams([['topic', 'tea'], ['link', 'https://a.example/x'], ['link', 'javascript:alert(1)'], ['file', join(attach, 'notes.pdf')], ['file', join(dir, 'secret.txt')], ['file', join(attach, '..', '..', 'secret.txt')]]);
    const { json } = await request(routes(), 'POST', `/api/research/start?${q}`);
    expect(json.job.args).toEqual(['start', 'tea', '--link', 'https://a.example/x', '--file', join(attach, 'notes.pdf')]);
  });
});

// Board "Narrow a research": the last year, academic sources, a place as typed (any language, no commands in it).
describe('starting a narrowed run', () => {
  test('lastYear and academic as flags; a place of words; anything else dropped', async () => {
    const start = async q => (await request(routes(), 'POST', `/api/research/start?${q}`)).json.job.args;
    expect(await start('topic=tea&lastYear=1&academic=1&place=' + encodeURIComponent('বাংলাদেশ'))).toEqual(['start', 'tea', '--last-year', '--academic', '--place', 'বাংলাদেশ']);
    expect(await start('topic=tea&lastYear=yes&place=' + encodeURIComponent('--evil; rm'))).toEqual(['start', 'tea']);
  });
});

// Board "Literature review": a review, in one of the five reference styles; anything else dropped.
describe('starting a literature review', () => {
  test('kind=review and a known style as flags; an unknown kind or style dropped', async () => {
    const start = async q => (await request(routes(), 'POST', `/api/research/start?${q}`)).json.job.args;
    expect(await start('topic=tea&kind=review&style=ieee')).toEqual(['start', 'tea', '--kind', 'review', '--style', 'ieee']);
    expect(await start('topic=tea&kind=essay&style=vancouver')).toEqual(['start', 'tea']);
    // Board "Paper draft": the third kind, the same way.
    expect(await start('topic=tea&kind=paper&style=mla')).toEqual(['start', 'tea', '--kind', 'paper', '--style', 'mla']);
  });
});

// Board "Applications: find, check, track" (3.1, step 2c): a road, started from the box's card with
// what it understood; the profile is read by the helper from its own file, never sent in the address.
describe('starting a road', () => {
  test('kind=road with what was understood; no style; too long or empty refused', async () => {
    const start = async q => (await request(routes(), 'POST', `/api/research/start?${q}`)).json.job?.args;
    const target = 'An undergraduate degree in Computer Science at MIT, starting autumn 2029.';
    expect(await start(`topic=${encodeURIComponent('Your road to MIT')}&kind=road&style=apa&target=${encodeURIComponent(target)}`)).toEqual(['start', 'Your road to MIT', '--kind', 'road', '--road-target', target]);
    expect(await start(`topic=x&kind=road`)).toEqual(['start', 'x', '--kind', 'road']);
    expect(await start(`topic=x&kind=road&target=${'y'.repeat(601)}`)).toEqual(['start', 'x', '--kind', 'road']);
  });

  // Step 4: options (found for you) start the same way, with what was understood.
  test('kind=options with what was understood', async () => {
    const start = async q => (await request(routes(), 'POST', `/api/research/start?${q}`)).json.job?.args;
    const target = "A fully funded master's in AI in Germany.";
    expect(await start(`topic=x&kind=options&target=${encodeURIComponent(target)}`)).toEqual(['start', 'x', '--kind', 'options', '--road-target', target]);
  });
});

// Board "Save as PDF, Word or Markdown": made when asked (POST), then saved (GET); only a finished run of this server's own.
describe('saving a report as a document', () => {
  test('made by the helper, for a finished run only; the kind and the look checked', async () => {
    const done = run('2026-10-15-120840', { report: '# R' });
    listing([done]);
    const api = routes();
    const make = q => request(api, 'POST', `/api/research/document?${q}`);
    expect((await make(`dir=${encodeURIComponent(done.dir)}&as=pdf&look=thesis`)).json.job.args).toEqual(['document', done.dir, 'pdf', 'thesis']);
    expect((await make(`dir=${encodeURIComponent(join(root, 'elsewhere'))}&as=pdf&look=thesis`)).status).toBe(403);
    expect((await make(`dir=${encodeURIComponent(done.dir)}&as=exe&look=thesis`)).status).toBe(400);
    expect((await make(`dir=${encodeURIComponent(done.dir)}&as=pdf&look=..%2Fx`)).status).toBe(400);
  });
  test('saved with its own name and kind; one not made yet, said', async () => {
    const done = run('2026-10-15-120841', { report: '# R' });
    listing([done]);
    const api = routes();
    const get = q => request(api, 'GET', `/api/research/document?dir=${encodeURIComponent(done.dir)}&${q}`);
    expect((await get('as=pdf&look=academic')).status).toBe(404);
    mkdirSync(join(done.dir, 'documents', 'academic'), { recursive: true });
    writeFileSync(join(done.dir, 'documents', 'academic', 'topic 2026-10-15-120841.pdf'), '%PDF');
    const pdf = await get('as=pdf&look=academic');
    expect(pdf.status).toBe(200);
    expect(pdf.body).toBe('%PDF');
    expect(pdf.headers).toEqual({ 'Content-Type': 'application/pdf', 'Content-Disposition': "attachment; filename*=UTF-8''topic%202026-10-15-120841.pdf" });
    const md = await get('as=md&look=academic');
    expect(md.body).toBe('# R');
    expect(md.headers['Content-Type']).toBe('text/markdown; charset=utf-8');
  });
  test('the looks, from the helper', async () => {
    expect((await request(routes(), 'GET', '/api/research/looks')).json.job.args).toEqual(['looks']);
  });
});

// The terminal saves through the same door, and asks for the file to be opened in its own app (open-on-computer.mjs).
describe('saving from the terminal', () => {
  test('open=1: made, then opened on this computer; without it, not opened', async () => {
    const done = run('2026-10-15-120842', { report: '# R' });
    listing([done]);
    const opened = [];
    const api = routes({ open: async file => { opened.push(file); return { ok: true }; } });
    await request(api, 'POST', `/api/research/document?dir=${encodeURIComponent(done.dir)}&as=pdf&look=academic`);
    expect(opened).toEqual([]);
    const answer = await request(api, 'POST', `/api/research/document?dir=${encodeURIComponent(done.dir)}&as=pdf&look=academic&open=1`);
    expect(opened).toEqual([`${done.dir}/documents/academic/document.pdf`]);
    expect(answer.json).toMatchObject({ ok: true, name: 'x.pdf' });
  });
});

// Board "After a research is done": the library searches inside every report.
describe('searching the reports', () => {
  test('the words asked for, to the helper; none, or too many, refused', async () => {
    const api = routes();
    expect((await request(api, 'GET', '/api/research/search?q=lithium%20plating')).json.job.args).toEqual(['search', 'lithium plating']);
    expect((await request(api, 'GET', '/api/research/search?q=%20')).status).toBe(400);
    expect((await request(api, 'GET', `/api/research/search?q=${'x'.repeat(201)}`)).status).toBe(400);
  });
});

// Board "After a research is done" (A3a): dig deeper into a section of a finished run.
describe('digging deeper', () => {
  test('a finished run of this server\'s own and a section in words, to the helper; anything else refused', async () => {
    const done = run('2026-10-15-120843', { report: '# R\n\n## Chemical ageing' });
    listing([done]);
    const api = routes();
    const dig = q => request(api, 'POST', `/api/research/deeper?${q}`);
    expect((await dig(`from=${encodeURIComponent(done.dir)}&section=${encodeURIComponent('Chemical ageing')}`)).json.job.args).toEqual(['deeper', done.dir, 'Chemical ageing']);
    expect((await dig(`from=${encodeURIComponent(join(root, 'elsewhere'))}&section=x`)).status).toBe(403);
    expect((await dig(`from=${encodeURIComponent(done.dir)}&section=%20`)).status).toBe(400);
    expect((await dig(`from=${encodeURIComponent(done.dir)}&section=${'x'.repeat(121)}`)).status).toBe(400);
  });
});

// Board "After a research is done" (A2a): keep a finished run up to date, weekly or monthly, or stop.
describe('keeping a run up to date', () => {
  test('a finished run of this server\'s own, every week, month or off, to the helper; anything else refused', async () => {
    const done = run('2026-10-15-120844', { report: '# R' });
    listing([done]);
    const api = routes();
    const set = q => request(api, 'POST', `/api/research/updates?${q}`);
    expect((await set(`dir=${encodeURIComponent(done.dir)}&every=week`)).json.job.args).toEqual(['updates', done.dir, 'week']);
    expect((await set(`dir=${encodeURIComponent(done.dir)}&every=off`)).json.job.args).toEqual(['updates', done.dir, 'off']);
    expect((await set(`dir=${encodeURIComponent(done.dir)}&every=hourly`)).status).toBe(400);
    expect((await set(`dir=${encodeURIComponent(join(root, 'elsewhere'))}&every=week`)).status).toBe(403);
  });
});

// Board "Applications: find, check, track" (3.1, step 2d): follow a finished road; tick its steps.
describe('following a road', () => {
  test("a finished road of this server's own, followed or not, its steps ticked by number; anything else refused", async () => {
    const done = run('2026-10-20-120844', { report: '# Your road' });
    listing([done]);
    const api = routes();
    const follow = q => request(api, 'POST', `/api/research/follow?${q}`);
    const step = q => request(api, 'POST', `/api/research/step?${q}`);
    expect((await follow(`dir=${encodeURIComponent(done.dir)}&on=1`)).json.job.args).toEqual(['follow', done.dir, 'on']);
    expect((await follow(`dir=${encodeURIComponent(done.dir)}&on=0`)).json.job.args).toEqual(['follow', done.dir, 'off']);
    expect((await step(`dir=${encodeURIComponent(done.dir)}&n=2&done=1`)).json.job.args).toEqual(['step', done.dir, '2', 'done']);
    expect((await step(`dir=${encodeURIComponent(done.dir)}&n=2&done=0`)).json.job.args).toEqual(['step', done.dir, '2', 'undone']);
    expect((await step(`dir=${encodeURIComponent(done.dir)}&n=x&done=1`)).status).toBe(400);
    // Board "Prepare": a tracked card's checklist ticks the same way, the card named.
    expect((await step(`dir=${encodeURIComponent(done.dir)}&n=1&done=1&name=${encodeURIComponent('DAAD study scholarship')}`)).json.job.args).toEqual(['step', done.dir, '1', 'done', 'DAAD study scholarship']);
    expect((await step(`dir=${encodeURIComponent(done.dir)}&n=1&done=1&name=${'x'.repeat(201)}`)).status).toBe(400);
    expect((await follow(`dir=${encodeURIComponent(join(root, 'elsewhere'))}&on=1`)).status).toBe(403);
  });
});

// Board "Applications" (3.1, step 4): "Not for me" hides a found card, kept in its run's folder.
describe('not for me', () => {
  test("a card of a finished run of this server's own, hidden or shown again by name; anything else refused", async () => {
    const done = run('2026-10-21-120844', { report: '# Found' });
    listing([done]);
    const api = routes();
    const dismiss = q => request(api, 'POST', `/api/research/dismiss?${q}`);
    expect((await dismiss(`dir=${encodeURIComponent(done.dir)}&name=${encodeURIComponent('DAAD study scholarship')}&on=1`)).json.job.args).toEqual(['dismiss', done.dir, 'DAAD study scholarship', 'on']);
    expect((await dismiss(`dir=${encodeURIComponent(done.dir)}&name=A&on=0`)).json.job.args).toEqual(['dismiss', done.dir, 'A', 'off']);
    expect((await dismiss(`dir=${encodeURIComponent(done.dir)}&name=${'x'.repeat(201)}&on=1`)).status).toBe(400);
    expect((await dismiss(`dir=${encodeURIComponent(done.dir)}&on=1`)).status).toBe(400);
    expect((await dismiss(`dir=${encodeURIComponent(join(root, 'elsewhere'))}&name=A&on=1`)).status).toBe(403);
  });
});

// Board "Applications" (3.1, step 4): "Track it" puts a found card in Tracking, with its reminders.
describe('tracking a card', () => {
  test("a card of a finished run of this server's own, tracked or not by name; anything else refused", async () => {
    const done = run('2026-10-21-130844', { report: '# Found' });
    listing([done]);
    const api = routes();
    const track = q => request(api, 'POST', `/api/research/track?${q}`);
    expect((await track(`dir=${encodeURIComponent(done.dir)}&name=${encodeURIComponent('DAAD study scholarship')}&on=1`)).json.job.args).toEqual(['track', done.dir, 'DAAD study scholarship', 'on']);
    expect((await track(`dir=${encodeURIComponent(done.dir)}&name=A&on=0`)).json.job.args).toEqual(['track', done.dir, 'A', 'off']);
    expect((await track(`dir=${encodeURIComponent(done.dir)}&on=1`)).status).toBe(400);
    // Step 4d: Watch the page, the same way.
    expect((await request(api, 'POST', `/api/research/watch?dir=${encodeURIComponent(done.dir)}&name=A&on=1`)).json.job.args).toEqual(['watch', done.dir, 'A', 'on']);
    expect((await track(`dir=${encodeURIComponent(join(root, 'elsewhere'))}&name=A&on=1`)).status).toBe(403);
  });
});

// Board "After a research is done" (Make ▾): other shapes of a finished run, made, saved, opened from the terminal.
describe('making other shapes', () => {
  test('slides, spoken, phone or paper, for a finished run of this server\'s own; opened when the terminal asks; anything else refused', async () => {
    const done = run('2026-10-15-120845', { report: '# R' });
    listing([done]);
    const opened = [];
    const api = routes({ open: async f => { opened.push(f); return { ok: true }; } });
    const make = q => request(api, 'POST', `/api/research/make?${q}`);
    expect((await make(`dir=${encodeURIComponent(done.dir)}&shape=slides`)).json.job.args).toEqual(['make', done.dir, 'slides']);
    expect(opened).toEqual([]);
    await make(`dir=${encodeURIComponent(done.dir)}&shape=slides&open=1`);
    expect(opened).toEqual([`${done.dir}/documents/slides/x.pdf`]);
    expect((await make(`dir=${encodeURIComponent(done.dir)}&shape=video`)).status).toBe(400);
    expect((await make(`dir=${encodeURIComponent(join(root, 'elsewhere'))}&shape=slides`)).status).toBe(403);
  });
  // Board "Make slides" (S1a): one call to the model you last chatted with, the report given; its answer for Make.
  test('slides: your model writes the deck from the report first; its answer left for Make; a failed call leaves an empty one', async () => {
    const done = run('2026-10-15-120847', { report: '# R\n\n## Summary\n\nA [1].' });
    listing([done]);
    const calls = [];
    const api = routes({ runsOn: () => ({ provider: 'nvidia', model: 'nemotron' }), talk: async args => { calls.push(args); return '{"title":"R","slides":[]}'; } });
    await request(api, 'POST', `/api/research/make?dir=${encodeURIComponent(done.dir)}&shape=slides`);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ provider: 'nvidia', model: 'nemotron' });
    expect(calls[0].system).toMatch(/slide deck/);
    expect(calls[0].message).toContain('## Summary\n\nA [1].');
    const asked = join(done.dir, 'documents', 'slides', 'deck-asked.txt');
    expect(readFileSync(asked, 'utf8')).toBe('{"title":"R","slides":[]}');
    // Not for the other shapes.
    await request(api, 'POST', `/api/research/make?dir=${encodeURIComponent(done.dir)}&shape=spoken`);
    expect(calls).toHaveLength(1);
    // The model failed: an empty answer, so Make says the slides are the report's own sentences.
    const failing = routes({ runsOn: () => ({ provider: 'nvidia', model: 'nemotron' }), talk: async () => { throw new Error('busy'); } });
    await request(failing, 'POST', `/api/research/make?dir=${encodeURIComponent(done.dir)}&shape=slides`);
    expect(readFileSync(asked, 'utf8')).toBe('');
    // No model to ask at all (no chat yet): nothing left, today's slides as before.
    rmSync(asked);
    await request(routes({ runsOn: () => ({}), talk: async () => 'x' }), 'POST', `/api/research/make?dir=${encodeURIComponent(done.dir)}&shape=slides`);
    expect(existsSync(asked)).toBe(false);
  });
  test('what was made, saved with its own name and kind; nothing else', async () => {
    const done = run('2026-10-15-120846', { report: '# R' });
    listing([done]);
    const api = routes();
    const get = q => request(api, 'GET', `/api/research/made?dir=${encodeURIComponent(done.dir)}&${q}`);
    expect((await get('shape=slides&ext=pptx')).status).toBe(404);
    mkdirSync(join(done.dir, 'documents', 'slides'), { recursive: true });
    writeFileSync(join(done.dir, 'documents', 'slides', 'topic 2026-10-15-120846.pptx'), 'PK');
    const pptx = await get('shape=slides&ext=pptx');
    expect(pptx.status).toBe(200);
    expect(pptx.headers).toEqual({ 'Content-Type': 'application/vnd.openxmlformats-officedocument.presentationml.presentation', 'Content-Disposition': "attachment; filename*=UTF-8''topic%202026-10-15-120846.pptx" });
    expect((await get('shape=slides&ext=exe')).status).toBe(400);
    expect((await get('shape=../x&ext=pdf')).status).toBe(400);
  });
});
