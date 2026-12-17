import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createMemoryStore } from '../../memory/store.mjs';
import { createMemoryRoutes, createMemoryRunner } from './memory.mjs';

function routesWith(runMemory, workspaces = { golaam: '/work/golaam' }) {
  return (method, url, body) => {
    const routes = createMemoryRoutes({
      runMemory,
      resolveWorkspace: id => (workspaces[id || 'golaam'] ? { path: workspaces[id || 'golaam'] } : null),
      readJson: async () => body ?? {},
    });
    const res = { status: 0, body: undefined, writeHead(s) { this.status = s; }, end(b) { this.body = JSON.parse(b); } };
    return routes.handle({ method }, res, new URL(`http://x${url}`)).then(handled => ({ handled, ...res }));
  };
}

describe('the route', () => {
  const calls = [];
  const request = routesWith(async (cwd, req) => { calls.push({ cwd, req }); return { ok: true }; }, { golaam: '/work/golaam', code: '/work/code' });

  test("reads a workspace's memory in that workspace's folder, named by ID", async () => {
    calls.length = 0;
    expect((await request('GET', '/api/memory?workspace=code')).status).toBe(200);
    expect(await request('GET', '/api/memory')).toMatchObject({ status: 200 });
    expect(calls).toEqual([{ cwd: '/work/code', req: { op: 'list' } }, { cwd: '/work/golaam', req: { op: 'list' } }]);
  });

  test('an unknown workspace runs nothing', async () => {
    calls.length = 0;
    expect((await request('GET', '/api/memory?workspace=gone')).status).toBe(404);
    expect((await request('POST', '/api/memory', { op: 'forget', fact: 'x', workspace: 'gone' })).status).toBe(404);
    expect(calls).toEqual([]);
  });

  test('passes on only the fields a change takes, and only as text', async () => {
    calls.length = 0;
    await request('POST', '/api/memory', { op: 'edit', fact: 'Lives in Canada', text: 'Lives in Toronto', path: '/etc', workspace: 'code' });
    await request('POST', '/api/memory', { op: 'remember', text: { evil: true } });
    expect(calls.map(c => c.req)).toEqual([
      { op: 'edit', fact: 'Lives in Canada', text: 'Lives in Toronto' },
      { op: 'remember', text: '' },
    ]);
  });

  test('refuses what is not a memory change', async () => {
    calls.length = 0;
    for (const op of ['list', 'toString', '__proto__', 'deleteEverything', undefined]) {
      expect((await request('POST', '/api/memory', { op })).status).toBe(400);
    }
    expect(calls).toEqual([]);
  });

  test('a folder that cannot be resolved is an answer, not a crash that leaves the page waiting', async () => {
    const routes = createMemoryRoutes({
      runMemory: async () => ({ ok: true }),
      resolveWorkspace: () => { throw Object.assign(new Error('EEXIST'), { code: 'EEXIST' }); },
      readJson: async () => ({}),
    });
    const res = { status: 0, body: undefined, writeHead(s) { this.status = s; }, end(b) { this.body = JSON.parse(b); } };
    await routes.handle({ method: 'GET' }, res, new URL('http://x/api/memory'));
    expect(res.status).toBe(404);
    expect(res.body.ok).toBe(false);
  });

  test('leaves other paths alone', async () => {
    expect((await request('GET', '/api/memory/else')).handled).toBe(false);
  });
});

describe('through the store, for real', () => {
  // The same store the chats' memory tool uses, against a throwaway home.
  let dir;
  let home;
  let work;
  beforeAll(() => {
    dir = mkdtempSync(path.join(os.tmpdir(), 'golaam-memory-route-'));
    home = path.join(dir, 'home');
    work = path.join(dir, 'Golaam');
    mkdirSync(work, { recursive: true });
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  test('remember, change and forget reach the files every chat reads', async () => {
    const request = routesWith(createMemoryRunner({ store: createMemoryStore({ home }) }), { golaam: work });

    let res = await request('POST', '/api/memory', { op: 'remember', text: 'Prefers short answers' });
    expect(res.status).toBe(200);
    expect(res.body.about.facts).toEqual([{ text: 'Prefers short answers', from: 'settings', on: expect.stringMatching(/^\d{4}-/) }]);
    const userFile = path.join(home, 'memory', 'USER.md');
    expect(readFileSync(userFile, 'utf8')).toContain('- Prefers short answers');

    res = await request('POST', '/api/memory', { op: 'edit', fact: 'Prefers short answers', text: 'Prefers very short answers' });
    expect(res.body.about.facts.map(f => f.text)).toEqual(['Prefers very short answers']);

    res = await request('POST', '/api/memory', { op: 'rememberNote', text: 'Drafts go in drafts/' });
    expect(res.body.work.notes.map(n => n.text)).toEqual(['Drafts go in drafts/']);
    // The notes are this folder's, in golaam-next's own home.
    expect(res.body.work.path.startsWith(path.join(home, 'memory', 'work'))).toBe(true);

    res = await request('POST', '/api/memory', { op: 'saveInstructions', text: 'Be brief.' });
    expect(readFileSync(path.join(home, 'GOLAAM.md'), 'utf8')).toBe('Be brief.\n');
    expect(res.body.instructions.text).toBe('Be brief.\n');

    res = await request('POST', '/api/memory', { op: 'forget', fact: 'Prefers very short answers' });
    expect(res.body.about.facts).toEqual([]);
  });

  // Board 5.4: How you like things done, kept from chats; changed or forgotten here.
  test("a skill's words changed, or the skill forgotten; the list says how full it is", async () => {
    const store = createMemoryStore({ home });
    await store.learn({ title: 'Cover letters', when: 'when writing a cover letter', text: 'Under 250 words.' });
    const request = routesWith(createMemoryRunner({ store }), { golaam: work });
    let res = await request('GET', '/api/memory?workspace=golaam');
    expect(res.body.ways).toMatchObject({ skills: [{ name: 'cover-letters', title: 'Cover letters', when: 'when writing a cover letter', text: 'Under 250 words.', from: 'chat' }], used: 16, max: 8000 });
    res = await request('POST', '/api/memory', { op: 'changeSkill', name: 'cover-letters', when: 'when writing a cover letter', text: 'Under 300 words.' });
    expect(res.body.ways.skills).toEqual([expect.objectContaining({ text: 'Under 300 words.', from: 'settings' })]);
    res = await request('POST', '/api/memory', { op: 'forgetSkill', name: 'cover-letters' });
    expect(res.body.change).toEqual({ ok: true, message: 'Forgotten: Cover letters' });
    expect(res.body.ways.skills).toEqual([]);
  });
});
