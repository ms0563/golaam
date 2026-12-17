import { describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import plugin, { IDENTITY, LOCAL_GUIDE, SMALL_BUDGET, STORY, WRITING, golaamMap, golaamSystem, isSmallBudget, isSmallLocal, readsShortGuide, studioProjectNote, withIdentity, withLocalGuide, withMap, withWriting } from './identity.mjs';

// The real prompts OpenCode starts each model family with (packages/opencode/src/session/prompt).
const PROMPTS = path.join(import.meta.dir, '..', '..', 'packages', 'opencode', 'src', 'session', 'prompt');
const prompts = fs.readdirSync(PROMPTS).filter(f => f.endsWith('.txt')).map(f => [f, fs.readFileSync(path.join(PROMPTS, f), 'utf8')]);

describe('Golaam is Golaam in every model\'s instructions (the user, 2026-10-09: "I\'m opencode")', () => {
  test("OpenCode's own prompts: no 'opencode' left in any of them, its docs/GitHub/help lines gone", () => {
    expect(prompts.length).toBeGreaterThan(8);
    for (const [file, text] of prompts) {
      const ours = golaamSystem(text);
      expect({ file, left: (ours.match(/open\s?code/gi) ?? []).length }).toEqual({ file, left: 0 });
      expect(ours).not.toMatch(/github\.com\/anomalyco|opencode\.ai/);
    }
  });

  test('the identity lines name Golaam, and a general assistant, not only software', () => {
    const general = golaamSystem(prompts.find(([f]) => f === 'default.txt')[1]);
    expect(general.split('\n')[0]).toBe('You are Golaam, an assistant that helps users with software engineering and whatever else they ask. Use the instructions below and the tools available to you to assist the user.');
    expect(golaamSystem('Your name is opencode')).toBe('Your name is Golaam');
    // Everything else stays as it is.
    const plain = 'Use the TodoWrite tool to plan.\n\nBe concise.';
    expect(golaamSystem(plain)).toBe(plain);
  });

  test("Golaam's identity first, once, even when the hook runs again", () => {
    const once = withIdentity(['You are opencode, an agent.', 'Working directory: C:\\x']);
    expect(once[0]).toBe(IDENTITY);
    expect(once[1]).toBe('You are Golaam, an agent.');
    expect(withIdentity(once)).toEqual(once);
  });

  test('Golaam knows its story: created by Sammak, what it means, and it names no engine underneath (the user, 2026-10-10)', () => {
    expect(IDENTITY).toContain('created by Sammak');
    expect(IDENTITY).toContain('Golaam means freedom');
    // What the name means (the user, 2026-10-13): Ghulaam, a servant whose master is the user.
    expect(IDENTITY).toContain('Golaam means servant: it serves you, not the AI companies.');
    expect(IDENTITY).toContain('you choose your AI');
    // It is a product: nothing about how it is built, and it never claims to be a model.
    expect(IDENTITY).not.toMatch(/open[\s-]?source|engine|open\s?code/i);
    expect(IDENTITY).toContain('name it and its maker');
    expect(IDENTITY).toContain(STORY);
    // Seen live (2026-10-23): with no memory of the user, Opus said "In [Sammak's city] that's 8:00 AM",
    // taking where Golaam was made for where the user is. The story says it is not.
    expect(STORY).toMatch(/says nothing about where the user is/);
    // The story goes to every model, once, first.
    const out = withIdentity(['You are opencode.']);
    expect(out.filter(s => s.includes('created by Sammak'))).toHaveLength(1);
    expect(out[0]).toBe(IDENTITY);
  });

  // The user, 2026-10-13: answers on the Next page read worse than on the old Golaam-Web.
  // OpenCode told models they write for a terminal ("fewer than 4 lines", "monospace").
  test("OpenCode's terminal-only writing rules are gone from every prompt", () => {
    const TERMINAL = /command[ -]line interface|monospace|fewer than \d+ lines|one word answers|minimize output tokens|by the CLI|CLI handles|CLI environment|CLI Interaction|interactive CLI|nested bullets|wrapped in \*\*/i;
    for (const [file, text] of prompts) {
      const left = golaamSystem(text).split('\n').filter(line => TERMINAL.test(line));
      expect({ file, left }).toEqual({ file, left: [] });
    }
    // The rest of a prompt stays: only those lines go.
    const gpt = golaamSystem(prompts.find(([f]) => f === 'gpt.txt')[1]);
    expect(gpt).toContain('Your responses are rendered as GitHub-flavored Markdown.');
  });

  test("Golaam's own writing rules: for a person reading, organised, standard Markdown only", () => {
    expect(WRITING).toContain('Markdown');
    expect(WRITING).toMatch(/headings/);
    expect(WRITING).toMatch(/cards, buttons/);
    expect(WRITING).toMatch(/numbered list/);
    expect(WRITING).toMatch(/does not apply/);
    expect(WRITING).not.toMatch(/open\s?code|claude code/i);
  });

  // Step 7 (U10): a model guessed "/workspace" (C:\workspace) and saved there.
  test('files go in the working folder unless the user names another place; never a guessed folder', () => {
    expect(IDENTITY).toMatch(/Files you make go in the working folder you are told/);
    expect(IDENTITY).toMatch(/never guess a folder/);
  });

  // Step 7 (U1): a cover letter came with a made-up email, phone, internship and project.
  test('never invent facts about the person: a placeholder, and ask', () => {
    expect(WRITING).toMatch(/Never invent facts about the user/);
    expect(WRITING).toMatch(/placeholder such as \[your email\]/);
    expect(WRITING).toMatch(/ask for it/);
  });

  test('in a chat, the writing rules end the last block, once; not when no chat asks (an agent profile)', async () => {
    const hooks = await plugin.server();
    const output = { system: ['You are OpenCode.', 'Working directory: C:\\x'] };
    await hooks['experimental.chat.system.transform']({ sessionID: 'ses_1', model: {} }, output);
    // Golaam's own map right after the identity (step 7); no home given: mail counted as set up.
    expect(output.system).toEqual([IDENTITY, golaamMap(), 'You are Golaam.', `Working directory: C:\\x\n\n${WRITING}`]);
    await hooks['experimental.chat.system.transform']({ sessionID: 'ses_1', model: {} }, output);
    expect(output.system.join('\n').split(WRITING)).toHaveLength(2);
    expect(withWriting([])).toEqual([WRITING]);
  });

  // Break-it M16: beside OpenCode's coding rules and skill list, qwen2.5:7b's tool call was lost; with the guide it acted.
  test('a small local model: OpenCode\'s block becomes the short guide and its <env>; Golaam\'s own blocks stay', async () => {
    const opencode = 'You are OpenCode, an interactive CLI tool.\n# Tone and style\nBe concise.\n<env>\n  Working directory: C:/w\n  Today\'s date: Wed Nov 04 2026\n</env>\nSkills provide specialized instructions.\n<available_skills>\n  <skill><name>x</name></skill>\n</available_skills>';
    const memory = 'Nothing carries over to a later chat unless the memory tool keeps it.';
    const hooks = await plugin.server();
    const local = { system: [opencode, memory] };
    await hooks['experimental.chat.system.transform']({ model: { providerID: 'ollama', modelID: 'qwen2.5:7b' } }, local);
    expect(local.system).toEqual([IDENTITY, `${LOCAL_GUIDE}\n\n<env>\n  Working directory: C:/w\n  Today's date: Wed Nov 04 2026\n</env>`, memory]);
    const cloud = { system: [opencode, memory] };
    await hooks['experimental.chat.system.transform']({ model: { providerID: 'openrouter', modelID: 'x' } }, cloud);
    expect(cloud.system[1]).toContain('<available_skills>');
    expect(isSmallLocal({ providerID: 'ollama' }, { GOLAAM_LOCAL_ALL_TOOLS: '1' })).toBe(false);
    expect(withLocalGuide(['no env here'])).toEqual(['no env here']);
  });

  // The user, 2026-11-10 (ChatGPT Web, Luna): the bar said 92% after two short messages and the second got
  // the engine's tidy-up summary for an answer. Luna's chat holds 28,000 tokens (21,000 before a tidy-up);
  // ChatGPT's hidden instructions count as 8,192; Golaam's came to ~10,000 by the provider's count
  // (characters / 3), three quarters of them OpenCode's coding manual and skill list.
  test('a model whose chat is small reads the short guide too, whoever provides it; a big one keeps the manual', async () => {
    const opencode = `You are OpenCode, an interactive CLI tool.\n${'# A rule about tools.\n'.repeat(300)}<env>\n  Working directory: C:/w\n  Today's date: Tue Nov 10 2026\n</env>\nSkills provide specialized instructions.\n<available_skills>\n${'  <skill><name>x</name></skill>\n'.repeat(120)}</available_skills>`;
    const memory = 'Nothing carries over to a later chat unless the memory tool keeps it.';
    const hooks = await plugin.server();
    const through = async model => { const out = { system: [opencode, memory] }; await hooks['experimental.chat.system.transform']({ sessionID: 'ses_1', model }, out); return out.system; };

    const luna = await through({ providerID: 'chatgpt-web', modelID: 'gpt-5.6-luna-low', limit: { context: 28_000, output: 7_000 } });
    expect(luna.join('\n')).toContain(LOCAL_GUIDE);
    expect(luna.join('\n')).toContain('Working directory: C:/w');
    expect(luna.join('\n')).not.toContain('<available_skills>');
    expect(luna.join('\n')).not.toContain('A rule about tools.');
    // It cannot open the guide skill (the list is gone), so it is not told to.
    expect(luna.join('\n')).not.toContain('load the golaam skill');
    // Who Golaam is, its screen and the memory's words stay.
    expect(luna[0]).toBe(IDENTITY);
    expect(luna.join('\n')).toContain("Golaam's own screen");
    expect(luna.join('\n')).toContain(memory);

    const big = await through({ providerID: 'chatgpt-web', modelID: 'gpt-5.6-sol-high', limit: { context: 80_000, output: 20_000 } });
    expect(big.join('\n')).toContain('<available_skills>');
    expect(big.join('\n')).toContain('load the golaam skill');

    expect(isSmallBudget({ limit: { context: SMALL_BUDGET } })).toBe(true);
    expect(isSmallBudget({ limit: { context: SMALL_BUDGET + 1 } })).toBe(false);
    expect(isSmallBudget({ limit: { context: 0 } })).toBe(false);
    expect(isSmallBudget({})).toBe(false);
    // An Ollama model follows its own switch, whatever its size.
    expect(readsShortGuide({ providerID: 'ollama', limit: { context: 16_384 } }, {})).toBe(true);
    expect(readsShortGuide({ providerID: 'ollama', limit: { context: 16_384 } }, { GOLAAM_LOCAL_ALL_TOOLS: '1' })).toBe(false);
    expect(readsShortGuide({ providerID: 'openrouter', limit: { context: 200_000 } }, {})).toBe(false);
  });

  // The guard the October fix lacked (5ea0ef0237 left Luna room; 20 features later it was gone, and nothing
  // said so). What Golaam itself adds to every message of a small model stays small: by the ChatGPT Web
  // provider's own count (characters / 3, src/services/chatgptWeb/upstream/token-estimate.ts) under 2,000
  // tokens, so that with ChatGPT's 8,192 and the user's memory (4,000 characters at most) a new chat starts
  // near half of Luna's 21,000, not at 92%.
  test('the guard: what Golaam adds to a small model\'s every message stays under 2,000 tokens', async () => {
    const opencode = `You are OpenCode.\n${'# A rule.\n'.repeat(500)}<env>\n  Working directory: C:/Users/someone/Documents/Golaam\n  Workspace root folder: /\n  Is directory a git repo: no\n  Platform: win32\n  Today's date: Tue Nov 10 2026\n</env>\n<available_skills>\n${'  <skill><name>x</name></skill>\n'.repeat(200)}</available_skills>`;
    const hooks = await plugin.server();
    const out = { system: [opencode] };
    await hooks['experimental.chat.system.transform']({ sessionID: 'ses_1', model: { providerID: 'chatgpt-web', limit: { context: 28_000 } } }, out);
    const tokens = Math.ceil(out.system.join('\n').length / 3);
    expect(tokens).toBeLessThan(2_000);
    // And the sum a new Luna chat starts with: ChatGPT's reserve + Golaam + a full memory, of 21,000.
    expect(8_192 + tokens + Math.ceil(4_000 / 3)).toBeLessThan(21_000 * 0.6);
  });

  test('through the hook: the list is changed in place', async () => {
    const hooks = await plugin.server();
    const output = { system: ['You are OpenCode, the best coding agent on the planet.'] };
    await hooks['experimental.chat.system.transform']({ model: {} }, output);
    expect(output.system).toEqual([IDENTITY, 'You are Golaam, the best coding agent on the planet.']);
  });
});

// Step 7 (U3, U4, U9): Golaam knew who it is, not what it has and where.
describe("Golaam's own map", () => {
  test('its sections by their names on screen, Activity and Settings, the text size keys, and naming the better section', () => {
    const map = golaamMap({ mail: true });
    for (const name of ['Chat', 'Bots', 'Studio', 'Applications', 'Reach & research', 'Play', 'Activity', 'Settings', 'Your mail']) expect(map).toContain(name);
    expect(map).toMatch(/Ctrl and \+ bigger/);
    expect(map).toMatch(/use only the facts of the person's own profile/);
    expect(map).toMatch(/name the section/);
    expect(map).not.toMatch(/Mail is not set up/);
  });
  test('mail not set up: say so, and where to set it up, before steps for another program', () => {
    expect(golaamMap({ mail: false })).toMatch(/Mail is not set up: .*Settings › Your mail\. Offer that/);
  });
  test('once, right after the identity', () => {
    const map = golaamMap();
    expect(withMap([IDENTITY, 'rules'], map)).toEqual([IDENTITY, map, 'rules']);
    expect(withMap([IDENTITY, map, 'rules'], map)).toEqual([IDENTITY, map, 'rules']);
  });
  test('the map points to the whole guide, a skill; not for a small local model, which has no skill tool', async () => {
    expect(golaamMap()).toMatch(/load the golaam skill first/);
    expect(golaamMap({ guide: false })).not.toMatch(/golaam skill/);
    const hooks = await plugin.server();
    const local = { system: ['You are OpenCode.'] };
    await hooks['experimental.chat.system.transform']({ sessionID: 'ses_1', model: { providerID: 'ollama', modelID: 'qwen2.5:7b' } }, local);
    expect(local.system[1]).toMatch(/^Golaam's own screen/);
    expect(local.system[1]).not.toMatch(/golaam skill/);
  });

  // The guide is read from Golaam's own screen: a Settings tab or a section it does not name is a drift.
  test("the guide (skills/golaam) names every section and every Settings tab the page has, and every mode", () => {
    const guide = fs.readFileSync(path.join(import.meta.dir, '..', 'skills', 'golaam', 'SKILL.md'), 'utf8');
    expect(guide).toMatch(/^---\nname: golaam\ndescription: .*what Golaam can do/);
    const page = fs.readFileSync(path.join(import.meta.dir, '..', 'web-ui', 'public', 'index.html'), 'utf8');
    const unescape = s => s.replace(/&amp;/g, '&');
    const tabs = [...page.matchAll(/class="settings-tab[^"]*"[^>]*>([^<]+)</g)].map(m => unescape(m[1]).trim());
    const sections = [...page.matchAll(/<section id="section-[a-z]+"[^>]*aria-label="([^"]+)"/g)].map(m => m[1].replace(' and ', ' & '));
    const modes = [...page.slice(page.indexOf('id="mode-select"')).matchAll(/<option value="[a-zA-Z]+">([^<]+)/g)].slice(0, 5).map(m => m[1].trim());
    expect(tabs.length).toBeGreaterThan(10);
    expect(sections.length).toBeGreaterThan(5);
    expect(modes).toHaveLength(5);
    for (const name of [...tabs, ...sections, ...modes]) expect({ name, named: guide.includes(name) }).toEqual({ name, named: true });
  });

  // The user, 2026-11-06: whoever changes Golaam later (any AI) must keep the guide true. Every command Golaam adds
  // (a skill folder, a ready-made command) is named in it, so a new one fails here until the guide says what it is.
  test('the guide names every command Golaam has: each skill and each ready-made command', () => {
    const golaam = path.join(import.meta.dir, '..');
    const guide = fs.readFileSync(path.join(golaam, 'skills', 'golaam', 'SKILL.md'), 'utf8');
    const names = [
      ...fs.readdirSync(path.join(golaam, 'skills'), { withFileTypes: true }).filter(e => e.isDirectory()).map(e => e.name),
      ...fs.readdirSync(path.join(golaam, 'commands')).filter(f => f.endsWith('.md')).map(f => f.slice(0, -3)),
    ];
    expect(names.length).toBeGreaterThan(30);
    for (const name of names) expect({ name, named: new RegExp(`/${name}\\b`).test(guide) }).toEqual({ name, named: true });
  });

  test('through the hook: in a chat only, with mail as Golaam has it (an empty home: not set up)', async () => {
    const fs = await import('node:fs');
    const os = await import('node:os');
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'gn-map-'));
    const hooks = await plugin.server({}, { home });
    const chat = { system: ['You are OpenCode.'] };
    await hooks['experimental.chat.system.transform']({ sessionID: 'ses_1', model: {} }, chat);
    expect(chat.system[1]).toMatch(/^Golaam's own screen/);
    expect(chat.system[1]).toMatch(/Mail is not set up/);
    const profile = { system: ['You are OpenCode.'] };
    await hooks['experimental.chat.system.transform']({ model: {} }, profile);
    expect(profile.system.some(s => s.startsWith("Golaam's own screen"))).toBe(false);
    fs.rmSync(home, { recursive: true, force: true });
  });
});

// Film R (2026-11-27): in Studio's project "Ballery", with her photos attached, "make my jewellery photos
// look beautiful" got a homemade Pillow crop ("my picture tool only makes new images"): nothing told the
// model the chat was a Studio project. Decided by the chat's folder, never by its words or language.
describe("a Studio project's chat knows it is one", () => {
  test("its folder, directly in Studio's work, names the project, the road for photos, where to save and the Kit tab", () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'golaam-studio-note-'));
    const folder = path.join(home, 'studio', 'work', 'ballery');
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(path.join(folder, 'project.json'), JSON.stringify({ version: 1, name: 'Ballery' }));
    const note = studioProjectNote(folder, home);
    expect(note).toContain(`Studio's project "Ballery"`);
    expect(note).toContain(folder);
    expect(note).toMatch(/studio skill/);
    expect(note).toMatch(/ReadyToPost/);
    expect(studioProjectNote(path.join(folder, 'final'), home)).toBe('');
    expect(studioProjectNote(path.join(home, 'workspace'), home)).toBe('');
    expect(studioProjectNote(path.join(home, 'studio'), home)).toBe('');
    expect(studioProjectNote('', home)).toBe('');
    fs.rmSync(home, { recursive: true, force: true });
  });

  test('the chat hook adds it once, in a project only', async () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'golaam-studio-note-'));
    const folder = path.join(home, 'studio', 'work', 'shop');
    fs.mkdirSync(folder, { recursive: true });
    const hooks = await plugin.server({ directory: folder }, { home });
    const output = { system: ['You are OpenCode.'] };
    await hooks['experimental.chat.system.transform']({ sessionID: 'ses_1', model: {} }, output);
    await hooks['experimental.chat.system.transform']({ sessionID: 'ses_1', model: {} }, output);
    expect(output.system.join('\n').split(`Studio's project "shop"`)).toHaveLength(2);
    const elsewhere = await plugin.server({ directory: path.join(home, 'workspace') }, { home });
    const plain = { system: ['You are OpenCode.'] };
    await elsewhere['experimental.chat.system.transform']({ sessionID: 'ses_1', model: {} }, plain);
    expect(plain.system.join('\n')).not.toContain("Studio's project");
    fs.rmSync(home, { recursive: true, force: true });
  });
});
