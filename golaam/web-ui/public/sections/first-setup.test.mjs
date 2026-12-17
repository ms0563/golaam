// The first setup's screens (board "First setup, today vs new" v2: C1-C4 all A), as HTML. The window's clicks
// are the live check's; here, what each screen says and that every way is one of Settings' own roads.
import { describe, expect, test } from 'bun:test';
import {
  FIRST_SETUP_ON, FREE_WAYS, PAY_WAYS, OLLAMA_PAGE, aboutHtml, aboutLines, freeHtml, groupsHtml, keyHtml, localHtml,
  localRows, localWords, moreTitle, payHtml, readyChecks, readyHtml, waitHtml,
} from './first-setup.mjs';
import { CHAT_KEYS } from '../../../keys/rows.mjs';
import { ACCOUNTS } from '../../routes/accounts.mjs';

const plain = html => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

test('the switch is on (the launch-morning kit turns it off in one line if it must)', () => {
  expect(FIRST_SETUP_ON).toBe(true);
});

describe('step 1: Choose your AI, by what the person has (the user’s note 2)', () => {
  test('four groups, Free first and recommended; no brand is the headline', () => {
    const text = plain(groupsHtml({ catalogCount: 328 }));
    expect(text).toContain('STEP 1 OF 3');
    expect(text).toContain('Choose your AI');
    for (const group of ['Free RECOMMENDED', 'I already pay for an AI', 'On this computer', 'More: 328 providers']) expect(text).toContain(group);
    expect(text.indexOf('Free')).toBeLessThan(text.indexOf('I already pay'));
    expect(text).toContain('ChatGPT · Claude · GitHub Copilot · an API key');
    expect(text).toContain('Skip for now');
    expect(text).not.toContain('Continue');
    expect(text).not.toContain('OpenCode');
  });

  test('the More count is the live list’s, never a number written in', () => {
    expect(moreTitle(328)).toBe('More: 328 providers');
    expect(moreTitle(undefined)).toBe('More: every provider');
    expect(moreTitle(0)).toBe('More: every provider');
  });

  test('something can answer already: it is named, and Continue replaces Skip', () => {
    const text = plain(groupsHtml({ connected: ['NVIDIA NIM', 'Claude (your plan)'], answerable: true }));
    expect(text).toContain('Connected now: ● NVIDIA NIM, ● Claude (your plan)');
    expect(text).toContain('Continue');
    expect(text).not.toContain('Skip for now');
  });

  test('while the engine starts, the setup is already there, saying so', () => {
    expect(plain(waitHtml())).toContain('Getting Golaam ready The first start can take a minute or two.');
  });
});

describe('every way is one of Settings’ own roads (one road)', () => {
  test('the free ways are the key rows Settings has; Google first; Groq left out (too small for a turn)', () => {
    expect(FREE_WAYS.map(w => w.id)).toEqual(['gemini', 'nvidia', 'openrouter']);
    for (const way of FREE_WAYS) expect(CHAT_KEYS.some(row => row.id === way.id)).toBe(true);
    expect(FREE_WAYS.some(w => /groq/i.test(w.id + w.name))).toBe(false);
  });

  test('the paid ways are Settings’ sign-ins (and Claude’s), plus a key through Add a provider', () => {
    for (const way of PAY_WAYS.filter(w => !['claude', 'api-key'].includes(w.id))) expect(ACCOUNTS.some(a => a.id === way.id)).toBe(true);
    expect(PAY_WAYS.find(w => w.id === 'chatgpt-plan').name).toBe('ChatGPT Plus or Pro');
    const html = payHtml({ accounts: [{ id: 'copilot', connected: true }] });
    expect(html).toContain('data-fs="sign-in" data-to="" data-id="chatgpt-plan"');
    expect(html).toContain('data-fs="more" data-to="" data-id="api-key"');
    expect(plain(html)).toContain('GitHub Copilot CONNECTED');
    expect(plain(html)).not.toContain('ChatGPT Web');
  });
});

describe('step 1 › Free › a key, guided', () => {
  const gemini = FREE_WAYS[0];
  test('three steps, the key page one click away, Settings’ key box in step 3', () => {
    const html = keyHtml(gemini, { keyPage: 'https://aistudio.google.com/apikey' });
    expect(plain(html)).toContain('FREE › GOOGLE GEMINI');
    expect(plain(html)).toContain('Your free Google key');
    expect(html).toContain('href="https://aistudio.google.com/apikey" target="_blank" rel="noopener noreferrer">Open Google AI Studio ↗');
    expect(html).toContain('fs-key-slot');
  });

  test('saved, then asked once: it answered, or plain words on what to do', () => {
    expect(plain(keyHtml(gemini, { check: { pending: true } }))).toContain('Saved. Asking Gemini once, to see that it answers… This can take half a minute the first time.');
    expect(plain(keyHtml(gemini, { check: { ok: true, ms: 1400 }, answerable: true }))).toContain('✓ Gemini answered in 1.4 s. It works. Continue');
    const bad = plain(keyHtml(gemini, { check: { ok: false, words: 'the key was refused' }, answerable: true }));
    expect(bad).toContain('Gemini did not answer: the key was refused. Copy the key again, the whole line, and press Check.');
    expect(bad).toContain('Skip for now');
  });

  test('a saved key shows as connected in the list', () => {
    expect(plain(freeHtml({ keys: [{ id: 'nvidia', connected: true }] }))).toContain('NVIDIA CONNECTED');
    // The rehearsal (15 Dec): a key Google refused is saved, so `connected`, but it cannot answer.
    expect(plain(freeHtml({ keys: [{ id: 'gemini', connected: true, refused: true }] }))).not.toContain('CONNECTED');
  });
});

describe('step 1 › On this computer (C3, A: no Ollama, plain words; Golaam does not install it)', () => {
  test('no Ollama: what it is, its page, and another way', () => {
    expect(localWords(null)).toBe('Ollama is not running on this computer');
    const html = localHtml({ local: { connected: false } });
    expect(plain(html)).toContain('OLLAMA IS NOT RUNNING');
    expect(html).toContain(`href="${OLLAMA_PAGE}"`);
    expect(plain(html)).toContain('‹ Choose another way');
  });

  test('while it looks (a few seconds), the screen is there and says so', () => {
    expect(plain(localHtml({ looking: true }))).toContain('Looking for Ollama on this computer…');
    expect(plain(localHtml({ looking: true }))).not.toContain('NOT RUNNING');
  });

  test('Ollama with models: each one, Use it', () => {
    const html = localHtml({ local: { connected: true, detail: '2 models' }, models: [{ value: 'llama3.2', label: 'llama3.2' }, { value: 'qwen3', label: 'qwen3' }] });
    expect(plain(html)).toContain('Ollama found, with 2 models:');
    expect(html).toContain('data-fs="use-local" data-model="qwen3"');
  });

  // Board "models for this computer", Setup, case 1: this laptop with two models.
  test('this computer in a line; the best one first and marked, lit; how each runs here; a link to every model', () => {
    const list = { models: ['gpt-oss:20b', 'qwen2.5:7b'], fits: { 'qwen2.5:7b': { fit: 'fits', words: 'Fits this computer · best here' }, 'gpt-oss:20b': { fit: 'runs', words: 'Runs slowly here: too big for the 6 GB card' } } };
    const here = { installed: [{ id: 'qwen2.5:7b', speed: 'okay' }, { id: 'gpt-oss:20b', speed: 'slow' }] };
    const models = localRows(list, here);
    expect(models).toEqual([
      { value: 'gpt-oss:20b', label: 'gpt-oss:20b', fit: 'runs', note: 'Runs slowly here: too big for the 6 GB card', best: false },
      { value: 'qwen2.5:7b', label: 'qwen2.5:7b', fit: 'fits', note: 'Fits this computer · okay speed', best: true },
    ]);
    const html = localHtml({ local: { connected: true }, models, computer: 'GeForce GTX 1060 · 6 GB, 16 GB memory' });
    const text = plain(html);
    expect(text).toContain('This computer: GeForce GTX 1060 · 6 GB, 16 GB memory');
    expect(text.indexOf('qwen2.5:7b')).toBeLessThan(text.indexOf('gpt-oss:20b'));
    expect(text).toContain('qwen2.5:7b Best here Fits this computer · okay speed');
    expect(html).toMatch(/class="btn primary" data-fs="use-local" data-model="qwen2.5:7b"/);
    expect(html).toMatch(/class="btn" data-fs="use-local" data-model="gpt-oss:20b"/);
    expect(text).toContain('See every model for this computer ›');
  });

  // Case 2: a Mac with 8 GB, Ollama and no models: Golaam's pick installs here, Continue stays open.
  test("no models yet: Golaam's pick for this Mac, its download, and a smaller one instead", () => {
    const picks = [{ id: 'qwen2.5:7b', size: '4.7 GB', bytes: 4.7e9, fit: 'fits' }, { id: 'llama3.2:3b', size: '2.0 GB', bytes: 2e9, fit: 'fits' }];
    const before = localHtml({ local: { connected: true, detail: 'Ollama is not running, or has no models' }, mac: true, computer: 'Apple M1 · 8 GB memory · about 5.4 GB for models', picks });
    expect(plain(before)).toContain('OLLAMA IS HERE · NO MODELS YET');
    expect(plain(before)).toContain("Golaam's pick for this Mac: qwen2.5:7b Fits this Mac · 4.7 GB download");
    expect(before).toContain('data-fs="install-local" data-model="qwen2.5:7b"');
    expect(plain(before)).toContain('Smaller and quicker: llama3.2:3b · 2.0 GB · Install instead');
    expect(before).not.toContain('data-fs="to-about"');
    const going = localHtml({ local: { connected: true }, mac: true, picks, pull: { id: 'qwen2.5:7b', status: 'downloading', completed: 2.9e9, total: 4.7e9, rate: 1.5e7 } });
    expect(plain(going)).toContain("Downloading · 2.9 of 4.7 GB · about 2 min left. You can Continue: Golaam switches to it when it's ready.");
    expect(going).toContain('data-fs="cancel-local"');
    expect(going).toContain('data-fs="to-about"');
    expect(plain(going)).not.toContain('Install instead');
    // No pick known (none tested yet): Ollama's words, and the link.
    expect(plain(localHtml({ local: { connected: true, detail: 'Ollama is not running, or has no models' }, picks: [] }))).toContain('See every model for this computer ›');
  });
});

describe('step 2: About you', () => {
  test('optional, in any language; each line one fact', () => {
    const text = plain(aboutHtml());
    expect(text).toContain('STEP 2 OF 3 Tell Golaam about you');
    expect(text).toContain('in any language');
    expect(text).toContain('Skip Continue');
    expect(aboutLines('  I am Sam\n\nI study CSE  \r\nShort answers, please ')).toEqual(['I am Sam', 'I study CSE', 'Short answers, please']);
    expect(aboutLines('')).toEqual([]);
  });
});

describe('step 3: Golaam is ready, with the /setup-golaam checks (one door)', () => {
  const checks = [
    { id: 'bun', label: 'Bun', status: 'ok' },
    { id: 'chatgpt', label: 'ChatGPT Web', status: 'optional' },
    { id: 'python', label: 'Python', status: 'optional', detail: 'not found', fix: 'winget install python' },
    { id: 'app', label: 'The Golaam app', status: 'ok' },
    { id: 'provider', label: 'Something that can answer', status: 'ok', detail: 'Gemini' },
    { id: 'keys', label: 'API keys', status: 'optional' },
    { id: 'selected', label: 'Model that will answer', status: 'ok' },
    { id: 'deps', label: 'Libraries', status: 'ok' },
    { id: 'voices', label: 'Voices', status: 'optional' },
    { id: 'reach', label: 'Reach', status: 'ok' },
  ];
  test('what was just set first, then what is still to do; ChatGPT Web never named here', () => {
    const { rows, more, total } = readyChecks(checks);
    expect(rows.map(c => c.id)).toEqual(['provider', 'selected', 'app', 'python', 'voices', 'bun']);
    expect(more).toBe(4);
    expect(total).toBe(10);
  });

  test('the screen: your AI, about you, later things, Start, and Show all', () => {
    const text = plain(readyHtml({ ai: 'Gemini 3.1 Flash Lite (Google)', about: '3 lines', checks }));
    expect(text).toContain('STEP 3 OF 3 Golaam is ready');
    expect(text).toContain('Your AI Gemini 3.1 Flash Lite (Google)');
    expect(text).toContain('THE /SETUP-GOLAAM CHECKS');
    expect(text).toContain('and 4 more · Show all 10');
    expect(text).not.toContain('ChatGPT Web');
    expect(plain(readyHtml({ checks, all: true }))).toContain('ChatGPT Web');
    expect(plain(readyHtml({ checks, all: true }))).not.toContain('Show all');
  });
});

// Found live (2026-12-14): a refused key counted as connected. The server now lists it as not able to answer
// (configured: false); the page has to ask again after a check, or it keeps what it read before the check.
test('after a check, the page reads again what can answer', () => {
  const fs = require('node:fs');
  const conn = fs.readFileSync(new URL('./connections.mjs', import.meta.url), 'utf8');
  const check = conn.slice(conn.indexOf('async function checkNow('), conn.indexOf('async function afterConnectionKeysChanged('));
  expect(check).toContain('onChecksChanged?.()');
  const chat = fs.readFileSync(new URL('../chat.js', import.meta.url), 'utf8');
  expect(chat).toMatch(/onChecksChanged: \(\) => \{?\s*loadProviders\(\)/);
});
