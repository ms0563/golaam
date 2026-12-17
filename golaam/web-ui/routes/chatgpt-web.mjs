// ─────────────────────────────────────────────────────────────────────────────
// ChatGPT Web in OpenCode's config: on once the user has signed in
// ─────────────────────────────────────────────────────────────────────────────
// The provider is golaam/providers/chatgpt-web/index.mjs (OpenCode loads it by
// file path). Its models are the signed-in account's (Settings > Accounts &
// models > ChatGPT Web; web-ui/browser-cli.mjs `chatgpt state` reads them),
// read each time OpenCode starts, and the engine restarts after a sign-in so
// the Provider menu follows at once.
//
// For the user's OWN use: chatgpt.com driven in their own browser, with their
// own account (PROGRESS.md, decision 4).
// ─────────────────────────────────────────────────────────────────────────────

import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { TITLES_MODEL, titlesModelConfig } from './titles-model.mjs';

/** The provider's id in OpenCode. */
export const CHATGPT_WEB_ID = 'chatgpt-web';

/**
 * The OpenCode config that adds ChatGPT Web, or {} while signed out.
 * `state` is browser-cli's `chatgpt state`: { signedIn, catalog: [{ id, label, context }] }.
 * Each model's context is how much a chat holds before it must be summarised
 * (the provider's own budget), so OpenCode summarises in time. The titles
 * model is OpenCode's small model (family gpt-nano): it answers locally and is
 * hidden from the picker (golaamHidden, routes/opencode.mjs).
 */
export function chatgptWebConfig({ state, repoRoot }) {
  const catalog = Array.isArray(state?.catalog) ? state.catalog : [];
  if (!state?.signedIn || !catalog.length) return {};
  const entry = path.join(repoRoot, 'golaam', 'providers', 'chatgpt-web', 'index.mjs');
  const models = {};
  for (const model of catalog) {
    if (typeof model?.id !== 'string' || !model.id) continue;
    const context = Number(model.context) || 32_000;
    models[model.id] = {
      name: String(model.label ?? model.id).replace(/^ChatGPT Web — /, ''),
      tool_call: true,
      reasoning: true,
      attachment: true,
      // On the user's own ChatGPT plan: no money per token; its messages count.
      cost: { input: 0, output: 0 },
      // OpenCode summarises once a chat holds context − output
      // (packages/opencode/src/session/overflow.ts). Output 32_000 against
      // Luna's 28_000 left nothing, so it summarised after every message,
      // forever. As the old Golaam did (autoCompact.ts scaledReserve), the
      // answer's room is at most a quarter of a small budget. The provider
      // never sends this limit to ChatGPT, so no answer is cut short.
      limit: { context, output: Math.min(32_000, Math.floor(context / 4)) },
    };
  }
  models[TITLES_MODEL] = titlesModelConfig();
  return { provider: { [CHATGPT_WEB_ID]: { name: 'ChatGPT Web', npm: pathToFileURL(entry).href, models } } };
}
