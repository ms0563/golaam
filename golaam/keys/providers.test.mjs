import { afterAll, describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { customKeyNames, customKeyRows, customProviderConfig, customProviderEnvKey, customProviderProblem, deleteCustomProvider, readCustomProviders, saveCustomProvider } from './providers.mjs';
import { createKeyStore } from './store.mjs';

// A throwaway home and its key store; nothing of the user's.
const made = [];
const fresh = () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'gn-prov-'));
  made.push(home);
  return { home, keyStore: createKeyStore({ home }) };
};
afterAll(() => { for (const dir of made) fs.rmSync(dir, { recursive: true, force: true }); });

describe('providers the user adds', () => {
  test('the old rules: a lowercase name, not a reserved one, an http(s) address, a model', () => {
    const ok = { name: 'fireworks', baseUrl: 'https://api.fireworks.ai/inference/v1', model: 'llama' };
    expect(customProviderProblem(ok)).toBeUndefined();
    expect(customProviderProblem({ ...ok, name: 'Fire Works' })).toBe("Invalid provider name 'Fire Works'. Use lowercase letters, digits, or hyphens only.");
    expect(customProviderProblem({ ...ok, name: 'nvidia' })).toBe("Cannot use reserved name 'nvidia'.");
    expect(customProviderProblem({ ...ok, name: 'claude-plan' })).toBe("Cannot use reserved name 'claude-plan'.");
    expect(customProviderProblem({ ...ok, baseUrl: 'ftp://x' })).toBe("Invalid base URL 'ftp://x'.");
    expect(customProviderProblem({ ...ok, model: ' ' })).toContain('A default model is needed');
    expect(customProviderEnvKey('my-llm')).toBe('MY_LLM_API_KEY');
  });

  test('saved in its home with its key; a row under Chat models (names only); OpenCode gets it', async () => {
    const { home, keyStore } = fresh();
    const saved = await saveCustomProvider(home, keyStore, { name: 'fireworks', baseUrl: 'https://api.fireworks.ai/inference/v1', model: 'llama', apiKey: 'fw-secret' });
    expect(saved).toMatchObject({ isUpdate: false, keySaved: true, def: { label: 'Fireworks', baseUrl: 'https://api.fireworks.ai/inference/v1/', envKey: 'FIREWORKS_API_KEY' } });
    expect(fs.readFileSync(path.join(home, '.env'), 'utf8')).toContain('FIREWORKS_API_KEY=fw-secret');
    const rows = customKeyRows(home, { FIREWORKS_API_KEY: 'fw-secret' });
    expect(rows).toEqual([{ id: 'custom:fireworks', name: 'fireworks', provider: 'fireworks', label: 'Fireworks', group: 'Chat models', purpose: 'Chat, default model llama', keys: [{ name: 'FIREWORKS_API_KEY', set: true }], connected: true, custom: true }]);
    expect(JSON.stringify(rows)).not.toContain('fw-secret');
    expect(customKeyNames(home)).toEqual(['FIREWORKS_API_KEY']);
    expect(customProviderConfig(home).provider.fireworks).toEqual({ npm: '@ai-sdk/openai-compatible', name: 'Fireworks', env: ['FIREWORKS_API_KEY'], options: { baseURL: 'https://api.fireworks.ai/inference/v1/' }, models: { llama: { name: 'llama' } } });
    // Saving again replaces it.
    expect((await saveCustomProvider(home, keyStore, { name: 'fireworks', baseUrl: 'https://x.example/v1/', model: 'other' })).isUpdate).toBe(true);
    expect(readCustomProviders(home).fireworks.model).toBe('other');
  });

  test('deleted with its key, unless something else reads that key', async () => {
    const { home, keyStore } = fresh();
    await saveCustomProvider(home, keyStore, { name: 'fireworks', baseUrl: 'https://x.example/v1', model: 'm', apiKey: 'k1' });
    expect(await deleteCustomProvider(home, keyStore, 'fireworks')).toEqual({ keyRemoved: true, envKey: 'FIREWORKS_API_KEY' });
    expect(fs.readFileSync(path.join(home, '.env'), 'utf8')).not.toContain('FIREWORKS_API_KEY');
    expect(customProviderConfig(home)).toEqual({});
    // A key a picture engine also reads stays.
    await saveCustomProvider(home, keyStore, { name: 'together', baseUrl: 'https://x.example/v1', model: 'm', apiKey: 'k2' });
    expect((await deleteCustomProvider(home, keyStore, 'together', { otherKeys: ['TOGETHER_API_KEY'] })).keyRemoved).toBe(false);
    await expect(deleteCustomProvider(home, keyStore, 'nothing')).rejects.toThrow("No custom provider named 'nothing' found.");
  });
});
