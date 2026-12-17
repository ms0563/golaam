import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { EventEmitter } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { createMemoryStore } from '../../memory/store.mjs';
import { botChatId, createBotRoutes } from './bots.mjs';

// The Bots routes over a throwaway home and a stand-in engine (OpenCode's
// sessions as a map). Nothing leaves this process.
let home;
let routes;
let engine;
let clock;
let busy;

function fakeEngine() {
  const sessions = new Map([['ses_live', { id: 'ses_live' }]]);
  return {
    sessions, deleted: [], forgotten: [], requests: [], open: new Map(),
    async request(route, opts = {}) {
      this.requests.push({ route, ...opts });
      const m = /^\/session\/([^/]+)$/.exec(route);
      if (m) { if (!sessions.has(m[1])) throw new Error('404'); return sessions.get(m[1]); }
      return true;
    },
    async deleteSession(id) { this.deleted.push(id); return { deleted: true }; },
    forget(id) { this.forgotten.push(id); },
    sessionFor(chatId) { return this.open.get(chatId); },
  };
}

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'gn-botroutes-'));
  engine = fakeEngine();
  clock = 1_000_000;
  busy = new Set();
  routes = createBotRoutes({
    home, engine,
    readJson: async req => req.body ?? {},
    defaultCwd: () => join(home, 'Golaam'),
    busy: id => busy.has(id),
    lastModel: id => (id === 'ses_live' ? { provider: 'nvidia', model: 'nemotron' } : null),
    now: () => clock,
  });
});
afterEach(() => rmSync(home, { recursive: true, force: true }));

function response() {
  return {
    status: 0, body: Buffer.alloc(0), headers: {},
    writeHead(status, headers = {}) { this.status = status; this.headers = headers; return this; },
    write(c) { this.body = Buffer.concat([this.body, Buffer.from(c)]); return true; },
    end(c = '') { this.body = Buffer.concat([this.body, Buffer.from(c)]); this.done = true; return this; },
    on() { return this; }, once() { return this; }, emit() { return true; },
    get json() { return JSON.parse(this.body.toString()); },
  };
}
async function call(method, path, body) {
  const req = Object.assign(new EventEmitter(), { method, headers: {}, body });
  const res = response();
  const handled = await routes.handle(req, res, new URL(`http://x${path}`));
  return { handled, status: res.status, json: res.status ? res.json : undefined };
}

describe('the roster and a bot', () => {
  test('Golaam alone at first; faces and switches the page can offer', async () => {
    const { json } = await call('GET', '/api/bots');
    expect(json.bots.map(b => b.name)).toEqual(['golaam']);
    expect(json.sections).toEqual([{ group: null, bots: ['golaam'] }]);
    expect(json.faces.shapes).toHaveLength(7);
    expect(json.toolSets.map(t => t.id)).toContain('browser');
    expect(json.needsYou).toEqual({});
  });

  test("a new bot with its own rules: they are its memory home's instructions", async () => {
    const made = await call('POST', '/api/bots', { name: 'sam', title: 'Planner', description: 'Keeps my week in order', rules: 'Ask before booking anything.' });
    expect(made.json.ok).toBe(true);
    const got = await call('GET', '/api/bots/sam');
    expect(got.json.rules.trim()).toBe('Ask before booking anything.');
    expect((await createMemoryStore({ home: join(home, 'bots', 'sam') }).list()).instructions.text.trim()).toBe('Ask before booking anything.');
    expect((await call('POST', '/api/bots', { name: 'Sam!' })).status).toBe(400);
  });

  test('edit, duplicate and delete (its sessions go too); Golaam stays', async () => {
    await call('POST', '/api/bots', { name: 'kit', title: 'Coder' });
    expect((await call('PATCH', '/api/bots/kit', { group: 'Launch crew', rules: 'Tests first.' })).json.bot.group).toBe('Launch crew');
    expect((await call('POST', '/api/bots/kit/duplicate', { name: 'kit2' })).json.bot).toMatchObject({ title: 'Coder', group: 'Launch crew' });
    await routes.store.noteActivity('kit', { chat: 'ses_kit' });
    await routes.store.recordSession('ses_kit_room', { bot: 'kit', kind: 'group', group: 'Launch crew' });
    expect((await call('DELETE', '/api/bots/kit')).json).toEqual({ ok: true });
    expect(engine.deleted.sort()).toEqual(['ses_kit', 'ses_kit_room']);
    expect(engine.forgotten).toEqual([botChatId('kit')]);
    expect((await call('DELETE', '/api/bots/golaam')).status).toBe(400);
  });

  // message_bot is offered only while the user has a bot of their own (plugins/bots.mjs, read when the engine starts).
  test('the first bot made, or the last one removed, starts the engine again; the ones between do not', async () => {
    let restarts = 0;
    routes = createBotRoutes({ home, engine, readJson: async req => req.body ?? {}, defaultCwd: () => home, restartEngine: async () => { restarts++; } });
    await call('POST', '/api/bots', { name: 'kit' });
    expect(restarts).toBe(1);
    await call('POST', '/api/bots/kit/duplicate', { name: 'kit2' });
    await call('POST', '/api/bots', { name: 'Sam!' });
    expect(restarts).toBe(1);
    await call('DELETE', '/api/bots/kit');
    expect(restarts).toBe(1);
    await call('DELETE', '/api/bots/kit2');
    expect(restarts).toBe(2);
  });

  test('Active now: a turn running in its chat, or it wrote within 90 s', async () => {
    await call('POST', '/api/bots', { name: 'reya' });
    await call('POST', '/api/bots', { name: 'kit' });
    busy.add('bot_reya');
    await routes.store.noteActivity('kit', { text: 'done' });
    expect((await call('GET', '/api/bots')).json.active.sort()).toEqual(['kit', 'reya']);
    clock += 91_000;
    busy.clear();
    expect((await call('GET', '/api/bots')).json.active).toEqual([]);
  });

  test('a picture face is uploaded and served back', async () => {
    await call('POST', '/api/bots', { name: 'noor' });
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 7, 7]);
    const req = Object.assign(Readable.from([png]), { method: 'PUT', headers: {} });
    const res = response();
    await routes.handle(req, res, new URL('http://x/api/bots/noor/face'));
    expect(res.json.bot.face).toEqual({ image: true });
  });
});

describe("a turn in a bot's one chat", () => {
  test("its model, else the page's; its persona; its switches; its session if OpenCode still has it", async () => {
    await call('POST', '/api/bots', { name: 'reya', title: 'Researcher', model: { provider: 'google', model: 'gemini' }, off: { tools: ['Browser'] } });
    await call('POST', '/api/bots', { name: 'kit', title: 'Coder' });
    await routes.store.noteActivity('reya', { chat: 'ses_live' });
    await routes.store.noteActivity('kit', { chat: 'ses_gone' });
    const reya = await routes.turnFor('reya', { provider: 'nvidia', model: 'x' });
    expect(reya).toMatchObject({ chatId: 'bot_reya', resume: 'ses_live', provider: 'google', model: 'gemini', deny: { tools: ['Browser'], skills: [] }, owner: { bot: 'reya', kind: 'chat' }, cwd: join(home, 'Golaam') });
    expect(reya.system).toContain('# Reya (Researcher)');
    expect(reya.system).toContain('- `kit` (Coder)');
    const kit = await routes.turnFor('kit', { provider: 'nvidia', model: 'x' });
    expect(kit).toMatchObject({ resume: undefined, provider: 'nvidia', model: 'x' });
    // Already open in the engine: no resume (the engine has it).
    engine.open.set('bot_reya', 'ses_live');
    expect((await routes.turnFor('reya')).resume).toBeUndefined();
    expect(await routes.turnFor('ghost')).toBeNull();
  });

  test('Tidy up chat: OpenCode compacts the one chat with its model; nothing to tidy says so', async () => {
    await call('POST', '/api/bots', { name: 'reya' });
    expect((await call('POST', '/api/bots/reya/tidy')).json.message).toBe('There is nothing to tidy up yet.');
    await routes.store.noteActivity('reya', { chat: 'ses_live' });
    expect((await call('POST', '/api/bots/reya/tidy')).json).toEqual({ ok: true });
    expect(engine.requests.at(-1)).toMatchObject({ route: '/session/ses_live/summarize', method: 'POST', body: { providerID: 'nvidia', modelID: 'nemotron' } });
  });

  test('anything else is not a Bots route', async () => {
    expect((await call('GET', '/api/botsx')).handled).toBe(false);
    expect((await call('GET', '/api/chat')).handled).toBe(false);
  });
});

describe('a handoff (message_bot)', () => {
  test("into the other bot's one chat, from the asking chat's bot, in its mode; the reply comes back", async () => {
    await call('POST', '/api/bots', { name: 'reya', title: 'Researcher' });
    await call('POST', '/api/bots', { name: 'kit', title: 'Coder', model: { provider: 'nvidia', model: 'nemotron' } });
    await routes.store.recordSession('ses_reya', { bot: 'reya' });
    const turns = [];
    engine.chatFor = async id => (id === 'ses_reya' ? { mode: 'bypassPermissions' } : null);
    engine.runTurn = async t => { turns.push(t); return { sessionID: 'ses_kit', result: 'It builds, tests pass.', isError: false }; };
    const out = await routes.messageBot({ fromSession: 'ses_reya', to: '@Kit', text: 'Does the landing page build?' });
    expect(out).toBe('Reply from kit: It builds, tests pass.');
    expect(turns[0]).toMatchObject({ chatId: 'bot_kit', message: 'Message from Reya (@reya): Does the landing page build?', mode: 'bypassPermissions', provider: 'nvidia', model: 'nemotron', owner: { bot: 'kit', kind: 'chat' } });
    expect(turns[0].system).toContain('# Kit (Coder)');
    expect(await routes.store.get('kit')).toMatchObject({ chat: 'ses_kit', lastText: 'It builds, tests pass.' });
    // From an ordinary chat it is Golaam writing; its mode unknown: ask each time.
    await routes.messageBot({ fromSession: 'ses_plain', to: 'kit', text: 'hi' });
    expect(turns[1]).toMatchObject({ message: 'Message from Golaam (@golaam): hi', mode: 'default' });
  });

  test('a bot busy in another conversation, a name that is no bot, yourself, nothing to say', async () => {
    await call('POST', '/api/bots', { name: 'kit' });
    await routes.store.recordSession('ses_kit', { bot: 'kit' });
    engine.chatFor = async () => null;
    engine.runTurn = async () => { throw new Error('not expected'); };
    busy.add('bot_golaam');
    expect(await routes.messageBot({ fromSession: 'ses_kit', to: 'golaam', text: 'hi' })).toMatch(/busy in another conversation/);
    expect(await routes.messageBot({ fromSession: 'ses_kit', to: 'ghost', text: 'hi' })).toBe('There is no bot called "ghost". The bots are: golaam, kit. If @ghost is a plugin or a service, use its own tools instead.');
    expect(await routes.messageBot({ fromSession: 'ses_kit', to: 'kit', text: 'hi' })).toBe('That is you: message another bot.');
    expect(await routes.messageBot({ fromSession: 'ses_kit', to: 'golaam', text: ' ' })).toBe('Nothing to send: the message is empty.');
  });

  test('POST /api/bots/message is the plugin\'s door', async () => {
    await call('POST', '/api/bots', { name: 'kit' });
    engine.chatFor = async () => null;
    engine.runTurn = async () => ({ sessionID: 's', result: 'ok', isError: false });
    expect((await call('POST', '/api/bots/message', { sessionID: 'ses_x', bot: 'kit', message: 'hi' })).json).toEqual({ output: 'Reply from kit: ok' });
  });
});

describe("a bot's routines (Hermes' Routines, on Golaam's Schedules)", () => {
  test('listed by the bot they run as; a new one runs as the bot and reports into its chat', async () => {
    const calls = [];
    const runActivity = async (args, payload) => {
      calls.push([args, payload]);
      if (args[0] === 'scheduled') return { ok: true, items: [{ id: 's1', title: 'AI news digest', runsOn: { GOLAAM_TASK_BOT: 'reya' } }, { id: 's2', title: 'Not hers', runsOn: {} }] };
      return { ok: true, scheduleId: 's3', message: 'Scheduled' };
    };
    routes = createBotRoutes({ home, engine, readJson: async req => req.body ?? {}, defaultCwd: () => join(home, 'Golaam'), runActivity, now: () => clock });
    await call('POST', '/api/bots', { name: 'reya', model: { provider: 'google', model: 'gemini' } });
    await routes.store.noteActivity('reya', { chat: 'ses_reya' });
    expect((await call('GET', '/api/bots/reya/routines')).json.routines.map(r => r.id)).toEqual(['s1']);
    await call('POST', '/api/bots/reya/routines', { title: 'AI news digest', cron: '0 9 * * 1', instructions: 'Summarise the week in AI.' });
    expect(calls.at(-1)).toEqual([['tool'], {
      name: 'Schedule',
      args: { action: 'schedule', title: 'AI news digest', cron: '0 9 * * 1', instructions: 'Summarise the week in AI.', if_missed: 'once' },
      where: { cwd: join(home, 'Golaam'), runsOn: { GOLAAM_TASK_BOT: 'reya', GOLAAM_ENGINE_PROVIDER: 'google', GOLAAM_ENGINE_MODEL: 'gemini' }, origin: { sessionId: 'ses_reya' } },
    }]);
  });
});

describe("a generated face (Hermes' Generate tab)", () => {
  test('says which engine first; makes it from the bot, with Hermes\' avatar prompt; a failure says why', async () => {
    const { writeFileSync } = await import('node:fs');
    const made = [];
    const pic = join(home, 'pic.png');
    writeFileSync(pic, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 9, 9]));
    const pictures = {
      info: async () => ({ ok: true, engine: 'Cloudflare', model: 'flux', free: true, cost: 'free daily allowance' }),
      make: async prompt => { made.push(prompt); if (prompt.includes('FAIL')) throw new Error('Cloudflare said no.'); return pic; },
    };
    routes = createBotRoutes({ home, engine, readJson: async req => req.body ?? {}, defaultCwd: () => home, pictures, now: () => clock });
    await call('POST', '/api/bots', { name: 'noor', title: 'Writer', description: 'Captions in my voice' });
    expect((await call('GET', '/api/bots/noor/face/generate')).json).toMatchObject({ engine: 'Cloudflare', free: true });
    expect((await call('POST', '/api/bots/noor/face/generate', {})).json.bot.face).toEqual({ image: true });
    expect(made[0]).toBe('Noor (Writer), Captions in my voice. Avatar for an AI agent: centered, bold flat vector style, solid color background, no text.');
    const failed = await call('POST', '/api/bots/noor/face/generate', { describe: 'FAIL' });
    expect([failed.status, failed.json.message]).toEqual([400, 'Cloudflare said no.']);
  });
});
