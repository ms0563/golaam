import { afterAll, describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createStatusLineRoutes, firstLine, shellFor } from './status-line.mjs';

// Board "Batch 3, drawn", B (B1c): your own part at the end of the status bar, from ready-made
// pieces and/or your own command, the same on both screens.
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'gn-status-line-'));
const folder = path.join(home, 'golaam-next');
fs.mkdirSync(folder);
afterAll(() => fs.rmSync(home, { recursive: true, force: true }));

const ran = [];
const run = async (command, args, options) => {
  ran.push({ command, args, cwd: options.cwd, timeout: options.timeout });
  if (command === 'git') return { ok: true, out: 'main\n' };
  return { ok: true, out: '\u001b[32mFix the invoice\u001b[0m\nsecond line\n' };
};
const engine = { sessionFor: () => 'ses_abcdefgh', openChats: () => [{ chatId: 'c1', cwd: folder }] };
const routes = createStatusLineRoutes({ home, engine, run, chats: async () => ({ a: { dayTokens: { '2026-10-14': 1_200_000 } } }), resolveWorkspace: id => (id === 'w1' || id === '' ? { path: folder } : null), readJson: async req => req.body, now: () => new Date('2026-10-14T14:32:00').getTime() });
const call = async (method, url, body) => {
  let status, out;
  const res = { writeHead: s => { status = s; }, end: t => { out = JSON.parse(t); } };
  const handled = await routes.handle({ method, body }, res, new URL(`http://x${url}`));
  return handled ? { status, ...out } : null;
};

describe('the status line', () => {
  test('off until you pick something', async () => {
    expect(await call('GET', '/api/status-line?chat=c1')).toMatchObject({ ok: true, settings: { pieces: [], command: '' }, parts: [] });
    expect(ran).toEqual([]);
  });
  test('the pieces you pick, in a fixed order; the time is drawn by each screen itself', async () => {
    await call('PUT', '/api/status-line', { pieces: ['tokens', 'time', 'folder', 'branch', 'nonsense'], command: '' });
    const answer = await call('GET', '/api/status-line?chat=c1');
    expect(answer.settings.pieces).toEqual(['branch', 'folder', 'time', 'tokens']);
    expect(answer.parts).toEqual([{ key: 'branch', text: '⎇ main' }, { key: 'folder', text: 'golaam-next' }, { key: 'time' }, { key: 'tokens', text: '1.20M today' }]);
    expect(ran.at(-1)).toMatchObject({ command: 'git', args: ['branch', '--show-current'], cwd: folder });
  });
  test("your own command: run in the chat's folder, its first line without colours, stopped after 2 seconds", async () => {
    await call('PUT', '/api/status-line', { pieces: [], command: 'git log -1 --format=%s' });
    const answer = await call('GET', '/api/status-line?session=ses_abcdefgh&directory=' + encodeURIComponent(folder));
    expect(answer.parts).toEqual([{ key: 'command', text: 'Fix the invoice' }]);
    const [shell, args] = shellFor('git log -1 --format=%s', process.platform);
    expect(ran.at(-1)).toMatchObject({ command: shell, args, cwd: folder, timeout: 2000 });
  });
  test("the page before a chat: its folder (workspace); the terminal's home screen: the folder it opened in", async () => {
    await call('PUT', '/api/status-line', { pieces: ['folder'], command: '' });
    expect((await call('GET', '/api/status-line?workspace=w1')).parts).toEqual([{ key: 'folder', text: 'golaam-next' }]);
    // No folder picked yet: the default workspace, as a new chat gets.
    expect((await call('GET', '/api/status-line?workspace=')).parts).toEqual([{ key: 'folder', text: 'golaam-next' }]);
    // The page names its new chat before the chat exists: then its workspace.
    const unknown = createStatusLineRoutes({ home, engine: { ...engine, sessionFor: () => undefined }, run, chats: async () => ({}), resolveWorkspace: () => ({ path: folder }), readJson: async req => req.body });
    let out;
    await unknown.handle({ method: 'GET' }, { writeHead() {}, end: t => { out = JSON.parse(t); } }, new URL('http://x/api/status-line?chat=new1&workspace='));
    expect(out.parts).toEqual([{ key: 'folder', text: 'golaam-next' }]);
    expect((await call('GET', '/api/status-line?directory=' + encodeURIComponent(folder))).parts).toEqual([{ key: 'folder', text: 'golaam-next' }]);
  });
  test('a command that fails or says nothing adds nothing; a long line is cut', async () => {
    expect(firstLine('')).toBe('');
    expect(firstLine('\n\n  ok  \n')).toBe('ok');
    expect(firstLine('x'.repeat(80))).toBe('x'.repeat(59) + '…');
  });
  test('/statusline off: nothing picked, nothing runs', async () => {
    const answer = await call('PUT', '/api/status-line', { pieces: [], command: '' });
    expect(answer.parts).toEqual([]);
    expect(JSON.parse(fs.readFileSync(path.join(home, 'status-line.json'), 'utf8'))).toEqual({ pieces: [], command: '' });
  });
});
