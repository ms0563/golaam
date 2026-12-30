import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createStartEntry } = require('./start-entry.cjs');
const rules = require('./rules.cjs');

// The user, 2026-12-30: "When I search for Golaam, it shows Electron apps logo", in the public 0.1 too. Electron writes
// its own Start entry whenever its notifications part is made; the clean-up came only at two moments it guessed.
// A made-up Start folder; a shortcut here is a small JSON file. Nothing of the real Start menu is read or written.
let dir;
let kept;
const exe = () => path.join(dir, 'electron.exe');
const write = (name, link) => fs.writeFileSync(path.join(dir, name), JSON.stringify(link));
const read = name => JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8'));
const shell = {
  readShortcutLink: file => JSON.parse(fs.readFileSync(file, 'utf8')),
  writeShortcutLink: (file, _how, more) => { fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, 'utf8')), ...more })); return true; },
};
const electrons = () => write('Electron.lnk', { target: exe(), appUserModelId: rules.APP_ID });
const there = name => fs.existsSync(path.join(dir, name));
const until = async check => { for (let i = 0; i < 100 && !check(); i++) await Bun.sleep(30); return check(); };
const make = more => (kept = createStartEntry({ dir, execPath: exe(), shell, wait: 40, ...more }));

beforeEach(() => {
  dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'gn-start-')));
  fs.writeFileSync(exe(), '');
  write('Golaam.lnk', { target: exe() });
});
afterEach(() => { kept?.stop(); kept = null; fs.rmSync(dir, { recursive: true, force: true }); });

describe('Start lists Golaam, not "Electron" (Windows)', () => {
  test("Electron's entry goes whenever it appears, not only at the start, and as often as it comes", async () => {
    electrons();
    make().keep();
    expect(there('Electron.lnk')).toBe(false);
    for (let i = 0; i < 3; i++) {
      electrons();
      expect(await until(() => !there('Electron.lnk'))).toBe(true);
    }
    expect(read('Golaam.lnk')).toMatchObject({ target: exe(), appUserModelId: rules.APP_ID, toastActivatorClsid: rules.TOAST_CLSID });
  });

  test('one still being written, or held for a moment by another program, is taken the next time', async () => {
    make().keep();
    fs.writeFileSync(path.join(dir, 'Electron.lnk'), '{"target":');
    await Bun.sleep(80);
    electrons();
    expect(await until(() => !there('Electron.lnk'))).toBe(true);
    let held = 2;
    const said = [];
    kept.stop();
    make({ log: line => said.push(line), shell: { ...shell, readShortcutLink: file => { if (/electron/i.test(file) && held-- > 0) throw new Error('EBUSY'); return shell.readShortcutLink(file); } } }).keep();
    electrons();
    expect(await until(() => !there('Electron.lnk'))).toBe(true);
    expect(said).toEqual(["Start: gave none Golaam's id; removed Electron.lnk"]);
  });

  test("another Electron app's entry, and Golaam's only one, stay", async () => {
    write('Electron.lnk', { target: 'C:\\Other\\electron.exe' });
    make().keep();
    write('Electron.lnk', { target: 'C:\\Other\\electron.exe', again: true });
    await Bun.sleep(200);
    expect(read('Electron.lnk').again).toBe(true);
    kept.stop();
    fs.rmSync(path.join(dir, 'Golaam.lnk'));
    electrons();
    make().keep();
    await Bun.sleep(200);
    expect(there('Electron.lnk')).toBe(true);
  });

  test('Golaam closes: one last look, then no more watching', async () => {
    make().keep();
    electrons();
    kept.stop();
    expect(there('Electron.lnk')).toBe(false);
    electrons();
    await Bun.sleep(200);
    expect(there('Electron.lnk')).toBe(true);
  });

  test('Windows will not watch the folder, or stops watching it: looked at now and then instead', async () => {
    const { EventEmitter } = require('node:events');
    make({ every: 60, watch: () => { throw new Error('EPERM'); } }).keep();
    electrons();
    expect(await until(() => !there('Electron.lnk'))).toBe(true);
    kept.stop();
    const watching = Object.assign(new EventEmitter(), { close() {} });
    make({ every: 60, watch: () => watching }).keep();
    watching.emit('error', new Error('EPERM'));
    electrons();
    expect(await until(() => !there('Electron.lnk'))).toBe(true);
    kept.stop();
    electrons();
    await Bun.sleep(200);
    expect(there('Electron.lnk')).toBe(true);
  });

  test('no Start folder at all: said, and nothing breaks', () => {
    const said = [];
    make({ dir: path.join(dir, 'none'), log: line => said.push(line) }).keep();
    expect(said.some(line => line.startsWith('Start is not watched'))).toBe(true);
  });
});

describe('the app', () => {
  const main = fs.readFileSync(path.join(import.meta.dir, 'main.cjs'), 'utf8');

  test("on Windows it never asks Electron whether it can notify: the asking alone writes Electron's entry", () => {
    const asked = [];
    expect(rules.canTell('win32', () => { asked.push(1); return false; })).toBe(true);
    expect(asked).toEqual([]);
    expect(rules.canTell('darwin', () => false)).toBe(false);
    expect(rules.canTell('linux', () => true)).toBe(true);
    expect(main.match(/Notification\.isSupported\(\)/g)).toHaveLength(1);
    expect(main).toContain('rules.canTell(process.platform, () => Notification.isSupported())');
  });

  test('it keeps Start tidy from its start to its end, on Windows only', () => {
    expect(main).toMatch(/const startEntry = process\.platform === 'win32' \?/);
    expect(main).toMatch(/app\.whenReady\(\)\.then\(async \(\) => \{\s*startEntry\?\.keep\(\);/);
    expect(main).toMatch(/app\.on\('will-quit', \(\) => \{[^\n]*startEntry\?\.stop\(\);/);
  });
});
