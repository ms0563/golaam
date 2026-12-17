import { afterAll, expect, test } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createLookRoutes, readLook } from './look.mjs';

// Settings › Look's theme, kept in Golaam's home so the page in a browser and the app agree
// (board "Titles, panel, theme", 2026-11-26, item 3).
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'gn-look-'));
afterAll(() => fs.rmSync(home, { recursive: true, force: true }));

function call(method, body) {
  const routes = createLookRoutes({ home, readJson: async () => body });
  let status = 0, out = '';
  const res = { writeHead: s => { status = s; }, end: t => { out = t; } };
  return routes.handle({ method }, res, new URL('http://x/api/look')).then(handled => ({ handled, status, body: out ? JSON.parse(out) : null }));
}

test('the theme starts as the computer\'s own, and is kept as picked', async () => {
  expect(await call('GET')).toEqual({ handled: true, status: 200, body: { ok: true, theme: 'system' } });
  expect((await call('POST', { theme: 'light' })).body).toEqual({ ok: true, theme: 'light' });
  expect(readLook(home)).toEqual({ theme: 'light' });
  expect((await call('GET')).body.theme).toBe('light');
});

test('only system, dark or light; a broken file is the computer\'s own', async () => {
  const bad = await call('POST', { theme: 'neon' });
  expect(bad.status).toBe(400);
  expect(readLook(home).theme).toBe('light');
  fs.writeFileSync(path.join(home, 'look.json'), 'not json');
  expect(readLook(home)).toEqual({ theme: 'system' });
});

test('other addresses are not its', async () => {
  const routes = createLookRoutes({ home, readJson: async () => ({}) });
  expect(await routes.handle({ method: 'GET' }, {}, new URL('http://x/api/looks'))).toBe(false);
  expect(await routes.handle({ method: 'DELETE' }, {}, new URL('http://x/api/look'))).toBe(false);
});
