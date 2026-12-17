// Board E "Ready means it answers" (the user's OK: E1a, E2a). Hermetic: a stand-in engine and a throwaway home.
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createConnectionCheck } from './connection-check.mjs';

let home;
beforeEach(() => { home = mkdtempSync(join(tmpdir(), 'gn-conncheck-')); });
afterEach(() => rmSync(home, { recursive: true, force: true }));

const catalog = {
  connected: ['nvidia', 'openrouter', 'google', 'chatgpt-web'],
  default: { nvidia: 'nvidia/nemotron', openrouter: 'x/free', google: 'gemini-flash', 'chatgpt-web': 'luna' },
  all: [
    { id: 'nvidia', name: 'NVIDIA', models: { 'nvidia/nemotron': {} } },
    { id: 'openrouter', name: 'OpenRouter', models: { 'x/free': {} } },
    { id: 'google', name: 'Google', models: { 'gemini-flash': {} } },
    { id: 'chatgpt-web', name: 'ChatGPT Web', models: { luna: {} } },
  ],
};
const failure = (statusCode, message) => Object.assign(new Error(message), { engineError: { name: 'APIError', data: { statusCode, message } } });

function engine(answers) {
  const calls = [];
  return {
    calls,
    catalog: async () => catalog,
    talk: async a => { calls.push(a); const r = answers[a.provider]; if (r instanceof Error) throw r; return r ?? 'OK'; },
  };
}

describe('Check now: every account and key answers one word', () => {
  test('each provider with a key or sign-in, on its own default model; ChatGPT Web only when it is the one picked', async () => {
    const e = engine({ openrouter: failure(401, 'Invalid API key'), google: failure(402, 'Insufficient credit') });
    let t = 1000;
    const check = createConnectionCheck({ engine: e, home, now: () => (t += 500) });
    const results = await check.run({ picked: 'nvidia' });
    expect(e.calls.map(c => [c.provider, c.model])).toEqual([['nvidia', 'nvidia/nemotron'], ['openrouter', 'x/free'], ['google', 'gemini-flash']]);
    expect(e.calls[0].system).toMatch(/OK/);
    expect(results.nvidia).toMatchObject({ name: 'NVIDIA', ok: true, model: 'nvidia/nemotron' });
    expect(results.openrouter).toMatchObject({ name: 'OpenRouter', ok: false, kind: 'auth', words: 'key refused' });
    expect(results.google).toMatchObject({ ok: false, kind: 'credit', words: 'no credit' });
    expect(results['chatgpt-web']).toBeUndefined();
    // Kept: what the page, Settings › About and /setup-golaam read.
    expect(check.read().results.openrouter.words).toBe('key refused');
    expect(check.read().at).toBeGreaterThan(0);
    // Picked, ChatGPT Web is asked too.
    await check.run({ picked: 'chatgpt-web' });
    expect(e.calls.at(-1).provider).toBe('chatgpt-web');
  });

  test('one provider only (a key just saved): the others keep what they said', async () => {
    const e = engine({ openrouter: failure(401, 'Invalid API key') });
    const check = createConnectionCheck({ engine: e, home });
    await check.run({});
    e.calls.length = 0;
    const fixed = engine({});
    const again = createConnectionCheck({ engine: fixed, home });
    await again.run({ only: 'openrouter' });
    expect(fixed.calls.map(c => c.provider)).toEqual(['openrouter']);
    expect(again.read().results.openrouter.ok).toBe(true);
    expect(again.read().results.nvidia.ok).toBe(true);
  });

  // Found live (2026-12-14): a key Google refused still counted as connected (the setup offered Continue and stopped
  // opening by itself). The kept check is the one place that knows a key was refused.
  test('refused(): the providers whose key was refused last time; forget(): a changed key drops what it said', async () => {
    const check = createConnectionCheck({ engine: engine({ openrouter: failure(401, 'Invalid API key'), google: failure(402, 'Insufficient credit') }), home });
    expect([...check.refused()]).toEqual([]);
    await check.run({});
    expect([...check.refused()]).toEqual(['openrouter']);
    check.forget(['openrouter', 'not-there']);
    expect([...check.refused()]).toEqual([]);
    expect(check.read().results.google.words).toBe('no credit');
  });

  test('a call that hangs is "unreachable" after its time, not a check that never ends', async () => {
    const e = { catalog: async () => ({ ...catalog, connected: ['nvidia'] }), talk: () => new Promise(() => {}) };
    const check = createConnectionCheck({ engine: e, home, timeoutMs: 20 });
    expect((await check.run({})).nvidia).toMatchObject({ ok: false, kind: 'slow', words: 'slow: no answer in time' });
  });

  test('nothing checked yet: nothing read', () => {
    expect(createConnectionCheck({ engine: engine({}), home }).read()).toEqual({ at: 0, results: {} });
  });
});

// Found live (board E): GitHub Copilot came back "model not offered" on the engine's default model, while the
// account works; and nine providers one after another took 186 s.
describe('asked fairly, and quickly', () => {
  test('a model you used lately first; a model not offered is not the key failing: the next model is tried', async () => {
    const { mkdirSync, writeFileSync } = await import('node:fs');
    mkdirSync(join(home, 'opencode', 'state', 'opencode'), { recursive: true });
    writeFileSync(join(home, 'opencode', 'state', 'opencode', 'model.json'), JSON.stringify({ recent: [{ providerID: 'copilot', modelID: 'gpt-mini' }] }));
    const cat = { connected: ['copilot', 'other'], default: { copilot: 'gpt-big', other: 'm1' }, all: [
      { id: 'copilot', name: 'GitHub Copilot', models: { 'gpt-big': {}, 'gpt-mini': {}, 'gpt-x': {} } },
      { id: 'other', name: 'Other', models: { m1: {}, m2: {} } },
    ] };
    const calls = [];
    const e = { catalog: async () => cat, talk: async a => {
      calls.push(`${a.provider}/${a.model}`);
      if (a.model === 'm1') throw failure(404, 'model_not_supported');
      return 'OK';
    } };
    const results = await createConnectionCheck({ engine: e, home }).run({});
    expect(calls).toEqual(['copilot/gpt-mini', 'other/m1', 'other/m2']);
    expect(results.copilot).toMatchObject({ ok: true, model: 'gpt-mini' });
    expect(results.other).toMatchObject({ ok: true, model: 'm2' });
  });

  test('every provider is asked at the same time, not one after another', async () => {
    let open = 0;
    let most = 0;
    const e = { catalog: async () => catalog, talk: async () => { open++; most = Math.max(most, open); await new Promise(r => setTimeout(r, 20)); open--; return 'OK'; } };
    await createConnectionCheck({ engine: e, home }).run({});
    expect(most).toBe(3);
  });
});

// Found live (first-setup check, 2026-12-13): the engine's Google default was an image model, so a good free
// Gemini key could be reported as failing. Golaam's own model for a key (the model menu's default) comes first.
test('a key is asked on Golaam\'s own model for it before the engine\'s default', async () => {
  const cat = { connected: ['google'], default: { google: 'gemini-3-pro-image' }, all: [{ id: 'google', name: 'Google', models: {
    'gemini-3-pro-image': { modalities: { input: ['text', 'image'], output: ['text', 'image'] } },
    'gemini-flash-lite-latest': { modalities: { input: ['text'], output: ['text'] } },
  } }] };
  const calls = [];
  const results = await createConnectionCheck({ engine: { catalog: async () => cat, talk: async a => { calls.push(a.model); return 'OK'; } }, home }).run({ only: 'google' });
  expect(calls).toEqual(['gemini-flash-lite-latest']);
  expect(results.google).toMatchObject({ ok: true, model: 'gemini-flash-lite-latest' });
});

// Found live (board E): Groq was asked on a speech model (whisper); three providers were busy, not broken.
describe('what the live check taught', () => {
  test('only a model that takes and gives text is asked', async () => {
    const cat = { connected: ['groq'], default: { groq: 'whisper' }, all: [{ id: 'groq', name: 'Groq', models: {
      whisper: { modalities: { input: ['audio'], output: ['text'] } },
      llama: { modalities: { input: ['text'], output: ['text'] } },
    } }] };
    const calls = [];
    await createConnectionCheck({ engine: { catalog: async () => cat, talk: async a => { calls.push(a.model); return 'OK'; } }, home }).run({});
    expect(calls).toEqual(['llama']);
  });
  test('no answer in time is "slow", not a failure; a problem the provider names is kept in its words', async () => {
    const e = { catalog: async () => ({ ...catalog, connected: ['nvidia', 'google'] }), talk: a => (a.provider === 'google' ? Promise.reject(failure(undefined, 'CLOUDFLARE_GATEWAY_ID missing. Set with: export CLOUDFLARE_GATEWAY_ID=<value>')) : new Promise(() => {})) };
    const results = await createConnectionCheck({ engine: e, home, timeoutMs: 20 }).run({});
    expect(results.nvidia).toMatchObject({ ok: false, kind: 'slow', words: 'slow: no answer in time' });
    expect(results.google).toMatchObject({ ok: false, kind: 'other', words: 'did not answer', message: 'CLOUDFLARE_GATEWAY_ID missing. Set with: export CLOUDFLARE_GATEWAY_ID=<value>' });
  });
});
