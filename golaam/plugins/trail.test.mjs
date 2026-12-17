import { afterEach, beforeEach, expect, test } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readTrail } from '../src/services/activity/trail.ts';
import trailPlugin from './trail.mjs';

// Board "What Golaam did while you were away" (5.1, W1a): only a run nobody watches keeps a list.
let task;
let work;
beforeEach(() => {
  task = mkdtempSync(join(tmpdir(), 'gn-trailp-task-'));
  work = mkdtempSync(join(tmpdir(), 'gn-trailp-work-'));
});
afterEach(() => {
  rmSync(task, { recursive: true, force: true });
  rmSync(work, { recursive: true, force: true });
});

test('a background run nobody watches: each change it makes is listed, with a copy of before', async () => {
  const hooks = await trailPlugin.server({ directory: work }, { home: work, env: { GOLAAM_TASK_DIR: task } });
  writeFileSync(join(work, 'a.txt'), 'before');
  await hooks['tool.execute.before']({ tool: 'edit', sessionID: 's', callID: 'c1' }, { args: { filePath: 'a.txt' } });
  writeFileSync(join(work, 'a.txt'), 'after');
  await hooks['tool.execute.after']({ tool: 'edit', sessionID: 's', callID: 'c1', args: { filePath: 'a.txt' } }, { output: 'Edited.' });
  await hooks['tool.execute.after']({ tool: 'bash', sessionID: 's', callID: 'c2', args: { command: 'ls' } }, { output: '' });
  expect(readTrail(task).map(r => [r.kind, r.undo])).toEqual([['file-changed', 'can'], ['command', 'never']]);
});

test('a chat you are in, and a phone chat, keep no list (no hooks at all)', async () => {
  expect(await trailPlugin.server({ directory: work }, { home: work, env: {} })).toEqual({});
  expect(await trailPlugin.server({ directory: work }, { home: work, env: { GOLAAM_TASK_DIR: task, GOLAAM_TASK_CONVERSATION: 'telegram' } })).toEqual({});
});

test('a failing step lists nothing and never stops the run', async () => {
  const hooks = await trailPlugin.server({ directory: work }, { home: work, env: { GOLAAM_TASK_DIR: join(task, 'gone', 'x') } });
  await hooks['tool.execute.after']({ tool: 'bash', sessionID: 's', callID: 'c', args: { command: 'ls' } }, { output: '' });
  expect(readTrail(task)).toEqual([]);
});
