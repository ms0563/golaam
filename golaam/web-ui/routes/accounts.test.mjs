import { afterAll, describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ACCOUNTS, codeIn, createAccounts } from './accounts.mjs';

// Hermetic: a throwaway home and a fake OpenCode (its provider routes);
// GitHub and OpenAI are never reached.
const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'gn-acc-'));
afterAll(() => fs.rmSync(ROOT, { recursive: true, force: true }));
let n = 0;
function setup({ connected = [], methods, authorize, callback, home = path.join(ROOT, String(++n)) } = {}) {
  const calls = [];
  let restarts = 0;
  let finish = null;
  const engine = {
    restart: async () => { restarts++; },
    request: async (route, opts = {}) => {
      calls.push({ route, method: opts.method ?? 'GET', body: opts.body, directory: opts.directory });
      if (route === '/provider') return { all: [], default: {}, connected };
      if (route === '/provider/auth') return methods ?? {
        'github-copilot': [{ type: 'oauth', label: 'Something else' }, { type: 'oauth', label: 'Login with GitHub Copilot' }],
        openai: [{ type: 'oauth', label: 'ChatGPT Pro/Plus (browser)' }, { type: 'oauth', label: 'ChatGPT Pro/Plus (headless)' }, { type: 'api', label: 'Manually enter API Key' }],
      };
      if (route.startsWith('/auth/')) return true;
      if (route.endsWith('/oauth/authorize')) return authorize ? authorize() : { url: 'https://github.com/login/device', instructions: 'Enter code: AB12-CD34', method: 'auto' };
      if (route.endsWith('/oauth/callback')) return callback ? callback() : new Promise((resolve, reject) => { finish = { resolve, reject }; });
      throw new Error(`unexpected ${route}`);
    },
  };
  const accounts = createAccounts({ engine, home, directory: () => 'C:/work' });
  return { accounts, calls, home, restarts: () => restarts, finish: () => finish };
}
const settle = () => new Promise(r => setTimeout(r, 10));

describe('the rows', () => {
  test("ChatGPT, then GitHub Copilot, in the old rows' words; Copilot is signed in when OpenCode can use it", async () => {
    expect(await setup().accounts.list()).toEqual([
      { id: 'chatgpt-plan', label: 'ChatGPT', connected: false, detail: 'not signed in', provider: 'openai', signIn: 'code', codeFrom: 'OpenAI' },
      { id: 'copilot', label: 'GitHub Copilot', connected: false, detail: 'not signed in', provider: 'github-copilot', signIn: 'code', codeFrom: 'GitHub' },
    ]);
    expect((await setup({ connected: ['github-copilot'] }).accounts.list())[1]).toMatchObject({ connected: true, detail: 'signed in' });
  });

  test('an OpenAI key alone is not a ChatGPT sign-in (both are "openai" to OpenCode)', async () => {
    const row = (await setup({ connected: ['openai'] }).accounts.list())[0];
    expect(row).toMatchObject({ id: 'chatgpt-plan', connected: false, detail: 'not signed in' });
    expect(row.signOut).toBeUndefined();
  });

  test('OpenCode not answering is no rows signed in, not an error', async () => {
    const engine = { request: async () => { throw new Error('down'); } };
    expect((await createAccounts({ engine, home: path.join(ROOT, 'down') }).list()).every(r => !r.connected)).toBe(true);
  });
});

describe('signing in to GitHub Copilot', () => {
  test("start: OpenCode's method is found by its name, and the page gets the code and where to enter it", async () => {
    const s = setup();
    const started = await s.accounts.signIn('copilot', 'start');
    expect(started).toEqual({ ok: true, verificationUri: 'https://github.com/login/device', userCode: 'AB12-CD34' });
    const authorize = s.calls.find(c => c.route === '/provider/github-copilot/oauth/authorize');
    expect(authorize).toMatchObject({ method: 'POST', body: { method: 1, inputs: { deploymentType: 'github.com' } }, directory: 'C:/work' });
    expect(s.calls.find(c => c.route === '/provider/github-copilot/oauth/callback').body).toEqual({ method: 1 });
    expect((await s.accounts.signIn('copilot', 'check')).status).toBe('waiting');
  });

  test('done: the engine restarts so the models reach the Provider menu, then the page is told', async () => {
    const s = setup();
    await s.accounts.signIn('copilot', 'start');
    s.finish().resolve(true);
    await settle();
    expect(s.restarts()).toBe(1);
    expect(await s.accounts.signIn('copilot', 'check')).toEqual({ ok: true, status: 'done', message: 'Signed in to GitHub Copilot. Choose it in the Provider menu at the top.' });
  });

  test('a code that expired, or a refusal, says so and asks for a new code', async () => {
    const s = setup();
    await s.accounts.signIn('copilot', 'start');
    s.finish().reject(new Error('OpenCode POST ... answered 400'));
    await settle();
    expect(s.restarts()).toBe(0);
    const check = await s.accounts.signIn('copilot', 'check');
    expect(check.status).toBe('failed');
    expect(check.message).toContain('Press Sign in for a new code');
  });

  test('cancel: the page stops waiting; a sign-in that lands later changes nothing', async () => {
    const s = setup();
    await s.accounts.signIn('copilot', 'start');
    expect(await s.accounts.signIn('copilot', 'cancel')).toEqual({ ok: true });
    s.finish().resolve(true);
    await settle();
    expect(s.restarts()).toBe(0);
    expect((await s.accounts.signIn('copilot', 'check')).status).toBe('idle');
  });

  test('no method, no code, or OpenCode down: a plain error, and nothing waits', async () => {
    expect((await setup({ methods: {} }).accounts.signIn('copilot', 'start')).error).toContain('Golaam has no sign-in for GitHub Copilot right now.');
    expect((await setup({ authorize: () => ({ url: 'https://x', instructions: 'Done' }) }).accounts.signIn('copilot', 'start')).error).toContain('sent no sign-in code');
    const down = setup({ authorize: () => { throw new Error('boom'); } });
    expect((await down.accounts.signIn('copilot', 'start')).error).toContain('did not answer');
    expect((await down.accounts.signIn('copilot', 'check')).status).toBe('idle');
  });

  test('an unknown account or step is refused', async () => {
    expect((await setup().accounts.signIn('chatgpt', 'start')).ok).toBe(false); // the old ChatGPT Web is not here
    expect((await setup().accounts.signIn('copilot', 'nope')).ok).toBe(false);
  });
});

describe("signing in to ChatGPT (Plus/Pro, OpenAI's own sign-in)", () => {
  test('the code method, not the browser one; no inputs', async () => {
    const s = setup({ authorize: () => ({ url: 'https://auth.openai.com/codex/device', instructions: 'Enter code: QWER-TYUI', method: 'auto' }) });
    expect(await s.accounts.signIn('chatgpt-plan', 'start')).toEqual({ ok: true, verificationUri: 'https://auth.openai.com/codex/device', userCode: 'QWER-TYUI' });
    expect(s.calls.find(c => c.route === '/provider/openai/oauth/authorize').body).toEqual({ method: 1 });
  });

  test('done: remembered as signed in here, so the row says so; the page is told where to choose it', async () => {
    const s = setup({ connected: ['openai'] });
    await s.accounts.signIn('chatgpt-plan', 'start');
    s.finish().resolve(true);
    // Until the engine restarted: a fixed 10 ms was not always enough under load (found 2026-10-23).
    for (let i = 0; i < 200 && s.restarts() < 1; i++) await settle();
    expect(s.restarts()).toBe(1);
    expect((await s.accounts.signIn('chatgpt-plan', 'check')).message).toContain('Choose OpenAI in the Provider menu');
    expect((await s.accounts.list())[0]).toMatchObject({ connected: true, detail: 'signed in · OpenAI chats use your ChatGPT plan, not an API key', signOut: true });
  });

  test('sign out: OpenCode forgets it, the row forgets it, the engine restarts', async () => {
    const s = setup({ connected: ['openai'] });
    await s.accounts.signIn('chatgpt-plan', 'start');
    s.finish().resolve(true);
    await settle();
    expect(await s.accounts.signOut('chatgpt-plan')).toEqual({ ok: true });
    expect(s.calls.find(c => c.route === '/auth/openai')).toMatchObject({ method: 'DELETE' });
    expect(s.restarts()).toBe(2);
    expect((await s.accounts.list())[0].connected).toBe(false);
    expect(JSON.parse(fs.readFileSync(path.join(s.home, 'accounts.json'), 'utf8'))).toEqual({ signedIn: {} });
  });

  test('only accounts with a Sign out can be signed out', async () => {
    expect((await setup().accounts.signOut('copilot')).ok).toBe(false);
    expect((await setup().accounts.signOut('../x')).ok).toBe(false);
  });
});

describe('ChatGPT Web (chatgpt.com in golaam-next\'s own browser)', () => {
  function web(state) {
    const runs = [];
    const chatgptWeb = { run: async args => { runs.push(args); return args[0] === 'state' ? state : { ok: true, step: args[0] }; } };
    return { runs, chatgptWeb };
  }

  test('its row comes after ChatGPT, in the old words: the models, tools off until its connector', async () => {
    const off = web({ ok: true, signedIn: false, models: [] });
    const rows = await createAccounts({ engine: { request: async () => ({ connected: [] }) }, home: path.join(ROOT, 'web1'), chatgptWeb: off.chatgptWeb }).list();
    expect(rows.map(r => r.id)).toEqual(['chatgpt-plan', 'chatgpt', 'copilot']);
    expect(rows[1]).toEqual({ id: 'chatgpt', label: 'ChatGPT Web', connected: false, detail: 'not signed in', provider: 'chatgptweb' });
    const on = web({ ok: true, signedIn: true, models: ['luna', 'think'] });
    const signed = await createAccounts({ engine: { request: async () => ({ connected: [] }) }, home: path.join(ROOT, 'web2'), chatgptWeb: on.chatgptWeb }).list();
    expect(signed[1]).toMatchObject({ connected: true, detail: 'luna, think · tools off' });
  });

  test("its sign-in steps go to the browser's (open, check, cancel), as the page's ChatGPT panel asks", async () => {
    const w = web({ ok: true, signedIn: false });
    const accounts = createAccounts({ engine: { request: async () => ({}) }, home: path.join(ROOT, 'web3'), chatgptWeb: w.chatgptWeb });
    expect(await accounts.signIn('chatgpt', 'start')).toEqual({ ok: true, step: 'open' });
    await accounts.signIn('chatgpt', 'check');
    await accounts.signIn('chatgpt', 'cancel');
    expect(w.runs).toEqual([['open'], ['check'], ['cancel']]);
  });

  test("a sign-in that lands restarts OpenCode, so ChatGPT Web's models reach the Provider menu", async () => {
    let restarts = 0;
    let signedIn = false;
    const chatgptWeb = { run: async () => ({ ok: true, signedIn }), restartEngine: async () => { restarts++; } };
    const accounts = createAccounts({ engine: { request: async () => ({}) }, home: path.join(ROOT, 'web4'), chatgptWeb });
    await accounts.signIn('chatgpt', 'check');
    expect(restarts).toBe(0);
    signedIn = true;
    expect((await accounts.signIn('chatgpt', 'check')).signedIn).toBe(true);
    expect(restarts).toBe(1);
    expect((await accounts.signIn('chatgpt', 'nope')).ok).toBe(false);
  });

  test("its tools: the row says on or off, and carries what the page's tools form needs", async () => {
    const answers = { state: { ok: true, signedIn: true, models: ['medium'] }, 'tools-state': { ok: true, connector: 'Golaam Next', set: true, toolsEnabled: true, connectorSeenAt: 5 } };
    const chatgptWeb = { run: async args => answers[args[0]] };
    const row = (await createAccounts({ engine: { request: async () => ({ connected: [] }) }, home: path.join(ROOT, 'web5'), chatgptWeb }).list())[1];
    expect(row).toMatchObject({ detail: 'medium · tools on', tools: { set: true, on: true, connector: 'Golaam Next', connectorSeenAt: 5 } });
    answers['tools-state'] = { ok: true, connector: 'Golaam Next', set: false, toolsEnabled: false, connectorSeenAt: null };
    const off = (await createAccounts({ engine: { request: async () => ({ connected: [] }) }, home: path.join(ROOT, 'web6'), chatgptWeb }).list())[1];
    expect(off).toMatchObject({ detail: 'medium · tools off', tools: { set: false, on: false } });
  });

  test('connecting the tools hands the key to the helper on stdin (the long runner); on, off and remove go as they are', async () => {
    const seen = [];
    const chatgptWeb = {
      run: async (args, stdin) => { seen.push(['run', args, stdin]); return { ok: true }; },
      runLong: async (args, stdin) => { seen.push(['long', args, stdin]); return { ok: true, running: true }; },
    };
    const accounts = createAccounts({ engine: { request: async () => ({}) }, home: path.join(ROOT, 'web7'), chatgptWeb });
    expect(await accounts.chatgptWebTools('connect', { tunnelId: 'tunnel_x', key: 'sk-secret' })).toEqual({ ok: true, running: true });
    await accounts.chatgptWebTools('off');
    await accounts.chatgptWebTools('on');
    await accounts.chatgptWebTools('remove');
    await accounts.chatgptWebTools('state');
    expect((await accounts.chatgptWebTools('format-disk')).ok).toBe(false);
    expect(seen).toEqual([
      ['long', ['tools-connect'], { tunnelId: 'tunnel_x', key: 'sk-secret' }],
      ['run', ['tools-off'], undefined],
      ['run', ['tools-on'], undefined],
      ['run', ['tools-remove'], undefined],
      ['run', ['tools-state'], undefined],
    ]);
  });

  test('without the browser helper there is no ChatGPT Web row', async () => {
    expect((await setup().accounts.list()).map(r => r.id)).toEqual(['chatgpt-plan', 'copilot']);
  });
});

test('the code is read from OpenCode\'s instructions', () => {
  expect(codeIn('Enter code: WXYZ-9876')).toBe('WXYZ-9876');
  expect(codeIn('Complete authorization in your browser.')).toBeNull();
  expect(ACCOUNTS.map(a => a.id)).toEqual(['chatgpt-plan', 'copilot']);
});

describe('local models (Ollama)', () => {
  test('the row comes last, and says whether OpenCode offers its models yet', async () => {
    const engine = connected => ({ request: async () => ({ connected }) });
    const rows = await createAccounts({ engine: engine(['ollama']), home: path.join(ROOT, 'ollama1'), localModels: async () => ['qwen2.5:7b'], localComputer: async () => 'GeForce GTX 1060 · 6 GB' }).list();
    expect(rows.at(-1)).toEqual({ id: 'local', kind: 'local', label: 'Local models (Ollama)', connected: true, detail: '1 installed · GeForce GTX 1060 · 6 GB', provider: 'ollama' });
    const later = await createAccounts({ engine: engine([]), home: path.join(ROOT, 'ollama2'), localModels: async () => ['qwen2.5:7b'] }).list();
    expect(later.at(-1).detail).toBe('1 installed · start Golaam again to offer them');
    const none = await createAccounts({ engine: engine([]), home: path.join(ROOT, 'ollama3') }).list();
    expect(none.some(r => r.id === 'local')).toBe(false);
  });
});
