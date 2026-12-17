import { describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';

// The libraries that start programs for Golaam, held past their security fixes.
// cross-spawn starts every program OpenCode's engine runs (packages/core cross-spawn-spawner.ts,
// opencode util/process.ts) and the MCP SDK's servers. Before 7.1.1, on Windows, an argument passed
// to a batch file (npm.cmd, a tool's .cmd shim, any .bat) could break out of its quotes and run a
// command of its own (GHSA-ghv9-86vm-4v8m, GHSA-w3gc-668g-rf8f, GHSA-m6qr-m48x-3xhh).
const REPO = path.resolve(import.meta.dir, '..', '..');
const COPIES = {
  "OpenCode's engine": 'packages/core',
  "OpenCode's terminal": 'packages/opencode',
  "Golaam's own (the MCP SDK)": 'golaam/src/node_modules/@modelcontextprotocol/sdk',
  'Claude on the plan (the MCP SDK)': 'golaam/providers/claude-plan/node_modules/@modelcontextprotocol/sdk',
};

function crossSpawn(anchor) {
  const req = createRequire(path.join(REPO, anchor, 'package.json'));
  const main = req.resolve('cross-spawn');
  const version = JSON.parse(fs.readFileSync(path.join(path.dirname(main), 'package.json'), 'utf8')).version;
  return { spawn: req('cross-spawn'), version };
}

const atLeast = (v, min) => {
  const a = v.split('.').map(Number), b = min.split('.').map(Number);
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i];
  return true;
};

describe('cross-spawn, which starts programs', () => {
  for (const [who, anchor] of Object.entries(COPIES)) {
    test(`${who}: 7.1.1 or newer`, () => {
      expect(atLeast(crossSpawn(anchor).version, '7.1.1')).toBe(true);
    });

    test.skipIf(process.platform !== 'win32')(`${who}: an argument to a batch file stays an argument (Windows)`, () => {
      const { spawn } = crossSpawn(anchor);
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gn-spawn-'));
      try {
        fs.writeFileSync(path.join(dir, 'pass-on.bat'), '@echo off\r\necho %*\r\n');
        spawn.sync(path.join(dir, 'pass-on.bat'), ['" & echo x> broke-out.txt & "'], { cwd: dir, encoding: 'utf8' });
        expect(fs.existsSync(path.join(dir, 'broke-out.txt'))).toBe(false);
      } finally {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    });
  }
});
