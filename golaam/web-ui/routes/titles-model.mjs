// ─────────────────────────────────────────────────────────────────────────────
// The hidden model that names a chat on this computer: its OpenCode config
// ─────────────────────────────────────────────────────────────────────────────
// OpenCode titles a chat with the provider's small model (family gpt-nano),
// else with the chat's own model. ChatGPT Web and local models each carry this
// entry, so the title is made from the user's first line and nobody is asked
// (golaam/providers/titles.mjs answers it). Hidden from every picker
// (golaamHidden, routes/opencode.mjs).
// ─────────────────────────────────────────────────────────────────────────────

/** The model's id in a provider's `models` (golaam/providers/titles.mjs TITLES_MODEL). */
export const TITLES_MODEL = 'titles';

/** Its entry in a provider's `models`. */
export function titlesModelConfig() {
  return {
    name: 'Chat titles (on this computer)',
    family: 'gpt-nano',
    tool_call: false,
    reasoning: false,
    attachment: false,
    cost: { input: 0, output: 0 },
    limit: { context: 32_000, output: 200 },
    options: { golaamHidden: true },
  };
}
