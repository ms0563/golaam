// ─────────────────────────────────────────────────────────────────────────────
// What a run nobody watches did (board "What Golaam did while you were away")
// ─────────────────────────────────────────────────────────────────────────────
// Only in a background run nobody watches (W1a: a task's worker, not a phone
// chat): before a step writes, edits or patches a file, a copy of how it was;
// after each step that changed something, a line in the task's list
// (src/services/activity/trail.ts). OpenCode's own hooks, tool.execute.before
// and after. A step is never stopped by this: anything that goes wrong here is
// left out of the list, nothing more.
// ─────────────────────────────────────────────────────────────────────────────
import { createBotStore } from '../bots/store.mjs';
import { afterTool, beforeTool } from '../src/services/activity/trail.ts';

export default {
  id: 'golaam-trail',
  async server(input, options = {}) {
    const env = options.env ?? process.env;
    const task = env.GOLAAM_TASK_DIR;
    // A chat you are in shows each step already; a phone chat is you talking (W1a).
    if (!task || env.GOLAAM_TASK_CONVERSATION) return {};
    const home = options.home ?? env.GOLAAM_CONFIG_DIR;
    const directory = input?.directory ?? process.cwd();
    // Whose memory a session uses (as golaam/plugins/memory.mjs memoryFor): its bot's, or Golaam's own.
    const memoryHome = sessionID => {
      try {
        const bots = createBotStore({ home });
        const owner = bots.ownerOf(sessionID);
        return owner ? bots.memoryHome(owner.bot) : home;
      } catch {
        return home;
      }
    };
    return {
      'tool.execute.before': async (hook, output) => {
        try { beforeTool(task, hook.callID, hook.tool, output?.args ?? {}, directory); } catch { /* listed without its copy */ }
      },
      'tool.execute.after': async (hook, output) => {
        try {
          const said = typeof output?.output === 'string' ? output.output : '';
          await afterTool(task, hook.callID, hook.tool, hook.args ?? {}, said, directory, { memoryHome: hook.tool === 'memory' ? memoryHome(hook.sessionID) : '' });
        } catch { /* left out of the list */ }
      },
    };
  },
};
