import { describe, expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe as describeStage, inputBudgetOf, LIVE_STAGES, modelAsk, ownText, parseArgs, workerEnv } from './research-run.mjs';
import { createFallback } from './routes/fallback.mjs';
import { makePdf } from '../plugins/test-pdf.mjs';
import { writeFileSync } from 'node:fs';
import { recordLastModel } from './routes/last-model.mjs';
import { runsOnFor } from './worker-engine.mjs';

describe('the research worker', () => {
  test('loads, and without a folder and topic says how to start it (it crashed on a missing module)', () => {
    const home = mkdtempSync(path.join(tmpdir(), 'gn-rr-'));
    try {
      const run = spawnSync(process.execPath, [path.join(import.meta.dir, 'research-run.mjs')], { env: { ...process.env, GOLAAM_CONFIG_DIR: home }, encoding: 'utf8', windowsHide: true });
      expect(run.stderr).toContain('research-run: usage: research-run.mjs <jobDir> <topic>');
      expect(run.stderr).not.toContain('Cannot find module');
      expect(run.status).toBe(1);
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });

  test('a road (board "Applications", 3.1, step 2c): its kind from the start, its steps said in words', () => {
    expect(parseArgs(['C:/job', 'Your', 'road', 'to', 'MIT', '--kind', 'road']).kind).toBe('road');
    expect(describeStage({ stage: 'road', road: { steps: [{}, {}, {}] } })).toBe('the road is laid out: 3 steps');
    expect(describeStage({ stage: 'road', road: { steps: [{}] } })).toBe('the road is laid out: 1 step');
    // Step 4: options found.
    expect(describeStage({ stage: 'options', options: { cards: [{}, {}] } })).toBe('2 options found, each checked');
    expect(describeStage({ stage: 'options', options: { cards: [{}] } })).toBe('1 option found, each checked');
  });

  test('the options may follow a topic of any length', () => {
    expect(parseArgs(['C:/job', 'green', 'tea', '--rounds', '3', 'health', '--engine', 'exa', '--depth', 'proper'])).toEqual({ dir: 'C:/job', topic: 'green tea health', maxRounds: 3, engine: 'exa', depth: 'proper' });
    expect(parseArgs(['C:/job'])).toEqual({ dir: 'C:/job', topic: '', maxRounds: undefined, engine: undefined, depth: undefined });
    // Board "Narrow a research": the last year, academic sources, a place of any length of words.
    expect(parseArgs(['C:/job', 'tea', '--last-year', '--academic', '--place', 'United Kingdom', 'sleep']).narrow).toEqual({ lastYear: true, academic: true, place: 'United Kingdom' });
    // Board "Literature review": what it makes, and its reference style.
    expect(parseArgs(['C:/job', 'battery', '--kind', 'review', '--style', 'ieee', 'ageing'])).toMatchObject({ topic: 'battery ageing', kind: 'review', style: 'ieee' });
    expect(parseArgs(['C:/job', 'tea']).narrow).toBeUndefined();
  });

  test("each stage is a line in the job's progress", () => {
    expect(describeStage({ stage: 'searching', index: 2, total: 5, query: 'tea' })).toBe('searching 2 of 5 — tea');
    expect(describeStage({ stage: 'reading', total: 8 })).toBe('reading 0 of 8');
    // Board "Paper draft": the outline waiting, each section as it is written; both on the live card too.
    expect(describeStage({ stage: 'outline', outline: { title: 'T', sections: [] } })).toBe('the outline is ready, waiting for you');
    expect(describeStage({ stage: 'section', n: 2, of: 6, title: 'Chemistry', state: 'writing' })).toBe('writing section 2 of 6 — Chemistry');
    expect(describeStage({ stage: 'section', n: 2, of: 6, title: 'Chemistry', state: 'done', words: 900 })).toBe('');
    expect(LIVE_STAGES).toEqual(['round', 'source', 'asked', 'outline', 'section']);
    expect(parseArgs(['C:/job', 'tea', '--kind', 'paper'])).toMatchObject({ kind: 'paper' });
    expect(describeStage({ stage: 'noting', index: 4, total: 8 })).toBe('weighing sources 4 of 8');
    expect(describeStage({ stage: 'deciding' })).toBe('checking what is still missing');
    expect(describeStage({ stage: 'asked', text: 'battery cold' })).toBe('looking at what you asked: battery cold');
    expect(describeStage({ stage: 'synthesizing' })).toBe('writing the report');
    expect(describeStage({ stage: 'warning', message: 'slow' })).toBe('warning: slow');
  });
});

// Board "Research with your own sources": a file of yours, read by the chat's own document reader.
describe('a file of yours', () => {
  test('a PDF page by page, a text file as it is; one it cannot read says why', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'gn-own-'));
    try {
      writeFileSync(path.join(dir, 'a.pdf'), makePdf([['Lithium plating at low temperature.'], ['Second page.']]));
      writeFileSync(path.join(dir, 'b.md'), '# Notes\nCapacity fades.');
      writeFileSync(path.join(dir, 'c.doc'), 'old');
      expect(await ownText(path.join(dir, 'a.pdf'))).toContain('Lithium plating at low temperature.');
      expect(await ownText(path.join(dir, 'a.pdf'))).toContain('— page 2 of 2 —');
      expect(await ownText(path.join(dir, 'b.md'))).toBe('# Notes\nCapacity fades.');
      expect(await ownText(path.join(dir, 'c.doc'))).toContain('cannot read');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('what a worker runs on', () => {
  test("what it was given; else the model last chatted with; else the page's default", () => {
    const home = mkdtempSync(path.join(tmpdir(), 'gn-ro-'));
    try {
      const env = { GOLAAM_WEB_PROVIDER: 'p0', GOLAAM_WEB_MODEL: 'm0' };
      expect(runsOnFor(home, null, env)).toEqual({ provider: 'p0', model: 'm0' });
      recordLastModel(home, 'nvidia', 'm1');
      expect(runsOnFor(home, null, env)).toEqual({ provider: 'nvidia', model: 'm1' });
      expect(runsOnFor(home, { GOLAAM_ENGINE_PROVIDER: 'claude-plan', GOLAAM_ENGINE_MODEL: 'haiku' }, env)).toEqual({ provider: 'claude-plan', model: 'haiku' });
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });

  // Found live 2026-11-13 (the film's Applications search): a fresh Golaam that had never chatted
  // ran a search on OpenCode's own default while the card named the model picked on the page.
  test('no chat yet: the model picked on the page when the run was started, never OpenCode\'s own', () => {
    const home = mkdtempSync(path.join(tmpdir(), 'gn-ro-'));
    try {
      const pick = { provider: 'claude-plan', model: 'claude-sonnet-5-5' };
      expect(runsOnFor(home, null, {}, pick)).toEqual(pick);
      // Before the page's pinned default too: the page's pick is what the card names.
      expect(runsOnFor(home, null, { GOLAAM_WEB_PROVIDER: 'p0', GOLAAM_WEB_MODEL: 'm0' }, pick)).toEqual(pick);
      // A pick with no model is no pick.
      expect(runsOnFor(home, null, { GOLAAM_WEB_PROVIDER: 'p0', GOLAAM_WEB_MODEL: 'm0' }, { provider: 'claude-plan', model: '' })).toEqual({ provider: 'p0', model: 'm0' });
      // Once they have chatted, the model last chatted with, as before (board "Research start box").
      recordLastModel(home, 'nvidia', 'm1');
      expect(runsOnFor(home, null, {}, pick)).toEqual({ provider: 'nvidia', model: 'm1' });
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });

  test('the run reads the pick from its own folder (job.json), whole or not at all', async () => {
    const { writeFileSync } = await import('node:fs');
    const { pickOf } = await import('../src/commands/research/researchJob.ts');
    const dir = mkdtempSync(path.join(tmpdir(), 'gn-pick-'));
    try {
      const job = meta => writeFileSync(path.join(dir, 'job.json'), JSON.stringify({ id: 'x', topic: 't', ...meta }));
      job({ pick: { provider: 'claude-plan', model: 'claude-sonnet-5-5' } });
      expect(pickOf(dir)).toEqual({ provider: 'claude-plan', model: 'claude-sonnet-5-5' });
      job({ pick: { provider: 'claude-plan' } });
      expect(pickOf(dir)).toBeNull();
      job({});
      expect(pickOf(dir)).toBeNull();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("a worker's own OpenCode", () => {
  test("starts with golaam-next's saved keys (a key already set is kept)", async () => {
    const { writeFileSync } = await import('node:fs');
    const { startWorkerEngine } = await import('./worker-engine.mjs');
    const home = mkdtempSync(path.join(tmpdir(), 'gn-we-'));
    const before = process.env.GN_TEST_SAVED_KEY;
    try {
      writeFileSync(path.join(home, '.env'), 'GN_TEST_SAVED_KEY=from-settings\nGN_TEST_SET_KEY=from-settings\n');
      const env = { GN_TEST_SET_KEY: 'already' };
      // Nothing starts OpenCode until it is first asked something.
      const worker = await startWorkerEngine({ repoRoot: 'C:/nowhere', home, env, directory: () => home, ask: async () => ({ behavior: 'deny' }) });
      worker.close();
      expect(env).toMatchObject({ GN_TEST_SAVED_KEY: 'from-settings', GN_TEST_SET_KEY: 'already' });
    } finally {
      if (before === undefined) delete process.env.GN_TEST_SAVED_KEY; else process.env.GN_TEST_SAVED_KEY = before;
      delete process.env.GN_TEST_SET_KEY;
      rmSync(home, { recursive: true, force: true });
    }
  });
});

describe('the setup checks helper', () => {
  test('loads and answers with checks (it crashed on a module of the old program)', () => {
    const home = mkdtempSync(path.join(tmpdir(), 'gn-ls-'));
    try {
      const run = spawnSync(process.execPath, [path.join(import.meta.dir, 'list-setup.mjs'), '--provider', 'nvidia', '--model', 'm1', '--no-update'], { env: { ...process.env, GOLAAM_CONFIG_DIR: home }, encoding: 'utf8', windowsHide: true, timeout: 60_000 });
      expect(run.stderr).not.toContain('Cannot find module');
      const out = JSON.parse(run.stdout);
      expect(out.checks.find(c => c.id === 'selected').detail).toBe('nvidia — m1');
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });
});

// Found live 2026-10-20 (step 3): ChatGPT Web's road write-up came back "no steps in it" after 40 minutes.
// The write-up (every note) is larger than Luna's chat budget (~28,000 tokens), so after Luna answered,
// OpenCode summarised the session and sent "Continue if you have next steps…" (session/compaction.ts), and
// the continuation's words came back instead of the road. A research worker's engine only makes one-off
// calls (engine.talk), which are never a chat to summarise: its OpenCode never compacts.
describe("the research worker's engine", () => {
  test('never summarises: each call is one question, not a chat', () => {
    const env = workerEnv({ PATH: 'p', GEMINI_API_KEY: 'k' }, 'C:/g/golaam', 'C:/h');
    expect(env).toMatchObject({ PATH: 'p', GEMINI_API_KEY: 'k', GOLAAM_PROJECT_ROOT: 'C:/g/golaam', GOLAAM_CONFIG_DIR: 'C:/h', OPENCODE_DISABLE_AUTOCOMPACT: '1' });
  });
});

// Found live 2026-10-20 (step 3, TUM on ChatGPT Web): the road's write-up was 30,324 tokens and ChatGPT
// Free takes 28,000. The write-up is fitted to what the model takes in, from the engine's own list.
describe('how much a model takes in, from the engine', () => {
  const catalog = { all: [
    { id: 'chatgpt-web', models: { 'gpt-5.6-luna-medium': { limit: { context: 28_000, output: 7_000 } } } },
    { id: 'claude-plan', models: { 'claude-opus-5-5': { limit: { context: 1_000_000, input: 900_000, output: 64_000 } } } },
    { id: 'odd', models: { m: { limit: { context: 0, output: 0 } } } },
  ] };
  test("what the engine itself would hold: its input limit, else context less the answer's room", () => {
    expect(inputBudgetOf(catalog, 'chatgpt-web', 'gpt-5.6-luna-medium')).toBe(21_000);
    expect(inputBudgetOf(catalog, 'claude-plan', 'claude-opus-5-5')).toBe(900_000);
  });
  test('not known, no limit', () => {
    expect(inputBudgetOf(catalog, 'odd', 'm')).toBeUndefined();
    expect(inputBudgetOf(catalog, 'chatgpt-web', 'nope')).toBeUndefined();
    expect(inputBudgetOf(null, 'chatgpt-web', 'gpt-5.6-luna-medium')).toBeUndefined();
  });
});

// Found live 2026-10-20 (step 3): a road on a model its provider refused ("The requested model is not
// supported") or with no free quota ("limit: 0") still searched and read for 1 to 7 minutes, every
// model call failing, and ended "done" with no road. A run's calls now go through the user's fallbacks
// (routes/fallback.mjs, as a task's and the phone's do), and with none left the run stops at once.
describe("a research run's model calls: the user's fallbacks, then stop", () => {
  const homeWith = backups => {
    const home = mkdtempSync(path.join(tmpdir(), 'gn-rr-fb-'));
    writeFileSync(path.join(home, 'fallback.json'), JSON.stringify({ backups }));
    return home;
  };
  const fails = message => { const e = new Error(message); throw e; };

  test('no fallback: the first call the model refuses stops the run, with the reason', async () => {
    const home = homeWith([]);
    try {
      let gone = null;
      const calls = [];
      const run = modelAsk({ talk: async a => { calls.push(a); fails('The requested model is not supported.'); }, fallback: createFallback({ home }), pick: { provider: 'github-copilot', model: 'gpt-6-luna' }, names: async () => 'GitHub Copilot', onGone: why => { gone = why; } });
      await expect(run.ask('Plan.', 'Topic')).rejects.toThrow();
      expect(calls).toHaveLength(1);
      expect(gone).toContain('GitHub Copilot will not run this model: The requested model is not supported.');
      expect(gone).toContain('Settings › Accounts & models › Fallbacks');
    } finally { rmSync(home, { recursive: true, force: true }); }
  });

  test('a fallback answers instead, said once; the failed model sits out the rest of the run', async () => {
    const home = homeWith([{ provider: 'claude-plan', model: 'claude-opus-5-5' }]);
    try {
      const notes = [];
      const calls = [];
      const run = modelAsk({
        talk: async a => { calls.push(`${a.provider}/${a.model}`); if (a.provider === 'google') fails('You exceeded your current quota, please check your plan and billing details.'); return 'ok'; },
        fallback: createFallback({ home }), pick: { provider: 'google', model: 'gemini-3.1-pro-preview' }, names: async id => ({ google: 'Google', 'claude-plan': 'Claude (your plan)' })[id], note: line => notes.push(line), onGone: () => { throw new Error('not gone'); },
      });
      expect(await run.ask('Plan.', 'Topic')).toBe('ok');
      expect(await run.ask('Notes.', 'Page')).toBe('ok');
      expect(calls).toEqual(['google/gemini-3.1-pro-preview', 'claude-plan/claude-opus-5-5', 'claude-plan/claude-opus-5-5']);
      expect(notes).toEqual(["Google is out of credit or over its plan's limit: You exceeded your current quota, please check your plan and billing details. So Claude (your plan) · claude-opus-5-5 answers for the rest of this run."]);
    } finally { rmSync(home, { recursive: true, force: true }); }
  });

  test('a call that fails for another reason (an empty answer) is passed on as before, nothing stops', async () => {
    const home = homeWith([]);
    try {
      let gone = null;
      const run = modelAsk({ talk: async () => fails('The model returned an empty response.'), fallback: createFallback({ home }), pick: { provider: 'p', model: 'm' }, names: async () => 'P', onGone: why => { gone = why; } });
      await expect(run.ask('Plan.', 'Topic')).rejects.toThrow('The model returned an empty response.');
      expect(gone).toBeNull();
    } finally { rmSync(home, { recursive: true, force: true }); }
  });
});
