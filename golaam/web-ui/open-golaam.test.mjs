// open-golaam.ps1, the Start menu's "Golaam" (board "Golaam as an app"), in its
// -DryRun mode: it says what it would open and opens nothing. A throwaway home
// and a fake Golaam on 127.0.0.1; no real Golaam, browser or Start menu.
import { describe, expect, test } from 'bun:test';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const GOLAAM = path.resolve(import.meta.dir, '..');
const win = process.platform === 'win32';
// Not spawnSync: the fake Golaam lives in this process and must answer while the launcher asks.
const run = (home, extra = []) => new Promise(resolve => {
  const child = spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(GOLAAM, 'open-golaam.ps1'), '-DryRun', ...extra], { env: { ...process.env, GOLAAM_NEXT_HOME: home }, windowsHide: true });
  let stdout = '';
  child.stdout.on('data', d => { stdout += d; });
  child.on('close', status => resolve({ status, stdout }));
});

describe('open-golaam.ps1', () => {
  test.skipIf(!win)('nothing running: it starts Golaam first; one running: its own window, with Golaam\'s own browser profile; a stale note: it starts a fresh one', async () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'gn-open-'));
    const fake = http.createServer((req, res) => {
      const ok = req.url === '/api/alive' && req.headers['x-golaam-token'] === 'tok123';
      res.writeHead(ok ? 200 : 401, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(ok ? { ok: true, name: 'Golaam', pid: 1 } : { error: 'no' }));
    });
    await new Promise(r => fake.listen(0, '127.0.0.1', r));
    const port = fake.address().port;
    try {
      expect((await run(home)).stdout.trim()).toBe('START golaam in the background');
      fs.writeFileSync(path.join(home, 'web-server.json'), JSON.stringify({ port, token: 'tok123', pid: 1 }));
      const out = (await run(home)).stdout.trim();
      expect(out).toMatch(/^(APP .+(msedge|chrome)\.exe --app=http:\/\/127\.0\.0\.1:\d+\/ --user-data-dir=.+app-window|TAB http:\/\/127\.0\.0\.1:\d+\/)$/);
      expect(out).toContain(`127.0.0.1:${port}/`);
      if (out.startsWith('APP')) expect(out).toContain(path.join(home, 'app-window'));
      // -Open: the window opens at one place (the Next terminal's doors); only a known shape is passed on.
      expect((await run(home, ['-Open', 'settings:memory'])).stdout).toContain(`127.0.0.1:${port}/?open=settings:memory`);
      expect((await run(home, ['-Open', 'activity'])).stdout).toContain(`127.0.0.1:${port}/?open=activity`);
      expect((await run(home, ['-Open', 'x&token=evil'])).stdout).not.toContain('open=');
      // Another program on that port, or the wrong token: not Golaam, so a fresh one starts.
      fs.writeFileSync(path.join(home, 'web-server.json'), JSON.stringify({ port, token: 'stale', pid: 1 }));
      expect((await run(home)).stdout.trim()).toBe('START golaam in the background');
    } finally {
      fake.close();
      fs.rmSync(home, { recursive: true, force: true });
    }
  }, 120_000);
});

// Found live (2026-12-14, the Next terminal run on a copy unpacked like the one-line install): open-terminal.ps1
// asks git for the build number under ErrorActionPreference Stop, and with no .git (every one-line or ZIP install)
// or no git at all, Windows PowerShell stopped the whole launcher: `golaam` never opened the Next terminal.
describe('open-terminal.ps1, the build number', () => {
  const line = fs.readFileSync(path.join(GOLAAM, 'open-terminal.ps1'), 'utf8').split(/\r?\n/).find(l => /^\$build = /.test(l));
  const runLine = (repo, extraPs = '') => {
    const ps = `$ErrorActionPreference = 'Stop'; ${extraPs} $repo = '${repo}'; ${line}; "BUILD=[$build]"`;
    return new Promise(resolve => {
      const child = spawn('powershell.exe', ['-NoProfile', '-Command', ps], { windowsHide: true });
      let out = '';
      child.stdout.on('data', d => { out += d; });
      child.stderr.on('data', d => { out += d; });
      child.on('close', status => resolve({ status, out }));
    });
  };
  test.skipIf(!win)('no .git (a one-line or ZIP install), or no git at all: no build number, and the launcher goes on', async () => {
    expect(line).toBeTruthy();
    const plain = fs.mkdtempSync(path.join(os.tmpdir(), 'gn-nogit-'));
    try {
      const noGit = await runLine(plain);
      expect(noGit).toEqual({ status: 0, out: expect.stringContaining('BUILD=[]') });
      const noGitAtAll = await runLine(plain, "$env:PATH = $env:SystemRoot + '\\System32';");
      expect(noGitAtAll).toEqual({ status: 0, out: expect.stringContaining('BUILD=[]') });
      const here = await runLine(path.resolve(GOLAAM, '..'));
      expect(here.out).toMatch(/BUILD=\[[0-9a-f]{7,}\]/);
    } finally {
      fs.rmSync(plain, { recursive: true, force: true });
    }
  }, 60_000);
});

// Found live (2026-12-14): a brand-new home's first engine start took 2 min 37 s (Bun compiling the engine), and
// open-terminal.ps1 gave up after 120 s with "Golaam's engine did not start": the first `golaam` after installing.
test("open-terminal.ps1 waits minutes, not seconds, for a first start's engine, and says why", () => {
  const text = fs.readFileSync(path.join(GOLAAM, 'open-terminal.ps1'), 'utf8');
  const loop = /for \(\$i = 0; \$i -lt (\d+) -and -not \$running\.engine; \$i\+\+\) \{[\s\S]*?Start-Sleep -Milliseconds (\d+)/.exec(text);
  expect(loop).toBeTruthy();
  expect(Number(loop[1]) * Number(loop[2]) / 1000).toBeGreaterThanOrEqual(300);
  expect(text).toContain('can take a few minutes');
});
