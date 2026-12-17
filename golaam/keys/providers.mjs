// ─────────────────────────────────────────────────────────────────────────────
// Providers the user adds: any OpenAI-compatible API (Settings > Keys, "Add a
// provider" under Chat models)
// ─────────────────────────────────────────────────────────────────────────────
// The old Golaam's custom providers (its src/services/connections.ts
// saveCustomProvider / deleteCustomProvider / customProviderProblem: the
// rules, the <NAME>_API_KEY naming and the messages), on golaam-next's own
// home: <home>/providers.json holds {name: {label, baseUrl, model, envKey}};
// the key is in the key store like any other. OpenCode gets each one as an
// OpenAI-compatible provider (customProviderConfig, joined by
// web-ui/routes/engine-config.mjs); the key reaches it through its
// environment, as every chat key does.
// ─────────────────────────────────────────────────────────────────────────────
import fs from 'node:fs';
import path from 'node:path';
import { CHAT_KEYS, SERVICE_KEYS } from './rows.mjs';
import { checkKeyValue } from './store.mjs';

const fileOf = home => path.join(home, 'providers.json');

/**
 * Names a custom provider may not take: golaam-next's own providers and the
 * ones OpenCode offers by those names (a custom one would replace them).
 */
export const RESERVED_PROVIDER_NAMES = new Set([
  ...CHAT_KEYS.flatMap(row => [row.id, row.provider]),
  'anthropic', 'claude-plan', 'chatgpt', 'chatgpt-web', 'github-copilot', 'opencode', 'local', 'ollama', 'azure', 'amazon-bedrock', 'mistral', 'xai', 'deepseek',
]);

/** Where a custom provider's key is kept: <NAME>_API_KEY. */
export function customProviderEnvKey(name) {
  return `${name.toUpperCase().replace(/-/g, '_')}_API_KEY`;
}

export function readCustomProviders(home) {
  try {
    const value = JSON.parse(fs.readFileSync(fileOf(home), 'utf8'));
    return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  } catch {
    return {};
  }
}

function writeCustomProviders(home, customs) {
  fs.mkdirSync(home, { recursive: true });
  const tmp = `${fileOf(home)}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(customs, null, 2)}\n`);
  fs.renameSync(tmp, fileOf(home));
}

/** Why this provider cannot be saved, or undefined when it can. */
export function customProviderProblem({ name, baseUrl, model, apiKey }) {
  if (!name || !/^[a-z0-9-]+$/.test(name)) return `Invalid provider name '${name}'. Use lowercase letters, digits, or hyphens only.`;
  if (RESERVED_PROVIDER_NAMES.has(name)) return `Cannot use reserved name '${name}'.`;
  try {
    const url = new URL(baseUrl);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new Error('not http');
  } catch {
    return `Invalid base URL '${baseUrl}'.`;
  }
  if (!String(model ?? '').trim()) return 'A default model is needed: the one it answers with until you pick another.';
  if (apiKey !== undefined) {
    const problem = checkKeyValue(apiKey);
    if (problem) return `API key: ${problem}`;
  }
  return undefined;
}

/** Save or replace one, and its key when given. Throws with the reason when it cannot. */
export async function saveCustomProvider(home, keyStore, input) {
  const apiKey = String(input.apiKey ?? '').trim() || undefined;
  const name = String(input.name ?? '').trim();
  const baseUrl = String(input.baseUrl ?? '').trim();
  const model = String(input.model ?? '').trim();
  const problem = customProviderProblem({ name, baseUrl, model, apiKey });
  if (problem) throw new Error(problem);
  const def = {
    label: name.charAt(0).toUpperCase() + name.slice(1),
    baseUrl: baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`,
    model,
    envKey: customProviderEnvKey(name),
  };
  const customs = readCustomProviders(home);
  const isUpdate = Boolean(customs[name]);
  customs[name] = def;
  writeCustomProviders(home, customs);
  if (apiKey) await keyStore.set(def.envKey, apiKey);
  return { def, isUpdate, keySaved: Boolean(apiKey) };
}

/**
 * Delete one, and its key unless something else reads it (a key can serve a
 * picture engine or another provider too). Throws when there is no such one.
 */
export async function deleteCustomProvider(home, keyStore, name, { otherKeys = [] } = {}) {
  const customs = readCustomProviders(home);
  const def = customs[name];
  if (!def) throw new Error(`No custom provider named '${name}' found.`);
  delete customs[name];
  writeCustomProviders(home, customs);
  const stillRead = Object.values(customs).some(other => other.envKey === def.envKey)
    || [...CHAT_KEYS, ...SERVICE_KEYS].some(row => row.keys.includes(def.envKey))
    || otherKeys.includes(def.envKey);
  if (stillRead) return { keyRemoved: false, envKey: def.envKey };
  await keyStore.remove(def.envKey);
  return { keyRemoved: true, envKey: def.envKey };
}

/** Their rows in Settings > Keys, under Chat models, marked custom (they can be deleted). */
export function customKeyRows(home, env = process.env) {
  return Object.entries(readCustomProviders(home)).map(([name, def]) => {
    const set = Boolean((env[def.envKey] ?? '').trim());
    return {
      id: `custom:${name}`,
      name,
      provider: name,
      label: def.label,
      group: 'Chat models',
      purpose: `Chat, default model ${def.model}`,
      keys: [{ name: def.envKey, set }],
      connected: set,
      custom: true,
    };
  });
}

/** Their key names: writable from Settings, and chat keys (OpenCode restarts to read them). */
export function customKeyNames(home) {
  return Object.values(readCustomProviders(home)).map(def => def.envKey);
}

/**
 * OpenCode's config for them, in the shape OpenCode's own app writes for a
 * custom provider (packages/app dialog-custom-provider-form.ts): an
 * OpenAI-compatible provider, its key named in `env` (OpenCode reads it from
 * its environment), its default model.
 */
export function customProviderConfig(home) {
  const provider = {};
  for (const [name, def] of Object.entries(readCustomProviders(home))) {
    provider[name] = {
      npm: '@ai-sdk/openai-compatible',
      name: def.label,
      env: [def.envKey],
      options: { baseURL: def.baseUrl },
      models: { [def.model]: { name: def.model } },
    };
  }
  return Object.keys(provider).length ? { provider } : {};
}
