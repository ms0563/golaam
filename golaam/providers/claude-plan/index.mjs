// ─────────────────────────────────────────────────────────────────────────────
// Claude on the user's own plan, as one more OpenCode provider
// ─────────────────────────────────────────────────────────────────────────────
// For the user's OWN use only: Anthropic's Agent SDK page does not allow a
// product to offer claude.ai login to others (golaam/PROGRESS.md, 2026-09-30),
// so this is off unless the user turns it on, and anything sold uses an API key.
//
// OpenCode loads this file by its `file://` path from Golaam's OpenCode config
// (web-ui/routes/claude-plan.mjs) and calls createGolaamClaude(options), then
// languageModel(id). Each call runs through ai-sdk-provider-claude-code (MIT),
// which runs Anthropic's Agent SDK, which runs Claude Code's loop and its own
// tools (Read, Edit, Bash, ...). An AI SDK provider never receives the tools'
// code, so OpenCode's tools cannot be handed over; Claude Code's own permission
// system guards its tools instead, set from the SAME Mode picker (its modes
// have the same five names), and what it would ask goes to the same in-chat
// card through Golaam's server.
//
// Per call, the chat is found from the X-Session-Id header OpenCode sends to
// every provider (packages/opencode/src/session/llm/request.ts).
// ─────────────────────────────────────────────────────────────────────────────

import os from 'node:os';
import path from 'node:path';
import { createClaudeCode, createSdkMcpServer, tool } from 'ai-sdk-provider-claude-code';
import { z } from 'zod';
import { MEMORY_DESCRIPTION, MEMORY_RULE, OFF_RECORD_INSTRUCTIONS, runLearn } from '../../plugins/memory.mjs';
import { MAIL_ARGS, MAIL_DESCRIPTION, MAIL_SEND, MAIL_TOOL, runMail } from '../../plugins/mail.mjs';
import { MESSAGE_BOT_DESCRIPTION } from '../../plugins/bots.mjs';
import { PICKS_DESCRIPTION, PLAY_PICKS_ARGS } from '../../plugins/play.mjs';
import { hasPlayLists } from '../../web-ui/play-picks.mjs';
import { canDelegate, DELEGATE_DESCRIPTION, SCHEDULE_ACTIONS, SCHEDULE_DESCRIPTION, SCHEDULE_FIELDS } from '../../src/services/activity/tools.ts';
import { BROWSER_ACTIONS, BROWSER_DESCRIPTION, browserAction, browserPermission } from '../../src/services/browser/browserTool.ts';
import { browserAvailable } from '../../src/services/browser/golaamBrowser.ts';
import { REACH_BACKENDS, REACH_FETCH_DESCRIPTION, reachFetch } from '../../src/services/reach/reach.ts';
import { workspaceDirs } from '../../workspaces.mjs';
import { getConfigHomeDir } from '../../engines/home.ts';
import { STORY, WRITING, golaamMap, studioProjectNote } from '../../plugins/identity.mjs';
import { preparerFor } from '../../plugins/skills.mjs';
import fs from 'node:fs';
import { DOCUMENT_ARGS, DOCUMENT_DESCRIPTION, FORM_ARGS, FORM_DESCRIPTION, runFillForm, runMakeDocument } from '../../plugins/documents.mjs';
import { EDIT_ARGS, EDIT_DESCRIPTION, KIT_ARGS, KIT_DESCRIPTION, runReadyToPost, LISTEN_ARGS, LISTEN_DESCRIPTION, offeredMedia, runEditRecording, PICTURE_ARGS, PICTURE_DESCRIPTION, runListen, runMakePicture, runMakeSpeech, runMakeVideo, SPEECH_ARGS, SPEECH_DESCRIPTION, VIDEO_ARGS, VIDEO_DESCRIPTION } from '../../plugins/media.mjs';
import { hasOwnBots } from '../../bots/store.mjs';
import { readAccount } from '../../src/services/mail/account.ts';
import { afterTool, beforeTool } from '../../src/services/activity/trail.ts';

const MODES = ['default', 'acceptEdits', 'plan', 'dontAsk', 'bypassPermissions'];

/**
 * Golaam's own instructions. Not Claude Code's preset: that one tells the
 * model it is Claude Code, and Anthropic's branding rules say a product must
 * not appear to be Claude Code. OpenCode's instructions are dropped too: they
 * name OpenCode's tools, which Claude does not have here.
 */
export const GOLAAM_PROMPT = [
  "You are Golaam, the user's assistant, working on their own computer.",
  'You work in the folder you are started in. Use your tools to read, search, run commands and change files when that helps; say plainly what you did.',
  'Some steps need the user\'s approval first; if one is refused, do not try to get around it.',
  'Answer in the language the user writes in.',
  STORY,
  WRITING,
].join('\n');

/** A header from the AI SDK's headers object, whatever its case. */
export function headerOf(headers, name) {
  if (!headers) return undefined;
  const want = name.toLowerCase();
  for (const [k, v] of Object.entries(headers)) if (k.toLowerCase() === want && v != null) return String(v);
  return undefined;
}

/**
 * golaam-next's own instructions inside OpenCode's system messages (a phone
 * chat's rules, Research's), marked by the engine (web-ui/routes/opencode.mjs
 * markInstructions): kept, where OpenCode's own are dropped.
 */
export function ownInstructions(callOptions) {
  const found = [];
  for (const m of callOptions.prompt ?? []) {
    if (m.role !== 'system') continue;
    const text = typeof m.content === 'string' ? m.content : (Array.isArray(m.content) ? m.content.map(p => p?.text ?? '').join('') : '');
    for (const match of text.matchAll(/<golaam-instructions>\n?([\s\S]*?)\n?<\/golaam-instructions>/g)) {
      if (match[1].trim()) found.push(match[1].trim());
    }
  }
  return found.join('\n\n');
}

/** The prompt without OpenCode's system messages (see GOLAAM_PROMPT). */
export function withoutSystem(callOptions) {
  return { ...callOptions, prompt: (callOptions.prompt ?? []).filter(m => m.role !== 'system') };
}

/**
 * What a continued Claude session has not seen yet: the user's messages after
 * the last answer. OpenCode sends the whole conversation every call, and the
 * bridge sends whatever it is given even when it resumes, so a resumed session
 * would read everything twice.
 */
export function newMessages(prompt) {
  let i = prompt.length;
  while (i > 0 && prompt[i - 1].role === 'user') i--;
  return prompt.slice(i);
}

/** Claude's own session id, from the end of an answer (the bridge's metadata). */
function claudeSessionOf(metadata) {
  const id = metadata?.['claude-code']?.sessionId;
  return typeof id === 'string' && id ? id : null;
}

/**
 * The environment Claude Code runs in: its own config folder (never the
 * user's ~/.claude), and the plan's token, never an API key: with
 * ANTHROPIC_API_KEY present Claude Code would bill the key instead.
 * Nothing in the background: Claude Code's Agent tool now backgrounds helpers by
 * default and ends its turn at once, but Golaam reads one turn per message, so a
 * helper's answer (/rank's scoring, /apply's reviewer) never reached the chat
 * (found 2026-11-14). With this switch a helper runs to its end inside the turn;
 * several still run side by side. Golaam's own Delegate and Schedule are its own.
 */
export function claudeEnv(base, claudeHome) {
  const env = { ...base };
  delete env.ANTHROPIC_API_KEY;
  delete env.ANTHROPIC_AUTH_TOKEN;
  env.CLAUDE_CONFIG_DIR = claudeHome;
  env.CLAUDE_CODE_DISABLE_BACKGROUND_TASKS = '1';
  return env;
}

/** Claude's name for the memory tool: MCP tools are mcp__<server>__<tool>. */
export const MEMORY_TOOL_NAME = 'mcp__golaam__memory';
/** Delegate and Schedule, the same way (golaam/plugins/background.mjs offers them to every other provider). */
export const BACKGROUND_TOOL_NAMES = ['mcp__golaam__delegate', 'mcp__golaam__schedule', 'mcp__golaam__message_bot'];
/** Golaam's browser, the same way (golaam/plugins/browser.mjs); it asks before acting by itself. */
export const BROWSER_TOOL_NAME = 'mcp__golaam__browser';
/** ReachFetch, the same way (golaam/plugins/reach.mjs); it only reads, so it asks nothing (as in the old Golaam). */
export const REACH_TOOL_NAME = 'mcp__golaam__reach_fetch';
/** MakePicture, MakeVideo, MakeSpeech, the same way (golaam/plugins/media.mjs); a paid engine asks by itself. */
export const MEDIA_TOOL_NAMES = ['mcp__golaam__MakePicture', 'mcp__golaam__MakeVideo', 'mcp__golaam__MakeSpeech', 'mcp__golaam__Listen', 'mcp__golaam__EditRecording', 'mcp__golaam__ReadyToPost'];
/** MakeDocument, the same way (golaam/plugins/documents.mjs; board "One look, one road", D1a); it asks by itself to write outside Golaam's folders. */
export const DOCUMENT_TOOL_NAME = 'mcp__golaam__MakeDocument';
/** With FillPdfForm beside it (board 5.2): the documents road's two doors, offered together. */
export const DOCUMENT_TOOL_NAMES = [DOCUMENT_TOOL_NAME, 'mcp__golaam__FillPdfForm'];
/** Mail (board "Mail at the desk"): allowed, as it asks by itself, and only before sending. */
export const MAIL_TOOL_NAME = 'mcp__golaam__Mail';
/** Golaam's picks for Play (golaam/plugins/play.mjs): it only reads lists and keeps picks, so it asks nothing. */
export const PLAY_TOOL_NAME = 'mcp__golaam__play_picks';

/**
 * Golaam's memory tool for Claude, in-process. OpenCode's tools cannot reach
 * Claude here, so the same tool (golaam/plugins/memory.mjs, the same
 * description and inputs) is offered as an MCP tool whose work is done by
 * Golaam's server (`call`), for the folder of this chat.
 */
const text = answer => ({ content: [{ type: 'text', text: answer?.output ?? 'Golaam could not be reached.' }] });

/**
 * Golaam's browser for Claude (golaam/src/services/browser/browserTool.ts):
 * reading as it is; an act asks first on the chat's Browser card (`ask`, the
 * card Claude Code's own questions use), unless the chat is in Bypass (and the
 * site is not one Golaam is signed in to) or the site is "Always". A screenshot
 * comes back as a picture.
 */
export function browserTool(ask, mode, { permission = browserPermission, action = browserAction } = {}) {
  return tool('browser', BROWSER_DESCRIPTION, {
    action: z.enum(BROWSER_ACTIONS),
    step: z.string().optional().describe('a few words for the user: what this step is for'),
    url: z.string().optional().describe('open: the address; hand_over: the page to give the user (optional)'),
    new_tab: z.boolean().optional().describe('open: in a new tab'),
    tab: z.string().optional().describe('a tab id from an earlier result; default: the tab used last'),
    query: z.string().optional().describe('snapshot: keep only lines containing all these words'),
    full: z.boolean().optional().describe('snapshot: the whole tree, not only what can be used'),
    max_chars: z.number().optional().describe('text: how much at most (default 30000)'),
    ref: z.string().optional().describe('click, type, select: the element’s reference from the latest snapshot, like e12'),
    text: z.string().optional().describe('type: what to type (it replaces what the field holds)'),
    submit: z.boolean().optional().describe('type: press Enter after'),
    option: z.string().optional().describe('select: the option’s label'),
    key: z.string().optional().describe('press: Enter, Tab, Escape, an arrow, Home, End, PageUp, PageDown, Space, Backspace or Delete'),
    direction: z.enum(['down', 'up']).optional().describe('scroll: which way (default down)'),
    for_real: z.string().optional().describe('click, type, select, press: what this step does for real, in a few words, when it sends, pays, submits, signs, deletes or books something'),
  }, async args => {
    const verdict = await permission(args);
    const say = message => ({ content: [{ type: 'text', text: message }] });
    if (verdict.behavior === 'deny') return say(verdict.message);
    // A step for real (board H1) asks in every mode, Bypass too; Never ask has nobody to answer.
    const real = verdict.behavior === 'ask' && verdict.real?.length > 0;
    if (real && mode === 'dontAsk') return say('Not done: this step does something for real, and only the user can say yes to it, but nobody can answer here. Tell the user what you would have done, and stop.');
    // On a site Golaam's browser is signed in to, Bypass asks too (security review H2: verdict.signedIn).
    if (verdict.behavior === 'ask' && (real || verdict.signedIn || mode !== 'bypassPermissions')) {
      const answer = await ask({ toolName: 'Browser', input: { ...args, question: verdict.question, ...(real ? { real: verdict.real } : {}) }, toolUseId: null }).catch(() => null);
      if (answer?.behavior !== 'allow') return say('The user did not allow this step. Do not try another way to do the same thing.');
    }
    const result = await action(args, ...(real ? [{ confirmed: true }] : []));
    if (!result.image) return say(result.message);
    return { content: [{ type: 'text', text: result.message }, { type: 'image', data: result.image.base64, mimeType: result.image.type }] };
  });
}

/**
 * What a run nobody watches did (board "What Golaam did while you were away", 5.1), for Claude on
 * the plan: its own Write, Edit and Bash never pass OpenCode's plugin hooks (golaam/plugins/trail.mjs),
 * so the Agent SDK's own hooks keep the same list (src/services/activity/trail.ts). Null in a chat
 * you are in, or a phone chat (W1a).
 */
export function trailHooks(env, cwd) {
  const task = env?.GOLAAM_TASK_DIR;
  if (!task || env.GOLAAM_TASK_CONVERSATION) return null;
  const as = { Write: 'write', Edit: 'edit', MultiEdit: 'edit', Bash: 'bash', [MAIL_TOOL_NAME]: 'Mail', [MEMORY_TOOL_NAME]: 'memory' };
  const argsOf = (name, input = {}) => (name === 'Write' || name === 'Edit' || name === 'MultiEdit' ? { ...input, filePath: input.file_path } : input);
  const textOf = response => typeof response === 'string' ? response
    : Array.isArray(response) ? response.map(p => p?.text ?? '').join('')
      : Array.isArray(response?.content) ? response.content.map(p => p?.text ?? '').join('') : '';
  const safely = async work => { try { await work(); } catch { /* left out of the list; the step goes on */ } return { continue: true }; };
  return {
    PreToolUse: [{ hooks: [async (input, id) => safely(async () => { if (as[input?.tool_name]) beforeTool(task, String(id), as[input.tool_name], argsOf(input.tool_name, input.tool_input), input.cwd || cwd); })] }],
    PostToolUse: [{ hooks: [async (input, id) => safely(async () => {
      if (!as[input?.tool_name]) return;
      await afterTool(task, String(id), as[input.tool_name], argsOf(input.tool_name, input.tool_input), textOf(input.tool_response), input.cwd || cwd, { memoryHome: env.GOLAAM_CONFIG_DIR ?? '' });
    })] }],
  };
}

/** ReachFetch for Claude (golaam/src/services/reach/reach.ts): a page a plain fetch cannot read. */
export function reachTool(fetchWith = reachFetch) {
  return tool('reach_fetch', REACH_FETCH_DESCRIPTION, {
    url: z.string().min(4).describe('The page, feed, repository or video to read.'),
    backend: z.enum(REACH_BACKENDS).optional().describe('Force a backend instead of routing by URL. `jina` renders a page that blocked a plain fetch. Default: auto.'),
  }, async args => ({ content: [{ type: 'text', text: await fetchWith(args) }] }));
}

/**
 * The media plugin's context for Claude: the chat's folder, and its questions
 * (a paid engine, a save outside golaam-next's folders) on the chat's card,
 * as the Browser asks; none in Bypass. A refusal throws, as OpenCode's does.
 */
export function mediaContext(ask, mode, cwd) {
  return {
    directory: cwd || process.cwd(),
    async ask({ permission, patterns, metadata }) {
      if (mode === 'bypassPermissions') return;
      const card = metadata?.card ?? (metadata?.filepath ? { toolName: 'Write', input: { file_path: metadata.filepath } } : { toolName: String(permission), input: { patterns } });
      const answer = await ask({ toolName: card.toolName, input: card.input ?? {}, toolUseId: null }).catch(() => null);
      if (answer?.behavior !== 'allow') throw new Error(answer?.message || 'The user did not allow this.');
    },
  };
}

/** MakePicture, MakeVideo, MakeSpeech for Claude (the ones in `names`): the media plugin's own work and words; `offRecord`: the chat is. */
export function mediaTools(ask, mode, cwd, run = { picture: runMakePicture, video: runMakeVideo, speech: runMakeSpeech, listen: runListen, edit: runEditRecording, kit: runReadyToPost }, names = ['MakePicture', 'MakeVideo', 'MakeSpeech', 'Listen', 'EditRecording', 'ReadyToPost'], offRecord = false) {
  const answer = work => async args => {
    try {
      return { content: [{ type: 'text', text: await work(args, { ...mediaContext(ask, mode, cwd), offRecord: Boolean(offRecord) }) }] };
    } catch (error) {
      return { content: [{ type: 'text', text: error instanceof Error ? error.message : String(error) }], isError: true };
    }
  };
  return [
    tool('MakePicture', PICTURE_DESCRIPTION, PICTURE_ARGS, answer(run.picture)),
    tool('MakeVideo', VIDEO_DESCRIPTION, VIDEO_ARGS, answer(run.video)),
    tool('MakeSpeech', SPEECH_DESCRIPTION, SPEECH_ARGS, answer(run.speech)),
    // Hearing a recording (Studio's Edit room, decisions/0004), on the same road.
    tool('Listen', LISTEN_DESCRIPTION, LISTEN_ARGS, answer(run.listen ?? runListen)),
    tool('EditRecording', EDIT_DESCRIPTION, EDIT_ARGS, answer(run.edit ?? runEditRecording)),
    tool('ReadyToPost', KIT_DESCRIPTION, KIT_ARGS, answer(run.kit ?? runReadyToPost)),
  ].filter(t => names.includes(t.name));
}

/**
 * Mail for Claude (board "Mail at the desk"): the mail plugin's own work and
 * words. Its one ask, sending, goes to the chat's card in EVERY mode, Bypass
 * too (the user's yes on that email); "Never ask" has nobody to answer, so it
 * is refused and the email kept as a draft. Each answer reaches the work as
 * OpenCode's would: a plain no, a change asked for (with the user's words),
 * or no one to ask.
 */
/**
 * A yes on exact words (an email to send, a skill to keep: opencode-modes YES_EACH_TIME): the
 * chat's card in EVERY mode, Bypass too; "Never ask" has nobody to answer. Each answer
 * throws as OpenCode's would: a plain no, a change asked for (with the user's words), or no one to ask.
 */
export function cardAsk(ask, mode) {
  const refused = (tag, feedback) => Object.assign(new Error(feedback ? `The user wants it changed: ${feedback}` : 'Not done.'), { _tag: tag, ...(feedback ? { feedback } : {}) });
  return async ({ permission, metadata }) => {
    if (mode === 'dontAsk') throw refused('PermissionDeniedError');
    const card = metadata?.card ?? { toolName: String(permission), input: {} };
    const answer = await ask({ toolName: card.toolName, input: card.input ?? {}, toolUseId: null }).catch(() => null);
    if (answer?.behavior === 'allow') return;
    if (answer?.change) throw refused('PermissionCorrectedError', String(answer.message ?? '').trim() || 'The user wants to change it first: ask what to change.');
    throw refused('PermissionRejectedError');
  };
}

export function mailTool(ask, mode, cwd, run = runMail) {
  const yes = cardAsk(ask, mode);
  const context = {
    directory: cwd || process.cwd(),
    async ask(request) {
      // Saving an attachment (board 5.2) is asked as saving any file is; only sending is the email's yes.
      if (request.permission !== MAIL_SEND) return mediaContext(ask, mode, cwd).ask(request);
      return yes(request);
    },
  };
  return tool(MAIL_TOOL, MAIL_DESCRIPTION, MAIL_ARGS, async args => {
    try {
      return { content: [{ type: 'text', text: await run(args, context) }] };
    } catch (error) {
      return { content: [{ type: 'text', text: error instanceof Error ? error.message : String(error) }], isError: true };
    }
  });
}

/** MakeDocument for Claude: the documents plugin's own work and words, with the chat's folder and questions. */
export function documentTool(ask, mode, cwd, run = runMakeDocument) {
  return tool('MakeDocument', DOCUMENT_DESCRIPTION, DOCUMENT_ARGS, async args => {
    try {
      return { content: [{ type: 'text', text: await run(args, mediaContext(ask, mode, cwd)) }] };
    } catch (error) {
      return { content: [{ type: 'text', text: error instanceof Error ? error.message : String(error) }], isError: true };
    }
  });
}

/** FillPdfForm for Claude (board 5.2): the documents plugin's own work and words; its copy outside Golaam's folders asked as a file write. */
export function formTool(ask, mode, cwd, run = runFillForm) {
  return tool('FillPdfForm', FORM_DESCRIPTION, FORM_ARGS, async args => {
    try {
      return { content: [{ type: 'text', text: await run(args, mediaContext(ask, mode, cwd)) }] };
    } catch (error) {
      return { content: [{ type: 'text', text: error instanceof Error ? error.message : String(error) }], isError: true };
    }
  });
}

/**
 * The memory tool for Claude: the work on Golaam's server (`call`, the same store and tool code
 * as every provider's). learn (board 5.4): the server checks the skill, `yes` (cardAsk) asks
 * the user on the chat's card, and only then does the server keep it: runLearn's own steps.
 */
export function memoryTool(call, yes = null) {
  const remote = {
    checkSkill: async args => (await call({ ...args, action: 'learn_check' }).catch(() => null))?.check ?? { ok: false, message: 'Memory could not be reached.' },
    learn: async args => {
      const r = await call({ ...args, action: 'learn_keep' }).catch(() => null);
      return { ok: Boolean(r?.ok), message: r?.output ?? 'Memory could not be reached.' };
    },
  };
  return tool(
    'memory',
    MEMORY_DESCRIPTION,
    {
      action: z.enum(['remember', 'update', 'forget', 'learn']).describe('remember a new fact, update one that changed, forget one, or learn a way of doing a kind of task'),
      about: z.enum(['user', 'folder']).optional().describe('whose fact: the user, or this folder (for forget, either; both are searched)'),
      text: z.string().describe('remember: the fact. update: the new wording. forget: words from the fact to forget. learn: the way, in short plain rules'),
      old: z.string().optional().describe('update: words from the fact to change'),
      title: z.string().optional().describe('learn: the kind of task, a few words ("Cover letters")'),
      when: z.string().optional().describe('learn: when it is used ("when writing a cover letter for the user")'),
      replaces: z.string().optional().describe('learn: the name of the skill it improves, when one is kept for this kind of task'),
    },
    async args => {
      if (args?.action === 'learn') {
        const text = await runLearn(remote, { title: args.title, when: args.when, text: args.text, replaces: args.replaces || undefined }, yes ?? undefined);
        return { content: [{ type: 'text', text }] };
      }
      const answer = await call(args).catch(() => null);
      return { content: [{ type: 'text', text: answer?.output ?? 'Memory could not be reached.' }] };
    },
  );
}

export function memoryServer(call, toolCall = null, env = process.env, browser = null, reach = null, media = [], bots = true, document = null, mail = null, yes = null, play = false, skill = null) {
  const memory = memoryTool(call, yes);
  // Delegate and Schedule: their work is done by Golaam's server for this chat
  // (POST /api/engine/claude/tool). Not inside a background task (tools.ts canDelegate).
  const background = toolCall && canDelegate(env) ? [
    tool('delegate', DELEGATE_DESCRIPTION, {
      title: z.string().describe('A few words naming the task, shown to the user in Activity'),
      instructions: z.string().describe('Everything the background task needs to do the work; it does not see this conversation'),
    }, async args => text(await toolCall('Delegate', args))),
    tool('schedule', SCHEDULE_DESCRIPTION, {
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
    }, async args => text(await toolCall('Schedule', args))),
    // A handoff to another of the user's bots (golaam/plugins/bots.mjs), through the same door; only when there is one.
    ...(bots ? [tool('message_bot', MESSAGE_BOT_DESCRIPTION, {
      bot: z.string().describe("the other bot's name, e.g. kit"),
      message: z.string().describe('everything the other bot needs; it does not see this conversation'),
    }, async args => text(await toolCall('message_bot', args)))] : []),
  ] : [];
  // Golaam's picks for Play, through the same door (routes/claude-plan.mjs → web-ui/play-picks.mjs); only with an add-on that lists.
  const picks = toolCall && play ? [tool('play_picks', PICKS_DESCRIPTION, PLAY_PICKS_ARGS, async args => text(await toolCall('play_picks', args)))] : [];
  return createSdkMcpServer({ name: 'golaam', version: '1.0.0', tools: [memory, ...(skill ? [skill] : []), ...background, ...(browser ? [browser] : []), ...(reach ? [reach] : []), ...media, ...(document ? [document].flat() : []), ...(mail ? [mail] : []), ...picks] });
}

// ── Golaam's skills ──────────────────────────────────────────────────────────
// Film R (2026-11-27): Claude here had no way to open one of Golaam's skills (settingSources []), so
// plain words never reached Studio's road, nor Golaam's own guide; only a typed /studio did. Every other
// model has OpenCode's skill tool over golaam/skills (web-ui/routes/opencode.mjs); Claude gets the same
// folder and the same prepared text (plugins/skills.mjs: Studio's paths filled, its workspace seeded).
// The skills a person kept (<home>/skills) already reach every model in the memory snapshot.

/** Golaam's own skills folder, the one OpenCode reads. */
export const SKILLS_DIR = path.join(import.meta.dirname, '..', '..', 'skills');
export const SKILL_TOOL_NAME = 'mcp__golaam__skill';

/** Each skill's name and description, from its SKILL.md head; a folder without one is not a skill. */
export function listSkills(dir = SKILLS_DIR) {
  let names = [];
  try { names = fs.readdirSync(dir, { withFileTypes: true }).filter(d => d.isDirectory()).map(d => d.name).sort(); } catch { return []; }
  const out = [];
  for (const name of names) {
    let head;
    try { head = /^---\r?\n([\s\S]*?)\r?\n---/.exec(fs.readFileSync(path.join(dir, name, 'SKILL.md'), 'utf8'))?.[1]; } catch { continue; }
    const field = key => new RegExp(`^${key}:\\s*(.*)$`, 'm').exec(head ?? '')?.[1]?.trim().replace(/^(['"])(.*)\1$/, '$2');
    if (field('name')) out.push({ name: field('name'), description: field('description') ?? '' });
  }
  return out;
}

/** One skill's text, made ready as OpenCode's skill tool makes it; a name it does not have says which it has. */
export async function openSkill(name, { dir = SKILLS_DIR, prepare = preparerFor } = {}) {
  const known = listSkills(dir);
  if (!known.some(s => s.name === name)) return `There is no skill "${name}". Skills: ${known.map(s => s.name).join(', ')}.`;
  const body = fs.readFileSync(path.join(dir, name, 'SKILL.md'), 'utf8').replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, '').trim();
  const ready = prepare(name);
  return ready ? (await ready(body)).trim() : body;
}

/** The tool: OpenCode's skill tool's words, Golaam's skills listed. */
export function skillTool(dir = SKILLS_DIR) {
  const list = listSkills(dir).map(s => `- ${s.name}: ${s.description}`).join('\n');
  return tool('skill', `Load one of Golaam's skills: step-by-step instructions for a kind of task. When a task matches a skill's description, load it first and follow it.\n\nSkills:\n${list}`, {
    name: z.string().describe("The skill's name, from the list"),
  }, async args => ({ content: [{ type: 'text', text: await openSkill(String(args?.name ?? '').trim(), { dir }) }] }));
}

/**
 * The Settings > Plugins services Claude can use by address (no sign-in
 * needed; Golaam's server picks them). Their tools are asked about like any
 * other step: Claude Code's permission mode, then the card.
 */
export function plugins(list) {
  const out = {};
  for (const s of Array.isArray(list) ? list : []) {
    if (!s || typeof s.name !== 'string' || typeof s.url !== 'string' || s.name === 'golaam') continue;
    if (!/^https?:\/\//.test(s.url)) continue;
    out[s.name] = { type: 'http', url: s.url };
  }
  return out;
}

/**
 * Watch a Claude query's messages for its plan limits (the Agent SDK's
 * rate_limit_event, sent with every message; the bridge drops them) and
 * report each, while every message still goes to the bridge untouched. The
 * bridge calls onQueryCreated before it starts reading, so the watch is in
 * place for the first message.
 */
export function watchLimits(query, report) {
  const original = query?.[Symbol.asyncIterator]?.bind(query);
  if (!original) return;
  query[Symbol.asyncIterator] = () => {
    const it = original();
    return {
      async next(...a) {
        const r = await it.next(...a);
        if (!r.done && r.value?.type === 'rate_limit_event') {
          try { report(r.value.rate_limit_info); } catch { /* a report never stops a chat */ }
        }
        return r;
      },
      return: (...a) => (it.return ? it.return(...a) : Promise.resolve({ done: true, value: undefined })),
      throw: (...a) => (it.throw ? it.throw(...a) : Promise.reject(a[0])),
      [Symbol.asyncIterator]() { return this; },
    };
  };
}

/**
 * The Claude Code settings for one call, from what Golaam's server says about
 * the chat ({mode, cwd, memory}, or null when it cannot say). Unknown means
 * "Never ask": a call nobody can answer for must not run steps unasked.
 * `memoryCall`, when given, offers Claude the memory tool (no question: memory
 * is Golaam's notes, not the project, as on every other provider).
 * `talkOnly` is a call OpenCode gives no tools (a chat's title): Claude gets
 * none either, and is never let run a step. Seen live 2026-10-01: with its own
 * tools on, the title call read "use your deepwiki tool" in the message and
 * tried to, so the user got a second card for a step the chat never took.
 */
const safely = check => { try { return check(); } catch { return false; } };

export function settingsFor(turn, { ask, claudeHome, env = process.env, memoryCall, toolCall = null, onLimits, talkOnly = false, browser = browserAvailable, reach = true, media = offeredMedia, documents = true, bots = () => hasOwnBots(getConfigHomeDir()), mail = () => Boolean(readAccount(getConfigHomeDir())), play = () => hasPlayLists(getConfigHomeDir()), instructions = '', workspaces = workspaceDirs(getConfigHomeDir()), skills = true, home = getConfigHomeDir() }) {
  const mode = MODES.includes(turn?.mode) ? turn.mode : 'dontAsk';
  // Golaam's browser, when there is a Chrome, Edge or Brave to run it.
  const withBrowser = Boolean(browser && (typeof browser === 'function' ? safely(browser) : browser));
  // Only the tools that can work now, asked afresh each message (the user, 2026-10-13):
  // MakePicture, MakeVideo, MakeSpeech with an engine of their kind; message_bot with a bot of the user's own.
  const mediaNames = media === true ? ['MakePicture', 'MakeVideo', 'MakeSpeech', 'Listen', 'EditRecording', 'ReadyToPost'] : typeof media === 'function' ? (safely(media) || []) : [];
  const withBots = Boolean(typeof bots === 'function' ? safely(bots) : bots);
  // Your mail (Settings › Your mail): a mailbox set.
  const withMail = Boolean(typeof mail === 'function' ? safely(mail) : mail);
  // Play: an installed add-on that gives lists (Settings › Play add-ons); off the record the server refuses it.
  const withPlay = Boolean(toolCall && (typeof play === 'function' ? safely(play) : play));
  // Golaam's skills (Studio's road, its guide): with Golaam's own tools, never in a call that takes none.
  const withSkills = Boolean(skills && memoryCall && turn && !talkOnly);
  const background = toolCall && canDelegate(env) ? BACKGROUND_TOOL_NAMES.filter(name => withBots || name !== 'mcp__golaam__message_bot') : [];
  return {
    // The plan's limits, for the usage strip (routes/usage.mjs).
    ...(onLimits ? { onQueryCreated: q => watchLimits(q, onLimits) } : {}),
    // The chat's memory snapshot, taken once per chat by the server.
    // golaam-next's own instructions for this message (ownInstructions), then the memory;
    // off the record, none, and Claude is told so (as the memory plugin tells every other model).
    // The memory rule (board 5.4) wherever the memory tool is offered: nothing lasts unless it keeps it.
    // Golaam's own map in a chat, as every other model has it (plugins/identity.mjs); its guide is a skill (the skill tool); a Studio project's chat is told so (identity.mjs studioProjectNote, film R).
    systemPrompt: [GOLAAM_PROMPT, turn && !talkOnly ? golaamMap({ mail: withMail, guide: withSkills }) : '', instructions, turn?.offRecord ? OFF_RECORD_INSTRUCTIONS : turn?.memory, !turn?.offRecord && memoryCall && turn && !talkOnly ? MEMORY_RULE : '', turn && !talkOnly ? studioProjectNote(turn.cwd, home) : ''].filter(Boolean).join('\n\n'),
    ...(talkOnly ? { tools: [] } : {}),
    ...(memoryCall && turn && !talkOnly ? {
      mcpServers: { ...plugins(turn.mcp), golaam: memoryServer(memoryCall, toolCall, env, withBrowser ? browserTool(ask, mode) : null, reach ? reachTool() : null, mediaNames.length ? mediaTools(ask, mode, turn?.cwd, undefined, mediaNames, Boolean(turn?.offRecord)) : [], withBots, documents ? [documentTool(ask, mode, turn?.cwd), formTool(ask, mode, turn?.cwd)] : null, withMail ? mailTool(ask, mode, turn?.cwd) : null, cardAsk(ask, mode), withPlay, withSkills ? skillTool() : null) },
      // Golaam's own notes and work handed off: no question of their own (every run asks as a review).
      // The browser asks by itself before acting, on its own card.
      allowedTools: [MEMORY_TOOL_NAME, ...(withSkills ? [SKILL_TOOL_NAME] : []), ...background, ...(withBrowser ? [BROWSER_TOOL_NAME] : []), ...(reach ? [REACH_TOOL_NAME] : []), ...mediaNames.map(name => `mcp__golaam__${name}`), ...(documents ? DOCUMENT_TOOL_NAMES : []), ...(withMail ? [MAIL_TOOL_NAME] : []), ...(withPlay ? [PLAY_TOOL_NAME] : [])],
    } : {}),
    cwd: turn?.cwd || undefined,
    // What a run nobody watches changed (board 5.1): only in such a run.
    ...(trailHooks(env, turn?.cwd) && !talkOnly ? { hooks: trailHooks(env, turn?.cwd) } : {}),
    // Studio's and Job search's workspaces (golaam/workspaces.mjs): no outside-folder barrier; steps there still follow the mode.
    ...(workspaces.length && !talkOnly ? { additionalDirectories: workspaces } : {}),
    permissionMode: mode,
    // The Agent SDK runs "Bypass" only with this second yes.
    ...(mode === 'bypassPermissions' ? { allowDangerouslySkipPermissions: true } : {}),
    canUseTool: async (toolName, input, options) => {
      if (talkOnly) return { behavior: 'deny', message: 'No steps in this call.' };
      const answer = await ask({ toolName, input, toolUseId: options?.toolUseID ?? null }).catch(() => null);
      if (answer?.behavior !== 'allow') {
        return { behavior: 'deny', message: answer?.message || 'Not allowed in Golaam.' };
      }
      // A question's answers go back in the input, as Claude Code's picker does.
      return {
        behavior: 'allow',
        updatedInput: toolName === 'AskUserQuestion' && answer.answers ? { ...input, answers: answer.answers } : input,
      };
    },
    streamingInput: 'auto',
    // A chat off the record (board "One Golaam", step 3): Claude Code writes no transcript of it at all.
    ...(turn?.offRecord ? { persistSession: false } : {}),
    settingSources: [],
    env: claudeEnv(env, claudeHome),
  };
}

/**
 * The provider. `golaamUrl` and `golaamToken` reach Golaam's server;
 * `claudeHome` is Claude Code's own folder for Golaam.
 */
export function createGolaamClaude(options = {}) {
  const {
    golaamUrl,
    golaamToken,
    claudeHome = path.join(os.homedir(), '.golaam-next', 'claude'),
    fetchImpl = fetch,
    base = createClaudeCode(),
  } = options;

  async function post(route, body) {
    const res = await fetchImpl(new URL(route, golaamUrl), {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-golaam-token': golaamToken ?? '' },
      body: JSON.stringify(body),
    });
    if (!res.ok) throw new Error(`Golaam answered ${res.status}`);
    return res.json();
  }

  // OpenCode session + model -> the Claude session that holds that chat, so the
  // next message continues it instead of replaying the whole chat as text. In
  // memory: after a restart a chat is replayed once, then continued again.
  const claudeSessions = new Map();

  function languageModel(modelId) {
    /**
     * One call's bridge model and prompt. Only a chat's own calls continue a
     * session: they carry OpenCode's tools. A title call carries none, so it
     * neither continues nor is remembered, and never mixes into the chat.
     */
    async function prepare(callOptions) {
      const sessionID = headerOf(callOptions.headers, 'x-session-id') ?? null;
      const turn = sessionID ? await post('/api/engine/claude/turn', { sessionID }).catch(() => null) : null;
      const ask = card => post('/api/engine/claude/ask', { sessionID, ...card });
      const memoryCall = sessionID ? args => post('/api/engine/claude/memory', { sessionID, ...args }) : null;
      const toolCall = sessionID ? (name, args) => post('/api/engine/claude/tool', { sessionID, name, args }).catch(() => null) : null;
      // Fire and forget: a report that cannot reach Golaam never stops a chat.
      const onLimits = info => { post('/api/engine/claude/limits', { info }).catch(() => {}); };
      const talkOnly = !callOptions.tools?.length;
      const settings = settingsFor(turn, { ask, claudeHome, memoryCall, toolCall, onLimits, talkOnly, instructions: ownInstructions(callOptions) });
      // Off the record, Claude kept no transcript to continue: the whole chat goes each time.
      const key = sessionID && !talkOnly && !turn?.offRecord ? `${sessionID}\n${modelId}` : null;
      const resume = key ? claudeSessions.get(key) : undefined;
      const options = withoutSystem(callOptions);
      const pending = resume ? newMessages(options.prompt) : [];
      if (resume && pending.length) {
        settings.resume = resume;
        options.prompt = pending;
      }
      return { model: base.languageModel(modelId, settings), options, key };
    }
    const remember = (key, metadata) => {
      const id = claudeSessionOf(metadata);
      if (key && id) claudeSessions.set(key, id);
    };
    return {
      specificationVersion: 'v3',
      provider: 'golaam-claude-plan',
      modelId,
      supportedUrls: {},
      async doGenerate(callOptions) {
        const { model, options, key } = await prepare(callOptions);
        const result = await model.doGenerate(options);
        remember(key, result?.providerMetadata);
        return result;
      },
      async doStream(callOptions) {
        const { model, options, key } = await prepare(callOptions);
        const result = await model.doStream(options);
        if (!key || !result?.stream?.pipeThrough) return result;
        const stream = result.stream.pipeThrough(new TransformStream({
          transform(part, controller) {
            if (part?.type === 'finish') remember(key, part.providerMetadata);
            controller.enqueue(part);
          },
        }));
        return { ...result, stream };
      },
    };
  }

  const provider = modelId => languageModel(modelId);
  provider.specificationVersion = 'v3';
  provider.languageModel = languageModel;
  return provider;
}
