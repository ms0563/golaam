import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createBotStore } from '../../bots/store.mjs';
import { createRooms } from '../../bots/rooms.mjs';
import { createRoomRuns, roomChatId } from './bot-rooms.mjs';

// Group chats over a throwaway home and a stand-in engine whose bots answer
// from a script: (member, prompt) -> reply. Hermes' rules, played out.
let home;
let store;
let rooms;
let runs;
let turns;
let script;

beforeEach(async () => {
  home = mkdtempSync(join(tmpdir(), 'gn-rooms-'));
  store = createBotStore({ home });
  rooms = createRooms({ home });
  turns = [];
  script = () => '(pass)';
  const engine = {
    request: async () => ({ id: 'x' }),
    sessionFor: () => undefined,
    runTurn: async t => {
      turns.push(t);
      const member = t.owner.bot;
      const reply = await script(member, t.message, t);
      return { sessionID: `ses_${member}`, result: reply, isError: false };
    },
  };
  runs = createRoomRuns({ rooms, store, engine, defaultCwd: () => home, timeoutMs: 200 });
  for (const [name, title] of [['reya', 'Researcher'], ['kit', 'Coder'], ['noor', 'Writer']]) {
    await store.create({ name, title });
    await store.update(name, { group: 'Launch crew' });
  }
});
afterEach(() => rmSync(home, { recursive: true, force: true }));

async function sendAndWatch(text) {
  const events = [];
  const result = await runs.send('Launch crew', { text, picked: { provider: 'p', model: 'm' }, mode: 'bypassPermissions', emit: (n, d) => events.push([n, d]) });
  return { result, events };
}

describe("Hermes' group chat, on golaam-next's engine", () => {
  test('everyone answers round 1; a silent round settles the room', async () => {
    script = (m, prompt) => (m === 'kit' && !prompt.includes('kit (you)') ? 'I can build the page today.' : '(pass)');
    const { events } = await sendAndWatch('Plan the launch');
    const said = events.filter(([n]) => n === 'entry').map(([, e]) => `${e.from.name}: ${e.text}`);
    expect(said).toEqual(['User: Plan the launch', 'kit: I can build the page today.']);
    expect(turns.slice(0, 3).map(t => t.owner.bot)).toEqual(['reya', 'kit', 'noor']);
    expect(events.filter(([n]) => n === 'round').map(([, d]) => d.round)).toEqual([1, 2]);
    expect(events.at(-2)).toEqual(['settled', { reason: 'quiet' }]);
    // Round 2 is led by the next member, and each is fed only what is new to it.
    expect(turns.slice(3).map(t => t.owner.bot)).toEqual(['kit', 'noor', 'reya']);
    const reyaSecond = turns.filter(t => t.owner.bot === 'reya')[1].message;
    expect(reyaSecond).toContain('  kit: I can build the page today.');
    expect(reyaSecond).not.toContain('User (user): Plan the launch');
  });

  test("a member's turn: its own room session, persona, model else the page's, owner = the group", async () => {
    await store.update('noor', { model: { provider: 'claude-plan', model: 'haiku' } });
    await sendAndWatch('hi');
    const noor = turns.find(t => t.owner.bot === 'noor');
    expect(noor).toMatchObject({ chatId: roomChatId('Launch crew', 'noor'), provider: 'claude-plan', model: 'haiku', mode: 'bypassPermissions', owner: { bot: 'noor', kind: 'group', group: 'Launch crew' } });
    expect(noor.system).toContain('# Noor (Writer)');
    expect(noor.message.split('\n')[0]).toBe('[Group chat: "Launch crew"] You are @noor, one participant in a group chat with Researcher (@reya), Coder (@kit) and the user.');
    expect(turns.find(t => t.owner.bot === 'kit')).toMatchObject({ provider: 'p', model: 'm' });
    expect((await rooms.read('Launch crew')).sessions).toEqual({ reya: 'ses_reya', kit: 'ses_kit', noor: 'ses_noor' });
  });

  test('@mentions pick who answers; one pulled in by a member joins the next round', async () => {
    const spoken = new Set();
    script = (m, prompt) => {
      if (spoken.has(m)) return '(pass)';
      spoken.add(m);
      if (m === 'kit') return '@noor I need the headline.';
      if (m === 'noor' && prompt.includes('@noor I need')) return 'Learn it in a weekend.';
      return '(pass)';
    };
    await sendAndWatch('@kit build it');
    // Round 1: only @kit. Round 2: kit and noor (pulled in), noor leading. Round 3: both pass.
    expect(turns.map(t => t.owner.bot)).toEqual(['kit', 'noor', 'kit', 'kit', 'noor']);
    expect(turns.some(t => t.owner.bot === 'reya')).toBe(false);
  });

  test('at most 3 rounds and 10 messages; a member writing @user raises "needs you"', async () => {
    let n = 0;
    script = () => `point ${++n} @user?`;
    const { events } = await sendAndWatch('go');
    expect(events.filter(([e]) => e === 'entry')).toHaveLength(1 + 9);
    expect(events.filter(([e]) => e === 'round')).toHaveLength(3);
    expect((await rooms.read('Launch crew')).needsYou).toBe(true);
    await rooms.seen('Launch crew');
    expect((await rooms.read('Launch crew')).needsYou).toBe(false);
    // Six members: the cap of 10 ends the turn inside round 2.
    for (const extra of ['a1', 'a2', 'a3']) {
      await store.create({ name: extra });
      await store.update(extra, { group: 'Launch crew' });
    }
    const second = await sendAndWatch('again');
    expect(second.events.filter(([e]) => e === 'entry')).toHaveLength(1 + 10);
    expect(second.events.filter(([e]) => e === 'settled')).toEqual([['settled', { reason: 'cap' }]]);
  });

  test('a failure or a member too slow is a pass, never a room error', async () => {
    script = m => (m === 'reya' ? new Promise(() => {}) : m === 'kit' ? Promise.reject(new Error('down')) : 'Copy is ready.');
    const { events, result } = await sendAndWatch('status?');
    expect(result.ok).toBe(true);
    expect(events.filter(([e]) => e === 'pass').slice(0, 2).map(([, d]) => d.member)).toEqual(['reya', 'kit']);
    expect(events.filter(([e]) => e === 'entry').map(([, e]) => e.from.name)).toContain('noor');
  }, 10_000);

  test('2 to 6 bots; one run at a time; nothing to say', async () => {
    await store.update('kit', { group: null });
    await store.update('noor', { group: null });
    expect((await runs.send('Launch crew', { text: 'hi' })).message).toBe('A group chat needs 2 to 6 bots; "Launch crew" has 1.');
    expect((await runs.send('Launch crew', { text: '  ' })).message).toBe('Write something to the group.');
    await store.update('kit', { group: 'Launch crew' });
    let release;
    script = () => new Promise(r => { release = r; });
    const first = runs.send('Launch crew', { text: 'one' });
    // Until the first member is answering: a fixed 30 ms was not always enough under load (found 2026-10-23).
    for (let i = 0; i < 200 && !release; i++) await new Promise(r => setTimeout(r, 10));
    expect((await runs.send('Launch crew', { text: 'two' })).message).toMatch(/still talking/);
    expect(runs.busyNames()).toEqual(new Set(['reya']));
    expect(runs.stop('Launch crew')).toBe(true);
    release('(pass)');
    await first;
    expect(runs.isRunning('Launch crew')).toBe(false);
  });
});
