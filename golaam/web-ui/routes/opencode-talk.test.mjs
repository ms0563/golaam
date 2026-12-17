import { describe, expect, test } from 'bun:test';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { configContent, createOpenCode, golaamPlugins, markInstructions, TALK_AGENT } from './opencode.mjs';

// engine.talk against a fake OpenCode: its session routes in memory.
// Nothing is started, nothing leaves this process.

function fake({ answer = { info: { role: 'assistant' }, parts: [{ type: 'text', text: '["a", "b"]' }] }, slow = false, env = {} } = {}) {
  const calls = [];
  const spawn = () => {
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
    calls.push({ method, path: u.pathname, directory: u.searchParams.get('directory'), body: opts.body ? JSON.parse(opts.body) : undefined, timeout: opts.timeout });
    if (u.pathname === '/session' && method === 'POST') return reply({ id: 'ses_talk' });
    // A chat to copy (/btw): its messages, the last one an answer still being written.
    if (u.pathname === '/session/ses_chat/message' && method === 'GET') return reply([{ info: { id: 'msg_1', role: 'user' } }, { info: { id: 'msg_2', role: 'assistant', time: { created: 1 } } }]);
    if (u.pathname === '/session/ses_done/message' && method === 'GET') return reply([{ info: { id: 'msg_1', role: 'user' } }, { info: { id: 'msg_2', role: 'assistant', time: { created: 1, completed: 2 } } }]);
    if (/^\/session\/ses_(chat|done)\/fork$/.test(u.pathname) && method === 'POST') return reply({ id: 'ses_talk' });
    if (u.pathname === '/session/ses_talk/message') {
      if (slow) await new Promise(r => setTimeout(r, 60));
      return reply(answer);
    }
    return reply(true);
  };
  return { engine: createOpenCode({ repoRoot: 'C:/golaam', env, spawn, fetchImpl, bun: 'bun' }), calls };
}

describe('engine.talk: one text-only model call for Golaam\'s own work', () => {
  test('in a session of its own: titled, every tool denied, on the talk agent, deleted afterwards', async () => {
    const { engine, calls } = fake();
    const text = await engine.talk({ cwd: 'C:/job', provider: 'nvidia', model: 'm1', system: 'Plan searches.', message: 'Topic: tea' });
    expect(text).toBe('["a", "b"]');
    const made = calls.find(c => c.path === '/session' && c.method === 'POST');
    // Titled up front, so OpenCode spends no call on a title; no tool is offered.
    expect(made.body).toEqual({ title: 'Golaam', permission: [{ permission: '*', pattern: '*', action: 'deny' }] });
    expect(made.directory).toBe('C:/job');
    const sent = calls.find(c => c.path === '/session/ses_talk/message');
    expect(sent.body).toEqual({ model: { providerID: 'nvidia', modelID: 'm1' }, agent: TALK_AGENT, system: markInstructions('Plan searches.'), parts: [{ type: 'text', text: 'Topic: tea' }] });
    // Gone afterwards: it never shows in Past chats.
    expect(calls.at(-1)).toMatchObject({ method: 'DELETE', path: '/session/ses_talk', directory: 'C:/job' });
    engine.stop();
  });

  // Board "Batch 1, drawn", C: /btw answers knowing the chat, in a copy of it (OpenCode's fork), then the copy goes.
  test('from a copy of a chat: without an answer still being written; the copy is deleted, the chat untouched', async () => {
    const { engine, calls } = fake();
    expect(await engine.talk({ cwd: 'C:/w', provider: 'nvidia', model: 'm1', message: 'what does RAM stand for?', fork: 'ses_chat' })).toBe('["a", "b"]');
    expect(calls.some(c => c.path === '/session' && c.method === 'POST')).toBe(false);
    expect(calls.find(c => c.path === '/session/ses_chat/fork')).toMatchObject({ method: 'POST', body: { messageID: 'msg_2' }, directory: 'C:/w' });
    expect(calls.find(c => c.path === '/session/ses_talk/message').body).toMatchObject({ agent: TALK_AGENT, parts: [{ type: 'text', text: 'what does RAM stand for?' }] });
    expect(calls.at(-1)).toMatchObject({ method: 'DELETE', path: '/session/ses_talk' });
    expect(calls.some(c => c.path.startsWith('/session/ses_chat') && c.method !== 'GET' && !c.path.endsWith('/fork'))).toBe(false);
    // A finished chat is copied whole.
    const done = fake();
    await done.engine.talk({ cwd: 'C:/w', message: 'x', fork: 'ses_done' });
    expect(done.calls.find(c => c.path === '/session/ses_done/fork').body).toEqual({});
    engine.stop();
    done.engine.stop();
  });

  test("the model's failure is thrown, and the session still goes", async () => {
    const { engine, calls } = fake({ answer: { info: { role: 'assistant', error: { name: 'APIError', data: { message: 'rate limited' } } }, parts: [] } });
    await expect(engine.talk({ cwd: 'C:/job', message: 'x' })).rejects.toThrow('rate limited');
    expect(calls.at(-1)).toMatchObject({ method: 'DELETE', path: '/session/ses_talk' });
    // The engine's error itself rides along, so a check can sort it as a failed chat is (board E).
    const caught = await engine.talk({ cwd: 'C:/job', message: 'x' }).catch(err => err);
    expect(caught.engineError).toEqual({ name: 'APIError', data: { message: 'rate limited' } });
    const empty = fake({ answer: { info: { role: 'assistant' }, parts: [{ type: 'reasoning', text: 'hmm' }] } });
    await expect(empty.engine.talk({ cwd: 'C:/job', message: 'x' })).rejects.toThrow('empty response');
    engine.stop();
    empty.engine.stop();
  });

  // Found live 2026-10-20 (step 3's test set): the Applications box and Insights gave no folder, so
  // OpenCode worked in its own, the repo, and sent its builder file (packages/opencode/AGENTS.md,
  // ~10,000 characters of coding rules) with every call. A call given no folder gets one of Golaam's own.
  test("given no folder, it works in one of Golaam's own (never OpenCode's, the repo)", async () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'gn-talk-'));
    try {
      const { engine, calls } = fake({ env: { GOLAAM_CONFIG_DIR: home } });
      await engine.talk({ provider: 'nvidia', model: 'm1', system: 'Understand this.', message: 'MIT' });
      const own = path.join(home, 'talk');
      expect(calls.filter(c => c.path.startsWith('/session')).map(c => c.directory)).toEqual([own, own, own]);
      expect(fs.statSync(own).isDirectory()).toBe(true);
      // A call given its folder keeps it.
      await engine.talk({ cwd: 'C:/job', message: 'x' });
      expect(calls.at(-1).directory).toBe('C:/job');
      engine.stop();
    } finally {
      fs.rmSync(home, { recursive: true, force: true });
    }
  });

  // Found live 2026-10-20 (step 3): ChatGPT Web's road write-up took over 5 minutes and failed "The
  // operation timed out.": Bun's fetch gives up at 300 s by itself (measured: 300 s; timeout: false
  // answered at 320 s). The one wait for the whole answer has no clock of its own; Stop still ends it.
  test("waiting for the answer has no clock of its own (Bun's fetch stops at 5 minutes)", async () => {
    const { engine, calls } = fake();
    await engine.talk({ cwd: 'C:/job', message: 'x' });
    expect(calls.find(c => c.path === '/session/ses_talk/message').timeout).toBe(false);
    // Everything else keeps Bun's.
    expect(calls.find(c => c.path === '/session').timeout).toBeUndefined();
    engine.stop();
  });

  test('stopping it asks OpenCode to stop that session', async () => {
    const { engine, calls } = fake({ slow: true });
    const stop = new AbortController();
    const going = engine.talk({ cwd: 'C:/job', message: 'x', signal: stop.signal });
    await new Promise(r => setTimeout(r, 20));
    stop.abort();
    await going;
    expect(calls.some(c => c.path === '/session/ses_talk/abort' && c.method === 'POST')).toBe(true);
    engine.stop();
  });

  test('the talk agent is in the config: text only (every tool denied), primary, its own prompt; it joins the user\'s agents', () => {
    const ours = golaamPlugins({ repoRoot: 'C:/golaam-next', home: 'C:/h' });
    expect(ours.agent[TALK_AGENT]).toMatchObject({ mode: 'primary', permission: { '*': 'deny' } });
    expect(typeof ours.agent[TALK_AGENT].prompt).toBe('string');
    const merged = JSON.parse(configContent(JSON.stringify({ agent: { mine: { prompt: 'p' } } }), ours));
    expect(Object.keys(merged.agent)).toEqual(['mine', TALK_AGENT]);
    expect(JSON.parse(configContent(undefined, {})).agent).toBeUndefined();
  });
});
