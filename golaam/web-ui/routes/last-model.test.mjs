import { afterAll, expect, test } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readLastModel, recordLastModel } from './last-model.mjs';

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'gn-last-'));
afterAll(() => fs.rmSync(home, { recursive: true, force: true }));

test('the model a chat last used is kept for work that runs with nobody there', () => {
  expect(readLastModel(home)).toBeNull();
  recordLastModel(home, 'claude-plan', 'claude-opus-5-5');
  expect(readLastModel(home)).toEqual({ provider: 'claude-plan', model: 'claude-opus-5-5' });
  recordLastModel(home, '', 'x');
  recordLastModel(home, 'nvidia', undefined);
  expect(readLastModel(home)).toEqual({ provider: 'claude-plan', model: 'claude-opus-5-5' });
  fs.writeFileSync(path.join(home, 'activity', 'last-model.json'), 'not json');
  expect(readLastModel(home)).toBeNull();
});
