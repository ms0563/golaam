import { afterEach, describe, expect, test } from 'bun:test';
import { EventEmitter } from 'node:events';
import { createConnectionsRoutes } from './connections.mjs';

// Nothing is started: `spawn` is a fake that records what would have run and
// answers the way connections.mjs does, one JSON line on stdout.

function makeSpawn(answer) {
  const calls = [];
  function spawn(_cmd, argv, opts) {
    const child = new EventEmitter();
    child.stdout = new EventEmitter();
    child.killed = false;
    child.kill = () => {
      if (child.killed) return false;
      child.killed = true;
      setImmediate(() => child.emit('close', null));
      return true;
    };
    child.say = text => child.stdout.emit('data', Buffer.from(text));
    child.finish = text => {
      if (text !== undefined) child.say(text);
      setImmediate(() => child.emit('close', 0));
    };
    const call = { args: argv.slice(2), opts, child, stdin: undefined };
    calls.push(call);
    if (opts.stdio[0] === 'pipe') {
      child.stdin = { end: value => { call.stdin = value; queueMicrotask(() => answer(call)); } };
    } else {
      queueMicrotask(() => answer(call));
    }
    return child;
  }
  return { spawn, calls };
}

function response() {
  return {
    status: 0,
    json: undefined,
    writeHead(status) { this.status = status; return this; },
    end(body = '') { this.json = body ? JSON.parse(String(body)) : undefined; return this; },
  };
}

afterEach(() => {
  delete process.env.GOLAAM_ROUTES_TEST_KEY;
});

describe('the routes it answers, and the ones it leaves alone', () => {
  test('anything outside /api/connections is not its business', async () => {
    const api = createConnectionsRoutes({ readBody: async () => '', forgetKeyCaches: () => {} });
    for (const path of ['/api/sessions', '/api/connection', '/']) {
      expect(await api.handle({ method: 'GET' }, response(), new URL(`http://x${path}`))).toBe(false);
    }
  });
});

describe("golaam-next's own keys (golaam/keys), not the old CLI", () => {
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const { createKeyStore } = require('../../keys/store.mjs');
  const { keyRows, writableKeyNames, isChatKey } = require('../../keys/rows.mjs');

  function keyRoutes(body, { restarts = { n: 0 } } = {}) {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'gn-ckeys-'));
    const store = createKeyStore({ home });
    const { spawn, calls } = makeSpawn(() => { throw new Error('the old CLI must not run'); });
    const api = createConnectionsRoutes({
      readBody: async () => JSON.stringify(body ?? {}),
      forgetKeyCaches: () => {},
      connectionsScript: 'x', cwd: '.', spawn,
      keys: { store, rows: () => keyRows(process.env), writable: () => writableKeyNames(), isChatKey, restartsEngine: name => name === 'SERPER_API_KEY' || name === 'EXA_API_KEY', restartEngine: async () => { restarts.n++; } },
    });
    const call = async (method, p) => { const res = response(); await api.handle({ method }, res, new URL(`http://x${p}`)); return res; };
    return { call, store, calls, home, restarts };
  }
  const saved = { ...process.env };
  afterEach(() => { for (const k of ['NVIDIA_API_KEY', 'SERPER_API_KEY', 'PEXELS_API_KEY']) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; } });

  test('the list is golaam-next\'s keys, with no accounts or plugins yet', async () => {
    const { call, calls, home } = keyRoutes();
    const res = await call('GET', '/api/connections');
    expect(res.status).toBe(200);
    expect(res.json.keys.some(k => k.id === 'nvidia')).toBe(true);
    expect(res.json).toMatchObject({ accounts: [], services: [], otherServices: [] });
    expect(calls).toHaveLength(0);
    fs.rmSync(home, { recursive: true, force: true });
  });

  test('a key whose last check said "key refused" is listed as refused; saving that key again forgets it', async () => {
    const forgot = [];
    const { call, home } = keyRoutes({ name: 'NVIDIA_API_KEY', value: 'nvapi-new' });
    const res0 = await call('GET', '/api/connections');
    expect(res0.json.keys.find(k => k.id === 'nvidia').refused).toBeUndefined();
    const store = createKeyStore({ home });
    const api = createConnectionsRoutes({
      readBody: async () => JSON.stringify({ name: 'NVIDIA_API_KEY', value: 'nvapi-new' }), forgetKeyCaches: () => {}, connectionsScript: 'x', cwd: '.', spawn: makeSpawn(() => '').spawn,
      check: { forget: ids => forgot.push(...ids) }, refusedKeys: () => new Set(['nvidia']),
      keys: { store, rows: () => keyRows(process.env), writable: () => writableKeyNames(), isChatKey, restartsEngine: () => false, restartEngine: async () => {} },
    });
    const ask = async (method, p) => { const r = response(); await api.handle({ method }, r, new URL(`http://x${p}`)); return r; };
    expect((await ask('GET', '/api/connections')).json.keys.find(k => k.id === 'nvidia').refused).toBe(true);
    expect((await ask('POST', '/api/connections/key')).json).toEqual({ ok: true });
    expect(forgot).toContain('nvidia');
    fs.rmSync(home, { recursive: true, force: true });
  });

  test('saving a chat key writes the file, reaches this process, and restarts the engine', async () => {
    const restarts = { n: 0 };
    const { call, store, home } = keyRoutes({ name: 'NVIDIA_API_KEY', value: ' nvapi-test ' }, { restarts });
    const res = await call('POST', '/api/connections/key');
    expect(res.json).toEqual({ ok: true });
    expect((await store.all()).NVIDIA_API_KEY).toBe('nvapi-test');
    expect(process.env.NVIDIA_API_KEY).toBe('nvapi-test');
    expect(restarts.n).toBe(1);
    fs.rmSync(home, { recursive: true, force: true });
  });

  test('a key no tool is offered by does not restart the engine; remove takes it out', async () => {
    const restarts = { n: 0 };
    const set = keyRoutes({ name: 'PEXELS_API_KEY', value: 'pex' }, { restarts });
    await set.call('POST', '/api/connections/key');
    expect(restarts.n).toBe(0);
    expect(process.env.PEXELS_API_KEY).toBe('pex');
    fs.rmSync(set.home, { recursive: true, force: true });
    const rm = keyRoutes({ name: 'PEXELS_API_KEY' });
    await rm.call('POST', '/api/connections/remove');
    expect(process.env.PEXELS_API_KEY).toBeUndefined();
    fs.rmSync(rm.home, { recursive: true, force: true });
  });

  test('a search key restarts the engine, so its search tool is offered at once', async () => {
    const restarts = { n: 0 };
    const set = keyRoutes({ name: 'SERPER_API_KEY', value: 'serp' }, { restarts });
    await set.call('POST', '/api/connections/key');
    expect(restarts.n).toBe(1);
    fs.rmSync(set.home, { recursive: true, force: true });
    const rm = keyRoutes({ name: 'SERPER_API_KEY' }, { restarts });
    await rm.call('POST', '/api/connections/remove');
    expect(restarts.n).toBe(2);
    expect(process.env.SERPER_API_KEY).toBeUndefined();
    fs.rmSync(rm.home, { recursive: true, force: true });
  });

  test("Add a provider: the engine's whole list, a provider's own key saved like any other, one connected in the engine signed out", async () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'gn-ccat-'));
    const store = createKeyStore({ home });
    const restarts = { n: 0 };
    const signedOut = [];
    let body = {};
    const entries = [{ id: 'deepseek', name: 'DeepSeek', models: 4, how: 'key', keys: [{ name: 'DEEPSEEK_API_KEY', set: false }], connected: false }];
    const api = createConnectionsRoutes({
      readBody: async () => JSON.stringify(body),
      forgetKeyCaches: () => {},
      keys: {
        store,
        rows: async () => keyRows(process.env),
        catalog: async () => entries,
        // Asked fresh each time (the catalogue arrives from the engine): may be a promise.
        writable: async () => new Set([...writableKeyNames(), 'DEEPSEEK_API_KEY']),
        isChatKey: async name => isChatKey(name) || name === 'DEEPSEEK_API_KEY',
        signOutProvider: async id => { signedOut.push(id); return id === 'alpha' ? { ok: true } : { ok: false, error: 'not connected in the engine' }; },
        restartEngine: async () => { restarts.n++; },
      },
    });
    const call = async (method, p, b = {}) => { body = b; const res = response(); await api.handle({ method }, res, new URL(`http://x${p}`)); return res; };
    expect((await call('GET', '/api/connections/catalog')).json).toEqual({ ok: true, providers: entries });
    expect((await call('GET', '/api/connections')).json.keys.some(k => k.id === 'nvidia')).toBe(true);
    expect((await call('POST', '/api/connections/key', { name: 'DEEPSEEK_API_KEY', value: 'sk-ds' })).json).toEqual({ ok: true });
    expect((await store.all()).DEEPSEEK_API_KEY).toBe('sk-ds');
    expect(restarts.n).toBe(1);
    expect((await call('POST', '/api/connections/key', { name: 'NODE_OPTIONS', value: '--x' })).json).toEqual({ ok: false, error: 'not a key name' });
    expect((await call('POST', '/api/connections/catalog-signout', { provider: 'alpha' })).json).toEqual({ ok: true });
    expect(restarts.n).toBe(2);
    expect((await call('POST', '/api/connections/catalog-signout', { provider: 'zeta' })).status).toBe(400);
    expect((await call('POST', '/api/connections/catalog-signout', { provider: '../x' })).status).toBe(400);
    expect(signedOut).toEqual(['alpha', 'zeta']);
    delete process.env.DEEPSEEK_API_KEY;
    fs.rmSync(home, { recursive: true, force: true });
  });

  test("removing a provider's key 1 removes its other keys too: none is left without key 1 (board \"Several keys, compared\")", async () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'gn-cextra-'));
    const store = createKeyStore({ home });
    await store.set('DEEPSEEK_API_KEY', 'k1');
    await store.set('DEEPSEEK_API_KEY_2', 'k2');
    process.env.DEEPSEEK_API_KEY_2 = 'k2';
    const forgotten = [];
    const api = createConnectionsRoutes({
      readBody: async () => JSON.stringify({ name: 'DEEPSEEK_API_KEY' }),
      forgetKeyCaches: () => {},
      keys: {
        store,
        rows: async () => [],
        writable: async () => new Set(['DEEPSEEK_API_KEY']),
        isChatKey: async () => true,
        restartEngine: async () => {},
        extraKeys: name => (name === 'DEEPSEEK_API_KEY' ? ['DEEPSEEK_API_KEY_2'] : []),
        forgetKey: name => forgotten.push(name),
      },
    });
    const res = response();
    await api.handle({ method: 'POST' }, res, new URL('http://x/api/connections/remove'));
    expect(res.json).toEqual({ ok: true });
    expect(await store.all()).toEqual({});
    expect(process.env.DEEPSEEK_API_KEY_2).toBeUndefined();
    expect(forgotten).toEqual(['DEEPSEEK_API_KEY_2']);
    fs.rmSync(home, { recursive: true, force: true });
  });

  test('a name golaam-next does not ask for, or a bad value, is refused', async () => {
    const a = keyRoutes({ name: 'PATH', value: 'x' });
    expect((await a.call('POST', '/api/connections/key')).json).toEqual({ ok: false, error: 'not a key name' });
    const b = keyRoutes({ name: 'NVIDIA_API_KEY', value: 'a\nb' });
    const res = await b.call('POST', '/api/connections/key');
    expect(res.status).toBe(400);
    expect(res.json.error).toBe('A key is a single line.');
    for (const r of [a, b]) fs.rmSync(r.home, { recursive: true, force: true });
  });
});

describe("golaam-next's services (routes/services.mjs), not the old CLI", () => {
  function serviceRoutes(body, services, accounts = null) {
    const { spawn, calls } = makeSpawn(() => { throw new Error('the old CLI must not run'); });
    const api = createConnectionsRoutes({
      readBody: async () => JSON.stringify(body ?? {}),
      forgetKeyCaches: () => {}, connectionsScript: 'x', cwd: '.', spawn,
      keys: { store: null, rows: () => [], writable: () => new Set(), isChatKey: () => false, restartEngine: async () => {} },
      services,
      accounts,
    });
    const call = async (method, p) => { const res = response(); await api.handle({ method }, res, new URL(`http://x${p}`)); return res; };
    return { call, calls };
  }

  test("accounts (routes/accounts.mjs): their rows are listed, their sign-in steps go to them, not the old CLI", async () => {
    const seen = [];
    const services = { list: async () => ({ services: [], otherServices: [] }), signIn: async () => ({ ok: true }) };
    const accounts = {
      list: async () => [{ id: 'copilot', label: 'GitHub Copilot', connected: false }],
      signIn: async (id, step) => { seen.push([id, step]); return { ok: true, status: 'idle' }; },
    };
    const list = await serviceRoutes({}, services, accounts).call('GET', '/api/connections');
    expect(list.json.accounts).toEqual([{ id: 'copilot', label: 'GitHub Copilot', connected: false }]);
    const r = serviceRoutes({ account: 'copilot', step: 'start' }, services, accounts);
    expect((await r.call('POST', '/api/connections/signin')).json).toEqual({ ok: true, status: 'idle' });
    expect(r.calls).toHaveLength(0);
    expect(seen).toEqual([['copilot', 'start']]);
  });

  test('"Add a provider" goes to golaam-next\'s providers, not the old CLI, and OpenCode starts again to offer it', async () => {
    const seen = [];
    let restarts = 0;
    const { spawn, calls } = makeSpawn(() => { throw new Error('the old CLI must not run'); });
    const route = body => createConnectionsRoutes({
      readBody: async () => JSON.stringify(body),
      forgetKeyCaches: () => {}, connectionsScript: 'x', cwd: '.', spawn,
      keys: {
        store: null, rows: () => [], writable: () => new Set(), isChatKey: () => false,
        restartEngine: async () => { restarts++; },
        providers: {
          add: async b => { seen.push(['add', b.name]); return { ok: true, label: 'Fireworks', keySaved: true }; },
          remove: async name => { if (name === 'nope') throw new Error("No custom provider named 'nope' found."); seen.push(['remove', name]); return { ok: true, keyRemoved: true }; },
        },
      },
    });
    const post = async body => { const res = response(); await route(body).handle({ method: 'POST' }, res, new URL('http://x/api/connections/provider')); return res; };
    expect((await post({ action: 'add', name: 'fireworks', baseUrl: 'https://x/v1', model: 'm', apiKey: 'k' })).json).toEqual({ ok: true, label: 'Fireworks', keySaved: true });
    expect((await post({ action: 'delete', name: 'fireworks' })).json).toEqual({ ok: true, keyRemoved: true });
    const missing = await post({ action: 'delete', name: 'nope' });
    expect(missing.status).toBe(400);
    expect(missing.json.error).toBe("No custom provider named 'nope' found.");
    expect(seen).toEqual([['add', 'fireworks'], ['remove', 'fireworks']]);
    expect(restarts).toBe(2);
    expect(calls).toHaveLength(0);
  });

  test("ChatGPT Web's tools form goes to the accounts, the key in the body only", async () => {
    const seen = [];
    const accounts = { list: async () => [], signIn: async () => ({ ok: true }), chatgptWebTools: async (action, input) => { seen.push([action, input.tunnelId, input.key]); return action === 'connect' ? { ok: true, running: true } : { ok: false, error: 'unknown action' }; } };
    const services = { list: async () => ({ services: [], otherServices: [] }) };
    const r = await serviceRoutes({ action: 'connect', tunnelId: 'tunnel_a', key: 'sk-b' }, services, accounts).call('POST', '/api/connections/chatgpt-tools');
    expect(r.json).toEqual({ ok: true, running: true });
    expect((await serviceRoutes({ action: 'x' }, services, accounts).call('POST', '/api/connections/chatgpt-tools')).status).toBe(400);
    expect(seen).toEqual([['connect', 'tunnel_a', 'sk-b'], ['x', undefined, undefined]]);
  });

  test('Sign out goes to the accounts', async () => {
    const out = [];
    const accounts = { list: async () => [], signIn: async () => ({ ok: true }), signOut: async id => { out.push(id); return id === 'chatgpt-plan' ? { ok: true } : { ok: false, error: 'unknown account' }; } };
    const services = { list: async () => ({ services: [], otherServices: [] }) };
    expect((await serviceRoutes({ account: 'chatgpt-plan' }, services, accounts).call('POST', '/api/connections/signout')).json).toEqual({ ok: true });
    const bad = await serviceRoutes({ account: 'x' }, services, accounts).call('POST', '/api/connections/signout');
    expect(bad.status).toBe(400);
    expect(out).toEqual(['chatgpt-plan', 'x']);
  });

  test('the list carries the services; add, remove and sign-in go to them', async () => {
    const seen = [];
    const services = {
      list: async () => ({ services: [{ id: 'notion', added: true }], otherServices: [{ name: 'mine' }] }),
      add: async (id, client) => { seen.push(['add', id, client]); return { ok: true }; },
      addCustom: async (id, url) => { seen.push(['add-custom', id, url]); return { ok: true, needsSignIn: false }; },
      remove: async id => { seen.push(['remove', id]); return { ok: true }; },
      signIn: async (id, step) => { seen.push(['signin', id, step]); return { ok: true, status: 'waiting' }; },
    };
    const list = await serviceRoutes({}, services).call('GET', '/api/connections');
    expect(list.json.services).toEqual([{ id: 'notion', added: true }]);
    expect(list.json.otherServices).toEqual([{ name: 'mine' }]);
    await serviceRoutes({ id: 'gmail', action: 'add', clientId: ' id ', clientSecret: 's' }, services).call('POST', '/api/connections/service');
    await serviceRoutes({ id: 'mine', action: 'add-custom', url: 'https://x.example/mcp' }, services).call('POST', '/api/connections/service');
    await serviceRoutes({ id: 'mine', action: 'remove' }, services).call('POST', '/api/connections/service');
    const r = await serviceRoutes({ account: 'service:notion', step: 'check' }, services).call('POST', '/api/connections/signin');
    expect(r.json).toEqual({ ok: true, status: 'waiting' });
    expect(seen).toEqual([
      ['add', 'gmail', { clientId: 'id', clientSecret: 's' }],
      ['add-custom', 'mine', 'https://x.example/mcp'],
      ['remove', 'mine'],
      ['signin', 'notion', 'check'],
    ]);
  });

  test('a bad name or action is refused before anything runs', async () => {
    const { call, calls } = serviceRoutes({ id: '../etc', action: 'add' }, { list: async () => ({}) });
    expect((await call('POST', '/api/connections/service')).json).toEqual({ ok: false, error: 'unknown service or action' });
    expect(calls).toHaveLength(0);
  });
});

// Board E "Ready means it answers": Check now, and what it last found.
describe('Check now', () => {
  test('asks the checker (all, or one provider; the one picked), and reads back what it found', async () => {
    const runs = [];
    const check = { run: async o => { runs.push(o); return {}; }, read: () => ({ at: 5, results: { nvidia: { ok: true } } }) };
    const api = createConnectionsRoutes({ readBody: async () => '', forgetKeyCaches: () => {}, check });
    const res = response();
    expect(await api.handle({ method: 'POST' }, res, new URL('http://x/api/connections/check?picked=nvidia'))).toBe(true);
    expect(res.json).toEqual({ ok: true, at: 5, results: { nvidia: { ok: true } } });
    await api.handle({ method: 'POST' }, response(), new URL('http://x/api/connections/check?only=openrouter'));
    expect(runs).toEqual([{ picked: 'nvidia', only: '' }, { picked: '', only: 'openrouter' }]);
    const read = response();
    await api.handle({ method: 'GET' }, read, new URL('http://x/api/connections/checks'));
    expect(read.json).toEqual({ ok: true, at: 5, results: { nvidia: { ok: true } } });
    // A provider id is a word, nothing else.
    const bad = response();
    await api.handle({ method: 'POST' }, bad, new URL('http://x/api/connections/check?only=..%2Fx'));
    expect(bad.status).toBe(400);
  });
});
