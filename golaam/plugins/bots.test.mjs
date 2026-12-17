import { expect, test } from 'bun:test';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import plugin, { sendToBot } from './bots.mjs';

test("message_bot asks golaam-next's server, with this chat's session, and gives back its words", async () => {
  const sent = [];
  const fetchImpl = async (url, opts) => { sent.push({ url, headers: opts.headers, body: JSON.parse(opts.body) }); return { ok: true, json: async () => ({ output: 'Reply from kit: ok' }) }; };
  expect(await sendToBot({ url: 'http://127.0.0.1:1', token: 't0k', sessionID: 'ses_a', bot: 'kit', message: 'hi', fetchImpl })).toBe('Reply from kit: ok');
  expect(sent[0]).toEqual({ url: 'http://127.0.0.1:1/api/bots/message', headers: { 'content-type': 'application/json', 'x-golaam-token': 't0k' }, body: { sessionID: 'ses_a', bot: 'kit', message: 'hi' } });
  expect(await sendToBot({ url: 'http://x', token: 't', sessionID: 's', bot: 'k', message: 'm', fetchImpl: async () => ({ ok: false, status: 401 }) })).toMatch(/answered 401/);
});

test("offered only with the server's address and key, and a bot of the user's own to talk to (the user, 2026-10-13)", async () => {
  const bots = join(process.env.GOLAAM_CONFIG_DIR, 'bots');
  try {
    expect(await plugin.server({}, {})).toEqual({});
    // Golaam's own settings file is not a bot of the user's.
    mkdirSync(join(bots, 'golaam'), { recursive: true });
    writeFileSync(join(bots, 'golaam', 'bot.json'), '{}');
    expect(await plugin.server({}, { url: 'http://x', token: 't' })).toEqual({});
    mkdirSync(join(bots, 'kit'), { recursive: true });
    writeFileSync(join(bots, 'kit', 'bot.json'), '{}');
    expect(Object.keys((await plugin.server({}, { url: 'http://x', token: 't' })).tool)).toEqual(['message_bot']);
  } finally {
    rmSync(bots, { recursive: true, force: true });
  }
});
