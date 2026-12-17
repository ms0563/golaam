import { describe, expect, test } from 'bun:test';
import { createChatColorRoutes } from './chat-color.mjs';
import { CHAT_COLORS, cleanColor, colorDotHtml } from '../public/sections/chat-color.mjs';

// Board "Batch 3, drawn", A (A1a): a colour for one chat, kept in the chat's own slot next to its tags.
describe('the colours', () => {
  test('six names, the same on both screens; any case; anything else is not one', () => {
    expect(Object.keys(CHAT_COLORS)).toEqual(['blue', 'green', 'gold', 'violet', 'orange', 'red']);
    expect(cleanColor(' Blue ')).toBe('blue');
    expect(cleanColor('pink')).toBeNull();
    expect(colorDotHtml('green')).toBe('<span class="chat-dot" style="color:#7fd88f" title="This chat\'s colour: green">●</span>');
    expect(colorDotHtml(null)).toBe('');
  });
});

describe('POST/GET /api/color', () => {
  const sessions = { ses_abcdefgh: { id: 'ses_abcdefgh', directory: 'C:/p', metadata: { golaamTags: ['study'] } } };
  const patches = [];
  const engine = {
    sessionFor: chat => (chat === 'c1' ? 'ses_abcdefgh' : undefined),
    openChats: () => [{ chatId: 'c1', cwd: 'C:/p' }],
    request: async (route, opts = {}) => {
      const s = sessions.ses_abcdefgh;
      if (opts.method === 'PATCH') { patches.push(opts.body); s.metadata = opts.body.metadata; return s; }
      return s;
    },
  };
  const routes = createChatColorRoutes({ engine, readJson: async req => req.body });
  const call = async (method, url, body) => {
    let status, out;
    const res = { writeHead: s => { status = s; }, end: t => { out = JSON.parse(t); } };
    const handled = await routes.handle({ method, body }, res, new URL(`http://x${url}`));
    return handled ? { status, ...out } : null;
  };

  test("a colour for this chat keeps the chat's tags", async () => {
    expect(await call('POST', '/api/color', { chat: 'c1', color: 'Blue' })).toMatchObject({ ok: true, color: 'blue' });
    expect(sessions.ses_abcdefgh.metadata).toEqual({ golaamTags: ['study'], golaamColor: 'blue' });
    expect(await call('GET', '/api/color?session=ses_abcdefgh&directory=C%3A%2Fp')).toMatchObject({ ok: true, color: 'blue' });
  });
  test('none takes it off; a name that is not a colour says which are', async () => {
    expect(await call('POST', '/api/color', { chat: 'c1', color: 'none' })).toMatchObject({ ok: true, color: null });
    expect(sessions.ses_abcdefgh.metadata).toEqual({ golaamTags: ['study'] });
    expect(await call('POST', '/api/color', { chat: 'c1', color: 'pink' })).toMatchObject({ ok: false, status: 400, error: 'Pick blue, green, gold, violet, orange or red (none takes it off).' });
  });
  test('the page before its chat exists: nothing to colour yet', async () => {
    expect(await call('POST', '/api/color', { chat: 'new1', color: 'red' })).toMatchObject({ ok: false, status: 404, error: 'Send a message first: then this chat can have a colour.' });
  });
});
