import { describe, expect, test } from 'bun:test';
import path from 'node:path';
import os from 'node:os';
import fs from 'node:fs';
import { EventEmitter } from 'node:events';
import { configContent, createOpenCode } from './opencode.mjs';
import { decide } from './opencode-modes.mjs';

// The engine against a fake OpenCode: its HTTP routes and its /global/event
// stream, in memory. Nothing is started, nothing leaves this process.

const AGENTS = [
  { name: 'build', permission: [{ permission: '*', pattern: '*', action: 'allow' }, { permission: 'read', pattern: '*', action: 'allow' }, { permission: 'read', pattern: '*.env', action: 'ask' }, { permission: '*', pattern: '*', action: 'ask' }] },
  { name: 'plan', permission: [{ permission: '*', pattern: '*', action: 'allow' }, { permission: 'read', pattern: '*', action: 'allow' }, { permission: '*', pattern: '*', action: 'ask' }] },
];

function fakeOpenCode({ sessions = {}, pending = [] } = {}) {
  const calls = [];
  const queue = [];
  let wake = null;
  const enc = new TextEncoder();
  const stream = {
    async *[Symbol.asyncIterator]() {
      for (;;) {
        while (queue.length) yield enc.encode(`data: ${JSON.stringify({ directory: 'C:/demo', payload: queue.shift() })}\n\n`);
        await new Promise(r => { wake = r; });
      }
    },
  };
  const turns = [];
  const json = data => ({ ok: true, status: 200, text: async () => JSON.stringify(data) });
  const fetchImpl = async (url, opts = {}) => {
    const u = new URL(url);
    const method = opts.method ?? 'GET';
    const call = { method, path: u.pathname, directory: u.searchParams.get('directory'), body: opts.body ? JSON.parse(opts.body) : undefined };
    if (u.pathname === '/global/event') return { body: stream };
    calls.push(call);
    if (method === 'GET' && u.pathname === '/agent') return json(AGENTS);
    if (method === 'GET' && u.pathname === '/permission') return json(pending);
    if (method === 'POST' && u.pathname === '/session') return json({ id: 'ses_main' });
    if (method === 'POST' && u.pathname.endsWith('/message')) {
      await new Promise(r => turns.push(r));
      return json({ info: { modelID: 'm' } });
    }
    if (method === 'GET' && u.pathname.startsWith('/session/')) {
      const s = sessions[u.pathname.slice('/session/'.length)];
      return s ? json(s) : { ok: false, status: 404, text: async () => 'not found' };
    }
    return json(true);
  };
  const spawn = () => {
    const child = new EventEmitter();
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    child.kill = () => {};
    setTimeout(() => child.stdout.emit('data', 'opencode server listening on http://127.0.0.1:4999\n'), 0);
    return child;
  };
  return {
    fetchImpl,
    spawn,
    calls,
    emit(event) { queue.push(event); wake?.(); },
    finishTurn() { turns.shift()?.(); },
    answers: () => calls.filter(c => /^\/(permission|question)\/[^/]+\/(reply|reject)$/.test(c.path)),
  };
}

async function until(fn, ms = 2000) {
  const end = Date.now() + ms;
  while (!fn()) {
    if (Date.now() > end) throw new Error('timed out waiting');
    await new Promise(r => setTimeout(r, 5));
  }
}

/** An engine on a fake OpenCode, with a chat mid-turn in `mode`. */
async function chatInMode(mode, { answer = { behavior: 'allow' }, sessions } = {}) {
  const oc = fakeOpenCode({ sessions });
  const cards = [];
  const engine = createOpenCode({
    repoRoot: 'C:/golaam', env: {}, spawn: oc.spawn, fetchImpl: oc.fetchImpl, bun: 'bun',
    ask: async (chatId, card) => { cards.push({ chatId, card }); return answer; },
  });
  const turn = engine.runTurn({ chatId: 'chat1', cwd: 'C:/demo', message: 'hi', send: () => {}, mode });
  await until(() => oc.calls.some(c => c.path.endsWith('/message')));
  return { oc, cards, engine, turn };
}

const permissionAsked = (id, sessionID, permission, patterns, metadata = {}) => ({
  type: 'permission.asked',
  properties: { id, sessionID, permission, patterns, metadata, always: [], tool: { messageID: 'msg', callID: `call_${id}` } },
});

describe("the Mode picker reaches OpenCode", () => {
  test("Ask each time: the chat's session is made with rules that ask before a command", async () => {
    const { oc, turn } = await chatInMode('default');
    const made = oc.calls.find(c => c.method === 'POST' && c.path === '/session');
    expect(made.directory).toBe('C:/demo');
    expect(decide(made.body.permission, { permission: 'bash', patterns: ['seq *'] })).toBe('ask');
    expect(decide(made.body.permission, { permission: 'read', patterns: ['a.js'] })).toBe('once');
    const msg = oc.calls.find(c => c.path.endsWith('/message'));
    expect(msg.body.agent).toBe('build');
    oc.finishTurn();
    await turn;
  });

  test('Ask each time: the command is asked in the chat, and the answer goes back to OpenCode', async () => {
    const { oc, cards, turn } = await chatInMode('default');
    oc.emit(permissionAsked('per_1', 'ses_main', 'bash', ['seq *'], { command: 'seq 1 300' }));
    await until(() => oc.answers().length === 1);
    expect(cards).toHaveLength(1);
    expect(cards[0].chatId).toBe('chat1');
    expect(cards[0].card).toEqual({ toolName: 'Bash', input: { command: 'seq 1 300', folder: 'C:/demo' }, toolUseId: 'call_per_1' });
    expect(oc.answers()[0]).toMatchObject({ method: 'POST', path: '/permission/per_1/reply', directory: 'C:/demo', body: { reply: 'once' } });
    oc.finishTurn();
    await turn;
  });

  // Board 7: OpenCode's ask carries the command only; the step the AI wrote says why and where.
  test("a command's card has the AI's description and the folder it runs in, from its step", async () => {
    const { oc, cards, turn } = await chatInMode('default');
    const step = (callID, input) => ({ type: 'message.part.updated', properties: { part: { id: `prt_${callID}`, sessionID: 'ses_main', messageID: 'msg', type: 'tool', tool: 'bash', callID, state: { status: 'running', input } } } });
    oc.emit(step('call_per_d', { command: 'rm -rf build', description: '  Removes the old build folder ', workdir: 'site' }));
    oc.emit(permissionAsked('per_d', 'ses_main', 'bash', ['rm *'], { command: 'rm -rf build' }));
    oc.emit(step('call_per_e', { command: 'ls' }));
    oc.emit(permissionAsked('per_e', 'ses_main', 'bash', ['ls'], { command: 'ls' }));
    await until(() => oc.answers().length === 2);
    expect(cards[0].card.input).toEqual({ command: 'rm -rf build', folder: path.resolve('C:/demo', 'site'), description: 'Removes the old build folder' });
    expect(cards[1].card.input).toEqual({ command: 'ls', folder: 'C:/demo' });
    oc.finishTurn();
    await turn;
  });

  test("a 'no' in the chat is a reject", async () => {
    const { oc, turn } = await chatInMode('default', { answer: { behavior: 'deny' } });
    oc.emit(permissionAsked('per_2', 'ses_main', 'bash', ['rm *'], { command: 'rm -rf x' }));
    await until(() => oc.answers().length === 1);
    expect(oc.answers()[0].body).toEqual({ reply: 'reject' });
    oc.finishTurn();
    await turn;
  });

  // Board "Mail at the desk": "Keep as a draft" is a plain no (the email kept as a draft); only "Change it" says why.
  test("sending an email: Bypass still shows the card; the page's plain no carries no words, Change it does", async () => {
    const card = { toolName: 'SendEmail', input: { to: ['a@b.example'], subject: 'Hi', text: 'Hello' } };
    for (const [answer, body] of [
      [{ behavior: 'deny', message: 'Denied in the Golaam web UI.' }, { reply: 'reject' }],
      [{ behavior: 'deny', change: true, message: 'The user wants to change it before it is sent: ask what to change.' }, { reply: 'reject', message: 'The user wants to change it before it is sent: ask what to change.' }],
      [{ behavior: 'allow' }, { reply: 'once' }],
    ]) {
      const { oc, cards, turn } = await chatInMode('bypassPermissions', { answer });
      oc.emit(permissionAsked('per_m', 'ses_main', 'mail_send', ['mail:abc'], { card }));
      await until(() => oc.answers().length === 1);
      expect(cards).toHaveLength(1);
      expect(cards[0].card.toolName).toBe('SendEmail');
      expect(oc.answers()[0].body).toEqual(body);
      oc.finishTurn();
      await turn;
    }
  });

  // Break-it M3 (2026-10-30): a plain "Not now" on the learn-skill card reached the model as "The user wants
  // it changed: Denied in the Golaam web UI.", so it could offer an edited skill again (offer once). As for
  // an email: the page's plain no carries no words; only "Change it" says why.
  test("learning a skill: the page's plain Not now carries no words, Change it does", async () => {
    const card = { toolName: 'LearnSkill', input: { title: 'Weekly report', when: 'Fridays', text: 'Steps' } };
    for (const [answer, body] of [
      [{ behavior: 'deny', message: 'Denied in the Golaam web UI.' }, { reply: 'reject' }],
      [{ behavior: 'deny', change: true, message: 'Make it shorter.' }, { reply: 'reject', message: 'Make it shorter.' }],
      [{ behavior: 'allow' }, { reply: 'once' }],
    ]) {
      const { oc, cards, turn } = await chatInMode('default', { answer });
      oc.emit(permissionAsked('per_s', 'ses_main', 'skill_learn', ['skill:weekly-report'], { card }));
      await until(() => oc.answers().length === 1);
      expect(cards[0].card.toolName).toBe('LearnSkill');
      expect(oc.answers()[0].body).toEqual(body);
      oc.finishTurn();
      await turn;
    }
  });

  // Board H1: a browser step for real shows its card in Bypass too, and the page's no carries no words.
  test("a browser step for real: Bypass still shows the card; an ordinary step goes through; a no is plain", async () => {
    const card = { toolName: 'Browser', input: { action: 'click', ref: 'e3', question: 'Click “Place order” on shop.example?', real: ['Golaam says: places the order'] } };
    for (const [answer, body] of [
      [{ behavior: 'deny', message: 'Denied in the Golaam web UI.' }, { reply: 'reject' }],
      [{ behavior: 'allow' }, { reply: 'once' }],
    ]) {
      const { oc, cards, turn } = await chatInMode('bypassPermissions', { answer });
      oc.emit(permissionAsked('per_r', 'ses_main', 'browser_real', ['shop.example'], { card }));
      await until(() => oc.answers().length === 1);
      expect(cards).toHaveLength(1);
      expect(cards[0].card.toolName).toBe('Browser');
      expect(cards[0].card.always).toBeUndefined();
      expect(oc.answers()[0].body).toEqual(body);
      oc.finishTurn();
      await turn;
    }
    const { oc, cards, turn } = await chatInMode('bypassPermissions');
    oc.emit(permissionAsked('per_o', 'ses_main', 'browser', ['shop.example'], { card: { toolName: 'Browser', input: {} } }));
    await until(() => oc.answers().length === 1);
    expect(cards).toHaveLength(0);
    expect(oc.answers()[0].body).toEqual({ reply: 'once' });
    oc.finishTurn();
    await turn;
  });

  test('Never ask: an ask is refused without a card', async () => {
    const { oc, cards, turn } = await chatInMode('dontAsk');
    oc.emit(permissionAsked('per_3', 'ses_main', 'doom_loop', ['read'], {}));
    await until(() => oc.answers().length === 1);
    expect(cards).toHaveLength(0);
    expect(oc.answers()[0].body).toEqual({ reply: 'reject' });
    oc.finishTurn();
    await turn;
  });

  test('changing the mode mid-chat sets the new rules before the next message; Plan only uses the plan agent', async () => {
    const { oc, engine, turn } = await chatInMode('default');
    oc.finishTurn();
    await turn;
    const next = engine.runTurn({ chatId: 'chat1', cwd: 'C:/demo', message: 'plan it', send: () => {}, mode: 'plan' });
    await until(() => oc.calls.filter(c => c.path.endsWith('/message')).length === 2);
    const patch = oc.calls.find(c => c.method === 'PATCH');
    expect(patch.path).toBe('/session/ses_main');
    expect(decide(patch.body.permission, { permission: 'bash', patterns: ['ls'] })).toBe('ask');
    expect(oc.calls.filter(c => c.path.endsWith('/message'))[1].body.agent).toBe('plan');
    expect(oc.calls.filter(c => c.method === 'POST' && c.path === '/session')).toHaveLength(1);
    oc.finishTurn();
    await next;
  });

  // Step 7 (U5): OpenCode asks "edit" for a new file too; the card says it is saved, not edited.
  test("an edit's card says whether the file is new: marked isNew only when it does not exist yet", async () => {
    const { oc, cards, turn } = await chatInMode('default');
    const here = path.join(os.tmpdir(), `gn-u5-${Date.now()}`);
    fs.mkdirSync(here, { recursive: true });
    const old = path.join(here, 'old.txt');
    fs.writeFileSync(old, 'x');
    oc.emit(permissionAsked('per_new', 'ses_main', 'edit', ['story.txt'], { filepath: path.join(here, 'story.txt') }));
    oc.emit(permissionAsked('per_old', 'ses_main', 'edit', ['old.txt'], { filepath: old }));
    await until(() => oc.answers().length === 2);
    expect(cards[0].card.input.isNew).toBe(true);
    expect(cards[1].card.input.isNew).toBeUndefined();
    fs.rmSync(here, { recursive: true, force: true });
    oc.finishTurn();
    await turn;
  });

  test('Plan only: an edit is refused at once, without a card', async () => {
    const { oc, cards, turn } = await chatInMode('plan');
    oc.emit(permissionAsked('per_p', 'ses_main', 'edit', ['a.js'], { filepath: 'C:/demo/a.js' }));
    await until(() => oc.answers().length === 1);
    expect(cards).toHaveLength(0);
    expect(oc.answers()[0].body).toEqual({ reply: 'reject' });
    oc.finishTurn();
    await turn;
  });

  // Seen live 2026-09-30: OpenCode adds a mode's rules after the old ones, and
  // a helper copies every deny its parent's session holds. After "Never ask"
  // then "Ask each time", the helper carried `* deny` and could do nothing.
  test('no mode leaves a deny on the chat for a helper to copy later', async () => {
    const { oc, engine, turn } = await chatInMode('dontAsk');
    oc.finishTurn();
    await turn;
    for (const mode of ['plan', 'default']) {
      const next = engine.runTurn({ chatId: 'chat1', cwd: 'C:/demo', message: 'go', send: () => {}, mode });
      await until(() => oc.calls.filter(c => c.path.endsWith('/message')).length === (mode === 'plan' ? 2 : 3));
      oc.finishTurn();
      await next;
    }
    const given = oc.calls.filter(c => (c.method === 'POST' && c.path === '/session') || c.method === 'PATCH');
    expect(given).toHaveLength(3);
    for (const call of given) expect(call.body.permission.filter(r => r.action === 'deny')).toEqual([]);
  });
});

describe("helpers follow the chat's mode", () => {
  test('a helper reads without asking; its command is asked in the chat', async () => {
    const { oc, cards, turn } = await chatInMode('default');
    oc.emit({ type: 'session.created', properties: { sessionID: 'ses_help', info: { id: 'ses_help', parentID: 'ses_main' } } });
    oc.emit(permissionAsked('per_4', 'ses_help', 'read', ['src/a.js']));
    oc.emit(permissionAsked('per_5', 'ses_help', 'bash', ['ls *'], { command: 'ls -la' }));
    await until(() => oc.answers().length === 2);
    const byId = Object.fromEntries(oc.answers().map(a => [a.path.split('/')[2], a.body.reply]));
    expect(byId).toEqual({ per_4: 'once', per_5: 'once' });
    expect(cards.map(c => c.card.toolName)).toEqual(['Bash']);
    oc.finishTurn();
    await turn;
  });

  test("a helper's helper is the same chat's, found through its parents", async () => {
    const { oc, cards, turn } = await chatInMode('dontAsk', {
      sessions: { ses_deep: { id: 'ses_deep', parentID: 'ses_help2', directory: 'C:/demo' }, ses_help2: { id: 'ses_help2', parentID: 'ses_main', directory: 'C:/demo' } },
    });
    oc.emit(permissionAsked('per_6', 'ses_deep', 'bash', ['curl *'], { command: 'curl x' }));
    oc.emit(permissionAsked('per_7', 'ses_deep', 'read', ['a.js']));
    await until(() => oc.answers().length === 2);
    const byId = Object.fromEntries(oc.answers().map(a => [a.path.split('/')[2], a.body.reply]));
    expect(byId).toEqual({ per_6: 'reject', per_7: 'once' });
    expect(cards).toHaveLength(0);
    oc.finishTurn();
    await turn;
  });

  test('an ask from a session no chat owns (the Golaam terminal\'s) is left to whoever started it: never answered here, never a yes', async () => {
    const { oc, cards, turn } = await chatInMode('bypassPermissions', {
      sessions: { ses_other: { id: 'ses_other', directory: 'D:/else' } },
    });
    oc.emit(permissionAsked('per_8', 'ses_other', 'bash', ['ls'], { command: 'ls' }));
    oc.emit({ type: 'question.asked', properties: { id: 'que_9', sessionID: 'ses_other', questions: [{ question: 'Which?', header: 'Which', options: [{ label: 'A', description: '' }] }], tool: { messageID: 'm', callID: 'c' } } });
    // Its own chat's asks still are answered, after it: so the two above had their turn.
    oc.emit(permissionAsked('per_9', 'ses_main', 'bash', ['ls'], { command: 'ls' }));
    await until(() => oc.answers().length === 1);
    await new Promise(r => setTimeout(r, 50));
    expect(oc.answers().map(a => a.path)).toEqual(['/permission/per_9/reply']);
    expect(cards).toHaveLength(0);
    oc.finishTurn();
    await turn;
  });
});

describe("the Golaam terminal's chats follow the mode picked in the terminal", () => {
  const sessions = {
    ses_term: { id: 'ses_term', directory: 'D:/work' },
    ses_help: { id: 'ses_help', directory: 'D:/work', parentID: 'ses_term' },
  };
  const engineWith = () => {
    const oc = fakeOpenCode({ sessions });
    const cards = [];
    const engine = createOpenCode({
      repoRoot: 'C:/golaam', env: {}, spawn: oc.spawn, fetchImpl: oc.fetchImpl, bun: 'bun',
      ask: async (chatId, card) => { cards.push({ chatId, card }); return { behavior: 'allow' }; },
    });
    return { oc, cards, engine };
  };
  const patches = oc => oc.calls.filter(c => c.method === 'PATCH' && c.path === '/session/ses_term');

  test("setting a mode gives the chat's session that mode's rules, in its own folder, as the page does", async () => {
    const { oc, engine } = engineWith();
    expect(await engine.setTerminalMode('ses_term', 'acceptEdits')).toEqual({ mode: 'acceptEdits', agent: 'build' });
    const [patch] = patches(oc);
    expect(patch.directory).toBe('D:/work');
    expect(decide(patch.body.permission, { permission: 'edit', patterns: ['a.js'] })).toBe('once');
    expect(decide(patch.body.permission, { permission: 'bash', patterns: ['ls'] })).toBe('ask');
    // The same mode again changes nothing (OpenCode appends every PATCH's rules).
    await engine.setTerminalMode('ses_term', 'acceptEdits');
    expect(patches(oc)).toHaveLength(1);
    engine.stop();
  });

  test('Plan first answers with the plan agent; an unknown mode is refused', async () => {
    const { engine } = engineWith();
    expect(await engine.setTerminalMode('ses_term', 'plan')).toEqual({ mode: 'plan', agent: 'plan' });
    await expect(engine.setTerminalMode('ses_term', 'yolo')).rejects.toThrow();
    engine.stop();
  });

  test("its asks are answered from the mode; what the mode leaves to the user stays with the terminal's own card", async () => {
    const { oc, cards, engine } = engineWith();
    await engine.setTerminalMode('ses_term', 'acceptEdits');
    oc.emit(permissionAsked('per_t1', 'ses_term', 'bash', ['ls'], { command: 'ls' })); // asks: left alone
    oc.emit(permissionAsked('per_t2', 'ses_term', 'edit', ['a.js'], {})); // allowed by the mode
    oc.emit(permissionAsked('per_t3', 'ses_help', 'read', ['b.js'], {})); // a helper: follows its chat
    await until(() => oc.answers().length === 2);
    await new Promise(r => setTimeout(r, 50));
    expect(oc.answers().map(a => [a.path, a.body.reply, a.directory])).toEqual([
      ['/permission/per_t2/reply', 'once', 'D:/work'],
      ['/permission/per_t3/reply', 'once', 'D:/work'],
    ]);
    expect(cards).toHaveLength(0);
    engine.stop();
  });

  test('Never ask: commands and questions are refused here, no card anywhere', async () => {
    const { oc, cards, engine } = engineWith();
    await engine.setTerminalMode('ses_term', 'dontAsk');
    oc.emit(permissionAsked('per_t4', 'ses_term', 'bash', ['rm *'], { command: 'rm -rf x' }));
    oc.emit({ type: 'question.asked', properties: { id: 'que_t5', sessionID: 'ses_term', questions: [{ question: 'Which?', header: 'Which', options: [{ label: 'A', description: '' }] }], tool: { messageID: 'm', callID: 'c' } } });
    await until(() => oc.answers().length === 2);
    expect(oc.answers().map(a => [a.path, a.body?.reply ?? null])).toEqual([
      ['/permission/per_t4/reply', 'reject'],
      ['/question/que_t5/reject', null],
    ]);
    expect(cards).toHaveLength(0);
    engine.stop();
  });

  test('asks that came before the mode was known (a fast first step) are answered once it is', async () => {
    const oc = fakeOpenCode({ sessions, pending: [
      { id: 'per_e1', sessionID: 'ses_term', permission: 'edit', patterns: ['a.js'], always: [], metadata: {} },
      { id: 'per_e2', sessionID: 'ses_help', permission: 'bash', patterns: ['ls'], always: [], metadata: {} },
      { id: 'per_e3', sessionID: 'ses_other', permission: 'edit', patterns: ['b.js'], always: [], metadata: {} },
    ] });
    const engine = createOpenCode({ repoRoot: 'C:/golaam', env: {}, spawn: oc.spawn, fetchImpl: oc.fetchImpl, bun: 'bun' });
    await engine.setTerminalMode('ses_term', 'acceptEdits');
    await until(() => oc.answers().length === 1);
    await new Promise(r => setTimeout(r, 50));
    // The edit is allowed by the mode; the helper's command is still the terminal's to ask; another session is not ours.
    expect(oc.answers().map(a => [a.path, a.body.reply])).toEqual([['/permission/per_e1/reply', 'once']]);
    engine.stop();
  });

  test("a page chat's session keeps the page's mode: the terminal cannot change it", async () => {
    const { oc, engine, turn } = await chatInMode('default');
    expect(await engine.setTerminalMode('ses_main', 'bypassPermissions')).toEqual({ mode: 'default', agent: 'build', page: true });
    expect(oc.calls.filter(c => c.method === 'PATCH')).toHaveLength(0);
    oc.finishTurn();
    await turn;
  });
});

describe("the model's questions", () => {
  const asked = {
    type: 'question.asked',
    properties: {
      id: 'que_1', sessionID: 'ses_main',
      questions: [{ question: 'Which colour?', header: 'Colour', options: [{ label: 'Red', description: '' }, { label: 'Blue', description: '' }] }],
      tool: { messageID: 'msg', callID: 'call_q' },
    },
  };

  test("are asked in the chat's question card, and the answer goes back", async () => {
    const { oc, cards, turn } = await chatInMode('bypassPermissions', { answer: { behavior: 'allow', answers: { 'Which colour?': 'Blue' } } });
    oc.emit(asked);
    await until(() => oc.answers().length === 1);
    expect(cards[0].card.toolName).toBe('AskUserQuestion');
    expect(oc.answers()[0]).toMatchObject({ path: '/question/que_1/reply', directory: 'C:/demo', body: { answers: [['Blue']] } });
    oc.finishTurn();
    await turn;
  });

  test('a skipped question, or one under Never ask, is rejected', async () => {
    const skipped = await chatInMode('default', { answer: { behavior: 'deny' } });
    skipped.oc.emit(asked);
    await until(() => skipped.oc.answers().length === 1);
    expect(skipped.oc.answers()[0].path).toBe('/question/que_1/reject');
    skipped.oc.finishTurn();
    await skipped.turn;

    const never = await chatInMode('dontAsk');
    never.oc.emit(asked);
    await until(() => never.oc.answers().length === 1);
    expect(never.cards).toHaveLength(0);
    expect(never.oc.answers()[0].path).toBe('/question/que_1/reject');
    never.oc.finishTurn();
    await never.turn;
  });
});

describe('for a provider that runs its own tools (Claude on the plan)', () => {
  test("a session's chat, mode and folder, helpers included", async () => {
    const { oc, engine, turn } = await chatInMode('acceptEdits', {
      sessions: { ses_kid: { id: 'ses_kid', parentID: 'ses_main', directory: 'C:/demo' } },
    });
    expect(await engine.chatFor('ses_main')).toEqual({ chatId: 'chat1', mode: 'acceptEdits', cwd: 'C:/demo' });
    expect((await engine.chatFor('ses_kid')).chatId).toBe('chat1');
    expect(await engine.chatFor('ses_unknown')).toBeNull();
    oc.finishTurn();
    await turn;
  });

  test("its asks reach the chat's card; Never ask and no chat answer no without one", async () => {
    const shown = await chatInMode('default');
    expect(await shown.engine.askFor('ses_main', { toolName: 'Bash', input: { command: 'ls' } })).toEqual({ behavior: 'allow' });
    expect(shown.cards[0]).toEqual({ chatId: 'chat1', card: { toolName: 'Bash', input: { command: 'ls' } } });
    expect((await shown.engine.askFor('ses_unknown', { toolName: 'Bash' })).behavior).toBe('deny');
    shown.oc.finishTurn();
    await shown.turn;

    const never = await chatInMode('dontAsk');
    expect((await never.engine.askFor('ses_main', { toolName: 'Bash' })).behavior).toBe('deny');
    expect(never.cards).toHaveLength(0);
    never.oc.finishTurn();
    await never.turn;
  });
});

describe('restarting OpenCode (a provider added or removed in Settings)', () => {
  // Fake OpenCodes: each spawn is a new server on its own port; its event
  // stream stays open until aborted, and every opening is counted.
  function servers() {
    const spawned = [];
    const streams = {}; // base -> times /global/event was opened
    const spawn = (cmd, args, opts) => {
      const child = new EventEmitter();
      child.stdout = new EventEmitter();
      child.stderr = new EventEmitter();
      child.env = opts.env;
      child.port = 5000 + spawned.length;
      child.exitOnKill = true;
      child.kill = () => { child.exited = true; if (child.exitOnKill) setTimeout(() => child.emit('exit', 0), 5); };
      spawned.push(child);
      setTimeout(() => child.stdout.emit('data', `opencode server listening on http://127.0.0.1:${child.port}\n`), 0);
      return child;
    };
    const fetchImpl = async (url, opts = {}) => {
      const u = new URL(url);
      if (u.pathname === '/global/event') {
        streams[u.origin] = (streams[u.origin] ?? 0) + 1;
        const signal = opts.signal;
        return {
          body: {
            async *[Symbol.asyncIterator]() {
              await new Promise(r => { if (signal?.aborted) r(); else signal?.addEventListener('abort', r, { once: true }); });
              throw new Error('aborted');
            },
          },
        };
      }
      box.asked?.push(`${u.origin}${u.pathname}`);
      return { ok: true, status: 200, text: async () => '{}' };
    };
    const box = { spawned, streams, spawn, fetchImpl, asked: null };
    return box;
  }

  test('the new OpenCode gets its config and env read afresh; an undefined env value is taken out', async () => {
    const s = servers();
    let token = null;
    const engine = createOpenCode({
      repoRoot: 'C:/golaam', env: { CLAUDE_CODE_OAUTH_TOKEN: 'stray', KEEP: '1' }, spawn: s.spawn, fetchImpl: s.fetchImpl, bun: 'bun',
      extraConfig: async () => (token ? { provider: { 'claude-plan': { name: 'Claude (your plan)' } } } : {}),
      extraEnv: async () => ({ CLAUDE_CODE_OAUTH_TOKEN: token ?? undefined }),
    });
    await engine.start();
    expect('CLAUDE_CODE_OAUTH_TOKEN' in s.spawned[0].env).toBe(false);
    expect(JSON.parse(s.spawned[0].env.OPENCODE_CONFIG_CONTENT).provider).toBeUndefined();
    token = 'plan-token';
    const base = await engine.restart();
    expect(base).toBe('http://127.0.0.1:5001');
    expect(s.spawned[1].env.CLAUDE_CODE_OAUTH_TOKEN).toBe('plan-token');
    expect(s.spawned[1].env.KEEP).toBe('1');
    expect(JSON.parse(s.spawned[1].env.OPENCODE_CONFIG_CONTENT).provider['claude-plan'].name).toBe('Claude (your plan)');
    engine.stop();
  });

  // Found live (2026-12-16, Models for this computer): "Set it yourself", then "Use what Golaam reads", restarted
  // the engine twice within seconds; the second came while the first's engine was still starting (its env is
  // read before it is spawned), saw no engine to stop, and started another: two engines, one left running.
  test('two restarts close together: they take turns, and one engine is left running', async () => {
    const s = servers();
    const engine = createOpenCode({ repoRoot: 'C:/golaam', env: {}, spawn: s.spawn, fetchImpl: s.fetchImpl, bun: 'bun', restartWaitMs: 50 });
    await engine.start();
    const [a, b] = await Promise.all([engine.restart(), engine.restart()]);
    const running = s.spawned.filter(c => !c.exited);
    expect(running).toHaveLength(1);
    expect(b).toBe(`http://127.0.0.1:${running[0].port}`);
    expect(a).toBeTruthy();
    engine.stop();
  });

  // The Next terminal is attached to the engine's address, given once when it
  // opens: an engine back on another port left it with "Unable to connect".
  test('a restart brings the engine back on the same port; if that port is taken, on any free one', async () => {
    const spawned = [];
    let taken = false;
    const spawn = (cmd, args) => {
      const child = new EventEmitter();
      child.stdout = new EventEmitter();
      child.stderr = new EventEmitter();
      child.args = args;
      child.kill = () => setTimeout(() => child.emit('exit', 0), 5);
      spawned.push(child);
      const asked = Number(args[args.indexOf('--port') + 1]);
      setTimeout(() => {
        if (asked && taken) {
          child.stderr.emit('data', `Failed to start server. Is port ${asked} in use?\n`);
          child.emit('exit', 1);
        } else child.stdout.emit('data', `opencode server listening on http://127.0.0.1:${asked || 6000 + spawned.length}\n`);
      }, 0);
      return child;
    };
    const s = servers();
    const engine = createOpenCode({ repoRoot: 'C:/golaam', env: {}, spawn, fetchImpl: s.fetchImpl, bun: 'bun', restartWaitMs: 50 });
    const first = await engine.start();
    expect(spawned[0].args.slice(spawned[0].args.indexOf('--port'), spawned[0].args.indexOf('--port') + 2)).toEqual(['--port', '0']);
    expect(await engine.restart()).toBe(first);
    expect(spawned[1].args[spawned[1].args.indexOf('--port') + 1]).toBe(new URL(first).port);
    taken = true;
    const moved = await engine.restart();
    expect(spawned).toHaveLength(4);
    expect(spawned[3].args[spawned[3].args.indexOf('--port') + 1]).toBe('0');
    expect(moved).not.toBe(first);
    expect(await engine.request('/path').then(() => true)).toBe(true);
    engine.stop();
  });

  // OpenCode colours its errors for a terminal; Activity printed the codes as they were
  // ("[91m[1mError: [0mUnexpected error database is locked", the user's screenshot, 2026-11-26).
  test('an engine that stops before it is ready is said in plain words, without terminal colour codes', async () => {
    const spawn = () => {
      const child = new EventEmitter();
      child.stdout = new EventEmitter();
      child.stderr = new EventEmitter();
      child.kill = () => {};
      setTimeout(() => {
        child.stderr.emit('data', '\u001b[91m\u001b[1mError: \u001b[0mUnexpected error database is locked\n');
        child.emit('exit', 1);
      }, 0);
      return child;
    };
    const engine = createOpenCode({ repoRoot: 'C:/golaam', env: {}, spawn, fetchImpl: servers().fetchImpl, bun: 'bun' });
    const err = await engine.start().then(() => null, e => e);
    expect(err.message).toBe("Golaam's engine stopped before it was ready (exit 1). Error: Unexpected error database is locked");
    expect(err.message).not.toContain('\u001b');
  });

  // Found live (2026-12-14): a brand-new home's first start took 2 min 37 s (Bun compiling the engine). The
  // 90 s limit failed the one shared start while the engine went on starting, and nothing cleared it: once ready,
  // every request still said "did not start within 90 seconds" until Golaam was restarted. A newcomer's first
  // start is a new home. Now the limit is only how long one request waits.
  test('a slow first start: a request that waits too long hears it is still starting; once ready, requests work', async () => {
    const s = servers();
    const slow = (cmd, args, opts) => {
      const child = new EventEmitter();
      child.stdout = new EventEmitter();
      child.stderr = new EventEmitter();
      child.kill = () => setTimeout(() => child.emit('exit', 0), 5);
      s.spawned.push(child);
      setTimeout(() => child.stdout.emit('data', 'opencode server listening on http://127.0.0.1:5400\n'), 150);
      return child;
    };
    const engine = createOpenCode({ repoRoot: 'C:/golaam', env: {}, spawn: slow, fetchImpl: s.fetchImpl, bun: 'bun', startWaitMs: 40 });
    const first = await engine.request('/path').then(() => null, e => e);
    expect(first?.message).toContain('still starting');
    await new Promise(r => setTimeout(r, 200));
    s.asked = [];
    await engine.request('/path');
    expect(s.asked).toEqual(['http://127.0.0.1:5400/path']);
    expect(s.spawned).toHaveLength(1);
    engine.stop();
  });

  test('an old OpenCode that stops late does not wipe out the new one', async () => {
    const s = servers();
    const engine = createOpenCode({ repoRoot: 'C:/golaam', env: {}, spawn: s.spawn, fetchImpl: s.fetchImpl, bun: 'bun', restartWaitMs: 20 });
    await engine.start();
    s.spawned[0].exitOnKill = false; // the old one is slow to go
    await engine.restart();
    s.spawned[0].emit('exit', 0); // ...and goes now, after the new one is up
    // Still the new one: a request reaches port 5001, and no third OpenCode starts.
    s.asked = [];
    await engine.request('/path');
    expect(s.asked).toEqual(['http://127.0.0.1:5001/path']);
    expect(s.spawned).toHaveLength(2);
    engine.stop();
  });

  test("OpenCode's provider list (its whole catalogue) is read once a minute, and afresh after a restart", async () => {
    const s = servers();
    let reads = 0;
    const fetchImpl = async (url, opts) => {
      if (new URL(url).pathname === '/provider') {
        reads++;
        return { ok: true, status: 200, text: async () => JSON.stringify({ all: [{ id: 'nvidia', name: 'Nvidia', models: {} }], connected: ['nvidia'] }) };
      }
      return s.fetchImpl(url, opts);
    };
    const engine = createOpenCode({ repoRoot: 'C:/golaam', env: {}, spawn: s.spawn, fetchImpl, bun: 'bun' });
    expect((await engine.providers())[0].name).toBe('Nvidia');
    await engine.providers();
    await engine.providers();
    expect(reads).toBe(1);
    await engine.restart();
    await engine.providers();
    expect(reads).toBe(2);
    engine.stop();
  });

  test("a model marked golaamHidden (ChatGPT Web's titles model) is never offered in the picker", async () => {
    const s = servers();
    const fetchImpl = async (url, opts) => {
      if (new URL(url).pathname === '/provider') {
        return { ok: true, status: 200, text: async () => JSON.stringify({ all: [{ id: 'chatgpt-web', name: 'ChatGPT Web', models: { medium: { options: {} }, titles: { options: { golaamHidden: true } } } }], connected: ['chatgpt-web'] }) };
      }
      return s.fetchImpl(url, opts);
    };
    const engine = createOpenCode({ repoRoot: 'C:/golaam', env: {}, spawn: s.spawn, fetchImpl, bun: 'bun' });
    expect((await engine.providers())[0].models).toEqual(['medium']);
    engine.stop();
  });

  test('each start of the engine tells onReady its address and password (the Golaam terminal attaches with them)', async () => {
    const s = servers();
    const ready = [];
    let auth = null;
    const fetchImpl = async (url, opts = {}) => { auth ??= opts.headers?.authorization ?? opts.headers?.Authorization ?? null; return s.fetchImpl(url, opts); };
    const engine = createOpenCode({ repoRoot: 'C:/golaam', env: {}, spawn: s.spawn, fetchImpl, bun: 'bun', onReady: info => ready.push(info) });
    await engine.request('/path');
    await engine.restart();
    await engine.request('/path');
    expect(ready.map(r => r.url)).toEqual(['http://127.0.0.1:5000', 'http://127.0.0.1:5001']);
    expect(ready[0].password).toBe(ready[1].password);
    expect(auth).toBe(`Basic ${Buffer.from(`opencode:${ready[0].password}`).toString('base64')}`);
    engine.stop();
  });

  test("an engine request that fails says Golaam's engine, never OpenCode (the all-Golaam sweep)", async () => {
    const s = servers();
    const fetchImpl = async (url, opts) => {
      if (new URL(url).pathname === '/session') return { ok: false, status: 500, text: async () => 'boom' };
      return s.fetchImpl(url, opts);
    };
    const engine = createOpenCode({ repoRoot: 'C:/golaam', env: {}, spawn: s.spawn, fetchImpl, bun: 'bun' });
    const err = await engine.request('/session').catch(e => e);
    expect(err.message).toBe("Golaam's engine answered 500 (GET /session): boom");
    engine.stop();
  });

  test('a model its provider refused (routes/fallback.mjs) leaves the pickers at once, even within the minute the list is kept', async () => {
    const s = servers();
    const fetchImpl = async (url, opts) => {
      if (new URL(url).pathname === '/provider') {
        return { ok: true, status: 200, text: async () => JSON.stringify({ all: [{ id: 'github-copilot', name: 'GitHub Copilot', models: { 'gpt-5-mini': {}, 'copilot-search-a': {} } }], connected: ['github-copilot'] }) };
      }
      return s.fetchImpl(url, opts);
    };
    const refused = new Set();
    const engine = createOpenCode({ repoRoot: 'C:/golaam', env: {}, spawn: s.spawn, fetchImpl, bun: 'bun', hideModel: (provider, model) => refused.has(`${provider}/${model}`) });
    expect((await engine.providers())[0].models).toEqual(['gpt-5-mini', 'copilot-search-a']);
    refused.add('github-copilot/copilot-search-a');
    expect((await engine.providers())[0].models).toEqual(['gpt-5-mini']);
    engine.stop();
  });

  test('after a restart, exactly one event stream follows the new OpenCode', async () => {
    const s = servers();
    const engine = createOpenCode({ repoRoot: 'C:/golaam', env: {}, spawn: s.spawn, fetchImpl: s.fetchImpl, bun: 'bun' });
    await engine.start();
    await new Promise(r => setTimeout(r, 20));
    await engine.restart();
    // Past the 1 s reconnect delay: the old stream must not reconnect to the new server.
    await new Promise(r => setTimeout(r, 1300));
    expect(s.streams['http://127.0.0.1:5000']).toBe(1);
    expect(s.streams['http://127.0.0.1:5001']).toBe(1);
    engine.stop();
  });
});

describe("Golaam's OpenCode config", () => {
  test('every agent asks for everything, as the last rule; what the env gave is kept', () => {
    expect(JSON.parse(configContent(undefined))).toEqual({ permission: { '*': 'ask' } });
    const merged = JSON.parse(configContent(JSON.stringify({ model: 'x', permission: { '*': 'allow', bash: 'allow' } })));
    expect(merged.model).toBe('x');
    expect(Object.entries(merged.permission)).toEqual([['bash', 'allow'], ['*', 'ask']]);
    expect(JSON.parse(configContent('not json'))).toEqual({ permission: { '*': 'ask' } });
  });

  test("every setting Golaam gives reaches OpenCode, not only providers and plugins (Zen off, sharing off)", () => {
    const out = JSON.parse(configContent(JSON.stringify({ model: 'x', share: 'auto' }), { disabled_providers: ['opencode', 'opencode-go'], share: 'disabled' }));
    expect(out.disabled_providers).toEqual(['opencode', 'opencode-go']);
    expect(out.share).toBe('disabled');
    expect(out.model).toBe('x');
    expect(out.permission['*']).toBe('ask');
  });

  test('OpenCode is started with it', async () => {
    let seen = null;
    const oc = fakeOpenCode();
    const engine = createOpenCode({
      repoRoot: 'C:/golaam', env: { KEEP: '1' }, fetchImpl: oc.fetchImpl, bun: 'bun',
      spawn: (cmd, args, opts) => { seen = opts.env; return oc.spawn(); },
    });
    await engine.start();
    expect(seen.KEEP).toBe('1');
    expect(JSON.parse(seen.OPENCODE_CONFIG_CONTENT).permission['*']).toBe('ask');
    // Never Claude Code's files (~/.claude/CLAUDE.md, ~/.claude/skills).
    expect(seen.OPENCODE_DISABLE_CLAUDE_CODE).toBe('1');
    // A deleted chat (off the record, or any) leaves no readable bytes in the engine's database.
    expect(seen.OPENCODE_SECURE_DELETE).toBe('1');
    // OpenCode's own updater never runs inside Golaam: from v1.19.5 it offers OpenCode 2.0, which
    // deletes the engine Golaam runs on (measured 2026-10-28). Golaam is updated its own way.
    expect(seen.OPENCODE_DISABLE_AUTOUPDATE).toBe('1');
    // Its log keeps warnings and errors only: at INFO it wrote every step's details (a command, a
    // search, a file's name) of every chat to one file that grows forever (measured 2026-10-23).
    expect(seen.OPENCODE_LOG_LEVEL).toBe('WARN');
    // ...unless asked for while looking into a problem.
    const loud = fakeOpenCode();
    let loudEnv = null;
    await createOpenCode({ repoRoot: 'C:/golaam', env: { OPENCODE_LOG_LEVEL: 'INFO' }, fetchImpl: loud.fetchImpl, bun: 'bun', spawn: (c, a, o) => { loudEnv = o.env; return loud.spawn(); } }).start();
    expect(loudEnv.OPENCODE_LOG_LEVEL).toBe('INFO');
  });

  test("OpenCode's folders are always inside golaam-next's home, never OpenCode's defaults", async () => {
    let seen = null;
    const oc = fakeOpenCode();
    const engine = createOpenCode({
      repoRoot: 'C:/golaam', env: { GOLAAM_CONFIG_DIR: 'C:/h/.golaam-next', XDG_DATA_HOME: 'C:/shared/xdg' }, fetchImpl: oc.fetchImpl, bun: 'bun',
      spawn: (cmd, args, opts) => { seen = opts.env; return oc.spawn(); },
    });
    await engine.start();
    expect(seen.XDG_DATA_HOME.replaceAll('\\', '/')).toBe('C:/h/.golaam-next/opencode/data');
    expect(seen.XDG_CONFIG_HOME.replaceAll('\\', '/')).toBe('C:/h/.golaam-next/opencode/config');
    expect(seen.XDG_CACHE_HOME.replaceAll('\\', '/')).toBe('C:/h/.golaam-next/opencode/cache');
    expect(seen.XDG_STATE_HOME.replaceAll('\\', '/')).toBe('C:/h/.golaam-next/opencode/state');
  });
});

describe("a bot's switches (golaam/bots: what it may not use)", () => {
  test('real deny rules after the mode, hidden from the model; still last after a mode change; gone when switched back on', async () => {
    const oc = fakeOpenCode();
    const engine = createOpenCode({ repoRoot: 'C:/golaam', env: {}, spawn: oc.spawn, fetchImpl: oc.fetchImpl, bun: 'bun', ask: async () => ({ behavior: 'allow' }) });
    const send = (mode, deny) => engine.runTurn({ chatId: 'bot_kit', cwd: 'C:/demo', message: 'go', send: () => {}, mode, deny });
    const turns = () => oc.calls.filter(c => c.path.endsWith('/message')).length;
    const deny = { tools: ['Browser'], skills: ['studio*'] };
    let t = send('bypassPermissions', deny);
    await until(() => turns() === 1);
    const made = oc.calls.find(c => c.method === 'POST' && c.path === '/session').body.permission;
    expect(made.slice(-2)).toEqual([{ permission: 'Browser', pattern: '*', action: 'deny' }, { permission: 'skill', pattern: 'studio*', action: 'deny' }]);
    expect(decide(made, { permission: 'Browser', patterns: ['open'] })).toBe('reject');
    expect(decide(made, { permission: 'skill', patterns: ['studio-short'] })).toBe('reject');
    expect(decide(made, { permission: 'skill', patterns: ['reach'] })).toBe('once');
    oc.finishTurn(); await t;
    // A mode change: the deny is sent again, after the new mode's "*".
    t = send('default', deny);
    await until(() => turns() === 2);
    const patch = oc.calls.filter(c => c.method === 'PATCH').at(-1).body.permission;
    expect(patch.at(-2)).toEqual({ permission: 'Browser', pattern: '*', action: 'deny' });
    oc.finishTurn(); await t;
    // Switched back on: a PATCH without it; the new "*" now comes last for Browser.
    t = send('default', { tools: [], skills: [] });
    await until(() => turns() === 3);
    const all = oc.calls.filter(c => (c.method === 'POST' && c.path === '/session') || c.method === 'PATCH').flatMap(c => c.body.permission);
    expect(decide(all, { permission: 'Browser', patterns: ['open'] })).toBe('ask');
    oc.finishTurn(); await t;
  });
});

// Board "Batch 1, drawn", B: history search says where you typed each message. The engine
// knows it only while it runs, so it tells the server, which writes it down (routes/chat-screens.mjs).
describe('which screen a chat started on', () => {
  test('a page chat (new or continued) is the page; a terminal chat is the terminal', async () => {
    const oc = fakeOpenCode({ sessions: { ses_term: { id: 'ses_term', directory: 'D:/work' } } });
    const seen = [];
    const engine = createOpenCode({
      repoRoot: 'C:/golaam', env: {}, spawn: oc.spawn, fetchImpl: oc.fetchImpl, bun: 'bun',
      onChatScreen: (sessionID, screen) => seen.push([sessionID, screen]),
    });
    void engine.runTurn({ chatId: 'chat1', cwd: 'C:/demo', message: 'hi', send: () => {}, mode: 'default' });
    await until(() => oc.calls.some(c => c.path.endsWith('/message')));
    void engine.runTurn({ chatId: 'chat2', cwd: 'C:/demo', message: 'again', send: () => {}, mode: 'default', resume: 'ses_old' });
    await until(() => seen.length >= 2);
    await engine.setTerminalMode('ses_term', 'acceptEdits');
    expect(seen).toEqual([['ses_main', 'page'], ['ses_old', 'page'], ['ses_term', 'terminal']]);
    engine.stop();
  });
});

describe('your own lasting rules, in the engine (board "Batch 3, drawn", C)', () => {
  const own = [
    { kind: 'bash', pattern: 'git push --force*', action: 'deny' },
    { kind: 'bash', pattern: 'npm test *', action: 'allow' },
  ];
  const engineWithRules = ({ answer = { behavior: 'allow' }, sessions } = {}) => {
    const oc = fakeOpenCode({ sessions });
    const cards = [];
    const kept = [];
    const engine = createOpenCode({
      repoRoot: 'C:/golaam', env: {}, spawn: oc.spawn, fetchImpl: oc.fetchImpl, bun: 'bun',
      ask: async (chatId, card) => { cards.push({ chatId, card }); return answer; },
      ownRules: () => own,
      onAlwaysAllow: rules => kept.push(...rules),
      alwaysWords: rules => rules.map(r => r.pattern).join(', '),
    });
    return { oc, cards, kept, engine };
  };
  const bashAsk = (id, sessionID, command, always) => ({ ...permissionAsked(id, sessionID, 'bash', [command], { command }), properties: { ...permissionAsked(id, sessionID, 'bash', [command], { command }).properties, always } });

  test('a "never" kind reaches the chat\'s session as an ask, even in Bypass, and its step is refused with no card', async () => {
    const { oc, cards, engine } = engineWithRules();
    const turn = engine.runTurn({ chatId: 'chat1', cwd: 'C:/demo', message: 'hi', send: () => {}, mode: 'bypassPermissions' });
    await until(() => oc.calls.some(c => c.path.endsWith('/message')));
    const made = oc.calls.find(c => c.method === 'POST' && c.path === '/session');
    expect(decide(made.body.permission, { permission: 'bash', patterns: ['ls'] })).toBe('ask');
    expect(decide(made.body.permission, { permission: 'edit', patterns: ['a.js'] })).toBe('once');
    oc.emit(bashAsk('per_n', 'ses_main', 'git push --force origin main', ['git push *']));
    oc.emit(bashAsk('per_y', 'ses_main', 'ls -la', ['ls *']));
    await until(() => oc.answers().length === 2);
    expect(cards).toHaveLength(0);
    expect(oc.answers().map(a => [a.path, a.body.reply])).toEqual([['/permission/per_n/reply', 'reject'], ['/permission/per_y/reply', 'once']]);
    oc.finishTurn();
    await turn;
  });

  test('an "always allow" answers what the mode would ask; "Always allow" on the card names its rule and keeps it', async () => {
    const { oc, cards, kept, engine } = engineWithRules({ answer: { behavior: 'allow', always: true } });
    const turn = engine.runTurn({ chatId: 'chat1', cwd: 'C:/demo', message: 'hi', send: () => {}, mode: 'default' });
    await until(() => oc.calls.some(c => c.path.endsWith('/message')));
    oc.emit(bashAsk('per_t', 'ses_main', 'npm test --watch', ['npm test *']));
    oc.emit(bashAsk('per_b', 'ses_main', 'npm run build', ['npm run *']));
    await until(() => oc.answers().length === 2);
    expect(cards).toHaveLength(1);
    expect(cards[0].card).toMatchObject({ toolName: 'Bash', always: 'npm run *' });
    expect(kept).toEqual([{ kind: 'bash', pattern: 'npm run *', action: 'allow' }]);
    oc.finishTurn();
    await turn;
  });

  test('the terminal\'s own "Allow always" is kept too (today the engine forgets it on a restart)', async () => {
    const { oc, kept, engine } = engineWithRules({ sessions: { ses_term: { id: 'ses_term', directory: 'D:/work' } } });
    const turn = engine.runTurn({ chatId: 'chat1', cwd: 'C:/demo', message: 'hi', send: () => {}, mode: 'default' });
    await until(() => oc.calls.some(c => c.path.endsWith('/message')));
    oc.emit(bashAsk('per_x', 'ses_term', 'cargo build', ['cargo build *']));
    oc.emit({ type: 'permission.replied', properties: { sessionID: 'ses_term', requestID: 'per_x', reply: 'always' } });
    await until(() => kept.length === 1);
    expect(kept).toEqual([{ kind: 'bash', pattern: 'cargo build *', action: 'allow' }]);
    oc.finishTurn();
    await turn;
  });

  test('your rules changed: the terminal\'s chats get the new "never" kinds at once', async () => {
    const { oc, engine } = engineWithRules({ sessions: { ses_term: { id: 'ses_term', directory: 'D:/work' } } });
    await engine.setTerminalMode('ses_term', 'acceptEdits');
    await engine.ownRulesChanged();
    const last = oc.calls.filter(c => c.method === 'PATCH' && c.path === '/session/ses_term').at(-1);
    expect(last.body.permission.at(-1)).toEqual({ permission: 'bash', pattern: '*', action: 'ask' });
    engine.stop();
  });
});
