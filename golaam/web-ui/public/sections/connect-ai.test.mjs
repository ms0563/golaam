// Board "Setup on one road" (2026-12-16, the user's pick C1 A): the first setup's own four cards and their lists
// at the top of Settings › Accounts & models. One component in two places (place 'settings'), so both say and do
// the same; About's Run setup again, the Provider menu and the chat box stay as they were (C2 B, C3 B, C4).
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { createFirstSetup, freeHtml, groupsHtml, keyHtml, localHtml, payHtml, FREE_WAYS } from './first-setup.mjs';

const plain = html => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');

describe('the screens, in Settings', () => {
  test('the same four cards, without the welcome’s orb, step, Skip or Continue', () => {
    const html = groupsHtml({ catalogCount: 328, connected: ['Local models (Ollama)'], answerable: true, inSettings: true });
    const text = plain(html);
    for (const group of ['Free RECOMMENDED', 'I already pay for an AI', 'On this computer', 'More: 328 providers']) expect(text).toContain(group);
    expect(text).toContain('Connected now: ● Local models (Ollama)');
    expect(text).not.toContain('STEP 1 OF 3');
    expect(text).not.toContain('Choose your AI');
    expect(text).not.toContain('Continue');
    expect(text).not.toContain('Skip for now');
    expect(html).not.toContain('fs-orb');
    // The whole walkthrough is one link away: the page's one setup door (chat.js [data-open-setup]).
    expect(html).toMatch(/<button[^>]*data-open-setup[^>]*>Walk me through the whole setup again<\/button>/);
    // No card is lit in Settings: it is a page of choices, not a first step.
    expect(html).not.toContain('is-hot');
  });

  test('each list goes back to Connect an AI and has no foot', () => {
    const way = FREE_WAYS[0];
    for (const html of [
      freeHtml({ inSettings: true }),
      payHtml({ inSettings: true }),
      localHtml({ local: { connected: true, detail: '2 installed' }, models: [{ value: 'qwen', label: 'qwen', best: true }], answerable: true, inSettings: true }),
      keyHtml(way, { answerable: true, check: { ok: true, ms: 1200 }, inSettings: true }),
    ]) {
      const text = plain(html);
      expect(text).not.toContain('STEP 1 OF 3');
      expect(text).not.toContain('Continue');
      expect(text).not.toContain('Skip for now');
      expect(html).not.toContain('fs-foot');
    }
    for (const html of [freeHtml({ inSettings: true }), payHtml({ inSettings: true })]) expect(plain(html)).toContain('‹ Connect an AI');
    // The window keeps its own words.
    expect(plain(freeHtml({}))).toContain('‹ Choose your AI');
    expect(plain(freeHtml({}))).toContain('STEP 1 OF 3 · FREE');
  });
});

/** A stand-in for the panel: the body the screens draw into, and its click listener. */
function fakePanel() {
  const body = { innerHTML: '' };
  const listeners = {};
  const $root = {
    hidden: false,
    offsetParent: {},
    querySelector: sel => (sel === '.fs-body' ? body : null),
    contains: () => true,
    addEventListener: (type, fn) => { listeners[type] = fn; },
  };
  const click = (data, extra = {}) => {
    const button = { dataset: { ...data, ...extra }, closest: () => null };
    listeners.click({ target: { closest: () => button } });
  };
  return { $root, body, click };
}

const json = value => Promise.resolve({ json: () => Promise.resolve(value) });
const fetchImpl = path => json(
  path === '/api/connections' ? { accounts: [{ id: 'local', label: 'Local models (Ollama)', connected: true, detail: '2 installed' }], keys: [] }
  : path === '/api/claude-plan' ? { connected: false }
  : path === '/api/connections/catalog' ? { providers: new Array(328).fill({}) }
  : {});

describe('the screens’ engine, placed in Settings', () => {
  test('show() draws the cards at once, then afresh with what is connected', async () => {
    const { $root, body } = fakePanel();
    const box = createFirstSetup({ $root, kit: {}, canAnswer: () => true, pickProvider: () => {}, providerLabel: () => '', fetchImpl, place: 'settings' });
    const first = box.show();
    expect(plain(body.innerHTML)).toContain('I already pay for an AI');
    await first;
    await new Promise(r => setTimeout(r, 0));
    expect(plain(body.innerHTML)).toContain('Connected now: ● Local models (Ollama)');
    expect(plain(body.innerHTML)).toContain('Ollama: 2 installed');
    // Never the full window's: it is not "open", and nothing in Settings closes it.
    expect(box.isOpen()).toBe(false);
  });

  test('a card opens its list in the panel; a local model picked there goes back to the cards, never to About you', async () => {
    const { $root, body, click } = fakePanel();
    const picked = [];
    const box = createFirstSetup({ $root, kit: {}, canAnswer: () => true, pickProvider: (p, m) => picked.push([p, m]), providerLabel: () => '', fetchImpl, place: 'settings' });
    await box.show();
    click({ fs: 'go', to: 'pay' });
    await new Promise(r => setTimeout(r, 0));
    expect(plain(body.innerHTML)).toContain('I already pay for an AI');
    expect(plain(body.innerHTML)).toContain('‹ Connect an AI');
    click({ fs: 'use-local', model: 'qwen2.5:7b' });
    await new Promise(r => setTimeout(r, 0));
    expect(picked).toEqual([['ollama', 'qwen2.5:7b']]);
    expect(plain(body.innerHTML)).not.toContain('Tell Golaam about you');
    expect(plain(body.innerHTML)).toContain('On this computer');
  });

  test('opening Settings again starts from the cards', async () => {
    const { $root, body, click } = fakePanel();
    const box = createFirstSetup({ $root, kit: {}, canAnswer: () => true, pickProvider: () => {}, providerLabel: () => '', fetchImpl, place: 'settings' });
    await box.show();
    click({ fs: 'go', to: 'free' });
    await new Promise(r => setTimeout(r, 0));
    expect(plain(body.innerHTML)).toContain('‹ Connect an AI');
    await box.show();
    expect(plain(body.innerHTML)).toContain('More: 328 providers');
    expect(plain(body.innerHTML)).not.toContain('‹ Connect an AI');
  });
});

describe('the page', () => {
  test('Accounts & models holds Connect an AI first, above its own rows', () => {
    const html = read('../index.html');
    const panel = html.slice(html.indexOf('<div class="settings-panel" data-tab="accounts"'));
    const here = panel.indexOf('id="connect-ai"');
    expect(here).toBeGreaterThan(0);
    expect(here).toBeLessThan(panel.indexOf('<h3 class="block-label">Accounts</h3>'));
    expect(panel.slice(here, here + 300)).toContain('<h3 class="block-label">Connect an AI</h3>');
  });

  test('Settings draws it when Accounts & models opens; chat.js places the one setup there with the same kit', () => {
    expect(read('./settings.mjs')).toMatch(/if \(tab === 'accounts'\) drawAccounts\?\.\(\);/);
    const chat = read('../chat.js');
    expect(chat).toMatch(/connectAi = createFirstSetup\(\{\s*\$root: document\.getElementById\('connect-ai'\),\s*place: 'settings',\s*kit: setupKit,/);
    expect(chat).toMatch(/firstSetup = createFirstSetup\(\{\s*\$root: document\.getElementById\('first-setup'\),\s*kit: setupKit,/);
    expect(chat).toContain("drawAccounts: () => connectAi?.show(),");
    expect(chat).toContain('connectAi?.answerableChanged(yes);');
  });

  test('the choices the user kept stay as they were (C2 B, C3 B)', () => {
    expect(read('../index.html')).toContain('data-open-setup>Run setup again</button>');
  });
});
