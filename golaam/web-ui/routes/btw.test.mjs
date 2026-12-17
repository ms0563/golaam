import { describe, expect, test } from 'bun:test';
import { BTW_RULE, createBtwRoutes } from './btw.mjs';

// Board "Batch 1, drawn", C (C1a): POST /api/btw, a side question answered knowing the chat, no tools,
// never added to it. Over a stand-in engine; nothing leaves this process.
function engine({ fail = null } = {}) {
  const talked = [];
  return {
    talked,
    sessionFor: chat => (chat === 'c1' ? 'ses_page1' : null),
    openChats: () => [{ chatId: 'c1', sessionID: 'ses_page1', cwd: 'C:/work' }],
    async request(route) {
      if (/\/message$/.test(route)) return [{ info: { role: 'assistant', providerID: 'nvidia', modelID: 'nemotron', tokens: { input: 10, output: 5, reasoning: 0, cache: { read: 0, write: 0 } } } }];
      throw new Error(`unexpected ${route}`);
    },
    async talk(args) {
      talked.push(args);
      if (fail) throw new Error(fail);
      return 'Random Access Memory: the short-term memory.';
    },
  };
}
function response() {
  return { status: 0, body: '', writeHead(s) { this.status = s; return this; }, end(c = '') { this.body += c; return this; }, get json() { return JSON.parse(this.body); } };
}
const routesFor = e => createBtwRoutes({ engine: e, readJson: async req => req.body });

describe('POST /api/btw', () => {
  test("a page chat: asked in a copy of that chat, in its folder, with the model you picked, no tools", async () => {
    const e = engine();
    const res = response();
    await routesFor(e).handle({ method: 'POST', body: { chat: 'c1', question: ' what does RAM stand for? ', provider: 'groq', model: 'llama' } }, res, new URL('http://x/api/btw'));
    expect(res.json).toEqual({ ok: true, answer: 'Random Access Memory: the short-term memory.' });
    expect(e.talked[0]).toEqual({ cwd: 'C:/work', provider: 'groq', model: 'llama', system: BTW_RULE, message: 'what does RAM stand for?', fork: 'ses_page1' });
  });

  test("a terminal chat, by its session and folder; no model given: the one that last answered", async () => {
    const e = engine();
    const res = response();
    await routesFor(e).handle({ method: 'POST', body: { session: 'ses_terminal1', directory: 'D:/desk', question: 'x?' } }, res, new URL('http://x/api/btw'));
    expect(e.talked[0]).toMatchObject({ cwd: 'D:/desk', provider: 'nvidia', model: 'nemotron', fork: 'ses_terminal1' });
  });

  test('a chat with nothing in it yet: a plain question, nothing to copy', async () => {
    const e = engine();
    const res = response();
    await routesFor(e).handle({ method: 'POST', body: { chat: 'new-chat', question: 'hi?', provider: 'groq', model: 'llama' } }, res, new URL('http://x/api/btw'));
    expect(e.talked[0]).toMatchObject({ fork: undefined, provider: 'groq', model: 'llama' });
  });

  // Found live (2026-10-13): /btw on the terminal's home screen, before any chat, named neither and was refused.
  test("the terminal's home screen (no chat yet, none named): a plain question with the model picked there", async () => {
    const e = engine();
    const res = response();
    await routesFor(e).handle({ method: 'POST', body: { question: 'what does RAM stand for?', provider: 'groq', model: 'llama' } }, res, new URL('http://x/api/btw'));
    expect(res.json).toEqual({ ok: true, answer: 'Random Access Memory: the short-term memory.' });
    expect(e.talked[0]).toMatchObject({ fork: undefined, cwd: undefined, provider: 'groq', model: 'llama' });
  });

  test('no question, or a session that is not one: refused in words; the model failing: its words', async () => {
    const res1 = response();
    await routesFor(engine()).handle({ method: 'POST', body: { chat: 'c1', question: '  ' } }, res1, new URL('http://x/api/btw'));
    expect(res1.status).toBe(400);
    const res2 = response();
    await routesFor(engine()).handle({ method: 'POST', body: { question: 'x', session: '../../x' } }, res2, new URL('http://x/api/btw'));
    expect(res2.status).toBe(400);
    const res3 = response();
    await routesFor(engine({ fail: 'rate limited' })).handle({ method: 'POST', body: { chat: 'c1', question: 'x', provider: 'a', model: 'b' } }, res3, new URL('http://x/api/btw'));
    expect(res3.status).toBe(502);
    expect(res3.json.error).toContain('rate limited');
  });

  test('only POST /api/btw', async () => {
    const res = response();
    expect(await routesFor(engine()).handle({ method: 'GET' }, res, new URL('http://x/api/btw'))).toBe(false);
  });
});
