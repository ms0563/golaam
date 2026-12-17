import { afterAll, describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createMemoryStore } from '../memory/store.mjs';
import plugin, { MEMORY_DESCRIPTION, MEMORY_RULE, MEMORY_TOOL, OFF_RECORD_INSTRUCTIONS, SKILL_LEARN, createSnapshots, runMemoryTool } from './memory.mjs';
import { SKILL_LEARN as MODES_SKILL_LEARN } from '../web-ui/routes/opencode-modes.mjs';

// Hermetic: a throwaway home; no OpenCode, no network.
const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'gn-plug-'));
afterAll(() => fs.rmSync(ROOT, { recursive: true, force: true }));
let n = 0;
const fresh = () => path.join(ROOT, String(++n));
const FOLDER = path.join(ROOT, 'project');

describe('the memory tool', () => {
  test('remember, update and forget, about the user or this folder', async () => {
    const store = createMemoryStore({ home: fresh() });
    expect(await runMemoryTool(store, { action: 'remember', about: 'user', text: 'Prefers dark mode.', old: '' }, FOLDER)).toBe('Remembered: Prefers dark mode.');
    expect(await runMemoryTool(store, { action: 'remember', about: 'folder', text: 'Built with make.', old: '' }, FOLDER)).toBe('Remembered: Built with make.');
    expect(await runMemoryTool(store, { action: 'update', about: 'user', text: 'Prefers light mode.', old: 'dark' }, FOLDER)).toContain('Changed');
    expect(await runMemoryTool(store, { action: 'forget', about: 'folder', text: 'make', old: '' }, FOLDER)).toBe('Forgotten: Built with make.');
    const list = await store.list(FOLDER);
    expect(list.about.facts.map(f => [f.text, f.from])).toEqual([['Prefers light mode.', 'chat']]);
    expect(list.work.notes).toEqual([]);
    expect(await runMemoryTool(store, { action: 'shout' }, FOLDER)).toContain('Unknown action');
  });
});

// Board 5.4 (L1a L2a L3a): a way of doing a kind of task, learned in the chat, kept only on the user's yes.
describe('learn: how the user likes things done', () => {
  const ARGS = { action: 'learn', title: 'Cover letters', when: 'when writing a cover letter for the user', text: 'Under 250 words.' };
  const asking = answer => { const asked = []; return { asked, ask: async req => { asked.push(req); if (answer) throw answer; } }; };

  test('the user is shown the exact words, in every mode, never "always"; only a yes keeps it', async () => {
    const store = createMemoryStore({ home: fresh() });
    const { asked, ask } = asking();
    expect(await runMemoryTool(store, ARGS, FOLDER, ask)).toBe('Learned: Cover letters. It is used from the next chat on.');
    expect(SKILL_LEARN).toBe(MODES_SKILL_LEARN);
    expect(asked).toEqual([{
      permission: SKILL_LEARN, patterns: ['skill:cover-letters'], always: [],
      metadata: {
        card: { toolName: 'LearnSkill', input: { title: 'Cover letters', when: ARGS.when, text: 'Under 250 words.' } },
        askCard: { what: 'learn this for next time', lines: ['Cover letters · when writing a cover letter for the user'], body: 'Under 250 words.', answers: { once: 'Keep it', no: 'Not now', tell: 'No, and tell Golaam what to change' } },
      },
    }]);
    expect((await store.list()).ways.skills.map(s => s.title)).toEqual(['Cover letters']);
  });

  test('improving one shows what it was (L3a); a second one for the same kind of task is refused before anyone is asked', async () => {
    const store = createMemoryStore({ home: fresh() });
    await runMemoryTool(store, ARGS, FOLDER, async () => {});
    const { asked, ask } = asking();
    expect(await runMemoryTool(store, { ...ARGS, text: 'Shorter.' }, FOLDER, ask)).toContain('Golaam already has a skill for this');
    expect(asked).toEqual([]);
    expect(await runMemoryTool(store, { ...ARGS, text: 'Under 200 words.', replaces: 'cover-letters' }, FOLDER, ask)).toBe('Improved: Cover letters. It is used from the next chat on.');
    expect(asked[0].metadata.card.input.before).toBe('Under 250 words.');
    expect(asked[0].metadata.askCard.what).toBe('improve how it does this');
  });

  test('not now, a change asked for, or nobody to ask: nothing kept, and the model told which', async () => {
    const store = createMemoryStore({ home: fresh() });
    const no = Object.assign(new Error('rejected'), { _tag: 'PermissionRejectedError' });
    const change = Object.assign(new Error('x'), { _tag: 'PermissionCorrectedError', feedback: 'keep it under 300' });
    const nobody = Object.assign(new Error('x'), { _tag: 'PermissionDeniedError' });
    expect(await runMemoryTool(store, ARGS, FOLDER, asking(no).ask)).toBe('Not kept: the user said not now. Do not offer it again in this chat.');
    expect(await runMemoryTool(store, ARGS, FOLDER, asking(change).ask)).toBe('Not kept yet. The user wants it changed: keep it under 300');
    expect(await runMemoryTool(store, ARGS, FOLDER, asking(nobody).ask)).toBe('Not kept: nobody could say yes to it here.');
    expect(await runMemoryTool(store, ARGS, FOLDER)).toBe('Not kept: nobody could say yes to it here.');
    expect((await store.list()).ways.skills).toEqual([]);
  });

  test('the tool says when to learn and what never to (Hermes\' rules), with the words to give', () => {
    expect(MEMORY_DESCRIPTION).toContain('learn');
    expect(MEMORY_DESCRIPTION).toContain('Never learn a one-off task');
  });
});

describe('the snapshot, once per chat', () => {
  test('a chat keeps the snapshot it started with; the next chat sees the change', async () => {
    const store = createMemoryStore({ home: fresh() });
    await store.remember({ text: 'Name is Sam.' });
    const snaps = createSnapshots(store, FOLDER);
    const first = await snaps.get('ses_1');
    expect(first).toContain('Name is Sam.');
    await store.remember({ text: 'Likes green tea.' });
    expect(await snaps.get('ses_1')).toBe(first);
    expect(await snaps.get('ses_2')).toContain('Likes green tea.');
  });
});

describe('as OpenCode loads it', () => {
  test('one tool named memory with plain JSON inputs, and the snapshot hook', async () => {
    const home = fresh();
    await createMemoryStore({ home }).remember({ text: 'Lives in Toronto.' });
    expect(plugin.id).toBe('golaam-memory');
    const hooks = await plugin.server({ directory: FOLDER }, { home });
    const def = hooks.tool[MEMORY_TOOL];
    expect(def.description).toBe(MEMORY_DESCRIPTION);
    expect(Object.keys(def.args)).toEqual(['action', 'about', 'text', 'old', 'title', 'when', 'replaces']);
    expect(def.args.action.enum).toEqual(['remember', 'update', 'forget', 'learn']);
    const out = await def.execute({ action: 'remember', about: 'folder', text: 'Runs on port 8080.', old: '' }, { directory: FOLDER });
    expect(out.output).toBe('Remembered: Runs on port 8080.');
    const system = ['header'];
    await hooks['experimental.chat.system.transform']({ sessionID: 'ses_a' }, { system });
    expect(system).toHaveLength(3);
    expect(system[2]).toBe(MEMORY_RULE);
    expect(system[1]).toContain('- Lives in Toronto.');
    expect(system[1]).toContain('- Runs on port 8080.');
  });

  test('nothing remembered: only the rule that nothing lasts unless the memory tool keeps it', async () => {
    const hooks = await plugin.server({ directory: FOLDER }, { home: fresh() });
    const system = ['header'];
    await hooks['experimental.chat.system.transform']({ sessionID: 'ses_b' }, { system });
    expect(system).toEqual(['header', MEMORY_RULE]);
  });

  // Found live (board 5.4): told "from now on, always like this", a model said "I'll use that style going
  // forward" and kept nothing; the next chat had forgotten. The rule is in every chat that has memory.
  test('the rule: keep it with the tool in that turn, never promise to remember without keeping', () => {
    expect(MEMORY_RULE).toContain('Nothing carries over to a later chat unless the memory tool keeps it');
    expect(MEMORY_RULE).toContain('in that same turn');
    expect(MEMORY_RULE).toContain('never say you will remember');
  });

  // OpenCode's own prompt for models named gpt-4…, o1…, o3… (its session/prompt/beast.txt)
  // tells the model its memory is a file in the project. With Golaam's memory that
  // was two memories: "remember X" could go to a stray file nothing reads back.
  test("OpenCode's other memory (a file in the project) is left out of the prompt; the rest of it stays", async () => {
    const beast = fs.readFileSync(path.join(import.meta.dir, '..', '..', 'packages', 'opencode', 'src', 'session', 'prompt', 'beast.txt'), 'utf8');
    expect(beast).toContain('memory.instruction.md'); // if OpenCode rewords it, look again
    const remembered = fresh();
    await createMemoryStore({ home: remembered }).remember({ text: 'Lives in Dhaka.' });
    for (const home of [fresh(), remembered]) {
      const hooks = await plugin.server({ directory: FOLDER }, { home });
      const system = [`${beast}\nmore rules`];
      await hooks['experimental.chat.system.transform']({ sessionID: 'ses_beast' }, { system });
      expect(system[0]).not.toContain('memory.instruction.md');
      expect(system[0]).not.toContain('# Memory');
      expect(system[0]).toContain('# Communication Guidelines');
      expect(system[0]).toContain('# Reading Files and Folders');
      expect(system[0]).toContain('# Git');
      expect(system[0].endsWith('more rules')).toBe(true);
      expect(system[0].length).toBeGreaterThan(beast.length - 900);
    }
    // Any other prompt: the very same text (so OpenCode still joins the parts for caching).
    const hooks = await plugin.server({ directory: FOLDER }, { home: fresh() });
    const header = 'You are a helper.\n# Memory\nKeep notes in your head.';
    const system = [header];
    await hooks['experimental.chat.system.transform']({ sessionID: 'ses_c' }, { system });
    expect(system[0]).toBe(header);
  });

  test('no home given and none in the env: no memory rather than the wrong one', async () => {
    const saved = process.env.GOLAAM_CONFIG_DIR;
    delete process.env.GOLAAM_CONFIG_DIR;
    try {
      expect(await plugin.server({ directory: FOLDER }, {})).toEqual({});
    } finally {
      if (saved !== undefined) process.env.GOLAAM_CONFIG_DIR = saved;
    }
  });
});

describe('off the record (board "One Golaam", step 3)', () => {
  // OpenCode's client as the plugin gets it: a session's parent through session.get.
  const clientWith = parents => ({ session: { get: async ({ path: { id } }) => ({ data: { id, parentID: parents[id] } }) } });

  test('an off-the-record chat and its helpers get no memory, and cannot save to it', async () => {
    const { createOffRecord } = await import('../memory/off-record.mjs');
    const home = fresh();
    const store = createMemoryStore({ home });
    await store.remember({ text: 'Lives in Toronto.' });
    createOffRecord({ home }).add({ session: 'ses_off', chat: 's_page' });
    const hooks = await plugin.server({ directory: FOLDER, client: clientWith({ ses_helper: 'ses_off' }) }, { home });
    for (const sessionID of ['ses_off', 'ses_helper']) {
      const out = { system: ['header'] };
      await hooks['experimental.chat.system.transform']({ sessionID }, out);
      // No memory; told it is off the record (one road for both screens: the page's and the terminal's chats).
      expect(out.system).toEqual(['header', OFF_RECORD_INSTRUCTIONS]);
      const said = await hooks.tool.memory.execute({ action: 'remember', about: 'user', text: `Secret from ${sessionID}.`, old: '' }, { sessionID, directory: FOLDER });
      expect(said.output).toContain('off the record');
    }
    expect((await store.list(FOLDER)).about.facts.map(f => f.text)).toEqual(['Lives in Toronto.']);
    // An ordinary chat beside it is unchanged.
    const plain = { system: [] };
    await hooks['experimental.chat.system.transform']({ sessionID: 'ses_plain' }, plain);
    expect(plain.system.join('\n')).toContain('Lives in Toronto.');
    expect(plain.system).not.toContain(OFF_RECORD_INSTRUCTIONS);
  });
});

describe("a bot's own memory (golaam/bots)", () => {
  test("a bot's session reads and writes the bot's memory; an ordinary chat golaam-next's", async () => {
    const { createBotStore } = await import('../bots/store.mjs');
    const home = fresh();
    const bots = createBotStore({ home });
    await bots.create({ name: 'reya' });
    await bots.recordSession('ses_reya', { bot: 'reya' });
    await createMemoryStore({ home }).remember({ about: 'user', text: 'Golaam knows this.', source: 'chat' });
    const hooks = await plugin.server({ directory: FOLDER }, { home });
    const ctx = sessionID => ({ sessionID, directory: FOLDER });
    await hooks.tool.memory.execute({ action: 'remember', about: 'user', text: 'Only Reya knows this.', old: '' }, ctx('ses_reya'));
    const reyaSnap = { system: [] };
    await hooks['experimental.chat.system.transform']({ sessionID: 'ses_reya' }, reyaSnap);
    expect(reyaSnap.system.join('\n')).toContain('Only Reya knows this.');
    expect(reyaSnap.system.join('\n')).not.toContain('Golaam knows this.');
    const plainSnap = { system: [] };
    await hooks['experimental.chat.system.transform']({ sessionID: 'ses_plain' }, plainSnap);
    expect(plainSnap.system.join('\n')).toContain('Golaam knows this.');
    expect(plainSnap.system.join('\n')).not.toContain('Only Reya knows this.');
  });
});
