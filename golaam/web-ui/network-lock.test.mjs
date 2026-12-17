// The network lock (golaam/test-network-lock.ts): no Golaam test may reach past
// this machine, in every Golaam test folder. The old Golaam's lock went in after
// a test renewed a real Copilot sign-in with GitHub and saved it (2026-09-29).
import { afterAll, describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import path from 'node:path';

const GOLAAM = path.resolve(import.meta.dir, '..');

describe('the test run cannot reach the network', () => {
  const server = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: () => new Response('here') });
  afterAll(() => server.stop(true));

  test('a request past this machine is refused, naming the address (.invalid never resolves: nothing is sent either way)', async () => {
    await expect(fetch('https://golaam.invalid/token')).rejects.toThrow('tests must not touch the network: https://golaam.invalid');
  });

  test('a server the test started on this machine is still reachable', async () => {
    expect(await (await fetch(`http://127.0.0.1:${server.port}/`)).text()).toBe('here');
    expect(await (await fetch(`http://localhost:${server.port}/`)).text()).toBe('here');
  });

  test('every Golaam test folder loads the lock before its tests', () => {
    const folders = fs.readdirSync(GOLAAM, { withFileTypes: true }).filter(d => d.isDirectory() && d.name !== 'node_modules')
      .map(d => d.name).filter(name => walkHasTests(path.join(GOLAAM, name)));
    const unlocked = folders.filter(name => {
      const bunfig = path.join(GOLAAM, name, 'bunfig.toml');
      if (!fs.existsSync(bunfig)) return true;
      const preloads = [...fs.readFileSync(bunfig, 'utf8').matchAll(/"\.\/([^"]+)"/g)].map(m => path.join(GOLAAM, name, m[1]));
      return !preloads.some(p => fs.existsSync(p) && /test-network-lock/.test(fs.readFileSync(p, 'utf8')));
    });
    expect(folders.length).toBeGreaterThan(5);
    expect(unlocked).toEqual([]);
  });
});

function walkHasTests(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name === 'node_modules') continue;
    if (e.isDirectory() ? walkHasTests(path.join(dir, e.name)) : /\.test\.(ts|tsx|mjs|js)$/.test(e.name)) return true;
  }
  return false;
}
