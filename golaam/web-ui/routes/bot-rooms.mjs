// ─────────────────────────────────────────────────────────────────────────────
// Group chats: a message to a group, and the rounds of bots that follow it
// ─────────────────────────────────────────────────────────────────────────────
// Hermes Bot Mode's runGroupChatRounds (plugin.js, MIT), on golaam-next's
// engine: a user's message starts at most GROUP_MAX_ROUNDS serial rounds over
// the group's bots (never in parallel, no model deciding who speaks). Each
// round: those @mentioned since the user wrote, else everyone, a different
// one leading each round; each takes its turn in its OWN session in the room
// ("Group: <name>"), fed only the lines new to it, and replies or passes.
// A round where everyone passed means the room settled; at most
// GROUP_MAX_MESSAGES replies per message; a failed or timed-out turn is a pass.
//
// The page watches it as server-sent events (board 3): entry (a line in the
// room), round, thinking, pass, settled, error, done. One run per room at a
// time; Stop ends it after the current turn is aborted.
// ─────────────────────────────────────────────────────────────────────────────

import { runWithFallback } from './fallback.mjs';
import { GROUP_MAX_MEMBERS, GROUP_MAX_MESSAGES, GROUP_MAX_ROUNDS, GROUP_MIN_MEMBERS, GROUP_TURN_TIMEOUT_MS, isPass, persona, responders, roomLine, roomPrompt, rotate } from '../../bots/talk.mjs';

/** The chat id a member's room session has in the engine. */
export const roomChatId = (group, name) => `room:${group}:${name}`;

/**
 * @param {{ rooms: object, store: object, engine: object, defaultCwd: () => string,
 *           timeoutMs?: number }} deps
 */
export function createRoomRuns({ rooms, store, engine, defaultCwd, timeoutMs = GROUP_TURN_TIMEOUT_MS, fallbackKit = null }) {
  // A member's model that fails: the user's backups, never a question (nobody watches a room's member turn).
  const runTurn = args => (fallbackKit ? runWithFallback({ engine, args, fallback: fallbackKit.fallback, pool: fallbackKit.pool, names: fallbackKit.names }) : engine.runTurn(args));
  const running = new Map(); // group -> { stop: AbortController, member: string | null }

  /** The group's bots, in roster order. */
  async function membersOf(group) {
    return (await store.list()).filter(b => b.group === group);
  }

  /** Bots taking a turn in a room right now (Active now). */
  function busyNames() {
    return new Set([...running.values()].map(r => r.member).filter(Boolean));
  }

  /** One member's turn: its reply, or null for a pass (silence, failure, too slow). */
  async function memberTurn({ group, member, members, roster, picked, mode, signal }) {
    const lines = (await rooms.takeNew(group, member.name)).map(e => roomLine(e, member.name));
    const room = await rooms.read(group);
    const known = room.sessions[member.name];
    const chatId = roomChatId(group, member.name);
    const open = engine.sessionFor?.(chatId);
    let resume;
    if (!open && known) resume = await engine.request(`/session/${known}`).then(s => (s?.id ? known : undefined)).catch(() => undefined);
    const ac = new AbortController();
    const onStop = () => ac.abort();
    signal.addEventListener('abort', onStop, { once: true });
    const timer = setTimeout(() => ac.abort(), timeoutMs);
    // Too slow is a pass whatever the turn does with the abort (Hermes: a
    // timeout reads as a pass): the room never waits on one member for ever.
    const gaveUp = new Promise(resolve => ac.signal.addEventListener('abort', () => resolve(null), { once: true }));
    try {
      const turn = await Promise.race([gaveUp, runTurn({
        chatId, cwd: defaultCwd(), send: () => {}, signal: ac.signal, mode,
        provider: member.model?.provider ?? picked.provider, model: member.model?.model ?? picked.model,
        resume, system: persona(member, roster), deny: member.off,
        owner: { bot: member.name, kind: 'group', group },
        message: roomPrompt({ group, members, viewer: member, lines }),
      })]);
      if (!turn) return null;
      if (turn.sessionID && turn.sessionID !== known) await rooms.setSession(group, member.name, turn.sessionID);
      if (turn.isError || ac.signal.aborted) return null;
      return turn.result ?? null;
    } catch {
      return null; // a failed turn is a pass, never a room error
    } finally {
      clearTimeout(timer);
      signal.removeEventListener('abort', onStop);
    }
  }

  /**
   * The user's message to a group, and the rounds after it. `emit(name, data)`
   * is the page's stream; resolves when the room settles, hits a cap or stops.
   */
  async function send(group, { text, picked = {}, mode = 'default', emit = () => {} }) {
    const words = String(text ?? '').trim();
    if (!words) return { ok: false, message: 'Write something to the group.' };
    if (running.has(group)) return { ok: false, message: 'The group is still talking. Wait for it to settle, or press Stop.' };
    const members = await membersOf(group);
    if (members.length < GROUP_MIN_MEMBERS) return { ok: false, message: `A group chat needs ${GROUP_MIN_MEMBERS} to ${GROUP_MAX_MEMBERS} bots; "${group}" has ${members.length}.` };
    if (members.length > GROUP_MAX_MEMBERS) return { ok: false, message: `A group chat holds up to ${GROUP_MAX_MEMBERS} bots; "${group}" has ${members.length}. Move some to another group.` };
    const roster = await store.list();
    const run = { stop: new AbortController(), member: null };
    running.set(group, run);
    try {
      emit('entry', await rooms.append(group, { kind: 'user', name: 'User' }, words));
      let posted = 0;
      for (let round = 0; round < GROUP_MAX_ROUNDS; round++) {
        const log = (await rooms.read(group)).log;
        const speakers = rotate(responders(log, members), round);
        emit('round', { round: round + 1, of: GROUP_MAX_ROUNDS });
        let spoke = 0;
        for (const member of speakers) {
          if (run.stop.signal.aborted) return emit('done', { stopped: true }), { ok: true };
          if (posted >= GROUP_MAX_MESSAGES) return emit('settled', { reason: 'cap' }), emit('done', {}), { ok: true };
          run.member = member.name;
          emit('thinking', { member: member.name });
          const reply = await memberTurn({ group, member, members, roster, picked, mode, signal: run.stop.signal });
          run.member = null;
          await store.noteActivity(member.name, reply && !isPass(reply) ? { text: reply } : {}).catch(() => {});
          if (reply !== null && !isPass(reply)) {
            emit('entry', await rooms.append(group, { kind: 'member', name: member.name }, reply));
            spoke += 1;
            posted += 1;
          } else {
            emit('pass', { member: member.name });
          }
        }
        if (spoke === 0) return emit('settled', { reason: 'quiet' }), emit('done', {}), { ok: true };
      }
      emit('settled', { reason: 'rounds' });
      emit('done', {});
      return { ok: true };
    } finally {
      running.delete(group);
    }
  }

  function stop(group) {
    const run = running.get(group);
    if (!run) return false;
    run.stop.abort();
    return true;
  }

  return { send, stop, membersOf, busyNames, isRunning: group => running.has(group) };
}
