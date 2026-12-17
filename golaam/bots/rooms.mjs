// ─────────────────────────────────────────────────────────────────────────────
// A group's room: the log every member reads from, kept on disk
// ─────────────────────────────────────────────────────────────────────────────
// Hermes Bot Mode's group chat state (plugin.js updateGroupChat, MIT): ONE
// ordered room log per group, a watermark per member (how far into the log it
// has read), each member's own session in the room ("Group: <name>"), and
// the "needs you" flag a member's @user raises. Bounded like Hermes' (the log
// keeps the last GROUP_HISTORY_LIMIT x 4 lines, watermarks moved to match).
//
// bots/rooms/<key>.json, the key a short hash of the group's name (a group is
// any label the user typed). Tested in rooms.test.mjs.
// ─────────────────────────────────────────────────────────────────────────────

import crypto from 'node:crypto';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { GROUP_HISTORY_LIMIT, needsYou } from './talk.mjs';

export const roomKey = group => crypto.createHash('sha256').update(String(group)).digest('hex').slice(0, 16);

/** Trim a log to the kept window, moving watermarks with it (Hermes: trimGroupChatLog). */
export function trimLog(log, watermarks, limit = GROUP_HISTORY_LIMIT * 4) {
  if (log.length <= limit) return { log, watermarks };
  const drop = log.length - limit;
  return { log: log.slice(drop), watermarks: Object.fromEntries(Object.entries(watermarks).map(([n, i]) => [n, Math.max(0, i - drop)])) };
}

export function createRooms({ home, now = () => Date.now() }) {
  const dir = path.join(home, 'bots', 'rooms');
  const file = group => path.join(dir, `${roomKey(group)}.json`);
  const empty = group => ({ group, log: [], watermarks: {}, sessions: {}, needsYou: false });

  async function read(group) {
    try {
      const room = JSON.parse(await fsp.readFile(file(group), 'utf8'));
      return { ...empty(group), ...room, group };
    } catch {
      return empty(group);
    }
  }

  async function write(room) {
    await fsp.mkdir(dir, { recursive: true });
    const bounded = trimLog(room.log, room.watermarks);
    const out = { ...room, log: bounded.log, watermarks: bounded.watermarks };
    const tmp = `${file(room.group)}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
    await fsp.writeFile(tmp, JSON.stringify(out, null, 2), 'utf8');
    await fsp.rename(tmp, file(room.group));
    return out;
  }

  let queue = Promise.resolve();
  const serial = fn => {
    const run = queue.then(fn, fn);
    queue = run.catch(() => {});
    return run;
  };

  /** Change one room under the lock and keep it. */
  const update = (group, change) => serial(async () => write(await change(await read(group)) ?? (await read(group))));

  /** A line in the room: the user's, or a member's (which may raise "needs you"). */
  function append(group, from, text) {
    const entry = { from, text: String(text).trim(), at: now() };
    return update(group, room => {
      room.log.push(entry);
      if (needsYou(entry)) room.needsYou = true;
      return room;
    }).then(() => entry);
  }

  /** The lines a member has not read yet, and mark them read. */
  function takeNew(group, member) {
    let lines = [];
    return update(group, room => {
      const from = room.watermarks[member] ?? 0;
      lines = room.log.slice(from);
      room.watermarks[member] = room.log.length;
      return room;
    }).then(() => lines);
  }

  const setSession = (group, member, sessionID) => update(group, room => { room.sessions[member] = sessionID; return room; });
  const seen = group => update(group, room => { room.needsYou = false; return room; });

  /** Every group that needs the person ({group: true}), for the roster's headers. */
  async function needsYouAll(groups) {
    const out = {};
    for (const g of groups) if ((await read(g)).needsYou) out[g] = true;
    return out;
  }

  return { read, append, takeNew, setSession, seen, needsYouAll, file };
}
