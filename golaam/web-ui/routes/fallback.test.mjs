import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createKeyPool } from './key-pool.mjs';
import { canSwitch, cardChoices, causeText, classify, createFallback, createTerminalFallback, isModelId, runWithFallback } from './fallback.mjs';

const apiError = (statusCode, message, extra = {}) => ({ name: 'APIError', data: { message, statusCode, ...extra } });

describe('what went wrong, in kinds and words', () => {
  test('rate limit (with its reset), credit, sign-in, a refused model, down, network; an overflow or a stop is not switchable', () => {
    const now = 1_000_000;
    expect(classify(apiError(429, 'Too Many Requests', { responseHeaders: { 'retry-after': '120' } }), now)).toMatchObject({ kind: 'rate', status: 429, resetAt: now + 120_000 });
    expect(classify(apiError(402, 'Payment required')).kind).toBe('credit');
    expect(classify(apiError(400, 'Insufficient credits on this account')).kind).toBe('credit');
    expect(classify(apiError(401, 'Invalid API key')).kind).toBe('auth');
    expect(classify(apiError(400, 'model_not_supported')).kind).toBe('refused');
    expect(classify(apiError(503, 'Service Unavailable')).kind).toBe('down');
    expect(classify({ name: 'RequestError', data: { message: 'fetch failed' } }).kind).toBe('network');
    expect(classify({ name: 'ContextOverflowError', data: { message: 'too long' } }).kind).toBe('overflow');
    expect(classify({ name: 'MessageAbortedError', data: {} }).kind).toBe('aborted');
    expect(['rate', 'credit', 'auth', 'refused', 'down', 'network'].every(canSwitch)).toBe(true);
    expect(['overflow', 'aborted', 'other'].some(canSwitch)).toBe(false);
  });
  // Found live 2026-10-20 (step 3): Google's own words when no key reached it; a research run read it
  // as nothing it could act on, so it neither switched nor stopped.
  test('a key that never reached the provider is a sign-in problem', () => {
    const said = message => classify({ name: 'UnknownError', data: { message } }).kind;
    expect(said("Google Generative AI API key is missing. Pass it using the 'apiKey' parameter or the GOOGLE_GENERATIVE_AI_API_KEY environment variable.")).toBe('auth');
    expect(said('Missing API key')).toBe('auth');
  });

  // Found live 2026-12-13 (first setup): a wrong Gemini key comes back as a 400 in Google's words, and the setup
  // said "Gemini did not answer: did not answer" instead of "key refused".
  test('Google\'s words for a wrong key are a refused key', () => {
    const said = (message, statusCode = 400) => classify({ name: 'APIError', data: { statusCode, message } }).kind;
    expect(said('API key not valid. Please pass a valid API key.')).toBe('auth');
  });
  // The user, 2026-10-13: ChatGPT Web's page froze; after 7 minutes the chat showed only
  // "ChatGPT browser DOM observation did not respond within 5000ms", not the card.
  test("a model's page that stops responding is a model that is not answering: the card, not raw words", () => {
    const stalled = message => classify({ name: 'UnknownError', data: { message } }).kind;
    expect(stalled('ChatGPT browser DOM observation did not respond within 5000ms')).toBe('down');
    expect(stalled('ChatGPT accepted the message but did not expose its assistant turn in the DOM')).toBe('down');
    expect(stalled('ChatGPT rendered the composer but its model/effort control did not become ready')).toBe('down');
    expect(stalled('ChatGPT stopped generating but did not expose its completed-turn action; the ChatGPT DOM may have changed')).toBe('down');
    // Not every "did not" is a stall.
    expect(stalled('The file did not contain any text')).toBe('other');
  });

  test("the card's reason is the error's words, not the engine's stack (live: a typed model id it doesn't know)", () => {
    const stack = 'ProviderModelNotFoundError: Model not found: vendora/m9.\n    at <anonymous> (C:\\x\\provider.ts:1913:27)\n    at SessionPrompt.getModel (C:\\x\\prompt.ts:1141:32)';
    const cls = classify({ name: 'UnknownError', data: { message: stack } });
    expect(cls.kind).toBe('refused');
    expect(causeText(cls, 'Vendora')).toBe('Vendora will not run this model: Model not found: vendora/m9.');
  });

  test('the card says why, and whether it was already retried (board 1)', () => {
    expect(causeText({ kind: 'rate', status: 429 }, 'NVIDIA')).toBe('NVIDIA is limiting requests (429). It tried 5 times over a minute.');
    expect(causeText({ kind: 'auth', status: 401, message: 'Invalid API key' }, 'Groq')).toBe('Groq refused the sign-in or key (401): Invalid API key');
  });

  test("a provider's \"not available for integrator\" refusal, in plain words, with the models it does offer (the all-Golaam sweep)", () => {
    const message = 'The requested model is not available for integrator "opencode". Available models: [gpt-4.1 claude-fable-5 gpt-5-mini]. Verify the correct Copilot-Integration-Id header is being sent.';
    expect(causeText({ kind: 'refused', status: 400, message }, 'GitHub Copilot')).toBe('GitHub Copilot does not offer this model to apps like Golaam (400). It offers: gpt-4.1, claude-fable-5, gpt-5-mini.');
    expect(causeText({ kind: 'refused', status: 400, message: 'The requested model is not supported.' }, 'GitHub Copilot')).toBe('GitHub Copilot will not run this model (400): The requested model is not supported.');
  });
});

describe('backups and the bench', () => {
  let home;
  let clock;
  let fb;
  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'gn-fb-'));
    clock = 10_000_000;
    fb = createFallback({ home, now: () => clock });
  });
  afterEach(() => rmSync(home, { recursive: true, force: true }));

  test('the list is kept in order, cleaned, at most 8', async () => {
    expect(fb.backups()).toEqual([]);
    const saved = await fb.saveBackups([{ provider: 'gemini', model: 'g1' }, { provider: 'gemini', model: 'g1' }, { provider: 'bad provider!', model: 'x' }, { provider: 'openrouter', model: ' n:free ' }]);
    expect(saved).toEqual([{ provider: 'gemini', model: 'g1' }, { provider: 'openrouter', model: 'n:free' }]);
    expect(createFallback({ home }).backups()).toEqual(saved);
  });

  test('busy: until the declared reset, else 60 s doubling to 4 h (Hermes); a success clears it', () => {
    const m = { provider: 'nvidia', model: 'x' };
    expect(fb.benchModel(m, { kind: 'rate', resetAt: clock + 300_000 })).toBe(clock + 300_000);
    fb.clear(m);
    expect(fb.benchModel(m, { kind: 'rate' })).toBe(clock + 60_000);
    expect(fb.benchModel(m, { kind: 'rate' })).toBe(clock + 120_000);
    for (let i = 0; i < 10; i++) fb.benchModel(m, { kind: 'rate' });
    expect(fb.benchedUntil(m)).toBe(clock + 4 * 3_600_000);
    clock += 5 * 3_600_000;
    expect(fb.benchedUntil(m)).toBeNull();
  });

  // The old terminal's cool-downs (providerFallback.ts COOLDOWN_MS), board rule 8.
  test('down or unreachable: 30 s; a refused key or no credit: the whole provider sits out a day', () => {
    expect(fb.benchModel({ provider: 'groq', model: 'g' }, { kind: 'down' })).toBe(clock + 30_000);
    expect(fb.benchModel({ provider: 'groq', model: 'g' }, { kind: 'network' })).toBe(clock + 30_000);
    fb.benchModel({ provider: 'nvidia', model: 'a' }, { kind: 'auth' });
    expect(fb.benchedUntil({ provider: 'nvidia', model: 'another' })).toBe(clock + 24 * 3_600_000);
    fb.benchModel({ provider: 'openai', model: 'o' }, { kind: 'credit', resetAt: clock + 600_000 });
    expect(fb.benchedUntil({ provider: 'openai', model: 'p' })).toBe(clock + 600_000);
    fb.clear({ provider: 'nvidia', model: 'a' });
    expect(fb.benchedUntil({ provider: 'nvidia', model: 'another' })).toBeNull();
  });
});

describe('one message, with fallback', () => {
  let home;
  let fb;
  let attempts;
  let requests;
  let script;
  const engine = {
    async runTurn(args) {
      attempts.push({ provider: args.provider, model: args.model, resume: args.resume });
      return script(args, attempts.length);
    },
    async request(route, opts) { requests.push({ route, ...opts }); return []; },
  };
  const fail = (code, msg, extra = {}) => ({ sessionID: 'ses_1', isError: true, error: msg, errorData: apiError(code, msg, extra), userMessageID: 'msg_user' });
  const ok = model => ({ sessionID: 'ses_1', isError: false, result: 'done', model });
  const names = id => ({ nvidia: 'NVIDIA', gemini: 'Gemini', openrouter: 'OpenRouter' }[id] ?? id);
  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'gn-fbrun-'));
    fb = createFallback({ home });
    attempts = [];
    requests = [];
  });
  afterEach(() => rmSync(home, { recursive: true, force: true }));
  const args = { chatId: 'c', cwd: 'C:/w', provider: 'nvidia', model: 'nemo', message: 'hi', resume: 'ses_past' };

  test('with backups: the message is taken back and the first backup answers, said in a line; a refused backup leads to the next', async () => {
    await fb.saveBackups([{ provider: 'gemini', model: 'g1' }, { provider: 'openrouter', model: 'o1' }]);
    script = (a, n) => (n === 1 ? fail(429, 'Too Many Requests') : n === 2 ? fail(401, 'Invalid API key') : ok('o1'));
    const sent = [];
    const turn = await runWithFallback({ engine, args, fallback: fb, send: (n, d) => sent.push([n, d]), names });
    expect(attempts.map(x => `${x.provider}/${x.model}`)).toEqual(['nvidia/nemo', 'gemini/g1', 'openrouter/o1']);
    expect(attempts.map(x => x.resume)).toEqual(['ses_past', undefined, undefined]);
    expect(requests.filter(r => r.route.endsWith('/revert')).map(r => r.body)).toEqual([{ messageID: 'msg_user' }, { messageID: 'msg_user' }]);
    expect(turn).toMatchObject({ isError: false, backup: true, provider: 'openrouter', model: 'o1' });
    expect(sent.filter(([n]) => n === 'switched').map(([, d]) => d.text)[0]).toMatch(/^NVIDIA is limiting requests \(429\), so Gemini · g1 answers this one\. NVIDIA again from your next message; it is skipped until /);
    expect(sent.some(([n]) => n === 'error')).toBe(false);
    // The next message: NVIDIA and Gemini are benched, so OpenRouter answers straight away, said so.
    attempts.length = 0;
    script = () => ok('o1');
    const sent2 = [];
    await runWithFallback({ engine, args, fallback: fb, send: (n, d) => sent2.push([n, d]), names });
    expect(attempts.map(x => x.provider)).toEqual(['openrouter']);
    expect(sent2[0][1].text).toMatch(/^NVIDIA is skipped until .+, so OpenRouter · o1 answers this one\./);
  });

  // Board "Several keys, compared" (A1, B1): your next key, same model, before any card.
  test('several keys: the next key answers the same model by itself, the answer names it; all out: the card, "on both your keys"', async () => {
    const env = { NVIDIA_API_KEY: 'k-one', NVIDIA_API_KEY_2: 'k-two' };
    const pool = createKeyPool({ home, env, keyOf: async p => (p === 'nvidia' ? { name: 'NVIDIA_API_KEY', npm: '@ai-sdk/openai-compatible' } : null) });
    pool.name('NVIDIA_API_KEY_2', 'work');
    // The engine plugin asks for the key at each attempt.
    script = async (a, n) => { await pool.pick('nvidia', a.model, 'ses_1'); return n === 1 ? fail(429, 'Too Many Requests') : ok(a.model); };
    const asked = [];
    const turn = await runWithFallback({ engine, args, fallback: fb, names, pool, ask: async info => { asked.push(info); return { kind: 'cancel' }; } });
    expect(attempts.map(x => `${x.provider}/${x.model}`)).toEqual(['nvidia/nemo', 'nvidia/nemo']);
    expect(asked).toEqual([]);
    expect(requests.filter(r => r.route.endsWith('/revert')).map(r => r.body)).toEqual([{ messageID: 'msg_user' }]);
    expect(turn).toMatchObject({ isError: false, provider: 'nvidia', model: 'nemo', key: 'work' });
    // Both keys out (key 1 still resting from above, the work key now refused): the card, saying so.
    attempts.length = 0;
    script = async a => { await pool.pick('nvidia', a.model, 'ses_1'); return fail(401, 'Invalid API key'); };
    await runWithFallback({ engine, args, fallback: fb, names, pool, ask: async info => { asked.push(info); return { kind: 'cancel' }; } });
    expect(attempts.length).toBe(1);
    expect(asked[0].cause).toBe('NVIDIA refused the sign-in or key (401) on both your keys: Invalid API key');
  });

  test('no backups: the card asks; "another model" sends it again there; the pickers stay the user\'s', async () => {
    script = (a, n) => (n === 1 ? fail(429, 'Too Many Requests') : ok(a.model));
    const asked = [];
    const turn = await runWithFallback({ engine, args, fallback: fb, names, ask: async info => { asked.push(info); return { kind: 'model', model: 'nemo-2' }; }, choices: async () => ({ providers: [{ provider: 'gemini', label: 'Gemini', model: 'g1' }] }) });
    expect(asked[0]).toMatchObject({ failedLabel: 'NVIDIA · nemo', cause: 'NVIDIA is limiting requests (429). It tried 5 times over a minute.', currentProvider: 'nvidia', providers: [{ provider: 'gemini' }] });
    expect(attempts.map(x => x.model)).toEqual(['nemo', 'nemo-2']);
    expect(turn).toMatchObject({ isError: false, backup: false });
  });

  // The user, board "Fallback, compared" (A2, 2026-10-08): in a chat someone can
  // answer, Golaam never switches by itself (the old Golaam's rule), even with
  // fallbacks listed: the card asks. The list is for work nobody can be asked about.
  test('someone to ask and fallbacks listed: no switch by itself, the card asks; a benched pick is not skipped either', async () => {
    await fb.saveBackups([{ provider: 'gemini', model: 'g1' }]);
    script = (a, n) => (n === 1 ? fail(429, 'Too Many Requests') : ok(a.model));
    const asked = [];
    const sent = [];
    const ask = async info => { asked.push(info); return { kind: 'retry' }; };
    await runWithFallback({ engine, args, fallback: fb, send: (n, d) => sent.push([n, d]), names, ask });
    expect(asked).toHaveLength(1);
    expect(attempts.map(x => x.provider)).toEqual(['nvidia', 'nvidia']);
    expect(sent.some(([n]) => n === 'switched')).toBe(false);
    // NVIDIA is benched now: the next message still goes to it, not to the fallback.
    attempts.length = 0;
    fb.benchModel({ provider: 'nvidia', model: 'nemo' }, { kind: 'rate' });
    script = () => ok('nemo');
    await runWithFallback({ engine, args, fallback: fb, send: (n, d) => sent.push([n, d]), names, ask });
    expect(attempts.map(x => x.provider)).toEqual(['nvidia']);
  });

  test('a model id typed on the card is sent there (the old card: "Type a model id…"); only an id-shaped one', async () => {
    script = (a, n) => (n === 1 ? fail(429, 'Too Many Requests') : ok(a.model));
    await runWithFallback({ engine, args, fallback: fb, names, ask: async () => ({ kind: 'model', model: 'deepseek-ai/deepseek-v4-pro' }) });
    expect(attempts.map(x => x.model)).toEqual(['nemo', 'deepseek-ai/deepseek-v4-pro']);
  });

  test('a typed model the engine does not know ("Model not found", text only): the card again, as the old card did', async () => {
    // As the engine does it: the request fails with a bare 500, the reason comes as an error event.
    script = (a, n) => { if (n === 2) { a.send('error', { message: 'Model not found: nvidia/typo.' }); return { sessionID: 'ses_1', isError: true, error: "Golaam's engine answered 500: Unexpected server error", errorData: { name: 'RequestError', data: { message: 'Unexpected server error' } } }; } return n === 1 ? fail(401, 'Invalid API key') : ok(a.model); };
    const asked = [];
    const answers = [{ kind: 'model', model: 'typo' }, { kind: 'model', model: 'nemo-2' }];
    await runWithFallback({ engine, args, fallback: fb, names, ask: async info => { asked.push(info.cause); return answers.shift(); } });
    expect(asked).toHaveLength(2);
    expect(asked[1]).toContain('Model not found: nvidia/typo');
    expect(attempts.map(x => x.model)).toEqual(['nemo', 'typo', 'nemo-2']);
  });

  test('nobody to ask and no fallbacks: it stops, and the error names the best next one (the old notice)', async () => {
    script = () => fail(503, 'Service Unavailable');
    const sent = [];
    const turn = await runWithFallback({ engine, args, fallback: fb, send: (n, d) => sent.push([n, d]), names, choices: async () => ({ providers: [{ provider: 'gemini', label: 'Gemini', model: 'g1' }] }) });
    expect(turn.isError).toBe(true);
    expect(turn.error).toContain('Best next: Gemini · g1');
  });

  test('Stop on the card, or nobody to ask: the error as before, nothing switched', async () => {
    script = () => fail(503, 'Service Unavailable');
    const sent = [];
    const stopped = await runWithFallback({ engine, args, fallback: fb, send: (n, d) => sent.push([n, d]), names, ask: async () => ({ kind: 'cancel' }) });
    expect(stopped).toMatchObject({ isError: true, stopped: true });
    expect(attempts).toHaveLength(1);
    attempts.length = 0;
    const alone = await runWithFallback({ engine, args, fallback: fb, names });
    expect(alone.isError).toBe(true);
    expect(attempts).toHaveLength(1);
  });

  test('never after work started (words or a step), never for an overflow: the error stands', async () => {
    await fb.saveBackups([{ provider: 'gemini', model: 'g1' }]);
    script = a => { a.send('tool_call', { id: 't', name: 'bash' }); return fail(429, 'Too Many Requests'); };
    const sent = [];
    expect((await runWithFallback({ engine, args, fallback: fb, send: (n, d) => sent.push([n, d]), names })).isError).toBe(true);
    expect(attempts).toHaveLength(1);
    attempts.length = 0;
    script = () => ({ sessionID: 's', isError: true, error: 'too long', errorData: { name: 'ContextOverflowError', data: { message: 'too long' } } });
    await runWithFallback({ engine, args, fallback: fb, names });
    expect(attempts).toHaveLength(1);
  });

  test('an error event from a failed attempt is held, and shown only when no other model answers', async () => {
    await fb.saveBackups([{ provider: 'gemini', model: 'g1' }]);
    script = (a, n) => { if (n === 1) { a.send('error', { message: 'NVIDIA: 429' }); return fail(429, 'x'); } return ok('g1'); };
    const sent = [];
    await runWithFallback({ engine, args, fallback: fb, send: (n, d) => sent.push([n, d]), names });
    expect(sent.filter(([n]) => n === 'error')).toEqual([]);
  });
});

describe('a model its provider refused is not offered again (the old Golaam: markCopilotModelUnsupported)', () => {
  let home;
  let clock;
  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'gn-fbref-'));
    clock = 50_000_000;
  });
  afterEach(() => rmSync(home, { recursive: true, force: true }));

  test('remembered on disk for 7 days; "Try again" or an answer forgets it', () => {
    const fb = createFallback({ home, now: () => clock });
    const m = { provider: 'github-copilot', model: 'claude-sonnet-4.6' };
    fb.refuse(m);
    expect(fb.isRefused(m)).toBe(true);
    expect(createFallback({ home, now: () => clock }).isRefused(m)).toBe(true);
    expect(fb.isRefused({ provider: 'github-copilot', model: 'gpt-5-mini' })).toBe(false);
    fb.clear(m);
    expect(createFallback({ home, now: () => clock }).isRefused(m)).toBe(false);
    fb.refuse(m);
    clock += 8 * 24 * 3_600_000;
    expect(createFallback({ home, now: () => clock }).isRefused(m)).toBe(false);
  });

  test('only a refusal the provider itself answered counts, not a local "model not found"', async () => {
    const fb = createFallback({ home, now: () => clock });
    const engine = { async runTurn() { return turn; }, async request() { return []; } };
    const args = { chatId: 'c', cwd: 'C:/w', provider: 'github-copilot', model: 'claude-sonnet-4.6', message: 'hi' };
    let turn = { sessionID: 's', isError: true, errorData: apiError(400, 'The requested model is not available for integrator "opencode".') };
    await runWithFallback({ engine, args, fallback: fb });
    expect(fb.isRefused(args)).toBe(true);
    const local = { provider: 'github-copilot', model: 'gpt-5.4' };
    turn = { sessionID: 's', isError: true, errorData: { name: 'UnknownError', data: { message: 'Model not found: github-copilot/gpt-5.4.' } } };
    await runWithFallback({ engine, args: { ...args, ...local }, fallback: fb });
    expect(fb.isRefused(local)).toBe(false);
  });
});

// Board "Fallback, compared", rule 4 (the old card's rows, B2: no notes).
describe("the card's rows (the old Golaam's card)", () => {
  const providers = [
    { id: 'groq', name: 'Groq', models: ['gpt-oss-120b'], default: 'gpt-oss-120b' },
    { id: 'zai', name: 'Z.AI', models: ['glm-5'], default: 'glm-5' },
    { id: 'google', name: 'Google', models: ['gemini-3.1-flash-lite', 'gemini-3-pro'], default: 'gemini-3-pro' },
    { id: 'nvidia', name: 'NVIDIA', models: ['nemo'], default: 'nemo' },
    { id: 'openai', name: 'OpenAI', models: ['gpt-5.1'], default: 'gpt-5.1' },
  ];
  const keys = [{ provider: 'google', model: 'gemini-3.1-flash-lite' }];
  const now = 10_000_000;

  test('the others best first (paid, then the strongest free, then the rest), each with its model; Claude and Local always, greyed when not ready', () => {
    const c = cardChoices({ providers, current: { provider: 'nvidia', model: 'nemo' }, keys, benchedUntil: () => null, now });
    expect(c.providers).toEqual([
      { provider: 'openai', label: 'OpenAI', model: 'gpt-5.1' },
      { provider: 'google', label: 'Google', model: 'gemini-3.1-flash-lite' },
      { provider: 'groq', label: 'Groq', model: 'gpt-oss-120b' },
      { provider: 'zai', label: 'Z.AI', model: 'glm-5' },
    ]);
    expect(c.claude).toEqual({ provider: 'claude-plan', label: 'Claude (your plan)', model: null, disabled: 'needs sign-in' });
    expect(c.local).toEqual({ provider: 'ollama', label: 'On this computer (Ollama)', model: null, disabled: 'Ollama is not running' });
    expect(c.retryAt).toBeNull();
  });
  test('ready ones are offered; one sitting out is left off; the failed one says when it is ready', () => {
    const more = [...providers, { id: 'claude-plan', name: 'Claude (your plan)', models: ['opus', 'sonnet'], default: 'opus' }, { id: 'ollama', name: 'Ollama', models: ['qwen2.5:7b'], default: 'qwen2.5:7b' }];
    const c = cardChoices({ providers: more, current: { provider: 'nvidia', model: 'nemo' }, keys, benchedUntil: m => (m.provider === 'groq' ? now + 60_000 : m.provider === 'nvidia' ? now + 30_000 : null), now });
    expect(c.providers.map(p => p.provider)).toEqual(['openai', 'google', 'zai']);
    expect(c.claude).toEqual({ provider: 'claude-plan', label: 'Claude (your plan)', model: 'opus' });
    expect(c.local).toEqual({ provider: 'ollama', label: 'On this computer (Ollama)', model: 'qwen2.5:7b' });
    expect(c.retryAt).toBe(now + 30_000);
  });
  test('isModelId: what may be typed as a model id', () => {
    expect(['deepseek-ai/deepseek-v4-pro', 'qwen2.5:7b', 'openai/gpt-oss-120b:free'].every(isModelId)).toBe(true);
    expect(['', 'a b', 'x;rm -rf', 'a'.repeat(201)].some(isModelId)).toBe(false);
  });
});

// Board "Fallback, compared": the Next terminal's chats, the same card, nothing switched by itself (A2).
describe("the Next terminal's chats", () => {
  let home;
  let fb;
  let calls;
  let msgs;
  const user = { info: { id: 'msg_u', role: 'user', agent: 'build', model: { providerID: 'vendora', modelID: 'm1' } }, parts: [{ type: 'text', text: 'Plan the trip' }, { type: 'text', text: 'hidden', synthetic: true }] };
  const assistant = (parts = []) => ({ info: { id: 'msg_a', role: 'assistant', parentID: 'msg_u', providerID: 'vendora', modelID: 'm1' }, parts });
  // A terminal chat lives in its own folder; the engine finds it only when asked from there.
  const engine = { request: async (route, opts = {}) => { calls.push([opts.method ?? 'GET', route, opts.body ?? null, opts.directory ?? null]); return route.endsWith('/message') ? msgs : /^\/session\/ses_\w+$/.test(route) ? { id: route.slice(9), directory: 'C:\\trip' } : {}; } };
  const auth = { name: 'APIError', data: { statusCode: 401, message: 'Invalid API key' } };
  const make = (extra = {}) => createTerminalFallback({
    engine, fallback: fb, names: async id => ({ vendora: 'Vendor A', vendorb: 'Vendor B' })[id] ?? id,
    choices: async () => ({ providers: [{ provider: 'vendorb', label: 'Vendor B', model: 'm1' }], claude: { provider: 'claude-plan', label: 'Claude (your plan)', model: null, disabled: 'needs sign-in' }, local: { provider: 'ollama', label: 'On this computer (Ollama)', model: 'qwen' }, retryAt: null }),
    listModels: async () => ({ models: ['m1', 'm2'] }), ...extra,
  });
  beforeEach(() => { home = mkdtempSync(join(tmpdir(), 'gn-fbt-')); fb = createFallback({ home }); calls = []; msgs = [user, assistant()]; });
  afterEach(() => rmSync(home, { recursive: true, force: true }));

  test("fallbacks listed or not: the card, never a switch by itself; the pick is taken back and sent again there, in the chat's own folder", async () => {
    await fb.saveBackups([{ provider: 'vendorb', model: 'm1' }]);
    const tf = make();
    const card = await tf.failed('ses_1', auth);
    expect(card).toMatchObject({ failedLabel: 'Vendor A · m1', models: ['m2'], claude: { disabled: 'needs sign-in' }, local: { model: 'qwen' } });
    expect(calls.some(c => c[1].endsWith('prompt_async'))).toBe(false);
    calls = [];
    expect(await tf.answer('ses_1', { kind: 'switch', provider: 'ollama', model: 'qwen' })).toEqual({ ok: true, sent: true, provider: 'ollama', model: 'qwen' });
    expect(calls).toEqual([
      ['POST', '/session/ses_1/revert', { messageID: 'msg_u' }, 'C:\\trip'],
      ['POST', '/session/ses_1/prompt_async', { model: { providerID: 'ollama', modelID: 'qwen' }, agent: 'build', parts: [{ type: 'text', text: 'Plan the trip' }] }, 'C:\\trip'],
    ]);
  });
  test('several keys: the next key answers the same model by itself, no card; all out: the card says both keys', async () => {
    const env = { NVIDIA_API_KEY: 'k-one', NVIDIA_API_KEY_2: 'k-two' };
    const pool = createKeyPool({ home, env, keyOf: async p => (p === 'vendora' ? { name: 'NVIDIA_API_KEY', npm: '@ai-sdk/openai-compatible' } : null) });
    const tf = make({ pool });
    await pool.pick('vendora', 'm1', 'ses_k');
    expect(await tf.failed('ses_k', auth)).toEqual({ rotated: true, key: 'key 2' });
    expect(calls.filter(c => c[1].endsWith('prompt_async')).map(c => c[2].model)).toEqual([{ providerID: 'vendora', modelID: 'm1' }]);
    await pool.pick('vendora', 'm1', 'ses_k');
    const card = await tf.failed('ses_k', auth);
    expect(card.cause).toBe('Vendor A refused the sign-in or key (401) on both your keys: Invalid API key');
  });
  test('a typed model id is sent; a greyed row or anything not offered is not', async () => {
    const tf = make();
    await tf.failed('ses_2', auth);
    expect(await tf.answer('ses_2', { kind: 'switch', provider: 'claude-plan', model: 'opus' })).toEqual({ ok: false, error: 'That choice was not offered.' });
    await tf.failed('ses_2', auth);
    expect((await tf.answer('ses_2', { kind: 'model', model: 'deepseek-v4' })).model).toBe('deepseek-v4');
  });
  test('the card again after a provider was added; never after work started; never a page chat', async () => {
    let added = false;
    const tf = make({ choices: async () => ({ providers: added ? [{ provider: 'groq', label: 'Groq', model: 'g' }] : [], claude: null, local: null }) });
    await tf.failed('ses_3', auth);
    added = true;
    expect((await tf.refresh('ses_3')).providers.map(p => p.provider)).toEqual(['groq']);
    expect((await tf.answer('ses_3', { kind: 'switch', provider: 'groq', model: 'g' })).sent).toBe(true);
    msgs = [user, assistant([{ type: 'text', text: 'Half an answer' }])];
    expect(await make().failed('ses_4', auth)).toEqual({ none: true });
    expect(await make({ ownedByPage: async () => true }).failed('ses_5', auth)).toEqual({ page: true });
  });
});
