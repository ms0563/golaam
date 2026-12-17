// ─────────────────────────────────────────────────────────────────────────────
// Golaam's bots: named helpers, each with its own chat, memory and settings
// ─────────────────────────────────────────────────────────────────────────────
// Bot Mode as Hermes Agent does it (NousResearch/Hermes-Bot-Mode, MIT; read in
// its source, plugin.js at 80fee22), on golaam-next's own parts (board
// "golaam-next: Bots and dictation", 1-3, OK'd 2026-10-02):
//
//   a bot            bots/<name>/bot.json: title, description, face, model
//                    (none = the page's pickers), what it may not use, its
//                    group. Hermes: a profile.
//   its memory       bots/<name>/ is the bot's memory home: the SAME memory
//                    store (golaam/memory/store.mjs) on its own folder, so its
//                    facts and its own rules (bots/<name>/GOLAAM.md, "the user's
//                    own instructions" for that bot) are its alone. Golaam, the
//                    default bot, is golaam-next's home itself.
//   its one chat     an OpenCode session that never resets (Hermes' "Bot
//                    Chat"); bot.json keeps its id. Bot-to-bot messages land
//                    in it, prefixed "Message from <bot> (@handle):".
//   who owns what    bots/sessions.json: OpenCode session -> bot (its chat, a
//                    group's room, a handoff), so the memory tool, Past chats
//                    and the Claude-plan server know whose session it is.
//   groups           a label on each bot (Hermes' roster sections): ungrouped
//                    first, then groups A-Z; a group with no bots is gone.
//
// Faces: Hermes' seven shapes and ten colours (AVATAR_SHAPES, AVATAR_COLORS),
// or an uploaded / generated picture (bots/<name>/face.png). Hermes' pixel pets
// come from its own online gallery and are not available here.
//
// Plain Node, no packages: the server, the OpenCode plugins and the Claude-plan
// server all read it. Tested in store.test.mjs.
// ─────────────────────────────────────────────────────────────────────────────

import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';

/** The default bot: golaam-next's own Golaam, with golaam-next's own memory. */
export const DEFAULT_BOT = 'golaam';

/** Hermes' shapes and colours (plugin.js AVATAR_SHAPES, AVATAR_COLORS). */
export const FACE_SHAPES = ['circle', 'squircle', 'pill', 'triangle', 'hexagon', 'cloud', 'drop'];
export const FACE_COLORS = ['#f5f5f4', '#8d6748', '#ef4444', '#f97316', '#14b8a6', '#38bdf8', '#3b40c8', '#8b5cf6', '#ec4899', '#9ca3af'];

/**
 * What a bot may be kept from (Hermes: per-toolset and per-skill switches),
 * as the New bot panel's chips. A bot stores the names it may NOT use
 * (off.tools, off.skills); everything else stays on, so a tool added later is
 * on for every bot, as in Hermes.
 */
export const TOOL_SETS = [
  { id: 'browser', label: 'Browser', tools: ['Browser'] },
  { id: 'search', label: 'Search', tools: ['SerperSearch', 'ExaSearch', 'websearch', 'webfetch'] },
  { id: 'schedule', label: 'Schedule', tools: ['Delegate', 'Schedule'] },
  { id: 'media', label: 'Pictures, video, speech', tools: ['MakePicture', 'MakeVideo', 'MakeSpeech'] },
  { id: 'files', label: 'Commands and files', tools: ['bash', 'edit', 'write'] },
  { id: 'studio', label: 'Studio', skills: ['studio*'] },
  { id: 'jobs', label: 'Job search', skills: ['setup', 'scrape', 'rank', 'apply', 'interview', 'reset', 'outcome', 'expand', 'upskill', 'add-portal', 'add-template', 'gmail-sync', 'notion-sync', 'html-report'] },
  { id: 'reach', label: 'Reach', tools: ['ReachFetch'], skills: ['reach', 'reach-doctor'] },
];

/** Handles a bot cannot take: the room's own words (Hermes: @user, @everyone, @all). */
const RESERVED = new Set(['user', 'everyone', 'all', 'you', 'groups', 'message']);

/** A bot's name is its handle: lower case, a letter or digit first, up to 32. */
export function nameProblem(name) {
  const n = String(name ?? '');
  if (!/^[a-z0-9][a-z0-9_-]{0,31}$/.test(n)) return 'A name is 1-32 lower-case letters, digits, - or _, starting with a letter or digit.';
  if (RESERVED.has(n)) return `"${n}" is a word the group chat uses itself; pick another name.`;
  return null;
}

const hashOf = text => {
  let h = 0;
  for (const ch of String(text)) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return h;
};

/** A face for a bot nobody has dressed yet: its shape and colour from its name (Hermes: defaultShapeFor). */
export function defaultFace(name) {
  const h = hashOf(name);
  return { shape: FACE_SHAPES[h % FACE_SHAPES.length], color: FACE_COLORS[(h >>> 8) % FACE_COLORS.length] };
}

function cleanFace(face, name) {
  if (face && face.image === true) return { image: true };
  if (face && FACE_SHAPES.includes(face.shape) && FACE_COLORS.includes(face.color)) return { shape: face.shape, color: face.color };
  return defaultFace(name);
}

function cleanModel(model) {
  if (!model || typeof model !== 'object') return null;
  const provider = String(model.provider ?? '').trim();
  const id = String(model.model ?? '').trim();
  if (!/^[A-Za-z0-9._-]+$/.test(provider) || !id || id.length > 200) return null;
  return { provider, model: id };
}

const cleanList = list => [...new Set((Array.isArray(list) ? list : []).map(s => String(s).trim()).filter(s => /^[A-Za-z0-9._:/*-]{1,80}$/.test(s)))].sort();
const cleanText = (text, max) => String(text ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const cleanGroup = group => {
  const g = cleanText(group, 40);
  return g || null;
};

/**
 * `takenNames`: names a bot cannot have because something else answers to
 * "@name" (a plugin: web-ui/routes/services.mjs). Two things under one @name
 * would make every mention ambiguous.
 */
/**
 * Whether the user has made a bot of their own (Golaam itself does not count).
 * message_bot is offered only then: with none there is nobody to message
 * (plugins/bots.mjs, providers/claude-plan). Synchronous: Claude's settings
 * for a message are built synchronously (claude-plan settingsFor).
 */
export function hasOwnBots(home) {
  const dir = path.join(home, 'bots');
  try {
    return fs.readdirSync(dir, { withFileTypes: true })
      .some(d => d.isDirectory() && d.name !== DEFAULT_BOT && !nameProblem(d.name) && fs.existsSync(path.join(dir, d.name, 'bot.json')));
  } catch {
    return false;
  }
}

export function createBotStore({ home, now = () => Date.now(), takenNames = async () => [] }) {
  async function takenProblem(name) {
    const taken = (await takenNames().catch(() => [])).map(n => String(n).toLowerCase());
    return taken.includes(name) ? `"${name}" is the name of a plugin, so @${name} would mean both. Pick another name.` : null;
  }

  const dir = path.join(home, 'bots');
  const botDir = name => path.join(dir, name);
  const botFile = name => path.join(botDir(name), 'bot.json');
  const sessionsFile = path.join(dir, 'sessions.json');

  /** Where a bot's memory lives: Golaam's is the home itself. */
  const memoryHome = name => (name === DEFAULT_BOT ? home : botDir(name));

  async function readJson(file, fallback) {
    try {
      return JSON.parse(await fsp.readFile(file, 'utf8'));
    } catch {
      return fallback;
    }
  }

  /** Replace a file whole: a reader never sees half of it. */
  async function writeJson(file, value) {
    await fsp.mkdir(path.dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
    await fsp.writeFile(tmp, JSON.stringify(value, null, 2), 'utf8');
    await fsp.rename(tmp, file);
  }

  // One change at a time: two writes to a bot (a turn's note, an edit) never interleave.
  let queue = Promise.resolve();
  const serial = fn => {
    const run = queue.then(fn, fn);
    queue = run.catch(() => {});
    return run;
  };

  function shape(name, raw = {}) {
    return {
      name,
      // Golaam's own: "your ongoing chat" (board "Which chat when", 2026-11-06); the old default, "everyday helper",
      // saved with an edit, reads as not set. A title the user typed stays theirs.
      title: (name === DEFAULT_BOT && cleanText(raw.title, 60) === 'everyday helper' ? '' : cleanText(raw.title, 60)) || (name === DEFAULT_BOT ? 'your ongoing chat' : ''),
      description: cleanText(raw.description, 300),
      face: cleanFace(raw.face, name),
      model: cleanModel(raw.model),
      off: { tools: cleanList(raw.off?.tools), skills: cleanList(raw.off?.skills) },
      group: name === DEFAULT_BOT ? null : cleanGroup(raw.group),
      chat: typeof raw.chat === 'string' && raw.chat ? raw.chat : null,
      lastAt: typeof raw.lastAt === 'number' ? raw.lastAt : null,
      lastText: cleanText(raw.lastText, 200),
      lastFrom: typeof raw.lastFrom === 'string' ? raw.lastFrom : null,
      createdAt: typeof raw.createdAt === 'number' ? raw.createdAt : 0,
      isDefault: name === DEFAULT_BOT,
    };
  }

  async function get(name) {
    if (name === DEFAULT_BOT) return shape(name, await readJson(botFile(name), {}));
    if (nameProblem(name)) return null;
    const raw = await readJson(botFile(name), null);
    return raw ? shape(name, raw) : null;
  }

  /** Every bot: Golaam first, then the rest as they were made (Hermes keeps the roster's order). */
  async function list() {
    let names = [];
    try {
      names = (await fsp.readdir(dir, { withFileTypes: true })).filter(d => d.isDirectory() && d.name !== DEFAULT_BOT && !nameProblem(d.name)).map(d => d.name);
    } catch { /* no bots yet */ }
    const bots = (await Promise.all(names.map(get))).filter(Boolean).sort((a, b) => a.createdAt - b.createdAt || a.name.localeCompare(b.name));
    return [await get(DEFAULT_BOT), ...bots];
  }

  /** The roster's sections: ungrouped bots, then each group A-Z (a group with none is gone). */
  function sections(bots) {
    const ungrouped = bots.filter(b => !b.group);
    const names = [...new Set(bots.map(b => b.group).filter(Boolean))].sort((a, b) => a.localeCompare(b));
    return [{ group: null, bots: ungrouped }, ...names.map(group => ({ group, bots: bots.filter(b => b.group === group) }))];
  }

  async function copyDir(from, to) {
    await fsp.mkdir(to, { recursive: true });
    for (const entry of await fsp.readdir(from, { withFileTypes: true }).catch(() => [])) {
      const a = path.join(from, entry.name);
      const b = path.join(to, entry.name);
      if (entry.isDirectory()) await copyDir(a, b);
      else await fsp.copyFile(a, b);
    }
  }

  /** What a bot's memory is: USER.md and notes under memory/, its own rules in GOLAAM.md. */
  async function copyMemory(fromHome, toHome) {
    await copyDir(path.join(fromHome, 'memory'), path.join(toHome, 'memory'));
    if (fs.existsSync(path.join(fromHome, 'GOLAAM.md'))) await fsp.copyFile(path.join(fromHome, 'GOLAAM.md'), path.join(toHome, 'GOLAAM.md'));
  }

  /**
   * A new bot. `startFrom` (Hermes: clone from) copies another bot's model,
   * switches and memory (Golaam's own memory when it is Golaam); a fresh bot
   * starts with none.
   */
  function create(input = {}) {
    return serial(async () => {
      const name = String(input.name ?? '').trim();
      const problem = nameProblem(name) ?? (name === DEFAULT_BOT ? 'Golaam is already here.' : null);
      if (problem) return { ok: false, message: problem };
      if (fs.existsSync(botFile(name))) return { ok: false, message: `There is already a bot called ${name}.` };
      const taken = await takenProblem(name);
      if (taken) return { ok: false, message: taken };
      let from = null;
      if (input.startFrom) {
        from = await get(String(input.startFrom));
        if (!from) return { ok: false, message: `There is no bot called ${input.startFrom} to start from.` };
      }
      const bot = shape(name, {
        ...input,
        model: input.model ?? from?.model ?? null,
        off: input.off ?? from?.off ?? {},
        createdAt: now(),
        chat: null,
      });
      await writeJson(botFile(name), stored(bot));
      if (from) await copyMemory(memoryHome(from.name), botDir(name));
      return { ok: true, bot };
    });
  }

  const stored = bot => {
    const { name, isDefault, ...rest } = bot;
    return rest;
  };

  /** Change what a bot is: title, description, face, model, switches, group. */
  function update(name, patch = {}) {
    return serial(async () => {
      const bot = await get(name);
      if (!bot) return { ok: false, message: `There is no bot called ${name}.` };
      const allowed = ['title', 'description', 'face', 'model', 'off', 'group'];
      const next = shape(name, { ...bot, ...Object.fromEntries(Object.entries(patch).filter(([k]) => allowed.includes(k))) });
      await writeJson(botFile(name), stored(next));
      return { ok: true, bot: next };
    });
  }

  /** What the roster shows after a turn: when, and the last words (from whom, for a bot's message). */
  function noteActivity(name, { text, from = null, chat } = {}) {
    return serial(async () => {
      const bot = await get(name);
      if (!bot) return null;
      const next = shape(name, { ...bot, lastAt: now(), lastText: text ?? bot.lastText, lastFrom: from, chat: chat ?? bot.chat });
      await writeJson(botFile(name), stored(next));
      return next;
    });
  }

  /** Hermes' Duplicate: settings, memory and face; a chat of its own (empty). */
  function duplicate(name, newName) {
    return serial(async () => {
      const bot = await get(name);
      if (!bot) return { ok: false, message: `There is no bot called ${name}.` };
      const problem = nameProblem(newName) ?? (newName === DEFAULT_BOT ? 'Golaam is already here.' : null);
      if (problem) return { ok: false, message: problem };
      if (fs.existsSync(botFile(newName))) return { ok: false, message: `There is already a bot called ${newName}.` };
      const taken = await takenProblem(newName);
      if (taken) return { ok: false, message: taken };
      const copy = shape(newName, { ...bot, chat: null, lastAt: null, lastText: '', lastFrom: null, createdAt: now() });
      await writeJson(botFile(newName), stored(copy));
      await copyMemory(memoryHome(name), botDir(newName));
      if (bot.face.image && fs.existsSync(path.join(botDir(name), 'face.png'))) await fsp.copyFile(path.join(botDir(name), 'face.png'), path.join(botDir(newName), 'face.png'));
      return { ok: true, bot: copy };
    });
  }

  /**
   * Delete a bot and everything it kept. Golaam cannot be deleted. Returns the
   * OpenCode sessions it owned, for the caller to delete there.
   */
  function remove(name) {
    return serial(async () => {
      if (name === DEFAULT_BOT) return { ok: false, message: 'Golaam is the default bot and cannot be deleted.' };
      const bot = await get(name);
      if (!bot) return { ok: false, message: `There is no bot called ${name}.` };
      const owned = Object.entries(await readJson(sessionsFile, {})).filter(([, o]) => o.bot === name).map(([id]) => id);
      await fsp.rm(botDir(name), { recursive: true, force: true });
      const map = await readJson(sessionsFile, {});
      for (const id of owned) delete map[id];
      await writeJson(sessionsFile, map);
      return { ok: true, sessions: [...new Set([bot.chat, ...owned].filter(Boolean))] };
    });
  }

  /** The picture face: saved as face.png in the bot's folder. */
  function saveFaceImage(name, bytes) {
    return serial(async () => {
      const bot = await get(name);
      if (!bot) return { ok: false, message: `There is no bot called ${name}.` };
      if (!Buffer.isBuffer(bytes) || bytes.length < 8 || bytes.length > 4 * 1024 * 1024) return { ok: false, message: 'A face is a picture under 4 MB.' };
      await fsp.mkdir(botDir(name), { recursive: true });
      await fsp.writeFile(path.join(botDir(name), 'face.png'), bytes);
      const next = shape(name, { ...bot, face: { image: true } });
      await writeJson(botFile(name), stored(next));
      return { ok: true, bot: next };
    });
  }

  const faceFile = name => path.join(botDir(name), 'face.png');

  // ---------- which bot owns an OpenCode session ----------

  /** Note a session as a bot's: its chat, a group's room ({group}), or a handoff. */
  function recordSession(sessionID, owner) {
    if (!sessionID) return Promise.resolve();
    return serial(async () => {
      const map = await readJson(sessionsFile, {});
      map[sessionID] = { bot: owner.bot, kind: owner.kind ?? 'chat', ...(owner.group ? { group: owner.group } : {}) };
      await writeJson(sessionsFile, map);
    });
  }

  /** Whose session this is ({bot, kind, group?}), or null for an ordinary chat. Read fresh: other processes write it. */
  function ownerOf(sessionID) {
    if (!sessionID) return null;
    try {
      return JSON.parse(fs.readFileSync(sessionsFile, 'utf8'))[sessionID] ?? null;
    } catch {
      return null;
    }
  }

  /** Every session the bots own (Past chats leaves them out, as Hermes hides Bot Chats). */
  async function ownedSessions() {
    return new Set(Object.keys(await readJson(sessionsFile, {})));
  }

  async function sessionsOf(name) {
    return Object.entries(await readJson(sessionsFile, {})).filter(([, o]) => o.bot === name).map(([id, o]) => ({ id, ...o }));
  }

  return { dir, memoryHome, get, list, sections, create, update, noteActivity, duplicate, remove, saveFaceImage, faceFile, recordSession, ownerOf, ownedSessions, sessionsOf };
}
