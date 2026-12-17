import { describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { MEMORY_RULE } from '../../plugins/memory.mjs';
import { MEDIA_KEY_NAMES } from '../../plugins/media.mjs';
import { __testing as listening } from '../../engines/listenEngines.ts';
import { WRITING, golaamMap } from '../../plugins/identity.mjs';

// Golaam's own map in a chat (a test home: no mailbox set; Claude here opens no skill, so no guide line).
const MAP = golaamMap({ mail: false, guide: false });
import { OFF_RECORD_INSTRUCTIONS } from '../../plugins/memory.mjs';
import { BACKGROUND_TOOL_NAMES, BROWSER_TOOL_NAME, browserTool, cardAsk, memoryTool, DOCUMENT_TOOL_NAME, DOCUMENT_TOOL_NAMES, documentTool, formTool, MAIL_TOOL_NAME, mailTool, PLAY_TOOL_NAME, REACH_TOOL_NAME, reachTool, MEDIA_TOOL_NAMES, mediaTools, GOLAAM_PROMPT, MEMORY_TOOL_NAME, claudeEnv, createGolaamClaude, headerOf, newMessages, plugins, settingsFor, watchLimits, withoutSystem, listSkills, openSkill, SKILL_TOOL_NAME } from './index.mjs';

// Hermetic: a fake bridge (`base`) and a fake Golaam server (`fetchImpl`).
// Nothing starts Claude Code; nothing leaves this process.

const ask = answer => async () => answer;

describe('the settings Claude Code runs with', () => {
  test("the chat's mode becomes Claude Code's mode, in its folder", () => {
    for (const mode of ['default', 'acceptEdits', 'plan', 'dontAsk']) {
      const s = settingsFor({ mode, cwd: 'C:/demo' }, { ask: ask(null), claudeHome: 'C:/h', browser: false, reach: false, media: false, env: {} });
      expect(s.permissionMode).toBe(mode);
      expect(s.cwd).toBe('C:/demo');
      expect(s.allowDangerouslySkipPermissions).toBeUndefined();
    }
  });

  test('Bypass carries the second yes the Agent SDK wants', () => {
    const s = settingsFor({ mode: 'bypassPermissions', cwd: 'C:/demo' }, { ask: ask(null), claudeHome: 'C:/h', browser: false, reach: false, media: false, env: {} });
    expect(s.permissionMode).toBe('bypassPermissions');
    expect(s.allowDangerouslySkipPermissions).toBe(true);
  });

  test('no chat, or a mode it does not know, runs as Never ask', () => {
    expect(settingsFor(null, { ask: ask(null), claudeHome: 'C:/h', browser: false, reach: false, media: false, env: {} }).permissionMode).toBe('dontAsk');
    expect(settingsFor({ mode: 'auto' }, { ask: ask(null), claudeHome: 'C:/h', browser: false, reach: false, media: false, env: {} }).permissionMode).toBe('dontAsk');
  });

  test("the user's ~/.claude is never read: no setting sources, Golaam's own folder and words", () => {
    const s = settingsFor({ mode: 'default' }, { ask: ask(null), claudeHome: 'C:/golaam/claude', env: {} });
    expect(s.settingSources).toEqual([]);
    expect(s.env.CLAUDE_CONFIG_DIR).toBe('C:/golaam/claude');
    expect(s.systemPrompt).toBe(`${GOLAAM_PROMPT}\n\n${MAP}`);
    expect(GOLAAM_PROMPT).not.toContain('Claude Code');
    // Golaam's story reaches Claude on the plan too (it drops OpenCode's system messages, identity's with them).
    expect(GOLAAM_PROMPT).toContain('created by Sammak');
    expect(GOLAAM_PROMPT).toContain('Golaam means servant');
    // Golaam's writing rules too (the user, 2026-10-13: answers should read well on the page).
    expect(GOLAAM_PROMPT).toContain(WRITING);
    expect(GOLAAM_PROMPT).not.toContain('Be clear and brief.');
  });

  test('the plan, never an API key: keys are taken out of what Claude Code sees', () => {
    const env = claudeEnv({ ANTHROPIC_API_KEY: 'k', ANTHROPIC_AUTH_TOKEN: 't', CLAUDE_CODE_OAUTH_TOKEN: 'plan', PATH: 'p' }, 'C:/h');
    expect(env.ANTHROPIC_API_KEY).toBeUndefined();
    expect(env.ANTHROPIC_AUTH_TOKEN).toBeUndefined();
    expect(env.CLAUDE_CODE_OAUTH_TOKEN).toBe('plan');
    expect(env.PATH).toBe('p');
  });

  test("a helper's answer comes back in the same message: Claude Code runs nothing in the background", () => {
    // Found 2026-11-14 (/rank on the plan): Claude Code's Agent tool now backgrounds helpers by
    // default and ends its turn at once; Golaam reads one turn per message, so the helper's
    // answer was lost ("the scoring agent is still working… Nothing has been saved yet").
    expect(claudeEnv({ PATH: 'p' }, 'C:/h').CLAUDE_CODE_DISABLE_BACKGROUND_TASKS).toBe('1');
    // Also when the server's own environment says otherwise, and in every chat's settings.
    expect(claudeEnv({ CLAUDE_CODE_DISABLE_BACKGROUND_TASKS: '' }, 'C:/h').CLAUDE_CODE_DISABLE_BACKGROUND_TASKS).toBe('1');
    const s = settingsFor({ mode: 'default' }, { ask: ask(null), claudeHome: 'C:/h', browser: false, reach: false, media: false, env: {} });
    expect(s.env.CLAUDE_CODE_DISABLE_BACKGROUND_TASKS).toBe('1');
  });
});

describe("the plan's limits, watched on the way past", () => {
  async function* messages() {
    yield { type: 'system' };
    yield { type: 'rate_limit_event', rate_limit_info: { utilization: 0.9, rateLimitType: 'five_hour' } };
    yield { type: 'assistant' };
    yield { type: 'result' };
  }

  test('every message still reaches the bridge, in order; each limit report is passed on', async () => {
    const q = messages();
    const reports = [];
    watchLimits(q, info => reports.push(info));
    const seen = [];
    for await (const m of q) seen.push(m.type);
    expect(seen).toEqual(['system', 'rate_limit_event', 'assistant', 'result']);
    expect(reports).toEqual([{ utilization: 0.9, rateLimitType: 'five_hour' }]);
  });

  test('a report that throws never stops the chat', async () => {
    const q = messages();
    watchLimits(q, () => { throw new Error('Golaam unreachable'); });
    const seen = [];
    for await (const m of q) seen.push(m.type);
    expect(seen).toHaveLength(4);
  });

  test('the watch is set when the bridge creates the query', () => {
    const s = settingsFor({ mode: 'default', cwd: 'C:/demo' }, { ask: ask(null), claudeHome: 'C:/h', browser: false, reach: false, media: false, env: {}, onLimits: () => {} });
    expect(typeof s.onQueryCreated).toBe('function');
    expect(settingsFor({ mode: 'default' }, { ask: ask(null), claudeHome: 'C:/h', browser: false, reach: false, media: false, env: {} }).onQueryCreated).toBeUndefined();
  });
});

describe("Golaam's memory reaches Claude", () => {
  test("the chat's snapshot follows Golaam's own instructions", () => {
    const s = settingsFor({ mode: 'default', cwd: 'C:/demo', memory: '<golaam-memory>\n- Name is Sam.\n</golaam-memory>' }, { ask: ask(null), claudeHome: 'C:/h', browser: false, reach: false, media: false, env: {} });
    expect(s.systemPrompt.startsWith(GOLAAM_PROMPT)).toBe(true);
    expect(s.systemPrompt).toContain('- Name is Sam.');
  });

  test('the memory tool is offered, and runs without asking (it is Golaam\'s notes, not the project)', () => {
    const s = settingsFor({ mode: 'default', cwd: 'C:/demo' }, { ask: ask(null), claudeHome: 'C:/h', browser: false, reach: false, media: false, env: {}, memoryCall: async () => ({ output: 'ok' }) });
    expect(Object.keys(s.mcpServers)).toEqual(['golaam']);
    expect(s.allowedTools).toEqual([MEMORY_TOOL_NAME, SKILL_TOOL_NAME, ...DOCUMENT_TOOL_NAMES]);
    expect(MEMORY_TOOL_NAME).toBe('mcp__golaam__memory');
  });

  test('with the memory tool, the rule that nothing lasts unless it keeps it (board 5.4); off the record, not', () => {
    const base = { ask: ask(null), claudeHome: 'C:/h', browser: false, reach: false, media: false, env: {}, memoryCall: async () => ({ output: 'ok' }) };
    expect(settingsFor({ mode: 'default', cwd: 'C:/demo' }, base).systemPrompt).toContain(MEMORY_RULE);
    expect(settingsFor({ mode: 'default', cwd: 'C:/demo', offRecord: true }, base).systemPrompt).not.toContain(MEMORY_RULE);
    expect(settingsFor({ mode: 'default', cwd: 'C:/demo' }, { ...base, memoryCall: undefined }).systemPrompt).not.toContain(MEMORY_RULE);
  });

  test('learn (board 5.4): checked by Golaam\'s server, then the card in every mode (Bypass too), kept only on a yes', async () => {
    const calls = [];
    const call = async args => {
      calls.push(args.action);
      if (args.action === 'learn_check') return { check: { ok: true, skill: { name: 'cover-letters', title: 'Cover letters', when: 'w', text: 't' } } };
      if (args.action === 'learn_keep') return { ok: true, output: 'Learned: Cover letters' };
      return { output: 'ok' };
    };
    const cards = [];
    const keep = memoryTool(call, cardAsk(async card => { cards.push(card); return { behavior: 'allow' }; }, 'bypassPermissions'));
    expect((await keep.handler({ action: 'learn', title: 'Cover letters', when: 'w', text: 't' })).content[0].text).toBe('Learned: Cover letters. It is used from the next chat on.');
    expect(calls).toEqual(['learn_check', 'learn_keep']);
    expect(cards).toEqual([{ toolName: 'LearnSkill', input: { title: 'Cover letters', when: 'w', text: 't' }, toolUseId: null }]);
    calls.length = 0;
    const never = memoryTool(call, cardAsk(ask({ behavior: 'allow' }), 'dontAsk'));
    expect((await never.handler({ action: 'learn', title: 'Cover letters', when: 'w', text: 't' })).content[0].text).toBe('Not kept: nobody could say yes to it here.');
    expect(calls).toEqual(['learn_check']);
    expect((await keep.handler({ action: 'remember', about: 'user', text: 'x' })).content[0].text).toBe('ok');
  });

  test('Mail (board "Mail at the desk"): offered when a mailbox is set; it asks by itself before sending', () => {
    const base = { ask: ask(null), claudeHome: 'C:/h', browser: false, reach: false, media: false, env: {}, memoryCall: async () => ({ output: 'ok' }) };
    expect(settingsFor({ mode: 'default', cwd: 'C:/demo' }, { ...base, mail: () => true }).allowedTools).toEqual([MEMORY_TOOL_NAME, SKILL_TOOL_NAME, ...DOCUMENT_TOOL_NAMES, MAIL_TOOL_NAME]);
    expect(settingsFor({ mode: 'default', cwd: 'C:/demo' }, { ...base, mail: () => false }).allowedTools).toEqual([MEMORY_TOOL_NAME, SKILL_TOOL_NAME, ...DOCUMENT_TOOL_NAMES]);
    expect(MAIL_TOOL_NAME).toBe('mcp__golaam__Mail');
  });

  test("Golaam's picks for Play: offered with an add-on that gives lists, through the server's door; it asks nothing", () => {
    const base = { ask: ask(null), claudeHome: 'C:/h', browser: false, reach: false, media: false, env: { GOLAAM_TASK_DIR: 'C:/t' }, memoryCall: async () => ({ output: 'ok' }), toolCall: async () => ({}) };
    expect(settingsFor({ mode: 'default', cwd: 'C:/demo' }, { ...base, play: () => true }).allowedTools).toEqual([MEMORY_TOOL_NAME, SKILL_TOOL_NAME, ...DOCUMENT_TOOL_NAMES, PLAY_TOOL_NAME]);
    expect(settingsFor({ mode: 'default', cwd: 'C:/demo' }, { ...base, play: () => false }).allowedTools).toEqual([MEMORY_TOOL_NAME, SKILL_TOOL_NAME, ...DOCUMENT_TOOL_NAMES]);
    // No door to the server (no chat to call for): not offered at all.
    expect(settingsFor({ mode: 'default', cwd: 'C:/demo' }, { ...base, toolCall: null, play: () => true }).allowedTools).toEqual([MEMORY_TOOL_NAME, SKILL_TOOL_NAME, ...DOCUMENT_TOOL_NAMES]);
    expect(PLAY_TOOL_NAME).toBe('mcp__golaam__play_picks');
  });

  test("the chat's Plugins services join the memory tool; theirs are asked about, not allowed", () => {
    const turn = { mode: 'default', cwd: 'C:/demo', mcp: [{ name: 'wiki', url: 'https://wiki.example/mcp' }, { name: 'golaam', url: 'https://x.example' }, { name: 'bad', url: 'file:///c:/x' }] };
    const s = settingsFor(turn, { ask: ask(null), claudeHome: 'C:/h', browser: false, reach: false, media: false, env: {}, memoryCall: async () => ({}) });
    expect(Object.keys(s.mcpServers)).toEqual(['wiki', 'golaam']);
    expect(s.mcpServers.wiki).toEqual({ type: 'http', url: 'https://wiki.example/mcp' });
    expect(s.mcpServers.golaam.type).toBe('sdk');
    expect(s.allowedTools).toEqual([MEMORY_TOOL_NAME, SKILL_TOOL_NAME, ...DOCUMENT_TOOL_NAMES]);
    expect(plugins(undefined)).toEqual({});
  });

  test('Delegate and Schedule join memory, unasked (every run asks as a review); not inside a background task', () => {
    const s = settingsFor({ mode: 'default', cwd: 'C:/demo' }, { ask: ask(null), claudeHome: 'C:/h', browser: false, reach: false, media: false, bots: true, env: {}, memoryCall: async () => ({}), toolCall: async () => ({}) });
    expect(s.allowedTools).toEqual([MEMORY_TOOL_NAME, SKILL_TOOL_NAME, ...BACKGROUND_TOOL_NAMES, ...DOCUMENT_TOOL_NAMES]);
    expect(BACKGROUND_TOOL_NAMES).toEqual(['mcp__golaam__delegate', 'mcp__golaam__schedule', 'mcp__golaam__message_bot']);
    // message_bot only with a bot of the user's own to talk to (the user, 2026-10-13); none in this test's home.
    const noBots = settingsFor({ mode: 'default', cwd: 'C:/demo' }, { ask: ask(null), claudeHome: 'C:/h', browser: false, reach: false, media: false, env: {}, memoryCall: async () => ({}), toolCall: async () => ({}) });
    expect(noBots.allowedTools).toEqual([MEMORY_TOOL_NAME, SKILL_TOOL_NAME, 'mcp__golaam__delegate', 'mcp__golaam__schedule', ...DOCUMENT_TOOL_NAMES]);
    const inTask = settingsFor({ mode: 'default', cwd: 'C:/demo' }, { ask: ask(null), claudeHome: 'C:/h', browser: false, reach: false, media: false, env: { GOLAAM_TASK_DIR: 'C:/t' }, memoryCall: async () => ({}), toolCall: async () => ({}) });
    expect(inTask.allowedTools).toEqual([MEMORY_TOOL_NAME, SKILL_TOOL_NAME, ...DOCUMENT_TOOL_NAMES]);
    const phone = settingsFor({ mode: 'default', cwd: 'C:/demo' }, { ask: ask(null), claudeHome: 'C:/h', browser: false, reach: false, media: false, bots: true, env: { GOLAAM_TASK_DIR: 'C:/t', GOLAAM_TASK_CONVERSATION: 'telegram' }, memoryCall: async () => ({}), toolCall: async () => ({}) });
    expect(phone.allowedTools).toEqual([MEMORY_TOOL_NAME, SKILL_TOOL_NAME, ...BACKGROUND_TOOL_NAMES, ...DOCUMENT_TOOL_NAMES]);
  });

  test("Golaam's browser joins them where there is a browser to run it; it asks by itself", () => {
    const s = settingsFor({ mode: 'default', cwd: 'C:/demo' }, { ask: ask(null), claudeHome: 'C:/h', browser: true, reach: false, media: false, env: {}, memoryCall: async () => ({}) });
    expect(s.allowedTools).toEqual([MEMORY_TOOL_NAME, SKILL_TOOL_NAME, BROWSER_TOOL_NAME, ...DOCUMENT_TOOL_NAMES]);
    expect(BROWSER_TOOL_NAME).toBe('mcp__golaam__browser');
  });

  test('ReachFetch joins them, asking nothing (it only reads)', async () => {
    const s = settingsFor({ mode: 'default', cwd: 'C:/demo' }, { ask: ask(null), claudeHome: 'C:/h', browser: false, media: false, env: {}, memoryCall: async () => ({}) });
    expect(s.allowedTools).toEqual([MEMORY_TOOL_NAME, SKILL_TOOL_NAME, REACH_TOOL_NAME, ...DOCUMENT_TOOL_NAMES]);
    expect(REACH_TOOL_NAME).toBe('mcp__golaam__reach_fetch');
    // Its work is golaam/src/services/reach/reach.ts: the address and backend reach it as given.
    const seen = [];
    const reach = reachTool(async args => { seen.push(args); return 'Read via jina: page'; });
    const out = await reach.handler({ url: 'https://example.com/a', backend: 'jina' }, {});
    expect(seen).toEqual([{ url: 'https://example.com/a', backend: 'jina' }]);
    expect(out.content[0].text).toBe('Read via jina: page');
  });

  // Step 7 (U3, U4): every model knows Golaam's own screen; Claude here drops OpenCode's system messages, the map with them.
  test("Golaam's own map in a chat, with mail as it is; not in a call with no tools (a title)", () => {
    const base = { ask: ask(null), claudeHome: 'C:/h', browser: false, reach: false, media: false, env: {} };
    expect(settingsFor({ mode: 'default' }, { ...base, mail: false }).systemPrompt).toContain('Mail is not set up');
    const ready = settingsFor({ mode: 'default' }, { ...base, mail: true }).systemPrompt;
    expect(ready).toContain("Golaam's own screen");
    expect(ready).not.toContain('Mail is not set up');
    expect(ready).not.toContain('golaam skill');
    expect(settingsFor({ mode: 'default' }, { ...base, talkOnly: true }).systemPrompt).toBe(GOLAAM_PROMPT);
  });

  test('no chat, no memory tool', () => {
    const s = settingsFor(null, { ask: ask(null), claudeHome: 'C:/h', browser: false, reach: false, media: false, env: {}, memoryCall: async () => ({}) });
    expect(s.mcpServers).toBeUndefined();
    expect(s.systemPrompt).toBe(GOLAAM_PROMPT);
  });
});

describe("what Claude Code would ask goes to the user's card", () => {
  const opts = { toolUseID: 'tu_1' };

  test('yes runs the step as asked; no refuses it', async () => {
    const yes = settingsFor({ mode: 'default' }, { ask: ask({ behavior: 'allow' }), claudeHome: 'C:/h', browser: false, reach: false, media: false, env: {} });
    expect(await yes.canUseTool('Bash', { command: 'ls' }, opts)).toEqual({ behavior: 'allow', updatedInput: { command: 'ls' } });
    const no = settingsFor({ mode: 'default' }, { ask: ask({ behavior: 'deny' }), claudeHome: 'C:/h', browser: false, reach: false, media: false, env: {} });
    expect((await no.canUseTool('Bash', { command: 'ls' }, opts)).behavior).toBe('deny');
  });

  test('a call with no tools (a chat title) gets no tools, no Plugins, and never asks', async () => {
    let asked = 0;
    const turn = { mode: 'bypassPermissions', cwd: 'C:/demo', mcp: [{ name: 'wiki', url: 'https://wiki.example/mcp' }] };
    const s = settingsFor(turn, { ask: async () => { asked++; return { behavior: 'allow' }; }, claudeHome: 'C:/h', browser: false, reach: false, media: false, env: {}, memoryCall: async () => ({}), talkOnly: true });
    expect(s.tools).toEqual([]);
    expect(s.mcpServers).toBeUndefined();
    expect((await s.canUseTool('mcp__wiki__read', { repoName: 'a/b' }, opts)).behavior).toBe('deny');
    expect(asked).toBe(0);
    expect(settingsFor(turn, { ask: ask(null), claudeHome: 'C:/h', browser: false, reach: false, media: false, env: {} }).tools).toBeUndefined();
  });

  test('a question returns its answers in the input', async () => {
    const s = settingsFor({ mode: 'default' }, { ask: ask({ behavior: 'allow', answers: { 'Which?': 'Red' } }), claudeHome: 'C:/h', browser: false, reach: false, media: false, env: {} });
    const r = await s.canUseTool('AskUserQuestion', { questions: [{ question: 'Which?' }] }, opts);
    expect(r.updatedInput.answers).toEqual({ 'Which?': 'Red' });
  });

  test('if Golaam cannot be reached, the answer is no', async () => {
    const s = settingsFor({ mode: 'default' }, { ask: async () => { throw new Error('down'); }, claudeHome: 'C:/h', browser: false, reach: false, media: false, env: {} });
    expect((await s.canUseTool('Edit', {}, opts)).behavior).toBe('deny');
  });
});

describe("a chat continues Claude's own session", () => {
  // A fake bridge whose stream ends with Claude's session id, as the real one does.
  function setup(turn = { mode: 'default', cwd: 'C:/demo' }) {
    const made = [];
    let n = 0;
    const base = {
      languageModel(id, settings) {
        const call = { id, settings };
        made.push(call);
        return {
          doStream: async o => {
            call.prompt = o.prompt;
            const sid = settings.resume ?? `claude-${++n}`;
            return {
              stream: new ReadableStream({
                start(c) {
                  c.enqueue({ type: 'text-delta', delta: 'hi' });
                  c.enqueue({ type: 'finish', providerMetadata: { 'claude-code': { sessionId: sid } } });
                  c.close();
                },
              }),
            };
          },
        };
      },
    };
    const fetchImpl = async () => ({ ok: true, json: async () => turn });
    const provider = createGolaamClaude({ golaamUrl: 'http://127.0.0.1:3747', golaamToken: 't', claudeHome: 'C:/h', fetchImpl, base });
    const drain = async r => { const reader = r.stream.getReader(); while (!(await reader.read()).done); };
    const user = text => ({ role: 'user', content: [{ type: 'text', text }] });
    const answer = text => ({ role: 'assistant', content: [{ type: 'text', text }] });
    const tools = [{ type: 'function', name: 'read' }];
    return { provider, made, drain, user, answer, tools };
  }

  test('the second message continues the same Claude session, sending only itself', async () => {
    const { provider, made, drain, user, answer, tools } = setup();
    const model = provider.languageModel('claude-opus-5-5');
    const headers = { 'X-Session-Id': 'ses_1' };
    await drain(await model.doStream({ headers, tools, prompt: [{ role: 'system', content: 'x' }, user('My fruit is pomegranate.')] }));
    expect(made[0].settings.resume).toBeUndefined();
    await drain(await model.doStream({ headers, tools, prompt: [user('My fruit is pomegranate.'), answer('OK'), user('Which fruit?')] }));
    expect(made[1].settings.resume).toBe('claude-1');
    expect(made[1].prompt).toEqual([user('Which fruit?')]);
  });

  test("a title call (no tools) neither continues nor is remembered", async () => {
    const { provider, made, drain, user, answer, tools } = setup();
    const headers = { 'X-Session-Id': 'ses_2' };
    await drain(await provider.languageModel('claude-haiku-4-5').doStream({ headers, prompt: [user('Generate a title')] }));
    await drain(await provider.languageModel('claude-haiku-4-5').doStream({ headers, prompt: [user('a'), answer('b'), user('c')] }));
    expect(made[1].settings.resume).toBeUndefined();
    expect(made[1].prompt).toHaveLength(3);
    // It runs with no tools of Claude's own either.
    expect(made[0].settings.tools).toEqual([]);
    // ...and a chat on the same session is not mixed with it.
    await drain(await provider.languageModel('claude-haiku-4-5').doStream({ headers, tools, prompt: [user('a')] }));
    expect(made[2].settings.resume).toBeUndefined();
    expect(made[2].settings.tools).toBeUndefined();
  });

  // Board "One Golaam", step 3: Claude Code writes no transcript of a chat off the record.
  test('off the record: Claude keeps no transcript, so nothing is continued; the whole chat is sent each time', async () => {
    const { provider, made, drain, user, answer, tools } = setup({ mode: 'default', cwd: 'C:/demo', memory: '', offRecord: true });
    const model = provider.languageModel('claude-opus-5-5');
    const headers = { 'X-Session-Id': 'ses_off' };
    await drain(await model.doStream({ headers, tools, prompt: [user('a private question')] }));
    await drain(await model.doStream({ headers, tools, prompt: [user('a private question'), answer('OK'), user('and then?')] }));
    expect(made.map(m => m.settings.persistSession)).toEqual([false, false]);
    // Told it is off the record, on either screen (the engine's own system words never reach Claude).
    expect(made[0].settings.systemPrompt).toBe(`${GOLAAM_PROMPT}

${golaamMap({ mail: false, guide: true })}

${OFF_RECORD_INSTRUCTIONS}`);
    expect(made[1].settings.resume).toBeUndefined();
    expect(made[1].prompt).toHaveLength(3);
    // An ordinary chat: Claude's own default (its transcript kept, to continue).
    const plain = setup();
    await drain(await plain.provider.languageModel('claude-opus-5-5').doStream({ headers: { 'X-Session-Id': 'ses_1' }, tools, prompt: [user('hi')] }));
    expect('persistSession' in plain.made[0].settings).toBe(false);
    expect(plain.made[0].settings.systemPrompt).not.toContain(OFF_RECORD_INSTRUCTIONS);
  });

  test('another chat, or another model, starts its own Claude session', async () => {
    const { provider, made, drain, user, answer, tools } = setup();
    await drain(await provider.languageModel('claude-opus-5-5').doStream({ headers: { 'X-Session-Id': 'ses_a' }, tools, prompt: [user('1')] }));
    await drain(await provider.languageModel('claude-opus-5-5').doStream({ headers: { 'X-Session-Id': 'ses_b' }, tools, prompt: [user('1'), answer('2'), user('3')] }));
    await drain(await provider.languageModel('claude-sonnet-5-5').doStream({ headers: { 'X-Session-Id': 'ses_a' }, tools, prompt: [user('1'), answer('2'), user('3')] }));
    expect(made[1].settings.resume).toBeUndefined();
    expect(made[2].settings.resume).toBeUndefined();
    expect(made[2].prompt).toHaveLength(3);
  });
});

describe('the provider OpenCode loads', () => {
  function fakes(turn) {
    const posted = [];
    const fetchImpl = async (url, init) => {
      const body = JSON.parse(init.body);
      posted.push({ path: new URL(url).pathname, body, token: init.headers['x-golaam-token'] });
      if (new URL(url).pathname.endsWith('/turn')) return { ok: true, json: async () => turn };
      return { ok: true, json: async () => ({ behavior: 'allow' }) };
    };
    const made = [];
    const base = {
      languageModel(id, settings) {
        made.push({ id, settings });
        return { doStream: async o => ({ stream: 'S', prompt: o.prompt }), doGenerate: async o => ({ prompt: o.prompt }) };
      },
    };
    return { posted, made, fetchImpl, base };
  }

  test("each call finds its chat by OpenCode's session header, and drops OpenCode's own instructions", async () => {
    const f = fakes({ mode: 'acceptEdits', cwd: 'C:/demo' });
    const provider = createGolaamClaude({ golaamUrl: 'http://127.0.0.1:3747', golaamToken: 'tok', claudeHome: 'C:/h', fetchImpl: f.fetchImpl, base: f.base });
    const model = provider.languageModel('claude-opus-5-5');
    expect(model.specificationVersion).toBe('v3');
    const out = await model.doStream({
      headers: { 'X-Session-Id': 'ses_1' },
      prompt: [{ role: 'system', content: 'You are OpenCode. Use todowrite.' }, { role: 'user', content: [{ type: 'text', text: 'hi' }] }],
    });
    expect(f.posted[0]).toEqual({ path: '/api/engine/claude/turn', body: { sessionID: 'ses_1' }, token: 'tok' });
    expect(f.made[0].id).toBe('claude-opus-5-5');
    expect(f.made[0].settings.permissionMode).toBe('acceptEdits');
    expect(f.made[0].settings.cwd).toBe('C:/demo');
    expect(out.prompt.map(m => m.role)).toEqual(['user']);
  });

  test("its asks name the chat's session", async () => {
    const f = fakes({ mode: 'default', cwd: 'C:/demo' });
    const provider = createGolaamClaude({ golaamUrl: 'http://127.0.0.1:3747', golaamToken: 'tok', claudeHome: 'C:/h', fetchImpl: f.fetchImpl, base: f.base });
    await provider('claude-opus-5-5').doStream({ headers: { 'x-session-id': 'ses_2' }, tools: [{ type: 'function', name: 'bash' }], prompt: [] });
    await f.made[0].settings.canUseTool('Bash', { command: 'ls' }, { toolUseID: 'tu_9' });
    expect(f.posted[1]).toEqual({ path: '/api/engine/claude/ask', body: { sessionID: 'ses_2', toolName: 'Bash', input: { command: 'ls' }, toolUseId: 'tu_9' }, token: 'tok' });
  });

  test('without a session header it runs as Never ask', async () => {
    const f = fakes({ mode: 'bypassPermissions', cwd: 'C:/demo' });
    const provider = createGolaamClaude({ golaamUrl: 'http://127.0.0.1:3747', golaamToken: 'tok', claudeHome: 'C:/h', fetchImpl: f.fetchImpl, base: f.base });
    await provider.languageModel('claude-opus-5-5').doGenerate({ headers: {}, prompt: [] });
    expect(f.posted).toHaveLength(0);
    expect(f.made[0].settings.permissionMode).toBe('dontAsk');
  });

  test('headers are matched whatever their case', () => {
    expect(newMessages([{ role: 'user' }, { role: 'assistant' }, { role: 'user', n: 1 }, { role: 'user', n: 2 }])).toEqual([{ role: 'user', n: 1 }, { role: 'user', n: 2 }]);
    expect(newMessages([{ role: 'user', n: 0 }])).toEqual([{ role: 'user', n: 0 }]);
    expect(headerOf({ 'X-Session-Id': 'a' }, 'x-session-id')).toBe('a');
    expect(headerOf(undefined, 'x')).toBeUndefined();
    expect(withoutSystem({ prompt: [{ role: 'system' }, { role: 'assistant' }] }).prompt).toEqual([{ role: 'assistant' }]);
  });
});

describe("Golaam's browser for Claude", () => {
  const action = async args => ({ ok: true, message: `Tab ab12 · (${args.action})`, tab: 'ab12' });
  const call = (t, args) => t.handler(args, {});
  test('an act asks on the Browser card; a no stops it; Bypass and reading ask nothing', async () => {
    const asks = [];
    const permission = async args => (args.action === 'click' ? { behavior: 'ask', question: 'Click "Apply"?', host: 'jobs.example' } : { behavior: 'allow' });
    const yes = browserTool(async card => { asks.push(card); return { behavior: 'allow' }; }, 'default', { permission, action });
    expect((await call(yes, { action: 'click', ref: 'e3' })).content[0].text).toContain('(click)');
    expect(asks).toEqual([{ toolName: 'Browser', input: { action: 'click', ref: 'e3', question: 'Click "Apply"?' }, toolUseId: null }]);
    const no = browserTool(async () => ({ behavior: 'deny' }), 'default', { permission, action });
    expect((await call(no, { action: 'click', ref: 'e3' })).content[0].text).toContain('did not allow');
    const bypass = browserTool(async () => { throw new Error('asked'); }, 'bypassPermissions', { permission, action });
    expect((await call(bypass, { action: 'click', ref: 'e3' })).content[0].text).toContain('(click)');
    expect((await call(no, { action: 'open', url: 'x' })).content[0].text).toContain('(open)');
  });
  // Security review H2: in Bypass, a step on a site you are signed in to asks too (its verdict says so).
  test('Bypass asks before a step on a site you are signed in to; not on other sites', async () => {
    const asks = [];
    const verdict = signedIn => async args => (args.action === 'click' ? { behavior: 'ask', question: 'Click "Send"?', host: 'mail.example', real: [], ...(signedIn ? { signedIn: true } : {}) } : { behavior: 'allow' });
    const signedIn = browserTool(async card => { asks.push(card); return { behavior: 'allow' }; }, 'bypassPermissions', { permission: verdict(true), action });
    expect((await call(signedIn, { action: 'click', ref: 'e3' })).content[0].text).toContain('(click)');
    expect(asks).toEqual([{ toolName: 'Browser', input: { action: 'click', ref: 'e3', question: 'Click "Send"?' }, toolUseId: null }]);
    const elsewhere = browserTool(async () => { throw new Error('asked'); }, 'bypassPermissions', { permission: verdict(false), action });
    expect((await call(elsewhere, { action: 'click', ref: 'e3' })).content[0].text).toContain('(click)');
  });
  // Board H1: a step for real asks in every mode, Bypass too; Never ask has nobody to answer.
  test('a step for real: asked in Bypass too, with its reasons; refused under Never ask; a yes answers the site', async () => {
    const real = ['Golaam says: places the order'];
    const permission = async () => ({ behavior: 'ask', question: 'Click “Place order” on shop.example?', what: 'click “Place order”', host: 'shop.example', real });
    const done = [];
    const act = async (args, options) => { done.push(options); return { ok: true, message: `Tab ab12 · (${args.action})`, tab: 'ab12' }; };
    const asks = [];
    const bypass = browserTool(async card => { asks.push(card); return { behavior: 'allow' }; }, 'bypassPermissions', { permission, action: act });
    expect((await call(bypass, { action: 'click', ref: 'e3', for_real: 'places the order' })).content[0].text).toContain('(click)');
    expect(asks).toEqual([{ toolName: 'Browser', input: { action: 'click', ref: 'e3', for_real: 'places the order', question: 'Click “Place order” on shop.example?', real }, toolUseId: null }]);
    expect(done).toEqual([{ confirmed: true }]);
    const no = browserTool(async () => ({ behavior: 'deny' }), 'bypassPermissions', { permission, action: act });
    expect((await call(no, { action: 'click', ref: 'e3' })).content[0].text).toContain('did not allow');
    const never = browserTool(async () => { throw new Error('asked'); }, 'dontAsk', { permission, action: act });
    expect((await call(never, { action: 'click', ref: 'e3' })).content[0].text).toMatch(/^Not done: this step does something for real/);
    expect(done).toHaveLength(1);
  });
  test('a screenshot is a picture Claude sees', async () => {
    const shot = browserTool(async () => ({ behavior: 'allow' }), 'default', { permission: async () => ({ behavior: 'allow' }), action: async () => ({ ok: true, message: 'Tab ab12', image: { base64: 'QUJD', type: 'image/jpeg' } }) });
    expect((await call(shot, { action: 'screenshot' })).content).toEqual([{ type: 'text', text: 'Tab ab12' }, { type: 'image', data: 'QUJD', mimeType: 'image/jpeg' }]);
  });
});

describe("golaam-next's own instructions reach Claude; OpenCode's do not", () => {
  test('what the engine marks is kept, after Golaam\'s prompt and before the memory', async () => {
    const { markInstructions } = await import('../../web-ui/routes/opencode.mjs');
    const { ownInstructions } = await import('./index.mjs');
    // OpenCode sends one system block: its own prompt, then what the message carried.
    const callOptions = { prompt: [
      { role: 'system', content: `You are opencode, an interactive CLI tool. Use the bash tool...\n${markInstructions('Reply briefly: it is read on a phone.')}` },
      { role: 'user', content: [{ type: 'text', text: 'hi' }] },
    ] };
    const instructions = ownInstructions(callOptions);
    expect(instructions).toBe('Reply briefly: it is read on a phone.');
    const s = settingsFor({ mode: 'default', memory: '<golaam-memory>x</golaam-memory>' }, { ask: ask(null), claudeHome: 'C:/h', browser: false, reach: false, media: false, env: {}, instructions });
    expect(s.systemPrompt).toBe(`${GOLAAM_PROMPT}\n\n${MAP}\n\nReply briefly: it is read on a phone.\n\n<golaam-memory>x</golaam-memory>`);
    expect(s.systemPrompt).not.toContain('opencode');
    expect(ownInstructions({ prompt: [{ role: 'system', content: 'You are opencode.' }] })).toBe('');
  });
});

// Board "One look, one road" (D1a): the one documents road's door reaches Claude on the plan too, so /prepare
// prints through it whichever model writes.
describe('MakeDocument reaches Claude too', () => {
  test('offered and allowed by default (it asks by itself only to write outside Golaam\'s folders), with the plugin\'s name', () => {
    const s = settingsFor({ mode: 'default', cwd: 'C:/demo' }, { ask: ask(null), claudeHome: 'C:/h', browser: false, reach: false, media: false, env: {}, memoryCall: async () => ({}) });
    expect(s.allowedTools).toEqual([MEMORY_TOOL_NAME, SKILL_TOOL_NAME, ...DOCUMENT_TOOL_NAMES]);
    expect(DOCUMENT_TOOL_NAME).toBe('mcp__golaam__MakeDocument');
  });

  test("the plugin's own work, with the chat's folder; a refusal said, not thrown", async () => {
    const seen = [];
    const run = async (args, context) => { seen.push([args.file, context.directory]); return 'Made: C:/demo/letter.pdf'; };
    const t = documentTool(ask(null), 'default', 'C:/demo', run);
    expect(t.name).toBe('MakeDocument');
    const ok = await t.handler({ file: 'letter.md' });
    expect([ok.content[0].text, seen]).toEqual(['Made: C:/demo/letter.pdf', [['letter.md', 'C:/demo']]]);
    const no = await documentTool(ask(null), 'default', 'C:/demo', async () => { throw new Error('The user did not allow this.'); }).handler({ file: 'x.md' });
    expect([no.isError, no.content[0].text]).toEqual([true, 'The user did not allow this.']);
  });

  test('FillPdfForm beside it (board 5.2): the plugin\'s own work; its copy outside Golaam\'s folders asked as saving a file is', async () => {
    expect(DOCUMENT_TOOL_NAMES).toEqual(['mcp__golaam__MakeDocument', 'mcp__golaam__FillPdfForm']);
    const cards = [];
    const run = async (args, context) => { await context.ask({ permission: 'edit', patterns: ['C:/demo/form (filled).pdf'], always: ['*'], metadata: { filepath: 'C:/demo/form (filled).pdf' } }); return `filled ${args.file} in ${context.directory}`; };
    const t = formTool(async card => { cards.push(card); return { behavior: 'allow' }; }, 'default', 'C:/demo', run);
    expect(t.name).toBe('FillPdfForm');
    expect((await t.handler({ action: 'fill', file: 'form.pdf', values: [] })).content[0].text).toBe('filled form.pdf in C:/demo');
    expect(cards).toEqual([{ toolName: 'Write', input: { file_path: 'C:/demo/form (filled).pdf' }, toolUseId: null }]);
  });
});

describe('MakePicture, MakeVideo, MakeSpeech reach Claude too', () => {
  test("offered and allowed (a paid engine asks by itself), with the plugin's own names", () => {
    const s = settingsFor({ mode: 'default', cwd: 'C:/demo' }, { ask: ask(null), claudeHome: 'C:/h', browser: false, reach: false, media: true, documents: false, env: {}, memoryCall: async () => ({}) });
    expect(s.allowedTools).toEqual([MEMORY_TOOL_NAME, SKILL_TOOL_NAME, ...MEDIA_TOOL_NAMES]);
    expect(MEDIA_TOOL_NAMES).toEqual(['mcp__golaam__MakePicture', 'mcp__golaam__MakeVideo', 'mcp__golaam__MakeSpeech', 'mcp__golaam__Listen', 'mcp__golaam__EditRecording', 'mcp__golaam__ReadyToPost']);
  });

  test('only the ones an engine can work for now (the user, 2026-10-13); this test home has no keys', () => {
    const kept = Object.fromEntries(MEDIA_KEY_NAMES.map(k => [k, process.env[k]]));
    for (const k of MEDIA_KEY_NAMES) delete process.env[k];
    // Hermetic: no Python on this pretend computer, so Whisper cannot be set up here either.
    listening.setSystemPython(null);
    try {
      const none = settingsFor({ mode: 'default', cwd: 'C:/demo' }, { ask: ask(null), claudeHome: 'C:/h', browser: false, reach: false, env: {}, memoryCall: async () => ({}) });
      expect(none.allowedTools).toEqual([MEMORY_TOOL_NAME, SKILL_TOOL_NAME, ...DOCUMENT_TOOL_NAMES]);
    } finally {
      for (const [k, v] of Object.entries(kept)) if (v !== undefined) process.env[k] = v;
      listening.setSystemPython(undefined);
    }
    const speech = settingsFor({ mode: 'default', cwd: 'C:/demo' }, { ask: ask(null), claudeHome: 'C:/h', browser: false, reach: false, media: () => ['MakeSpeech'], env: {}, memoryCall: async () => ({}) });
    expect(speech.allowedTools).toEqual([MEMORY_TOOL_NAME, SKILL_TOOL_NAME, 'mcp__golaam__MakeSpeech', ...DOCUMENT_TOOL_NAMES]);
    expect(mediaTools(ask(null), 'default', 'C:/demo', undefined, ['MakeSpeech']).map(t => t.name)).toEqual(['MakeSpeech']);
    // Hearing a recording (Studio's Edit room) reaches Claude on the same road, under the plugin's own name.
    expect(mediaTools(ask(null), 'default', 'C:/demo', undefined, ['Listen', 'EditRecording']).map(t => t.name)).toEqual(['Listen', 'EditRecording']);
    // Packing what was made (slice 4e), on the same road.
    expect(mediaTools(ask(null), 'default', 'C:/demo', undefined, ['EditRecording', 'ReadyToPost']).map(t => t.name)).toEqual(['EditRecording', 'ReadyToPost']);
  });

  test("the plugin's work runs in the chat's folder; its question is the chat's card; a refusal is the answer, not a crash", async () => {
    const asked = [];
    const run = {
      picture: async (args, context) => { await context.ask({ permission: 'MakePicture', patterns: ['openai'], metadata: { card: { toolName: 'MakePicture', input: args } } }); return `saved in ${context.directory}`; },
      video: async () => { throw new Error('No video engine is connected.'); },
      speech: async () => 'spoken',
    };
    const yes = mediaTools(async card => { asked.push(card); return { behavior: 'allow' }; }, 'default', 'C:/demo', run);
    expect((await yes[0].handler({ prompt: 'a red mug' }, {})).content[0].text).toBe('saved in C:/demo');
    expect(asked).toEqual([{ toolName: 'MakePicture', input: { prompt: 'a red mug' }, toolUseId: null }]);
    const no = mediaTools(async () => ({ behavior: 'deny', message: 'Not now.' }), 'default', 'C:/demo', run);
    expect(await no[0].handler({ prompt: 'x' }, {})).toEqual({ content: [{ type: 'text', text: 'Not now.' }], isError: true });
    expect((await no[1].handler({ prompt: 'x' }, {})).content[0].text).toBe('No video engine is connected.');
    // Bypass asks nothing.
    const bypass = mediaTools(async () => { throw new Error('asked'); }, 'bypassPermissions', 'C:/demo', run);
    expect((await bypass[0].handler({ prompt: 'x' }, {})).content[0].text).toBe('saved in C:/demo');
  });

  // Board "Mail at the desk": sending is asked in every mode, Bypass too; "Never ask" has nobody to answer.
  test('Mail for Claude: a send is asked even in Bypass; a plain no, a change, and "Never ask" each reach the work as OpenCode says them', async () => {
    const seen = [];
    const run = async (args, context) => {
      try { await context.ask({ permission: 'mail_send', patterns: ['mail:x'], always: [], metadata: { card: { toolName: 'SendEmail', input: { to: ['a@b.example'] } } } }); return 'sent'; } catch (e) { seen.push([e._tag, e.feedback ?? null]); return 'not sent'; }
    };
    const cards = [];
    const answer = reply => async card => { cards.push(card); return reply; };
    const handler = (ask, mode) => mailTool(ask, mode, 'C:/demo', run).handler;
    expect((await handler(answer({ behavior: 'allow' }), 'bypassPermissions')({ action: 'send' }, {})).content[0].text).toBe('sent');
    expect(cards[0]).toEqual({ toolName: 'SendEmail', input: { to: ['a@b.example'] }, toolUseId: null });
    await handler(answer({ behavior: 'deny', message: 'Denied in the Golaam web UI.' }), 'default')({ action: 'send' }, {});
    await handler(answer({ behavior: 'deny', change: true, message: 'Say 800.' }), 'default')({ action: 'send' }, {});
    await handler(answer({ behavior: 'allow' }), 'dontAsk')({ action: 'send' }, {});
    expect(seen).toEqual([['PermissionRejectedError', null], ['PermissionCorrectedError', 'Say 800.'], ['PermissionDeniedError', null]]);
    expect(cards).toHaveLength(3);
  });

  test('Mail for Claude: saving an attachment outside Golaam\'s folders is asked as saving a file is (board 5.2), Bypass asks nothing', async () => {
    const run = async (args, context) => {
      try { await context.ask({ permission: 'edit', patterns: ['C:/demo/form.pdf'], always: ['*'], metadata: { filepath: 'C:/demo/form.pdf' } }); return 'saved'; } catch (e) { return `not saved: ${e.message}`; }
    };
    const cards = [];
    const answer = reply => async card => { cards.push(card); return reply; };
    expect((await mailTool(answer({ behavior: 'allow' }), 'default', 'C:/demo', run).handler({ action: 'save_attachment' }, {})).content[0].text).toBe('saved');
    expect(cards).toEqual([{ toolName: 'Write', input: { file_path: 'C:/demo/form.pdf' }, toolUseId: null }]);
    expect((await mailTool(answer({ behavior: 'deny', message: 'No.' }), 'default', 'C:/demo', run).handler({ action: 'save_attachment' }, {})).content[0].text).toBe('not saved: No.');
    expect((await mailTool(async () => { throw new Error('asked'); }, 'bypassPermissions', 'C:/demo', run).handler({ action: 'save_attachment' }, {})).content[0].text).toBe('saved');
  });

  test('off the record: the work is told so (a plain name, none of the words kept; board "Off the record" v3, T7a)', async () => {
    const seen = [];
    const run = { picture: async (args, context) => { seen.push(context.offRecord); return 'ok'; }, video: async () => 'ok', speech: async () => 'ok' };
    await mediaTools(async () => ({ behavior: 'allow' }), 'default', 'C:/demo', run, undefined, true)[0].handler({ prompt: 'x' }, {});
    await mediaTools(async () => ({ behavior: 'allow' }), 'default', 'C:/demo', run)[0].handler({ prompt: 'x' }, {});
    expect(seen).toEqual([true, false]);
  });
});

describe("the sectors' workspaces, for Claude", () => {
  test("Studio and Job search folders and the user's attachments are its additional directories (not in a talk-only call)", async () => {
    const { workspaceDirs } = await import('../../workspaces.mjs');
    const dirs = workspaceDirs('C:/h/.golaam-next');
    expect(dirs.map(d => d.replace(/\\/g, '/'))).toEqual(['C:/h/.golaam-next/studio', 'C:/h/.golaam-next/job-search', 'C:/h/.golaam-next/attachments']);
    const s = settingsFor({ mode: 'default', cwd: 'C:/demo' }, { ask: ask(null), claudeHome: 'C:/h', browser: false, reach: false, media: false, env: {}, workspaces: dirs });
    expect(s.additionalDirectories).toEqual(dirs);
    const title = settingsFor({ mode: 'default' }, { ask: ask(null), claudeHome: 'C:/h', browser: false, env: {}, talkOnly: true, workspaces: dirs });
    expect(title.additionalDirectories).toBeUndefined();
  });
});

// Board "What Golaam did while you were away" (5.1): Claude on the plan, in a run nobody watches, keeps the same list.
describe('what a run on Claude changed', () => {
  test("Claude's own Write and Bash are listed through its hooks; a chat you are in keeps no list", async () => {
    const { mkdtempSync, rmSync, writeFileSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');
    const { readTrail } = await import('../../src/services/activity/trail.ts');
    const { trailHooks } = await import('./index.mjs');
    const task = mkdtempSync(join(tmpdir(), 'gn-ctrail-'));
    const work = mkdtempSync(join(tmpdir(), 'gn-ctrail-w-'));
    try {
      expect(trailHooks({}, work)).toBeNull();
      expect(trailHooks({ GOLAAM_TASK_DIR: task, GOLAAM_TASK_CONVERSATION: 'telegram' }, work)).toBeNull();
      const hooks = trailHooks({ GOLAAM_TASK_DIR: task, GOLAAM_CONFIG_DIR: work }, work);
      const pre = hooks.PreToolUse[0].hooks[0];
      const post = hooks.PostToolUse[0].hooks[0];
      expect(await pre({ tool_name: 'Write', tool_input: { file_path: join(work, 'n.md'), content: 'x' }, cwd: work }, 't1')).toEqual({ continue: true });
      writeFileSync(join(work, 'n.md'), 'x');
      await post({ tool_name: 'Write', tool_input: { file_path: join(work, 'n.md') }, tool_response: {}, cwd: work }, 't1');
      await post({ tool_name: 'Bash', tool_input: { command: 'ls' }, tool_response: { stdout: '' }, cwd: work }, 't2');
      await post({ tool_name: 'mcp__golaam__Mail', tool_input: { action: 'draft', to: ['a@b.example'] }, tool_response: [{ type: 'text', text: 'Saved in your Drafts (Drafts): to a@b.example, "Hi". Nothing was sent.' }], cwd: work }, 't3');
      expect(readTrail(task).map(r => r.kind)).toEqual(['file-new', 'command', 'draft']);
    } finally {
      rmSync(task, { recursive: true, force: true });
      rmSync(work, { recursive: true, force: true });
    }
  });
});

// Film R (2026-11-27): Claude on the plan had no way to open one of Golaam's skills, so plain words never
// reached Studio's road (nor Golaam's own guide): only a typed /studio did. Every other model has
// OpenCode's skill tool; Claude now has the same, with the same prepared text (plugins/skills.mjs).
describe("Golaam's skills reach Claude", () => {
  const dir = () => {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'golaam-skills-'));
    fs.mkdirSync(path.join(d, 'studio'));
    fs.writeFileSync(path.join(d, 'studio', 'SKILL.md'), '---\nname: studio\ndescription: Product photos and captions, end to end\n---\n\n# /studio\nRead {{STUDIO_DIR}}/brand.');
    fs.mkdirSync(path.join(d, 'golaam'));
    fs.writeFileSync(path.join(d, 'golaam', 'SKILL.md'), '---\nname: golaam\ndescription: "Golaam\'s own user guide"\n---\nThe guide.');
    fs.mkdirSync(path.join(d, 'empty'));
    return d;
  };

  test('each skill by its name and description, read from its own file', () => {
    const d = dir();
    expect(listSkills(d)).toEqual([{ name: 'golaam', description: "Golaam's own user guide" }, { name: 'studio', description: 'Product photos and captions, end to end' }]);
    expect(listSkills(path.join(d, 'nowhere'))).toEqual([]);
    fs.rmSync(d, { recursive: true, force: true });
  });

  test('opening one gives its text made ready (its paths filled); a name it does not have says which it has', async () => {
    const d = dir();
    const prepare = name => (name === 'studio' ? async t => t.replace('{{STUDIO_DIR}}', 'C:/h/studio') : null);
    expect(await openSkill('studio', { dir: d, prepare })).toBe('# /studio\nRead C:/h/studio/brand.');
    expect(await openSkill('golaam', { dir: d, prepare })).toBe('The guide.');
    expect(await openSkill('../secrets', { dir: d, prepare })).toBe('There is no skill "../secrets". Skills: golaam, studio.');
    fs.rmSync(d, { recursive: true, force: true });
  });

  test("offered with Golaam's other tools, its guide named in the map, and a Studio project's chat told so", () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'golaam-claude-home-'));
    const project = path.join(home, 'studio', 'work', 'ballery');
    fs.mkdirSync(project, { recursive: true });
    fs.writeFileSync(path.join(project, 'project.json'), JSON.stringify({ name: 'Ballery' }));
    const base = { ask: ask(null), claudeHome: 'C:/h', browser: false, reach: false, media: false, env: {}, memoryCall: async () => ({ output: 'ok' }), home };
    const s = settingsFor({ mode: 'default', cwd: project }, base);
    expect(s.allowedTools).toContain(SKILL_TOOL_NAME);
    expect(s.systemPrompt).toContain(golaamMap({ mail: false, guide: true }));
    expect(s.systemPrompt).toContain(`Studio's project "Ballery"`);
    expect(settingsFor({ mode: 'default', cwd: path.join(home, 'workspace') }, base).systemPrompt).not.toContain("Studio's project");
    fs.rmSync(home, { recursive: true, force: true });
  });
});
