import { expect, test } from 'bun:test';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

// The app's own files are run only by Electron, so no other test loads them: a slip in one
// (2026-11-04, a lost backslash in main.cjs) stopped the app from starting at all, and a check
// quietly tested Golaam's other browser road instead. Each must at least parse; not run here.
test('every file of the app parses', () => {
  const broken = [];
  for (const name of fs.readdirSync(import.meta.dir).filter(n => n.endsWith('.cjs'))) {
    const source = fs.readFileSync(path.join(import.meta.dir, name), 'utf8');
    try {
      new vm.Script(`(function (exports, require, module, __filename, __dirname) {\n${source}\n})`, { filename: name });
    } catch (error) {
      broken.push(`${name}: ${error.message}`);
    }
  }
  expect(broken).toEqual([]);
});

// Security review H3: Electron says yes to every permission unless the app says otherwise, so the app
// answers every ask and every check, on the browser's session and on its own window's, with rules.permissionFor.
test('the app answers every permission a page asks for, on both of its sessions', () => {
  const main = fs.readFileSync(path.join(import.meta.dir, 'main.cjs'), 'utf8');
  for (const session of ['browserSession', 'session.defaultSession']) {
    expect(main).toContain(`rules.guardPermissions(${session}, golaamOrigin)`);
  }
  // The handlers themselves live in rules.cjs (tested there with a stand-in session, measured in a real
  // Electron by checks/permissions-probe.cjs); main.cjs installs no other.
  expect(main).not.toMatch(/setPermission(Request|Check)Handler/);
});

// Electron 42.3.3 (OpenCode desktop's version, taken on 2026-11-05) had ~14 published holes by
// 2026-12-11: windows escaping their sandbox, cross-origin file reads, a poisoned preload cache,
// trust in compromised eMudhra certificates (fixed by 42.11.16). The app stays on the 42 line past
// them, and the Mac checks install the same Electron the app does.
test("the app's Electron is past its known security fixes, and the Mac checks run the same one", () => {
  const version = JSON.parse(fs.readFileSync(path.join(import.meta.dir, 'package.json'), 'utf8')).dependencies.electron;
  const [major, minor, patch] = version.split('.').map(Number);
  expect(major).toBe(42);
  expect(minor * 1000 + patch).toBeGreaterThanOrEqual(11 * 1000 + 16);
  for (const workflow of ['golaam-app-mac.yml', 'golaam-mac.yml']) {
    const text = fs.readFileSync(path.join(import.meta.dir, '..', '..', '.github', 'workflows', workflow), 'utf8');
    expect(text.match(/electron@[\d.]+/g)).toEqual([`electron@${version}`]);
  }
});
