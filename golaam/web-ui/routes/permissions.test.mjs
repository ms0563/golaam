import { afterAll, describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createPermissionsRoutes, createPermissionsStore } from './permissions.mjs';

// Board "Batch 3, drawn", C (C1a): your rules, kept in Golaam's home, one list for both screens.
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'gn-permissions-'));
afterAll(() => fs.rmSync(home, { recursive: true, force: true }));
const userHome = 'C:/Users/me';

describe('the rules list', () => {
  const store = createPermissionsStore({ home, userHome });
  let changed = 0;
  const routes = createPermissionsRoutes({ store, readJson: async req => req.body, onChange: () => { changed++; } });
  const call = async (method, url, body) => {
    let status, out;
    const res = { writeHead: s => { status = s; }, end: t => { out = JSON.parse(t); } };
    const handled = await routes.handle({ method, body }, res, new URL(`http://x${url}`));
    return handled ? { status, ...out } : null;
  };

  test('empty at first', async () => {
    expect(await call('GET', '/api/permissions')).toMatchObject({ ok: true, rules: [] });
  });
  test('a rule added by hand: made exact, shown in words, kept in the home, the engine told', async () => {
    const answer = await call('POST', '/api/permissions', { kind: 'edit', pattern: '~/Documents/notes', action: 'allow' });
    expect(answer.rules).toEqual([{ kind: 'edit', pattern: 'C:/Users/me/Documents/notes/*', action: 'allow', what: 'Edit', shown: '~/Documents/notes/*' }]);
    expect(JSON.parse(fs.readFileSync(path.join(home, 'permissions.json'), 'utf8')).rules).toEqual([{ kind: 'edit', pattern: 'C:/Users/me/Documents/notes/*', action: 'allow' }]);
    expect(changed).toBe(1);
  });
  test('the same rule twice is kept once; one that cannot be a rule is refused, saying why', async () => {
    await call('POST', '/api/permissions', { kind: 'edit', pattern: 'C:/Users/me/Documents/notes/*', action: 'allow' });
    expect((await call('GET', '/api/permissions')).rules).toHaveLength(1);
    expect(await call('POST', '/api/permissions', { kind: 'edit', pattern: 'notes', action: 'allow' })).toMatchObject({ ok: false, status: 400, error: 'Type a whole folder, like C:\\Users\\you\\Documents or ~/Documents.' });
  });
  test('"Always allow" from an ask adds its rule; a "never" for the same thing replaces the "always"', async () => {
    store.add([{ kind: 'bash', pattern: 'npm test *', action: 'allow' }]);
    await call('POST', '/api/permissions', { kind: 'bash', pattern: 'npm test *', action: 'deny' });
    expect(store.rules().filter(r => r.kind === 'bash')).toEqual([{ kind: 'bash', pattern: 'npm test *', action: 'deny' }]);
  });
  test('taking one off', async () => {
    const answer = await call('POST', '/api/permissions/remove', { kind: 'bash', pattern: 'npm test *', action: 'deny' });
    expect(answer.rules.map(r => r.kind)).toEqual(['edit']);
    expect(store.rules()).toHaveLength(1);
  });
});
