import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createEngineRoutes } from './engines.mjs';

// The engine lists are fakes shaped like list-models.mjs's reports; engines.json
// is written for real, into a throwaway folder.
const REPORTS = {
  '--picture-engines': {
    engines: [
      { id: 'cloudflare', models: [{ id: '@cf/black-forest-labs/flux-2-klein-9b' }] },
      { id: 'openrouter', models: [{ id: 'krea/krea-2-large' }] },
    ],
  },
  '--video-engines': {
    engines: [{ id: 'openrouter', models: [{ id: 'google/veo-3.1-lite' }, { id: 'kwaivgi/kling-v3.0-std' }] }],
  },
  '--voice-engines': {
    engines: [
      { id: 'cloudflare', models: [{ id: '@cf/deepgram/aura-2-en', voices: [{ id: 'luna' }, { id: 'orion' }] }] },
      { id: 'gemini', models: [{ id: 'gemini-2.5-flash-preview-tts', voices: [{ id: 'Kore' }] }] },
    ],
  },
};

let dir;
let file;
let listed;
let forgotten;

function routes() {
  return createEngineRoutes({
    readBody: async req => req.body ?? '',
    listProviderModels: async what => {
      listed.push(what);
      return REPORTS[what];
    },
    forgetList: what => forgotten.push(what),
    enginesPath: () => file,
  });
}

function response() {
  return {
    status: 0,
    json: undefined,
    writeHead(status) { this.status = status; return this; },
    end(body = '') { this.json = body ? JSON.parse(String(body)) : undefined; return this; },
  };
}

async function request(api, method, path, body) {
  const res = response();
  const handled = await api.handle(
    { method, body: body === undefined ? '' : typeof body === 'string' ? body : JSON.stringify(body) },
    res,
    new URL(`http://x${path}`),
  );
  return { handled, res };
}

const saved = () => (existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null);

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'golaam-engines-'));
  file = join(dir, 'engines.json');
  listed = [];
  forgotten = [];
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('listing', () => {
  test("each lane reads its own list; fresh=1 drops the cached one first", async () => {
    const api = routes();
    const { handled, res } = await request(api, 'GET', '/api/engines/video?fresh=1');
    expect(handled).toBe(true);
    expect(forgotten).toEqual(['--video-engines']);
    expect(listed).toEqual(['--video-engines']);
    expect(res.json).toEqual(REPORTS['--video-engines']);
    await request(api, 'GET', '/api/engines/picture');
    expect(listed).toEqual(['--video-engines', '--picture-engines']);
  });

  test('anything but a lane is not its business', async () => {
    const api = routes();
    expect((await request(api, 'GET', '/api/engines')).handled).toBe(false);
    expect((await request(api, 'GET', '/api/engines/music')).handled).toBe(false);
    expect(listed).toEqual([]);
  });
});

describe('saving a choice', () => {
  test('only an engine the list has, and only a model that engine offers', async () => {
    const api = routes();
    expect((await request(api, 'POST', '/api/engines/video', { engine: 'fal' })).res.status).toBe(400);
    // Kling is a video model: not one the picture list offers.
    expect((await request(api, 'POST', '/api/engines/picture', { engine: 'openrouter', model: 'kwaivgi/kling-v3.0-std' })).res.status).toBe(400);
    expect((await request(api, 'POST', '/api/engines/video', '{not json')).res.json).toEqual({ ok: false, error: 'malformed JSON' });
    expect(saved()).toBeNull();
  });

  test('each lane is one key of engines.json: a choice never erases the other lane', async () => {
    writeFileSync(file, JSON.stringify({ voice: { engine: 'edge' } }));
    const api = routes();
    expect((await request(api, 'POST', '/api/engines/video', { engine: 'openrouter', model: 'kwaivgi/kling-v3.0-std' })).res.status).toBe(200);
    expect((await request(api, 'POST', '/api/engines/picture', { engine: 'auto' })).res.status).toBe(200);
    expect(saved()).toEqual({
      voice: { engine: 'edge' },
      video: { engine: 'openrouter', model: 'kwaivgi/kling-v3.0-std' },
      picture: { engine: 'auto' },
    });
    // The cached list is dropped after each save, so the page reads the new choice.
    expect(forgotten).toEqual(['--video-engines', '--picture-engines']);
  });

  test('a voice is saved with its model, and only one that model speaks in', async () => {
    const api = routes();
    const ask = voice => request(api, 'POST', '/api/engines/voice', { engine: 'cloudflare', model: '@cf/deepgram/aura-2-en', voice });
    expect((await ask('nobody')).res.json).toEqual({ ok: false, error: 'unknown engine, model or voice' });
    expect((await ask('orion')).res.status).toBe(200);
    expect(saved()).toEqual({ voice: { engine: 'cloudflare', model: '@cf/deepgram/aura-2-en', voice: 'orion' } });
    // A voice of another engine's model is refused too.
    expect((await request(api, 'POST', '/api/engines/voice', { engine: 'gemini', model: 'gemini-2.5-flash-preview-tts', voice: 'luna' })).res.status).toBe(400);
  });

  test('two choices saved at the same moment both land', async () => {
    const api = routes();
    await Promise.all([
      request(api, 'POST', '/api/engines/picture', { engine: 'cloudflare' }),
      request(api, 'POST', '/api/engines/video', { engine: 'openrouter' }),
    ]);
    expect(saved()).toEqual({ picture: { engine: 'cloudflare' }, video: { engine: 'openrouter' } });
  });
});

describe('the speaker under an answer: /api/engines/voice/speak', () => {
  /** A response that keeps what it was sent, audio or words, and can be closed early as a browser would. */
  function audioResponse() {
    const closers = [];
    return {
      status: 0, headers: {}, body: undefined, writableFinished: false,
      on(event, fn) { if (event === 'close') closers.push(fn); },
      close() { closers.forEach(fn => fn()); },
      writeHead(status, headers = {}) { this.status = status; this.headers = headers; return this; },
      end(body = '') { this.body = body; this.writableFinished = true; return this; },
      json() { return JSON.parse(String(this.body)); },
    };
  }
  const speakRoutes = readAloud => createEngineRoutes({
    readBody: async req => req.body ?? '',
    listProviderModels: async what => REPORTS[what],
    forgetList: () => {},
    enginesPath: () => file,
    readAloud,
  });
  const speak = async (api, body, res = audioResponse()) => {
    const handled = await api.handle({ method: 'POST', body: JSON.stringify(body) }, res, new URL('http://x/api/engines/voice/speak'));
    return { handled, res };
  };

  test('the picked voice comes back as sound, named, and the yes-es of this visit go along', async () => {
    const asked = [];
    const api = speakRoutes(async (text, options) => {
      asked.push({ text, paid: options.paid });
      return { use: 'engine', engine: { label: 'Cloudflare Workers AI' }, voice: { label: 'Orion' }, audio: new Uint8Array([1, 2, 3]), extension: '.mp3' };
    });
    const { handled, res } = await speak(api, { text: 'Hello.', paid: ['groq', 7] });
    expect(handled).toBe(true);
    expect(res.status).toBe(200);
    expect(res.headers['Content-Type']).toBe('audio/mpeg');
    expect(decodeURIComponent(res.headers['X-Golaam-Voice'])).toBe('Cloudflare Workers AI, Orion');
    expect([...res.body]).toEqual([1, 2, 3]);
    expect(asked).toEqual([{ text: 'Hello.', paid: ['groq'] }]);
  });

  test("Auto, or a paid voice's ask, comes back as words for the page", async () => {
    let answer = { use: 'computer' };
    const api = speakRoutes(async () => answer);
    expect((await speak(api, { text: 'Hi.' })).res.json()).toEqual({ use: 'computer' });
    answer = { use: 'ask', engine: { id: 'groq', label: 'Groq', cost: '$22 per million characters' } };
    expect((await speak(api, { text: 'Hi.' })).res.json()).toEqual(answer);
  });

  test('Stop closes the request, and that stops the engine', async () => {
    let signal;
    const api = speakRoutes((_text, options) => {
      signal = options.signal;
      return new Promise((_resolve, reject) => options.signal.addEventListener('abort', () => reject(new Error('stopped'))));
    });
    const res = audioResponse();
    const pending = speak(api, { text: 'A long answer.' }, res);
    await new Promise(resolve => setTimeout(resolve, 0));
    res.close();
    await pending;
    expect(signal.aborted).toBe(true);
    expect(res.status).toBe(0);
  });

  test('no text is refused; nothing else is its business', async () => {
    const api = speakRoutes(async () => ({ use: 'computer' }));
    expect((await speak(api, { text: '  ' })).res.status).toBe(400);
    const handled = await api.handle({ method: 'GET', body: '' }, audioResponse(), new URL('http://x/api/engines/voice/speak'));
    expect(handled).toBe(false);
  });
});

describe("the engine lists, from golaam-next's own engines", () => {
  const { createEngineLists } = require('./engines.mjs');

  test('a list is asked for once in ten minutes, and again after "fresh"', async () => {
    let calls = 0;
    let t = 0;
    const lists = createEngineLists({ '--picture-engines': async () => { calls++; return { engines: [{ id: 'gemini' }] }; } }, { now: () => t });
    expect((await lists.listEngines('--picture-engines')).engines[0].id).toBe('gemini');
    await lists.listEngines('--picture-engines');
    expect(calls).toBe(1);
    t = 10 * 60_000 + 1;
    await lists.listEngines('--picture-engines');
    expect(calls).toBe(2);
    lists.forget('--picture-engines');
    await lists.listEngines('--picture-engines');
    expect(calls).toBe(3);
  });

  test('a failure is not kept: the next look asks again', async () => {
    let calls = 0;
    const lists = createEngineLists({ '--voice-engines': async () => { calls++; if (calls === 1) throw new Error('offline'); return { engines: [] }; } });
    await expect(lists.listEngines('--voice-engines')).rejects.toThrow('offline');
    expect((await lists.listEngines('--voice-engines')).engines).toEqual([]);
    expect(calls).toBe(2);
  });

  test('the real engines answer through it, with no old CLI (no network: the key-less summary)', async () => {
    // A throwaway home: the engines read their choice from <home>/engines.json.
    const fs = require('node:fs');
    const os = require('node:os');
    const path = require('node:path');
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'gn-englist-'));
    const saved = process.env.GOLAAM_CONFIG_DIR;
    process.env.GOLAAM_CONFIG_DIR = home;
    try {
      const { describePictureEngines, PICTURE_ENGINES } = await import('../../engines/pictureEngines.ts');
      const lists = createEngineLists({ '--picture-engines': () => describePictureEngines() });
      const report = await lists.listEngines('--picture-engines');
      expect(report.engines.map(e => e.id)).toEqual(PICTURE_ENGINES.map(e => e.id));
    } finally {
      if (saved === undefined) delete process.env.GOLAAM_CONFIG_DIR;
      else process.env.GOLAAM_CONFIG_DIR = saved;
      fs.rmSync(home, { recursive: true, force: true });
    }
  });
});
