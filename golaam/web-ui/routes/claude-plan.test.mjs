import { afterAll, describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  CLAUDE_PLAN_ID, claudePlanConfig, claudePlanEnv, cleanToken, createClaudeLimits, createClaudePlanRoutes, createClaudePlanStore, tokenIn,
} from './claude-plan.mjs';
import { configContent, golaamPlugins } from './opencode.mjs';
import { createMemoryStore } from '../../memory/store.mjs';
import { runMemoryTool } from '../../plugins/memory.mjs';

// Hermetic: a temporary home of its own, deleted at the end; no network.
const HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'gn-cp-'));
afterAll(() => fs.rmSync(HOME, { recursive: true, force: true }));

const TOKEN = 'sk-ant-oat01-' + 'x'.repeat(40);
const args = { repoRoot: 'C:/golaam-next', url: 'http://127.0.0.1:3747', token: 'tok', claudeHome: 'C:/home/.golaam-next/claude' };

describe('the token', () => {
  test('one word as claude setup-token prints it; anything else is refused', () => {
    expect(cleanToken(`  ${TOKEN}\n`)).toBe(TOKEN);
    expect(cleanToken('')).toBeNull();
    expect(cleanToken('short')).toBeNull();
    expect(cleanToken(`${TOKEN} ${TOKEN}`)).toBeNull();
    expect(cleanToken(`${TOKEN}\nmore`)).toBeNull();
    expect(cleanToken(42)).toBeNull();
  });

  test('read from the file the proof used (comments and all)', () => {
    expect(tokenIn(`# a comment\nCLAUDE_CODE_OAUTH_TOKEN=${TOKEN}\n`)).toBe(TOKEN);
    expect(tokenIn('# nothing yet\nCLAUDE_CODE_OAUTH_TOKEN=\n')).toBeNull();
    expect(tokenIn('')).toBeNull();
  });

  test('saved in Golaam\'s own home, read back, removed', async () => {
    const store = createClaudePlanStore({ configHome: path.join(HOME, 'store') });
    expect(await store.token()).toBeNull();
    await store.save(TOKEN);
    expect(store.file).toBe(path.join(HOME, 'store', 'claude-plan.env'));
    expect(await store.token()).toBe(TOKEN);
    await store.remove();
    expect(await store.token()).toBeNull();
    await store.remove(); // removing twice is fine
  });
});

describe("Claude on the user's own plan is off without a token", () => {
  test('no token, no provider', () => {
    expect(claudePlanConfig({ ...args, planToken: null })).toEqual({});
  });

  test("with one, OpenCode is told where Golaam's provider is, and how to reach this server", () => {
    const cfg = claudePlanConfig({ ...args, planToken: TOKEN });
    const p = cfg.provider[CLAUDE_PLAN_ID];
    expect(p.name).toBe('Claude (your plan)');
    expect(p.npm.startsWith('file:///')).toBe(true);
    expect(p.npm.endsWith('/golaam/providers/claude-plan/index.mjs')).toBe(true);
    expect(p.options).toEqual({ golaamUrl: args.url, golaamToken: 'tok', claudeHome: args.claudeHome });
    expect(Object.keys(p.models)).toEqual(['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-4-5']);
    // A small model, so OpenCode titles a new chat with Haiku, not a second Opus call.
    expect(p.models['claude-haiku-4-5'].family).toBe('claude-haiku');
    expect(p.models['claude-opus-5-5'].cost).toEqual({ input: 0, output: 0 });
    // The token is never written into the config.
    expect(JSON.stringify(cfg)).not.toContain(TOKEN);
  });

  test("the token reaches OpenCode by its env; without one, a stray shell token is taken out", () => {
    expect(claudePlanEnv(TOKEN)).toEqual({ CLAUDE_CODE_OAUTH_TOKEN: TOKEN });
    const off = claudePlanEnv(null);
    expect('CLAUDE_CODE_OAUTH_TOKEN' in off).toBe(true);
    expect(off.CLAUDE_CODE_OAUTH_TOKEN).toBeUndefined();
  });

  test("it joins Golaam's OpenCode config without disturbing the rest", () => {
    const merged = JSON.parse(configContent(JSON.stringify({ provider: { other: { name: 'x' } } }), claudePlanConfig({ ...args, planToken: TOKEN })));
    expect(Object.keys(merged.provider).sort()).toEqual(['claude-plan', 'other']);
    expect(merged.permission['*']).toBe('ask');
    expect(JSON.parse(configContent(undefined, {})).provider).toBeUndefined();
  });

  test("Golaam's memory plugin is in the config, by file, with golaam-next's home", () => {
    const merged = JSON.parse(configContent(JSON.stringify({ plugin: ['their-plugin'] }), golaamPlugins({ repoRoot: 'C:/golaam-next', home: 'C:/h/.golaam-next' })));
    expect(merged.plugin[0]).toBe('their-plugin');
    expect(merged.plugin[1][0].startsWith('file:///')).toBe(true);
    expect(merged.plugin[1][0].endsWith('/golaam/plugins/memory.mjs')).toBe(true);
    expect(merged.plugin[1][1]).toEqual({ home: 'C:/h/.golaam-next' });
    // MakePicture, MakeVideo, MakeSpeech.
    expect(merged.plugin[2].endsWith('/golaam/plugins/media.mjs')).toBe(true);
    // Mail (board "Mail at the desk"), with the home its mailbox is set in.
    const mail = merged.plugin.find(p => Array.isArray(p) && p[0].endsWith('/golaam/plugins/mail.mjs'));
    expect(mail?.[1]).toEqual({ home: 'C:/h/.golaam-next' });
    // What a run nobody watches did (board 5.1), with the home whose memory it may change.
    const trail = merged.plugin.find(p => Array.isArray(p) && p[0].endsWith('/golaam/plugins/trail.mjs'));
    expect(trail?.[1]).toEqual({ home: 'C:/h/.golaam-next' });
    expect(JSON.parse(configContent(undefined, {})).plugin).toBeUndefined();
  });

  // Board "Batch 1, drawn", A: /context measures the instructions as sent, after every other plugin added its part.
  test("the context meter is the last plugin, with golaam-next's home (with and without the server's address)", () => {
    for (const ours of [golaamPlugins({ repoRoot: 'C:/golaam-next', home: 'C:/h/.golaam-next' }), golaamPlugins({ repoRoot: 'C:/golaam-next', home: 'C:/h/.golaam-next', url: 'http://x', token: 't', keySecret: 's' })]) {
      const last = ours.plugin.at(-1);
      expect(last[0].endsWith('/golaam/plugins/context-meter.mjs')).toBe(true);
      expect(last[1]).toEqual({ home: 'C:/h/.golaam-next' });
    }
  });

  // Security review M2: the keys plugin keeps your keys out of the commands the AI runs, in every engine
  // Golaam starts: the server's (with the key secret: a key per request too) and a background task's (none).
  test('the keys plugin is in every engine, with the home its key file is in', () => {
    const keysOf = ours => ours.plugin.find(p => Array.isArray(p) && p[0].endsWith('/golaam/plugins/keys.mjs'))?.[1];
    expect(keysOf(golaamPlugins({ repoRoot: 'C:/golaam-next', home: 'C:/h/.golaam-next', url: 'http://x' }))).toEqual({ home: 'C:/h/.golaam-next' });
    expect(keysOf(golaamPlugins({ repoRoot: 'C:/golaam-next', home: 'C:/h/.golaam-next', url: 'http://x', token: 't', keySecret: 's' }))).toEqual({ home: 'C:/h/.golaam-next', url: 'http://x', secret: 's' });
  });

  test("Golaam's skills folder (the sectors: /reach and the rest) joins the user's own", () => {
    const ours = golaamPlugins({ repoRoot: 'C:/golaam-next', home: 'C:/h/.golaam-next' });
    expect(ours.plugin.some(p => typeof p === 'string' && p.endsWith('/golaam/plugins/reach.mjs'))).toBe(true);
    const merged = JSON.parse(configContent(JSON.stringify({ skills: { paths: ['C:/mine'], urls: ['https://x'] } }), ours));
    expect(merged.skills.paths.map(p => p.replace(/\\/g, '/'))).toEqual(['C:/mine', 'C:/golaam-next/golaam/skills']);
    expect(merged.skills.urls).toEqual(['https://x']);
    expect(JSON.parse(configContent(undefined, {})).skills).toBeUndefined();
  });

  test("Studio's workspace and the user's own attachments take no 'files outside this folder' question; the rest of the home still does", () => {
    const ours = golaamPlugins({ repoRoot: 'C:/golaam-next', home: 'C:/h/.golaam-next' });
    const merged = JSON.parse(configContent(JSON.stringify({ permission: { external_directory: 'ask', bash: 'ask' } }), ours));
    const rules = Object.entries(merged.permission.external_directory).map(([k, v]) => [k.replace(/\\/g, '/'), v]);
    // The env's own rule first, the exemption after it (OpenCode: the last match wins).
    expect(rules).toEqual([['*', 'ask'], ['C:/h/.golaam-next/studio/*', 'allow'], ['C:/h/.golaam-next/job-search/*', 'allow'], ['C:/h/.golaam-next/attachments/*', 'allow']]);
    expect(merged.permission.bash).toBe('ask');
    const asObject = JSON.parse(configContent(JSON.stringify({ permission: { external_directory: { 'D:/x/*': 'allow' } } }), ours));
    expect(Object.keys(asObject.permission.external_directory).map(k => k.replace(/\\/g, '/'))).toEqual(['D:/x/*', 'C:/h/.golaam-next/studio/*', 'C:/h/.golaam-next/job-search/*', 'C:/h/.golaam-next/attachments/*']);
  });
});

function caller({ engine = {}, store, services, signIn }) {
  return (method, route, body) => {
    const routes = createClaudePlanRoutes({ engine, store, services, signIn, readJson: async () => body });
    let status = 0;
    let out = '';
    const res = { writeHead: s => { status = s; }, end: s => { out = s; } };
    return routes.handle({ method }, res, new URL(`http://x${route}`)).then(handled => ({ handled, status, body: out ? JSON.parse(out) : null }));
  };
}

describe("Settings' row (board frames A-C)", () => {
  test('save turns it on and restarts the engine; remove turns it off; the token is never sent back', async () => {
    const store = createClaudePlanStore({ configHome: path.join(HOME, 'routes') });
    let restarts = 0;
    const call = caller({ engine: { restart: async () => { restarts++; } }, store });
    expect((await call('GET', '/api/claude-plan')).body).toEqual({ connected: false });
    const saved = await call('POST', '/api/claude-plan', { token: TOKEN });
    expect(saved).toEqual({ handled: true, status: 200, body: { connected: true } });
    expect(await store.token()).toBe(TOKEN);
    expect(restarts).toBe(1);
    const status = await call('GET', '/api/claude-plan');
    expect(status.body).toEqual({ connected: true });
    expect(JSON.stringify(status.body)).not.toContain(TOKEN);
    expect((await call('DELETE', '/api/claude-plan')).body).toEqual({ connected: false });
    expect(await store.token()).toBeNull();
    expect(restarts).toBe(2);
  });

  test("the plan's limits are kept (across a restart), and Remove deletes them with the token", async () => {
    const configHome = path.join(HOME, 'limits');
    const limits = createClaudeLimits({ configHome, now: () => 42 });
    const store = createClaudePlanStore({ configHome });
    await store.save(TOKEN);
    const routes = createClaudePlanRoutes({ engine: { restart: async () => {} }, store, limits, readJson: async () => ({ info: { utilization: 0.9, rateLimitType: 'five_hour' } }) });
    const res = { writeHead() {}, end() {} };
    await routes.handle({ method: 'POST' }, res, new URL('http://x/api/engine/claude/limits'));
    expect(await createClaudeLimits({ configHome }).latest()).toEqual({ info: { utilization: 0.9, rateLimitType: 'five_hour' }, at: 42 });
    await routes.handle({ method: 'DELETE' }, res, new URL('http://x/api/claude-plan'));
    expect(await createClaudeLimits({ configHome }).latest()).toBeNull();
  });

  test('a paste that is not a token is refused, and nothing is saved or restarted', async () => {
    const store = createClaudePlanStore({ configHome: path.join(HOME, 'bad') });
    let restarts = 0;
    const call = caller({ engine: { restart: async () => { restarts++; } }, store });
    const r = await call('POST', '/api/claude-plan', { token: 'hello world' });
    expect(r.status).toBe(400);
    expect(r.body.error).toContain('claude setup-token');
    expect(await store.token()).toBeNull();
    expect(restarts).toBe(0);
  });

  test('a failed restart still saves (the next start picks it up)', async () => {
    const store = createClaudePlanStore({ configHome: path.join(HOME, 'restartfail') });
    const call = caller({ engine: { restart: async () => { throw new Error('busy'); } }, store });
    expect((await call('POST', '/api/claude-plan', { token: TOKEN })).body).toEqual({ connected: true });
    expect(await store.token()).toBe(TOKEN);
  });
});

describe('Sign in, with no terminal (board 2026-12-04)', () => {
  function fakeSignIn() {
    const seen = [];
    return {
      seen,
      start: async () => { seen.push('start'); return { status: 'waiting' }; },
      status: () => { seen.push('status'); return { status: 'waiting', url: 'https://claude.com/cai/oauth/authorize?x=1' }; },
      code: async value => { seen.push(['code', value]); return { status: 'checking' }; },
      cancel: () => { seen.push('cancel'); },
    };
  }

  test('start, status, the one box and Cancel each reach the sign-in', async () => {
    const signIn = fakeSignIn();
    const call = caller({ store: createClaudePlanStore({ configHome: path.join(HOME, 'si') }), signIn });
    expect(await call('POST', '/api/claude-plan/sign-in')).toEqual({ handled: true, status: 200, body: { status: 'waiting' } });
    expect((await call('GET', '/api/claude-plan/sign-in')).body).toEqual({ status: 'waiting', url: 'https://claude.com/cai/oauth/authorize?x=1' });
    expect((await call('POST', '/api/claude-plan/sign-in/code', { code: 'abc#def' })).body).toEqual({ status: 'checking' });
    expect((await call('DELETE', '/api/claude-plan/sign-in')).body).toEqual({ status: 'idle' });
    expect(signIn.seen).toEqual(['start', 'status', ['code', 'abc#def'], 'cancel']);
  });

  test('without a sign-in wired in, the routes say so instead of hanging', async () => {
    const call = caller({ store: createClaudePlanStore({ configHome: path.join(HOME, 'si2') }) });
    const r = await call('POST', '/api/claude-plan/sign-in');
    expect(r.status).toBe(503);
    expect(r.body.error).toContain('setup-token');
  });
});

describe('the two questions its provider asks', () => {
  const store = createClaudePlanStore({ configHome: path.join(HOME, 'q') });

  test('what mode is the chat in, and where does it work', async () => {
    const engine = { chatFor: async id => (id === 'ses_1' ? { chatId: 'c1', mode: 'plan', cwd: 'C:/demo' } : null) };
    const call = caller({ engine, store });
    expect((await call('POST', '/api/engine/claude/turn', { sessionID: 'ses_1' })).body).toEqual({ mode: 'plan', cwd: 'C:/demo', memory: '', mcp: [] });
    expect((await call('POST', '/api/engine/claude/turn', { sessionID: 'nope' })).body).toEqual({ mode: null, cwd: null, memory: '', mcp: [] });
  });

  test("a chat the page does not own (the Golaam terminal's) works in ITS folder, never the engine's own; still Never ask", async () => {
    // Seen 2026-10-07: a terminal chat started in the user's home folder answered "I'm set up in packages/opencode".
    const engine = {
      chatFor: async () => null,
      request: async route => (route === '/session/ses_term' ? { id: 'ses_term', directory: 'C:/Users/me' } : null),
    };
    const body = (await caller({ engine, store })('POST', '/api/engine/claude/turn', { sessionID: 'ses_term' })).body;
    expect(body).toMatchObject({ mode: null, cwd: 'C:/Users/me' });
    expect((await caller({ engine, store })('POST', '/api/engine/claude/turn', { sessionID: 'ses_gone' })).body).toEqual({ mode: null, cwd: null, memory: '', mcp: [] });
    // Its memory tool works there too, as on every other provider in the terminal.
    const seen = [];
    const routes = createClaudePlanRoutes({ engine, store, memory: {}, runMemoryTool: async (_m, _b, cwd) => { seen.push(cwd); return 'ok'; }, readJson: async () => ({ sessionID: 'ses_term', action: 'list' }) });
    let out = '';
    await routes.handle({ method: 'POST' }, { writeHead() {}, end: s => { out = s; } }, new URL('http://x/api/engine/claude/memory'));
    expect([JSON.parse(out).output, seen]).toEqual(['ok', ['C:/Users/me']]);
  });

  test("the chat's Plugins services that Claude can reach go with the answer", async () => {
    const engine = { chatFor: async () => ({ chatId: 'c1', mode: 'default', cwd: 'C:/demo' }) };
    const services = { forClaude: async () => [{ name: 'wiki', url: 'https://wiki.example/mcp' }] };
    expect((await caller({ engine, store, services })('POST', '/api/engine/claude/turn', { sessionID: 'ses_1' })).body.mcp).toEqual([{ name: 'wiki', url: 'https://wiki.example/mcp' }]);
    const broken = { forClaude: async () => { throw new Error('down'); } };
    expect((await caller({ engine, store, services: broken })('POST', '/api/engine/claude/turn', { sessionID: 'ses_1' })).body.mcp).toEqual([]);
  });

  test('ask the user: the card the engine shows, or no', async () => {
    const seen = [];
    const call = caller({ engine: { askFor: async (id, card) => { seen.push({ id, card }); return { behavior: 'allow' }; } }, store });
    const r = await call('POST', '/api/engine/claude/ask', { sessionID: 'ses_1', toolName: 'Bash', input: { command: 'ls' }, toolUseId: 'tu' });
    expect(r.body).toEqual({ behavior: 'allow' });
    expect(seen[0]).toEqual({ id: 'ses_1', card: { toolName: 'Bash', input: { command: 'ls' }, toolUseId: 'tu' } });
    const broken = caller({ engine: { askFor: async () => { throw new Error('x'); } }, store });
    expect((await broken('POST', '/api/engine/claude/ask', { sessionID: 'ses_1' })).body.behavior).toBe('deny');
    expect((await call('POST', '/api/engine/claude/ask', {})).body.behavior).toBe('deny');
  });

  test("Claude gets the chat's memory snapshot, taken once per chat", async () => {
    const memory = createMemoryStore({ home: path.join(HOME, 'mem1') });
    await memory.remember({ text: 'Name is Sam.' });
    const engine = { chatFor: async () => ({ chatId: 'c1', mode: 'default', cwd: path.join(HOME, 'proj') }) };
    let session = 'ses_1';
    const routes = createClaudePlanRoutes({ engine, store, memory, runMemoryTool, readJson: async () => ({ sessionID: session }) });
    const turn = () => { let out = ''; return routes.handle({ method: 'POST' }, { writeHead() {}, end: s => { out = s; } }, new URL('http://x/api/engine/claude/turn')).then(() => JSON.parse(out)); };
    const before = (await turn()).memory;
    expect(before).toContain('- Name is Sam.');
    // A fact saved mid-chat: this chat keeps its snapshot; the next chat sees it.
    await memory.remember({ text: 'Likes green tea.' });
    expect((await turn()).memory).toBe(before);
    session = 'ses_2';
    expect((await turn()).memory).toContain('- Likes green tea.');
  });

  test("Claude's memory tool runs the same tool code, for the chat's folder", async () => {
    const memory = createMemoryStore({ home: path.join(HOME, 'mem2') });
    const folder = path.join(HOME, 'proj2');
    const engine = { chatFor: async id => (id === 'ses_1' ? { chatId: 'c1', mode: 'default', cwd: folder } : null) };
    const run = body => {
      const routes = createClaudePlanRoutes({ engine, store, memory, runMemoryTool, readJson: async () => body });
      let out = '';
      return routes.handle({ method: 'POST' }, { writeHead() {}, end: s => { out = s; } }, new URL('http://x/api/engine/claude/memory')).then(() => JSON.parse(out));
    };
    expect((await run({ sessionID: 'ses_1', action: 'remember', about: 'folder', text: 'Uses pnpm.' })).output).toBe('Remembered: Uses pnpm.');
    expect((await memory.list(folder)).work.notes.map(n => n.text)).toEqual(['Uses pnpm.']);
    expect((await run({ sessionID: 'nope', action: 'remember', about: 'user', text: 'x' })).output).toContain('not available');
    // Board 5.4: a skill is checked, then kept only after the provider asked the user (providers/claude-plan memoryTool).
    const skill = { title: 'Cover letters', when: 'when writing one', text: 'Short.' };
    expect((await run({ sessionID: 'ses_1', action: 'learn_check', ...skill })).check).toMatchObject({ ok: true, skill: { name: 'cover-letters' } });
    expect((await memory.list()).ways.skills).toEqual([]);
    expect(await run({ sessionID: 'ses_1', action: 'learn_keep', ...skill })).toEqual({ ok: true, output: 'Learned: Cover letters' });
    expect((await memory.list()).ways.skills.map(s => s.title)).toEqual(['Cover letters']);
    // The tool's own learn, with nobody to ask on this road: nothing kept.
    expect((await run({ sessionID: 'ses_1', action: 'learn', ...skill, title: 'Summaries' })).output).toBe('Not kept: nobody could say yes to it here.');
  });

  test('other paths are not its own', async () => {
    expect((await caller({ store })('POST', '/api/engine/other', {})).handled).toBe(false);
  });
});

describe('off the record, for Claude on the plan (board "One Golaam", step 3)', () => {
  test('no memory in, none saved, nothing lasting started; the provider is told', async () => {
    const memory = createMemoryStore({ home: path.join(HOME, 'mem-off') });
    await memory.remember({ text: 'Name is Sam.' });
    const store = createClaudePlanStore({ configHome: path.join(HOME, 'off') });
    const engine = {
      chatFor: async () => ({ chatId: 'c1', mode: 'default', cwd: path.join(HOME, 'proj') }),
      isOffRecord: async id => id === 'ses_off',
    };
    const started = [];
    const post = async (route, body) => {
      const routes = createClaudePlanRoutes({ engine, store, memory, runMemoryTool, runTool: async p => { started.push(p); return { message: 'Started.' }; }, messageBot: async () => 'sent', readJson: async () => body });
      let out = '';
      await routes.handle({ method: 'POST' }, { writeHead() {}, end: s => { out = s; } }, new URL(`http://x${route}`));
      return JSON.parse(out);
    };
    const turn = await post('/api/engine/claude/turn', { sessionID: 'ses_off' });
    expect(turn).toMatchObject({ memory: '', offRecord: true });
    expect((await post('/api/engine/claude/memory', { sessionID: 'ses_off', action: 'remember', about: 'user', text: 'A secret.' })).output).toContain('off the record');
    expect((await memory.list()).about.facts.map(f => f.text)).toEqual(['Name is Sam.']);
    for (const name of ['Delegate', 'Schedule', 'message_bot', 'play_picks']) {
      expect((await post('/api/engine/claude/tool', { sessionID: 'ses_off', name, args: { bot: 'reya', message: 'hi' } })).output).toContain('off the record');
    }
    expect(started).toEqual([]);
    // An ordinary chat beside it: unchanged (no offRecord field at all).
    const plain = await post('/api/engine/claude/turn', { sessionID: 'ses_plain' });
    expect(plain.memory).toContain('Name is Sam.');
    expect('offRecord' in plain).toBe(false);
  });
});

describe('Delegate and Schedule for Claude on the plan', () => {
  test("the chat's folder, its own model, and this chat to tell later", async () => {
    const store = createClaudePlanStore({ configHome: path.join(HOME, 'tool') });
    const seen = [];
    const engine = { chatFor: async id => (id === 'ses_1' ? { chatId: 'c1', mode: 'default', cwd: 'C:/demo' } : null) };
    const runTool = async payload => { seen.push(payload); return { ok: true, message: 'Started in the background.' }; };
    const routes = createClaudePlanRoutes({ engine, store, runTool, sessionModel: () => ({ provider: 'claude-plan', model: 'claude-opus-5-5' }), readJson: async () => ({ sessionID: 'ses_1', name: 'Delegate', args: { title: 'T', instructions: 'I' } }) });
    let out = '';
    await routes.handle({ method: 'POST' }, { writeHead() {}, end: s => { out = s; } }, new URL('http://x/api/engine/claude/tool'));
    expect(JSON.parse(out)).toEqual({ output: 'Started in the background.' });
    expect(seen).toEqual([{ name: 'Delegate', args: { title: 'T', instructions: 'I' }, where: { cwd: 'C:/demo', runsOn: { GOLAAM_ENGINE_PROVIDER: 'claude-plan', GOLAAM_ENGINE_MODEL: 'claude-opus-5-5' }, origin: { sessionId: 'ses_1' } } }]);
    const nobody = createClaudePlanRoutes({ engine, store, runTool, readJson: async () => ({ sessionID: 'nope', name: 'Delegate' }) });
    await nobody.handle({ method: 'POST' }, { writeHead() {}, end: s => { out = s; } }, new URL('http://x/api/engine/claude/tool'));
    expect(JSON.parse(out).output).toBe('Background work is not available in this chat.');
  });
});
