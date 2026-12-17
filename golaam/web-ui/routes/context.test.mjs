import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createContextRoutes } from './context.mjs';

// Board "Batch 1, drawn", A: GET /api/context and POST /api/context/compact, over a stand-in engine.
let home;
let requests;
const assistant = (input, output = 300) => ({ info: { role: 'assistant', providerID: 'nvidia', modelID: 'nemotron', tokens: { input, output, reasoning: 0, cache: { read: 0, write: 0 } } }, parts: [] });

function engine({ messages = [assistant(85_000, 200)], tools = [{ id: 'read', description: 'x'.repeat(380), parameters: {} }, { id: 'bash', description: 'y'.repeat(380), parameters: {} }] } = {}) {
  return {
    sessionFor: chat => (chat === 'c1' ? 'ses_page1' : null),
    openChats: () => [{ chatId: 'c1', sessionID: 'ses_page1', cwd: 'C:/work' }],
    catalog: async () => ({ all: [{ id: 'nvidia', models: { nemotron: { name: 'Nemotron 3 Super', limit: { context: 131_072, output: 131_072 } } } }] }),
    async request(route, opts = {}) {
      requests.push({ route, ...opts });
      if (/\/message$/.test(route)) return messages;
      if (route.startsWith('/experimental/tool?')) return tools;
      if (/\/summarize$/.test(route)) return true;
      throw new Error(`unexpected ${route}`);
    },
  };
}

function response() {
  return {
    status: 0, body: '',
    writeHead(status) { this.status = status; return this; },
    end(chunk = '') { this.body += chunk; return this; },
    get json() { return JSON.parse(this.body); },
  };
}
async function call(routes, method, url) {
  const res = response();
  const handled = await routes.handle({ method }, res, new URL(`http://x${url}`));
  return { handled, status: res.status, json: res.status ? res.json : undefined };
}

beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'gn-ctx-'));
  requests = [];
  // What the engine sent this chat (plugins/context-meter.mjs): 16,800 characters of instructions, 2,400 of memory.
  fs.writeFileSync(path.join(home, 'context-meter.json'), JSON.stringify({ ses_page1: { instructions: 16_800, memory: 2_400, at: 1 } }));
});
afterEach(() => fs.rmSync(home, { recursive: true, force: true }));

describe('GET /api/context', () => {
  test("a page chat: how full (100% = the tidy-up), the model, and the parts", async () => {
    const { json } = await call(createContextRoutes({ engine: engine(), home }), 'GET', '/api/context?chat=c1');
    expect(json).toMatchObject({ ok: true, model: 'Nemotron 3 Super', used: 85_200, tidyAt: 99_072, window: 131_072, percent: 86, level: 'warm' });
    expect(json.parts.map(p => [p.key, p.tokens])).toEqual([
      // tools: the engine's list as JSON, 855 characters, about 214 tokens.
      ['instructions', 4_200], ['tools', 214], ['memory', 600], ['conversation', 80_186], ['free', 13_872], ['kept', 32_000],
    ]);
    expect(json.parts[1].label).toBe('Tools it can use (2)');
    // Asked in the chat's own folder (OpenCode files a session under it).
    expect(requests.find(r => r.route === '/session/ses_page1/message').directory).toBe('C:/work');
    expect(requests.find(r => r.route.startsWith('/experimental/tool?')).route).toBe('/experimental/tool?provider=nvidia&model=nemotron');
  });

  test('a terminal chat, by its session and folder', async () => {
    const { json } = await call(createContextRoutes({ engine: engine(), home }), 'GET', '/api/context?session=ses_terminal1&directory=C%3A%2Fdesk');
    expect(json.percent).toBe(86);
    expect(requests[0]).toMatchObject({ route: '/session/ses_terminal1/message', directory: 'C:/desk' });
    // Not measured yet (no meter for it): those parts read as 0, the conversation holds the rest.
    expect(json.parts.find(p => p.key === 'instructions').tokens).toBe(0);
  });

  test('before the first answer, or a chat the page does not hold: nothing to show, not an error', async () => {
    expect((await call(createContextRoutes({ engine: engine({ messages: [] }), home }), 'GET', '/api/context?chat=c1')).json).toEqual({ ok: true, percent: null });
    expect((await call(createContextRoutes({ engine: engine(), home }), 'GET', '/api/context?chat=nope')).json).toEqual({ ok: true, percent: null });
  });

  test('a bad session id is refused; other paths are not this route', async () => {
    const routes = createContextRoutes({ engine: engine(), home });
    expect((await call(routes, 'GET', '/api/context?session=../../x')).status).toBe(400);
    expect((await call(routes, 'GET', '/api/contexts')).handled).toBe(false);
  });

  test("the tools list is asked once per model for ten minutes", async () => {
    let clock = 0;
    const routes = createContextRoutes({ engine: engine(), home, now: () => clock });
    await call(routes, 'GET', '/api/context?chat=c1');
    await call(routes, 'GET', '/api/context?chat=c1');
    expect(requests.filter(r => r.route.startsWith('/experimental/tool?'))).toHaveLength(1);
    clock = 11 * 60_000;
    await call(routes, 'GET', '/api/context?chat=c1');
    expect(requests.filter(r => r.route.startsWith('/experimental/tool?'))).toHaveLength(2);
  });
});

describe('POST /api/context/compact', () => {
  test("tidies the page chat up now, with the model that last answered (OpenCode's summarize, as a bot's Tidy up)", async () => {
    const { json } = await call(createContextRoutes({ engine: engine(), home }), 'POST', '/api/context/compact?chat=c1');
    expect(json).toEqual({ ok: true });
    expect(requests.at(-1)).toMatchObject({ route: '/session/ses_page1/summarize', method: 'POST', body: { providerID: 'nvidia', modelID: 'nemotron' }, directory: 'C:/work' });
  });
  test('nothing to tidy before an answer', async () => {
    expect((await call(createContextRoutes({ engine: engine({ messages: [] }), home }), 'POST', '/api/context/compact?chat=c1')).status).toBe(409);
  });
});
