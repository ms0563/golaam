import { afterAll, expect, test } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import plugin, { whereFor } from './background.mjs';
import { recordLastModel, recordSessionModel } from '../web-ui/routes/last-model.mjs';

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'gn-bg-'));
afterAll(() => fs.rmSync(home, { recursive: true, force: true }));

test("work goes to the chat's folder, on the chat's own model, told back to that chat", () => {
  recordLastModel(home, 'nvidia', 'nemotron');
  recordSessionModel(home, 'ses_a', 'claude-plan', 'claude-opus-5-5');
  const where = whereFor({ sessionID: 'ses_a', directory: 'C:/work' }, home, {});
  expect(where).toMatchObject({ cwd: 'C:/work', runsOn: { GOLAAM_ENGINE_PROVIDER: 'claude-plan', GOLAAM_ENGINE_MODEL: 'claude-opus-5-5' }, origin: { sessionId: 'ses_a' } });
  // A chat not noted yet: the model last chatted with.
  expect(whereFor({ sessionID: 'ses_new', directory: 'C:/work' }, home, {}).runsOn).toEqual({ GOLAAM_ENGINE_PROVIDER: 'nvidia', GOLAAM_ENGINE_MODEL: 'nemotron' });
  // From a phone chat, the work is the phone's too.
  expect(whereFor({ sessionID: 'ses_a', directory: 'C:/w' }, home, { GOLAAM_TASK_CONVERSATION: 'telegram' }).origin).toEqual({ sessionId: 'ses_a', channel: 'telegram' });
});

test('offered in a chat; not inside a background task', async () => {
  const saved = { ...process.env };
  try {
    delete process.env.GOLAAM_TASK_DIR;
    expect(Object.keys((await plugin.server({}, { home })).tool)).toEqual(['Delegate', 'Schedule']);
    process.env.GOLAAM_TASK_DIR = 'C:/task';
    expect(await plugin.server({}, { home })).toEqual({});
    process.env.GOLAAM_TASK_CONVERSATION = 'telegram';
    expect(Object.keys((await plugin.server({}, { home })).tool)).toEqual(['Delegate', 'Schedule']);
  } finally {
    for (const k of ['GOLAAM_TASK_DIR', 'GOLAAM_TASK_CONVERSATION']) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
  }
});

test("work a bot hands off or schedules from its own chat runs as that bot", async () => {
  const { createBotStore } = await import('../bots/store.mjs');
  await createBotStore({ home }).recordSession('ses_reya', { bot: 'reya' });
  recordSessionModel(home, 'ses_reya', 'google', 'gemini');
  expect(whereFor({ sessionID: 'ses_reya', directory: 'C:/work' }, home, {}).runsOn).toEqual({ GOLAAM_ENGINE_PROVIDER: 'google', GOLAAM_ENGINE_MODEL: 'gemini', GOLAAM_TASK_BOT: 'reya' });
  expect(whereFor({ sessionID: 'ses_a', directory: 'C:/work' }, home, {}).runsOn.GOLAAM_TASK_BOT).toBeUndefined();
});

// Board "One Golaam", step 2: the Schedule tool's two schemas (this plugin's, and Claude on the plan's own
// tool server) are built from one list of actions and field words, so they can never drift apart.
import { readFileSync } from 'node:fs';
test('the Schedule tool says the same to every model: one list of actions and fields', () => {
  for (const file of ['./background.mjs', '../providers/claude-plan/index.mjs']) {
    const src = readFileSync(new URL(file, import.meta.url), 'utf8');
    expect(src).toContain('action: z.enum([...SCHEDULE_ACTIONS])');
    for (const f of ['title', 'cron', 'instructions', 'if_missed', 'url', 'look_for', 'value', 'every_minutes', 'kind', 'waiting_on', 'steps', 'job', 'id']) expect(src).toContain(`.describe(SCHEDULE_FIELDS.${f})`);
  }
});
