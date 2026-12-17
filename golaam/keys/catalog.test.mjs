import { describe, expect, test } from 'bun:test';
import { catalogEntries, catalogKeyNames, catalogRows, isSafeKeyName, keysFor } from './catalog.mjs';

// OpenCode's GET /provider answer, cut down: `all` is its catalogue (models.dev)
// with the connected ones merged in; `connected` the ids it can answer with.
const provider = (id, name, env, models = 2, extra = {}) => ({
  id, name, env, source: 'env', options: {}, models: Object.fromEntries(Array.from({ length: models }, (_, i) => [`${id}-m${i}`, {}])), ...extra,
});
const data = {
  all: [
    provider('zeta-ai', 'Zeta AI', ['ZETA_API_KEY']),
    provider('opencode', 'OpenCode Zen', ['OPENCODE_API_KEY']),
    provider('opencode-go', 'OpenCode Go', ['OPENCODE_API_KEY']),
    provider('deepseek', 'DeepSeek', ['DEEPSEEK_API_KEY'], 4, { key: 'sk-secret-value', source: 'env' }),
    provider('cloudflare-workers-ai', 'Cloudflare Workers AI', ['CLOUDFLARE_ACCOUNT_ID', 'CLOUDFLARE_API_KEY'], 27),
    provider('github-copilot', 'GitHub Copilot', ['GITHUB_TOKEN'], 34),
    provider('openai', 'OpenAI', ['OPENAI_API_KEY'], 53),
    provider('nvidia', 'Nvidia', ['NVIDIA_API_KEY'], 106),
    provider('alpha', 'Alpha', ['ALPHA_API_KEY'], 3, { source: 'api' }),
    provider('claude-plan', 'Claude (your plan)', [], 3, { source: 'config' }),
    provider('chatgpt-web', 'ChatGPT Web', [], 3, { source: 'config' }),
    provider('ollama', 'Ollama', [], 2, { source: 'config' }),
    provider('fireworks', 'fireworks', ['FIREWORKS_API_KEY'], 1, { source: 'config' }),
    provider('evil', 'Evil', ['PATH', 'NODE_OPTIONS', 'GOLAAM_WEB_TOKEN', 'EVIL_API_KEY']),
  ],
  connected: ['deepseek', 'alpha', 'nvidia', 'claude-plan', 'opencode'],
};
const env = { DEEPSEEK_API_KEY: 'sk-secret-value', NVIDIA_API_KEY: 'nv' };

describe("OpenCode's whole provider list, for Settings > Add a provider", () => {
  test('popular first in their order, then A to Z; OpenCode Zen/Go and Golaam\'s own providers left out', () => {
    const ids = catalogEntries(data, env, { custom: ['fireworks'] }).map(e => e.id);
    expect(ids.slice(0, 4)).toEqual(['openai', 'github-copilot', 'deepseek', 'nvidia']);
    expect(ids.slice(4)).toEqual(['alpha', 'cloudflare-workers-ai', 'evil', 'zeta-ai']);
    for (const hidden of ['opencode', 'opencode-go', 'claude-plan', 'chatgpt-web', 'ollama', 'fireworks']) expect(ids).not.toContain(hidden);
  });

  test('each says how it connects, how many models, and whether it is connected; no key value ever', () => {
    const entries = catalogEntries(data, env);
    const deepseek = entries.find(e => e.id === 'deepseek');
    expect(deepseek).toEqual({ id: 'deepseek', name: 'DeepSeek', models: 4, how: 'key', keys: [{ name: 'DEEPSEEK_API_KEY', set: true }], connected: true, connectedBy: 'env', popular: true });
    expect(JSON.stringify(entries)).not.toContain('sk-secret-value');
    expect(entries.find(e => e.id === 'cloudflare-workers-ai')).toMatchObject({ how: 'settings', keys: [{ name: 'CLOUDFLARE_ACCOUNT_ID', set: false }, { name: 'CLOUDFLARE_API_KEY', set: false }] });
    expect(entries.find(e => e.id === 'github-copilot')).toMatchObject({ how: 'account', account: 'copilot', keys: [] });
    expect(entries.find(e => e.id === 'openai')).toMatchObject({ how: 'key', account: 'chatgpt-plan' });
    expect(entries.find(e => e.id === 'alpha')).toMatchObject({ connected: true, connectedBy: 'api' });
    // A name that is not safe to write is not offered as a field.
    expect(entries.find(e => e.id === 'evil').keys.map(k => k.name)).toEqual(['EVIL_API_KEY']);
  });

  test("a provider's docs link, from the engine's catalogue file, only when it is a web address", () => {
    const docs = { deepseek: 'https://api-docs.deepseek.com/quick_start/pricing', 'zeta-ai': 'javascript:alert(1)' };
    const entries = catalogEntries(data, env, { docs });
    expect(entries.find(e => e.id === 'deepseek').doc).toBe('https://api-docs.deepseek.com/quick_start/pricing');
    expect(entries.find(e => e.id === 'zeta-ai').doc).toBeUndefined();
  });

  test('the model count is what the picker will show: deprecated and alpha models left out, as the engine does', () => {
    const counted = catalogEntries({ all: [{ id: 'x', name: 'X', env: ['X_API_KEY'], models: { a: {}, b: { status: 'deprecated' }, c: { status: 'alpha' }, d: { status: 'beta' } } }], connected: [] });
    expect(counted[0].models).toBe(2);
  });

  test("a suggested row's own keys and key page win (Golaam's measured ones)", () => {
    const rows = [{ id: 'nvidia', provider: 'nvidia', keys: ['NVIDIA_API_KEY'], keyPage: 'https://build.nvidia.com/settings/api-keys' }];
    expect(catalogEntries(data, env, { suggested: rows }).find(e => e.id === 'nvidia')).toMatchObject({ suggested: 'nvidia', keyPage: 'https://build.nvidia.com/settings/api-keys' });
    expect(keysFor({ ...data.all[7], suggested: rows[0] })).toEqual(['NVIDIA_API_KEY']);
  });
});

describe('only names the catalogue lists for a provider may be written, never the dangerous ones', () => {
  test('safe names', () => {
    for (const ok of ['DEEPSEEK_API_KEY', '302AI_API_KEY', 'CLOUDFLARE_ACCOUNT_ID', 'AWS_REGION']) expect(isSafeKeyName(ok)).toBe(true);
    for (const bad of ['PATH', 'Path', 'HOME', 'USERPROFILE', 'NODE_OPTIONS', 'BUN_INSTALL', 'OPENCODE_CONFIG_CONTENT', 'GOLAAM_WEB_TOKEN', 'GOLAAM_NEXT_HOME', 'lower_key', 'A B', '', 'X'.repeat(70)]) expect(isSafeKeyName(bad)).toBe(false);
  });

  test("the writable set is every listed provider's safe names", () => {
    const names = catalogKeyNames(data);
    expect(names.has('ZETA_API_KEY')).toBe(true);
    expect(names.has('CLOUDFLARE_ACCOUNT_ID')).toBe(true);
    expect(names.has('EVIL_API_KEY')).toBe(true);
    expect(names.has('PATH')).toBe(false);
    expect(names.has('NODE_OPTIONS')).toBe(false);
    expect(names.has('OPENCODE_API_KEY')).toBe(false); // Zen and Go are not offered
  });
});

describe('connected providers become Settings rows, in the shape the key rows have', () => {
  test('one row per connected provider that has no suggested row; Remove signs out one connected in the engine', () => {
    const rows = catalogRows(catalogEntries(data, env), { suggestedProviders: ['nvidia'] });
    expect(rows.map(r => r.id)).toEqual(['catalog:deepseek', 'catalog:alpha']);
    expect(rows[0]).toEqual({ id: 'catalog:deepseek', provider: 'deepseek', label: 'DeepSeek', group: 'Chat models', purpose: '4 models · added from the list', keys: [{ name: 'DEEPSEEK_API_KEY', set: true }], connected: true, catalog: true });
    expect(rows[1]).toMatchObject({ provider: 'alpha', signOut: true, purpose: '3 models · connected in Golaam’s engine (the terminal, or a sign-in)' });
  });
});
