import { describe, expect, test } from 'bun:test';
import { createBrowserRoutes } from './browser.mjs';
import { CHATGPT_WEB_ID, chatgptWebConfig } from './chatgpt-web.mjs';

// L3 (2026-10-31): 'C:/g' is not an absolute path on macOS or Linux (it was read from the current folder):
// a checkout's root as each system writes one, and the file address OpenCode loads it from.
const win = process.platform === 'win32';
const ROOT = win ? 'C:/g' : '/g';
const ENTRY_URL = win ? 'file:///C:/g/golaam/providers/chatgpt-web/index.mjs' : 'file:///g/golaam/providers/chatgpt-web/index.mjs';

describe("ChatGPT Web in OpenCode's config", () => {
  const state = { signedIn: true, catalog: [{ id: 'light', label: 'ChatGPT Web — Instant', context: 32000 }, { id: 'medium', label: 'ChatGPT Web — Medium', context: 80000 }] };

  test('nothing while signed out, or with no models', () => {
    expect(chatgptWebConfig({ state: null, repoRoot: ROOT })).toEqual({});
    expect(chatgptWebConfig({ state: { signedIn: false, catalog: state.catalog }, repoRoot: ROOT })).toEqual({});
    expect(chatgptWebConfig({ state: { signedIn: true, catalog: [] }, repoRoot: ROOT })).toEqual({});
  });

  test("the account's models by their names, each holding what its chat may before it is summarised", () => {
    const provider = chatgptWebConfig({ state, repoRoot: ROOT }).provider[CHATGPT_WEB_ID];
    expect(provider.name).toBe('ChatGPT Web');
    expect(provider.npm).toBe(ENTRY_URL);
    expect(provider.models.light).toMatchObject({ name: 'Instant', tool_call: true, limit: { context: 32000 }, cost: { input: 0, output: 0 } });
    expect(provider.models.medium.limit.context).toBe(80000);
  });

  test('a small budget leaves room to talk: OpenCode does not summarise after every message', () => {
    // OpenCode's rule (packages/opencode/src/session/overflow.ts usable()): a chat
    // is summarised once it holds context − min(output, 32_000). Luna's budget is
    // 28_000: with output 32_000 that was 0, so it summarised after every turn, forever.
    const usable = model => model.limit.context - Math.min(model.limit.output, 32_000);
    const models = chatgptWebConfig({ state: { signedIn: true, catalog: [{ id: 'luna-low', label: 'Luna', context: 28000 }, ...state.catalog] }, repoRoot: ROOT }).provider[CHATGPT_WEB_ID].models;
    expect(usable(models['luna-low'])).toBe(21000);
    expect(usable(models.light)).toBe(24000);
    expect(usable(models.medium)).toBe(60000);
  });

  test("chat titles get OpenCode's small model, answered on this computer and hidden from the picker", () => {
    const titles = chatgptWebConfig({ state, repoRoot: ROOT }).provider[CHATGPT_WEB_ID].models.titles;
    expect(titles).toMatchObject({ family: 'gpt-nano', options: { golaamHidden: true } });
  });
});

describe('signing out of ChatGPT drops ChatGPT Web from OpenCode', () => {
  function routes() {
    const ran = [];
    let restarts = 0;
    const api = createBrowserRoutes({ configHome: 'C:/none', runBrowser: async args => { ran.push(args); return { ok: true }; }, onChatGptSignedOut: async () => { restarts++; } });
    const call = async (method, p) => { let out = ''; await api.handle({ method }, { writeHead() {}, end: s => { out = s; } }, new URL(`http://x${p}`)); return JSON.parse(out); };
    return { call, ran, restarts: () => restarts };
  }

  test('chatgpt.com signed out, or every sign-in forgotten: OpenCode restarts; another site: no', async () => {
    const r = routes();
    await r.call('POST', '/api/browser/sign-out?site=example.com');
    expect(r.restarts()).toBe(0);
    await r.call('POST', '/api/browser/sign-out?site=chatgpt.com');
    expect(r.restarts()).toBe(1);
    await r.call('POST', '/api/browser/forget');
    expect(r.restarts()).toBe(2);
    expect(r.ran).toEqual([['sign-out', 'example.com'], ['sign-out', 'chatgpt.com'], ['forget']]);
  });
});
