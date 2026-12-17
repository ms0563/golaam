// ─────────────────────────────────────────────────────────────────────────────
// Golaam's Delegate and Schedule tools, for OpenCode
// ─────────────────────────────────────────────────────────────────────────────
// Work that outlasts a chat: Delegate hands a long task to the background,
// Schedule sets up a task on a timetable or a page watched for a change. The
// work itself is golaam/src/services/activity/tools.ts (the old Golaam's
// tools, tested there); this only gives it what OpenCode knows:
//   the chat's folder         context.directory
//   the chat's own model      web-ui/routes/last-model.mjs, noted by the engine
//                             at each turn for this session
//   the chat to tell later    context.sessionID (web-ui/routes/reports.mjs)
// Loaded by the engine's config with Golaam's home (routes/opencode.mjs
// golaamPlugins). Inside a background task it is not offered (a task handing
// off more would multiply work nobody asked for); a phone chat is a chat.
// ─────────────────────────────────────────────────────────────────────────────
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { canDelegate, delegateAction, DELEGATE_DESCRIPTION, scheduleAction, SCHEDULE_ACTIONS, SCHEDULE_DESCRIPTION, SCHEDULE_FIELDS } from '../src/services/activity/tools.ts';
import { ensureRunner } from '../src/services/activity/runner.ts';
import { readSessionModel } from '../web-ui/routes/last-model.mjs';
import { createBotStore } from '../bots/store.mjs';

const golaamDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/**
 * Where the work goes: the chat's folder, its own model, and the chat itself.
 * Work a bot hands off or schedules from its chat is the bot's: it runs as
 * that bot (GOLAAM_TASK_BOT, web-ui/task-run.mjs; Hermes' Routines).
 */
export function whereFor(context, home, env = process.env) {
  const model = readSessionModel(home, context.sessionID);
  const bot = home ? createBotStore({ home }).ownerOf(context.sessionID)?.bot : null;
  return {
    cwd: context.directory,
    runsOn: {
      ...(model ? { GOLAAM_ENGINE_PROVIDER: model.provider, ...(model.model ? { GOLAAM_ENGINE_MODEL: model.model } : {}) } : {}),
      ...(bot ? { GOLAAM_TASK_BOT: bot } : {}),
    },
    origin: { sessionId: context.sessionID, ...(env.GOLAAM_TASK_CONVERSATION === 'telegram' ? { channel: 'telegram' } : {}) },
    startRunner: () => { ensureRunner(golaamDir); },
  };
}

export default {
  id: 'golaam-background',
  async server(_input, options = {}) {
    const home = options.home ?? process.env.GOLAAM_CONFIG_DIR;
    if (!canDelegate()) return {};
    return {
      tool: {
        Delegate: {
          description: DELEGATE_DESCRIPTION,
          args: {
            title: z.string().describe('A few words naming the task, shown to the user in Activity'),
            instructions: z.string().describe('Everything the background task needs to do the work; it does not see this conversation'),
          },
          execute: async (args, context) => delegateAction(args, whereFor(context, home)).message,
        },
        Schedule: {
          description: SCHEDULE_DESCRIPTION,
          args: {
            action: z.enum([...SCHEDULE_ACTIONS]),
            title: z.string().optional().describe(SCHEDULE_FIELDS.title),
            cron: z.string().optional().describe(SCHEDULE_FIELDS.cron),
            once: z.boolean().optional().describe(SCHEDULE_FIELDS.once),
            instructions: z.string().optional().describe(SCHEDULE_FIELDS.instructions),
            if_missed: z.enum(['once', 'skip']).optional().describe(SCHEDULE_FIELDS.if_missed),
            url: z.string().optional().describe(SCHEDULE_FIELDS.url),
            look_for: z.enum(['change', 'contains', 'price_below']).optional().describe(SCHEDULE_FIELDS.look_for),
            value: z.string().optional().describe(SCHEDULE_FIELDS.value),
            every_minutes: z.number().optional().describe(SCHEDULE_FIELDS.every_minutes),
            kind: z.string().optional().describe(SCHEDULE_FIELDS.kind),
            waiting_on: z.string().optional().describe(SCHEDULE_FIELDS.waiting_on),
            steps: z.array(z.object({ text: z.string(), by: z.string().optional() })).optional().describe(SCHEDULE_FIELDS.steps),
            job: z.string().optional().describe(SCHEDULE_FIELDS.job),
            id: z.string().optional().describe(SCHEDULE_FIELDS.id),
          },
          execute: async (args, context) => scheduleAction(args, whereFor(context, home)).message,
        },
      },
    };
  },
};
