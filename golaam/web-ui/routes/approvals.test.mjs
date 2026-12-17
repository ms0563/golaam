import { beforeEach, describe, expect, test } from 'bun:test';
import { createApprovalRoutes } from './approvals.mjs';

// A turn's question: the engine calls ask() (held open) -> an event on the
// tab's live stream -> the tab POSTs /api/permission/answer -> ask() returns.
// The provider fallback is asked over HTTP (POST .../ask, held open).
// Here the live stream is a stand-in that records what it was sent, and the
// model lists are fixed.
let liveStreams;
let api;
let listed;

const VALID = new Set(['local', 'anthropic', 'cloud:groq', 'cloud:gemini']);

function stream() {
  return { events: [], send(event, data) { this.events.push([event, data]); } };
}

function response() {
  return {
    status: 0, body: '',
    writeHead(status) { this.status = status; return this; },
    end(body = '') { this.body = String(body); return this; },
    get json() { try { return JSON.parse(this.body); } catch { return undefined; } },
  };
}

async function request(method, path, body) {
  const res = response();
  const handled = await api.handle({ method, headers: {}, body }, res, new URL(`http://x${path}`));
  return { handled, status: res.status, json: res.json };
}

/** Ask, and give back the question the tab was shown plus the pending answer. */
async function ask(path, body, sessionId = 's1') {
  const sse = liveStreams.get(sessionId);
  const before = sse?.events.length ?? 0;
  const pending = path === 'tool'
    ? api.ask(sessionId, body).then(json => ({ json }))
    : request('POST', path, { sessionId, ...body });
  for (let i = 0; i < 50 && (sse?.events.length ?? 0) === before; i++) await new Promise(r => setTimeout(r, 5));
  return { shown: sse?.events.at(-1), pending };
}

beforeEach(() => {
  liveStreams = new Map([['s1', stream()]]);
  listed = [];
  api = createApprovalRoutes({
    readJson: async req => req.body ?? {},
    liveStreams,
    listProviderModels: async provider => {
      listed.push(provider);
      return provider === 'anthropic'
        ? { models: ['claude-sonnet-5', 'claude-opus-5'] }
        : { fallbackModels: ['llama-3.3-70b', 'qwen3-32b'] };
    },
    isValidProviderSelection: p => VALID.has(p),
  });
});

test('only the three approval paths; anything else falls through', async () => {
  // golaam-next: the old CLI's approver asked over HTTP; the engine asks in-process.
  expect((await request('POST', '/api/permission/ask', { sessionId: 's1' })).handled).toBe(false);
  expect((await request('GET', '/api/permission/answer')).handled).toBe(false);
  expect((await request('POST', '/api/permission/other')).handled).toBe(false);
  expect((await request('POST', '/api/permissions/ask')).handled).toBe(false);
});

describe('may a tool run', () => {
  test('with no tab watching the session, the answer is no, at once', async () => {
    const json = await api.ask('nobody', { toolName: 'Bash' });
    expect(json).toEqual({ behavior: 'deny', message: 'No browser is watching this session, so the request could not be shown.' });
    expect(api.pendingPermissions.size).toBe(0);
  });

  test('the tab is shown the tool and its input, and its yes comes back to the asker', async () => {
    const { shown, pending } = await ask('tool', { toolName: 'Bash', input: { command: 'ls' }, toolUseId: 't1' });
    expect(shown[0]).toBe('permission_request');
    expect(shown[1]).toMatchObject({ toolName: 'Bash', input: { command: 'ls' }, toolUseId: 't1' });
    expect(api.pendingPermissions.size).toBe(1);
    expect((await request('POST', '/api/permission/answer', { id: shown[1].id, behavior: 'allow' })).json).toEqual({ ok: true, settled: true });
    expect((await pending).json).toEqual({ behavior: 'allow' });
    expect(api.pendingPermissions.size).toBe(0);
  });

  // Board "Batch 3, drawn", C: the card names the rule "Always allow" keeps, and that answer comes back.
  test('"Always allow": the tab is told what it covers, and the answer says to keep it', async () => {
    const { shown, pending } = await ask('tool', { toolName: 'Bash', input: { command: 'echo one' }, toolUseId: 't2', always: 'Run echo *' });
    expect(shown[1]).toMatchObject({ toolName: 'Bash', always: 'Run echo *' });
    await request('POST', '/api/permission/answer', { id: shown[1].id, behavior: 'allow', always: true });
    expect((await pending).json).toEqual({ behavior: 'allow', always: true });
  });

  test('anything but "allow" is a no, and says where it was refused', async () => {
    const { shown, pending } = await ask('tool', { toolName: 'Write' });
    await request('POST', '/api/permission/answer', { id: shown[1].id, behavior: 'sure', answers: { q: 'a' } });
    expect((await pending).json).toEqual({ behavior: 'deny', message: 'Denied in the Golaam web UI.' });
  });

  // Board "Mail at the desk": the email card's "Change it" is a no that says the user wants it changed.
  test('"Change it": a no that asks for a change; it is never a yes', async () => {
    const { shown, pending } = await ask('tool', { toolName: 'SendEmail', input: { to: ['a@b.example'] } });
    await request('POST', '/api/permission/answer', { id: shown[1].id, behavior: 'deny', change: true });
    expect((await pending).json).toEqual({ behavior: 'deny', change: true, message: 'The user wants to change it before it is sent: ask what to change.' });
    const again = await ask('tool', { toolName: 'SendEmail', input: {} });
    await request('POST', '/api/permission/answer', { id: again.shown[1].id, behavior: 'allow', change: true });
    expect((await again.pending).json).toEqual({ behavior: 'allow' });
  });

  test("Claude's multiple-choice answers reach the model cleaned: strings only, bounded", async () => {
    const { shown, pending } = await ask('tool', { toolName: 'AskUserQuestion' });
    const answers = { Colour: 'Blue', Size: 5, ['x'.repeat(2001)]: 'dropped', Notes: 'n'.repeat(5000) };
    for (let i = 0; i < 10; i++) answers[`Extra ${i}`] = 'e';
    await request('POST', '/api/permission/answer', { id: shown[1].id, behavior: 'allow', answers });
    const got = (await pending).json.answers;
    expect(got.Colour).toBe('Blue');
    expect(got.Size).toBeUndefined();
    expect(got.Notes).toHaveLength(4000);
    expect(Object.keys(got).length).toBeLessThanOrEqual(8);
  });

  test('an answer to a question already gone is not an error', async () => {
    expect((await request('POST', '/api/permission/answer', { id: 'p_gone', behavior: 'allow' })).json).toEqual({ ok: true, settled: false });
  });

  test("a finished turn's cleanup can answer what it left open", async () => {
    const { shown, pending } = await ask('tool', { toolName: 'Bash' });
    expect(api.settlePermission(shown[1].id, { behavior: 'deny', message: 'The turn ended.' })).toBe(true);
    expect((await pending).json).toEqual({ behavior: 'deny', message: 'The turn ended.' });
  });
});

describe('the model failed: the card (board "when a model fails" 1)', () => {
  const offer = { failedLabel: 'NVIDIA · nemotron', cause: 'NVIDIA is limiting requests (429).', currentProvider: 'nvidia', currentModel: 'nemotron', providers: [{ provider: 'gemini', label: 'Gemini', model: 'gemini-3.1-flash-lite' }, { provider: 'nvidia', label: 'NVIDIA', model: 'x' }] };
  async function card(info = offer) {
    const sse = liveStreams.get('s1');
    const before = sse.events.length;
    const pending = api.askFallback('s1', info);
    for (let i = 0; i < 50 && sse.events.length === before; i++) await new Promise(r => setTimeout(r, 5));
    return { shown: sse.events.at(-1), pending };
  }
  const answer = (id, choice) => request('POST', '/api/provider-fallback/answer', { id, choice });

  test('with no tab watching, "cancel" at once: never a question nobody sees', async () => {
    expect(await api.askFallback('nobody', offer)).toEqual({ kind: 'cancel' });
    expect(api.pendingFallbacks.size).toBe(0);
  });

  test('the tab is shown why, the failed provider\'s other models (its live list), and the other providers', async () => {
    const { shown, pending } = await card();
    expect(shown[0]).toBe('fallback');
    expect(shown[1]).toMatchObject({ failedLabel: 'NVIDIA · nemotron', cause: 'NVIDIA is limiting requests (429).', currentProvider: 'nvidia', models: ['llama-3.3-70b', 'qwen3-32b'] });
    expect(shown[1].providers).toEqual([{ provider: 'gemini', label: 'Gemini', model: 'gemini-3.1-flash-lite' }]);
    expect(listed).toEqual(['nvidia']);
    await answer(shown[1].id, { kind: 'model', model: ' qwen3-32b ' });
    expect(await pending).toEqual({ kind: 'model', model: 'qwen3-32b' });
  });

  test('each choice is checked against what was offered; anything else is "cancel"', async () => {
    const cases = [
      [{ kind: 'retry' }, { kind: 'retry' }],
      [{ kind: 'switch', provider: 'gemini', model: 'gemini-3.1-flash-lite' }, { kind: 'switch', provider: 'gemini', model: 'gemini-3.1-flash-lite' }],
      [{ kind: 'switch', provider: 'gemini', model: 'gpt-evil' }, { kind: 'cancel' }],
      // A model typed on the card (the old card's "Type a model id…", board "Fallback, compared"): only id-shaped.
      [{ kind: 'model', model: 'not-in-the-list' }, { kind: 'model', model: 'not-in-the-list' }],
      [{ kind: 'model', model: 'two words; rm -rf' }, { kind: 'cancel' }],
      [{ kind: 'addProvider', spec: 'x y z' }, { kind: 'cancel' }],
      [{ kind: 'rm -rf' }, { kind: 'cancel' }],
      [undefined, { kind: 'cancel' }],
    ];
    for (const [choice, expected] of cases) {
      const { shown, pending } = await card();
      await answer(shown[1].id, choice);
      expect({ choice, got: await pending }).toEqual({ choice, got: expected });
    }
    expect(api.pendingFallbacks.size).toBe(0);
  });

  // Board "Fallback, compared", rules 4 and 5.
  test('Claude and the computer\'s own models are shown greyed when not ready, and cannot be chosen; ready, they can', async () => {
    const greyed = { ...offer, claude: { provider: 'claude-plan', label: 'Claude (your plan)', model: null, disabled: 'needs sign-in' }, local: { provider: 'ollama', label: 'On this computer (Ollama)', model: 'qwen2.5:7b' }, retryAt: 12345 };
    const { shown, pending } = await card(greyed);
    expect(shown[1]).toMatchObject({ claude: { disabled: 'needs sign-in' }, local: { model: 'qwen2.5:7b' }, retryAt: 12345 });
    await answer(shown[1].id, { kind: 'switch', provider: 'claude-plan', model: 'opus' });
    expect(await pending).toEqual({ kind: 'cancel' });
    const again = await card(greyed);
    await answer(again.shown[1].id, { kind: 'switch', provider: 'ollama', model: 'qwen2.5:7b' });
    expect(await again.pending).toEqual({ kind: 'switch', provider: 'ollama', model: 'qwen2.5:7b' });
  });

  test('a provider or key added from the card: the card again with it on, and it can be chosen', async () => {
    let added = false;
    const { shown, pending } = await card({ ...offer, refresh: async () => ({ providers: added ? [...offer.providers, { provider: 'groq', label: 'Groq', model: 'gpt-oss-120b' }] : offer.providers }) });
    added = true;
    const fresh = await request('POST', '/api/provider-fallback/refresh', { id: shown[1].id });
    expect(fresh.json.providers.map(p => p.provider)).toContain('groq');
    await answer(shown[1].id, { kind: 'switch', provider: 'groq', model: 'gpt-oss-120b' });
    expect(await pending).toEqual({ kind: 'switch', provider: 'groq', model: 'gpt-oss-120b' });
  });

  test("a finished turn's cleanup cancels a card left open", async () => {
    const { shown, pending } = await card();
    expect(api.settleFallback(shown[1].id, { kind: 'cancel' })).toBe(true);
    expect(await pending).toEqual({ kind: 'cancel' });
  });

  test('the old CLI\'s door is gone', async () => {
    expect((await request('POST', '/api/provider-fallback/ask', { sessionId: 's1' })).handled).toBe(false);
  });
});
