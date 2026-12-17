import { afterEach, beforeEach, expect, test } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import plugin, { METER_FILE, measureSystem, readMeter } from './context-meter.mjs';

let home;
beforeEach(() => { home = fs.mkdtempSync(path.join(os.tmpdir(), 'gn-meter-')); });
afterEach(() => fs.rmSync(home, { recursive: true, force: true }));

const transform = async (hooks, input, system) => {
  const output = { system: [...system] };
  await hooks['experimental.chat.system.transform'](input, output);
  return output.system;
};

test('what a chat was sent: the instructions and the memory, in characters, apart', () => {
  const memory = '<golaam-memory>\nThe user likes short answers.\n</golaam-memory>\nThis is what Golaam remembers.';
  expect(measureSystem(['You are Golaam.', 'Working directory: C:\\x', memory])).toEqual({ instructions: 'You are Golaam.'.length + 'Working directory: C:\\x'.length, memory: memory.length });
  expect(measureSystem([])).toEqual({ instructions: 0, memory: 0 });
});

test('kept per chat in <home>/context-meter.json, read back by the server; the instructions are not changed', async () => {
  const hooks = await plugin.server({}, { home });
  const system = ['You are Golaam.', '<golaam-memory>\nx\n</golaam-memory>'];
  expect(await transform(hooks, { sessionID: 'ses_a' }, system)).toEqual(system);
  const kept = readMeter(home, 'ses_a');
  expect(kept).toMatchObject({ instructions: 15, memory: system[1].length });
  expect(typeof kept.at).toBe('number');
  expect(path.basename(METER_FILE)).toBe('context-meter.json');
  expect(readMeter(home, 'ses_unknown')).toBeUndefined();
});

test("not when no chat asks (a new agent's profile), and only the newest 100 chats are kept", async () => {
  const hooks = await plugin.server({}, { home });
  await transform(hooks, { model: {} }, ['You are Golaam.']);
  expect(fs.existsSync(path.join(home, 'context-meter.json'))).toBe(false);
  for (let i = 0; i < 105; i++) await transform(hooks, { sessionID: `ses_${i}` }, ['x']);
  const all = JSON.parse(fs.readFileSync(path.join(home, 'context-meter.json'), 'utf8'));
  expect(Object.keys(all)).toHaveLength(100);
  expect(all.ses_104).toBeDefined();
  expect(all.ses_0).toBeUndefined();
});

test('no home: it measures nothing and never fails a chat', async () => {
  expect(await plugin.server({}, {})).toEqual({});
  const hooks = await plugin.server({}, { home: path.join(home, 'missing', 'deeper') });
  expect(await transform(hooks, { sessionID: 'ses_a' }, ['x'])).toEqual(['x']);
});
