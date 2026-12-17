// ─────────────────────────────────────────────────────────────────────────────
// What OpenCode starts with, for every OpenCode golaam-next runs
// ─────────────────────────────────────────────────────────────────────────────
// The web server's (server.js) and a background task's (task-run.mjs) are set
// up the same way, from here: Golaam's plugins (memory, the Make* tools), the
// services added in Settings > Plugins, Claude on the plan when its token is
// saved, and ChatGPT Web once signed in. Read each time an OpenCode starts.
//
//   url()          where this process answers Claude on the plan's questions
//                  (routes/claude-plan.mjs): the server's port, or a task's
//                  own small server
//   chatgptState() ChatGPT Web's account and models (browser-cli.mjs
//                  `chatgpt state`), or null
//   token          the key for those questions: a value, or a function read
//                  only when OpenCode starts (the server's is made after
//                  the engine is created; read early it crashed the start)
// ─────────────────────────────────────────────────────────────────────────────

import fs from 'node:fs';
import path from 'node:path';
import { chatgptWebConfig } from './chatgpt-web.mjs';
import { claudePlanConfig, claudePlanEnv } from './claude-plan.mjs';
import { golaamPlugins } from './opencode.mjs';
import { customProviderConfig } from '../../keys/providers.mjs';
import { CHAT_KEYS, engineKeyEnv, golaamModel } from '../../keys/rows.mjs';
import { OLLAMA_PROVIDER, ollamaProvider } from './ollama.mjs';
import { commandConfig } from './command-files.mjs';

/**
 * The parts joined, never one replacing another: providers, services and
 * agents by name; plugins and skill folders added up; the rest the last
 * part's. Measured 2026-10-01: spread one after another, ChatGPT Web's
 * providers replaced Claude on the plan's, so with both signed in Claude
 * left the model list.
 */
export function joinConfigs(...parts) {
  const out = {};
  for (const part of parts) {
    for (const [key, value] of Object.entries(part ?? {})) {
      if (key === 'plugin') out.plugin = [...(out.plugin ?? []), ...value];
      else if (key === 'skills') out.skills = { ...out.skills, ...value, paths: [...(out.skills?.paths ?? []), ...(value.paths ?? [])] };
      else if ((key === 'provider' || key === 'mcp' || key === 'agent') && value && typeof value === 'object') out[key] = { ...out[key], ...value };
      else out[key] = value;
    }
  }
  return out;
}

const readJson = file => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } };

/**
 * The engine's default model when nothing is picked: the one the page's menu starts on, so the Next terminal (which
 * takes the engine's default) answers with the same AI. Golaam's model for the first key from Golaam's own rows
 * (Settings > Keys, the first setup's Free) that was not refused (keys/rows.mjs), else the first of `local`: Ollama's
 * models in the order they run best on this computer (routes/ollama.mjs rankLocal; it was Ollama's first-listed,
 * the newest pulled, and on the user's 6 GB card that was gpt-oss:20b, all on the processor).
 * Found live 2026-12-14: with only a Gemini key, OpenCode's own pick (its sort prefers ids holding "gemini-3-pro")
 * was Nano Banana Pro, an image model the free tier does not give. Found again in the rehearsal (2026-12-15): the
 * same with Ollama beside the key (Nano Banana Pro), and with Ollama alone the sort lands on Golaam's own titles
 * helper ("titles", never a chat model). Nothing when Claude on the plan, ChatGPT Web, a provider added in
 * Settings or an OpenCode sign-in can answer (the engine's own pick for those is theirs), when OpenCode's own
 * config names a model, or when the catalogue (cached by the engine) does not offer a key's model: the engine
 * takes this model as given, never checked.
 */
export function golaamDefaultModel({ env, home, otherWays, local = [], refused = new Set() }) {
  if (otherWays || !home) return {};
  const own = [readJson(path.join(home, 'opencode', 'config', 'opencode', 'opencode.json')), (() => { try { return JSON.parse(env.OPENCODE_CONFIG_CONTENT || '{}'); } catch { return null; } })()];
  if (own.some(cfg => cfg && typeof cfg.model === 'string' && cfg.model)) return {};
  const signedIn = readJson(path.join(home, 'opencode', 'data', 'opencode', 'auth.json'));
  if (signedIn && typeof signedIn === 'object' && Object.keys(signedIn).length) return {};
  const catalogue = readJson(path.join(home, 'opencode', 'cache', 'opencode', 'models.json'));
  for (const row of CHAT_KEYS) {
    if (!row.keys.every(name => (env[name] ?? '').trim()) || refused.has(row.provider)) continue;
    const model = catalogue && typeof catalogue === 'object' ? golaamModel(row.provider, Object.keys(catalogue[row.provider]?.models ?? {})) : null;
    // Its model not in the catalogue (or no catalogue yet): the engine picks for this key, as before.
    return model ? { model: `${row.provider}/${model}` } : {};
  }
  const first = local.find(name => typeof name === 'string' && name);
  return first ? { model: `${OLLAMA_PROVIDER}/${first}` } : {};
}

export function engineConfig({ repoRoot, home, url, token, keySecret, services, claudePlanStore, chatgptState, localModels, ollamaFetch = fetch, hardware, env = process.env, refused = () => new Set() }) {
  return {
    extraConfig: async () => {
      const planToken = await claudePlanStore.token();
      const chatgpt = chatgptState ? await chatgptState().catch(() => null) : null;
      const installed = localModels ? await localModels().catch(() => []) : [];
      // Local models: Ollama's, when it answers as OpenCode starts (routes/ollama.mjs), and their order for
      // this computer (the one that runs best here first: rankLocal), so the default is never one too big.
      const ollama = localModels ? await ollamaProvider(installed, { repoRoot, fetchImpl: ollamaFetch, env, ...(hardware ? { hw: hardware } : {}) }).catch(() => ({ config: {}, ranked: installed })) : { config: {}, ranked: [] };
      const local = ollama.ranked;
      const custom = customProviderConfig(home);
      return joinConfigs(
        golaamPlugins({ repoRoot, home, url: url(), token: typeof token === 'function' ? token() : token, keySecret }),
        services ? await services.mcpConfig() : {},
        // Providers the user added in Settings > Keys (golaam/keys/providers.mjs).
        custom,
        ollama.config,
        claudePlanConfig({
          planToken,
          repoRoot,
          url: url(),
          token: typeof token === 'function' ? token() : token,
          claudeHome: path.join(home, 'claude'),
        }),
        chatgptWebConfig({ state: chatgpt, repoRoot }),
        // OpenCode's own paid services: their free tier refuses Golaam (seen
        // 2026-09-30), and Golaam never offers them, in the page or the terminal.
        { disabled_providers: ['opencode', 'opencode-go'] },
        // OpenCode's /share uploads a chat to its own website for a public link:
        // off (private by design). The engine refuses it, and the terminal hides
        // /share; /export keeps a copy on this computer instead.
        { share: 'disabled' },
        // Golaam's ready-made "/" commands (golaam/commands: /commit, /summary…),
        // for the page's menu and the terminal's alike.
        commandConfig(path.join(repoRoot, 'golaam', 'commands')),
        // The page's first pick (a free key's Golaam model, else the Ollama model that runs best here), unless another way answers (golaamDefaultModel).
        golaamDefaultModel({ env, home, local, refused: refused(), otherWays: Boolean(planToken) || Boolean(chatgpt?.signedIn) || Object.keys(custom.provider ?? {}).length > 0 }),
      );
    },
    // A key also under the name its provider's library reads (golaam/keys/rows.mjs readAs: Gemini).
    extraEnv: async () => ({ ...engineKeyEnv(env), ...claudePlanEnv(await claudePlanStore.token()) }),
  };
}
