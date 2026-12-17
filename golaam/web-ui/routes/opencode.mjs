// ─────────────────────────────────────────────────────────────────────────────
// OpenCode as Golaam-Web's engine: one OpenCode server, its events as the page's
// ─────────────────────────────────────────────────────────────────────────────
// The old Golaam-Web ran a warm Golaam CLI per chat and relayed its stream-json
// (removed from golaam-next 2026-10-02). Here the engine is ONE OpenCode server (`serve`, 127.0.0.1,
// a password), started by this server and stopped with it. A chat is an OpenCode
// session; a turn is POST /session/:id/message; what happens during it arrives
// on /global/event and is translated into the page's own events, so the page
// does not change:
//
//   message.part.delta (text part)      -> assistant_delta {index, text}
//   message.part.delta (reasoning part) -> thinking_delta {text}
//   tool part running                   -> tool_call {id, name, input}
//   tool part completed / error         -> tool_result {id, content, isError, …}
//   step-finish                         -> summed for done
//   session.error                       -> error
//   session.status retry                -> retrying {attempt, message, next}
//
// OpenCode's questions (permission.asked, question.asked), from the chat's
// session or any helper it starts, are answered here from the page's Mode
// picker (routes/opencode-modes.mjs); what the mode leaves to the user goes to
// the page's in-chat card through `ask`.
//
// Measured on 2026-09-30 against upstream 2fa3363c92 (golaam/PROGRESS.md): one
// NVIDIA turn with a read, 136 events, the stable event family.
// ─────────────────────────────────────────────────────────────────────────────

import { spawn as nodeSpawn } from 'node:child_process';
import { workspaceDirs } from '../../workspaces.mjs';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { BROWSER_REAL, HELPER_CONFIG, MAIL_SEND, MODES, SKILL_LEARN, cardFor, decide, denyRules, modeAgent, modeRules, questionAnswers, questionCardFor, sessionRules } from './opencode-modes.mjs';
import { lastingFrom, ownSessionRules } from './own-rules.mjs';
import { mergeDeny } from './local-tools.mjs';

/**
 * Off the record (board "One Golaam", step 3; golaam/memory/off-record.mjs):
 * the chat's title from the start (no title call sends its first message again,
 * and it is never shown in Past chats), the tools that keep something beyond the
 * chat as REAL deny rules (hidden from the model; a helper copies them, which is
 * wanted here: they last the chat's life). What the model is told comes from the
 * memory plugin (plugins/memory.mjs OFF_RECORD_INSTRUCTIONS), for both screens.
 */
export const OFF_RECORD_TITLE = 'Off the record';
/**
 * The mark in such a chat's metadata, set at its birth: the Next terminal leaves
 * a marked chat out of its own lists (its chat list and its ↑ history, which
 * OpenCode's terminal keeps itself; OPENCODE_HIDE_SESSION_KEY, open-terminal.ps1).
 */
export const OFF_RECORD_MARK = 'golaamOffRecord';
export const OFF_RECORD_DENY = { tools: ['memory', 'Delegate', 'Schedule', 'message_bot', 'play_picks'], skills: [] };

/**
 * OpenCode's tool names and fields, as the page's tool views know them
 * (public/tool-views.mjs matches Claude Code's: Read with file_path, and so on).
 * A tool not listed keeps its own name and input and opens raw, as an unknown
 * tool always did.
 */
const TOOL_NAMES = {
  read: 'Read', write: 'Write', edit: 'Edit', bash: 'Bash', glob: 'Glob', grep: 'Grep',
  webfetch: 'WebFetch', websearch: 'WebSearch', task: 'Task', todowrite: 'TodoWrite',
};

/**
 * Golaam's own tools as Claude on the plan calls them (its in-process server,
 * providers/claude-plan: mcp__golaam__<name>), under the names every other
 * model's calls carry, so the page draws the same step either way. Seen live
 * 2026-10-01: Claude's MakePicture reached the page as mcp__golaam__MakePicture.
 */
const CLAUDE_GOLAAM_TOOLS = { browser: 'Browser', delegate: 'Delegate', schedule: 'Schedule', reach_fetch: 'ReachFetch' };

export function translateTool(tool, input) {
  const ours = /^mcp__golaam__(.+)$/.exec(String(tool ?? ''));
  if (ours) return { name: CLAUDE_GOLAAM_TOOLS[ours[1]] ?? ours[1], input: input && typeof input === 'object' ? input : {} };
  const name = TOOL_NAMES[tool] ?? tool;
  const i = input && typeof input === 'object' ? input : {};
  if (tool === 'read') return { name, input: { file_path: i.filePath, offset: i.offset, limit: i.limit } };
  if (tool === 'write') return { name, input: { file_path: i.filePath, content: i.content } };
  if (tool === 'edit') {
    return { name, input: { file_path: i.filePath, old_string: i.oldString, new_string: i.newString, replace_all: i.replaceAll } };
  }
  if (tool === 'bash') return { name, input: { command: i.command, timeout: i.timeout, workdir: i.workdir } };
  return { name, input: i };
}

/**
 * Turns one session's OpenCode events into the page's events. Pure: it is fed
 * events and returns [name, data] pairs, so it is tested on recorded events.
 *
 * `media` finds the pictures, videos and speech a tool result names, already
 * checked against what the page may show (the old relay's findImagePaths & co).
 */
export function createTurnTranslator({ sessionID, media = {} }) {
  const partKind = new Map(); // partID -> 'text' | 'reasoning' | …
  const userMessages = new Set();
  const summaries = new Set(); // assistant messages that are a tidy-up's summary, never the answer
  const streamed = new Set(); // text parts that arrived as deltas
  const called = new Set(); // tool callIDs already announced
  const finished = new Set(); // tool callIDs already answered
  const texts = new Map(); // partID -> the text so far, for `result`
  let segment = 0;
  let sawToolSinceText = false;
  const totals = { cost: 0, steps: 0, tokens: { input: 0, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0 } };
  let model = null;

  const find = (fn, content) => (typeof fn === 'function' ? fn(content) : []);

  /** A text part's place: a new paragraph after a tool, else the same one. */
  function indexFor(partID) {
    if (sawToolSinceText) {
      segment += 1;
      sawToolSinceText = false;
    }
    return `${segment}-${partID}`;
  }

  function push(event) {
    const p = event?.properties ?? {};
    const sid = p.sessionID ?? p.part?.sessionID ?? p.info?.sessionID;
    if (sid !== sessionID) return [];
    const out = [];

    if (event.type === 'message.updated' && p.info) {
      if (p.info.role === 'user') userMessages.add(p.info.id);
      if (p.info.role === 'assistant' && p.info.modelID) model = p.info.modelID;
      // A tidy-up (OpenCode's compaction, when a chat fills): its summary is the engine's own note of the
      // chat, an assistant message marked summary. Never drawn as the answer (the user, 2026-11-10: "a report
      // about our chat instead of an answer"); the page is told once, and says so in a line.
      if (p.info.role === 'assistant' && p.info.summary === true && !summaries.has(p.info.id)) {
        summaries.add(p.info.id);
        out.push(['tidied', {}]);
      }
      return out;
    }

    if (event.type === 'message.part.delta') {
      if (userMessages.has(p.messageID) || summaries.has(p.messageID) || p.field !== 'text' || !p.delta) return out;
      const kind = partKind.get(p.partID) ?? 'text';
      if (kind === 'reasoning') out.push(['thinking_delta', { text: p.delta }]);
      else if (kind === 'text') {
        streamed.add(p.partID);
        texts.set(p.partID, (texts.get(p.partID) ?? '') + p.delta);
        out.push(['assistant_delta', { index: indexFor(p.partID), text: p.delta }]);
      }
      return out;
    }

    if (event.type === 'message.part.updated' && p.part) {
      const part = p.part;
      partKind.set(part.id, part.type);
      if (userMessages.has(part.messageID) || summaries.has(part.messageID)) return out;

      // A provider that does not stream sends the finished text only.
      if (part.type === 'text' && part.time?.end && !streamed.has(part.id) && part.text) {
        streamed.add(part.id);
        texts.set(part.id, part.text);
        out.push(['assistant_delta', { index: indexFor(part.id), text: part.text }]);
      }

      if (part.type === 'tool' && part.callID) {
        const state = part.state ?? {};
        if (!called.has(part.callID) && state.status !== 'pending') {
          called.add(part.callID);
          sawToolSinceText = true;
          const t = translateTool(part.tool, state.input);
          out.push(['tool_call', { id: part.callID, name: t.name, input: t.input }]);
        }
        if ((state.status === 'completed' || state.status === 'error') && !finished.has(part.callID)) {
          finished.add(part.callID);
          const isError = state.status === 'error';
          const content = isError ? String(state.error ?? 'The step failed.') : String(state.output ?? '');
          out.push(['tool_result', {
            id: part.callID,
            content,
            isError,
            images: isError ? [] : find(media.findImagePaths, content),
            videos: isError ? [] : find(media.findVideoPaths, content),
            audios: isError ? [] : find(media.findAudioPaths, content),
          }]);
        }
      }

      if (part.type === 'step-finish') {
        totals.steps += 1;
        totals.cost += Number(part.cost) || 0;
        const tk = part.tokens ?? {};
        totals.tokens.input += tk.input ?? 0;
        totals.tokens.output += tk.output ?? 0;
        totals.tokens.reasoning += tk.reasoning ?? 0;
        totals.tokens.cacheRead += tk.cache?.read ?? 0;
        totals.tokens.cacheWrite += tk.cache?.write ?? 0;
      }
      return out;
    }

    // The engine trying again (a model too slow to start, a server busy: OpenCode's own retries, up to 6
    // tries): its terminal shows the reason and the try; the page shows them too (break-it M11).
    if (event.type === 'session.status' && p.status?.type === 'retry') {
      out.push(['retrying', { attempt: p.status.attempt, message: p.status.message, next: p.status.next }]);
      return out;
    }

    if (event.type === 'session.error') {
      const e = p.error;
      // Stop is not a failure: the page already says it stopped.
      if (e?.name === 'MessageAbortedError') return out;
      out.push(['error', { message: e?.data?.message ?? e?.name ?? 'The turn failed.' }]);
      return out;
    }
    return out;
  }

  /** The finished answer's text: the last text part, as the old `result` was. */
  function resultText() {
    const all = [...texts.values()];
    return all.length ? all[all.length - 1] : null;
  }

  return { push, totals, get model() { return model; }, resultText };
}

/**
 * Golaam's OpenCode config, given by env so no file is written: whatever the
 * env already gave, plus every agent asking for everything (HELPER_CONFIG).
 * The "*" key goes last, so it is the rule that wins.
 */
export function configContent(existing, extra = {}) {
  let cfg = {};
  try { cfg = existing ? JSON.parse(existing) : {}; } catch {}
  if (!cfg || typeof cfg !== 'object' || Array.isArray(cfg)) cfg = {};
  const permission = cfg.permission && typeof cfg.permission === 'object' ? { ...cfg.permission } : {};
  delete permission['*'];
  // Folders outside a chat's own that Golaam's work may use without the extra
  // question (golaamPlugins: Studio's workspace), after the env's own rules.
  const outside = extra.permission?.external_directory;
  if (outside && typeof outside === 'object') {
    const theirs = permission.external_directory;
    permission.external_directory = { ...(typeof theirs === 'string' ? { '*': theirs } : theirs && typeof theirs === 'object' ? theirs : {}), ...outside };
  }
  // Golaam's own providers (routes/claude-plan.mjs) and plugins (memory) join the env's.
  const provider = { ...(cfg.provider && typeof cfg.provider === 'object' ? cfg.provider : {}), ...(extra.provider ?? {}) };
  const plugin = [...(Array.isArray(cfg.plugin) ? cfg.plugin : []), ...(Array.isArray(extra.plugin) ? extra.plugin : [])];
  // Services the user added in Settings > Plugins (routes/services.mjs).
  const mcp = { ...(cfg.mcp && typeof cfg.mcp === 'object' ? cfg.mcp : {}), ...(extra.mcp ?? {}) };
  // Golaam's skill folders (golaam/skills: /reach and the other sectors) join the env's.
  const skills = cfg.skills && typeof cfg.skills === 'object' ? { ...cfg.skills } : {};
  // Golaam's own agent (TALK_AGENT) joins the env's.
  const agent = { ...(cfg.agent && typeof cfg.agent === 'object' ? cfg.agent : {}), ...(extra.agent ?? {}) };
  const skillPaths = [...(Array.isArray(skills.paths) ? skills.paths : []), ...(Array.isArray(extra.skills?.paths) ? extra.skills.paths : [])];
  // Every other setting Golaam gives goes as it is, Golaam's winning: OpenCode's
  // paid services off (disabled_providers), sharing off (share). These were
  // dropped until 2026-10-07: only the kinds joined above were passed on.
  const { provider: _p, plugin: _pl, mcp: _m, skills: _s, agent: _a, permission: _perm, ...rest } = extra ?? {};
  return JSON.stringify({
    ...cfg,
    ...rest,
    ...(Object.keys(provider).length ? { provider } : {}),
    ...(plugin.length ? { plugin } : {}),
    ...(Object.keys(mcp).length ? { mcp } : {}),
    ...(skillPaths.length ? { skills: { ...skills, paths: skillPaths } } : {}),
    ...(Object.keys(agent).length ? { agent } : {}),
    permission: { ...permission, ...HELPER_CONFIG.permission },
  });
}

/**
 * OpenCode's data, cache, config and state folders, under golaam-next's home
 * (`<home>/opencode/…`); none without a home (OpenCode's own defaults then).
 */
export function openCodeFolders(home) {
  if (!home) return {};
  const at = sub => path.join(home, 'opencode', sub);
  return { XDG_DATA_HOME: at('data'), XDG_CACHE_HOME: at('cache'), XDG_CONFIG_HOME: at('config'), XDG_STATE_HOME: at('state') };
}

/**
 * The OpenCode agent for Golaam's own model calls (engine.talk: Research's
 * planning and its report): text only. No tools (every one denied, so OpenCode
 * offers none) and its own short prompt instead of OpenCode's coding-agent
 * one, which would tell the model about tools it does not have. Primary, so a
 * chat's task tool never offers it as a helper.
 */
export const TALK_AGENT = 'golaam-talk';

/**
 * golaam-next's own instructions for a message (a phone chat's rules,
 * Research's), marked so they can be told from OpenCode's in the one system
 * block OpenCode sends: Claude on the plan drops OpenCode's (they name tools
 * it does not have) and keeps these (providers/claude-plan, ownInstructions).
 * Measured 2026-10-01: unmarked, Claude never saw them.
 */
export const INSTRUCTIONS_TAG = 'golaam-instructions';
export function markInstructions(text) {
  return `<${INSTRUCTIONS_TAG}>\n${text}\n</${INSTRUCTIONS_TAG}>`;
}
const TALK_AGENT_CONFIG = {
  description: "Golaam's own model calls: text only, no tools",
  mode: 'primary',
  prompt: 'You are a careful assistant. Answer with text only, exactly in the form asked for.',
  permission: { '*': 'deny' },
};

/**
 * Golaam's own OpenCode plugins, by file: memory (golaam/plugins/memory.mjs),
 * given golaam-next's home so it reads the same store as Settings. And its
 * skills folder (golaam/skills): the sectors, each in the "/" menu.
 */
export function golaamPlugins({ repoRoot, home, url, token, keySecret }) {
  const file = name => pathToFileURL(path.join(repoRoot, 'golaam', 'plugins', name)).href;
  // memory: the store and its tool; media: MakePicture, MakeVideo, MakeSpeech, Listen; mail: Mail (Your mail);
  // background: Delegate and Schedule (work that outlasts a chat); browser: Golaam's browser;
  // search: SerperSearch and ExaSearch, each with its key; reach: ReachFetch;
  // skills: the sectors' skills made ready when they run (Studio's workspace);
  // bots: message_bot, a handoff to another bot, through this server (its address and key).
  // play: play_picks, Golaam's picks for Play from the user's own add-ons, through this server too.
  // identity: every model is told it is Golaam (OpenCode's prompts name themselves opencode).
  // tidy-up: after the engine tidies a full chat, "continue" is asked only of a model that was mid-work.
  // trail: what a run nobody watches changed, with a copy of before for Undo (board 5.1; only in such a run).
  // documents: PDFs, Word, Excel and PowerPoint as text for any model (the read tool asks it).
  // keys: a chat's key per request (routes/key-pool.mjs), with a secret of its own, never the page's token;
  //   and in every engine, commands never get the keys (security M2: its shell.env hook, with the home).
  // context-meter: LAST, so it measures the instructions every other plugin has added to (/context).
  // Studio's and Job search's workspaces take no "files outside this folder"
  // question, as the old Golaam's: only those folders, never the rest of the
  // home (its keys).
  return {
    plugin: [[file('memory.mjs'), { home }], file('media.mjs'), [file('mail.mjs'), { home }], [file('background.mjs'), { home }], file('browser.mjs'), file('search.mjs'), file('reach.mjs'), file('skills.mjs'), file('documents.mjs'), [file('identity.mjs'), { home }], file('tidy-up.mjs'), [file('trail.mjs'), { home }], ...(url && token ? [[file('bots.mjs'), { url, token }], [file('play.mjs'), { url, token }]] : []), [file('keys.mjs'), { home, ...(url && keySecret ? { url, secret: keySecret } : {}) }], [file('context-meter.mjs'), { home }]],
    skills: { paths: [path.join(repoRoot, 'golaam', 'skills')] },
    agent: { [TALK_AGENT]: TALK_AGENT_CONFIG },
    ...(home ? { permission: { external_directory: Object.fromEntries(workspaceDirs(home).map(dir => [path.join(dir, '*'), 'allow'])) } } : {}),
  };
}

/**
 * Start and hold one OpenCode server, and run turns on it.
 *
 * `repoRoot` is this checkout (OpenCode's packages live there). `env` is what the
 * server starts with: keys come from it (NVIDIA_API_KEY and so on), and the
 * XDG_* folders decide where OpenCode keeps its data. Nothing here writes a key.
 */
export function createOpenCode({
  repoRoot,
  env = process.env,
  spawn = nodeSpawn,
  fetchImpl = fetch,
  // OpenCode runs on Bun. This server may be running on Node, whose execPath is
  // node.exe, so name Bun unless Bun is what is running.
  bun = process.versions.bun ? process.execPath : 'bun',
  log = () => {},
  // Shows the page's card for a question the chat's mode leaves to the user
  // (approvals.mjs ask): (chatId, {toolName, input, toolUseId}) ->
  // {behavior: 'allow' | 'deny', answers?}. Without one, nothing is allowed.
  ask = async () => ({ behavior: 'deny' }),
  // More OpenCode config and env, read (may be async) each time OpenCode
  // starts: Golaam's own providers (routes/claude-plan.mjs). An env value of
  // undefined takes that variable out.
  extraConfig = () => ({}),
  extraEnv = () => ({}),
  // How long a restart waits for the old OpenCode to be gone.
  restartWaitMs = 15_000,
  // How long one request (or a restart) waits for the engine to be ready. Only the wait: the engine goes on
  // starting, and the next request finds it ready (a new home's first start took 2 min 37 s, 2026-12-14).
  startWaitMs = 90_000,
  onTurnStart = null,
  // Each start (and restart) of the engine: ({url, password}). The Golaam
  // terminal attaches to this same engine with them (routes/server-file.mjs).
  onReady = null,
  // (provider, model) -> true for a model the pickers must not offer: one its
  // provider refused to run (routes/fallback.mjs refuse). Asked on every read.
  hideModel = () => false,
  // (sessionID, 'page' | 'terminal'): a chat started or continued on that screen;
  // the server writes it down for history search (routes/chat-screens.mjs).
  onChatScreen = () => {},
  // Your own lasting rules (routes/permissions.mjs, board "Batch 3", C), read on
  // every ask; and "Always allow" given to an ask, on either screen, to keep.
  ownRules = () => [],
  onAlwaysAllow = () => {},
  // An "Always allow" in words for the page's card ("Run npm test *").
  alwaysWords = () => '',
  // The chats off the record (golaam/memory/off-record.mjs createOffRecord), or none.
  offRecord = null,
}) {
  const password = crypto.randomBytes(18).toString('base64url');
  const auth = `Basic ${Buffer.from(`opencode:${password}`).toString('base64')}`;
  let child = null;
  let base = null;
  let starting = null;
  const listeners = new Set();
  // Golaam-Web chat id -> { sessionID, cwd, mode, rules }: the chat's OpenCode
  // session, and the mode its rules were last set from.
  const chats = new Map();
  // OpenCode session id -> the chat it belongs to: each chat's own session, and
  // the helpers it starts (session.created with a parentID), at any depth.
  const owners = new Map();
  // Chat id -> the turn running in it now: { stop, requestStop }. A Stop can come while the chat is still
  // being set up (no session yet); it is kept here and the message is then never sent (break-it H1, H5:
  // closing the page no longer stops a turn, so Stop is the one way, and it must hold from the first moment).
  const turning = new Map();
  // The Golaam terminal's chats (golaam/terminal, POST /api/terminal/mode): OpenCode
  // session id -> { mode, rules, cwd }, the mode picked in the terminal. Their asks
  // are answered from it here, as a page chat's are; what the mode leaves to the
  // user is left to the terminal's own card. Helpers are found through parents.
  const terminals = new Map();
  const agentRules = new Map(); // folder -> Promise<the agents' rules, by name>
  let eventsAbort = null;

  /** OpenCode's env: this server's, Golaam's extras, its password and config. */
  async function spawnEnv() {
    const out = {
      // Warnings and errors only, as OpenCode's own packaged app runs it (packages/desktop
      // sidecar.ts): at INFO every step's details of every chat (a command, a search, a file's
      // name) went to one log that grows forever (measured 2026-10-23, board "One Golaam", step 3).
      // OPENCODE_LOG_LEVEL in Golaam's own env wins, to look into a problem.
      OPENCODE_LOG_LEVEL: 'WARN',
      ...env,
      ...(await extraEnv()),
      OPENCODE_SERVER_PASSWORD: password,
      OPENCODE_CONFIG_CONTENT: configContent(env.OPENCODE_CONFIG_CONTENT, await extraConfig()),
      // OpenCode otherwise reads Claude Code's own files into every chat: the
      // user's ~/.claude/CLAUDE.md and ~/.claude/skills (and a project's
      // CLAUDE.md; its AGENTS.md still counts). golaam-next never reads Claude
      // Code's folders (golaam/DEVELOPING.md, 2026-10-01).
      OPENCODE_DISABLE_CLAUDE_CODE: '1',
      // OpenCode's own updater never runs inside Golaam (Golaam is updated its own way): from
      // v1.19.5 it offers OpenCode 2.0, which deletes the engine Golaam runs on (2026-10-28).
      OPENCODE_DISABLE_AUTOUPDATE: '1',
      // A chat deleted (off the record above all: board "One Golaam", step 3) leaves no readable
      // bytes in the engine's database: SQLite overwrites deleted content (UPSTREAM-EDITS.md).
      OPENCODE_SECURE_DELETE: '1',
      // OpenCode's own folders (its chats, keys, caches) inside golaam-next's
      // home, always: otherwise they would be OpenCode's defaults, shared with
      // any standalone OpenCode on this machine (golaam/DEVELOPING.md, 2026-10-01).
      ...openCodeFolders(env.GOLAAM_CONFIG_DIR),
    };
    for (const k of Object.keys(out)) if (out[k] === undefined) delete out[k];
    return out;
  }

  /** `port`: 0 for any free one; a restart asks for the one it had (see restart). */
  function start(port = 0) {
    if (starting) return starting;
    starting = spawnEnv().then(childEnv => new Promise((resolve, reject) => {
      const me = spawn(bun, ['run', '--cwd', path.join(repoRoot, 'packages', 'opencode'), 'src/index.ts', 'serve', '--port', String(port), '--hostname', '127.0.0.1'], {
        cwd: repoRoot,
        env: childEnv,
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
      });
      child = me;
      let ready = false;
      let seen = '';
      const onData = d => {
        seen += d.toString();
        const m = /listening on (http:\/\/127\.0\.0\.1:\d+)/.exec(seen);
        if (m && !ready && child === me) {
          ready = true;
          base = m[1];
          log(`[opencode] ${base}`);
          try { onReady?.({ url: base, password }); } catch { /* a note for the terminal; the engine runs regardless */ }
          void followEvents();
          resolve(base);
        }
        if (seen.length > 20_000) seen = seen.slice(-5_000);
      };
      me.stdout.on('data', onData);
      me.stderr.on('data', onData);
      me.on('exit', code => {
        log(`[opencode] exited (${code})`);
        // Only this process's own state: after a restart, a new one may
        // already be running, and must not be forgotten.
        if (child === me) {
          child = null;
          base = null;
          starting = null;
          eventsAbort?.abort();
        }
        // OpenCode colours its errors for a terminal: those codes are taken out, or Activity and
        // the phone show "[91m[1mError: [0m…" (2026-11-26).
        if (!ready) reject(new Error(`Golaam's engine stopped before it was ready (exit ${code}). ${seen.replace(/\u001b\[[0-9;?]*[A-Za-z]/g, '').trim().slice(-400)}`));
      });
    }));
    // A start that fails is not kept, so the next request tries again.
    starting.catch(() => { if (!child) starting = null; });
    return starting;
  }

  /**
   * The engine, waited for at most startWaitMs: past that this wait ends with plain words, and the start goes
   * on (found live 2026-12-14: the old limit failed the start itself, and Golaam stayed stuck once it was ready).
   */
  function ready(started = start()) {
    let timer;
    const late = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error("Golaam's engine is still starting: its first start after installing can take a few minutes. Try again in a moment.")), startWaitMs);
      timer.unref?.();
    });
    return Promise.race([started, late]).finally(() => clearTimeout(timer));
  }

  function stop() {
    eventsAbort?.abort();
    try { child?.kill(); } catch {}
  }

  /**
   * Stop OpenCode and start it again, with its config read afresh (a provider
   * added or removed in Settings). Waits for the old one to be gone first.
   * Chats keep their OpenCode sessions: they live in OpenCode's own data.
   */
  // Restarts take turns (found live 2026-12-16: two close together, from Models for this computer, left two
  // engines running: the second came while the first's engine was being started, before it was spawned, so it
  // saw none to stop). Each waits for the one before; every caller gets the engine its turn started.
  let restarting = Promise.resolve();
  function restart() {
    const turn = restarting.catch(() => {}).then(restartNow);
    restarting = turn;
    return turn;
  }

  async function restartNow() {
    const old = child;
    // Back on the same port: a Next terminal attached to this address (given
    // once, when it opened) keeps working. Taken meanwhile: any free port.
    const port = base ? Number(new URL(base).port) : 0;
    if (old) {
      const gone = new Promise(r => old.once('exit', r));
      stop();
      await Promise.race([gone, new Promise(r => setTimeout(r, restartWaitMs).unref?.())]);
    }
    child = null;
    base = null;
    starting = null;
    agentRules.clear();
    providersKept = null;
    return ready(port ? start(port).catch(() => start(0)) : start());
  }

  // waitAll: no clock of its own (a talk call waits for a model's whole answer). Bun's fetch gives up
  // at 300 s by itself (measured 2026-10-20: ChatGPT Web's road write-up failed "The operation timed
  // out."); OpenCode's own fetches turn that off too (provider.ts, oven-sh/bun#16682). Stop still ends it.
  async function request(route, { method = 'GET', body, directory, signal, waitAll = false } = {}) {
    await ready();
    const url = new URL(route, base);
    if (directory) url.searchParams.set('directory', directory);
    const res = await fetchImpl(url, {
      method,
      signal,
      ...(waitAll ? { timeout: false } : {}),
      headers: { authorization: auth, ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch { data = text; }
    if (!res.ok) throw new Error(`Golaam's engine answered ${res.status} (${method} ${route}): ${String(text).slice(0, 300)}`);
    return data;
  }

  /** One /global/event stream for every folder; each event goes to every listener. */
  async function followEvents() {
    // This stream's own server: after a restart a new one runs, and a stream
    // that reconnected to it too would deliver every event twice.
    const mine = base;
    const abort = new AbortController();
    eventsAbort = abort;
    try {
      const res = await fetchImpl(new URL('/global/event', mine), { headers: { authorization: auth }, signal: abort.signal });
      const dec = new TextDecoder();
      let buf = '';
      for await (const chunk of res.body) {
        buf += dec.decode(chunk, { stream: true });
        let i;
        while ((i = buf.indexOf('\n\n')) >= 0) {
          const block = buf.slice(0, i);
          buf = buf.slice(i + 2);
          const data = block.split('\n').filter(l => l.startsWith('data:')).map(l => l.slice(5).trim()).join('\n');
          if (!data) continue;
          let e;
          try { e = JSON.parse(data); } catch { continue; }
          const event = e.payload ?? e;
          watch(event);
          for (const fn of listeners) fn(event);
        }
      }
    } catch {}
    // The stream ends only when the server does, or on stop(); the same live
    // server gets it back. A stopped stream, or another server, does not.
    if (!abort.signal.aborted && child && base === mine) setTimeout(() => { if (base === mine) void followEvents(); }, 1000).unref?.();
  }

  /**
   * What the engine does itself with OpenCode's events, whichever turn is
   * running: note the helpers a chat starts, and answer every question.
   */
  // Asks still open, by id, so an "Allow always" answered elsewhere (the terminal's card) can be kept.
  const asked = new Map();
  // A command step's own words and folder, by its call id (board 7): OpenCode's ask carries the command
  // only, the step the AI wrote carries why (its description) and where (its workdir).
  const steps = new Map();
  function watch(event) {
    const p = event?.properties ?? {};
    if (event?.type === 'message.part.updated' && p.part?.type === 'tool' && p.part.callID && p.part.state?.input) {
      const { description, workdir } = p.part.state.input;
      steps.set(p.part.callID, { description, workdir });
      if (steps.size > 200) steps.delete(steps.keys().next().value);
    }
    if (event?.type === 'session.created' && p.info?.parentID && owners.has(p.info.parentID)) {
      owners.set(p.info.id, owners.get(p.info.parentID));
    }
    if (event?.type === 'permission.asked') {
      asked.set(p.id, p);
      if (asked.size > 200) asked.delete(asked.keys().next().value);
      void answerPermission(p);
    }
    if (event?.type === 'permission.replied') {
      const req = asked.get(p.requestID);
      asked.delete(p.requestID);
      const lasting = p.reply === 'always' && req ? lastingFrom(req) : [];
      if (lasting.length) {
        try { onAlwaysAllow(lasting); } catch (err) { log(`[opencode] ${err.message}`); }
      }
    }
    if (event?.type === 'question.asked') void answerQuestion(p);
    for (const fn of watchers) {
      try { fn(event); } catch { /* one watcher never stops another */ }
    }
  }

  // Other parts of the server that follow OpenCode's events (routes/services.mjs:
  // a sign-in page OpenCode could not open).
  const watchers = new Set();
  function onEvent(fn) {
    watchers.add(fn);
    return () => watchers.delete(fn);
  }

  /**
   * The chat a session belongs to. Helpers are normally known from their
   * session.created; one that is not (it came before this server followed the
   * events) is looked up through its parents.
   */
  async function ownerOf(sessionID) {
    let id = sessionID;
    for (let depth = 0; id && depth < 16; depth++) {
      if (owners.has(id)) {
        owners.set(sessionID, owners.get(id));
        return owners.get(id);
      }
      id = (await request(`/session/${id}`).catch(() => null))?.parentID;
    }
    return null;
  }

  /** The terminal chat a session belongs to (itself or, for a helper, a parent), or null. */
  async function terminalOf(sessionID) {
    let id = sessionID;
    for (let depth = 0; id && depth < 16; depth++) {
      if (terminals.has(id)) return terminals.get(id);
      id = (await request(`/session/${id}`).catch(() => null))?.parentID;
    }
    return null;
  }

  /**
   * The mode picked in the Golaam terminal for one of its chats: that mode's
   * rules on the chat's session, as the page sets them (runTurn), and the agent
   * to answer with. A page chat's session keeps the page's mode.
   */
  async function setTerminalMode(sessionID, mode) {
    if (!MODES.includes(mode)) throw new Error(`not a mode: ${mode}`);
    const chatId = owners.get(sessionID);
    const chat = chatId != null ? chats.get(chatId) : null;
    if (chat) return { mode: chat.mode, agent: modeAgent(chat.mode), page: true };
    const known = terminals.get(sessionID);
    if (known?.mode !== mode) {
      const cwd = known?.cwd ?? (await request(`/session/${sessionID}`)).directory;
      const rules = modeRules(mode, await rulesOf(cwd, modeAgent(mode)));
      // Off the record (/offrecord): its denials again after the mode's rules, or the mode's "*" would undo them.
      const off = await isOffRecord(sessionID).catch(() => false);
      const denied = off ? denyRules(OFF_RECORD_DENY) : [];
      // OpenCode adds these after the session's old rules; they start with "*", so they govern.
      await request(`/session/${sessionID}`, { method: 'PATCH', body: { permission: [...sessionRules(rules), ...denied, ...ownSessionRules(ownRules())] }, directory: cwd });
      terminals.set(sessionID, { mode, rules: [...rules, ...denied], cwd });
      if (!off) onChatScreen(sessionID, 'terminal');
      // Asks that came before the mode was known (a new chat's fast first step)
      // are answered now; the terminal's card for one goes when it is.
      const waiting = await request('/permission', { directory: cwd }).catch(() => []);
      for (const req of Array.isArray(waiting) ? waiting : []) {
        if ((await ownerOf(req.sessionID).catch(() => null)) == null) await answerForTerminal(req);
      }
    }
    return { mode, agent: modeAgent(mode) };
  }

  /** An ask of a session no page chat owns: answered from its terminal chat's mode, if it has one. */
  async function answerForTerminal(req) {
    const term = await terminalOf(req.sessionID).catch(() => null);
    const reply = term ? decide(term.rules, req, undefined, ownRules()) : 'ask';
    if (reply === 'ask') return;
    await request(`/permission/${req.id}/reply`, { method: 'POST', directory: term.cwd, body: { reply } }).catch(err => log(`[opencode] ${err.message}`));
  }

  /**
   * One of OpenCode's asks: may this step run? Answered from the chat's mode;
   * only what the mode leaves to the user reaches the page. Anything that goes
   * wrong answers no: an ask nobody can answer must not become a yes.
   */
  async function answerPermission(req) {
    const chatId = await ownerOf(req.sessionID).catch(() => null);
    const chat = chatId != null ? chats.get(chatId) : null;
    // A session no chat of this page owns was started by someone else on the
    // same engine (the Golaam terminal): with a mode picked there, what that
    // mode allows or refuses is answered here, and what it leaves to the user
    // is left to the terminal's own card; with none, all of it is left there.
    // Never a yes by default. (Golaam's own background sessions deny every
    // tool, so never ask.)
    if (!chat) return answerForTerminal(req);
    let reply = decide(chat.rules, req, undefined, ownRules());
    let message;
    if (reply === 'ask') {
      // The card offers "Always allow" when the step has a narrow lasting form, and names it.
      const lasting = lastingFrom(req);
      const card = withStep(lasting.length ? { ...cardFor(req), always: alwaysWords(lasting) } : cardFor(req), req, chat.cwd);
      const answer = chat.mode === 'dontAsk' ? null : await ask(chatId, card).catch(() => null);
      reply = answer?.behavior === 'allow' ? 'once' : 'reject';
      if (reply === 'once' && answer?.always && lasting.length) {
        try { onAlwaysAllow(lasting); } catch (err) { log(`[opencode] ${err.message}`); }
      }
      // A refusal that says why (a background task's review: declined, expired,
      // or a command the user changed) reaches the model as OpenCode's feedback.
      if (reply === 'reject' && typeof answer?.message === 'string' && answer.message.trim()) message = answer.message.trim();
      // An email (board "Mail at the desk"): a plain no keeps it as a draft, so only "Change it" says why.
      // A skill to learn the same (break-it M3): a plain Not now is not "the user wants it changed".
      if ((req.permission === MAIL_SEND || req.permission === SKILL_LEARN) && !answer?.change) message = undefined;
      // A browser step for real (board H1): the page's card has a plain no only.
      if (req.permission === BROWSER_REAL) message = undefined;
    }
    const directory = chat.cwd;
    await request(`/permission/${req.id}/reply`, { method: 'POST', directory, body: { reply, ...(message ? { message } : {}) } }).catch(err => log(`[opencode] ${err.message}`));
  }

  /**
   * A command's card with the facts Golaam knows (board 7): the folder it runs in, which the server
   * checked (the chat's, or the step's own workdir from there), and the AI's description, shown as its own.
   */
  function withStep(card, req, cwd) {
    // OpenCode asks "edit" for a new file too (step 7, U5: "Edit brishti-golpo.txt?" for a story never saved).
    if (req.permission === 'edit' && typeof card.input?.file_path === 'string' && card.input.file_path) {
      const file = path.resolve(cwd, card.input.file_path);
      return fs.existsSync(file) ? card : { ...card, input: { ...card.input, isNew: true } };
    }
    if (req.permission !== 'bash') return card;
    const step = steps.get(req.tool?.callID) ?? {};
    const folder = typeof step.workdir === 'string' && step.workdir.trim() ? path.resolve(cwd, step.workdir) : cwd;
    const description = typeof step.description === 'string' ? step.description.trim() : '';
    return { ...card, input: { ...card.input, ...(folder ? { folder } : {}), ...(description ? { description } : {}) } };
  }

  /** The model's multiple-choice question: the page's question card answers it. */
  async function answerQuestion(req) {
    const chatId = await ownerOf(req.sessionID).catch(() => null);
    const chat = chatId != null ? chats.get(chatId) : null;
    // As above: another screen's session (the Golaam terminal) answers its own,
    // except under Never ask, which skips questions as on the page.
    if (!chat) {
      const term = await terminalOf(req.sessionID).catch(() => null);
      if (term?.mode === 'dontAsk') await request(`/question/${req.id}/reject`, { method: 'POST', directory: term.cwd }).catch(err => log(`[opencode] ${err.message}`));
      return;
    }
    const answer = chat.mode !== 'dontAsk' ? await ask(chatId, questionCardFor(req)).catch(() => null) : null;
    const directory = chat.cwd;
    const done = answer?.behavior === 'allow' && answer.answers
      ? request(`/question/${req.id}/reply`, { method: 'POST', directory, body: { answers: questionAnswers(req, answer.answers) } })
      : request(`/question/${req.id}/reject`, { method: 'POST', directory });
    await done.catch(err => log(`[opencode] ${err.message}`));
  }

  /**
   * For a provider that runs its own tools (routes/claude-plan.mjs): the chat
   * an OpenCode session belongs to, its mode and folder; null if none.
   */
  async function chatFor(sessionID) {
    const chatId = await ownerOf(sessionID);
    const chat = chatId != null ? chats.get(chatId) : null;
    return chat ? { chatId, mode: chat.mode, cwd: chat.cwd } : null;
  }

  /**
   * Ask the user about a step such a provider would run, in its chat's card.
   * "Never ask" answers no without a card; no chat answers no.
   */
  async function askFor(sessionID, card) {
    const chat = await chatFor(sessionID);
    if (!chat || chat.mode === 'dontAsk') return { behavior: 'deny', message: 'Not allowed in this mode.' };
    return ask(chat.chatId, card);
  }

  /** An agent's own rules in a folder (GET /agent); none if they cannot be read. */
  async function rulesOf(cwd, agent) {
    if (!agentRules.has(cwd)) {
      agentRules.set(cwd, request('/agent', { directory: cwd })
        .then(list => new Map((Array.isArray(list) ? list : []).map(a => [a.name, a.permission ?? []])))
        .catch(() => { agentRules.delete(cwd); return new Map(); }));
    }
    return (await agentRules.get(cwd)).get(agent) ?? [];
  }

  /**
   * One turn. `send(name, data)` is the page's event stream. Resolves when the
   * turn is over, with what `done` needs. `mode` is the page's Mode picker.
   */
  async function runTurn({ chatId, cwd, provider, model, message, signal, send, media, mode, resume, system, variant, synthetic, deny, owner, offRecord: asked = false }) {
    const started = Date.now();
    // Stop from here on, before the session exists too; requestStop is armed once it does (below).
    const turn = { stop: false, requestStop: () => { turn.stop = true; } };
    if (chatId) turning.set(chatId, turn);
    try {
      return await runTurnIn(turn, { chatId, cwd, provider, model, message, signal, send, media, mode, resume, system, variant, synthetic, deny, owner, asked, started });
    } finally {
      if (turning.get(chatId) === turn) turning.delete(chatId);
    }
  }

  async function runTurnIn(turn, { chatId, cwd, provider, model, message, signal, send, media, mode, resume, system, variant, synthetic, deny, owner, asked, started }) {
    mode = MODES.includes(mode) ? mode : 'default';
    // Off the record only from a chat's very first message (a chat that already
    // read the memory cannot become one that never did); once it is, it stays.
    const off = Boolean(offRecord) && (chats.has(chatId) ? Boolean(chats.get(chatId).offRecord) : asked && !resume);
    if (off) {
      deny = mergeDeny(deny ?? { tools: [], skills: [] }, OFF_RECORD_DENY);
    }
    // What a bot may not use (golaam/bots/store.mjs off): REAL deny rules after
    // the mode's, so OpenCode hides those tools from the model and a helper
    // keeps them out too. Sent again after every mode change: OpenCode appends
    // a PATCH's rules, and a mode's "*" ask would otherwise come after them.
    const denied = denyRules(deny);
    // Your "never" kinds (board "Batch 3", C): the engine asks first, so even a mode that allows by itself meets them.
    const ownAsks = ownSessionRules(ownRules());
    const denyKey = JSON.stringify([denied, ownAsks]);
    const permission = rules => [...sessionRules(rules), ...denied, ...ownAsks];
    // A chat keeps the folder it started in: OpenCode files a session under its
    // directory, and asking about it from another one finds nothing.
    let chat = chats.get(chatId);
    if (!chat && resume) {
      // A past chat picked to continue (Past chats), or a bot's one chat: its
      // own OpenCode session, in its own folder, with this mode's rules from
      // this message on.
      const rules = modeRules(mode, await rulesOf(cwd, modeAgent(mode)));
      await request(`/session/${resume}`, { method: 'PATCH', body: { permission: permission(rules) }, directory: cwd });
      chat = { sessionID: resume, cwd, mode, rules: [...rules, ...denied], denyKey };
      chats.set(chatId, chat);
      owners.set(resume, chatId);
      onChatScreen(resume, 'page');
    } else if (!chat) {
      const rules = modeRules(mode, await rulesOf(cwd, modeAgent(mode)));
      const s = await request('/session', { method: 'POST', body: { ...(off ? { title: OFF_RECORD_TITLE, metadata: { [OFF_RECORD_MARK]: true } } : {}), permission: permission(rules) }, directory: cwd });
      // Listed before the first message, so its very first turn reads no memory;
      // if it cannot be listed, it never starts (and leaves no empty chat behind).
      if (off) {
        try {
          offRecord.add({ session: s.id, chat: chatId, cwd });
        } catch (err) {
          await request(`/session/${s.id}`, { method: 'DELETE', directory: cwd }).catch(() => {});
          throw new Error(`This chat could not be kept off the record, so it was not started: ${err.message}`);
        }
      }
      chat = { sessionID: s.id, cwd, mode, rules: [...rules, ...denied], denyKey, ...(off ? { offRecord: true } : {}) };
      chats.set(chatId, chat);
      owners.set(s.id, chatId);
      if (!off) onChatScreen(s.id, 'page');
    } else if (chat.mode !== mode || (chat.denyKey ?? '[[],[]]') !== denyKey) {
      // A mode changed mid-chat (or a bot's switches) counts from this message.
      // OpenCode adds these rules after the old ones, and they start with "*",
      // so they govern.
      const rules = modeRules(mode, await rulesOf(chat.cwd, modeAgent(mode)));
      await request(`/session/${chat.sessionID}`, { method: 'PATCH', body: { permission: permission(rules) }, directory: chat.cwd });
      chat.mode = mode;
      chat.rules = [...rules, ...denied];
      chat.denyKey = denyKey;
    }
    const sessionID = chat.sessionID;
    cwd = chat.cwd;
    // The page keeps the engine's own id for its chat (break-it H5): a reload, a restart or Past chats
    // finds the same chat by it. Off the record keeps nothing, so it is never told.
    if (!chat.offRecord) send?.('engine_chat', { id: sessionID });
    // Which provider and model this chat's session runs on, for the tools it
    // calls (routes/last-model.mjs), and which bot owns it (`owner`,
    // golaam/bots), noted BEFORE the message: the memory plugin reads it to
    // pick the bot's own memory for this very turn.
    try { await onTurnStart?.({ chatId, sessionID, provider, model, owner }); } catch { /* only a note */ }
    const tr = createTurnTranslator({ sessionID, media });
    const listen = event => { for (const [name, data] of tr.push(event)) send(name, data); };
    listeners.add(listen);
    // A Stop in the same moment the message goes out can reach OpenCode first, when there is nothing to
    // stop yet: it is said once more a second later if the turn still runs (break-it H1).
    let settled = false;
    const abortSession = () => { void request(`/session/${sessionID}/abort`, { method: 'POST', directory: cwd }).catch(() => {}); };
    const onAbort = () => {
      abortSession();
      setTimeout(() => { if (!settled) abortSession(); }, 1000).unref?.();
    };
    signal?.addEventListener('abort', onAbort, { once: true });
    // Stop (engine.abort) now reaches the session; one that came during set-up is honoured below.
    turn.requestStop = () => { turn.stop = true; onAbort(); };
    let final = null;
    let failure = null;
    try {
      // "/name arguments" naming one of OpenCode's commands runs as that command
      // (its template, agent and model), as OpenCode's own clients do; any other
      // text, a "/" one included, is a message.
      const slash = /^\s*\/([A-Za-z0-9_.:-]+)(?:\s+([\s\S]*))?$/.exec(message);
      const command = slash && (await commands(cwd).catch(() => [])).some(c => c.name === slash[1]) ? slash[1] : null;
      // Stopped while the chat was being set up (break-it H1): that `abort` fired before anything listened,
      // so the message is never sent and nothing runs on unseen.
      if (!signal?.aborted && !turn.stop) final = command
        // A turn's one request lasts the whole turn, every step of it: no clock of its own (request's waitAll).
        ? await request(`/session/${sessionID}/command`, {
          method: 'POST',
          directory: cwd,
          waitAll: true,
          body: {
            command,
            arguments: (slash[2] ?? '').trim(),
            agent: modeAgent(chat.mode),
            ...(provider && model ? { model: `${provider}/${model}` } : {}),
          },
        })
        : await request(`/session/${sessionID}/message`, {
          method: 'POST',
          directory: cwd,
          waitAll: true,
          body: {
            ...(provider && model ? { model: { providerID: provider, modelID: model } } : {}),
            agent: modeAgent(chat.mode),
            // Rules that travel apart from what was said (a phone chat's).
            ...(system ? { system: markInstructions(system) } : {}),
            // An effort level (the phone's /effort): OpenCode's variant of that name, if the model has one.
            ...(variant ? { variant } : {}),
            // A message Golaam sends by itself (a task's report): hidden from the transcript.
            parts: [{ type: 'text', text: message, ...(synthetic ? { synthetic: true } : {}) }],
          },
        });
    } catch (err) {
      failure = err;
    } finally {
      settled = true;
      signal?.removeEventListener('abort', onAbort);
      // Late events for this turn (the last part updates) arrive just after the
      // answer; give them a moment before letting go.
      await new Promise(r => setTimeout(r, 150));
      listeners.delete(listen);
    }
    const error = failure?.message ?? (final?.info?.error && final.info.error.name !== 'MessageAbortedError'
      ? (final.info.error.data?.message ?? final.info.error.name)
      : null);
    return {
      sessionID,
      durationMs: Date.now() - started,
      numTurns: tr.totals.steps,
      result: tr.resultText(),
      isError: !!error,
      error,
      model: final?.info?.modelID ?? tr.model,
      cost: tr.totals.cost,
      tokens: tr.totals.tokens,
      // For a failure (routes/fallback.mjs): OpenCode's own error (its status
      // code, retry-after, body) and the user's message it answered, so the
      // message can be taken back and sent to another model.
      errorData: error ? (final?.info?.error ?? { name: 'RequestError', data: { message: error } }) : null,
      userMessageID: final?.info?.parentID ?? null,
      // Whether this chat is off the record: the page shows what the engine holds, not what it asked for.
      offRecord: Boolean(chat.offRecord),
    };
  }

  // ---------- the "/" menu: OpenCode's commands ----------

  /**
   * OpenCode's commands for a folder (its own, a project's .opencode/command,
   * skills, MCP prompts), kept a minute per folder. Every one runs from the
   * page (POST /session/:id/command), so all are runnable.
   */
  const commandsKept = new Map(); // folder -> { at, promise }
  function commands(directory) {
    const key = directory ?? '';
    const kept = commandsKept.get(key);
    if (kept && Date.now() - kept.at < 60_000) return kept.promise;
    const promise = request('/command', { directory }).then(list => (Array.isArray(list) ? list : []).map(c => ({
      name: c.name,
      description: c.description ?? '',
      runnable: true,
      source: c.source ?? 'command',
    })));
    commandsKept.set(key, { at: Date.now(), promise });
    promise.catch(() => commandsKept.delete(key));
    return promise;
  }

  // ---------- past chats (the page's Chats list), from OpenCode's sessions ----------

  /** The hidden first line of a message from the phone (src/utils/transcriptView.ts PHONE_MARK). */
  const PHONE_MARK = '<!-- golaam: from=telegram -->';

  /**
   * Past chats, newest first: OpenCode's sessions in every folder (its
   * cross-project list), without helpers' sessions (they have a parent).
   * In the old list's shape: { id, title, cwd, lastModified, createdAt, source }.
   */
  async function listSessions(limit = 40, offset = 0) {
    const rows = await request(`/experimental/session?roots=true&limit=${Math.max(1, limit + offset)}`);
    return {
      sessions: (Array.isArray(rows) ? rows : [])
        // Off the record: never in Past chats.
        .filter(s => !s.parentID && !offRecord?.listed(s.id))
        .slice(offset, offset + limit)
        .map(s => ({
          id: s.id,
          // A model's title can come as Markdown ("**Trip plan**", "# Trip plan": seen with Claude and ChatGPT): shown plain.
          title: (s.title || '').replace(/^\s*#{1,6}\s+/, '').replace(/^\s*\*\*([\s\S]*?)\*\*\s*$/, '$1').trim() || 'untitled chat',
          cwd: s.directory ?? null,
          lastModified: s.time?.updated ?? s.time?.created ?? null,
          createdAt: s.time?.created ? new Date(s.time.created).toISOString() : null,
          gitBranch: null,
          source: 'web',
          // Its tags (routes/tags.mjs: OpenCode's metadata for the chat), for the Past chats panel.
          tags: Array.isArray(s.metadata?.golaamTags) ? s.metadata.golaamTags.filter(t => typeof t === 'string') : [],
          // Its colour (routes/chat-color.mjs, board "Batch 3", A), for the dot beside it.
          color: typeof s.metadata?.golaamColor === 'string' ? s.metadata.golaamColor : null,
        })),
    };
  }

  /**
   * One past chat as the page replays it (transcript.mjs replayTranscript):
   * your messages, its answers, and its steps with their results, named as a
   * live turn names them (translateTool). Thinking is left out, as before.
   */
  // `cwd`: the chat's folder when it is known (a chat off the record is never in Past chats to find it).
  async function transcript(id, cwd) {
    const found = cwd ? { cwd } : (await listSessions(500, 0)).sessions.find(s => s.id === id);
    let messages;
    try {
      messages = await request(`/session/${id}/message`, { directory: found?.cwd ?? undefined });
    } catch {
      return { ok: false, gone: !found, entries: [] };
    }
    const entries = [];
    let fromPhone = false;
    const at = t => (t ? new Date(t).toISOString() : undefined);
    for (const m of Array.isArray(messages) ? messages : []) {
      const info = m.info ?? {};
      const parts = m.parts ?? [];
      if (info.role === 'user') {
        let text = parts.filter(p => p.type === 'text' && !p.synthetic).map(p => p.text).join('\n').trim();
        // A message from the phone carries a hidden first line (tasks.ts conversationPrompt);
        // the page shows "from your phone" and never the line.
        const phone = text.startsWith(PHONE_MARK);
        if (phone) {
          text = text.slice(PHONE_MARK.length).replace(/^\s*\n/, '').trim();
          fromPhone = true;
        }
        if (text) entries.push({ kind: 'user', text, at: at(info.time?.created), ...(phone ? { phone: true } : {}) });
        continue;
      }
      // A tidy-up's summary is the engine's note, not an answer (createTurnTranslator): a past chat shows the line.
      if (info.summary === true) {
        entries.push({ kind: 'tidied', at: at(info.time?.completed ?? info.time?.created) });
        continue;
      }
      for (const p of parts) {
        if (p.type === 'text' && p.text?.trim()) {
          // reply: the message it answers (a desk turn's hidden one: server.js puts its facts under it).
          entries.push({ kind: 'text', text: p.text, at: at(p.time?.end ?? info.time?.completed ?? info.time?.created), model: info.modelID, ...(info.parentID ? { reply: info.parentID } : {}) });
        } else if (p.type === 'tool' && p.callID) {
          const state = p.state ?? {};
          const t = translateTool(p.tool, state.input);
          entries.push({ kind: 'tool', id: p.callID, name: t.name, input: t.input, at: at(state.time?.start), model: info.modelID });
          if (state.status === 'completed' || state.status === 'error') {
            const isError = state.status === 'error';
            entries.push({ kind: 'result', id: p.callID, text: isError ? String(state.error ?? 'The step failed.') : String(state.output ?? ''), isError, at: at(state.time?.end) });
          }
        }
      }
    }
    // Still answering (a page reloaded mid-answer, break-it H5): the page says so and looks again.
    const status = await request('/session/status', { directory: found?.cwd ?? undefined }).catch(() => null);
    const busy = status?.[id]?.type === 'busy' || status?.[id]?.type === 'retry';
    // Its folder too: a reloaded page shows where the chat works (break-it H5).
    return { ok: true, entries, ...(fromPhone ? { phone: true } : {}), ...(busy ? { busy: true } : {}), ...(found?.cwd ? { cwd: found.cwd } : {}) };
  }

  /** Delete a past chat: OpenCode deletes the session; a chat holding it lets go. */
  async function deleteSession(id) {
    const found = (await listSessions(500, 0)).sessions.find(s => s.id === id);
    try {
      await request(`/session/${id}`, { method: 'DELETE', directory: found?.cwd ?? undefined });
    } catch (err) {
      return { deleted: false, note: `Golaam's engine did not delete it: ${err.message}` };
    }
    for (const [chatId, chat] of chats) if (chat.sessionID === id) forget(chatId);
    return { deleted: true };
  }

  /**
   * One model call for Golaam's own work (Research): a message in, the answer's
   * text out, through OpenCode like every chat, on TALK_AGENT. In a session of
   * its own, titled up front (so no title call is spent on it) and deleted
   * afterwards, so it never shows in Past chats. Throws with the model's error.
   * `fork`: a chat's session to start from instead (/btw, board "Batch 1", C): a
   * copy of it (OpenCode's fork) without an answer still being written, so the
   * model knows the chat; the copy is deleted, the chat itself is not touched.
   */
  // A talk call given no folder (the Applications box, Insights) works in one of Golaam's own:
  // left to OpenCode it worked in its own, the repo, and sent its builder file (AGENTS.md) with
  // every call (found live 2026-10-20, step 3's test set).
  const talkDir = env.GOLAAM_CONFIG_DIR ? path.join(env.GOLAAM_CONFIG_DIR, 'talk') : undefined;
  async function talk({ cwd, provider, model, system, message, signal, variant, fork }) {
    if (!cwd && talkDir) {
      fs.mkdirSync(talkDir, { recursive: true });
      cwd = talkDir;
    }
    let s;
    if (fork) {
      const msgs = await request(`/session/${fork}/message`, { directory: cwd });
      const last = Array.isArray(msgs) ? msgs.at(-1)?.info : undefined;
      const unfinished = last?.role === 'assistant' && !last.time?.completed ? last.id : undefined;
      s = await request(`/session/${fork}/fork`, { method: 'POST', body: unfinished ? { messageID: unfinished } : {}, directory: cwd });
      // A copy has no parent: a copy of a chat off the record is listed itself while it lives.
      if (offRecord?.listed(fork)) {
        try {
          offRecord.add({ session: s.id, cwd });
        } catch (err) {
          await request(`/session/${s.id}`, { method: 'DELETE', directory: cwd }).catch(() => {});
          throw err;
        }
      }
    } else {
      s = await request('/session', { method: 'POST', body: { title: 'Golaam', permission: [{ permission: '*', pattern: '*', action: 'deny' }] }, directory: cwd });
    }
    const onAbort = () => { void request(`/session/${s.id}/abort`, { method: 'POST', directory: cwd }).catch(() => {}); };
    signal?.addEventListener('abort', onAbort, { once: true });
    try {
      const final = await request(`/session/${s.id}/message`, {
        method: 'POST',
        directory: cwd,
        waitAll: true,
        body: {
          ...(provider && model ? { model: { providerID: provider, modelID: model } } : {}),
          agent: TALK_AGENT,
          ...(system ? { system: markInstructions(system) } : {}),
          ...(variant ? { variant } : {}),
          parts: [{ type: 'text', text: message }],
        },
      });
      const failed = final?.info?.error;
      // The engine's error rides along (engineError), so a check sorts it as a failed chat is (board E).
      if (failed) throw Object.assign(new Error(failed.data?.message ?? failed.name ?? 'The model failed.'), { engineError: failed });
      const text = (Array.isArray(final?.parts) ? final.parts : []).filter(p => p?.type === 'text' && !p.synthetic).map(p => p.text ?? '').join('').trim();
      if (!text) throw new Error('The model returned an empty response.');
      return text;
    } finally {
      signal?.removeEventListener('abort', onAbort);
      const gone = await request(`/session/${s.id}`, { method: 'DELETE', directory: cwd }).then(() => true, () => false);
      // Still listed if it could not be deleted: the next start erases it.
      if (gone && fork) offRecord?.remove(s.id);
    }
  }

  /** Off the record: the session, or a session above it (a helper's parent), is listed. */
  function isOffRecord(sessionID) {
    if (!offRecord) return Promise.resolve(false);
    return offRecord.isOff(sessionID, async id => (await request(`/session/${id}`).catch(() => null))?.parentID ?? null);
  }

  /**
   * The Next terminal's /offrecord: a new chat off the record, made here before
   * its first message (so its very first answer reads no memory), in the
   * terminal's folder: titled, marked, its denials set, listed with the window
   * it was started in (closing that window erases it, routes/off-record.mjs).
   * The terminal then opens it and sets its mode (setTerminalMode keeps the
   * denials). If it cannot be listed, it is not started.
   */
  async function startOffRecord({ cwd, window = null }) {
    if (!offRecord) throw new Error('Off the record is not available here.');
    const s = await request('/session', { method: 'POST', body: { title: OFF_RECORD_TITLE, metadata: { [OFF_RECORD_MARK]: true }, permission: denyRules(OFF_RECORD_DENY) }, directory: cwd });
    try {
      offRecord.add({ session: s.id, cwd, window });
    } catch (err) {
      await request(`/session/${s.id}`, { method: 'DELETE', directory: cwd }).catch(() => {});
      throw new Error(`This chat could not be kept off the record, so it was not started: ${err.message}`);
    }
    return { sessionID: s.id };
  }

  /** Forget a chat (New chat): its OpenCode session stays on disk as history. */
  function forget(chatId) {
    chats.delete(chatId);
    // Its helpers' asks, if any are still coming, now find no chat: refused.
    for (const [id, owner] of owners) if (owner === chatId) owners.delete(id);
  }

  /** The chats this engine holds now, for the reports watcher (routes/reports.mjs). */
  function openChats() {
    return [...chats].map(([chatId, chat]) => ({ chatId, sessionID: chat.sessionID, cwd: chat.cwd, mode: chat.mode }));
  }

  function sessionFor(chatId) {
    return chats.get(chatId)?.sessionID ?? null;
  }

  /**
   * Tie a page chat to one of the engine's chats without a message (break-it H5: a reload, a restart, a
   * chat from Past chats). Its mode's rules are set by the next turn (mode unknown here: runTurn PATCHes).
   */
  function attach(chatId, sessionID, cwd) {
    if (!chatId || !sessionID || chats.get(chatId)?.sessionID === sessionID) return;
    chats.set(chatId, { sessionID, cwd, mode: null, rules: [], denyKey: null });
    owners.set(sessionID, chatId);
    onChatScreen(sessionID, 'page');
  }

  /**
   * Stop the turn in flight for a chat (the Stop button). True if it had one. A turn still being set up
   * (its session not made yet) is stopped too: it then never sends its message (break-it H1).
   */
  async function abort(chatId) {
    const turn = turning.get(chatId);
    if (turn) {
      turn.requestStop();
      return true;
    }
    const chat = chats.get(chatId);
    if (!chat) return false;
    await request(`/session/${chat.sessionID}/abort`, { method: 'POST', directory: chat.cwd }).catch(() => {});
    return true;
  }

  /** The providers OpenCode can answer with now (a key or sign-in present), and their models. */
  // OpenCode's /provider answer is its whole catalogue (~6.5 MB): measured
  // 2026-10-01, 25 s the first time and ~2 s after. Kept for a minute (the
  // pickers and the usage strip all ask), and forgotten on restart, when a
  // provider was added or removed.
  let providersKept = null; // { at, promise }
  const PROVIDERS_TTL_MS = 60_000;

  /** OpenCode's GET /provider answer itself ({all, connected, default}), kept as above. */
  async function catalog() {
    if (!providersKept || Date.now() - providersKept.at >= PROVIDERS_TTL_MS) {
      const promise = request('/provider');
      providersKept = { at: Date.now(), promise };
      promise.catch(() => { if (providersKept?.promise === promise) providersKept = null; });
    }
    return providersKept.promise;
  }

  async function providers() {
    const list = readProviders(await catalog());
    return list.map(p => ({ ...p, models: p.models.filter(m => !hideModel(p.id, m)) }));
  }

  function readProviders(data) {
    const connected = new Set(data.connected ?? []);
    // OpenCode Zen reports "connected" with no key, but its free tier answers a
    // build of this repo 403 "can only be used from within OpenCode" (seen
    // 2026-09-30). Listed only with a key of its own.
    return (data.all ?? [])
      .filter(p => connected.has(p.id) && (p.id !== 'opencode' || env.OPENCODE_API_KEY))
      // A model marked golaamHidden works for OpenCode only (ChatGPT Web's titles
      // model, routes/chatgpt-web.mjs): never offered in the picker.
      .map(p => ({ id: p.id, name: p.name, models: Object.keys(p.models ?? {}).filter(id => !p.models[id]?.options?.golaamHidden), default: data.default?.[p.id] ?? null }));
  }

  /** The engine's default model ("provider/model"): the one Golaam named in its config (engine-config.mjs), or null. */
  async function defaultModel() {
    const config = await request('/config');
    return typeof config?.model === 'string' && config.model ? config.model : null;
  }

  /** Your rules changed (routes/permissions.mjs): the terminal's chats get the new "never" kinds now; a page chat on its next message. */
  async function ownRulesChanged() {
    const asks = ownSessionRules(ownRules());
    for (const [sessionID, t] of terminals) {
      await request(`/session/${sessionID}`, { method: 'PATCH', body: { permission: [...sessionRules(t.rules), ...asks] }, directory: t.cwd }).catch(err => log(`[opencode] ${err.message}`));
    }
  }

  return { start, stop, restart, request, runTurn, talk, forget, sessionFor, attach, abort, providers, defaultModel, catalog, chatFor, askFor, setTerminalMode, onEvent, listSessions, transcript, deleteSession, commands, openChats, ownRulesChanged, isOffRecord, startOffRecord };
}
