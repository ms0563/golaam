import { afterEach, describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { keepComputerIn, readOwnComputer } from './hardware.mjs';
import { computerWords, createLocalModelRoutes, downloadWords, gbWords, libraryView, menuFits, picksView, pullProgress, speedWord } from './local-models.mjs';

// The user's laptop (measured 2026-12-16) and an 8 GB Mac (bug C's): every reading handed in.
const LAPTOP = { platform: 'win32', totalMb: 16281, gpu: { kind: 'card', name: 'GeForce GTX 1060', totalMb: 6144, freeMb: 6047 }, from: 'nvidia-smi' };
const MAC8 = { platform: 'darwin', totalMb: 8192, gpu: { kind: 'shared', name: 'Apple M1', totalMb: 5489, freeMb: null }, from: 'Apple Silicon' };
const GB = 16 * 1024 ** 3;
const ENV = {};

// Sizes as Ollama's library said them on 2026-12-16.
const LIBRARY = {
  at: '2026-12-16T00:00:00.000Z',
  models: [
    { name: 'llama3.1', description: "Meta's everyday model", capabilities: ['tools'], sizes: ['8b', '70b'], pulls: 121_900_000, updated: 'x', versions: [{ tag: '8b', bytes: 4.9e9, context: 131072 }, { tag: '70b', bytes: 43e9, context: 131072 }] },
    { name: 'qwen2.5', description: 'All-rounder', capabilities: ['tools'], sizes: ['3b', '7b', '14b'], pulls: 30_000_000, updated: 'x', versions: [{ tag: '3b', bytes: 1.9e9, context: 32768 }, { tag: '7b', bytes: 4.7e9, context: 32768 }, { tag: '14b', bytes: 9e9, context: 32768 }] },
    { name: 'gpt-oss', description: "OpenAI's open model", capabilities: ['tools', 'thinking'], sizes: ['20b'], pulls: 9_000_000, updated: 'x', versions: [{ tag: '20b', bytes: 14e9, context: 131072 }] },
    { name: 'gemma3', description: 'Sees pictures', capabilities: ['vision'], sizes: ['4b'], pulls: 50_000_000, updated: 'x', versions: [{ tag: '4b', bytes: 3.3e9, context: 131072 }] },
    { name: 'qwen2.5-coder', description: 'For code', capabilities: ['tools'], sizes: ['7b'], pulls: 10_000_000, updated: 'x', versions: [{ tag: '7b', bytes: 4.7e9, context: 32768 }] },
    { name: 'nomic-embed-text', description: 'Embeddings', capabilities: ['embedding'], sizes: [], pulls: 101_000_000, updated: 'x', versions: [{ tag: 'latest', bytes: 274e6, context: 2048 }] },
    { name: 'glm-5.3', description: 'In the cloud', capabilities: ['tools', 'cloud'], sizes: [], pulls: 1000, updated: 'x', versions: [] },
  ],
};

describe('Models for this computer: the words and the list', () => {
  test('sizes for people', () => {
    expect(gbWords(6144)).toBe('6');
    expect(gbWords(5489)).toBe('5.4');
    expect(gbWords(16281)).toBe('16');
    expect(downloadWords(4.9e9)).toBe('4.9 GB');
    expect(downloadWords(43e9)).toBe('43 GB');
    expect(downloadWords(274e6)).toBe('274 MB');
    expect(downloadWords(0)).toBe('');
  });

  test('this computer, in chips and in one line: a card, a Mac, none, set by the person', () => {
    expect(computerWords(LAPTOP, { ollamaVersion: '0.30.10' })).toEqual({ chips: ['Windows', 'GeForce GTX 1060 · 6 GB', '16 GB memory', 'Ollama 0.30.10'], line: 'GeForce GTX 1060 · 6 GB, 16 GB memory', short: 'GeForce GTX 1060 · 6 GB', set: false });
    expect(computerWords(MAC8)).toEqual({ chips: ['macOS', 'Apple M1 · shares memory', '8 GB memory · about 5.4 GB for models'], line: 'Apple M1 · 8 GB memory · about 5.4 GB for models', short: 'Apple M1 · 8 GB memory', set: false });
    expect(computerWords({ platform: 'linux', totalMb: 32768, gpu: null, from: 'no card found' })).toMatchObject({ line: '32 GB memory, no graphics card found', short: '32 GB memory, no graphics card' });
    expect(computerWords({ ...LAPTOP, gpu: { kind: 'card', name: null, totalMb: 8192 }, from: 'set by you' })).toMatchObject({ line: 'Graphics card · 8 GB, 16 GB memory', set: true });
    expect(computerWords(null)).toEqual({ chips: [], line: '', set: false });
  });

  test('speed in a word', () => {
    expect(speedWord('fits', 2e9)).toBe('fast');
    expect(speedWord('fits', 4.7e9)).toBe('okay');
    expect(speedWord('runs', 9e9)).toBe('slow');
    expect(speedWord('too-big', 43e9)).toBeNull();
  });

  test('on the laptop: each size with its fit; a row offers the biggest that fits; those that work with Golaam first', () => {
    const models = libraryView(LIBRARY, { hw: LAPTOP, installed: { 'qwen2.5:7b': 4.68e9 }, env: ENV, totalBytes: GB });
    // No embeddings-only model, no cloud-only model.
    expect(models.map(m => m.name)).toEqual(['llama3.1', 'qwen2.5', 'qwen2.5-coder', 'gpt-oss', 'gemma3']);
    const llama = models[0];
    expect(llama.versions.map(v => [v.tag, v.fit, v.speed, v.size])).toEqual([['8b', 'fits', 'okay', '4.9 GB'], ['70b', 'too-big', null, '43 GB']]);
    expect(llama.offered).toBe('8b');
    expect(llama.works).toBe(true);
    // An installed version is the one its row offers.
    expect(models[1].offered).toBe('7b');
    expect(models[1].versions.find(v => v.tag === '7b').installed).toBe(true);
    expect(models.find(m => m.name === 'gpt-oss').versions[0].fit).toBe('runs');
    expect(models.find(m => m.name === 'qwen2.5-coder').coding).toBe(true);
    // No tools: listed, after the ones that work, marked.
    expect(models.at(-1)).toMatchObject({ name: 'gemma3', works: false });
  });

  test('on an 8 GB Mac: what does not fit its share is too big (the freeze of bug C)', () => {
    const models = libraryView(LIBRARY, { hw: MAC8, env: ENV, totalBytes: 8 * 1024 ** 3 });
    const fitOf = id => models.flatMap(m => m.versions).find(v => v.id === id).fit;
    expect(fitOf('qwen2.5:3b')).toBe('fits');
    expect(fitOf('gpt-oss:20b')).toBe('too-big');
    expect(fitOf('qwen2.5:14b')).toBe('too-big');
    expect(models.find(m => m.name === 'qwen2.5').offered).toBe('7b');
  });

  test("Golaam's picks: only tested ones, and never one too big here", () => {
    const models = libraryView(LIBRARY, { hw: MAC8, env: ENV, totalBytes: 8 * 1024 ** 3 });
    const picks = [{ model: 'qwen2.5:7b', tested: '2026-12-17', why: 'a' }, { model: 'llama3.1:8b', tested: null, why: 'b' }, { model: 'gpt-oss:20b', tested: '2026-12-17', why: 'c' }];
    expect(picksView(models, picks).map(p => p.id)).toEqual(['qwen2.5:7b']);
  });

  test("the model menu's line under each local model: its fit here, the one Golaam would start on marked best", () => {
    const sizes = { 'qwen2.5:7b': 4.68e9, 'gpt-oss:20b': 13.8e9, 'llama3.1:70b': 43e9 };
    const laptop = menuFits(Object.keys(sizes), { sizes, hw: LAPTOP, env: ENV, totalBytes: GB });
    expect(laptop).toEqual({ best: 'qwen2.5:7b', fits: {
      'qwen2.5:7b': { fit: 'fits', words: 'Fits this computer · best here' },
      'gpt-oss:20b': { fit: 'runs', words: 'Runs slowly here: too big for the 6 GB card' },
      'llama3.1:70b': { fit: 'too-big', words: 'Too big for this computer' },
    } });
    const mac = menuFits(['gpt-oss:20b'], { sizes, hw: MAC8, env: ENV, totalBytes: 8 * 1024 ** 3 });
    expect(mac.fits['gpt-oss:20b'].words).toBe('Too big for this Mac: it may freeze');
    expect(mac.best).toBeNull();
    // This computer unread: no words.
    expect(menuFits(['qwen2.5:7b'], { sizes, hw: null })).toEqual({ fits: {}, best: null });
  });

  test("a download's progress is the sum of its parts", () => {
    const parts = new Map([['a', { total: 100, completed: 50 }], ['b', { total: 300, completed: 400 }]]);
    expect(pullProgress(parts)).toEqual({ total: 400, completed: 350 });
  });
});

/** A pretend Ollama: its version, installed models, a download that streams, and delete. */
function fakeOllama({ running = true, installed = { 'qwen2.5:7b': 4.68e9 }, pullLines = null, hold = false } = {}) {
  const calls = [];
  let release;
  const held = new Promise(r => { release = r; });
  const fetchImpl = async (url, init = {}) => {
    calls.push({ url, method: init.method ?? 'GET', body: init.body ? JSON.parse(init.body) : null });
    if (!running) throw new Error('ECONNREFUSED');
    const ok = body => ({ ok: true, status: 200, json: async () => body });
    if (url.endsWith('/api/version')) return ok({ version: '0.30.10' });
    if (url.endsWith('/api/tags')) return ok({ models: Object.entries(installed).map(([name, size]) => ({ name, size })) });
    if (url.endsWith('/api/show')) return ok({ capabilities: ['completion'], model_info: {} });
    if (url.endsWith('/api/delete')) { delete installed[JSON.parse(init.body).model]; return ok({}); }
    if (url.endsWith('/api/pull')) {
      const lines = pullLines ?? [{ status: 'pulling manifest' }, { status: 'pulling a', digest: 'a', total: 400, completed: 100 }, { status: 'pulling a', digest: 'a', total: 400, completed: 400 }, { status: 'success' }];
      const encoder = new TextEncoder();
      const body = new ReadableStream({
        async start(controller) {
          init.signal?.addEventListener('abort', () => controller.error(new Error('aborted')));
          controller.enqueue(encoder.encode(`${JSON.stringify(lines[0])}\n${JSON.stringify(lines[1])}\n`));
          if (hold) await held;
          for (const line of lines.slice(2)) controller.enqueue(encoder.encode(`${JSON.stringify(line)}\n`));
          controller.close();
        },
      });
      return { ok: true, status: 200, body };
    }
    return { ok: false, status: 404, json: async () => ({}) };
  };
  return { fetchImpl, calls, release: () => release() };
}

function call(routes, method, pathname, body) {
  return new Promise(resolve => {
    const res = { status: 0, writeHead(s) { this.status = s; }, end(text) { resolve({ status: this.status, json: JSON.parse(text) }); } };
    routes.handle({ method }, res, new URL(`http://x${pathname}`)).then(handled => { if (!handled) resolve({ status: 0, handled }); });
    void body;
  });
}

const homes = [];
afterEach(() => {
  keepComputerIn(null);
  for (const h of homes.splice(0)) fs.rmSync(h, { recursive: true, force: true });
});

function setup(options = {}) {
  const ollama = fakeOllama(options);
  const changed = [];
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'gn-local-'));
  homes.push(home);
  let body = {};
  const routes = createLocalModelRoutes({
    home,
    readJson: async () => body,
    base: () => 'http://ollama',
    fetchImpl: ollama.fetchImpl,
    hardware: async () => options.hw ?? LAPTOP,
    onModelsChanged: () => changed.push(1),
    env: ENV,
    library: () => LIBRARY,
    refresh: async () => LIBRARY,
  });
  const send = (method, pathname, b = {}) => { body = b; return call(routes, method, pathname); };
  return { routes, ollama, changed, send, home };
}

const until = async check => { for (let i = 0; i < 100 && !check(); i++) await new Promise(r => setTimeout(r, 5)); };

describe('Models for this computer: the routes', () => {
  test('the screen: this computer, Ollama, the library with fits, what is installed (one the library does not know too)', async () => {
    const { send } = setup({ installed: { 'qwen2.5:7b': 4.68e9, 'my-own:latest': 2e9 } });
    const { status, json } = await send('GET', '/api/local-models');
    expect(status).toBe(200);
    expect(json.computer.chips).toEqual(['Windows', 'GeForce GTX 1060 · 6 GB', '16 GB memory', 'Ollama 0.30.10']);
    expect(json.ollama).toEqual({ running: true, version: '0.30.10' });
    expect(json.models.map(m => m.name)).toContain('llama3.1');
    expect(json.installed).toEqual([
      { id: 'qwen2.5:7b', bytes: 4.68e9, size: '4.7 GB', fit: 'fits', speed: 'okay', inLibrary: true },
      { id: 'my-own:latest', bytes: 2e9, size: '2.0 GB', fit: 'fits', speed: 'fast', inLibrary: false },
    ]);
    expect(json.libraryAt).toBe(LIBRARY.at);
  });

  test('Ollama not running: said so, and the library is still there', async () => {
    const { send } = setup({ running: false });
    const { json } = await send('GET', '/api/local-models');
    expect(json.ollama.running).toBe(false);
    expect(json.installed).toEqual([]);
    expect(json.models.length).toBeGreaterThan(0);
  });

  test('install: through Ollama, its progress as it comes, and the engine told once it is done', async () => {
    const { send, ollama, changed, routes } = setup({ hold: true });
    const started = await send('POST', '/api/local-models/pull', { model: 'llama3.1:8b' });
    expect(started.json).toEqual({ ok: true, pull: { id: 'llama3.1:8b', status: 'downloading', completed: 0, total: 0, error: null } });
    await until(() => ollama.calls.some(c => c.url.endsWith('/api/pull')));
    expect(ollama.calls.find(c => c.url.endsWith('/api/pull')).body).toEqual({ model: 'llama3.1:8b', stream: true });
    let pulls;
    await until(() => routes.pulls.get('llama3.1:8b').completed > 0);
    pulls = (await send('GET', '/api/local-models/pulls')).json.pulls;
    expect(pulls).toEqual([{ id: 'llama3.1:8b', status: 'downloading', completed: 100, total: 400, error: null }]);
    expect(changed.length).toBe(0);
    ollama.release();
    await until(() => changed.length > 0);
    pulls = (await send('GET', '/api/local-models/pulls')).json.pulls;
    expect(pulls[0]).toMatchObject({ status: 'done', completed: 400, total: 400 });
    expect(changed.length).toBe(1);
  });

  test('install: a name not in the library, or not a name, is refused; Ollama\'s own error is shown', async () => {
    const { send } = setup();
    expect((await send('POST', '/api/local-models/pull', { model: 'evil:latest' })).json).toEqual({ ok: false, error: "evil:latest is not in Ollama's library." });
    expect((await send('POST', '/api/local-models/pull', { model: '../../etc' })).status).toBe(400);
    expect((await send('POST', '/api/local-models/pull', {})).status).toBe(400);
    const failing = setup({ pullLines: [{ status: 'pulling manifest' }, { error: 'pull model manifest: file does not exist' }] });
    await failing.send('POST', '/api/local-models/pull', { model: 'qwen2.5:3b' });
    await until(() => failing.routes.pulls.get('qwen2.5:3b')?.status !== 'downloading');
    expect(failing.routes.pulls.get('qwen2.5:3b')).toMatchObject({ status: 'failed', error: 'pull model manifest: file does not exist' });
    expect(failing.changed.length).toBe(0);
  });

  test('cancel: the download stops, and nothing changes for the engine', async () => {
    const { send, routes, changed, ollama } = setup({ hold: true });
    await send('POST', '/api/local-models/pull', { model: 'llama3.1:8b' });
    await until(() => ollama.calls.some(c => c.url.endsWith('/api/pull')));
    await send('POST', '/api/local-models/cancel', { model: 'llama3.1:8b' });
    await until(() => routes.pulls.get('llama3.1:8b').status !== 'downloading');
    expect(routes.pulls.get('llama3.1:8b')).toMatchObject({ status: 'stopped', error: null });
    expect(changed.length).toBe(0);
  });

  test('remove: only an installed model, through Ollama; the engine told', async () => {
    const { send, ollama, changed } = setup();
    expect((await send('POST', '/api/local-models/remove', { model: 'gpt-oss:20b' })).json).toEqual({ ok: false, error: 'gpt-oss:20b is not installed.' });
    expect((await send('POST', '/api/local-models/remove', { model: 'qwen2.5:7b' })).json).toEqual({ ok: true });
    expect(ollama.calls.find(c => c.url.endsWith('/api/delete'))).toMatchObject({ method: 'DELETE', body: { model: 'qwen2.5:7b' } });
    expect(changed.length).toBe(1);
  });

  test('"Set it yourself": kept in Golaam\'s home, forgotten on null; a wrong number is refused', async () => {
    const { send, home, changed } = setup();
    keepComputerIn(home);
    expect((await send('POST', '/api/local-models/computer', { gpuGb: 8 })).json.ok).toBe(true);
    expect(readOwnComputer()).toEqual({ gpuMb: 8192 });
    expect((await send('POST', '/api/local-models/computer', { gpuGb: 0 })).json.ok).toBe(true);
    expect(readOwnComputer()).toEqual({ gpuMb: 0 });
    expect((await send('POST', '/api/local-models/computer', { gpuGb: null })).json.ok).toBe(true);
    expect(readOwnComputer()).toBeNull();
    expect((await send('POST', '/api/local-models/computer', { gpuGb: 'lots' })).status).toBe(400);
    expect(changed.length).toBe(3);
  });

  test('other paths are not these routes', async () => {
    const { send } = setup();
    expect((await send('GET', '/api/models')).status).toBe(0);
    expect((await send('DELETE', '/api/local-models')).status).toBe(0);
  });
});
