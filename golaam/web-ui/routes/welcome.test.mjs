import { describe, expect, test } from 'bun:test';
import { createWelcomeRoutes } from './welcome.mjs';

// Board "Batch 1, drawn", E (E2a): GET /api/welcome, put together from what is saved, no model call.
const msg = (role, text, extra = {}) => ({ info: { role, ...extra }, parts: [{ type: 'text', text }] });

function engine({ messages = [msg('user', 'Tell me about chips'), msg('assistant', "Let's start with the chips inside…\nMore.", { providerID: 'chatgpt-web', modelID: 'gpt-5.6-luna-low', tokens: { output: 5 } })] } = {}) {
  const requests = [];
  return {
    requests,
    sessionFor: chat => (chat === 'c1' ? 'ses_page1' : null),
    openChats: () => [{ chatId: 'c1', sessionID: 'ses_page1', cwd: 'C:/work' }],
    catalog: async () => ({ all: [{ id: 'chatgpt-web', models: { 'gpt-5.6-luna-low': { name: 'Luna · Standard' } } }] }),
    async request(route, opts = {}) {
      requests.push({ route, ...opts });
      if (route === '/session/ses_page1/message' || route === '/session/ses_terminal1/message') return messages;
      if (route === '/session/ses_page1' || route === '/session/ses_terminal1') return { id: 'x', title: 'Hello' };
      throw new Error(`unexpected ${route}`);
    },
  };
}
const activity = items => async () => ({ ok: true, items, counts: {}, coming: [] });
function response() {
  return { status: 0, body: '', writeHead(s) { this.status = s; return this; }, end(c = '') { this.body += c; return this; }, get json() { return JSON.parse(this.body); } };
}
async function get(routes, url) {
  const res = response();
  const handled = await routes.handle({ method: 'GET' }, res, new URL(`http://x${url}`));
  return { handled, status: res.status, json: res.status ? res.json : undefined };
}

describe('GET /api/welcome', () => {
  test("the chat: its title, the model that answered, your last question, the answer; what finished since you left", async () => {
    const e = engine();
    const routes = createWelcomeRoutes({ engine: e, readActivity: activity([
      { status: 'done', ended: 5000 },
      { status: 'failed', ended: 6000 },
      { status: 'done', ended: 500 },
      { status: 'working' },
    ]) });
    const { json } = await get(routes, '/api/welcome?since=1000&chat=c1');
    expect(json).toEqual({
      ok: true,
      chat: { title: 'Hello', model: 'Luna · Standard', asked: 'Tell me about chips', answered: "Let's start with the chips inside…\nMore." },
      finished: 2,
    });
    expect(e.requests.find(r => r.route === '/session/ses_page1/message').directory).toBe('C:/work');
  });

  test('a terminal chat by its session and folder; no chat at all: only what finished', async () => {
    const e = engine();
    const routes = createWelcomeRoutes({ engine: e, readActivity: activity([]) });
    expect((await get(routes, '/api/welcome?since=0&session=ses_terminal1&directory=D%3A%2Fdesk')).json.chat.title).toBe('Hello');
    expect((await get(routes, '/api/welcome?since=0')).json).toEqual({ ok: true, chat: null, finished: 0 });
  });

  test('a chat with nothing asked yet is no chat to recall; an activity that cannot be read counts none', async () => {
    const routes = createWelcomeRoutes({ engine: engine({ messages: [] }), readActivity: async () => { throw new Error('no'); } });
    expect((await get(routes, '/api/welcome?since=0&chat=c1')).json).toEqual({ ok: true, chat: null, finished: 0 });
  });

  test('only GET /api/welcome', async () => {
    expect((await get(createWelcomeRoutes({ engine: engine(), readActivity: activity([]) }), '/api/welcomes')).handled).toBe(false);
  });
});

// Board "What Golaam did while you were away" (5.1): how many changes the finished runs made, not counting undone ones.
test('what the finished runs changed, counted; an undone change is not counted; none says nothing', async () => {
  const routes = createWelcomeRoutes({ engine: { request: async () => ({}) }, readActivity: activity([
    { id: 't_a', status: 'done', ended: 5000, trail: [{ n: 1, undo: 'can' }, { n: 2, undo: 'never' }, { n: 3, undo: 'done' }] },
    { id: 't_b', status: 'done', ended: 6000, trail: [{ n: 1, undo: 'kept' }] },
    { id: 't_c', status: 'done', ended: 500, trail: [{ n: 1, undo: 'can' }] },
  ]) });
  const { json } = await get(routes, '/api/welcome?since=1000');
  expect(json).toMatchObject({ finished: 2, changes: 3, changedIn: 't_a' });
});
