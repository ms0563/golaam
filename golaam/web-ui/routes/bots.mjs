// ─────────────────────────────────────────────────────────────────────────────
// Golaam-Web's Bots: the roster, a bot's settings and face, and its one chat
// ─────────────────────────────────────────────────────────────────────────────
// Board "golaam-next: Bots and dictation" 1-2 (OK'd 2026-10-02), Hermes' Bot
// Mode on golaam-next's parts (golaam/bots/store.mjs, golaam/bots/talk.mjs):
//
//   GET    /api/bots                  the roster: bots, sections, who is
//                                     active now, groups that need you
//   POST   /api/bots                  a new bot (its own rules are its memory
//                                     home's GOLAAM.md)
//   GET    /api/bots/<name>           one bot, with its own rules
//   PATCH  /api/bots/<name>           change it
//   POST   /api/bots/<name>/duplicate Hermes' Duplicate
//   GET    /api/bots/<name>/sessions  its chats (Hermes' Sessions): its one
//                                     chat, its side of each group room
//   DELETE /api/bots/<name>           delete it and its OpenCode sessions
//   GET|PUT /api/bots/<name>/face     its picture face
//   GET|POST /api/bots/<name>/face/generate  a face made by Golaam's picture
//                                     engine (Hermes' Generate tab, its prompt):
//                                     GET says which engine and what it costs,
//                                     POST (the user's click) makes it
//   POST   /api/bots/<name>/tidy      "Tidy up chat": OpenCode's compaction of
//                                     its one chat (Hermes reroutes /new to
//                                     /compact: a bot's chat never starts over)
//   GET    /api/bots/groups/<group>   a group's room: its bots, its log
//   POST   /api/bots/groups/<group>/send  the user's message, and the rounds
//                                     after it, as server-sent events
//                                     (routes/bot-rooms.mjs)
//   POST   /api/bots/groups/<group>/stop|seen  stop the rounds; "needs you" read
//   GET|POST /api/bots/<name>/routines  its Routines (Hermes: "[bot:<name>]"
//                                     cron jobs): Golaam's own Schedules whose
//                                     runsOn names the bot (GOLAAM_TASK_BOT,
//                                     task-run.mjs runs them as the bot) and
//                                     that report into its one chat. Pause,
//                                     run now, remove: /api/activity/schedules.
//   POST   /api/bots/message          a handoff (golaam/plugins/bots.mjs
//                                     message_bot): a turn in the other bot's
//                                     one chat, opened "Message from <bot>
//                                     (@handle):", its reply handed back
//
// turnFor(name) is what a turn in a bot's chat runs with (routes/chat.mjs):
// its chat id, its session to continue, its model (else the page's), its
// persona and protocol, and what it may not use.
// ─────────────────────────────────────────────────────────────────────────────

import fs from 'node:fs';
import { createMemoryStore } from '../../memory/store.mjs';
import { createBotStore, DEFAULT_BOT, FACE_COLORS, FACE_SHAPES, hasOwnBots, TOOL_SETS } from '../../bots/store.mjs';
import { ACTIVE_WINDOW_MS, displayName, handoffPrefix, persona } from '../../bots/talk.mjs';
import { createRooms } from '../../bots/rooms.mjs';
import { createRoomRuns } from './bot-rooms.mjs';
import { runWithFallback } from './fallback.mjs';

/** The chat id a bot's one chat has in the engine (and in the page). */
export const botChatId = name => `bot_${name}`;

/**
 * @param {{ home: string, engine: object, readJson: Function, readBody?: Function,
 *           defaultCwd: () => string, busy?: (chatId: string) => boolean,
 *           lastModel?: (sessionID: string) => ({provider, model} | null),
 *           needsYou?: () => Record<string, boolean>, now?: () => number }} deps
 */
export function createBotRoutes({ home, engine, readJson, defaultCwd, makeSSE = null, runActivity = null, pictures = null, takenNames = async () => [], fallbackKit = null, isValidProvider = () => true, busy = () => false, lastModel = () => null, now = () => Date.now(), roomTimeoutMs, restartEngine = async () => {} }) {
  const store = createBotStore({ home, now, takenNames });
  // message_bot is offered only while the user has a bot of their own, read when
  // the engine starts (plugins/bots.mjs): the first bot made, or the last one
  // removed, starts it again, as a saved key does.
  async function afterRosterChange(had) {
    if (had !== hasOwnBots(home)) await restartEngine().catch(() => {});
  }
  const rooms = createRooms({ home, now });
  const runs = createRoomRuns({ rooms, store, engine, defaultCwd, fallbackKit, ...(roomTimeoutMs ? { timeoutMs: roomTimeoutMs } : {}) });
  // A handoff's model that fails: the user's backups, never a question (nobody watches that chat then).
  const runTurn = args => (fallbackKit ? runWithFallback({ engine, args, fallback: fallbackKit.fallback, pool: fallbackKit.pool, names: fallbackKit.names }) : engine.runTurn(args));
  const json = (res, status, body) => {
    res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(body));
  };
  const rulesOf = name => createMemoryStore({ home: store.memoryHome(name) });

  /** Working: a turn running in its chat, or it wrote within the last 90 s (Hermes' Active now). */
  // Bots answering a handoff right now (their chat is busy, with nobody watching).
  const handoffs = new Set();
  const isBusy = chatId => busy(chatId) || handoffs.has(chatId);
  const isActive = bot => isBusy(botChatId(bot.name)) || runs.busyNames().has(bot.name) || (bot.lastAt != null && now() - bot.lastAt < ACTIVE_WINDOW_MS);

  async function roster() {
    const bots = (await store.list()).map(b => ({ ...b, active: isActive(b) }));
    return {
      bots,
      sections: store.sections(bots).map(s => ({ group: s.group, bots: s.bots.map(b => b.name) })),
      active: bots.filter(b => b.active).map(b => b.name),
      needsYou: await rooms.needsYouAll([...new Set(bots.map(b => b.group).filter(Boolean))]),
      faces: { shapes: FACE_SHAPES, colors: FACE_COLORS },
      toolSets: TOOL_SETS,
    };
  }

  /** A session the bot's one chat had, if OpenCode still has it. */
  async function liveSession(id) {
    if (!id) return null;
    try {
      const s = await engine.request(`/session/${id}`);
      return s?.id ? id : null;
    } catch {
      return null;
    }
  }

  /**
   * What a turn in a bot's one chat runs with. `picked` is the page's own
   * provider and model, used when the bot has none of its own.
   */
  async function turnFor(name, picked = {}) {
    const bot = await store.get(name);
    if (!bot) return null;
    const roster = await store.list();
    const chatId = botChatId(name);
    const open = engine.sessionFor?.(chatId);
    const resume = open ? undefined : (await liveSession(bot.chat)) ?? undefined;
    return {
      bot,
      chatId,
      resume,
      cwd: defaultCwd(),
      provider: bot.model?.provider ?? picked.provider,
      model: bot.model?.model ?? picked.model,
      system: persona(bot, roster),
      deny: bot.off,
      owner: { bot: name, kind: 'chat' },
    };
  }

  /**
   * A handoff (Hermes: a message into the other bot's "Bot Chat", waited for).
   * `fromSession` is the asking chat's OpenCode session: its bot (Golaam for
   * an ordinary chat) is who the message is from, and its mode is the one the
   * answer runs in (nobody watches the other bot's chat meanwhile). Resolves
   * with the words for the asking bot: the reply, or why there is none.
   */
  async function messageBot({ fromSession, to, text }) {
    const from = store.ownerOf(fromSession)?.bot ?? DEFAULT_BOT;
    const target = String(to ?? '').trim().replace(/^@/, '').toLowerCase();
    const words = String(text ?? '').trim();
    const roster = await store.list();
    const names = roster.map(b => b.name).join(', ');
    if (!words) return 'Nothing to send: the message is empty.';
    if (target === from) return 'That is you: message another bot.';
    if (!roster.some(b => b.name === target)) return `There is no bot called "${target}". The bots are: ${names}. If @${target} is a plugin or a service, use its own tools instead.`;
    const chatId = botChatId(target);
    if (isBusy(chatId)) return `${target} is busy in another conversation right now; try again in a moment.`;
    const turn = await turnFor(target);
    const asking = fromSession ? await engine.chatFor(fromSession).catch(() => null) : null;
    handoffs.add(chatId);
    try {
      const message = `${handoffPrefix({ name: from })} ${words}`;
      await store.noteActivity(target, { text: words, from });
      const done = await runTurn({
        chatId, cwd: turn.cwd, provider: turn.provider, model: turn.model, message, send: () => {},
        mode: asking?.mode ?? 'default', resume: turn.resume, system: turn.system, deny: turn.deny, owner: turn.owner,
      });
      if (done.sessionID) await store.noteActivity(target, { text: done.result || words, chat: done.sessionID });
      if (done.isError) return `${target} could not answer: ${done.error}`;
      return done.result?.trim() ? `Reply from ${target}: ${done.result.trim()}` : `${target} read it and said nothing.`;
    } catch (err) {
      return `${target} could not be reached: ${err.message}`;
    } finally {
      handoffs.delete(chatId);
    }
  }

  // ---------- reports into a bot's one chat (routes/reports.mjs) ----------

  /** Bots' chats the reporter should look at, open in the engine or not. */
  async function reportChats() {
    return (await store.list()).filter(b => b.chat).map(b => ({ chatId: botChatId(b.name), sessionID: b.chat, cwd: defaultCwd(), mode: 'default', resume: true }));
  }

  /**
   * Golaam's desk (routes/reports.mjs): the default bot's one chat, continued; or a new
   * one, which the first told message starts (reportTold notes it as Golaam's).
   */
  async function deskChat() {
    const golaam = await store.get(DEFAULT_BOT);
    if (!golaam) return null;
    return { chatId: botChatId(DEFAULT_BOT), sessionID: golaam.chat ?? null, cwd: defaultCwd(), mode: 'default', resume: Boolean(golaam.chat) };
  }

  /** A report in a bot's chat is told as the bot: persona, switches, owner, model. */
  async function reportExtras(chat) {
    if (!chat.chatId.startsWith('bot_')) return {};
    const name = chat.chatId.slice(4);
    const bot = await store.get(name);
    if (!bot) return {};
    const model = bot.model ?? lastModel(chat.sessionID);
    return {
      system: persona(bot, await store.list()), deny: bot.off, owner: { bot: name, kind: 'chat' },
      ...(model?.provider ? { provider: model.provider, model: model.model ?? undefined } : {}),
    };
  }

  async function reportTold(chat, turn) {
    if (chat.chatId.startsWith('bot_') && turn?.sessionID) await store.noteActivity(chat.chatId.slice(4), { text: turn.result || undefined, chat: turn.sessionID });
  }

  /** After a turn in a bot's chat: its session, and what the roster row shows. */
  async function afterTurn(name, { sessionID, text, from = null }) {
    await store.noteActivity(name, { text, from, chat: sessionID });
  }

  /** A group's room: read it, send to it (streamed), stop it, mark it seen. */
  async function handleGroup(req, res, group, verb) {
    if (!verb && req.method === 'GET') {
      const room = await rooms.read(group);
      const members = (await runs.membersOf(group)).map(b => b.name);
      return json(res, 200, { group, members, log: room.log, needsYou: room.needsYou, running: runs.isRunning(group) }), true;
    }
    if (verb === 'send' && req.method === 'POST' && makeSSE) {
      const body = await readJson(req).catch(() => ({}));
      const picked = isValidProvider(body.provider) ? { provider: body.provider, model: typeof body.model === 'string' ? body.model : undefined } : {};
      const sse = makeSSE(res);
      const result = await runs.send(group, { text: body.text, picked, mode: body.permissionMode, emit: (name, data) => sse.send(name, data) });
      if (!result.ok) sse.send('error', { message: result.message });
      sse.end();
      return true;
    }
    if (verb === 'stop' && req.method === 'POST') return json(res, 200, { ok: true, stopped: runs.stop(group) }), true;
    if (verb === 'seen' && req.method === 'POST') return (await rooms.seen(group)), json(res, 200, { ok: true }), true;
    return false;
  }

  async function handle(req, res, url) {
    if (!/^\/api\/bots(\/|$)/.test(url.pathname)) return false;
    const parts = url.pathname.split('/').slice(3).map(decodeURIComponent); // after /api/bots
    const [name, action] = parts;

    if (name === 'groups' && action) return handleGroup(req, res, action, parts[2]);

    if (name === 'message' && !action && req.method === 'POST') {
      const body = await readJson(req).catch(() => ({}));
      return json(res, 200, { output: await messageBot({ fromSession: body.sessionID, to: body.bot, text: body.message }) }), true;
    }

    if (!name) {
      if (req.method === 'GET') return json(res, 200, await roster()), true;
      if (req.method === 'POST') {
        const body = await readJson(req).catch(() => ({}));
        const had = hasOwnBots(home);
        const made = await store.create(body);
        if (!made.ok) return json(res, 400, made), true;
        if (typeof body.rules === 'string' && body.rules.trim()) await rulesOf(made.bot.name).saveInstructions(body.rules);
        await afterRosterChange(had);
        return json(res, 200, made), true;
      }
      return false;
    }

    if (!action) {
      if (req.method === 'GET') {
        const bot = await store.get(name);
        if (!bot) return json(res, 404, { ok: false, message: `There is no bot called ${name}.` }), true;
        const { instructions } = await rulesOf(name).list();
        return json(res, 200, { ok: true, bot, rules: name === DEFAULT_BOT ? null : instructions.text }), true;
      }
      if (req.method === 'PATCH') {
        const body = await readJson(req).catch(() => ({}));
        const changed = await store.update(name, body);
        if (!changed.ok) return json(res, 404, changed), true;
        // Golaam's own rules are Settings > Memory's instructions; only another bot's are written here.
        if (typeof body.rules === 'string' && name !== DEFAULT_BOT) await rulesOf(name).saveInstructions(body.rules);
        return json(res, 200, changed), true;
      }
      if (req.method === 'DELETE') {
        const had = hasOwnBots(home);
        const gone = await store.remove(name);
        if (!gone.ok) return json(res, 400, gone), true;
        engine.forget?.(botChatId(name));
        for (const id of gone.sessions) await engine.deleteSession(id).catch(() => {});
        await afterRosterChange(had);
        return json(res, 200, { ok: true }), true;
      }
      return false;
    }

    if (action === 'sessions' && req.method === 'GET') {
      // Hermes' "Sessions" for a bot: its one chat, and its side of each group room.
      const bot = await store.get(name);
      if (!bot) return json(res, 404, { ok: false, message: `There is no bot called ${name}.` }), true;
      const owned = await store.sessionsOf(name);
      const sessions = [
        ...(bot.chat ? [{ id: bot.chat, kind: 'chat' }] : []),
        ...owned.filter(s => s.id !== bot.chat),
      ];
      return json(res, 200, { ok: true, sessions }), true;
    }

    if (action === 'duplicate' && req.method === 'POST') {
      const body = await readJson(req).catch(() => ({}));
      const had = hasOwnBots(home);
      const copy = await store.duplicate(name, String(body.name ?? ''));
      await afterRosterChange(had);
      return json(res, copy.ok ? 200 : 400, copy), true;
    }

    if (action === 'face' && parts[2] === 'generate' && pictures) {
      const bot = await store.get(name);
      if (!bot) return json(res, 404, { ok: false, message: `There is no bot called ${name}.` }), true;
      if (req.method === 'GET') return json(res, 200, await pictures.info()), true;
      if (req.method === 'POST') {
        const body = await readJson(req).catch(() => ({}));
        const about = String(body.describe ?? '').trim().slice(0, 300) || [displayName(bot), bot.description].filter(Boolean).join(', ');
        // Hermes' own avatar prompt (plugin.js Generate tab).
        const prompt = `${about}. Avatar for an AI agent: centered, bold flat vector style, solid color background, no text.`;
        try {
          const file = await pictures.make(prompt);
          const saved = await store.saveFaceImage(name, fs.readFileSync(file));
          return json(res, saved.ok ? 200 : 400, saved), true;
        } catch (err) {
          return json(res, 400, { ok: false, message: err.message }), true;
        }
      }
      return false;
    }

    if (action === 'face') {
      if (req.method === 'GET') {
        const file = store.faceFile(name);
        if (!fs.existsSync(file)) return json(res, 404, { ok: false }), true;
        res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'no-store' });
        fs.createReadStream(file).pipe(res);
        return true;
      }
      if (req.method === 'PUT') {
        const chunks = [];
        let size = 0;
        for await (const c of req) {
          size += c.length;
          if (size > 4 * 1024 * 1024) return json(res, 400, { ok: false, message: 'A face is a picture under 4 MB.' }), true;
          chunks.push(c);
        }
        const saved = await store.saveFaceImage(name, Buffer.concat(chunks));
        return json(res, saved.ok ? 200 : 400, saved), true;
      }
      return false;
    }

    if (action === 'routines' && runActivity) {
      const bot = await store.get(name);
      if (!bot) return json(res, 404, { ok: false, message: `There is no bot called ${name}.` }), true;
      if (req.method === 'GET') {
        const all = await runActivity(['scheduled']).catch(() => ({ items: [] }));
        const mine = (all.items ?? []).filter(item => item.runsOn?.GOLAAM_TASK_BOT === name);
        return json(res, 200, { ok: true, routines: mine }), true;
      }
      if (req.method === 'POST') {
        const body = await readJson(req).catch(() => ({}));
        const answer = await runActivity(['tool'], {
          name: 'Schedule',
          args: { action: 'schedule', title: body.title, cron: body.cron, instructions: body.instructions, if_missed: body.ifMissed === 'skip' ? 'skip' : 'once' },
          where: {
            cwd: defaultCwd(),
            runsOn: { GOLAAM_TASK_BOT: name, ...(bot.model ? { GOLAAM_ENGINE_PROVIDER: bot.model.provider, GOLAAM_ENGINE_MODEL: bot.model.model } : {}) },
            // Each run's result is told in the bot's one chat (routes/reports.mjs), as Hermes' land in its chat.
            origin: (engine.sessionFor?.(botChatId(name)) ?? bot.chat) ? { sessionId: engine.sessionFor?.(botChatId(name)) ?? bot.chat } : {},
          },
        }).catch(err => ({ ok: false, message: err.message }));
        return json(res, answer.ok ? 200 : 400, answer), true;
      }
      return false;
    }

    if (action === 'tidy' && req.method === 'POST') {
      // OpenCode's compaction needs a model: the bot's own, else the one its chat last used.
      const bot = await store.get(name);
      const session = engine.sessionFor?.(botChatId(name)) ?? bot?.chat;
      if (!bot || !session) return json(res, 400, { ok: false, message: 'There is nothing to tidy up yet.' }), true;
      const model = bot.model ?? lastModel(session);
      if (!model) return json(res, 400, { ok: false, message: 'Send a message first: tidying up uses the model the chat last used.' }), true;
      try {
        await engine.request(`/session/${session}/summarize`, { method: 'POST', body: { providerID: model.provider, modelID: model.model }, directory: defaultCwd() });
        return json(res, 200, { ok: true }), true;
      } catch (err) {
        return json(res, 500, { ok: false, message: `Could not tidy up: ${err.message}` }), true;
      }
    }

    return false;
  }

  return { handle, store, rooms, runs, turnFor, afterTurn, roster, messageBot, isBusy, reportChats, reportExtras, reportTold, deskChat };
}
