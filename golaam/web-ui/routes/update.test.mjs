import { afterEach, describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { CHECK_AGAIN_MS, CHECK_EVERY_MS, INSTALL_MARKER, LATEST_URL, createUpdateRoutes, createUpdates, isNewer, unixUpdater, validVersion, windowsUpdater } from './update.mjs';
import { createGolaamCommandRoutes } from './golaam-commands.mjs';

const made = [];
afterEach(() => { for (const d of made.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });

/** A copy as the one line on golaam.com leaves it: version.json, and the installer's mark (unless git). */
function copy({ build = 'aaaaaaaaaa', date = '2026-12-15', marked = true, version = true } = {}) {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'golaam-update-'));
  made.push(repo);
  fs.mkdirSync(path.join(repo, 'golaam'), { recursive: true });
  if (version) fs.writeFileSync(path.join(repo, 'golaam', 'version.json'), JSON.stringify({ version: '0.1', build, date }));
  if (marked) fs.writeFileSync(path.join(repo, INSTALL_MARKER), 'Made by golaam.com/install.ps1.');
  return repo;
}
const answer = body => async () => ({ ok: true, json: async () => body });
const LATEST = { version: '0.1', build: 'bbbbbbbbbb', date: '2026-12-16' };

describe('a newer Golaam', () => {
  test('newer is another build, never an older one; a version file is checked', () => {
    expect(isNewer({ build: 'aaaaaaa', date: '2026-12-15' }, { build: 'bbbbbbb', date: '2026-12-16' })).toBe(true);
    expect(isNewer({ build: 'aaaaaaa', date: '2026-12-15' }, { build: 'aaaaaaa', date: '2026-12-15' })).toBe(false);
    expect(isNewer({ build: 'aaaaaaa', date: '2026-12-16' }, { build: 'bbbbbbb', date: '2026-12-15' })).toBe(false);
    expect(isNewer(null, LATEST)).toBe(false);
    expect(validVersion({ build: 'not-a-sha' })).toBe(null);
    expect(validVersion({ version: '0.1"; rm', build: 'abcdef1', date: 'today' })).toEqual({ version: '', build: 'abcdef1', date: '' });
  });

  test('the public copy is asked on GitHub, only a version number fetched', async () => {
    const asked = [];
    const updates = createUpdates({ repo: copy(), home: os.tmpdir(), env: {}, fetchImpl: async url => { asked.push(url); return { ok: true, json: async () => LATEST }; } });
    expect(await updates.status()).toMatchObject({ installed: true, available: true, latest: LATEST, current: { build: 'aaaaaaaaaa' } });
    expect(asked).toEqual([LATEST_URL]);
    expect(LATEST_URL).toBe('https://raw.githubusercontent.com/ms0563/golaam/main/golaam/version.json');
  });

  test('asked again after 6 hours (30 minutes after a failure), never on every look', async () => {
    let t = 0, asks = 0, fail = true;
    const updates = createUpdates({ repo: copy(), home: os.tmpdir(), env: {}, now: () => t, fetchImpl: async () => { asks++; if (fail) throw new Error('offline'); return { ok: true, json: async () => LATEST }; } });
    expect(await updates.status()).toMatchObject({ available: false, latest: null });
    t += CHECK_AGAIN_MS - 1; await updates.status(); expect(asks).toBe(1);
    fail = false; t += 2; expect(await updates.status()).toMatchObject({ available: true }); expect(asks).toBe(2);
    t += CHECK_EVERY_MS - 1; await updates.status(); expect(asks).toBe(2);
    t += 2; await updates.status(); expect(asks).toBe(3);
  });

  test('a git checkout (no mark or no version file) is never asked about, and never updated here', async () => {
    let asks = 0;
    for (const repo of [copy({ marked: false }), copy({ version: false })]) {
      const updates = createUpdates({ repo, home: os.tmpdir(), env: {}, fetchImpl: async () => { asks++; return { ok: true, json: async () => LATEST }; } });
      expect(await updates.status()).toMatchObject({ installed: false, available: false });
      expect((await updates.start()).ok).toBe(false);
      expect(updates.installed()).toBe(false);
    }
    expect(asks).toBe(0);
  });

  test('Update now on Windows: the updater starts outside Golaam, then Golaam closes itself; once only', async () => {
    const launched = [], stopped = [];
    const home = copy({ marked: false, version: false });
    const updates = createUpdates({ repo: copy(), home, platform: 'win32', env: {}, serverPid: 4242, fetchImpl: answer(LATEST), launch: a => launched.push(a), stopSelf: why => stopped.push(why) });
    const first = await updates.start();
    expect(first).toMatchObject({ ok: true, started: true, closes: true });
    expect(first.text).toContain('opens again');
    expect(launched).toHaveLength(1);
    expect(launched[0]).toMatchObject({ platform: 'win32', home });
    expect(launched[0].script).toContain("$want = 'bbbbbbbbbb'");
    expect(launched[0].script).toContain('irm https://golaam.com/install.ps1 | iex');
    expect(launched[0].script).toContain('Get-Process -Id 4242');
    await new Promise(r => setTimeout(r, 1_700));
    expect(stopped).toEqual(['updating']);
    expect((await updates.start()).started).toBe(true);
    expect(launched).toHaveLength(1);
    expect(await updates.status()).toMatchObject({ updating: true });
  });

  test('Update now on Mac and Linux: in the background, Golaam keeps running until the new one starts', async () => {
    const launched = [], stopped = [];
    const updates = createUpdates({ repo: copy(), home: os.tmpdir(), platform: 'darwin', env: {}, serverPid: 99, bun: '/Users/x/.bun/bin/bun', fetchImpl: answer(LATEST), launch: a => launched.push(a), stopSelf: why => stopped.push(why) });
    expect(await updates.start()).toMatchObject({ ok: true, closes: false });
    expect(launched[0].script).toContain('curl -fsSL https://golaam.com/install.sh -o "$tmp"');
    expect(launched[0].script).toContain('sh "$tmp" </dev/null');
    expect(launched[0].script).toContain("kill -TERM 99");
    expect(launched[0].script).toContain("'/Users/x/.bun/bin/bun' 'golaam/web-ui/server.js'");
    await new Promise(r => setTimeout(r, 1_700));
    expect(stopped).toEqual([]);
  });

  // 2026-12-16, the first Mac's update.log: "Updating Golaam", then at once "The update did not finish", nothing
  // between. The script ran `curl … | sh </dev/null`: the redirect replaces the pipe, sh read an empty script,
  // did nothing and said it worked. Here the real script runs in sh, with a stand-in curl and installer.
  const shell = (() => { try { return spawnSync('sh', ['-c', 'echo ok'], { encoding: 'utf8' }).stdout?.trim() === 'ok'; } catch { return false; } })();
  test.skipIf(!shell)('the Mac and Linux updater really runs the installer it downloads, then starts the new Golaam', () => {
    const box = fs.mkdtempSync(path.join(os.tmpdir(), 'golaam-unix-update-'));
    made.push(box);
    const p = (...a) => path.join(box, ...a).replace(/\\/g, '/');
    const dir = p('golaam-copy');
    fs.mkdirSync(path.join(dir, 'golaam'), { recursive: true });
    fs.writeFileSync(p('golaam-copy', 'golaam', 'version.json'), JSON.stringify({ version: '0.1', build: 'aaaaaaaaaa' }));
    fs.mkdirSync(p('bin'));
    // The installer golaam.com sends: it lays down the new version.
    const installer = `#!/bin/sh\necho "installer ran"\nprintf '{"version":"0.1","build":"bbbbbbbbbb"}' > '${dir}/golaam/version.json'\n`;
    fs.writeFileSync(p('installer.sh'), installer);
    // curl: the installer, to -o's file (or to its output when there is none, as `curl … | sh` reads it).
    fs.writeFileSync(p('bin', 'curl'), `#!/bin/sh\nout=''\nwhile [ $# -gt 0 ]; do [ "$1" = -o ] && { out="$2"; shift; }; shift; done\nif [ -n "$out" ]; then cat '${p('installer.sh')}' > "$out"; else cat '${p('installer.sh')}'; fi\n`, { mode: 0o755 });
    fs.writeFileSync(p('bun'), `#!/bin/sh\necho started > '${p('started')}'\n`, { mode: 0o755 });
    const sleeper = spawn('sh', ['-c', 'sleep 30'], { stdio: 'ignore' });
    try {
      const script = unixUpdater({ dir, build: 'bbbbbbbbbb', serverPid: sleeper.pid, bun: p('bun'), logs: p('logs'), state: p('state.txt') });
      fs.mkdirSync(p('logs'));
      fs.writeFileSync(p('update.sh'), script);
      const run = spawnSync('sh', [p('update.sh')], { encoding: 'utf8', env: { ...process.env, PATH: `${p('bin')}${path.delimiter}${process.env.PATH}`, TMPDIR: box }, timeout: 30_000 });
      expect(run.stdout).toContain('installer ran');
      expect(run.stdout).toContain('Golaam is updated and running again.');
      expect(run.stdout).not.toContain('did not finish');
      expect(fs.readFileSync(p('state.txt'), 'utf8').trim()).toBe('done');
      for (let i = 0; i < 50 && !fs.existsSync(p('started')); i++) spawnSync('sh', ['-c', 'sleep 0.1']);
      expect(fs.existsSync(p('started'))).toBe(true);
    } finally {
      try { sleeper.kill(); } catch { /* gone */ }
    }
  });

  test.skipIf(!shell)('an installer golaam.com did not send: the updater says why in its state, for the page', () => {
    const box = fs.mkdtempSync(path.join(os.tmpdir(), 'golaam-unix-update-'));
    made.push(box);
    const p = (...a) => path.join(box, ...a).replace(/\\/g, '/');
    fs.mkdirSync(p('bin'));
    fs.writeFileSync(p('bin', 'curl'), '#!/bin/sh\nexit 6\n', { mode: 0o755 });
    const script = unixUpdater({ dir: p('copy'), build: 'bbbbbbbbbb', serverPid: 999999, bun: p('bun'), logs: p('logs'), state: p('state.txt') });
    fs.writeFileSync(p('update.sh'), script);
    const run = spawnSync('sh', [p('update.sh')], { encoding: 'utf8', env: { ...process.env, PATH: `${p('bin')}${path.delimiter}${process.env.PATH}`, TMPDIR: box }, timeout: 30_000 });
    expect(run.status).toBe(1);
    expect(fs.readFileSync(p('state.txt'), 'utf8')).toContain('failed: could not download the installer');
  });

  test('a failed update on a Mac: Golaam stops saying Updating and says why, and Update now can run again', async () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'golaam-update-home-'));
    made.push(home);
    const launched = [];
    const updates = createUpdates({ repo: copy(), home, platform: 'darwin', env: {}, fetchImpl: answer(LATEST), launch: a => launched.push(a) });
    expect(await updates.start()).toMatchObject({ ok: true, started: true });
    expect(fs.readFileSync(path.join(home, 'update', 'state.txt'), 'utf8').trim()).toBe('running');
    expect(await updates.status()).toMatchObject({ updating: true });
    fs.writeFileSync(path.join(home, 'update', 'state.txt'), 'failed: could not download the installer from golaam.com\n');
    const after = await updates.status();
    expect(after).toMatchObject({ updating: false, available: true });
    expect(after.failed).toContain('could not download the installer from golaam.com');
    expect(after.failed).toContain('curl -fsSL golaam.com/install.sh | sh');
    // The Next terminal's /update-golaam says it too.
    expect((await updates.commandText('')).text).toStartWith('The update did not finish: could not download');
    expect(await updates.start()).toMatchObject({ ok: true, started: true });
    expect(launched).toHaveLength(2);
    expect((await updates.status()).failed).toBeUndefined();
  });

  test('an updater that did not start: Golaam stays open and says how to update by hand', async () => {
    const stopped = [];
    const updates = createUpdates({ repo: copy(), home: os.tmpdir(), platform: 'win32', env: {}, fetchImpl: answer(LATEST), launch: async () => ({ ok: false }), stopSelf: why => stopped.push(why) });
    const r = await updates.start();
    expect(r.ok).toBe(false);
    expect(r.text).toContain('irm golaam.com/install.ps1 | iex');
    await new Promise(res => setTimeout(res, 1_700));
    expect(stopped).toEqual([]);
    expect(await updates.status()).toMatchObject({ updating: false });
  });

  test('nothing newer, or GitHub not reached: no update starts, and it says why', async () => {
    const launched = [];
    const same = createUpdates({ repo: copy({ build: 'bbbbbbbbbb', date: '2026-12-16' }), home: os.tmpdir(), env: {}, fetchImpl: answer(LATEST), launch: a => launched.push(a) });
    expect(await same.start()).toEqual({ ok: false, text: 'This is the newest Golaam.' });
    const off = createUpdates({ repo: copy(), home: os.tmpdir(), env: {}, fetchImpl: async () => { throw new Error('offline'); }, launch: a => launched.push(a) });
    expect((await off.start()).text).toContain('could not reach GitHub');
    expect(launched).toEqual([]);
  });

  test('a test or live check can point at a version file and an installer of its own', async () => {
    const repo = copy();
    const file = path.join(repo, 'latest.json');
    fs.writeFileSync(file, JSON.stringify(LATEST));
    const launched = [];
    const updates = createUpdates({ repo, home: os.tmpdir(), platform: 'win32', env: { GOLAAM_UPDATE_FROM: file, GOLAAM_UPDATE_INSTALLER: 'C:\\t\\install.ps1', GOLAAM_NEXT_INSTALL_STARTMENU: 'C:\\t\\start' }, fetchImpl: () => { throw new Error('no network'); }, launch: a => launched.push(a), stopSelf: () => {} });
    expect((await updates.status()).available).toBe(true);
    await updates.start();
    expect(launched[0].script).toContain("-File 'C:\\t\\install.ps1'");
    expect(launched[0].script).toContain("$start = 'C:\\t\\start'");
  });

  test('the updater scripts quote what they carry', () => {
    const win = windowsUpdater({ dir: "C:\\Users\\o'neil\\Golaam", build: 'abcdef1', serverPid: 7 });
    expect(win).toContain("$dir = 'C:\\Users\\o''neil\\Golaam'");
    const sh = unixUpdater({ dir: "/home/o'neil/.local/share/golaam", build: 'abcdef1', serverPid: 7, bun: '/b/bun', logs: '/l' });
    expect(sh).toContain(`dir='/home/o'\\''neil/.local/share/golaam'`);
  });

  test('the route: GET says, POST updates (409 when it cannot)', async () => {
    const updates = createUpdates({ repo: copy({ build: 'bbbbbbbbbb', date: '2026-12-16' }), home: os.tmpdir(), env: {}, fetchImpl: answer(LATEST), launch: () => {} });
    const { handle } = createUpdateRoutes({ updates });
    const call = async (method, url) => {
      let status = 0, body = '';
      const res = { writeHead: s => { status = s; }, end: b => { body = b; } };
      const handled = await handle({ method }, res, new URL(url, 'http://x'));
      return { handled, status, json: body ? JSON.parse(body) : null };
    };
    expect(await call('GET', '/api/update')).toMatchObject({ handled: true, status: 200, json: { ok: true, installed: true, available: false } });
    expect(await call('POST', '/api/update')).toMatchObject({ status: 409, json: { ok: false, text: 'This is the newest Golaam.' } });
    expect((await call('GET', '/api/other')).handled).toBe(false);
  });

  test('/update-golaam on a copy from the one line: what is new, then --yes updates (the terminal\'s y)', async () => {
    const launched = [];
    const updates = createUpdates({ repo: copy(), home: os.tmpdir(), platform: 'linux', env: {}, fetchImpl: answer(LATEST), launch: a => launched.push(a), stopSelf: () => {} });
    const { handle } = createGolaamCommandRoutes({ dirname: '/nowhere', readJson: async req => req.body, spawn: () => { throw new Error('git road not taken'); }, updates });
    const say = async args => {
      let body = '';
      await handle({ method: 'POST', body: { command: 'update-golaam', arguments: args } }, { writeHead() {}, end: b => { body = b; } }, new URL('http://x/api/golaam-command'));
      return JSON.parse(body);
    };
    const first = await say('');
    expect(first.text).toContain('A newer Golaam is out (Golaam 0.1, made 2026-12-16; you have Golaam 0.1, made 2026-12-15)');
    expect(first.text).toContain('/update-golaam --yes');
    expect(launched).toEqual([]);
    expect(await say('--yes')).toMatchObject({ ok: true, started: true });
    expect(launched).toHaveLength(1);
  });
});
