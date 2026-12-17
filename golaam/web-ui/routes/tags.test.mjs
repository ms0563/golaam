import { describe, expect, test } from 'bun:test';
import { cleanTag, createTagRoutes, TAGS_KEY } from './tags.mjs';

// Board "Batch 2, drawn", A (A1a): tags on a chat, kept in OpenCode's own metadata for it.
function engine() {
  const sessions = {
    ses_page1: { id: 'ses_page1', title: 'How computers work', directory: 'C:/work', time: { updated: 300 }, metadata: { other: 'kept', [TAGS_KEY]: ['computers'] } },
    ses_oldchat1: { id: 'ses_oldchat1', title: 'Chemistry notes', directory: 'D:/x', time: { updated: 100 }, metadata: { [TAGS_KEY]: ['study'] } },
    ses_none: { id: 'ses_none', title: 'Hello', directory: 'C:/w', time: { updated: 50 } },
    ses_helper: { id: 'ses_helper', parentID: 'ses_page1', title: 'helper', time: { updated: 60 }, metadata: { [TAGS_KEY]: ['study'] } },
  };
  const requests = [];
  return {
    sessions, requests,
    sessionFor: chat => (chat === 'c1' ? 'ses_page1' : null),
    openChats: () => [{ chatId: 'c1', sessionID: 'ses_page1', cwd: 'C:/work' }],
    async request(route, opts = {}) {
      requests.push({ route, ...opts });
      if (route.startsWith('/experimental/session?')) return Object.values(sessions);
      const m = /^\/session\/([^/?]+)$/.exec(route);
      if (m && opts.method === 'PATCH') { sessions[m[1]] = { ...sessions[m[1]], ...opts.body }; return sessions[m[1]]; }
      if (m) return sessions[m[1]];
      throw new Error(`unexpected ${route}`);
    },
  };
}
function response() {
  return { status: 0, body: '', writeHead(s) { this.status = s; return this; }, end(c = '') { this.body += c; return this; }, get json() { return JSON.parse(this.body); } };
}
async function call(routes, method, url, body) {
  const res = response();
  const handled = await routes.handle({ method, body }, res, new URL(`http://x${url}`));
  return { handled, status: res.status, json: res.status ? res.json : undefined };
}
const routesFor = e => createTagRoutes({ engine: e, readJson: async req => req.body });

describe('a tag', () => {
  test('one word, any language, lower case; spaces become dashes; never empty or too long', () => {
    expect(cleanTag('  Study ')).toBe('study');
    expect(cleanTag('job search')).toBe('job-search');
    expect(cleanTag('রান্না')).toBe('রান্না');
    expect(cleanTag('#Work!')).toBe('work');
    expect(cleanTag('   ')).toBe('');
    expect(cleanTag('x'.repeat(50))).toHaveLength(32);
  });
});

describe('POST /api/tags and /api/tags/remove', () => {
  test("a page chat: added to the chat's metadata, everything else in it kept, in its folder", async () => {
    const e = engine();
    const { json } = await call(routesFor(e), 'POST', '/api/tags', { chat: 'c1', tag: 'Study' });
    expect(json).toEqual({ ok: true, tags: ['computers', 'study'] });
    const patch = e.requests.find(r => r.method === 'PATCH');
    expect(patch).toMatchObject({ route: '/session/ses_page1', directory: 'C:/work', body: { metadata: { other: 'kept', [TAGS_KEY]: ['computers', 'study'] } } });
    // The same tag again changes nothing.
    expect((await call(routesFor(e), 'POST', '/api/tags', { chat: 'c1', tag: 'study' })).json.tags).toEqual(['computers', 'study']);
  });

  test('a terminal chat by its session and folder; taking one off', async () => {
    const e = engine();
    const { json } = await call(routesFor(e), 'POST', '/api/tags/remove', { session: 'ses_oldchat1', directory: 'D:/x', tag: 'study' });
    expect(json).toEqual({ ok: true, tags: [] });
    expect(e.sessions.ses_oldchat1.metadata).toEqual({ [TAGS_KEY]: [] });
  });

  test('a page chat with nothing sent yet cannot be tagged; an empty tag is refused', async () => {
    expect((await call(routesFor(engine()), 'POST', '/api/tags', { chat: 'fresh', tag: 'x' })).status).toBe(409);
    expect((await call(routesFor(engine()), 'POST', '/api/tags', { chat: 'c1', tag: '  ' })).status).toBe(400);
  });
});

describe('GET /api/tags', () => {
  test('every tag on your chats with how many (helpers left out), and this chat\'s own', async () => {
    const { json } = await call(routesFor(engine()), 'GET', '/api/tags?chat=c1');
    expect(json).toEqual({ ok: true, tags: [{ tag: 'computers', count: 1 }, { tag: 'study', count: 1 }], mine: ['computers'] });
  });

  test("a tag's chats, newest first", async () => {
    const e = engine();
    e.sessions.ses_none.metadata = { [TAGS_KEY]: ['study'] };
    const { json } = await call(routesFor(e), 'GET', '/api/tags?tag=study');
    expect(json.chats).toEqual([
      { id: 'ses_oldchat1', title: 'Chemistry notes', updated: 100, directory: 'D:/x' },
      { id: 'ses_none', title: 'Hello', updated: 50, directory: 'C:/w' },
    ]);
  });

  test('other paths are not this route', async () => {
    expect((await call(routesFor(engine()), 'GET', '/api/tagsx')).handled).toBe(false);
  });
});
