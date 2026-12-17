import { describe, expect, test, beforeEach, afterEach } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createKeyPool, createKeyPoolRoutes, keyEnvName, splitKeyEnvName } from './key-pool.mjs';

// Board "Several keys, compared" (A1, B1, C1, D1).
describe('several keys for one provider', () => {
  let home;
  let clock;
  let env;
  const keyOf = async provider => ({ nvidia: { name: 'NVIDIA_API_KEY', npm: '@ai-sdk/openai-compatible' }, google: { name: 'GEMINI_API_KEY', npm: '@ai-sdk/google' }, odd: { name: 'ODD_KEY', npm: 'some-unmeasured-lib' } })[provider] ?? null;
  const make = () => createKeyPool({ home, env, keyOf, now: () => clock });
  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'gn-pool-'));
    clock = 1_000_000;
    env = { NVIDIA_API_KEY: 'nv-key-one-aaaa', NVIDIA_API_KEY_2: 'nv-key-two-bbbb', NVIDIA_API_KEY_3: 'nv-key-three-cccc' };
  });
  afterEach(() => rmSync(home, { recursive: true, force: true }));

  test('names: key 1 is the provider own name, then _2 … _8', () => {
    expect([1, 2, 8].map(n => keyEnvName('NVIDIA_API_KEY', n))).toEqual(['NVIDIA_API_KEY', 'NVIDIA_API_KEY_2', 'NVIDIA_API_KEY_8']);
    expect(splitKeyEnvName('NVIDIA_API_KEY_3')).toEqual({ base: 'NVIDIA_API_KEY', n: 3 });
    expect(splitKeyEnvName('NVIDIA_API_KEY')).toEqual({ base: 'NVIDIA_API_KEY', n: 1 });
  });

  test('C1 fill first: key 1 while it is free, in the header its library takes', async () => {
    const pool = make();
    const picked = await pool.pick('nvidia', 'nemotron', 'ses_a');
    expect(picked).toMatchObject({ env: 'NVIDIA_API_KEY', label: 'key 1', first: true, header: { name: 'Authorization', value: 'Bearer nv-key-one-aaaa' } });
    expect(pool.usedBy('ses_a')).toMatchObject({ provider: 'nvidia', env: 'NVIDIA_API_KEY', first: true });
  });

  test('A1: the failed key rests and the next key answers; the provider rests only when all do', async () => {
    const pool = make();
    pool.name('NVIDIA_API_KEY_2', 'work');
    await pool.pick('nvidia', 'nemotron', 'ses_a');
    const after = await pool.failed('nvidia', 'nemotron', 'ses_a', { kind: 'rate' });
    expect(after).toMatchObject({ rested: { env: 'NVIDIA_API_KEY', until: clock + 60_000 }, next: { env: 'NVIDIA_API_KEY_2', label: 'work' }, readyAt: null, count: 3 });
    // B1: the next request says which key, and that it was not the first.
    expect(await pool.pick('nvidia', 'nemotron', 'ses_a')).toMatchObject({ env: 'NVIDIA_API_KEY_2', label: 'work', first: false, header: { value: 'Bearer nv-key-two-bbbb' } });
    await pool.failed('nvidia', 'nemotron', 'ses_a', { kind: 'credit' });
    await pool.pick('nvidia', 'nemotron', 'ses_a');
    const last = await pool.failed('nvidia', 'nemotron', 'ses_a', { kind: 'down' });
    expect(last).toMatchObject({ rested: { env: 'NVIDIA_API_KEY_3', until: clock + 30_000 }, next: null, readyAt: clock + 30_000 });
    // Every key out: the engine's own key (the card follows).
    expect(await pool.pick('nvidia', 'nemotron', 'ses_a')).toBe(null);
    // Key 1 back after its minute: fill first again.
    clock += 61_000;
    expect((await pool.pick('nvidia', 'nemotron', 'ses_b')).env).toBe('NVIDIA_API_KEY');
  });

  test('a rest follows the fallback rule: a refused key a day, a declared reset wins, busy doubles', async () => {
    const pool = make();
    expect((await pool.failed('nvidia', 'm', 'ses_x', { kind: 'auth' })).rested.until).toBe(clock + 24 * 3_600_000);
    expect((await pool.failed('nvidia', 'm', 'ses_y', { kind: 'rate', resetAt: clock + 500_000 })).rested.until).toBe(clock + 500_000);
    clock += 600_000;
    await pool.failed('nvidia', 'm', 'ses_z', { kind: 'rate' });
    expect((await pool.keys('nvidia')).find(k => k.env === 'NVIDIA_API_KEY_2').restingUntil).toBe(clock + 120_000);
  });

  test('one key, a library not measured, or no key name: nothing to rotate (the engine keeps its own key)', async () => {
    env = { NVIDIA_API_KEY: 'only', ODD_KEY: 'a', ODD_KEY_2: 'b' };
    const pool = make();
    expect(await pool.pick('nvidia', 'm', 'ses_a')).toBe(null);
    expect(await pool.failed('nvidia', 'm', 'ses_a', { kind: 'rate' })).toBe(null);
    expect(await pool.pick('odd', 'm', 'ses_a')).toBe(null);
    expect(await pool.pick('github-copilot', 'm', 'ses_a')).toBe(null);
  });

  test('B1 in the terminal: which key answered each message, by the message the request answers', async () => {
    const pool = make();
    pool.name('NVIDIA_API_KEY_2', 'work');
    await pool.pick('nvidia', 'm', 'ses_a', 'msg_1');
    expect(pool.usedFor('msg_1')).toMatchObject({ label: 'key 1', first: true });
    await pool.failed('nvidia', 'm', 'ses_a', { kind: 'auth' });
    // The failed message is taken back and sent again: a new message, the next key.
    await pool.pick('nvidia', 'm', 'ses_a', 'msg_2');
    expect(pool.usedFor('msg_2')).toMatchObject({ label: 'work', first: false });
    expect(pool.usedFor('msg_unknown')).toBe(null);
  });

  test('Google takes its key in x-goog-api-key', async () => {
    env = { GEMINI_API_KEY: 'g1', GEMINI_API_KEY_2: 'g2' };
    expect((await make().pick('google', 'gemini', 'ses_a')).header).toEqual({ name: 'x-goog-api-key', value: 'g1' });
  });

  test('the screens see each key by its last four, its name and its rest; never the key', async () => {
    const pool = make();
    pool.name('NVIDIA_API_KEY_2', '  work\n');
    await pool.failed('nvidia', 'm', 'ses_a', { kind: 'rate' });
    const list = await pool.keys('nvidia');
    expect(list).toEqual([
      { env: 'NVIDIA_API_KEY', n: 1, label: 'key 1', last4: 'aaaa', restingUntil: clock + 60_000, reason: 'rate' },
      { env: 'NVIDIA_API_KEY_2', n: 2, label: 'work', last4: 'bbbb' },
      { env: 'NVIDIA_API_KEY_3', n: 3, label: 'key 3', last4: 'cccc' },
    ]);
    expect(JSON.stringify(list)).not.toContain('nv-key');
    await pool.clear('nvidia');
    expect((await pool.keys('nvidia'))[0].restingUntil).toBeUndefined();
    pool.forget('NVIDIA_API_KEY_2');
    expect((await pool.keys('nvidia'))[1].label).toBe('key 2');
  });
});

describe('the key routes', () => {
  let home;
  let env;
  let saved;
  let restarts;
  const keyOf = async provider => (provider === 'nvidia' ? { name: 'NVIDIA_API_KEY', npm: '@ai-sdk/openai-compatible' } : null);
  const call = async (routes, method, path, body, headers = {}, which = 'handle') => {
    const res = { status: 0, body: null, writeHead(s) { this.status = s; }, end(b) { this.body = JSON.parse(b); } };
    const handled = await routes[which]({ method, headers }, res, new URL(`http://x${path}`));
    return handled ? res : null;
  };
  const make = () => {
    const pool = createKeyPool({ home, env, keyOf });
    const keyStore = { set: async (n, v) => { saved[n] = v; }, remove: async n => { delete saved[n]; } };
    return createKeyPoolRoutes({ pool, readJson: async req => req.body, secret: 'engine-secret', keyOf, keyStore, env, restartEngine: async () => { restarts++; } });
  };
  const post = (routes, path, body, headers, which) => {
    const req = { method: 'POST', headers: headers ?? {}, body };
    const res = { status: 0, body: null, writeHead(s) { this.status = s; }, end(b) { this.body = JSON.parse(b); } };
    return routes[which ?? 'handle'](req, res, new URL(`http://x${path}`)).then(h => (h ? res : null));
  };
  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'gn-poolr-'));
    env = { NVIDIA_API_KEY: 'nv-one-1111' };
    saved = { NVIDIA_API_KEY: 'nv-one-1111' };
    restarts = 0;
  });
  afterEach(() => rmSync(home, { recursive: true, force: true }));

  test('a key is handed out only with the engine secret; the page token does not open it', async () => {
    const routes = make();
    await post(routes, '/api/keys/pool/add', { provider: 'nvidia', value: 'nv-two-2222' });
    const refused = await post(routes, '/api/keys/pick', { provider: 'nvidia', model: 'm', sessionID: 'ses_a' }, { 'x-golaam-token': 'page-token' }, 'handlePick');
    expect(refused.status).toBe(401);
    expect(JSON.stringify(refused.body)).not.toContain('nv-');
    const ok = await post(routes, '/api/keys/pick', { provider: 'nvidia', model: 'm', sessionID: 'ses_a' }, { 'x-golaam-engine-key': 'engine-secret' }, 'handlePick');
    expect(ok.body).toEqual({ ok: true, header: { name: 'Authorization', value: 'Bearer nv-one-1111' } });
    // The terminal's line under an answer: the key's name only when not the first.
    await post(routes, '/api/keys/pick', { provider: 'nvidia', model: 'm', sessionID: 'ses_a', messageID: 'msg_1' }, { 'x-golaam-engine-key': 'engine-secret' }, 'handlePick');
    expect((await call(routes, 'GET', '/api/keys/pool/used?message=msg_1')).body).toEqual({ ok: true, key: null });
    // The screens' list never carries a key.
    const list = await call(routes, 'GET', '/api/keys/pool?provider=nvidia');
    expect(JSON.stringify(list.body)).not.toContain('nv-');
    expect(list.body.keys.map(k => [k.env, k.last4])).toEqual([['NVIDIA_API_KEY', '1111'], ['NVIDIA_API_KEY_2', '2222']]);
  });

  test('add (named), the same key twice refused, no restart for key 2; a provider with no key name refused', async () => {
    const routes = make();
    const added = await post(routes, '/api/keys/pool/add', { provider: 'nvidia', value: 'nv-two-2222', label: 'work' });
    expect(added.body.keys[1]).toMatchObject({ env: 'NVIDIA_API_KEY_2', label: 'work' });
    expect(saved.NVIDIA_API_KEY_2).toBe('nv-two-2222');
    expect(restarts).toBe(0);
    expect((await post(routes, '/api/keys/pool/add', { provider: 'nvidia', value: 'nv-two-2222' })).body.error).toBe('That key is saved already.');
    expect((await post(routes, '/api/keys/pool/add', { provider: 'github-copilot', value: 'x' })).status).toBe(400);
  });

  test('removing key 1 moves the others up, names too, and restarts the engine (it reads key 1)', async () => {
    const routes = make();
    await post(routes, '/api/keys/pool/add', { provider: 'nvidia', value: 'nv-two-2222', label: 'work' });
    await post(routes, '/api/keys/pool/add', { provider: 'nvidia', value: 'nv-three-3333' });
    const after = await post(routes, '/api/keys/pool/remove', { provider: 'nvidia', env: 'NVIDIA_API_KEY' });
    expect(after.body.keys.map(k => [k.env, k.label, k.last4])).toEqual([['NVIDIA_API_KEY', 'work', '2222'], ['NVIDIA_API_KEY_2', 'key 2', '3333']]);
    expect(saved).toEqual({ NVIDIA_API_KEY: 'nv-two-2222', NVIDIA_API_KEY_2: 'nv-three-3333' });
    expect(restarts).toBe(1);
    // Replace keeps the key's place and name; key 1 replaced restarts the engine.
    await post(routes, '/api/keys/pool/replace', { provider: 'nvidia', env: 'NVIDIA_API_KEY', value: 'nv-new-9999' });
    expect(saved.NVIDIA_API_KEY).toBe('nv-new-9999');
    expect((await call(routes, 'GET', '/api/keys/pool?provider=nvidia')).body.keys[0]).toMatchObject({ label: 'work', last4: '9999' });
    expect(restarts).toBe(2);
    // Removing a later key leaves key 1 and the engine alone.
    await post(routes, '/api/keys/pool/remove', { provider: 'nvidia', env: 'NVIDIA_API_KEY_2' });
    expect(saved).toEqual({ NVIDIA_API_KEY: 'nv-new-9999' });
    expect(restarts).toBe(2);
  });
});
