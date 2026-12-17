import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readScreens, rememberScreen } from './chat-screens.mjs';
import { createHistoryRoutes, searchSent, userText } from './history.mjs';

// Board "Batch 1, drawn", B (B1a): Ctrl+R searches everything you ever sent in Golaam-Next, page and
// terminal, every chat. Over a stand-in engine; nothing leaves this process.
let home;
let requests;
let sessions;
let messages;

const user = (text, at, extra = {}) => ({ info: { role: 'user', time: { created: at } }, parts: [{ type: 'text', text, ...extra }] });
const answer = text => ({ info: { role: 'assistant', time: { created: 1 } }, parts: [{ type: 'text', text }] });

function engine() {
  return {
    async request(route, opts = {}) {
      requests.push({ route, ...opts });
      if (route.startsWith('/experimental/session?')) return sessions;
      const m = /^\/session\/([^/]+)\/message$/.exec(route);
      if (m) return messages[m[1]] ?? [];
      throw new Error(`unexpected ${route}`);
    },
  };
}
function response() {
  return { status: 0, body: '', writeHead(s) { this.status = s; return this; }, end(c = '') { this.body += c; return this; }, get json() { return JSON.parse(this.body); } };
}
async function call(routes, url) {
  const res = response();
  const handled = await routes.handle({ method: 'GET' }, res, new URL(`http://x${url}`));
  return { handled, status: res.status, json: res.status ? res.json : undefined };
}

beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'gn-hist-'));
  requests = [];
  sessions = [
    { id: 'ses_a', title: 'Hello', directory: 'C:/w', time: { updated: 300 } },
    { id: 'ses_b', title: 'Greeting', directory: 'D:/x', time: { updated: 200 } },
  ];
  messages = {
    ses_a: [user('Nvidia talking about their chips', 250), answer('Chips are…'), user('and GPUs?', 260)],
    ses_b: [user('which nvidia model is the default?', 150), user('<!-- golaam: from=telegram -->\nset up the NVIDIA key', 160)],
  };
  rememberScreen(home, 'ses_a', 'page');
  rememberScreen(home, 'ses_b', 'terminal');
});
afterEach(() => fs.rmSync(home, { recursive: true, force: true }));

describe('what counts as something you sent', () => {
  test("your own text parts only: not the engine's added ones, not a file's", () => {
    expect(userText({ info: { role: 'user' }, parts: [{ type: 'text', text: ' hi ' }, { type: 'text', text: 'note', synthetic: true }, { type: 'file', url: 'x' }] })).toBe('hi');
    expect(userText(answer('no'))).toBe('');
  });
});

describe('searchSent', () => {
  const entries = [
    { text: 'Tell me about chips', at: 10, sessionID: 'ses_a' },
    { text: 'tell me about CHIPS', at: 20, sessionID: 'ses_b' },
    { text: 'Tell me about chips', at: 30, sessionID: 'ses_b' },
    { text: 'weather today', at: 5, sessionID: 'ses_a' },
  ];
  test('newest first, the same message once (its newest), any case', () => {
    const { total, matches } = searchSent(entries, 'chips', 50);
    expect(total).toBe(3);
    expect(matches.map(m => [m.text, m.at])).toEqual([['Tell me about chips', 30], ['tell me about CHIPS', 20]]);
  });
  test('an empty search lists the newest; a limit keeps the first', () => {
    expect(searchSent(entries, '', 2).matches.map(m => m.at)).toEqual([30, 20]);
  });
});

describe('GET /api/history', () => {
  test("every chat's messages, where you typed them (page, terminal, or the phone), and the chat's title", async () => {
    const { json } = await call(createHistoryRoutes({ engine: engine(), home }), '/api/history?q=nvid');
    expect(json.ok).toBe(true);
    expect(json.total).toBe(4);
    expect(json.matches).toEqual([
      { text: 'Nvidia talking about their chips', at: 250, where: 'page', title: 'Hello' },
      { text: 'set up the NVIDIA key', at: 160, where: 'phone', title: 'Greeting' },
      { text: 'which nvidia model is the default?', at: 150, where: 'terminal', title: 'Greeting' },
    ]);
    // Each chat read in its own folder.
    expect(requests.find(r => r.route === '/session/ses_b/message').directory).toBe('D:/x');
  });

  // Board "Batch 1, drawn", D: /stats counts helpers' sessions too, as OpenCode does; history search does not.
  test("a helper chat Golaam started is read for /stats, but its task prompt is not something you sent", async () => {
    sessions.push({ id: 'ses_help', parentID: 'ses_a', title: 'helper', directory: 'C:/w', time: { updated: 310 } });
    messages.ses_help = [user('Search the web for Nvidia news (a task prompt)', 305)];
    const { json } = await call(createHistoryRoutes({ engine: engine(), home }), '/api/history?q=nvidia');
    expect(json.matches.map(m => m.text)).not.toContain('Search the web for Nvidia news (a task prompt)');
    expect(requests.some(r => r.route === '/session/ses_help/message')).toBe(true);
  });

  test('a chat that did not change is not read again; a changed or new one is; a deleted one is gone', async () => {
    const routes = createHistoryRoutes({ engine: engine(), home });
    await call(routes, '/api/history?q=');
    const reads = () => requests.filter(r => r.route.endsWith('/message')).length;
    expect(reads()).toBe(2);
    await call(routes, '/api/history?q=');
    expect(reads()).toBe(2);
    sessions = [{ ...sessions[0], time: { updated: 400 } }];
    messages.ses_a.push(user('one more', 390));
    const { json } = await call(routes, '/api/history?q=');
    expect(reads()).toBe(3);
    expect(json.total).toBe(3);
    expect(json.matches[0].text).toBe('one more');
  });

  test('kept on disk: a restarted server reads only what changed since', async () => {
    await call(createHistoryRoutes({ engine: engine(), home }), '/api/history?q=');
    requests = [];
    const { json } = await call(createHistoryRoutes({ engine: engine(), home }), '/api/history?q=chips');
    expect(requests.filter(r => r.route.endsWith('/message'))).toHaveLength(0);
    expect(json.matches[0].text).toBe('Nvidia talking about their chips');
  });

  test('older chats from before screens were written down say no place', async () => {
    fs.rmSync(path.join(home, 'chat-screens.json'));
    const { json } = await call(createHistoryRoutes({ engine: engine(), home }), '/api/history?q=GPUs');
    expect(json.matches[0]).toEqual({ text: 'and GPUs?', at: 260, where: null, title: 'Hello' });
  });

  test('other paths are not this route', async () => {
    expect((await call(createHistoryRoutes({ engine: engine(), home }), '/api/historyx')).handled).toBe(false);
  });
});

describe('GET /api/stats', () => {
  test('the last 30 days or all time, from the same index (D1a: no money)', async () => {
    const now = Date.now();
    const recent = (n) => ({ ...user('hi', now - n), info: { ...user('hi', now - n).info } });
    sessions = [{ id: 'ses_s', title: 'S', directory: 'C:/w', time: { updated: now - 1000 }, tokens: { input: 700, output: 300, reasoning: 0, cache: { read: 0, write: 0 } } }];
    messages = { ses_s: [recent(2000), { info: { role: 'assistant', providerID: 'nvidia', modelID: 'nemotron', time: { created: now - 1500 } }, parts: [{ type: 'tool', tool: 'read' }] }] };
    const routes = createHistoryRoutes({ engine: engine(), home });
    const { json } = await call(routes, '/api/stats?days=30');
    expect(json).toMatchObject({ ok: true, chats: 1, messages: 2, tokens: 1000, activeDays: 1, models: [{ name: 'nemotron', share: 100 }], tools: [{ name: 'read', count: 1 }] });
    expect(json.strip).toHaveLength(84);
    expect(json.money).toBeUndefined();
    expect((await call(routes, '/api/stats')).json.chats).toBe(1);
  });
});

describe('off the record (board "One Golaam", step 3; T1a: spend still counted)', () => {
  test('numbers only, never a word or a title, on disk or in a search, /stats or /insights; its spend counts, even after it is gone', async () => {
    const { createOffRecord } = await import('../../memory/off-record.mjs');
    const offRecord = createOffRecord({ home });
    offRecord.add({ session: 'ses_off', chat: 's_page' });
    const now = Date.now();
    sessions.push({ id: 'ses_off', title: 'Off the record', directory: 'C:/w', time: { updated: now } });
    sessions.push({ id: 'ses_offhelp', parentID: 'ses_off', title: 'a helper', directory: 'C:/w', time: { updated: now } });
    const paid = (cost, at) => ({ info: { role: 'assistant', providerID: 'openai', modelID: 'gpt', cost, tokens: { total: 50 }, time: { created: at } }, parts: [{ type: 'tool', tool: 'read' }] });
    messages.ses_off = [user('my private worry about money', now - 10), paid(0.5, now - 5)];
    messages.ses_offhelp = [user('a helper prompt about the private worry', now - 4), paid(0.25, now - 3)];
    const routes = createHistoryRoutes({ engine: engine(), home, offRecord });
    expect((await call(routes, '/api/history?q=private')).json.matches).toEqual([]);
    const onDisk = fs.readFileSync(path.join(home, 'history-index.json'), 'utf8');
    expect(onDisk).not.toContain('private');
    expect(onDisk).not.toContain('Off the record');
    expect(onDisk).not.toContain('a helper');
    expect((await call(routes, '/api/stats')).json.chats).toBe(2);
    expect(Object.keys(await routes.chats())).toEqual(['ses_a', 'ses_b']);
    const spent = chats => Object.values(chats).reduce((sum, c) => sum + Object.values(c.costs ?? {}).reduce((s, d) => s + (d.openai ?? 0), 0), 0);
    expect(spent(await routes.usage())).toBe(0.75);
    // Erased (step 3's leaving): the session is gone from the engine and the list; its spend stays counted.
    sessions = sessions.filter(s => !s.id.startsWith('ses_off'));
    offRecord.remove('ses_off');
    expect(spent(await createHistoryRoutes({ engine: engine(), home, offRecord }).usage())).toBe(0.75);
  });
});

describe('chat-screens', () => {
  test('remembers each chat once, the newest 5,000', () => {
    rememberScreen(home, 'ses_c', 'terminal');
    expect(readScreens(home)).toMatchObject({ ses_a: 'page', ses_b: 'terminal', ses_c: 'terminal' });
    expect(readScreens(path.join(home, 'nowhere'))).toEqual({});
  });
});
