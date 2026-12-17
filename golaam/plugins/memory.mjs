// ─────────────────────────────────────────────────────────────────────────────
// Golaam's memory in every chat: an OpenCode plugin
// ─────────────────────────────────────────────────────────────────────────────
// Loaded by OpenCode from Golaam's config (web-ui/routes/opencode.mjs,
// configContent: `plugin: [["file://…/memory.mjs", { home }]]`). It gives
// every chat, on every provider:
//   - the `memory` tool: remember / update / forget, about the user or about
//     the folder the chat works in;
//   - the snapshot (golaam/memory/store.mjs snapshot()), added to the chat's
//     instructions. Taken ONCE per chat (OpenCode session) and reused byte for
//     byte, so the provider's prompt cache keeps working (an idea from Hermes
//     Agent, MIT); a fact saved mid-chat shows from the next chat.
//
// The store is the same one Settings > Memory uses, in golaam-next's own home;
// a bot's session (golaam/bots/store.mjs ownerOf: its one chat, its group
// rooms) uses that bot's own memory home instead, as Hermes keeps each bot's
// memory apart. A chat off the record (golaam/memory/off-record.mjs), and every
// helper under it, gets no snapshot and cannot save: the code holds it, whatever
// the model is told. It is told so here (OFF_RECORD_INSTRUCTIONS), on whichever
// screen the chat began (the page, or the Next terminal's /offrecord); Claude on
// the plan is told by its provider (providers/claude-plan), which drops these.
// Tool inputs are plain JSON Schema: OpenCode takes those as they are
// (tool/registry.ts legacyJsonSchema), and this file needs no packages.
// ─────────────────────────────────────────────────────────────────────────────

import { createMemoryStore } from '../memory/store.mjs';
import { createBotStore } from '../bots/store.mjs';
import { createOffRecord } from '../memory/off-record.mjs';

export const MEMORY_TOOL = 'memory';
/** The memory tool's answer in a chat off the record (Claude on the plan's too). */
export const OFF_RECORD_MEMORY = 'Memory is off in this chat: it is off the record, so nothing is read from or saved to memory here.';
/** What the model is told in a chat off the record, and its helpers (Claude on the plan's too). */
export const OFF_RECORD_INSTRUCTIONS = [
  'This chat is off the record. Golaam keeps nothing of it: the user\'s memory is not shown here and nothing can be saved to it;',
  'nothing that lasts beyond this chat can be set up from here (following a matter, jobs, schedules, research, work handed to the background or to another bot);',
  'and the chat is deleted, with every copy Golaam has, when the user leaves it. What it makes for the user (pictures, documents, files in their folder) stays.',
  'If the user asks for any of these, say plainly that this chat is off the record, and that they can ask for it in a normal chat or in Golaam\'s own chat.',
].join(' ');

/**
 * In every chat that has memory, after its snapshot (Claude on the plan's too). Found live (board
 * 5.4): told "from now on, always like this", a model said it would and kept nothing.
 */
export const MEMORY_RULE = 'Nothing carries over to a later chat unless the memory tool keeps it. When the user tells you how they want something done from now on, or asks you to keep or remember something, use the memory tool in that same turn (learn for a way of doing a kind of task, remember for a fact). Otherwise, never say you will remember or do it next time.';

/** The tool's description, shared with Claude's copy (providers/claude-plan). */
export const MEMORY_DESCRIPTION = [
  "Golaam's memory. Lasts across chats, folders and models; it is shown at the start of every chat.",
  'Remember a lasting fact about the user (preferences, who they are, how they like to work) or about the folder this chat works in (how the project is built, run, laid out). Update a fact that changed; forget one that no longer holds.',
  'One short plain fact per call. Never secrets (passwords, keys, tokens). When memory is full, update facts into shorter ones or forget old ones first.',
  'learn: keep how the user wants a kind of task done (a skill), when they corrected how you did it or taught you their way for good ("that is how I always want them"), or a real technique emerged that a later chat would need. title: the kind of task, a few words; when: when it is used; text: the way, in short plain rules. The user is shown it and decides; offer it once, after the task, not in the middle. To improve a skill already kept (under "How the user likes things done"), learn again with replaces its name and its whole new text: never a second skill for the same kind of task.',
  'Never learn a one-off task, a setup error or a missing program, that a tool does not work, a way that did not work in the end, a fact about the user (remember it), or a secret.',
].join('\n');

const ARGS = {
  action: { type: 'string', enum: ['remember', 'update', 'forget', 'learn'], description: 'remember a new fact, update one that changed, forget one, or learn a way of doing a kind of task' },
  about: { type: 'string', enum: ['user', 'folder'], description: 'whose fact: the user, or this folder (for forget, either; both are searched)' },
  text: { type: 'string', description: 'remember: the fact. update: the new wording. forget: words from the fact to forget. learn: the way, in short plain rules' },
  old: { type: 'string', description: 'update: words from the fact to change. Otherwise empty' },
  title: { type: 'string', description: 'learn: the kind of task, a few words ("Cover letters")' },
  when: { type: 'string', description: 'learn: when it is used ("when writing a cover letter for the user")' },
  replaces: { type: 'string', description: 'learn: the name of the skill it improves, when one is kept for this kind of task' },
};

/**
 * The ask for keeping a skill (board 5.4, L2a): the user's yes on its exact words, in every
 * mode (web-ui/routes/opencode-modes.mjs SKILL_LEARN, kept equal by memory.test.mjs).
 */
export const SKILL_LEARN = 'skill_learn';

/** The request for a skill that passed the store's check: the page's card and the terminal's. */
export function learnAsk({ skill, before }) {
  return {
    permission: SKILL_LEARN,
    patterns: [`skill:${skill.name}`],
    // Never "always": each skill is the user's yes on those words.
    always: [],
    metadata: {
      // The Next page's card (public/sections/learn-skill.mjs).
      card: { toolName: 'LearnSkill', input: { title: skill.title, when: skill.when, text: skill.text, ...(before ? { before: before.text } : {}) } },
      // The Next terminal's card (OpenCode's ask card, a tool's own words: packages/tui util/ask-words.ts).
      askCard: {
        what: before ? 'improve how it does this' : 'learn this for next time',
        lines: [`${skill.title} · ${skill.when}`],
        body: skill.text,
        answers: { once: 'Keep it', no: 'Not now', tell: 'No, and tell Golaam what to change' },
      },
    },
  };
}

/**
 * learn: checked first (nothing is asked for a skill that could not be kept), then the user is
 * asked with its exact words, and only a yes keeps it. `store` has checkSkill and learn (the
 * memory store, or Claude's copy through the server); `ask` throws OpenCode's refusals.
 */
export async function runLearn(store, args, ask) {
  const check = await store.checkSkill(args);
  if (!check?.ok) return check?.message ?? 'Not kept.';
  if (!ask) return 'Not kept: nobody could say yes to it here.';
  try {
    await ask(learnAsk(check));
  } catch (err) {
    const feedback = typeof err?.feedback === 'string' ? err.feedback.trim() : '';
    if (feedback) return `Not kept yet. The user wants it changed: ${feedback}`;
    if (err?._tag === 'PermissionDeniedError') return 'Not kept: nobody could say yes to it here.';
    return 'Not kept: the user said not now. Do not offer it again in this chat.';
  }
  const kept = await store.learn(args);
  return kept.ok ? `${kept.message}. It is used from the next chat on.` : kept.message;
}

/** What the memory tool does with one call: the store's answer, in words. `ask`: the chat's ask, for learn. */
export async function runMemoryTool(store, args, folder, ask) {
  const action = String(args?.action ?? '');
  const about = args?.about === 'folder' ? 'folder' : 'user';
  if (action === 'learn') return runLearn(store, { title: args?.title, when: args?.when, text: args?.text, replaces: args?.replaces || undefined }, ask);
  let change;
  if (action === 'remember') change = await store.remember({ about, folder, text: args?.text, source: 'chat' });
  else if (action === 'update') change = await store.update({ about, folder, old: args?.old, text: args?.text, source: 'chat' });
  else if (action === 'forget') change = await store.forget({ folder, text: args?.text });
  else change = { ok: false, message: 'Unknown action: use remember, update, forget or learn.' };
  return change.message;
}

/**
 * The snapshot per chat, taken once and then reused unchanged. `store` is a
 * store, or a function giving the store for a session (a bot's own).
 */
export function createSnapshots(store, folder) {
  const storeFor = typeof store === 'function' ? store : () => store;
  const taken = new Map(); // OpenCode session id -> Promise<snapshot text>
  return {
    get(sessionID) {
      if (!sessionID) return storeFor(sessionID).snapshot(folder);
      if (!taken.has(sessionID)) taken.set(sessionID, storeFor(sessionID).snapshot(folder).catch(() => ''));
      return taken.get(sessionID);
    },
  };
}

/**
 * A prompt without OpenCode's other memory. OpenCode's own prompt for models
 * named gpt-4…, o1…, o3… (packages/opencode/src/session/prompt/beast.txt) has a
 * "# Memory" section: the model's memory is a file in the project,
 * .github/instructions/memory.instruction.md, to create and update when asked to
 * remember. Beside Golaam's memory that is two memories, and "remember X" could
 * go to a stray file nothing reads back. That section, up to the next heading,
 * is left out (only when it names that file); any other text comes back as it
 * was, the same string.
 */
export function withoutOtherMemory(text) {
  if (typeof text !== 'string') return text;
  const start = text.search(/^# Memory[ \t]*$/m);
  if (start < 0) return text;
  const next = text.slice(start + 1).search(/^# /m);
  const end = next < 0 ? text.length : start + 1 + next;
  return text.slice(start, end).includes('memory.instruction.md') ? text.slice(0, start) + text.slice(end) : text;
}

/** Whose memory a session uses: its bot's, or golaam-next's own. One store per memory home. */
export function memoryFor(home) {
  const bots = createBotStore({ home });
  const stores = new Map();
  return sessionID => {
    const owner = bots.ownerOf(sessionID);
    const at = owner ? bots.memoryHome(owner.bot) : home;
    if (!stores.has(at)) stores.set(at, createMemoryStore({ home: at }));
    return stores.get(at);
  };
}

export default {
  id: 'golaam-memory',
  async server(input, options = {}) {
    const home = typeof options.home === 'string' && options.home ? options.home : process.env.GOLAAM_CONFIG_DIR;
    if (!home) return {};
    const storeFor = memoryFor(home);
    const folder = input?.directory;
    const snapshots = createSnapshots(storeFor, folder);
    const offRecord = createOffRecord({ home });
    const parentOf = async id => (await input?.client?.session?.get({ path: { id } }))?.data?.parentID ?? null;
    const isOff = sessionID => offRecord.isOff(sessionID, parentOf);
    return {
      tool: {
        [MEMORY_TOOL]: {
          description: MEMORY_DESCRIPTION,
          args: ARGS,
          async execute(args, context) {
            if (await isOff(context?.sessionID)) return { title: `memory: ${args?.action ?? ''}`, output: OFF_RECORD_MEMORY };
            const ask = typeof context?.ask === 'function' ? req => context.ask(req) : undefined;
            const output = await runMemoryTool(storeFor(context?.sessionID), args, context?.directory ?? folder, ask);
            return { title: `memory: ${args?.action ?? ''}`, output };
          },
        },
      },
      async 'experimental.chat.system.transform'(hookInput, output) {
        // Golaam's memory is the one memory (withoutOtherMemory), even before anything is remembered.
        for (let i = 0; i < output.system.length; i++) output.system[i] = withoutOtherMemory(output.system[i]);
        if (await isOff(hookInput?.sessionID)) {
          output.system.push(OFF_RECORD_INSTRUCTIONS);
          return;
        }
        const snap = await snapshots.get(hookInput?.sessionID);
        if (snap) output.system.push(snap);
        output.system.push(MEMORY_RULE);
      },
    };
  },
};
