import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { EventEmitter } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { createApprovalRoutes } from './approvals.mjs';
import * as chatModule from './chat.mjs';
import { isSafeSessionId, makeSSE, newClientSessionId } from './turns.mjs';
import { createWorkspaceStore } from './workspaces.mjs';
import { ATTACH_MAX_BYTES, tooBigWords } from '../public/sections/uploads.mjs';

const { createChatRoutes, uploadName } = chatModule;

// A chat turn runs on the engine (routes/opencode.mjs; its own translation of
// OpenCode's events is covered by opencode.test.mjs). Here the engine is a
// stand-in that records what each turn was handed and answers as told; the
// parked questions are the real ones.
let dir;
let attachDir;
let approvals;
let chat;
let chatDeps;
let liveStreams;
let engine;
let past;

function fakeEngine() {
  const calls = [];
  const aborted = [];
  const forgotten = [];
  let answer = async ({ send }) => {
    send('assistant_delta', { index: '0-0', text: 'Hel' });
    send('assistant_delta', { index: '0-0', text: 'lo' });
    return { durationMs: 7, numTurns: 1, result: 'Hello', isError: false, model: 'nemotron' };
  };
  return {
    calls, aborted, forgotten,
    answerWith(fn) { answer = fn; },
    async runTurn(args) { calls.push(args); return answer(args); },
    async abort(id) { aborted.push(id); return id === 's_chat'; },
    forget(id) { forgotten.push(id); },
    attached: [],
    attach(chatId, sessionID, cwd) { this.attached.push([chatId, sessionID, cwd]); },
  };
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'golaam-chat-'));
  attachDir = join(dir, 'attachments');
  mkdirSync(attachDir, { recursive: true });
  liveStreams = new Map();
  engine = fakeEngine();
  past = [{ id: 'ses_past1', cwd: join(dir, 'past-folder') }];
  const readJson = async req => {
    if (req.body instanceof Error) throw req.body;
    return req.body ?? {};
  };
  approvals = createApprovalRoutes({ readJson, liveStreams, listProviderModels: async () => ({}), isValidProviderSelection: () => true });
  chatDeps = {
    readJson, permissionModes: ['default', 'bypassPermissions'], defaultPermissionMode: 'bypassPermissions',
    isValidProviderSelection: p => typeof p === 'string' && /^[A-Za-z0-9._-]+$/.test(p),
    attachDir, liveStreams,
    findImagePaths: () => [], findVideoPaths: () => [], findAudioPaths: () => [],
    pendingPermissions: approvals.pendingPermissions, pendingFallbacks: approvals.pendingFallbacks,
    settlePermission: approvals.settlePermission, settleFallback: approvals.settleFallback,
    newClientSessionId, isSafeSessionId, makeSSE,
    readSessions: async () => ({ sessions: past }),
    engine,
  };
  chat = createChatRoutes(chatDeps);
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

const withProps = (target, props) => Object.defineProperties(target, Object.getOwnPropertyDescriptors(props));

/** A response that records what was written; `events` parses it as the page does. */
function response() {
  // An emitter ('close': the page hung up), with `events` kept a getter (Object.assign would copy its value).
  return withProps(new EventEmitter(), {
    status: 0, headers: {}, out: '', ended: false,
    writeHead(status, headers = {}) { this.status = status; this.headers = headers; return this; },
    write(chunk) { this.out += chunk; },
    end(chunk = '') { this.out += chunk; this.ended = true; return this; },
    get events() {
      return this.out.split('\n\n').filter(Boolean).map(block => {
        const event = /^event: (.*)$/m.exec(block)?.[1];
        const data = /^data: (.*)$/m.exec(block)?.[1];
        return [event, data ? JSON.parse(data) : undefined];
      });
    },
  });
}

async function post(path, body) {
  const req = Object.assign(new EventEmitter(), { method: 'POST', headers: {}, body });
  const res = response();
  const handled = await chat.handle(req, res, new URL(`http://x${path}`));
  return { handled, res };
}
const turn = (message, extra = {}) => post('/api/chat', { sessionId: 's_chat', provider: 'nvidia', model: 'nemotron', message, ...extra });
const names = res => res.events.map(([e]) => e);

test('only the chat paths; anything else falls through', async () => {
  const req = Object.assign(new EventEmitter(), { method: 'GET', headers: {} });
  expect(await chat.handle(req, response(), new URL('http://x/api/chat'))).toBe(false);
  expect((await post('/api/chats', {})).handled).toBe(false);
  expect((await post('/api/research', {})).handled).toBe(false);
});

describe('a turn', () => {
  test('refuses what it cannot run: bad JSON, no message', async () => {
    const bad = await post('/api/chat', new Error('not json'));
    expect([bad.res.status, bad.res.out]).toEqual([400, 'Bad JSON']);
    const empty = await post('/api/chat', { sessionId: 's_chat' });
    expect([empty.res.status, JSON.parse(empty.res.out)]).toEqual([400, { error: 'message is required' }]);
    expect(engine.calls).toEqual([]);
  });

  test("streams the engine's events as they come, and ends with the model that answered", async () => {
    const { res } = await turn('hello');
    expect(names(res)).toEqual(['session', 'assistant_delta', 'assistant_delta', 'done']);
    expect(res.events[1][1]).toEqual({ index: '0-0', text: 'Hel' });
    expect(res.events.at(-1)[1]).toMatchObject({ result: 'Hello', isError: false, spend: null, model: 'nemotron' });
    expect(res.headers['Content-Type']).toBe('text/event-stream');
    expect(res.ended).toBe(true);
    expect(liveStreams.has('s_chat')).toBe(false);
    expect(engine.calls[0]).toMatchObject({ chatId: 's_chat', provider: 'nvidia', model: 'nemotron', message: 'hello', mode: 'bypassPermissions' });
  });

  test("a turn naming no provider leaves the choice to OpenCode, never the old Golaam's", async () => {
    await post('/api/chat', { sessionId: 's_chat', message: 'hi' });
    await post('/api/chat', { sessionId: 's_chat', provider: 'not a provider!', message: 'hi' });
    expect(engine.calls.map(c => [c.provider, c.model])).toEqual([[undefined, undefined], [undefined, undefined]]);
  });

  test('a "/" message goes to the engine as it was typed', async () => {
    await turn('/model');
    expect(engine.calls.map(c => c.message)).toEqual(['/model']);
  });

  test('an engine that fails says why, once', async () => {
    engine.answerWith(async ({ send }) => {
      send('error', { message: 'NVIDIA said no.' });
      return { isError: true, error: 'NVIDIA said no.' };
    });
    const { res } = await turn('hi');
    expect(res.events.filter(([e]) => e === 'error')).toEqual([['error', { message: 'NVIDIA said no.' }]]);
    engine.answerWith(async () => { throw new Error('not running'); });
    const thrown = await turn('hi');
    expect(thrown.res.events.at(-1)).toEqual(['error', { message: "Golaam's engine: not running" }]);
  });

  test('only attachments inside the upload folder are handed to the model', async () => {
    const inside = join(attachDir, 's_chat', 'notes.txt');
    const outside = join(dir, 'elsewhere', 'secret.txt');
    const lookalike = join(`${attachDir}-evil`, 'x.txt');
    await turn('read it', { attachments: [inside, outside, lookalike, 42] });
    const sent = engine.calls[0].message;
    expect(sent.startsWith('The user attached these file(s)')).toBe(true);
    expect(sent).toContain(inside);
    expect(sent).not.toContain(outside);
    expect(sent).not.toContain(lookalike);
  });

  test('a question the turn left open is answered when the turn ends', async () => {
    let asked;
    engine.answerWith(async () => {
      asked = approvals.ask('s_chat', { toolName: 'Bash' });
      return { durationMs: 1, numTurns: 1, result: '', isError: false, model: null };
    });
    await turn('run something');
    expect(await asked).toEqual({ behavior: 'deny', message: 'The turn ended before this was answered.' });
    expect(approvals.pendingPermissions.size).toBe(0);
  });

  test('off the record is asked of the engine only as a yes; it decides whether the chat can still become one', async () => {
    await turn('a private question', { offRecord: true });
    await turn('more', { offRecord: 'yes' });
    await turn('plain');
    expect(engine.calls.map(c => c.offRecord)).toEqual([true, undefined, undefined]);
  });

  test('a past chat picked from the list continues in its own folder; an unknown id starts afresh', async () => {
    await turn('more', { resume: 'ses_past1' });
    await turn('more', { sessionId: 's_other', resume: 'ses_nope' });
    expect([engine.calls[0].resume, engine.calls[0].cwd]).toEqual(['ses_past1', join(dir, 'past-folder')]);
    expect(engine.calls[1].resume).toBeUndefined();
  });
});

describe('new chat and stop', () => {
  test('a new chat forgets the conversation', async () => {
    const { res } = await post('/api/new-session', { sessionId: 's_chat' });
    expect(JSON.parse(res.out)).toEqual({ ok: true });
    expect(engine.forgotten).toEqual(['s_chat']);
  });

  // Board "One Golaam", step 3: leaving a chat off the record erases it (routes/off-record.mjs).
  test('a new chat erases the one it leaves, when that one was off the record, before answering', async () => {
    const left = [];
    chat = createChatRoutes({ ...chatDeps, leaveChat: async id => { left.push(id); await new Promise(r => setTimeout(r, 5)); left.push('erased'); } });
    const { res } = await post('/api/new-session', { sessionId: 's_chat' });
    expect(JSON.parse(res.out)).toEqual({ ok: true });
    expect(left).toEqual(['s_chat', 'erased']);
    expect(engine.forgotten).toEqual(['s_chat']);
  });

  test('stop asks the engine, and says whether a turn was running', async () => {
    expect(JSON.parse((await post('/api/stop', { sessionId: 's_chat' })).res.out)).toEqual({ ok: true, stopped: true });
    expect(JSON.parse((await post('/api/stop', { sessionId: 's_idle' })).res.out)).toEqual({ ok: true, stopped: false });
    expect(engine.aborted).toEqual(['s_chat', 's_idle']);
  });

  // Break-it H5 (board "H5: Which chat am I in", C1): closing or reloading the page does not stop the
  // answer; only Stop does (/api/stop, above; the engine holds it from the first moment). Come back and the
  // chat shows what it wrote. (H1 had made the page's hang-up stop it: the RESPONSE's 'close', measured.)
  test('the page closing the stream does not stop the turn', async () => {
    let signal;
    engine.answerWith(async args => {
      signal = args.signal;
      await new Promise(r => setTimeout(r, 50));
      return { durationMs: 1, numTurns: 1, result: '', isError: false, model: 'nemotron' };
    });
    const req = Object.assign(new EventEmitter(), { method: 'POST', headers: {}, body: { sessionId: 's_chat', provider: 'nvidia', model: 'nemotron', message: 'a long story' } });
    const res = response();
    const going = chat.handle(req, res, new URL('http://x/api/chat'));
    for (let i = 0; i < 50 && !signal; i++) await new Promise(r => setTimeout(r, 5));
    res.emit('close');
    req.emit('close');
    await going;
    expect(signal.aborted).toBe(false);
    expect(engine.aborted).toEqual([]);
  });
});

describe('uploads', () => {
  const multipart = (boundary, files) => Buffer.concat([
    ...files.flatMap(([name, content]) => [
      Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${name}"\r\nContent-Type: text/plain\r\n\r\n`),
      Buffer.from(content), Buffer.from('\r\n'),
    ]),
    Buffer.from(`--${boundary}--\r\n`),
  ]);
  async function upload(body, headers) {
    const req = Object.assign(Readable.from([body]), { method: 'POST', headers });
    const res = response();
    await chat.handle(req, res, new URL('http://x/api/upload'));
    return res;
  }

  test("each file lands in the session's folder, under a name that cannot climb out", async () => {
    const res = await upload(multipart('B0undary', [['notes.txt', 'hello'], ['../../evil name.txt', 'x']]), {
      'content-type': 'multipart/form-data; boundary=B0undary', 'x-session-id': 's_up_1',
    });
    const { sessionId, files } = JSON.parse(res.out);
    expect(sessionId).toBe('s_up_1');
    expect(files.map(f => [f.name, f.size])).toEqual([['notes.txt', 5], ['evil name.txt', 1]]);
    expect(readdirSync(join(attachDir, 's_up_1')).sort()).toEqual(['evil name.txt', 'notes.txt']);
    expect(readFileSync(join(attachDir, 's_up_1', 'notes.txt'), 'utf8')).toBe('hello');
    expect(existsSync(join(attachDir, '..', 'evil name.txt'))).toBe(false);
  });

  // Break-it H2 (2026-10-30): names were cut to [A-Za-z0-9._-], so রিপোর্ট.txt and চিঠি.txt both became
  // "_.txt" and the second overwrote the first (the model read one file twice); a later upload in the
  // same chat replaced an earlier message's file. Names are kept in any script, and nothing is overwritten.
  test('names in any script and emoji are kept as they are', async () => {
    const names = ['রিপোর্ট.txt', 'চিঠি.txt', 'می‌خواهم.md', '🎉 party.txt', '👨‍👩‍👧.txt'];
    const res = await upload(multipart('B', names.map(n => [n, n])), { 'content-type': 'multipart/form-data; boundary=B', 'x-session-id': 's_up_names' });
    const { files } = JSON.parse(res.out);
    expect(files.map(f => f.name)).toEqual(names);
    for (const n of names) expect(readFileSync(join(attachDir, 's_up_names', n), 'utf8')).toBe(n);
  });

  test('a name already in the chat gets " (2)", never overwriting the earlier file', async () => {
    const headers = { 'content-type': 'multipart/form-data; boundary=B', 'x-session-id': 's_up_twice' };
    const first = JSON.parse((await upload(multipart('B', [['notes.txt', 'one'], ['notes.txt', 'two']]), headers)).out).files;
    const later = JSON.parse((await upload(multipart('B', [['notes.txt', 'three']]), headers)).out).files;
    expect([...first, ...later].map(f => f.name)).toEqual(['notes.txt', 'notes (2).txt', 'notes (3).txt']);
    expect(['notes.txt', 'notes (2).txt', 'notes (3).txt'].map(n => readFileSync(join(attachDir, 's_up_twice', n), 'utf8'))).toEqual(['one', 'two', 'three']);
  });

  // Break-it M12 (2026-10-30): a 400 MB attachment was read whole into memory, then copied once more
  // (Buffer.concat, then each part sliced): the server went from 85 to 910 MB, and nothing was too big.
  // Now each file goes to disk as it arrives, and one over the limit (1 GB; the user's pick) is refused.
  const piecesOf = (boundary, name, pieces, piece, check) => Object.assign(Readable.from((async function* () {
    yield Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${name}"\r\nContent-Type: application/octet-stream\r\n\r\n`);
    for (let i = 0; i < pieces; i++) { if (i === 6) check?.(); yield piece; }
    yield Buffer.from(`\r\n--${boundary}--\r\n`);
  // One piece read ahead at most (Readable.from reads 16 ahead by default): what is on disk is what was handled.
  })(), { highWaterMark: 1 }), { method: 'POST' });
  test('a big file goes to disk while it arrives, never held whole', async () => {
    const piece = Buffer.alloc(1024 * 1024, 0x61);
    let onDiskMidway = -1;
    const req = piecesOf('B', 'big.bin', 8, piece, () => {
      try { onDiskMidway = statSync(join(attachDir, 's_up_big', 'big.bin')).size; } catch { onDiskMidway = 0; }
    });
    req.headers = { 'content-type': 'multipart/form-data; boundary=B', 'x-session-id': 's_up_big' };
    const res = response();
    await chat.handle(req, res, new URL('http://x/api/upload'));
    expect(res.status).toBe(200);
    expect(JSON.parse(res.out).files.map(f => [f.name, f.size])).toEqual([['big.bin', 8 * 1024 * 1024]]);
    // Six of eight pieces in, most of them are already in the file.
    expect(onDiskMidway).toBeGreaterThanOrEqual(2 * 1024 * 1024);
    expect(readFileSync(join(attachDir, 's_up_big', 'big.bin')).equals(Buffer.alloc(8 * 1024 * 1024, 0x61))).toBe(true);
  });

  test('a form that arrives a byte at a time is read the same', async () => {
    const body = multipart('XyZ', [['a.txt', 'one\r\n--Xy not the end'], ['b.txt', '']]);
    const req = Object.assign(Readable.from([...body].map(b => Buffer.from([b]))), { method: 'POST', headers: { 'content-type': 'multipart/form-data; boundary=XyZ', 'x-session-id': 's_up_bytes' } });
    const res = response();
    await chat.handle(req, res, new URL('http://x/api/upload'));
    expect(JSON.parse(res.out).files.map(f => [f.name, f.size])).toEqual([['a.txt', 21], ['b.txt', 0]]);
    expect(readFileSync(join(attachDir, 's_up_bytes', 'a.txt'), 'utf8')).toBe('one\r\n--Xy not the end');
  });

  test('a file over the limit is refused, in words, and nothing of it is kept', async () => {
    const small = createChatRoutes({ ...chatDeps, uploadMaxBytes: 10 });
    const req = piecesOf('B', 'film.mp4', 4, Buffer.alloc(8, 0x62));
    req.headers = { 'content-type': 'multipart/form-data; boundary=B', 'x-session-id': 's_up_over' };
    const res = response();
    await small.handle(req, res, new URL('http://x/api/upload'));
    expect(res.status).toBe(413);
    expect(JSON.parse(res.out)).toEqual({ error: tooBigWords('film.mp4') });
    expect(existsSync(join(attachDir, 's_up_over', 'film.mp4'))).toBe(false);
    // The real limit, and its words (the user's pick, 2026-11-05).
    expect(ATTACH_MAX_BYTES).toBe(1024 ** 3);
    expect(tooBigWords('big.zip')).toBe('"big.zip" is over 1 GB, too big to attach. Tell Golaam where it is on your computer, and it reads it there.');
  });

  test('a crafted session id, or a body that is not a form, is refused', async () => {
    const crafted = await upload(multipart('B', [['a.txt', 'a']]), { 'content-type': 'multipart/form-data; boundary=B', 'x-session-id': '../../x' });
    expect([crafted.status, JSON.parse(crafted.out)]).toEqual([400, { error: 'invalid session id' }]);
    const notForm = await upload(Buffer.from('{}'), { 'content-type': 'application/json' });
    expect([notForm.status, notForm.out]).toEqual([400, 'multipart/form-data required']);
  });
});

describe('uploadName: a file name that is safe on every system', () => {
  test('folders, either slash, are dropped; what no system allows becomes "_"', () => {
    expect(uploadName('..\\..\\a.txt')).toBe('a.txt');
    expect(uploadName('../x/b.txt')).toBe('b.txt');
    expect(uploadName('a<b>c:d"e|f?g*.txt')).toBe('a_b_c_d_e_f_g_.txt');
    expect(uploadName('tab\there\u0000.txt')).toBe('tab_here_.txt');
  });

  test('direction marks that disguise an extension are taken out; joiners in words stay', () => {
    expect(uploadName('photo‮txt.exe')).toBe('photo_txt.exe');
    expect(uploadName('র‍্যাংক.txt')).toBe('র‍্যাংক.txt');
  });

  test('never empty, never only dots, never a Windows device name, no trailing dot or space', () => {
    expect(uploadName('')).toBe('file');
    expect(uploadName('..')).toBe('file');
    expect(uploadName('notes. ')).toBe('notes');
    expect(uploadName('CON.txt')).toBe('_CON.txt');
    expect(uploadName('nul')).toBe('_nul');
  });

  test('one spelling (NFC), and long names cut whole letters, keeping the extension', () => {
    expect(uploadName('café.txt')).toBe('café.txt');
    const long = uploadName('ক'.repeat(300) + '.pdf');
    expect(long.endsWith('.pdf')).toBe(true);
    expect(Buffer.byteLength(long)).toBeLessThanOrEqual(200);
    expect(long.slice(0, -4)).toBe('ক'.repeat((long.length - 4)));
  });

});

describe('the folder a chat runs in', () => {
  // A new chat runs in its workspace, which the page names by ID and the server
  // resolves; never in the install, never at a path the page sends.
  let store;
  let golaam;
  let other;
  beforeEach(() => {
    golaam = join(dir, 'Golaam');
    other = join(dir, 'other-folder');
    mkdirSync(other, { recursive: true });
    store = createWorkspaceStore({ configHome: join(dir, 'home'), defaultDir: golaam });
    chat = createChatRoutes({ ...chatDeps, resolveWorkspace: id => store.resolve(id) });
  });

  test('a new chat with no workspace named runs in the default one', async () => {
    await turn('hi');
    expect(engine.calls[0].cwd).toBe(store.resolve('').path);
  });

  test('a workspace the user added is where the chat runs', async () => {
    const added = store.add(other);
    await post('/api/chat', { sessionId: 's_other', message: 'hi', workspace: added.id });
    expect(engine.calls[0].cwd).toBe(added.path);
  });

  test('an unknown workspace, or a path sent in its place, starts nothing and says why', async () => {
    const unknown = await post('/api/chat', { sessionId: 's_unknown', message: 'hi', workspace: 'no-such' });
    expect(names(unknown.res)).toEqual(['session', 'error']);
    expect(unknown.res.events[1][1].message).toContain('no longer available');
    const asPath = await post('/api/chat', { sessionId: 's_path', message: 'hi', workspace: other, cwd: other });
    expect(names(asPath.res)).toContain('error');
    expect(engine.calls).toEqual([]);
  });
});

test('golaam-next: a chat turn that answered says which model it used; one that failed does not', async () => {
  const used = [];
  let fail = false;
  engine.answerWith(async () => ({ durationMs: 1, numTurns: 1, result: 'ok', isError: fail, error: fail ? 'no' : null, model: 'claude-haiku-4-5' }));
  chat = createChatRoutes({ ...chatDeps, onModelUsed: (p, m) => used.push([p, m]) });
  await post('/api/chat', { sessionId: 's_engine', provider: 'claude-plan', model: 'claude-haiku-4-5', message: 'hi' });
  fail = true;
  await post('/api/chat', { sessionId: 's_engine', provider: 'nvidia', model: 'x', message: 'hi' });
  expect(used).toEqual([['claude-plan', 'claude-haiku-4-5']]);
});

describe("a bot's one chat (golaam/bots)", () => {
  test("runs in the bot's chat with its model, persona, switches and owner; the roster hears how it went", async () => {
    const after = [];
    const bots = {
      turnFor: async (name, picked) => (name === 'reya' ? {
        bot: { name: 'reya' }, chatId: 'bot_reya', resume: 'ses_reya', cwd: '/home/Golaam',
        provider: 'google', model: 'gemini', system: 'You are Reya.', deny: { tools: ['Browser'], skills: [] }, owner: { bot: 'reya', kind: 'chat' }, picked,
      } : null),
      afterTurn: async (name, info) => after.push([name, info]),
    };
    engine.answerWith(async () => ({ sessionID: 'ses_reya', durationMs: 1, numTurns: 1, result: 'Six sources.', isError: false, model: 'gemini' }));
    chat = createChatRoutes({ ...chatDeps, bots });
    const { res } = await post('/api/chat', { sessionId: 's_tab', provider: 'nvidia', model: 'x', message: 'news?', bot: 'reya', resume: 'ses_past1' });
    expect(res.events[0]).toEqual(['session', { sessionId: 'bot_reya' }]);
    expect(engine.calls[0]).toMatchObject({ chatId: 'bot_reya', provider: 'google', model: 'gemini', resume: 'ses_reya', cwd: '/home/Golaam', system: 'You are Reya.', deny: { tools: ['Browser'], skills: [] }, owner: { bot: 'reya', kind: 'chat' } });
    expect(after).toEqual([['reya', { sessionID: 'ses_reya', text: 'Six sources.' }]]);
    // A bot's one chat is never off the record (its memory is the bot's own, its chat kept).
    await post('/api/chat', { sessionId: 's_tab', message: 'more', bot: 'reya', offRecord: true });
    expect(engine.calls[1].offRecord).toBeUndefined();
    const missing = await post('/api/chat', { message: 'hi', bot: 'ghost' });
    expect([missing.res.status, JSON.parse(missing.res.out).error]).toEqual([404, 'There is no bot called ghost.']);
  });
});

test("a bot's chat is noted BEFORE the page's stream ends (what the page does next must find it)", async () => {
  let res;
  let endedWhenNoted = null;
  const bots = {
    turnFor: async () => ({ bot: { name: 'reya' }, chatId: 'bot_reya', cwd: '/g', provider: 'p', model: 'm', system: 's', deny: {}, owner: { bot: 'reya' } }),
    afterTurn: async () => { endedWhenNoted = res.ended; },
  };
  engine.answerWith(async () => ({ sessionID: 'ses_reya', result: 'ok', isError: false }));
  chat = createChatRoutes({ ...chatDeps, bots });
  const req = Object.assign(new EventEmitter(), { method: 'POST', headers: {}, body: { message: 'hi', bot: 'reya' } });
  res = response();
  await chat.handle(req, res, new URL('http://x/api/chat'));
  expect(endedWhenNoted).toBe(false);
  expect(res.ended).toBe(true);
});

test("a small local model gets the short tool list; another provider does not; a bot's switches join it", async () => {
  const localTools = { isLocal: p => p === 'ollama', denyFor: async message => ({ tools: ['task', 'skill', ...(message.includes('@notes') ? [] : ['notes_*'])], skills: [] }) };
  chat = createChatRoutes({ ...chatDeps, localTools });
  await post('/api/chat', { sessionId: 's_l', provider: 'ollama', model: 'qwen2.5:7b', message: 'hi' });
  await post('/api/chat', { sessionId: 's_l', provider: 'ollama', model: 'qwen2.5:7b', message: '@notes find it' });
  await post('/api/chat', { sessionId: 's_n', provider: 'nvidia', model: 'x', message: 'hi' });
  expect(engine.calls[0].deny).toEqual({ tools: ['task', 'skill', 'notes_*'], skills: [] });
  expect(engine.calls[1].deny).toEqual({ tools: ['task', 'skill'], skills: [] });
  expect(engine.calls[2].deny).toBeUndefined();
});

// Break-it H5 (board "H5: Which chat am I in"): a tab says which of the engine's chats it shows (a reload,
// a restart, Past chats), so /tag, /color and the next message find it at once. Only a chat in the list.
describe('a tab ties itself to one of the engine\'s chats', () => {
  test('a chat in the list: tied, in its own folder', async () => {
    const { res } = await post('/api/chat/attach', { sessionId: 's_tab', chat: 'ses_past1' });
    expect([res.status, JSON.parse(res.out)]).toEqual([200, { ok: true }]);
    expect(engine.attached).toEqual([['s_tab', 'ses_past1', join(dir, 'past-folder')]]);
  });

  test('one not in the list (deleted, never there) is gone; a crafted id is refused', async () => {
    const gone = await post('/api/chat/attach', { sessionId: 's_tab', chat: 'ses_nope' });
    expect([gone.res.status, JSON.parse(gone.res.out)]).toEqual([404, { ok: false, gone: true }]);
    const crafted = await post('/api/chat/attach', { sessionId: '../x', chat: 'ses_past1' });
    expect(crafted.res.status).toBe(400);
    expect(engine.attached).toEqual([]);
  });
});
