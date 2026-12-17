import { describe, expect, test } from 'bun:test';
import { createListRoutes } from './lists.mjs';

// The side-list routes, over stand-in lists and a stand-in OpenCode (its
// providers). The lists themselves are covered by lists.test.mjs.
const OPENCODE = [
  { id: 'nvidia', name: 'Nvidia', models: ['m1', 'm2'], default: 'm2' },
  { id: 'claude-plan', name: 'Claude (your plan)', models: ['claude-opus-5-5'], default: 'claude-opus-5-5' },
];

function setup(over = {}) {
  const calls = { usage: [], sessions: [], setup: [], deleted: [] };
  const api = createListRoutes({
    isValidProviderSelection: p => typeof p === 'string' && /^[A-Za-z0-9._-]+$/.test(p),
    engine: { providers: async () => OPENCODE },
    readUsage: async (provider, { force }) => { calls.usage.push([provider, force]); return { plan: 'pro', buckets: [{ label: '5-hour' }] }; },
    readSetupChecks: async (provider, model) => {
      calls.setup.push([provider, model]);
      return { ready: true, checks: [{ id: 'bun', ok: true }] };
    },
    listCommands: async () => ({ commands: [{ name: 'studio', runnable: true }] }),
    deleteSession: async id => {
      calls.deleted.push(id);
      return { deleted: true, note: null };
    },
    readSessions: async (limit, offset) => {
      calls.sessions.push([limit, offset]);
      return { sessions: [{ id: 'sess-1', title: 'Audit of turn cost', cwd: 'C:\\repo' }], note: null };
    },
    ...over,
  });
  return { api, calls };
}

function response() {
  return {
    status: 0, body: '',
    writeHead(status) { this.status = status; return this; },
    end(body = '') { this.body = String(body); return this; },
    get json() { return JSON.parse(this.body); },
  };
}

async function get(api, path, method = 'GET') {
  const res = response();
  const handled = await api.handle({ method, headers: {} }, res, new URL(`http://x${path}`));
  return { handled, status: res.status, json: handled ? res.json : undefined, body: res.body };
}

test('only the list paths, by GET; anything else falls through', async () => {
  const { api } = setup();
  expect((await get(api, '/api/models', 'POST')).handled).toBe(false);
  expect((await get(api, '/api/modelsx')).handled).toBe(false);
  expect((await get(api, '/api/chat')).handled).toBe(false);
  expect((await get(api, '/api/sessions', 'POST')).handled).toBe(false);
});

describe('the pickers are OpenCode\'s own lists', () => {
  test('providers: the ones OpenCode can answer with now, the first one active', async () => {
    const saved = process.env.GOLAAM_WEB_PROVIDER;
    delete process.env.GOLAAM_WEB_PROVIDER;
    try {
      const { api } = setup();
      expect((await get(api, '/api/providers')).json).toEqual({
        providers: [
          { value: 'nvidia', label: 'Nvidia', configured: true },
          { value: 'claude-plan', label: 'Claude (your plan)', configured: true },
        ],
        active: 'nvidia',
      });
      process.env.GOLAAM_WEB_PROVIDER = 'claude-plan';
      expect((await get(api, '/api/providers')).json.active).toBe('claude-plan');
    } finally {
      if (saved === undefined) delete process.env.GOLAAM_WEB_PROVIDER;
      else process.env.GOLAAM_WEB_PROVIDER = saved;
    }
  });

  test('a provider whose key was refused cannot answer: listed, not configured', async () => {
    const { api } = setup({ refusedKeys: () => new Set(['nvidia']) });
    const { providers } = (await get(api, '/api/providers')).json;
    expect(providers.find(p => p.value === 'nvidia')).toEqual({ value: 'nvidia', label: 'Nvidia — key refused', configured: false });
    expect(providers.find(p => p.value === 'claude-plan').configured).toBe(true);
    expect((await get(api, '/api/providers')).json.active).toBe('claude-plan');
  });

  test('a provider OpenCode does not have says so; OpenCode down says why', async () => {
    const { api } = setup();
    expect((await get(api, '/api/models?provider=local')).json).toEqual({ provider: 'local', models: [], modelSelectable: true, note: 'not connected' });
    const down = setup({ engine: { providers: async () => { throw new Error('not running'); } } });
    const { status, json } = await get(down.api, '/api/models?provider=nvidia');
    expect([status, json]).toEqual([500, { error: "Golaam's engine: not running" }]);
  });
});

describe('usage, setup and commands', () => {
  test('usage is the provider\'s own, and asks afresh only when told to', async () => {
    const { api, calls } = setup();
    const { json } = await get(api, '/api/usage?provider=anthropic&sessionId=s1');
    expect(json).toEqual({ plan: 'pro', buckets: [{ label: '5-hour' }] });
    await get(api, '/api/usage?fresh=1');
    expect(calls.usage).toEqual([['anthropic', false], ['local', true]]);
  });

  test("setup checks and slash commands are the lists' own answers", async () => {
    const { api } = setup();
    expect((await get(api, '/api/setup')).json).toEqual({ ready: true, checks: [{ id: 'bun', ok: true }] });
    expect((await get(api, '/api/commands')).json).toEqual({ commands: [{ name: 'studio', runnable: true }] });
  });
});

describe('sessions', () => {
  test('past chats come back as the lister gave them, with a default page', async () => {
    const { api, calls } = setup();
    const { json } = await get(api, '/api/sessions');
    expect(json).toEqual({ sessions: [{ id: 'sess-1', title: 'Audit of turn cost', cwd: 'C:\\repo' }], note: null });
    expect(calls.sessions).toEqual([[40, 0]]);
  });

  test('limit and offset are passed through', async () => {
    const { api, calls } = setup();
    await get(api, '/api/sessions?limit=12&offset=40');
    expect(calls.sessions).toEqual([[12, 40]]);
  });

  test('a limit from the query string cannot ask for the whole disk', async () => {
    // These arrive from a URL. Unbounded, `?limit=100000` spawns a scan and a
    // head/tail read of every transcript the user has ever made, per open.
    const { api, calls } = setup();
    await get(api, '/api/sessions?limit=99999');
    await get(api, '/api/sessions?limit=-5');
    await get(api, '/api/sessions?limit=abc');
    expect(calls.sessions).toEqual([[200, 0], [40, 0], [40, 0]]);
  });
});

describe('setup describes the page, not the terminal', () => {
  // The bug this exists for: Settings -> About read the CLI's saved model while
  // the page was using the dropdown's. On one screen the picker said
  // claude-opus-5 and About said claude-sonnet-4-5-20250929. The browser passes
  // --model per turn and never writes the setting, so the probe has to be TOLD.
  test("the page's provider and model reach the probe", async () => {
    const { api, calls } = setup();
    await get(api, '/api/setup?provider=anthropic&model=claude-opus-5');
    expect(calls.setup).toEqual([['anthropic', 'claude-opus-5']]);
  });

  test('asked nothing, it asks for nothing, and the CLI decides as before', async () => {
    const { api, calls } = setup();
    await get(api, '/api/setup');
    expect(calls.setup).toEqual([[undefined, undefined]]);
  });

  test('a provider it does not recognise is dropped, not forwarded', async () => {
    // It ends up in a child process environment, so an unknown value is not
    // passed through on the way to being ignored later.
    const { api, calls } = setup();
    await get(api, '/api/setup?provider=../../x&model=m');
    expect(calls.setup).toEqual([[undefined, 'm']]);
  });
});

describe('deleting a chat', () => {
  // The only irreversible route on this server, so what it REFUSES is the part
  // worth pinning. The id is checked here for shape and again, against the
  // projects directory, in deleteSessionFiles() -- it crosses browser, server
  // and a spawned process before anything is unlinked.
  test('a well-formed id is passed through', async () => {
    const { api, calls } = setup();
    const { status, json } = await get(api, '/api/sessions?id=sess-abc_1', 'DELETE');
    expect([status, json]).toEqual([200, { deleted: true, note: null }]);
    expect(calls.deleted).toEqual(['sess-abc_1']);
  });

  test('a path, a traversal or an empty id never reaches the delete', async () => {
    const { api, calls } = setup();
    for (const bad of ['', '../../etc/passwd', 'a/b', 'has space', 'x'.repeat(65)]) {
      const { status } = await get(api, `/api/sessions?id=${encodeURIComponent(bad)}`, 'DELETE');
      expect(status).toBe(400);
    }
    expect(calls.deleted).toEqual([]);
  });

  test('a refusal from the deleter is reported, not swallowed', async () => {
    const { api } = setup({ deleteSession: async () => ({ deleted: false, note: 'outside the projects directory' }) });
    const { status, json } = await get(api, '/api/sessions?id=sess-abc', 'DELETE');
    expect(status).toBe(500);
    expect(json.note).toBe('outside the projects directory');
  });

  test('DELETE on another list path still falls through', async () => {
    const { api } = setup();
    expect((await get(api, '/api/models', 'DELETE')).handled).toBe(false);
  });
});

describe('the pickers on OpenCode', () => {
  const engineWith = list => ({ providers: async () => list });
  const NVIDIA = { id: 'nvidia', name: 'Nvidia', models: ['z-ai/glm-5.3-flash', 'nvidia/nemotron-3-ultra-550b-a55b'], default: 'z-ai/glm-5.3-flash' };

  test("a vendor's default is Golaam's own (the model its Keys row names), not OpenCode's", async () => {
    const saved = process.env.GOLAAM_WEB_MODEL;
    delete process.env.GOLAAM_WEB_MODEL;
    try {
      const { api } = setup({ engine: engineWith([NVIDIA]) });
      expect((await get(api, '/api/models?provider=nvidia')).json.default).toBe('nvidia/nemotron-3-ultra-550b-a55b');
    } finally {
      if (saved !== undefined) process.env.GOLAAM_WEB_MODEL = saved;
    }
  });

  test("OpenCode's default when Golaam's is not offered, or Golaam has none", async () => {
    const saved = process.env.GOLAAM_WEB_MODEL;
    delete process.env.GOLAAM_WEB_MODEL;
    try {
      const { api } = setup({ engine: engineWith([{ ...NVIDIA, models: ['z-ai/glm-5.3-flash'] }, { id: 'claude-plan', name: 'Claude (your plan)', models: ['claude-opus-5-5'], default: 'claude-opus-5-5' }]) });
      expect((await get(api, '/api/models?provider=nvidia')).json.default).toBe('z-ai/glm-5.3-flash');
      expect((await get(api, '/api/models?provider=claude-plan')).json.default).toBe('claude-opus-5-5');
    } finally {
      if (saved !== undefined) process.env.GOLAAM_WEB_MODEL = saved;
    }
  });
});

describe("the page starts on the engine's own default model", () => {
  // Found live 2026-12-16: with only Ollama, the engine's default was ollama/qwen2.5:7b (the model that fits
  // this computer, engine-config.mjs), but OpenCode's own pick for Ollama is Golaam's hidden titles helper
  // ("titles", never offered), so the page's menu fell to the first listed, gpt-oss:20b: page and terminal
  // on different models, and the page on one too big for the card.
  const OLLAMA = { id: 'ollama', name: 'Ollama (local)', models: ['gpt-oss:20b', 'qwen2.5:7b'], default: 'titles' };
  const engineWith = (list, model) => ({ providers: async () => list, defaultModel: async () => model });

  test("the engine's default model when it is this provider's", async () => {
    const saved = process.env.GOLAAM_WEB_MODEL;
    delete process.env.GOLAAM_WEB_MODEL;
    try {
      const { api } = setup({ engine: engineWith([OLLAMA], 'ollama/qwen2.5:7b') });
      expect((await get(api, '/api/models?provider=ollama')).json.default).toBe('qwen2.5:7b');
    } finally {
      if (saved !== undefined) process.env.GOLAAM_WEB_MODEL = saved;
    }
  });

  test("another provider's, one not offered, or none: as before", async () => {
    const saved = process.env.GOLAAM_WEB_MODEL;
    delete process.env.GOLAAM_WEB_MODEL;
    try {
      for (const model of ['nvidia/nvidia/nemotron-3-ultra-550b-a55b', 'ollama/llama3.1:8b', null]) {
        const { api } = setup({ engine: engineWith([OLLAMA], model) });
        expect((await get(api, '/api/models?provider=ollama')).json.default).toBe('titles');
      }
      const broken = { providers: async () => [OLLAMA], defaultModel: async () => { throw new Error('engine down'); } };
      expect((await get(setup({ engine: broken }).api, '/api/models?provider=ollama')).json.default).toBe('titles');
    } finally {
      if (saved !== undefined) process.env.GOLAAM_WEB_MODEL = saved;
    }
  });
});
