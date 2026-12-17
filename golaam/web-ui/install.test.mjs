import { describe, expect, test } from 'bun:test';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// The installers and the launcher, in throwaway folders: the installers'
// test hooks keep the real PATH, Start Menu and ~/.local/bin out of it, and
// -SkipPackages keeps bun install out of it. Nothing of the user's is touched.
const GOLAAM = path.resolve(import.meta.dir, '..');
const win = process.platform === 'win32';
const temp = prefix => fs.mkdtempSync(path.join(os.tmpdir(), prefix));
// A Bun of the test's own (GOLAAM_NEXT_INSTALL_BUN): no installer in a test looks further, or fetches one.
// Found on GitHub's fresh Mac (step 9): with no Bun on the test's PATH, install.sh fetched a real one.
const fakeBun = dir => {
  const bin = path.join(dir, 'fake-bun', 'bin');
  fs.mkdirSync(bin, { recursive: true });
  for (const name of ['bun', 'bun.exe']) {
    fs.writeFileSync(path.join(bin, name), '#!/bin/sh\nexit 0\n');
    fs.chmodSync(path.join(bin, name), 0o755);
  }
  return path.join(dir, 'fake-bun');
};

// Found by the fresh-install test (launch, step 3): installed from a clean copy, Golaam did not start
// ("Cannot find package 'zod'" from golaam/plugins): the installers never installed golaam/plugins or
// golaam/engines. Every Golaam folder whose package.json lists libraries is installed, by both installers.
describe('the libraries every Golaam folder needs', () => {
  test('both installers install each folder whose package.json lists libraries', () => {
    const folders = [];
    const walk = dir => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        if (e.name === 'node_modules' || e.name.startsWith('.')) continue;
        const p = path.join(dir, e.name);
        if (e.isDirectory()) walk(p);
        else if (e.name === 'package.json' && Object.keys(JSON.parse(fs.readFileSync(p, 'utf8')).dependencies ?? {}).length) folders.push(path.relative(GOLAAM, dir).split(path.sep).join('/'));
      }
    };
    walk(GOLAAM);
    expect(folders.sort()).toEqual(['app', 'engines', 'plugins', 'providers/claude-plan', 'providers/ollama', 'src']);
    const ps1 = fs.readFileSync(path.join(GOLAAM, 'install.ps1'), 'utf8');
    const sh = fs.readFileSync(path.join(GOLAAM, 'install.sh'), 'utf8');
    for (const f of folders) {
      expect([f, ps1.includes(`(Join-Path $GolaamDir '${f.replace(/\//g, '\\')}')`)]).toEqual([f, true]);
      expect([f, sh.includes(`(cd "$golaam_dir/${f}" && bun install --frozen-lockfile)`)]).toEqual([f, true]);
    }
  });
  // Step 9 (measured 2026-11-05): a plain `bun install` at the checkout rewrote OpenCode's bun.lock (two
  // libraries went back a version), so the checkout looked changed and /update-golaam would refuse it.
  // Every install the installers run is frozen: it never changes a file Golaam ships.
  test('every install keeps the lockfiles as they are (--frozen-lockfile)', () => {
    const ps1 = fs.readFileSync(path.join(GOLAAM, 'install.ps1'), 'utf8');
    const sh = fs.readFileSync(path.join(GOLAAM, 'install.sh'), 'utf8');
    const psInstalls = [...ps1.matchAll(/Args = @\('install'[^)]*\)|& \$Bun install[^\r\n]*/g)].map(m => m[0]);
    const shInstalls = [...sh.matchAll(/bun install[^)\r\n]*/g)].map(m => m[0]);
    expect(psInstalls.length).toBe(7);
    expect(shInstalls.length).toBe(7);
    for (const line of [...psInstalls, ...shInstalls]) expect([line, line.includes('--frozen-lockfile')]).toEqual([line, true]);
  });
});

describe('install.ps1 (Windows)', () => {
  const run = (env, ...args) => spawnSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(GOLAAM, 'install.ps1'), ...args], { env: { ...process.env, ...env }, encoding: 'utf8', windowsHide: true, timeout: 60_000 });

  test.skipIf(!win)("never touches the old Golaam's own \"Golaam\" Start Menu entry: the new one is \"Golaam Next\" beside it, and uninstall leaves the old one", () => {
    const dir = temp('gn-install-old-');
    try {
      const env = { GOLAAM_NEXT_INSTALL_BIN: path.join(dir, 'bin'), GOLAAM_NEXT_INSTALL_STARTMENU: path.join(dir, 'start'), GOLAAM_NEXT_INSTALL_PATHFILE: path.join(dir, 'path.txt'), GOLAAM_NEXT_INSTALL_APP: path.join(dir, 'no-app', 'electron.exe'), GOLAAM_NEXT_INSTALL_BUN: fakeBun(dir) };
      fs.mkdirSync(env.GOLAAM_NEXT_INSTALL_STARTMENU, { recursive: true });
      fs.writeFileSync(env.GOLAAM_NEXT_INSTALL_PATHFILE, 'C:\\Windows');
      // The old Golaam's entry, as its own installer made it (it opens its golaam.cmd).
      const old = path.join(env.GOLAAM_NEXT_INSTALL_STARTMENU, 'Golaam.lnk');
      const oldTarget = path.join(dir, 'old', 'golaam.cmd');
      spawnSync('powershell.exe', ['-NoProfile', '-Command', `$s=(New-Object -ComObject WScript.Shell).CreateShortcut('${old}'); $s.TargetPath='${oldTarget}'; $s.Save()`], { windowsHide: true });
      const before = fs.readFileSync(old);
      expect(run(env, '-SkipPackages').status).toBe(0);
      expect(fs.readFileSync(old)).toEqual(before);
      const next = path.join(env.GOLAAM_NEXT_INSTALL_STARTMENU, 'Golaam Next.lnk');
      expect(fs.existsSync(next)).toBe(true);
      const read = spawnSync('powershell.exe', ['-NoProfile', '-Command', `(New-Object -ComObject WScript.Shell).CreateShortcut('${next}').Arguments`], { encoding: 'utf8', windowsHide: true });
      expect(read.stdout).toContain(path.join(GOLAAM, 'open-golaam.ps1'));
      expect(run(env, '-Uninstall').status).toBe(0);
      expect(fs.readFileSync(old)).toEqual(before);
      expect(fs.existsSync(next)).toBe(false);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }, 180_000);

  test.skipIf(!win)('adds the golaam-next command, the Start Menu entry and PATH once; uninstall removes them', () => {
    const dir = temp('gn-install-');
    try {
      const env = { GOLAAM_NEXT_INSTALL_BIN: path.join(dir, 'bin'), GOLAAM_NEXT_INSTALL_STARTMENU: path.join(dir, 'start'), GOLAAM_NEXT_INSTALL_PATHFILE: path.join(dir, 'path.txt'), GOLAAM_NEXT_INSTALL_APP: path.join(dir, 'no-app', 'electron.exe'), GOLAAM_NEXT_INSTALL_BUN: fakeBun(dir) };
      fs.writeFileSync(env.GOLAAM_NEXT_INSTALL_PATHFILE, 'C:\\Windows');
      const first = run(env, '-SkipPackages');
      expect(first.status).toBe(0);
      const shim = fs.readFileSync(path.join(dir, 'bin', 'golaam-next.cmd'), 'utf8');
      expect(shim).toContain(path.join(GOLAAM, 'run-golaam-next.ps1'));
      // The command people type is golaam (board "The command becomes golaam", 2026-12-11); golaam-next stays a second name.
      expect(fs.readFileSync(path.join(dir, 'bin', 'golaam.cmd'), 'utf8')).toBe(shim);
      expect(first.stdout).toContain('From a NEW terminal:   golaam   (the Golaam terminal)   golaam web   (the window)   golaam serve   (Golaam itself, here).');
      // The Start menu's "Golaam" opens it as an app (open-golaam.ps1), with the orb icon (board "Golaam as an app").
      const lnk = path.join(dir, 'start', 'Golaam.lnk');
      expect(fs.existsSync(lnk)).toBe(true);
      expect(fs.existsSync(path.join(dir, 'start', 'golaam-next.lnk'))).toBe(false);
      const read = spawnSync('powershell.exe', ['-NoProfile', '-Command', `$s=(New-Object -ComObject WScript.Shell).CreateShortcut('${lnk}'); "$($s.TargetPath)|$($s.Arguments)|$($s.IconLocation)"`], { encoding: 'utf8', windowsHide: true });
      const [target, args, icon] = read.stdout.trim().split('|');
      expect(target.toLowerCase()).toEndWith('powershell.exe');
      expect(args).toContain(path.join(GOLAAM, 'open-golaam.ps1'));
      expect(args).toContain('-WindowStyle Hidden');
      expect(icon).toContain(path.join(GOLAAM, 'web-ui', 'public', 'golaam.ico'));
      expect(fs.readFileSync(env.GOLAAM_NEXT_INSTALL_PATHFILE, 'utf8')).toBe(`C:\\Windows;${env.GOLAAM_NEXT_INSTALL_BIN}`);
      // Re-running is safe: PATH is not added twice.
      expect(run(env, '-SkipPackages').stdout).toContain('already contains');
      expect(fs.readFileSync(env.GOLAAM_NEXT_INSTALL_PATHFILE, 'utf8')).toBe(`C:\\Windows;${env.GOLAAM_NEXT_INSTALL_BIN}`);
      expect(run(env, '-Uninstall').status).toBe(0);
      expect(fs.existsSync(path.join(dir, 'bin', 'golaam-next.cmd'))).toBe(false);
      expect(fs.existsSync(path.join(dir, 'bin', 'golaam.cmd'))).toBe(false);
      expect(fs.existsSync(path.join(dir, 'start', 'golaam-next.lnk'))).toBe(false);
      expect(fs.existsSync(path.join(dir, 'start', 'Golaam.lnk'))).toBe(false);
      expect(fs.readFileSync(env.GOLAAM_NEXT_INSTALL_PATHFILE, 'utf8')).toBe('C:\\Windows');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }, 120_000);

  // Step 9: "Golaam" opens the app when the installer could install it (the user's choice).
  test.skipIf(!win)('with the app installed, "Golaam" opens the app (its main.cjs, the orb icon); uninstall knows it as ours', () => {
    const dir = temp('gn-install-app-');
    try {
      const exe = path.join(dir, 'app', 'electron.exe');
      fs.mkdirSync(path.dirname(exe), { recursive: true });
      fs.writeFileSync(exe, '');
      const env = { GOLAAM_NEXT_INSTALL_BIN: path.join(dir, 'bin'), GOLAAM_NEXT_INSTALL_STARTMENU: path.join(dir, 'start'), GOLAAM_NEXT_INSTALL_PATHFILE: path.join(dir, 'path.txt'), GOLAAM_NEXT_INSTALL_APP: exe, GOLAAM_NEXT_INSTALL_BUN: fakeBun(dir) };
      const out = run(env, '-SkipPackages');
      expect(out.status).toBe(0);
      expect(out.stdout).toContain('(the Golaam app)');
      const lnk = path.join(dir, 'start', 'Golaam.lnk');
      const read = spawnSync('powershell.exe', ['-NoProfile', '-Command', `$s=(New-Object -ComObject WScript.Shell).CreateShortcut('${lnk}'); "$($s.TargetPath)|$($s.Arguments)|$($s.IconLocation)"`], { encoding: 'utf8', windowsHide: true });
      const [target, args, icon] = read.stdout.trim().split('|');
      expect(fs.realpathSync.native(target)).toBe(fs.realpathSync.native(exe));
      expect(args).toBe(`"${path.join(GOLAAM, 'app', 'main.cjs')}"`);
      // Once branded (resourcesapp beside the program), the program alone: as Electron's own shortcut starts it.
      fs.mkdirSync(path.join(path.dirname(exe), 'resources', 'app'), { recursive: true });
      fs.writeFileSync(path.join(path.dirname(exe), 'resources', 'app', 'index.js'), '');
      expect(run(env, '-SkipPackages').status).toBe(0);
      const again = spawnSync('powershell.exe', ['-NoProfile', '-Command', `$s=(New-Object -ComObject WScript.Shell).CreateShortcut('${lnk}'); "$($s.TargetPath)|$($s.Arguments)|"`], { encoding: 'utf8', windowsHide: true }).stdout.trim().split('|');
      expect([fs.realpathSync.native(again[0]), again[1]]).toEqual([fs.realpathSync.native(exe), '']);
      expect(icon).toContain(path.join(GOLAAM, 'web-ui', 'public', 'golaam.ico'));
      expect(run(env, '-Uninstall').status).toBe(0);
      expect(fs.existsSync(lnk)).toBe(false);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }, 120_000);

  // Step 9: the installer used to stop at "needs Bun first". It fetches the official release now, and uses it
  // only when its SHA-256 matches the release's own list. Here a release made in a throwaway folder (file://).
  test.skipIf(!win)('no Bun: fetched from the release, checksum checked, put in place and on PATH; a wrong checksum: refused, nothing put in place', () => {
    const dir = temp('gn-install-bun-');
    try {
      const release = path.join(dir, 'release');
      fs.mkdirSync(release);
      // Both builds (AVX2 and baseline): which one this processor takes is the installer's choice.
      for (const name of ['bun-windows-x64', 'bun-windows-x64-baseline']) {
        fs.mkdirSync(path.join(dir, 'build', name), { recursive: true });
        fs.writeFileSync(path.join(dir, 'build', name, 'bun.exe'), `fake ${name}`);
        spawnSync('powershell.exe', ['-NoProfile', '-Command', `Compress-Archive -LiteralPath '${path.join(dir, 'build', name)}' -DestinationPath '${path.join(release, `${name}.zip`)}'`], { windowsHide: true });
      }
      const sums = name => `${createHash('sha256').update(fs.readFileSync(path.join(release, `${name}.zip`))).digest('hex')}  ${name}.zip`;
      fs.writeFileSync(path.join(release, 'SHASUMS256.txt'), `${sums('bun-windows-x64')}\n${sums('bun-windows-x64-baseline')}\n`);
      const env = { GOLAAM_NEXT_INSTALL_BIN: path.join(dir, 'bin'), GOLAAM_NEXT_INSTALL_STARTMENU: path.join(dir, 'start'), GOLAAM_NEXT_INSTALL_PATHFILE: path.join(dir, 'path.txt'), GOLAAM_NEXT_INSTALL_APP: path.join(dir, 'no-app.exe'), GOLAAM_NEXT_INSTALL_BUN: path.join(dir, 'bun'), GOLAAM_NEXT_BUN_DOWNLOAD: `file:///${release.replace(/\\/g, '/')}` };
      fs.writeFileSync(env.GOLAAM_NEXT_INSTALL_PATHFILE, 'C:\\Windows');
      const first = run(env, '-SkipPackages');
      expect([first.status, first.status ? `${first.stdout}${first.stderr}` : '']).toEqual([0, '']);
      expect(first.stdout).toContain('checksum checked');
      const bun = path.join(dir, 'bun', 'bin', 'bun.exe');
      expect(fs.readFileSync(bun, 'utf8')).toStartWith('fake bun-windows-x64');
      expect(fs.readFileSync(env.GOLAAM_NEXT_INSTALL_PATHFILE, 'utf8')).toBe(`C:\\Windows;${path.join(dir, 'bun', 'bin')};${env.GOLAAM_NEXT_INSTALL_BIN}`);
      // Run again: Bun is there, nothing fetched.
      const again = run(env, '-SkipPackages');
      expect(again.stdout).toContain(`Bun       ${bun}`);
      expect(again.stdout).not.toContain('fetching');
      // A download that does not match its checksum is never used.
      fs.rmSync(path.join(dir, 'bun'), { recursive: true, force: true });
      fs.writeFileSync(path.join(release, 'SHASUMS256.txt'), `${'0'.repeat(64)}  bun-windows-x64.zip\n${'0'.repeat(64)}  bun-windows-x64-baseline.zip\n`);
      const bad = run(env, '-SkipPackages');
      expect(bad.status).not.toBe(0);
      expect(`${bad.stdout}${bad.stderr}`).toContain('did not match its checksum');
      expect(fs.existsSync(bun)).toBe(false);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }, 180_000);

  // Launch night (2026-12-15): a Mac with Bun 1.3.14 from bun.sh stopped at "Unknown lockfile version"
  // (golaam/src's bun.lock is newer than that Bun reads): the installer used any Bun it found. An older Bun
  // is now replaced by the version Golaam is built on; a newer one is kept.
  test.skipIf(!win)('an older Bun: replaced by the version Golaam needs, checksum checked; a newer Bun: kept, nothing fetched', () => {
    const dir = temp('gn-install-oldbun-');
    try {
      const need = fs.readFileSync(path.join(GOLAAM, 'install.ps1'), 'utf8').match(/\$BunVersion = '([^']+)'/)[1];
      const release = path.join(dir, 'release');
      fs.mkdirSync(release);
      for (const name of ['bun-windows-x64', 'bun-windows-x64-baseline']) {
        fs.mkdirSync(path.join(dir, 'build', name), { recursive: true });
        fs.writeFileSync(path.join(dir, 'build', name, 'bun.exe'), `fake ${name}`);
        spawnSync('powershell.exe', ['-NoProfile', '-Command', `Compress-Archive -LiteralPath '${path.join(dir, 'build', name)}' -DestinationPath '${path.join(release, `${name}.zip`)}'`], { windowsHide: true });
      }
      const sums = name => `${createHash('sha256').update(fs.readFileSync(path.join(release, `${name}.zip`))).digest('hex')}  ${name}.zip`;
      fs.writeFileSync(path.join(release, 'SHASUMS256.txt'), `${sums('bun-windows-x64')}\n${sums('bun-windows-x64-baseline')}\n`);
      // A real little program that answers --version, as Bun does.
      const bun = path.join(dir, 'bun', 'bin', 'bun.exe');
      fs.mkdirSync(path.dirname(bun), { recursive: true });
      const bunSays = version => {
        fs.rmSync(bun, { force: true });
        spawnSync('powershell.exe', ['-NoProfile', '-Command', `Add-Type -TypeDefinition 'public static class P { public static void Main() { System.Console.WriteLine("${version}"); } }' -OutputAssembly '${bun}' -OutputType ConsoleApplication`], { windowsHide: true });
        expect(spawnSync(bun, ['--version'], { encoding: 'utf8', windowsHide: true }).stdout.trim()).toBe(version);
      };
      const env = { GOLAAM_NEXT_INSTALL_BIN: path.join(dir, 'bin'), GOLAAM_NEXT_INSTALL_STARTMENU: path.join(dir, 'start'), GOLAAM_NEXT_INSTALL_PATHFILE: path.join(dir, 'path.txt'), GOLAAM_NEXT_INSTALL_APP: path.join(dir, 'no-app.exe'), GOLAAM_NEXT_INSTALL_BUN: path.join(dir, 'bun'), GOLAAM_NEXT_BUN_DOWNLOAD: `file:///${release.replace(/\\/g, '/')}` };
      fs.writeFileSync(env.GOLAAM_NEXT_INSTALL_PATHFILE, 'C:\\Windows');
      bunSays('1.3.14');
      const old = run(env, '-SkipPackages');
      expect([old.status, old.status ? `${old.stdout}${old.stderr}` : '']).toEqual([0, '']);
      expect(old.stdout).toContain(`1.3.14 is older than Golaam needs (${need})`);
      expect(old.stdout).toContain('checksum checked');
      expect(fs.readFileSync(bun, 'utf8')).toStartWith('fake bun-windows-x64');
      // A newer Bun than Golaam's: used as it is.
      bunSays('9.0.0');
      const newer = run(env, '-SkipPackages');
      expect(newer.status).toBe(0);
      expect(newer.stdout).toContain(`Bun       ${bun}`);
      expect(newer.stdout).not.toContain('fetching');
      expect(spawnSync(bun, ['--version'], { encoding: 'utf8', windowsHide: true }).stdout.trim()).toBe('9.0.0');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }, 180_000);

  // Board "The command becomes golaam" (2026-12-11), decision 1: a golaam.cmd Golaam did not make (the old
  // Golaam's, or any other program's) is never replaced or removed; golaam-next is the command then, said once.
  test.skipIf(!win)("a golaam.cmd that another program made is left as it is: golaam-next is the command, and the installer says why", () => {
    const dir = temp('gn-install-taken-');
    try {
      const env = { GOLAAM_NEXT_INSTALL_BIN: path.join(dir, 'bin'), GOLAAM_NEXT_INSTALL_STARTMENU: path.join(dir, 'start'), GOLAAM_NEXT_INSTALL_PATHFILE: path.join(dir, 'path.txt'), GOLAAM_NEXT_INSTALL_APP: path.join(dir, 'no-app', 'electron.exe'), GOLAAM_NEXT_INSTALL_BUN: fakeBun(dir) };
      fs.mkdirSync(env.GOLAAM_NEXT_INSTALL_BIN, { recursive: true });
      // As the old Golaam's install.ps1 writes it: it opens that checkout's run-golaam.ps1.
      const theirs = path.join(env.GOLAAM_NEXT_INSTALL_BIN, 'golaam.cmd');
      const body = '@echo off\r\nREM Generated by Golaam install.ps1. Points at the checkout it was run from.\r\npowershell.exe -NoProfile -ExecutionPolicy Bypass -File "C:\\Old\\Golaam-Code\\run-golaam.ps1" %*\r\n';
      fs.writeFileSync(theirs, body);
      const out = run(env, '-SkipPackages');
      expect(out.status).toBe(0);
      expect(fs.readFileSync(theirs, 'utf8')).toBe(body);
      expect(fs.existsSync(path.join(env.GOLAAM_NEXT_INSTALL_BIN, 'golaam-next.cmd'))).toBe(true);
      expect(out.stdout).toContain(`golaam is already another program's (${theirs}), so Golaam's command here is golaam-next.`);
      expect(out.stdout).toContain('From a NEW terminal:   golaam-next   (the Golaam terminal)   golaam-next web   (the window)   golaam-next serve   (Golaam itself, here).');
      expect(run(env, '-Uninstall').status).toBe(0);
      expect(fs.readFileSync(theirs, 'utf8')).toBe(body);
      expect(fs.existsSync(path.join(env.GOLAAM_NEXT_INSTALL_BIN, 'golaam-next.cmd'))).toBe(false);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }, 120_000);

  test.skipIf(!win)("uninstalling leaves the shared folder on PATH while the old Golaam's commands are in it", () => {
    const dir = temp('gn-install-');
    try {
      const env = { GOLAAM_NEXT_INSTALL_BIN: path.join(dir, 'bin'), GOLAAM_NEXT_INSTALL_STARTMENU: path.join(dir, 'start'), GOLAAM_NEXT_INSTALL_PATHFILE: path.join(dir, 'path.txt'), GOLAAM_NEXT_INSTALL_APP: path.join(dir, 'no-app', 'electron.exe'), GOLAAM_NEXT_INSTALL_BUN: fakeBun(dir) };
      fs.mkdirSync(env.GOLAAM_NEXT_INSTALL_BIN, { recursive: true });
      fs.writeFileSync(path.join(env.GOLAAM_NEXT_INSTALL_BIN, 'golaam-web.cmd'), '@echo off\n');
      expect(run(env, '-SkipPackages').status).toBe(0);
      expect(run(env, '-Uninstall').stdout).toContain('kept');
      expect(fs.readFileSync(env.GOLAAM_NEXT_INSTALL_PATHFILE, 'utf8')).toBe(env.GOLAAM_NEXT_INSTALL_BIN);
      expect(fs.existsSync(path.join(env.GOLAAM_NEXT_INSTALL_BIN, 'golaam-web.cmd'))).toBe(true);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }, 120_000);
});

describe('install.cmd (Windows, double-click or cmd)', () => {
  test.skipIf(!win)('works from any folder, and every command it prints is a full path that works as shown', () => {
    // Seen 2026-10-02: `golaam\install.ps1` typed in cmd from the home folder
    // failed ("The directory name is invalid"), and the closing "Undo" line
    // printed that same short path.
    const dir = temp('gn-install-');
    try {
      const env = { ...process.env, GOLAAM_NEXT_INSTALL_BIN: path.join(dir, 'bin'), GOLAAM_NEXT_INSTALL_STARTMENU: path.join(dir, 'start'), GOLAAM_NEXT_INSTALL_PATHFILE: path.join(dir, 'path.txt'), GOLAAM_NEXT_INSTALL_NOPAUSE: '1', GOLAAM_NEXT_INSTALL_APP: path.join(dir, 'no-app.exe'), GOLAAM_NEXT_INSTALL_BUN: fakeBun(dir) };
      const cmd = path.join(GOLAAM, 'install.cmd');
      const run = spawnSync('cmd.exe', ['/d', '/c', cmd, '-SkipPackages'], { cwd: dir, env, encoding: 'utf8', windowsHide: true, timeout: 60_000 });
      expect(run.status).toBe(0);
      expect(fs.existsSync(path.join(dir, 'bin', 'golaam-next.cmd'))).toBe(true);
      expect(fs.existsSync(path.join(dir, 'bin', 'golaam.cmd'))).toBe(true);
      expect(run.stdout).toContain(`Undo anytime with:  "${cmd}" -Uninstall`);
      expect(run.stdout).not.toContain('.\\golaam\\');
      // And that undo line, run as printed, undoes it.
      const undo = spawnSync('cmd.exe', ['/d', '/c', `"${cmd}" -Uninstall`], { cwd: os.homedir(), env, encoding: 'utf8', windowsHide: true, timeout: 60_000, windowsVerbatimArguments: true });
      expect(undo.status).toBe(0);
      expect(fs.existsSync(path.join(dir, 'bin', 'golaam-next.cmd'))).toBe(false);
      expect(fs.existsSync(path.join(dir, 'bin', 'golaam.cmd'))).toBe(false);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }, 120_000);
});

describe('install.sh (macOS, Linux)', () => {
  const sh = win ? 'C:/Program Files/Git/usr/bin/sh.exe' : 'sh';
  const shEnv = dir => {
    const env = { ...process.env, GOLAAM_NEXT_INSTALL_BIN: path.join(dir, 'bin'), HOME: dir, GOLAAM_NEXT_INSTALL_ELECTRON: path.join(dir, 'no-electron'), GOLAAM_NEXT_INSTALL_BUN: fakeBun(dir) };
    // Git's sh finds dirname, ln and mkdir beside it; started from PowerShell
    // that folder is not on PATH ("dirname: command not found", exit 1).
    if (win) {
      const key = Object.keys(env).find(k => k.toUpperCase() === 'PATH') ?? 'PATH';
      env[key] = `${path.dirname(sh)}${path.delimiter}${env[key] ?? ''}`;
    }
    return env;
  };
  const script = path.join(GOLAAM, 'install.sh').split('\\').join('/');
  // The board "The command becomes golaam" (2026-12-11): golaam beside golaam-next, both to the launcher.
  test.skipIf(win && !fs.existsSync(sh))('links golaam and golaam-next to the launcher; uninstall removes both', () => {
    const dir = temp('gn-install-');
    try {
      const env = shEnv(dir);
      const first = spawnSync(sh, [script, '--skip-packages'], { env, encoding: 'utf8', windowsHide: true });
      expect(first.status).toBe(0);
      expect(fs.existsSync(path.join(dir, 'bin', 'golaam-next'))).toBe(true);
      expect(fs.existsSync(path.join(dir, 'bin', 'golaam'))).toBe(true);
      expect(first.stdout).toContain('Done. Open a new terminal and run:   golaam\n');
      expect(spawnSync(sh, [script, '--uninstall'], { env, encoding: 'utf8', windowsHide: true }).status).toBe(0);
      expect(fs.existsSync(path.join(dir, 'bin', 'golaam-next'))).toBe(false);
      expect(fs.existsSync(path.join(dir, 'bin', 'golaam'))).toBe(false);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }, 60_000);

  // Decision 1 of that board: a golaam another program made (the old Golaam's) is never replaced or removed.
  test.skipIf(win && !fs.existsSync(sh))("a golaam that another program made is left as it is: golaam-next is the command, and the installer says why", () => {
    const dir = temp('gn-install-');
    try {
      const env = shEnv(dir);
      fs.mkdirSync(env.GOLAAM_NEXT_INSTALL_BIN, { recursive: true });
      fs.writeFileSync(path.join(env.GOLAAM_NEXT_INSTALL_BIN, 'golaam'), 'old');
      const first = spawnSync(sh, [script, '--skip-packages'], { env, encoding: 'utf8', windowsHide: true });
      expect(first.status).toBe(0);
      expect(fs.existsSync(path.join(dir, 'bin', 'golaam-next'))).toBe(true);
      expect(fs.readFileSync(path.join(dir, 'bin', 'golaam'), 'utf8')).toBe('old');
      expect(first.stdout).toContain(`golaam is already another program's (${env.GOLAAM_NEXT_INSTALL_BIN}/golaam), so Golaam's command here is golaam-next.`);
      expect(first.stdout).toContain('Done. Open a new terminal and run:   golaam-next\n');
      expect(spawnSync(sh, [script, '--uninstall'], { env, encoding: 'utf8', windowsHide: true }).status).toBe(0);
      expect(fs.existsSync(path.join(dir, 'bin', 'golaam-next'))).toBe(false);
      expect(fs.readFileSync(path.join(dir, 'bin', 'golaam'), 'utf8')).toBe('old');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }, 60_000);
});

// Step 9, the Mac's and Linux's half: Bun set up as on Windows (the official release, its checksum checked),
// and the app among the computer's applications. In throwaway folders: a fake release (file://), a fake Electron.
describe('install.sh sets Bun up and puts the app among the applications (macOS, Linux)', () => {
  const run = (env, args) => spawnSync('sh', [path.join(GOLAAM, 'install.sh'), ...args], { env, encoding: 'utf8' });
  const TARGETS = ['bun-darwin-aarch64', 'bun-darwin-x64', 'bun-darwin-x64-baseline', 'bun-linux-x64', 'bun-linux-x64-baseline', 'bun-linux-aarch64'];
  const release = dir => {
    const at = path.join(dir, 'release');
    fs.mkdirSync(at, { recursive: true });
    for (const name of TARGETS) {
      fs.mkdirSync(path.join(dir, 'build', name), { recursive: true });
      fs.writeFileSync(path.join(dir, 'build', name, 'bun'), `#!/bin/sh\necho fake ${name}\n`);
      spawnSync('zip', ['-qr', path.join(at, `${name}.zip`), name], { cwd: path.join(dir, 'build') });
    }
    fs.writeFileSync(path.join(at, 'SHASUMS256.txt'), TARGETS.map(n => `${createHash('sha256').update(fs.readFileSync(path.join(at, `${n}.zip`))).digest('hex')}  ${n}.zip`).join('\n') + '\n');
    return at;
  };

  test.skipIf(win)('no Bun: fetched, checksum checked, on PATH on a line uninstall leaves; a wrong checksum: refused, nothing put in place', () => {
    const dir = temp('gn-install-bun-');
    try {
      const at = release(dir);
      const profile = path.join(dir, '.zshrc');
      const env = { ...process.env, HOME: dir, SHELL: '/bin/zsh', GOLAAM_NEXT_INSTALL_BIN: path.join(dir, 'bin'), GOLAAM_NEXT_INSTALL_BUN: path.join(dir, 'bun'), GOLAAM_NEXT_BUN_DOWNLOAD: `file://${at}`, GOLAAM_NEXT_INSTALL_ELECTRON: path.join(dir, 'no-electron') };
      const first = run(env, ['--skip-packages']);
      expect(first.status).toBe(0);
      expect(first.stdout).toContain('(checksum checked)');
      const bun = path.join(dir, 'bun', 'bin', 'bun');
      expect(spawnSync(bun, [], { encoding: 'utf8' }).stdout).toStartWith('fake bun-');
      expect(fs.readFileSync(profile, 'utf8')).toContain(`export PATH="${path.join(dir, 'bun', 'bin')}:$PATH" # bun, set up by Golaam`);
      // Again: Bun is there, nothing fetched.
      expect(run(env, ['--skip-packages']).stdout).toContain(`Bun       ${bun}`);
      // Uninstall: Golaam's line goes, Bun's stays (Bun is a program of its own).
      expect(run(env, ['--uninstall']).status).toBe(0);
      expect(fs.readFileSync(profile, 'utf8')).toContain('# bun, set up by Golaam');
      expect(fs.readFileSync(profile, 'utf8')).not.toContain('# golaam-next');
      // A download that does not match its checksum is never used.
      fs.rmSync(path.join(dir, 'bun'), { recursive: true, force: true });
      fs.writeFileSync(path.join(at, 'SHASUMS256.txt'), TARGETS.map(n => `${'0'.repeat(64)}  ${n}.zip`).join('\n') + '\n');
      const bad = run(env, ['--skip-packages']);
      expect(bad.status).not.toBe(0);
      expect(bad.stderr).toContain('did not match its checksum');
      expect(fs.existsSync(bun)).toBe(false);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }, 120_000);

  // Launch night (2026-12-15), a real Mac: Bun 1.3.14 from bun.sh in ~/.bun/bin, "Unknown lockfile version".
  test.skipIf(win)('an older Bun: replaced by the version Golaam needs, checksum checked; a newer Bun: kept, nothing fetched', () => {
    const dir = temp('gn-install-oldbun-');
    try {
      const at = release(dir);
      const need = fs.readFileSync(path.join(GOLAAM, 'install.sh'), 'utf8').match(/^bun_version="([^"]+)"/m)[1];
      const bun = path.join(dir, 'bun', 'bin', 'bun');
      const bunSays = version => {
        fs.mkdirSync(path.dirname(bun), { recursive: true });
        fs.writeFileSync(bun, `#!/bin/sh\necho ${version}\n`);
        fs.chmodSync(bun, 0o755);
      };
      const env = { ...process.env, HOME: dir, SHELL: '/bin/zsh', GOLAAM_NEXT_INSTALL_BIN: path.join(dir, 'bin'), GOLAAM_NEXT_INSTALL_BUN: path.join(dir, 'bun'), GOLAAM_NEXT_BUN_DOWNLOAD: `file://${at}`, GOLAAM_NEXT_INSTALL_ELECTRON: path.join(dir, 'no-electron') };
      bunSays('1.3.14');
      const old = run(env, ['--skip-packages']);
      expect([old.status, old.status ? `${old.stdout}${old.stderr}` : '']).toEqual([0, '']);
      expect(old.stdout).toContain(`Bun 1.3.14 is older than Golaam needs (${need})`);
      expect(old.stdout).toContain('(checksum checked)');
      expect(spawnSync(bun, [], { encoding: 'utf8' }).stdout).toStartWith('fake bun-');
      // A newer Bun than Golaam's: used as it is.
      bunSays('9.0.0');
      const newer = run(env, ['--skip-packages']);
      expect(newer.status).toBe(0);
      expect(newer.stdout).toContain(`Bun       ${bun}`);
      expect(newer.stdout).not.toContain('fetching');
      expect(spawnSync(bun, ['--version'], { encoding: 'utf8' }).stdout.trim()).toBe('9.0.0');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }, 120_000);

  test.skipIf(process.platform !== 'darwin')('a Mac: "Golaam" in Applications, made from Electron\'s app, starting this checkout; uninstall removes only that one', () => {
    const dir = temp('gn-install-mac-');
    try {
      // A fake Electron package: path.txt and dist/Electron.app with the Info.plist Electron ships.
      const electron = path.join(dir, 'electron');
      const contents = path.join(electron, 'dist', 'Electron.app', 'Contents');
      fs.mkdirSync(path.join(contents, 'MacOS'), { recursive: true });
      fs.mkdirSync(path.join(contents, 'Resources'), { recursive: true });
      fs.writeFileSync(path.join(contents, 'MacOS', 'Electron'), '#!/bin/sh\n');
      fs.writeFileSync(path.join(contents, 'Info.plist'), '<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0"><dict><key>CFBundleName</key><string>Electron</string><key>CFBundleDisplayName</key><string>Electron</string><key>CFBundleIconFile</key><string>electron.icns</string><key>CFBundleExecutable</key><string>Electron</string></dict></plist>\n');
      fs.writeFileSync(path.join(electron, 'path.txt'), 'Electron.app/Contents/MacOS/Electron');
      const apps = path.join(dir, 'Applications');
      const env = { ...process.env, HOME: dir, SHELL: '/bin/zsh', GOLAAM_NEXT_INSTALL_BIN: path.join(dir, 'bin'), GOLAAM_NEXT_INSTALL_APPS: apps, GOLAAM_NEXT_INSTALL_ELECTRON: electron, GOLAAM_NEXT_INSTALL_BUN: fakeBun(dir) };
      const first = run(env, ['--skip-packages']);
      expect(first.status).toBe(0);
      const app = path.join(apps, 'Golaam.app');
      expect(first.stdout).toContain(`app       ${app}`);
      const plist = path.join(app, 'Contents', 'Info.plist');
      const read = key => spawnSync('plutil', ['-extract', key, 'raw', plist], { encoding: 'utf8' }).stdout.trim();
      expect([read('CFBundleName'), read('CFBundleDisplayName')]).toEqual(['Golaam', 'Golaam']);
      expect(fs.readFileSync(path.join(app, 'Contents', 'Resources', 'app', 'index.js'), 'utf8')).toBe(`require(${JSON.stringify(path.join(GOLAAM, 'app', 'main.cjs'))});\n`);
      expect(JSON.parse(fs.readFileSync(path.join(app, 'Contents', 'Resources', 'app', 'package.json'), 'utf8'))).toMatchObject({ productName: 'Golaam', main: 'index.js' });
      expect(fs.statSync(path.join(app, 'Contents', 'Resources', 'electron.icns')).size).toBeGreaterThan(1000);
      expect(run(env, ['--uninstall']).status).toBe(0);
      expect(fs.existsSync(app)).toBe(false);
      // An app called Golaam that this installer did not make is never replaced or removed.
      fs.mkdirSync(path.join(app, 'Contents'), { recursive: true });
      fs.writeFileSync(path.join(app, 'Contents', 'mine'), 'x');
      expect(run(env, ['--skip-packages']).stdout).toContain('was not made by this installer: left as it is');
      expect(run(env, ['--uninstall']).status).toBe(0);
      expect(fs.readFileSync(path.join(app, 'Contents', 'mine'), 'utf8')).toBe('x');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }, 120_000);

  test.skipIf(process.platform !== 'linux')('Linux: Golaam in the applications menu, starting the app; uninstall removes it', () => {
    const dir = temp('gn-install-linux-');
    try {
      const electron = path.join(dir, 'electron');
      fs.mkdirSync(path.join(electron, 'dist'), { recursive: true });
      fs.writeFileSync(path.join(electron, 'dist', 'electron'), '');
      fs.writeFileSync(path.join(electron, 'path.txt'), 'electron');
      const menu = path.join(dir, 'menu');
      const env = { ...process.env, HOME: dir, SHELL: '/bin/bash', GOLAAM_NEXT_INSTALL_BIN: path.join(dir, 'bin'), GOLAAM_NEXT_INSTALL_DESKTOP: menu, GOLAAM_NEXT_INSTALL_ELECTRON: electron, GOLAAM_NEXT_INSTALL_BUN: fakeBun(dir) };
      expect(run(env, ['--skip-packages']).status).toBe(0);
      const entry = fs.readFileSync(path.join(menu, 'golaam-next.desktop'), 'utf8');
      expect(entry).toContain('Name=Golaam');
      expect(entry).toContain(`Exec="${path.join(electron, 'dist', 'electron')}" "${path.join(GOLAAM, 'app', 'main.cjs')}"`);
      expect(entry).toContain(`Icon=${path.join(GOLAAM, 'web-ui', 'public', 'golaam-512.png')}`);
      expect(run(env, ['--uninstall']).status).toBe(0);
      expect(fs.existsSync(path.join(menu, 'golaam-next.desktop'))).toBe(false);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }, 60_000);

  // GitHub's fresh Windows (2026-11-06): install.ps1 started from a PowerShell 7 window said "Get-FileHash is
  // not recognized" (Windows PowerShell inherits 7's module folders). It hashes and unzips with .NET itself.
  test('install.ps1 needs no module PowerShell 7 can hide (Get-FileHash, Expand-Archive)', () => {
    const code = fs.readFileSync(path.join(GOLAAM, 'install.ps1'), 'utf8').split('\n').filter(l => !l.trim().startsWith('#'));
    expect(code.filter(l => /Get-FileHash|Expand-Archive/.test(l) && !/^\s*#|not Get-FileHash/.test(l))).toEqual([]);
    expect(code.join('\n')).toContain('[Security.Cryptography.SHA256]::Create()');
    expect(code.join('\n')).toContain('[IO.Compression.ZipFile]::ExtractToDirectory');
  });

  test('both installers name one Bun version', () => {
    const ps = /\$BunVersion = '([\d.]+)'/.exec(fs.readFileSync(path.join(GOLAAM, 'install.ps1'), 'utf8'))?.[1];
    const sh = /^bun_version="([\d.]+)"/m.exec(fs.readFileSync(path.join(GOLAAM, 'install.sh'), 'utf8'))?.[1];
    expect(ps).toBeTruthy();
    expect(sh).toBe(ps);
  });
});

// Break-it M15 (2026-10-30): on a Mac the README's steps ended in "command not found": ~/.local/bin is
// not on a Mac's PATH, and install.sh only printed a hint before "Done. Open a new terminal and run:
// golaam-next". Now it puts the folder on PATH for new terminals itself, as install.ps1 does on Windows:
// one marked line in the shell's own startup file, and --uninstall takes exactly that line out.
describe('install.sh puts golaam on PATH for new terminals (macOS, Linux)', () => {
  const run = (env, args) => spawnSync('sh', [path.join(GOLAAM, 'install.sh'), ...args], { env, encoding: 'utf8' });
  const plainPath = () => (process.env.PATH ?? '').split(path.delimiter).filter(p => !p.endsWith(`${path.sep}.local${path.sep}bin`)).join(path.delimiter);
  test.skipIf(win)('once, in the startup file; a new terminal finds it; uninstall puts the file back as it was', () => {
    const dir = temp('gn-install-path-');
    try {
      const bin = path.join(dir, 'bin');
      const profile = path.join(dir, '.zshrc');
      const mine = "alias ll='ls -l'\nexport EDITOR=vim";
      fs.writeFileSync(profile, mine);
      const env = { ...process.env, PATH: plainPath(), HOME: dir, SHELL: '/bin/zsh', GOLAAM_NEXT_INSTALL_BIN: bin, GOLAAM_NEXT_INSTALL_ELECTRON: path.join(dir, 'no-electron'), GOLAAM_NEXT_INSTALL_BUN: fakeBun(dir) };
      const first = run(env, ['--skip-packages']);
      expect(first.status).toBe(0);
      run(env, ['--skip-packages']);
      const line = `export PATH="${bin}:$PATH" # golaam-next`;
      expect(fs.readFileSync(profile, 'utf8')).toBe(`${mine}\n${line}\n`);
      expect(first.stdout).toContain(`PATH      ${bin}, for new terminals (${profile})`);
      expect(first.stdout).toContain('Done. Open a new terminal and run:   golaam\n');
      expect(first.stdout).toContain(`(In this terminal, until then:  ${path.join(bin, 'golaam')})`);
      // A new terminal: the startup file read, the command found.
      const found = spawnSync('sh', ['-c', `. "${profile}"; command -v golaam`], { env: { ...env, PATH: '/usr/bin:/bin' }, encoding: 'utf8' });
      expect(found.stdout.trim()).toBe(path.join(bin, 'golaam'));
      expect(run(env, ['--uninstall']).status).toBe(0);
      expect(fs.readFileSync(profile, 'utf8')).toBe(`${mine}\n`);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }, 60_000);

  test.skipIf(win)("each shell's own file; none written when the folder is already on PATH", () => {
    const dir = temp('gn-install-path-');
    try {
      const bin = path.join(dir, 'bin');
      const base = { ...process.env, HOME: dir, GOLAAM_NEXT_INSTALL_BIN: bin, GOLAAM_NEXT_INSTALL_ELECTRON: path.join(dir, 'no-electron'), GOLAAM_NEXT_INSTALL_BUN: fakeBun(dir) };
      expect(run({ ...base, PATH: `${bin}${path.delimiter}${plainPath()}`, SHELL: '/bin/zsh' }, ['--skip-packages']).status).toBe(0);
      expect(fs.existsSync(path.join(dir, '.zshrc'))).toBe(false);
      run({ ...base, PATH: plainPath(), SHELL: '/bin/zsh' }, ['--skip-packages']);
      expect(fs.readFileSync(path.join(dir, '.zshrc'), 'utf8')).toContain('# golaam-next');
      if (process.platform === 'linux') {
        run({ ...base, PATH: plainPath(), SHELL: '/bin/bash' }, ['--skip-packages']);
        expect(fs.readFileSync(path.join(dir, '.bashrc'), 'utf8')).toContain('# golaam-next');
      }
      // fish has its own way: said, nothing written.
      const fish = run({ ...base, PATH: plainPath(), SHELL: '/usr/bin/fish', GOLAAM_NEXT_INSTALL_BIN: path.join(dir, 'bin2') }, ['--skip-packages']);
      expect(fish.stdout).toContain(`fish_add_path ${path.join(dir, 'bin2')}`);
      // Uninstall takes the line out of every file it may be in.
      run({ ...base, PATH: plainPath(), SHELL: '/bin/sh' }, ['--uninstall']);
      for (const f of ['.zshrc', '.bashrc']) if (fs.existsSync(path.join(dir, f))) expect(fs.readFileSync(path.join(dir, f), 'utf8')).not.toContain('golaam-next');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }, 60_000);
});

// Break-it H6 (2026-10-30): every install left golaam/plugins/bun.lock changed (it said fflate "^0.8.3",
// package.json "0.8.3", and bun install rewrites the lock to match), so /update-golaam then refused: "1
// changed file". Each Golaam lockfile lists exactly what its package.json asks for.
describe("each Golaam lockfile matches its package.json, so installing changes nothing", () => {
  const folders = [];
  const walk = dir => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (e.name === 'node_modules' || e.name.startsWith('.')) continue;
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name === 'bun.lock') folders.push(dir);
    }
  };
  walk(GOLAAM);
  const lockOf = dir => JSON.parse(fs.readFileSync(path.join(dir, 'bun.lock'), 'utf8').replace(/,(\s*[}\]])/g, '$1'));
  for (const dir of folders) {
    test(path.relative(GOLAAM, dir).split(path.sep).join('/'), () => {
      const pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
      const root = lockOf(dir).workspaces[''];
      for (const kind of ['dependencies', 'devDependencies', 'optionalDependencies']) expect([kind, root[kind] ?? {}]).toEqual([kind, pkg[kind] ?? {}]);
    });
  }
});

// Break-it H6 (2026-10-30): git held run-golaam-next.sh as not executable (100644) and install.sh makes
// it executable, so on Mac and Linux git saw a changed file after every install and /update-golaam
// refused (its fix, "git checkout .", would undo the install). Git holds it executable.
test.skipIf(!fs.existsSync(path.join(GOLAAM, '..', '.git')))('git holds the launcher install.sh makes executable as executable', () => {
  const ls = execFileSync('git', ['ls-files', '-s', 'run-golaam-next.sh'], { cwd: GOLAAM, encoding: 'utf8' });
  expect(ls.split(/\s+/)[0]).toBe('100755');
  expect(fs.readFileSync(path.join(GOLAAM, 'install.sh'), 'utf8')).toContain('chmod +x "$launcher"');
  expect(fs.readFileSync(path.join(GOLAAM, 'install.sh'), 'utf8')).toContain('launcher="$golaam_dir/run-golaam-next.sh"');
});

// Break-it C1 (2026-10-30): with an older Node first on PATH (20, or 22 before 22.18) Golaam did not start:
// both launchers picked node over bun, and node cannot load the .ts files server.js imports. The server
// runs on bun, the runtime golaam-next needs anyway and every test runs on. Fake node and bun here only
// write down that they were run.
describe('the launcher runs the server on bun, even with a node on PATH', () => {
  const fakes = dir => {
    for (const name of ['node', 'bun']) {
      const file = path.join(dir, win ? `${name}.cmd` : name);
      const said = path.join(dir, 'ran.txt').split('\\').join('/');
      fs.writeFileSync(file, win ? `@echo off\r\necho ${name}>> "${said}"\r\n` : `#!/bin/sh\necho ${name} >> "${said}"\n`);
      if (!win) fs.chmodSync(file, 0o755);
    }
    return path.join(dir, 'ran.txt');
  };

  test.skipIf(win)('run-golaam-next.sh (macOS, Linux)', () => {
    const dir = temp('gn-runtime-');
    try {
      const ran = fakes(dir);
      const env = { ...process.env, PATH: `${dir}:/usr/bin:/bin`, PORT: '39001' };
      const r = spawnSync('sh', [path.join(GOLAAM, 'run-golaam-next.sh')], { env, encoding: 'utf8' });
      expect(r.status).toBe(0);
      expect(fs.readFileSync(ran, 'utf8').trim()).toBe('bun');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  test.skipIf(!win)('run-golaam-next.ps1 serve (Windows)', () => {
    const dir = temp('gn-runtime-');
    try {
      const ran = fakes(dir);
      const key = Object.keys(process.env).find(k => k.toUpperCase() === 'PATH') ?? 'PATH';
      const env = { ...process.env, [key]: `${dir}${path.delimiter}${process.env[key] ?? ''}`, PORT: '39001' };
      const r = spawnSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(GOLAAM, 'run-golaam-next.ps1'), 'serve'], { env, encoding: 'utf8', windowsHide: true, timeout: 60_000 });
      expect(r.status).toBe(0);
      expect(fs.readFileSync(ran, 'utf8').trim()).toBe('bun');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }, 60_000);
});

describe('the launcher', () => {
  // Board "The command becomes golaam": the terminal's exit screen says how to carry on (Continue: golaam -s …),
  // with golaam-next where another program has golaam.
  test.skipIf(!win)('names golaam as the command to type, or golaam-next where another program has golaam', () => {
    const dir = temp('gn-launch-cmd-');
    try {
      const ask = () => spawnSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', `. '${path.join(GOLAAM, 'golaam-common.ps1')}'; Get-GolaamCommand`], { env: { ...process.env, GOLAAM_NEXT_INSTALL_BIN: dir, GOLAAM_NEXT_HOME: dir }, encoding: 'utf8', windowsHide: true }).stdout.trim();
      expect(ask()).toBe('golaam');
      fs.writeFileSync(path.join(dir, 'golaam.cmd'), `@echo off\r\npowershell.exe -NoProfile -ExecutionPolicy Bypass -File "${path.join(GOLAAM, 'run-golaam-next.ps1')}" %*\r\n`);
      expect(ask()).toBe('golaam');
      fs.writeFileSync(path.join(dir, 'golaam.cmd'), '@echo off\r\npowershell.exe -File "C:\\Old\\Golaam-Code\\run-golaam.ps1" %*\r\n');
      expect(ask()).toBe('golaam-next');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }, 60_000);

  test.skipIf(!win)('plain golaam-next opens the Golaam terminal (open-terminal.ps1): with nothing running it starts Golaam first', () => {
    const home = temp('gn-launch-term-');
    try {
      const r = spawnSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(GOLAAM, 'run-golaam-next.ps1'), '-DryRun'], { env: { ...process.env, GOLAAM_NEXT_HOME: home }, encoding: 'utf8', windowsHide: true, timeout: 60_000 });
      expect(r.stdout.trim()).toBe('START golaam in the background');
    } finally {
      fs.rmSync(home, { recursive: true, force: true });
    }
  }, 60_000);

  test.skipIf(!win)('run-golaam-next.ps1 serve starts the web server, which prints where to open it', async () => {
    const home = temp('gn-launch-');
    const env = {};
    for (const [k, v] of Object.entries(process.env)) if (!/_API_KEY$|_TOKEN$|^GOLAAM_|^OPENCODE_|^CLAUDE_|^ANTHROPIC_/.test(k)) env[k] = v;
    const port = String(39000 + Math.floor(Math.random() * 900));
    Object.assign(env, { GOLAAM_NEXT_HOME: path.join(home, 'golaam'), PORT: port, GOLAAM_WEB_TOKEN: 'launch-test', GOLAAM_WEB_NO_ENGINE: '1', USERPROFILE: home, HOME: home });
    const child = spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(GOLAAM, 'run-golaam-next.ps1'), 'serve'], { env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    let out = '';
    child.stdout.on('data', d => (out += d));
    child.stderr.on('data', d => (out += d));
    try {
      for (let i = 0; i < 150 && !/ready at/.test(out) && child.exitCode === null; i++) await new Promise(r => setTimeout(r, 100));
      expect(out).toContain(`Golaam: starting on http://localhost:${port}`);
      // Security L2: the key stays out of a log (it is printed only to a terminal someone is reading).
      expect(out).toContain(`ready at http://127.0.0.1:${port}/`);
      expect(out).not.toContain('token=launch-test');
    } finally {
      // The whole tree: powershell and the server it started.
      try { execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' }); } catch { /* already gone */ }
      await new Promise(r => setTimeout(r, 500));
      fs.rmSync(home, { recursive: true, force: true });
    }
  }, 60_000);
});
