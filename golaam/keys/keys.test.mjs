import { afterAll, describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PRIVATE_KEYS, checkKeyValue, createKeyStore, parseDotenv } from './store.mjs';
import { CHAT_KEYS, golaamModel, isChatKey, keyRows, writableKeyNames } from './rows.mjs';

// Hermetic: a throwaway home; an env object of its own, never process.env.
const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'gn-keys-'));
afterAll(() => fs.rmSync(ROOT, { recursive: true, force: true }));
let n = 0;
const fresh = () => path.join(ROOT, String(++n));

describe('the .env rules (the old Golaam\'s, line for line)', () => {
  test('comments, blanks, no "=", first "=", trimming, one pair of quotes, CRLF', () => {
    expect(parseDotenv('# c\n\nNOEQUALS\nA=1\r\nB = two words \nC="quoted"\nD=\'single\'\nE=a=b=c\nF="unmatched\n')).toEqual({
      A: '1', B: 'two words', C: 'quoted', D: 'single', E: 'a=b=c', F: '"unmatched',
    });
  });

  test('a key is one non-empty line of at most 4,096 characters', () => {
    expect(checkKeyValue('')).toBe('The value is empty.');
    expect(checkKeyValue('   ')).toBe('The value is empty.');
    expect(checkKeyValue('a\nb')).toBe('A key is a single line.');
    expect(checkKeyValue('x'.repeat(4097))).toBe('That is too long to be a key.');
    expect(checkKeyValue('nvapi-123')).toBeNull();
  });
});

describe("golaam-next's key file", () => {
  test('set, replace and remove one key; other lines and comments stay', async () => {
    const home = fresh();
    fs.mkdirSync(home, { recursive: true });
    fs.writeFileSync(path.join(home, '.env'), '# mine\nOTHER=keep\n');
    const store = createKeyStore({ home });
    await store.set('NVIDIA_API_KEY', ' nvapi-1 ');
    await store.set('NVIDIA_API_KEY', 'nvapi-2');
    expect(await store.all()).toEqual({ OTHER: 'keep', NVIDIA_API_KEY: 'nvapi-2' });
    await store.remove('NVIDIA_API_KEY');
    await store.remove('NVIDIA_API_KEY');
    expect(fs.readFileSync(path.join(home, '.env'), 'utf8')).toContain('# mine\nOTHER=keep');
    expect(await store.all()).toEqual({ OTHER: 'keep' });
  });

  test('a bad value is refused and nothing is written', async () => {
    const store = createKeyStore({ home: fresh() });
    await expect(store.set('X', 'a\nb')).rejects.toThrow('single line');
    expect(fs.existsSync(store.file)).toBe(false);
  });

  test('at start: the file fills in, but a variable already set always wins (an empty one does not)', async () => {
    const store = createKeyStore({ home: fresh() });
    await store.set('A_KEY', 'from-file');
    await store.set('B_KEY', 'from-file');
    await store.set('C_KEY', 'from-file');
    const env = { A_KEY: 'from-shell', B_KEY: '' };
    expect(store.applySync(env).sort()).toEqual(['B_KEY', 'C_KEY']);
    expect(env).toEqual({ A_KEY: 'from-shell', B_KEY: 'from-file', C_KEY: 'from-file' });
    expect(createKeyStore({ home: fresh() }).applySync({})).toEqual([]);
  });

  test('a mailbox password never goes into an environment: only the code that reads mail reads it, by name', async () => {
    const store = createKeyStore({ home: fresh() });
    await store.set('GOLAAM_MAIL_PASSWORD', 'abcd efgh ijkl mnop');
    await store.set('C_KEY', 'from-file');
    const env = {};
    expect(store.applySync(env)).toEqual(['C_KEY']);
    expect(env).toEqual({ C_KEY: 'from-file' });
    expect((await store.all()).GOLAAM_MAIL_PASSWORD).toBe('abcd efgh ijkl mnop');
    expect(PRIVATE_KEYS.has('GOLAAM_MAIL_PASSWORD')).toBe(true);
  });
});

// Measured 2026-12-13 (first-setup live check): the engine's catalogue no longer offered the free rows' models
// (nemotron-3-super gone, gemini-3.1-flash-lite deprecated), so new people landed on the engine's default.
describe('Golaam\'s model for a free key', () => {
  test('the free rows name models the catalogue offers today; Gemini by Google\'s newest-Flash-Lite alias', () => {
    expect(CHAT_KEYS.find(r => r.id === 'nvidia').model).toBe('nvidia/nemotron-3-ultra-550b-a55b');
    expect(CHAT_KEYS.find(r => r.id === 'openrouter').model).toBe('nvidia/nemotron-3-ultra-550b-a55b:free');
    expect(CHAT_KEYS.find(r => r.id === 'gemini')).toMatchObject({ model: 'gemini-flash-lite-latest', label: 'Gemini Flash Lite (Google)' });
  });

  test('golaamModel: the row\'s model when the engine offers it, else none (the engine\'s default answers)', () => {
    expect(golaamModel('google')).toBe('gemini-flash-lite-latest');
    expect(golaamModel('google', ['gemini-3-pro-image', 'gemini-flash-lite-latest'])).toBe('gemini-flash-lite-latest');
    expect(golaamModel('google', ['gemini-3-pro-image'])).toBe(null);
    expect(golaamModel('someone-else')).toBe(null);
  });
});

describe('what Settings lists', () => {
  test("the old Golaam's chat vendors, with OpenCode's own key names and the old wording", () => {
    const rows = keyRows({ NVIDIA_API_KEY: 'v', CLOUDFLARE_API_KEY: 'k' });
    const chat = rows.filter(r => r.group === 'Chat models');
    expect(chat.map(r => r.id)).toEqual(['nvidia', 'gemini', 'openrouter', 'groq', 'openai', 'siliconflow', 'cloudflare']);
    expect(chat[0]).toEqual({ id: 'nvidia', provider: 'nvidia', label: 'NVIDIA NIM', group: 'Chat models', purpose: 'Chat, default model nvidia/nemotron-3-ultra-550b-a55b', keys: [{ name: 'NVIDIA_API_KEY', set: true }], connected: true, keyPage: 'https://build.nvidia.com/settings/api-keys' });
    expect(chat.find(r => r.id === 'groq').purpose).toContain('free tier too small');
    expect(chat.find(r => r.id === 'openai').purpose).toBe('Paid: needs credit on the account');
    // Cloudflare needs its account ID too: one of two is not connected.
    expect(chat.find(r => r.id === 'cloudflare')).toMatchObject({ connected: false, keys: [{ name: 'CLOUDFLARE_API_KEY', set: true }, { name: 'CLOUDFLARE_ACCOUNT_ID', set: false }] });
  });

  test('web search and stock footage keys, as before', () => {
    const rows = keyRows({});
    expect(rows.filter(r => r.group === 'Web search').map(r => r.keys[0].name)).toEqual(['SERPER_API_KEY', 'EXA_API_KEY']);
    expect(rows.filter(r => r.group === 'Stock footage').map(r => r.id)).toEqual(['pexels', 'pixabay', 'coverr']);
  });

  test('names only: a value never appears in the list', () => {
    expect(JSON.stringify(keyRows({ NVIDIA_API_KEY: 'nvapi-SECRET' }))).not.toContain('SECRET');
  });

  test('only these names may be written; chat keys restart the engine', () => {
    const names = writableKeyNames();
    expect(names.has('NVIDIA_API_KEY')).toBe(true);
    expect(names.has('PATH')).toBe(false);
    expect(names.has('GOLAAM_WEB_TOKEN')).toBe(false);
    expect(isChatKey('GEMINI_API_KEY')).toBe(true);
    expect(isChatKey('SERPER_API_KEY')).toBe(false);
    expect(CHAT_KEYS.find(r => r.id === 'gemini').provider).toBe('google');
  });
});

describe('the picture engines\' rows, from their own table', () => {
  test('group Pictures, the engine\'s keys and page, its cost as the purpose; writable too', async () => {
    const { pictureKeyRows } = await import('./rows.mjs');
    const engines = [{ id: 'gemini', label: 'Gemini', keys: ['GEMINI_API_KEY'], keyPage: 'https://aistudio.google.com/apikey', cost: 'paid: the Gemini key' }];
    const rows = keyRows({ GEMINI_API_KEY: 'g' }, pictureKeyRows(engines));
    const pic = rows.find(r => r.id === 'picture:gemini');
    expect(pic).toEqual({ id: 'picture:gemini', label: 'Gemini', group: 'Pictures', purpose: 'Paid: the Gemini key', keys: [{ name: 'GEMINI_API_KEY', set: true }], connected: true, keyPage: 'https://aistudio.google.com/apikey' });
    expect(writableKeyNames(pictureKeyRows([{ ...engines[0], keys: ['FAL_KEY'] }])).has('FAL_KEY')).toBe(true);
  });
});
