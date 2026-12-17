// ─────────────────────────────────────────────────────────────────────────────
// Claude on the user's own plan: its token, the OpenCode config that adds it,
// Settings' routes, and the two questions its provider asks this server
// ─────────────────────────────────────────────────────────────────────────────
// The provider itself is golaam/providers/claude-plan/index.mjs (OpenCode loads
// it by file path). It asks this server, per call, what mode the chat is in and
// where it works (POST /api/engine/claude/turn), and to ask the user what Claude
// Code would ask (POST /api/engine/claude/ask). Both go through the engine, so
// a chat is found the same way as for every other provider, and the user's
// answer comes from the same in-chat card.
//
// For the user's OWN use only (Anthropic does not allow a product to offer
// claude.ai login to others). On when a plan token from `claude setup-token`
// is saved: Settings > Accounts & models (board 2026-10-01, frames A-C;
// sections/claude-plan.mjs) writes it to <Golaam's home>/claude-plan.env;
// Remove deletes it. The engine is restarted so the picker follows at once.
// ─────────────────────────────────────────────────────────────────────────────

import fsp from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { OFF_RECORD_MEMORY } from '../../plugins/memory.mjs';

/** What Claude's Delegate, Schedule and message_bot answer in a chat off the record. */
export const OFF_RECORD_TOOL = 'Not in this chat: it is off the record, so nothing that lasts beyond it can be set up or handed off from here.';

/** The provider's id in OpenCode, and the models it offers. */
export const CLAUDE_PLAN_ID = 'claude-plan';
// Haiku is here for chat titles too: OpenCode titles a new chat with the
// provider's small model (family "claude-haiku"), else with the chat's own
// model; seen live 2026-09-30, without Haiku every new chat made a second,
// full Opus call on the plan just for its title.
const MODELS = {
  'claude-opus-5-5': { name: 'Claude Opus 5.5', family: 'claude-opus' },
  'claude-sonnet-5-5': { name: 'Claude Sonnet 5.5', family: 'claude-sonnet' },
  'claude-haiku-4-5': { name: 'Claude Haiku 4.5', family: 'claude-haiku' },
};

const TOKEN_KEY = 'CLAUDE_CODE_OAUTH_TOKEN';
const FILE_HEAD = [
  "# Golaam: Claude on your plan (your own use only).",
  "# Written by Settings > Accounts & models; Remove there deletes this file.",
  "# It is used only for asking Claude questions, and only on this computer.",
].join('\n');

/**
 * A token as `claude setup-token` prints it: one word of printable characters.
 * Anything else (spaces, line breaks, an empty paste) is refused before saving.
 */
export function cleanToken(value) {
  if (typeof value !== 'string') return null;
  const t = value.trim();
  return t.length >= 20 && t.length <= 2000 && /^[\x21-\x7e]+$/.test(t) ? t : null;
}

/** The plan token in a claude-plan.env text, or null. */
export function tokenIn(text) {
  const m = /^\s*CLAUDE_CODE_OAUTH_TOKEN\s*=\s*(\S+)\s*$/m.exec(String(text ?? ''));
  return m ? cleanToken(m[1]) : null;
}

/** The token's file in Golaam's own home: read, save, remove. */
export function createClaudePlanStore({ configHome }) {
  const file = path.join(configHome, 'claude-plan.env');
  return {
    file,
    async token() {
      return tokenIn(await fsp.readFile(file, 'utf8').catch(() => ''));
    },
    async save(token) {
      await fsp.mkdir(configHome, { recursive: true });
      await fsp.writeFile(file, `${FILE_HEAD}\n${TOKEN_KEY}=${token}\n`, { encoding: 'utf8', mode: 0o600 });
    },
    async remove() {
      await fsp.rm(file, { force: true });
    },
  };
}

/**
 * The plan's limits as Claude last reported them. Claude Code reports them
 * with every message (the Agent SDK's rate_limit_event; measured 2026-10-01:
 * {status, rateLimitType, utilization 0-1, resetsAt epoch s, unifiedWindows:
 * {five_hour, seven_day, ...: {utilization, resetsAt}}}), the wrapper passes
 * them here, and the usage strip reads them. Kept in Golaam's home so the
 * strip still has them after a restart; Remove deletes them with the token.
 */
export function createClaudeLimits({ configHome, now = () => Date.now() }) {
  const file = path.join(configHome, 'claude-plan-limits.json');
  let latest = null;
  let loaded = false;
  async function load() {
    if (loaded) return;
    loaded = true;
    try { latest = JSON.parse(await fsp.readFile(file, 'utf8')); } catch { latest = null; }
  }
  return {
    async record(info) {
      if (!info || typeof info !== 'object') return;
      await load();
      latest = { info, at: now() };
      await fsp.mkdir(configHome, { recursive: true }).catch(() => {});
      await fsp.writeFile(file, JSON.stringify(latest), 'utf8').catch(() => {});
    },
    async latest() {
      await load();
      return latest;
    },
    async clear() {
      latest = null;
      loaded = true;
      await fsp.rm(file, { force: true });
    },
  };
}

/**
 * The OpenCode config that adds the provider, or {} without a token.
 * `url` and `token` reach this server; `claudeHome` is Claude Code's own
 * folder for Golaam (never the user's ~/.claude). The plan token is NOT in
 * the config: OpenCode's env carries it (claudePlanEnv).
 */
export function claudePlanConfig({ planToken, repoRoot, url, token, claudeHome }) {
  if (!planToken) return {};
  const entry = path.join(repoRoot, 'golaam', 'providers', 'claude-plan', 'index.mjs');
  const models = Object.fromEntries(Object.entries(MODELS).map(([id, m]) => [id, {
    name: m.name,
    family: m.family,
    tool_call: true,
    reasoning: true,
    attachment: false,
    // On the plan, a turn costs no money; it counts against the plan's limits.
    cost: { input: 0, output: 0 },
    limit: { context: 1_000_000, output: 128_000 },
  }]));
  return {
    provider: {
      [CLAUDE_PLAN_ID]: {
        name: 'Claude (your plan)',
        npm: pathToFileURL(entry).href,
        options: { golaamUrl: url, golaamToken: token, claudeHome },
        models,
      },
    },
  };
}

/**
 * What OpenCode's env gets for the plan: the token, which Claude Code reads;
 * or, without one, a token left in the shell taken OUT, so a stray variable
 * never turns the plan on behind Settings' back.
 */
export function claudePlanEnv(planToken) {
  return planToken ? { [TOKEN_KEY]: planToken } : { [TOKEN_KEY]: undefined };
}

/**
 * The routes. `engine` is routes/opencode.mjs's (chatFor, askFor, restart);
 * `store` is createClaudePlanStore's; `memory` is golaam/memory/store.mjs's
 * store, or a function giving a session's (golaam/plugins/memory.mjs
 * memoryFor: a bot's session has its bot's memory), and `runMemoryTool` the
 * memory plugin's (one tool, one code path for every provider); `readJson`
 * reads a request body.
 */
export function createClaudePlanRoutes({ engine, store, memory, runMemoryTool, limits, services, runTool, sessionModel, messageBot = null, botOf = null, playPicks = null, signIn = null, readJson, log = () => {} }) {
  const json = (res, status, body) => {
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(body));
  };
  // The memory snapshot per chat (OpenCode session), taken once and reused
  // unchanged, exactly as the memory plugin does for every other provider.
  const memoryOf = typeof memory === 'function' ? memory : () => memory;
  const snapshots = new Map();
  function snapshotFor(sessionID, cwd) {
    if (!memory) return Promise.resolve('');
    if (!snapshots.has(sessionID)) {
      if (snapshots.size > 500) snapshots.delete(snapshots.keys().next().value);
      snapshots.set(sessionID, memoryOf(sessionID).snapshot(cwd).catch(() => ''));
    }
    return snapshots.get(sessionID);
  }

  /** Settings' row: is it set up; save a token; remove it. Never shows the token. */
  async function handleSettings(req, res) {
    if (req.method === 'GET') {
      json(res, 200, { connected: !!(await store.token()) });
      return true;
    }
    if (req.method === 'POST') {
      const body = await readJson(req).catch(() => ({}));
      const token = cleanToken(body?.token);
      if (!token) {
        json(res, 400, { error: 'That does not look like the token claude setup-token prints. Copy the whole line and try again.' });
        return true;
      }
      await store.save(token);
      await engine.restart().catch(err => log(`[claude-plan] engine restart: ${err.message}`));
      json(res, 200, { connected: true });
      return true;
    }
    if (req.method === 'DELETE') {
      await store.remove();
      await limits?.clear().catch(() => {});
      await engine.restart().catch(err => log(`[claude-plan] engine restart: ${err.message}`));
      json(res, 200, { connected: false });
      return true;
    }
    return false;
  }

  /**
   * A session's chat (when the page owns it) and the folder it works in. A
   * session the page does not own is another screen's on the same engine (the
   * Golaam terminal): its folder is its session's, from the engine, never the
   * engine's own (seen 2026-10-07: "I'm set up in packages/opencode").
   */
  async function folderOf(sessionID) {
    if (!sessionID) return { chat: null, cwd: null };
    const chat = await engine.chatFor(sessionID).catch(() => null);
    if (chat) return { chat, cwd: chat.cwd };
    const session = engine.request ? await engine.request(`/session/${encodeURIComponent(sessionID)}`).catch(() => null) : null;
    return { chat: null, cwd: typeof session?.directory === 'string' && session.directory ? session.directory : null };
  }

  // Off the record (board "One Golaam", step 3): held here, by the code, since
  // Claude's own program runs these tools outside OpenCode's deny rules.
  const offRecord = sessionID => (sessionID && engine.isOffRecord ? engine.isOffRecord(sessionID).catch(() => false) : Promise.resolve(false));

  /**
   * Sign in with no terminal (board 2026-12-04; web-ui/claude-signin.mjs):
   * POST starts Claude's own sign-in, GET says how far it is, DELETE stops it;
   * /code is the one box (the code Claude's page shows, or a token). The token
   * itself never comes back here.
   */
  async function handleSignIn(req, res, url) {
    if (!signIn) {
      json(res, 503, { error: "Golaam's sign-in is not available here. Run claude setup-token and paste the token instead." });
      return true;
    }
    if (url.pathname === '/api/claude-plan/sign-in/code' && req.method === 'POST') {
      const body = await readJson(req).catch(() => ({}));
      json(res, 200, await signIn.code(body?.code));
      return true;
    }
    if (url.pathname !== '/api/claude-plan/sign-in') return false;
    if (req.method === 'POST') { json(res, 200, await signIn.start()); return true; }
    if (req.method === 'GET') { json(res, 200, signIn.status()); return true; }
    if (req.method === 'DELETE') { signIn.cancel(); json(res, 200, { status: 'idle' }); return true; }
    return false;
  }

  async function handle(req, res, url) {
    if (url.pathname === '/api/claude-plan') return handleSettings(req, res);
    if (url.pathname.startsWith('/api/claude-plan/sign-in')) return handleSignIn(req, res, url);
    if (req.method !== 'POST' || !url.pathname.startsWith('/api/engine/claude/')) return false;
    const body = await readJson(req).catch(() => ({}));
    const sessionID = typeof body.sessionID === 'string' ? body.sessionID : '';
    const off = ['/api/engine/claude/turn', '/api/engine/claude/memory', '/api/engine/claude/tool'].includes(url.pathname) && await offRecord(sessionID);
    if (off && url.pathname === '/api/engine/claude/memory') {
      json(res, 200, { output: OFF_RECORD_MEMORY });
      return true;
    }
    if (off && url.pathname === '/api/engine/claude/tool') {
      json(res, 200, { output: OFF_RECORD_TOOL });
      return true;
    }
    if (url.pathname === '/api/engine/claude/turn') {
      // No chat of the page's: another screen's on the same engine (the Golaam
      // terminal), in its own folder (folderOf); still "Never ask" (fails closed)
      // until its steps can be asked on that screen.
      const { chat, cwd } = await folderOf(sessionID);
      if (!cwd) {
        json(res, 200, { mode: null, cwd: null, memory: '', mcp: [] });
        return true;
      }
      // The Plugins services Claude can reach by address (routes/services.mjs forClaude).
      const mcp = services ? await services.forClaude().catch(() => []) : [];
      // Off the record: no memory, and the provider keeps no transcript of its own (persistSession).
      json(res, 200, off ? { mode: chat?.mode ?? null, cwd, memory: '', mcp, offRecord: true } : { mode: chat?.mode ?? null, cwd, memory: await snapshotFor(sessionID, cwd), mcp });
      return true;
    }
    if (url.pathname === '/api/engine/claude/limits') {
      // The plan's limits, as Claude reported them with a message.
      if (limits && body?.info && typeof body.info === 'object') await limits.record(body.info);
      json(res, 200, { ok: true });
      return true;
    }
    if (url.pathname === '/api/engine/claude/memory') {
      // Claude's memory tool: the same tool code as every other provider's,
      // for the folder of the chat this session belongs to.
      const { cwd } = await folderOf(sessionID);
      if (!cwd || !memory || !runMemoryTool) {
        json(res, 200, { output: 'Memory is not available in this chat.' });
        return true;
      }
      // A skill (board 5.4): checked, then kept after the provider asked the user on the chat's card
      // (providers/claude-plan memoryTool runs plugins/memory.mjs runLearn's steps across this road).
      const skill = { title: body.title, when: body.when, text: body.text, replaces: body.replaces || undefined };
      if (body.action === 'learn_check') {
        json(res, 200, { check: await memoryOf(sessionID).checkSkill(skill).catch(err => ({ ok: false, message: `Memory could not be read: ${err.message}` })) });
        return true;
      }
      if (body.action === 'learn_keep') {
        const kept = await memoryOf(sessionID).learn(skill).catch(err => ({ ok: false, message: `Memory could not be changed: ${err.message}` }));
        json(res, 200, { ok: Boolean(kept.ok), output: kept.message });
        return true;
      }
      const output = await runMemoryTool(memoryOf(sessionID), body, cwd).catch(err => `Memory could not be changed: ${err.message}`);
      json(res, 200, { output });
      return true;
    }
    if (url.pathname === '/api/engine/claude/tool') {
      // Delegate and Schedule for Claude, whose own program cannot reach
      // OpenCode's tools: the same work as golaam/plugins/background.mjs, for
      // this chat's folder, its own model, and this chat to tell later.
      const chat = sessionID ? await engine.chatFor(sessionID).catch(() => null) : null;
      // Golaam's picks for Play (web-ui/play-picks.mjs), as play_picks does for OpenCode's providers.
      if (body.name === 'play_picks') {
        const output = playPicks ? await playPicks(body.args && typeof body.args === 'object' ? body.args : {}).catch(err => `Play could not answer: ${err.message}`) : 'Play is not available in this chat.';
        json(res, 200, { output });
        return true;
      }
      // A handoff to another bot (routes/bots.mjs messageBot), as message_bot does for OpenCode's providers.
      if (body.name === 'message_bot') {
        const args = body.args && typeof body.args === 'object' ? body.args : {};
        const output = chat && messageBot ? await messageBot({ fromSession: sessionID, to: args.bot, text: args.message }).catch(err => `The message could not be sent: ${err.message}`) : 'Messaging other bots is not available in this chat.';
        json(res, 200, { output });
        return true;
      }
      const name = body.name === 'Delegate' || body.name === 'Schedule' ? body.name : null;
      if (!chat || !runTool || !name) {
        json(res, 200, { output: 'Background work is not available in this chat.' });
        return true;
      }
      const model = sessionModel?.(sessionID) ?? null;
      const answer = await runTool({
        name,
        args: body.args && typeof body.args === 'object' ? body.args : {},
        where: {
          cwd: chat.cwd,
          runsOn: {
            ...(model ? { GOLAAM_ENGINE_PROVIDER: model.provider, ...(model.model ? { GOLAAM_ENGINE_MODEL: model.model } : {}) } : {}),
            // A bot's work runs as that bot (golaam/bots, web-ui/task-run.mjs).
            ...(botOf?.(sessionID) ? { GOLAAM_TASK_BOT: botOf(sessionID) } : {}),
          },
          origin: { sessionId: sessionID },
        },
      }).catch(err => ({ message: `It could not start: ${err.message}` }));
      json(res, 200, { output: answer?.message ?? 'It could not start.' });
      return true;
    }
    if (url.pathname === '/api/engine/claude/ask') {
      const card = {
        toolName: typeof body.toolName === 'string' ? body.toolName : 'a tool',
        input: body.input && typeof body.input === 'object' ? body.input : {},
        toolUseId: typeof body.toolUseId === 'string' ? body.toolUseId : null,
      };
      const answer = sessionID ? await engine.askFor(sessionID, card).catch(() => null) : null;
      json(res, 200, answer ?? { behavior: 'deny', message: 'No chat could answer this.' });
      return true;
    }
    return false;
  }

  return { handle };
}
