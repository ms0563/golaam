import { afterAll, describe, expect, test } from 'bun:test';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createOffRecord } from '../../memory/off-record.mjs';
import { OFF_RECORD_MARK, OFF_RECORD_TITLE, createOpenCode } from './opencode.mjs';

// Past chats against a fake OpenCode: its session routes in memory.
// Nothing is started, nothing leaves this process.

function fake({ sessions = [], messages = {}, failDelete = false, offRecord = null, onChatScreen = () => {}, agents = null, answering = 0, status = {} } = {}) {
  const calls = [];
  const spawn = (cmd, args, opts) => {
    const child = new EventEmitter();
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    child.kill = () => setTimeout(() => child.emit('exit', 0), 5);
    setTimeout(() => child.stdout.emit('data', 'opencode server listening on http://127.0.0.1:5100\n'), 0);
    return child;
  };
  const reply = body => ({ ok: true, status: 200, text: async () => JSON.stringify(body) });
  const fetchImpl = async (url, opts = {}) => {
    const u = new URL(url);
    if (u.pathname === '/global/event') {
      return { body: { async *[Symbol.asyncIterator]() { await new Promise(r => opts.signal?.addEventListener('abort', r, { once: true })); throw new Error('aborted'); } } };
    }
    const method = opts.method ?? 'GET';
    calls.push({ method, path: u.pathname, search: u.search, body: opts.body ? JSON.parse(opts.body) : undefined, timeout: opts.timeout, listed: offRecord ? offRecord.list().map(c => c.session) : [] });
    if (u.pathname === '/experimental/session') return reply(sessions);
    if (/^\/session\/[^/]+\/fork$/.test(u.pathname)) return reply({ id: 'ses_copy' });
    const msg = /^\/session\/([^/]+)\/message$/.exec(u.pathname);
    if (msg && method === 'GET') return reply(messages[msg[1]] ?? []);
    if (msg && method === 'POST') { await new Promise(r => setTimeout(r, answering)); return reply({ info: { role: 'assistant', modelID: 'm' }, parts: [] }); }
    if (/^\/session\/[^/]+$/.test(u.pathname) && method === 'DELETE') {
      return failDelete ? { ok: false, status: 500, text: async () => 'locked' } : reply(true);
    }
    if (u.pathname === '/agent') { await agents; return reply([{ name: 'build', permission: [] }]); }
    if (u.pathname === '/session/status') return reply(status);
    if (u.pathname === '/command') return reply([{ name: 'review', description: 'Review changes', source: 'command', template: 'x', hints: [] }, { name: 'notion:search', source: 'mcp', hints: [] }]);
    if (/^\/session\/[^/]+\/command$/.test(u.pathname)) return reply({ info: { role: 'assistant', modelID: 'm' }, parts: [] });
    return reply({ id: 'ses_new' });
  };
  const engine = createOpenCode({ repoRoot: 'C:/golaam', env: {}, spawn, fetchImpl, bun: 'bun', offRecord, onChatScreen });
  return { engine, calls };
}

const SESSIONS = [
  { id: 'ses_b', title: 'Trip to Sylhet', directory: 'C:/work', time: { created: 2000, updated: 3000 }, metadata: { golaamTags: ['travel', 'family'], golaamColor: 'green' } },
  { id: 'ses_helper', parentID: 'ses_b', title: 'helper', directory: 'C:/work', time: { created: 2100, updated: 2200 } },
  { id: 'ses_a', title: '', directory: 'C:/other', time: { created: 1000, updated: 1500 } },
  { id: 'ses_bold', title: "**Sobhan's Introduction**", directory: 'C:/work', time: { created: 900, updated: 950 } },
  { id: 'ses_head', title: '# Background Task: Creating delegated.txt', directory: 'C:/work', time: { created: 800, updated: 850 } },
];

describe("past chats are OpenCode's sessions", () => {
  test('every folder, newest first as OpenCode gives them, no helpers, in the old rows\' shape', async () => {
    const { engine, calls } = fake({ sessions: SESSIONS });
    const { sessions } = await engine.listSessions(40, 0);
    expect(sessions.map(s => s.id)).toEqual(['ses_b', 'ses_a', 'ses_bold', 'ses_head']);
    expect(sessions[3].title).toBe('Background Task: Creating delegated.txt');
    // A title wrapped in Markdown bold by the model reads plain.
    expect(sessions[2].title).toBe("Sobhan's Introduction");
    expect(sessions[0]).toEqual({ id: 'ses_b', title: 'Trip to Sylhet', cwd: 'C:/work', lastModified: 3000, createdAt: new Date(2000).toISOString(), gitBranch: null, source: 'web', tags: ['travel', 'family'], color: 'green' });
    expect(sessions[1].title).toBe('untitled chat');
    // Board "Batch 2, drawn", A: a chat's tags (routes/tags.mjs) ride along; none is an empty list.
    expect(sessions[1].tags).toEqual([]);
    expect(calls[0].search).toContain('roots=true');
    expect((await engine.listSessions(1, 1)).sessions.map(s => s.id)).toEqual(['ses_a']);
    engine.stop();
  });

  test('a past chat replays as you said it: your messages, its answers, its steps and their results', async () => {
    const { engine } = fake({
      sessions: SESSIONS,
      messages: {
        ses_b: [
          { info: { role: 'user', time: { created: 2000 } }, parts: [{ type: 'text', text: 'Plan a trip' }, { type: 'text', text: 'hidden', synthetic: true }] },
          { info: { role: 'assistant', modelID: 'medium', time: { created: 2001, completed: 2500 } }, parts: [
            { type: 'reasoning', text: 'thinking' },
            { type: 'tool', callID: 'c1', tool: 'bash', state: { status: 'completed', input: { command: 'ls' }, output: 'a.txt', time: { start: 2100, end: 2200 } } },
            { type: 'tool', callID: 'c2', tool: 'bash', state: { status: 'error', input: { command: 'rm x' }, error: 'refused', time: { start: 2300, end: 2310 } } },
            { type: 'text', text: 'Here is the plan.', time: { end: 2500 } },
          ] },
        ],
      },
    });
    const { ok, entries } = await engine.transcript('ses_b');
    expect(ok).toBe(true);
    expect(entries.map(e => e.kind)).toEqual(['user', 'tool', 'result', 'tool', 'result', 'text']);
    expect(entries[0]).toEqual({ kind: 'user', text: 'Plan a trip', at: new Date(2000).toISOString() });
    expect(entries[2]).toMatchObject({ kind: 'result', id: 'c1', text: 'a.txt', isError: false });
    expect(entries[4]).toMatchObject({ kind: 'result', id: 'c2', text: 'refused', isError: true });
    expect(entries[5]).toMatchObject({ kind: 'text', text: 'Here is the plan.', model: 'medium' });
    engine.stop();
  });

  test('continuing a past chat carries on in its own session, with the mode\'s rules', async () => {
    const { engine, calls } = fake({ sessions: SESSIONS });
    await engine.runTurn({ chatId: 's_page', cwd: 'C:/work', message: 'And day two?', send: () => {}, mode: 'default', resume: 'ses_b' });
    expect(calls.some(c => c.method === 'POST' && c.path === '/session')).toBe(false);
    expect(calls.find(c => c.method === 'PATCH' && c.path === '/session/ses_b').body.permission.length).toBeGreaterThan(0);
    expect(calls.some(c => c.method === 'POST' && c.path === '/session/ses_b/message')).toBe(true);
    expect(engine.sessionFor('s_page')).toBe('ses_b');
    engine.stop();
  });

  test('delete: OpenCode deletes the session, and a chat holding it lets go; a failure says so', async () => {
    const { engine, calls } = fake({ sessions: SESSIONS });
    await engine.runTurn({ chatId: 's_page', cwd: 'C:/work', message: 'hi', send: () => {}, mode: 'default', resume: 'ses_b' });
    expect(await engine.deleteSession('ses_b')).toEqual({ deleted: true });
    expect(calls.some(c => c.method === 'DELETE' && c.path === '/session/ses_b')).toBe(true);
    expect(engine.sessionFor('s_page')).toBeNull();
    engine.stop();
    const failing = fake({ sessions: SESSIONS, failDelete: true });
    expect((await failing.engine.deleteSession('ses_a')).deleted).toBe(false);
    failing.engine.stop();
  });
});

describe('off the record (board "One Golaam", step 3)', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'gn-offeng-'));
  afterAll(() => fs.rmSync(home, { recursive: true, force: true }));
  let k = 0;
  const list = () => createOffRecord({ home: path.join(home, String(++k)) });
  const denied = body => body.permission.filter(r => r.action === 'deny').map(r => r.permission);

  test('a new chat off the record: titled, the lasting tools denied, listed before its first message, the model told', async () => {
    const offRecord = list();
    const screens = [];
    const { engine, calls } = fake({ offRecord, onChatScreen: (id, s) => screens.push([id, s]) });
    await engine.runTurn({ chatId: 's_page', cwd: 'C:/work', message: 'a private question', send: () => {}, mode: 'default', offRecord: true });
    const created = calls.find(c => c.method === 'POST' && c.path === '/session');
    // Titled up front: no title call sends the first message once more.
    expect(created.body.title).toBe(OFF_RECORD_TITLE);
    expect(denied(created.body)).toEqual(expect.arrayContaining(['memory', 'Delegate', 'Schedule', 'message_bot', 'play_picks']));
    const sent = calls.find(c => c.method === 'POST' && c.path === '/session/ses_new/message');
    expect(sent.listed).toEqual(['ses_new']);
    // What the model is told comes from the memory plugin, for both screens' chats (plugins/memory.mjs).
    expect(sent.body.system).toBeUndefined();
    expect(offRecord.ofChat('s_page')).toMatchObject({ session: 'ses_new', cwd: 'C:/work' });
    // Never noted for history search's "where".
    expect(screens).toEqual([]);
    expect(await engine.isOffRecord('ses_new')).toBe(true);
    engine.stop();
  });

  test('it stays off the record: the next message after a mode change keeps the denials', async () => {
    const offRecord = list();
    const { engine, calls } = fake({ offRecord });
    await engine.runTurn({ chatId: 's_page', cwd: 'C:/work', message: 'one', send: () => {}, mode: 'default', offRecord: true });
    await engine.runTurn({ chatId: 's_page', cwd: 'C:/work', message: 'two', send: () => {}, mode: 'acceptEdits' });
    const patched = calls.find(c => c.method === 'PATCH' && c.path === '/session/ses_new');
    expect(denied(patched.body)).toEqual(expect.arrayContaining(['memory', 'Delegate', 'Schedule', 'message_bot']));
    engine.stop();
  });

  test('a chat that already began, or a past chat, never becomes one', async () => {
    const offRecord = list();
    const { engine, calls } = fake({ sessions: SESSIONS, offRecord });
    await engine.runTurn({ chatId: 's_old', cwd: 'C:/work', message: 'hi', send: () => {}, mode: 'default', resume: 'ses_b', offRecord: true });
    await engine.runTurn({ chatId: 's_plain', cwd: 'C:/work', message: 'hi', send: () => {}, mode: 'default' });
    await engine.runTurn({ chatId: 's_plain', cwd: 'C:/work', message: 'again', send: () => {}, mode: 'default', offRecord: true });
    expect(offRecord.list()).toEqual([]);
    expect(calls.filter(c => c.path.endsWith('/message') && c.method === 'POST').every(c => !c.body.system)).toBe(true);
    engine.stop();
  });

  test('never in Past chats', async () => {
    const offRecord = list();
    offRecord.add({ session: 'ses_a', chat: 's_x' });
    const { engine } = fake({ sessions: SESSIONS, offRecord });
    expect((await engine.listSessions(40, 0)).sessions.map(s => s.id)).toEqual(['ses_b', 'ses_bold', 'ses_head']);
    engine.stop();
  });

  test('marked as one from birth, so the Next terminal can leave it out of its own lists', async () => {
    const offRecord = list();
    const { engine, calls } = fake({ offRecord });
    await engine.runTurn({ chatId: 's_page', cwd: 'C:/work', message: 'a private question', send: () => {}, mode: 'default', offRecord: true });
    expect(calls.find(c => c.method === 'POST' && c.path === '/session').body.metadata).toEqual({ [OFF_RECORD_MARK]: true });
    // A normal chat is not marked.
    await engine.runTurn({ chatId: 's_plain', cwd: 'C:/work', message: 'hi', send: () => {}, mode: 'default' });
    expect(calls.filter(c => c.method === 'POST' && c.path === '/session').at(-1).body.metadata).toBeUndefined();
    engine.stop();
  });

  test('the Next terminal starts one: titled, marked, denied, listed with its window before anything is sent', async () => {
    const offRecord = list();
    const screens = [];
    const { engine, calls } = fake({ offRecord, onChatScreen: (id, s) => screens.push([id, s]) });
    expect(await engine.startOffRecord({ cwd: 'C:/work', window: 'w_1' })).toEqual({ sessionID: 'ses_new' });
    const created = calls.find(c => c.method === 'POST' && c.path === '/session');
    expect(created.search).toContain('directory=C%3A%2Fwork');
    expect(created.body.title).toBe(OFF_RECORD_TITLE);
    expect(created.body.metadata).toEqual({ [OFF_RECORD_MARK]: true });
    expect(denied(created.body)).toEqual(expect.arrayContaining(['memory', 'Delegate', 'Schedule', 'message_bot']));
    expect(offRecord.list()).toMatchObject([{ session: 'ses_new', cwd: 'C:/work', window: 'w_1', chat: null }]);
    expect(screens).toEqual([]);
    engine.stop();
  });

  test("the terminal's mode keeps the denials after its own rules (they start with \"*\"), and never notes the chat's screen", async () => {
    const offRecord = list();
    const screens = [];
    const { engine, calls } = fake({ offRecord, onChatScreen: (id, s) => screens.push([id, s]) });
    await engine.startOffRecord({ cwd: 'C:/work', window: 'w_1' });
    await engine.setTerminalMode('ses_new', 'bypassPermissions');
    const patched = calls.find(c => c.method === 'PATCH' && c.path === '/session/ses_new');
    const rules = patched.body.permission;
    const lastStar = rules.findLastIndex(r => r.permission === '*');
    for (const tool of ['memory', 'Delegate', 'Schedule', 'message_bot']) {
      expect(rules.findLastIndex(r => r.permission === tool && r.action === 'deny')).toBeGreaterThan(lastStar);
    }
    expect(screens).toEqual([]);
    // A normal terminal chat: no denials added, its screen noted as before.
    await engine.setTerminalMode('ses_plain', 'bypassPermissions');
    expect(denied(calls.find(c => c.method === 'PATCH' && c.path === '/session/ses_plain').body)).toEqual([]);
    expect(screens).toEqual([['ses_plain', 'terminal']]);
    engine.stop();
  });

  test("/btw's copy of an off-the-record chat is off the record while it lives", async () => {
    const offRecord = list();
    offRecord.add({ session: 'ses_off', chat: 's_page' });
    const { engine, calls } = fake({ offRecord });
    await engine.talk({ cwd: 'C:/work', message: 'side question', fork: 'ses_off' }).catch(() => {});
    expect(calls.find(c => c.method === 'POST' && c.path === '/session/ses_copy/message').listed).toEqual(['ses_off', 'ses_copy']);
    expect(offRecord.list().map(c => c.session)).toEqual(['ses_off']);
    engine.stop();
  });
});

describe("the '/' menu: OpenCode's commands", () => {
  test('listed for the menu, every one runnable, kept a minute', async () => {
    const { engine, calls } = fake();
    expect(await engine.commands('C:/work')).toEqual([
      { name: 'review', description: 'Review changes', runnable: true, source: 'command' },
      { name: 'notion:search', description: '', runnable: true, source: 'mcp' },
    ]);
    await engine.commands('C:/work');
    expect(calls.filter(c => c.path === '/command')).toHaveLength(1);
    engine.stop();
  });

  test('"/review the login page" runs as the command, with its arguments; an unknown "/" is a message', async () => {
    const { engine, calls } = fake();
    await engine.runTurn({ chatId: 's1', cwd: 'C:/work', provider: 'nvidia', model: 'nemo', message: '/review the login page', send: () => {}, mode: 'default' });
    expect(calls.find(c => c.path.endsWith('/command') && c.method === 'POST').body).toMatchObject({ command: 'review', arguments: 'the login page', model: 'nvidia/nemo' });
    await engine.runTurn({ chatId: 's1', cwd: 'C:/work', message: '/2026/10/01 was a Thursday', send: () => {}, mode: 'default' });
    expect(calls.filter(c => c.path.endsWith('/message') && c.method === 'POST')).toHaveLength(1);
    engine.stop();
  });

  // Found 2026-10-20 (step 3): Bun's fetch gives up at 300 s by itself (measured), and a turn's one
  // request lasts the whole turn, every step of it: a turn past 5 minutes failed "The operation timed out.".
  test("a turn, message or command, has no clock of its own (Bun's fetch stops at 5 minutes)", async () => {
    const { engine, calls } = fake();
    await engine.runTurn({ chatId: 's1', cwd: 'C:/work', message: 'a long job', send: () => {}, mode: 'default' });
    await engine.runTurn({ chatId: 's1', cwd: 'C:/work', message: '/review the login page', send: () => {}, mode: 'default' });
    const turns = calls.filter(c => c.method === 'POST' && /\/(message|command)$/.test(c.path));
    expect(turns.map(c => [c.path.split('/').at(-1), c.timeout])).toEqual([['message', false], ['command', false]]);
    engine.stop();
  });
});

describe('a refusal that says why', () => {
  test("its reason reaches OpenCode with the reject (the model's feedback)", async () => {
    const replies = [];
    const fakeAsk = async () => ({ behavior: 'deny', message: 'Nobody reviewed this within a day.' });
    // Through the real engine: a permission request for a chat this engine owns.
    const calls = [];
    const spawn = (cmd, args, opts) => {
      const child = new EventEmitter();
      child.stdout = new EventEmitter();
      child.stderr = new EventEmitter();
      child.kill = () => setTimeout(() => child.emit('exit', 0), 5);
      setTimeout(() => child.stdout.emit('data', 'opencode server listening on http://127.0.0.1:5200\n'), 0);
      return child;
    };
    let push;
    const fetchImpl = async (url, opts = {}) => {
      const u = new URL(url);
      if (u.pathname === '/global/event') {
        return { body: { async *[Symbol.asyncIterator]() { for (;;) { const e = await new Promise(r => { push = r; }); yield new TextEncoder().encode(`data: ${JSON.stringify(e)}\n\n`); } } } };
      }
      calls.push({ method: opts.method ?? 'GET', path: u.pathname, body: opts.body ? JSON.parse(opts.body) : undefined });
      if (u.pathname === '/agent') return { ok: true, status: 200, text: async () => '[{"name":"build","permission":[]}]' };
      if (u.pathname === '/session' && opts.method === 'POST') return { ok: true, status: 200, text: async () => '{"id":"ses_x"}' };
      if (u.pathname.endsWith('/message') && opts.method === 'POST') {
        await new Promise(r => setTimeout(r, 30));
        push({ payload: { type: 'permission.asked', properties: { id: 'per_1', sessionID: 'ses_x', permission: 'bash', patterns: ['rm -rf x'], metadata: { command: 'rm -rf x' } } } });
        await new Promise(r => setTimeout(r, 60));
        return { ok: true, status: 200, text: async () => '{"info":{"role":"assistant"},"parts":[]}' };
      }
      if (u.pathname.startsWith('/permission/')) replies.push(JSON.parse(opts.body));
      return { ok: true, status: 200, text: async () => '{}' };
    };
    const real = createOpenCode({ repoRoot: 'C:/golaam', env: {}, spawn, fetchImpl, bun: 'bun', ask: fakeAsk });
    await real.runTurn({ chatId: 'task', cwd: 'C:/work', message: 'clean up', send: () => {}, mode: 'default' });
    await new Promise(r => setTimeout(r, 50));
    expect(replies).toEqual([{ reply: 'reject', message: 'Nobody reviewed this within a day.' }]);
    real.stop();
  });
});

describe('phone chats and effort', () => {
  test('a message from the phone replays without its hidden mark, marked from the phone', async () => {
    const { engine } = fake({
      sessions: SESSIONS,
      messages: { ses_b: [{ info: { role: 'user', time: { created: 5 } }, parts: [{ type: 'text', text: '<!-- golaam: from=telegram -->\nAny news?' }] }] },
    });
    const replay = await engine.transcript('ses_b');
    expect(replay.phone).toBe(true);
    expect(replay.entries[0]).toMatchObject({ kind: 'user', text: 'Any news?', phone: true });
    engine.stop();
  });

  test("a message Golaam sends by itself is hidden; the engine lists the chats it holds", async () => {
    const { engine, calls } = fake();
    await engine.runTurn({ chatId: 's3', cwd: 'C:/work', message: 'task ended', send: () => {}, mode: 'plan', synthetic: true });
    expect(calls.find(c => c.path.endsWith('/message') && c.method === 'POST').body.parts).toEqual([{ type: 'text', text: 'task ended', synthetic: true }]);
    expect(engine.openChats()).toEqual([{ chatId: 's3', sessionID: 'ses_new', cwd: 'C:/work', mode: 'plan' }]);
    engine.stop();
  });

  test("an effort level reaches OpenCode as the message's variant", async () => {
    const { engine, calls } = fake();
    await engine.runTurn({ chatId: 's2', cwd: 'C:/work', message: 'think hard', send: () => {}, mode: 'default', variant: 'high' });
    expect(calls.find(c => c.path.endsWith('/message') && c.method === 'POST').body.variant).toBe('high');
    engine.stop();
  });
});

// Break-it H1 (2026-10-30): Stop pressed while a new chat was still being set up (its session not made
// yet) found no chat to stop (abort: false), and the page closing the stream came too early too: the turn
// had not listened for it yet. So the message was sent anyway and ran on (once 36 minutes, with tools).
describe('Stop before the engine has the chat', () => {
  test('a turn stopped while it is being set up never sends the message', async () => {
    let open;
    const { engine, calls } = fake({ agents: new Promise(r => { open = r; }) });
    const stop = new AbortController();
    const turn = engine.runTurn({ chatId: 's_early', cwd: 'C:/work', message: 'a long story', send: () => {}, mode: 'default', signal: stop.signal });
    await new Promise(r => setTimeout(r, 20));
    stop.abort();
    open();
    await turn;
    expect(calls.some(c => /^\/session\/[^/]+\/message$/.test(c.path) && c.method === 'POST')).toBe(false);
    engine.stop();
  });
});

describe('Stop in the same moment the message goes out', () => {
  // The stop can reach OpenCode before the message does, when there is nothing to stop yet: said again a second later.
  test('is said again a second later while the turn still runs, and not after it ended', async () => {
    const abortsOf = calls => calls.filter(c => c.path === '/session/ses_new/abort').length;
    const slow = fake({ answering: 1500 });
    const stop = new AbortController();
    const turn = slow.engine.runTurn({ chatId: 's_race', cwd: 'C:/work', message: 'hi', send: () => {}, mode: 'default', signal: stop.signal });
    for (let i = 0; i < 100 && !slow.calls.some(c => c.path === '/session/ses_new/message'); i++) await new Promise(r => setTimeout(r, 10));
    stop.abort();
    await turn;
    expect(abortsOf(slow.calls)).toBe(2);
    slow.engine.stop();

    const quick = fake({ answering: 50 });
    const stop2 = new AbortController();
    const turn2 = quick.engine.runTurn({ chatId: 's_race', cwd: 'C:/work', message: 'hi', send: () => {}, mode: 'default', signal: stop2.signal });
    for (let i = 0; i < 100 && !quick.calls.some(c => c.path === '/session/ses_new/message'); i++) await new Promise(r => setTimeout(r, 5));
    stop2.abort();
    await turn2;
    await new Promise(r => setTimeout(r, 1200));
    expect(abortsOf(quick.calls)).toBe(1);
    quick.engine.stop();
  }, 10_000);
});

// Break-it H5 (board "H5: Which chat am I in", C1): closing the page no longer stops a turn, so Stop
// (engine.abort, the page's /api/stop) is the one way, and it must hold while the chat is being set up.
describe('Stop (the button) before the engine has the chat', () => {
  test('says it stopped one, and the message is never sent', async () => {
    let open;
    const { engine, calls } = fake({ agents: new Promise(r => { open = r; }) });
    const turn = engine.runTurn({ chatId: 's_early2', cwd: 'C:/work', message: 'a long story', send: () => {}, mode: 'default' });
    await new Promise(r => setTimeout(r, 20));
    expect(await engine.abort('s_early2')).toBe(true);
    open();
    await turn;
    expect(calls.some(c => /^\/session\/[^/]+\/message$/.test(c.path) && c.method === 'POST')).toBe(false);
    // Nothing running: nothing to stop.
    expect(await engine.abort('s_nobody')).toBe(false);
    engine.stop();
  });

  test('during the message: OpenCode is asked to stop, and asked again a second later while it runs', async () => {
    const { engine, calls } = fake({ answering: 1500 });
    const turn = engine.runTurn({ chatId: 's_mid', cwd: 'C:/work', message: 'hi', send: () => {}, mode: 'default' });
    for (let i = 0; i < 100 && !calls.some(c => c.path === '/session/ses_new/message'); i++) await new Promise(r => setTimeout(r, 10));
    expect(await engine.abort('s_mid')).toBe(true);
    await turn;
    expect(calls.filter(c => c.path === '/session/ses_new/abort').length).toBe(2);
    engine.stop();
  }, 10_000);
});

describe("the page learns the engine's own id for its chat (break-it H5)", () => {
  test('told once the chat has its session', async () => {
    const { engine } = fake();
    const told = [];
    await engine.runTurn({ chatId: 's_named', cwd: 'C:/work', message: 'hi', send: (name, data) => told.push([name, data]), mode: 'default' });
    expect(told.filter(([name]) => name === 'engine_chat')).toEqual([['engine_chat', { id: 'ses_new' }]]);
    engine.stop();
  });

  test('a past chat says whether it is still answering (a page reloaded mid-answer)', async () => {
    const busy = fake({ sessions: SESSIONS, status: { ses_b: { type: 'busy' } } });
    expect((await busy.engine.transcript('ses_b')).busy).toBe(true);
    busy.engine.stop();
    const idle = fake({ sessions: SESSIONS });
    expect((await idle.engine.transcript('ses_b')).busy).toBeUndefined();
    idle.engine.stop();
  });
});

describe('a page chat tied to an engine chat without a message (break-it H5)', () => {
  test("found at once; its next message carries that chat on, with the mode's rules, no new chat", async () => {
    const { engine, calls } = fake({ sessions: SESSIONS });
    engine.attach('s_tab', 'ses_b', 'C:/work');
    expect(engine.sessionFor('s_tab')).toBe('ses_b');
    await engine.runTurn({ chatId: 's_tab', cwd: 'C:/elsewhere', message: 'and day three?', send: () => {}, mode: 'default' });
    expect(calls.some(c => c.path === '/session' && c.method === 'POST')).toBe(false);
    expect(calls.find(c => c.path === '/session/ses_b' && c.method === 'PATCH')?.body?.permission?.length).toBeGreaterThan(0);
    expect(calls.find(c => c.path === '/session/ses_b/message' && c.method === 'POST')).toBeTruthy();
    engine.stop();
  });
});
