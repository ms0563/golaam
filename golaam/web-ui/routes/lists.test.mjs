import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createLists, engineModels } from './lists.mjs';

// The CLI's list scripts are stand-ins in a throwaway folder: each writes one
// line to calls.log when it runs, so a test can tell a cached answer from a
// fresh spawn. TEMP and TMP point into the throwaway folder too, so the
// command catalogue's disk cache is never the real one.
const SCRIPT = (name, body) => `
import { appendFileSync, existsSync } from 'node:fs';
appendFileSync(new URL('./calls.log', import.meta.url), ${JSON.stringify(name)} + ' ' + process.argv.slice(2).join(' ') + '\\n');
const flag = f => existsSync(new URL('./' + f, import.meta.url));
const arg = process.argv[2];
${body}
`;
const SCRIPTS = {
  'list-setup.mjs': SCRIPT('setup', `
process.stdout.write(JSON.stringify(flag('setup-empty') ? { ready: false, checks: [] } : { ready: true, checks: [{ id: 'bun', ok: true }] }));`),
};

let dir;
let scripts;
let project;
let saved;

const calls = kind => (existsSync(join(scripts, 'calls.log')) ? readFileSync(join(scripts, 'calls.log'), 'utf8') : '')
  .split('\n').filter(l => l.startsWith(`${kind} `));
const lists = () => createLists({ dirname: scripts, projectRoot: project });

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'golaam-lists-'));
  scripts = join(dir, 'web-ui');
  project = join(dir, 'project');
  mkdirSync(scripts, { recursive: true });
  for (const [name, source] of Object.entries(SCRIPTS)) writeFileSync(join(scripts, name), source);
  mkdirSync(join(project, 'src', 'commands'), { recursive: true });
  writeFileSync(join(project, 'src', 'commands', 'studio.ts'), 'export {}');
  saved = { TEMP: process.env.TEMP, TMP: process.env.TMP, TMPDIR: process.env.TMPDIR };
  process.env.TEMP = process.env.TMP = process.env.TMPDIR = join(dir, 'tmp');
  mkdirSync(join(dir, 'tmp'));
});
afterEach(() => {
  for (const [k, v] of Object.entries(saved)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  rmSync(dir, { recursive: true, force: true });
});

describe('models', () => {
  test("a provider's models are OpenCode's own list, in the old lister's shape", async () => {
    const engine = { providers: async () => [{ id: 'nvidia', name: 'NVIDIA', models: ['a', 'b'], default: 'b' }] };
    expect(await engineModels(engine)('nvidia')).toEqual({ models: ['a', 'b'], fallbackModels: ['a', 'b'], active: 'b', note: null });
    expect(await engineModels(engine)('gone')).toEqual({ models: [], fallbackModels: [], active: null, note: 'not connected' });
    expect(await engineModels({ providers: async () => { throw new Error('down'); } })('nvidia')).toMatchObject({ models: [], note: 'not connected' });
  });

  test('a changed key forgets the setup checks', async () => {
    const api = lists();
    await api.readSetupChecks();
    api.forgetKeyCaches();
    await api.readSetupChecks();
    expect(calls('setup')).toHaveLength(2);
  });
});

describe('setup checks and plan usage', () => {
  test('setup checks are kept only when they are a real answer', async () => {
    writeFileSync(join(scripts, 'setup-empty'), '');
    const api = lists();
    expect(await api.readSetupChecks()).toEqual({ ready: false, checks: [] });
    rmSync(join(scripts, 'setup-empty'));
    expect((await api.readSetupChecks()).checks).toHaveLength(1);
    await api.readSetupChecks();
    expect(calls('setup')).toHaveLength(2);
  });

});
