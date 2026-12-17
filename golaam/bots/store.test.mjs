import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createMemoryStore } from '../memory/store.mjs';
import { createBotStore, DEFAULT_BOT, defaultFace, FACE_COLORS, FACE_SHAPES, hasOwnBots, nameProblem } from './store.mjs';

let home;
let bots;
let clock;
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'gn-bots-'));
  clock = 1000;
  bots = createBotStore({ home, now: () => ++clock });
});
afterEach(() => rmSync(home, { recursive: true, force: true }));

describe('a bot (Hermes: a profile)', () => {
  test('Golaam is always there, first, with golaam-next\'s own memory', async () => {
    const list = await bots.list();
    expect(list.map(b => b.name)).toEqual([DEFAULT_BOT]);
    expect(list[0]).toMatchObject({ isDefault: true, title: 'your ongoing chat', group: null, model: null });
    expect(bots.memoryHome(DEFAULT_BOT)).toBe(home);
  });

  // Board "Which chat when" (2026-11-06): Golaam's chat is "your ongoing chat", also where the old default was saved.
  test("Golaam's old saved title, \"everyday helper\", reads as the new one; a title the user typed stays", async () => {
    await bots.update(DEFAULT_BOT, { title: 'everyday helper' });
    expect((await bots.list())[0].title).toBe('your ongoing chat');
    await bots.update(DEFAULT_BOT, { title: 'my desk' });
    expect((await bots.list())[0].title).toBe('my desk');
  });

  test("hasOwnBots: a bot the user made, never Golaam's own settings or a stray folder", async () => {
    expect(hasOwnBots(home)).toBe(false);
    await bots.update(DEFAULT_BOT, { title: 'mine' });
    mkdirSync(join(home, 'bots', 'empty'), { recursive: true });
    expect(hasOwnBots(home)).toBe(false);
    await bots.create({ name: 'reya' });
    expect(hasOwnBots(home)).toBe(true);
    await bots.remove('reya');
    expect(hasOwnBots(home)).toBe(false);
  });

  test('a new bot: its name is its handle, and its memory is its own folder', async () => {
    const made = await bots.create({ name: 'reya', title: 'Researcher', description: 'Searches the web, cites sources', model: { provider: 'google', model: 'gemini-3.1-flash-lite' } });
    expect(made.ok).toBe(true);
    expect(made.bot).toMatchObject({ name: 'reya', title: 'Researcher', model: { provider: 'google', model: 'gemini-3.1-flash-lite' }, chat: null, isDefault: false });
    expect(bots.memoryHome('reya')).toBe(join(home, 'bots', 'reya'));
    expect((await bots.list()).map(b => b.name)).toEqual(['golaam', 'reya']);
  });

  test('names that cannot be a handle, a second Golaam, the room\'s own words, a taken name', async () => {
    for (const bad of ['Reya', '-x', 'a b', '', 'x'.repeat(33), '../up']) expect(nameProblem(bad)).toMatch(/1-32 lower-case/);
    for (const word of ['user', 'everyone', 'all']) expect(nameProblem(word)).toMatch(/group chat uses itself/);
    expect((await bots.create({ name: 'golaam' })).message).toBe('Golaam is already here.');
    await bots.create({ name: 'kit' });
    expect((await bots.create({ name: 'kit' })).message).toBe('There is already a bot called kit.');
  });

  test("a face: one of Hermes' 7 shapes x 10 colours, from the name until chosen", async () => {
    expect(FACE_SHAPES).toHaveLength(7);
    expect(FACE_COLORS).toHaveLength(10);
    expect(defaultFace('kit')).toEqual(defaultFace('kit'));
    const made = await bots.create({ name: 'kit', face: { shape: 'hexagon', color: '#8b5cf6' } });
    expect(made.bot.face).toEqual({ shape: 'hexagon', color: '#8b5cf6' });
    const odd = await bots.create({ name: 'odd', face: { shape: 'star', color: 'red' } });
    expect(odd.bot.face).toEqual(defaultFace('odd'));
  });

  test('"start from" another bot copies its model, switches and memory (Hermes: clone from)', async () => {
    const golaamMemory = createMemoryStore({ home });
    await golaamMemory.remember({ about: 'user', text: 'Likes green tea.', source: 'chat' });
    await golaamMemory.saveInstructions('Be brief.');
    await bots.update('golaam', { model: { provider: 'nvidia', model: 'nemotron' }, off: { tools: ['browser'] } });
    const sam = await bots.create({ name: 'sam', startFrom: 'golaam' });
    expect(sam.bot).toMatchObject({ model: { provider: 'nvidia', model: 'nemotron' }, off: { tools: ['browser'], skills: [] } });
    const own = await createMemoryStore({ home: bots.memoryHome('sam') }).list();
    expect(own.about.facts.map(f => f.text)).toEqual(['Likes green tea.']);
    expect(own.instructions.text.trim()).toBe('Be brief.');
    // A fresh bot remembers nothing.
    await bots.create({ name: 'fresh' });
    expect((await createMemoryStore({ home: bots.memoryHome('fresh') }).list()).about.facts).toEqual([]);
  });

  test('editing keeps what was not changed; unknown fields are ignored', async () => {
    await bots.create({ name: 'noor', title: 'Writer', description: 'Captions' });
    const edited = await bots.update('noor', { title: 'Editor', chat: 'ses_forged', isDefault: true });
    expect(edited.bot).toMatchObject({ title: 'Editor', description: 'Captions', chat: null, isDefault: false });
  });
});

describe('the roster', () => {
  test('groups are sections: ungrouped first, then A-Z; a group with no bots is gone', async () => {
    for (const name of ['reya', 'kit', 'noor', 'sam']) await bots.create({ name });
    await bots.update('kit', { group: 'Launch crew' });
    await bots.update('noor', { group: 'Launch crew' });
    await bots.update('sam', { group: 'Admin' });
    const s = bots.sections(await bots.list());
    expect(s.map(x => [x.group, x.bots.map(b => b.name)])).toEqual([[null, ['golaam', 'reya']], ['Admin', ['sam']], ['Launch crew', ['kit', 'noor']]]);
    await bots.update('sam', { group: null });
    expect(bots.sections(await bots.list()).map(x => x.group)).toEqual([null, 'Launch crew']);
  });

  test('what a row shows after a turn: when, the last words, and from which bot', async () => {
    await bots.create({ name: 'sam' });
    await bots.noteActivity('sam', { text: 'Can you add the Friday launch?', from: 'reya', chat: 'ses_1' });
    expect(await bots.get('sam')).toMatchObject({ lastText: 'Can you add the Friday launch?', lastFrom: 'reya', chat: 'ses_1' });
  });
});

describe('duplicate and delete', () => {
  test('Duplicate: settings, memory and face, a new empty chat', async () => {
    await bots.create({ name: 'reya', title: 'Researcher', face: { shape: 'drop', color: '#38bdf8' } });
    await bots.noteActivity('reya', { text: 'hi', chat: 'ses_reya' });
    await createMemoryStore({ home: bots.memoryHome('reya') }).remember({ about: 'user', text: 'Reads Persian news.', source: 'chat' });
    const copy = await bots.duplicate('reya', 'reya2');
    expect(copy.bot).toMatchObject({ title: 'Researcher', face: { shape: 'drop', color: '#38bdf8' }, chat: null, lastText: '' });
    expect((await createMemoryStore({ home: bots.memoryHome('reya2') }).list()).about.facts.map(f => f.text)).toEqual(['Reads Persian news.']);
  });

  test('Delete removes its folder and hands back its sessions; Golaam cannot be deleted', async () => {
    await bots.create({ name: 'kit' });
    await bots.noteActivity('kit', { chat: 'ses_kit' });
    await bots.recordSession('ses_kit', { bot: 'kit' });
    await bots.recordSession('ses_room', { bot: 'kit', kind: 'group', group: 'Launch crew' });
    await bots.recordSession('ses_other', { bot: 'reya' });
    const gone = await bots.remove('kit');
    expect(gone).toEqual({ ok: true, sessions: ['ses_kit', 'ses_room'] });
    expect(existsSync(join(home, 'bots', 'kit'))).toBe(false);
    expect(bots.ownerOf('ses_kit')).toBeNull();
    expect(bots.ownerOf('ses_other')).toEqual({ bot: 'reya', kind: 'chat' });
    expect((await bots.remove('golaam')).message).toMatch(/cannot be deleted/);
  });
});

describe('who owns a session', () => {
  test('a bot\'s chat and its group rooms are noted; an ordinary chat is nobody\'s', async () => {
    await bots.recordSession('ses_a', { bot: 'reya' });
    await bots.recordSession('ses_b', { bot: 'kit', kind: 'group', group: 'Launch crew' });
    expect(bots.ownerOf('ses_a')).toEqual({ bot: 'reya', kind: 'chat' });
    expect(bots.ownerOf('ses_b')).toEqual({ bot: 'kit', kind: 'group', group: 'Launch crew' });
    expect(bots.ownerOf('ses_plain')).toBeNull();
    expect([...await bots.ownedSessions()].sort()).toEqual(['ses_a', 'ses_b']);
    expect((await bots.sessionsOf('kit')).map(s => s.id)).toEqual(['ses_b']);
  });

  test('a face picture is kept in the bot\'s folder; a picture too big is refused', async () => {
    await bots.create({ name: 'noor' });
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
    expect((await bots.saveFaceImage('noor', png)).bot.face).toEqual({ image: true });
    expect(readFileSync(bots.faceFile('noor')).equals(png)).toBe(true);
    expect((await bots.saveFaceImage('noor', Buffer.alloc(5 * 1024 * 1024))).message).toMatch(/under 4 MB/);
  });

  test('a bot folder with a broken file is skipped, never fatal', async () => {
    mkdirSync(join(home, 'bots', 'broken'), { recursive: true });
    writeFileSync(join(home, 'bots', 'broken', 'bot.json'), '{not json');
    expect((await bots.list()).map(b => b.name)).toEqual(['golaam']);
  });
});

describe('one name, one thing: a bot never takes a plugin\'s name (@name would mean both)', () => {
  test('creating or duplicating into a plugin\'s name is refused; other names are fine', async () => {
    const store = createBotStore({ home, takenNames: async () => ['notion', 'Higgsfield'] });
    expect((await store.create({ name: 'higgsfield' })).message).toBe('"higgsfield" is the name of a plugin, so @higgsfield would mean both. Pick another name.');
    expect((await store.create({ name: 'reya' })).ok).toBe(true);
    expect((await store.duplicate('reya', 'notion')).message).toMatch(/name of a plugin/);
  });
});
