// Board "Where Golaam is working" v2. Hermetic: the knock is a stand-in, no network.
import { describe, expect, test } from 'bun:test';
import { createReach, isThisComputer, providerAddress, reachTarget, KNOCK_AGAIN_MS, KNOCK_EVERY_MS } from './reach.mjs';
import { createConnectionsRoutes } from './connections.mjs';

const catalog = {
  connected: ['ollama', 'nvidia', 'google'],
  all: [
    { id: 'nvidia', api: 'https://integrate.api.nvidia.com/v1', npm: '@ai-sdk/openai-compatible', models: { 'nemotron-ultra': { api: { url: 'https://integrate.api.nvidia.com/v1' } } } },
    { id: 'google', npm: '@ai-sdk/google', models: { 'gemini-flash': { api: { npm: '@ai-sdk/google' } } } },
    { id: 'mystery', npm: 'some-unknown-sdk', models: { m: {} } },
  ],
};

describe('where Golaam works', () => {
  test('Ollama is on this computer; a cloud AI is online, knocked at its own address', () => {
    expect(reachTarget('ollama', 'qwen3', { catalog }).where).toBe('local');
    expect(reachTarget('nvidia', 'nemotron-ultra', { catalog })).toEqual({ where: 'online', knock: { host: 'integrate.api.nvidia.com', port: 443 } });
  });
  test("a library's own address when the catalogue leaves it blank, and Golaam's own providers", () => {
    expect(providerAddress('google', 'gemini-flash', { catalog })).toEqual({ host: 'generativelanguage.googleapis.com', port: 443 });
    expect(providerAddress('chatgpt-web', '', { catalog })).toEqual({ host: 'chatgpt.com', port: 443 });
    expect(providerAddress('claude-plan', '', { catalog })).toEqual({ host: 'api.anthropic.com', port: 443 });
  });
  test('an AI whose address is unknown is online with nothing to knock: never called offline', () => {
    expect(reachTarget('mystery', 'm', { catalog })).toEqual({ where: 'online', knock: null });
  });
  test('a provider you added at an address on this computer is on this computer; elsewhere, online', () => {
    expect(reachTarget('mine', '', { catalog, custom: { mine: { baseUrl: 'http://localhost:1234/v1/' } } }).where).toBe('local');
    expect(reachTarget('mine', '', { catalog, custom: { mine: { baseUrl: 'https://llm.example.org/v1/' } } }).knock).toEqual({ host: 'llm.example.org', port: 443 });
  });
  test('Ollama on another computer (OLLAMA_BASE_URL) is online', () => {
    expect(reachTarget('ollama', 'qwen3', { catalog, ollamaBase: 'http://gpu-box.lan:11434' }).where).toBe('online');
  });
  test('on this computer, another AI you connected is knocked, only to say what waits for the internet', () => {
    expect(reachTarget('ollama', 'qwen3', { catalog }).knock).toEqual({ host: 'integrate.api.nvidia.com', port: 443 });
    expect(reachTarget('ollama', 'qwen3', { catalog: { connected: ['ollama'], all: [] } }).knock).toBe(null);
  });
  test("this computer's own names", () => {
    for (const h of ['localhost', '127.0.0.1', '::1', 'app.localhost']) expect(isThisComputer(h)).toBe(true);
    for (const h of ['api.openai.com', '10.0.0.5', '']) expect(isThisComputer(h)).toBe(false);
  });
});

describe('the knock', () => {
  const target = { where: 'online', knock: { host: 'ai.example', port: 443 } };
  function setup(answers) {
    let t = 0;
    let knocks = 0;
    const reach = createReach({ knock: async () => { knocks++; return answers.shift() ?? true; }, now: () => t });
    return { reach, advance: ms => { t += ms; }, knocks: () => knocks };
  }

  test('one failed knock is a hiccup: offline only after two in a row', async () => {
    const { reach, advance } = setup([true, false, false]);
    expect((await reach.status(target)).internet).toBe('online');
    advance(KNOCK_EVERY_MS);
    const one = await reach.status(target);
    expect(one.internet).toBe('online');
    expect(one.retryMs).toBe(KNOCK_AGAIN_MS);
    advance(KNOCK_AGAIN_MS);
    expect((await reach.status(target)).internet).toBe('offline');
  });
  test('never offline before its first knock, and unknown until one works or two fail', async () => {
    const { reach, advance } = setup([false, false]);
    expect((await reach.status(target)).internet).toBe('unknown');
    advance(KNOCK_AGAIN_MS);
    expect((await reach.status(target)).internet).toBe('offline');
  });
  test('online again at the first knock that works', async () => {
    const { reach, advance } = setup([false, false, true]);
    await reach.status(target);
    advance(KNOCK_AGAIN_MS);
    await reach.status(target);
    advance(KNOCK_AGAIN_MS);
    const back = await reach.status(target);
    expect(back.internet).toBe('online');
    expect(back.retryMs).toBe(KNOCK_EVERY_MS);
  });
  test('a recent knock is reused; Check now (force) knocks at once', async () => {
    const { reach, advance, knocks } = setup([]);
    await reach.status(target);
    advance(1_000);
    await reach.status(target);
    expect(knocks()).toBe(1);
    await reach.status(target, { force: true });
    expect(knocks()).toBe(2);
  });
  test('nothing to knock: unknown, so never offline', async () => {
    const { reach, knocks } = setup([]);
    expect(await reach.status({ where: 'online', knock: null })).toEqual({ where: 'online', internet: 'unknown', retryMs: KNOCK_EVERY_MS });
    expect(knocks()).toBe(0);
  });
});

describe('GET /api/connections/reach', () => {
  async function call(path, reach) {
    const routes = createConnectionsRoutes({ readBody: async () => '', forgetKeyCaches: () => {}, reach });
    let status = 0;
    let body = '';
    const res = { writeHead: s => { status = s; }, end: b => { body = b; } };
    const handled = await routes.handle({ method: 'GET' }, res, new URL(`http://x${path}`));
    return { handled, status, json: body ? JSON.parse(body) : null };
  }
  test('answers where Golaam works for the pick, and passes Check now on', async () => {
    let asked = null;
    const r = await call('/api/connections/reach?provider=nvidia&model=nvidia/llama-3.1-nemotron-ultra&force=1', async a => { asked = a; return { where: 'online', internet: 'offline', retryMs: KNOCK_AGAIN_MS }; });
    expect(r.status).toBe(200);
    expect(r.json).toEqual({ ok: true, where: 'online', internet: 'offline', retryMs: KNOCK_AGAIN_MS });
    expect(asked).toEqual({ provider: 'nvidia', model: 'nvidia/llama-3.1-nemotron-ultra', force: true });
  });
  test('refuses a name that is not a provider', async () => {
    const r = await call('/api/connections/reach?provider=%3Cscript%3E', async () => ({}));
    expect(r.status).toBe(400);
  });
});
