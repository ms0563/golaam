// ─────────────────────────────────────────────────────────────────────────────
// Chat titles made on this computer (shared by ChatGPT Web and local models)
// ─────────────────────────────────────────────────────────────────────────────
// OpenCode titles a chat with the provider's small model (family gpt-nano); a
// provider without one is asked with the chat's own model. For two providers
// that is the wrong price:
//   ChatGPT Web: every call is a real browser turn, one of the account's messages.
//   Ollama:      it does one thing at a time, and the title was asked BEFORE the
//                question, so the answer waited behind it (measured 2026-11-10:
//                9 of 25 minutes on a computer without a GPU).
// So each has a hidden model, TITLES_MODEL, that names the chat from the user's
// own first line, here, asking nobody. Its config entry: web-ui/routes/
// titles-model.mjs.
// ─────────────────────────────────────────────────────────────────────────────

/** The model OpenCode titles chats with (getSmallModel: family gpt-nano). Hidden from the picker. */
export const TITLES_MODEL = 'titles'

/** A chat title from the user's own words: their last message's first line, shortened. No language rules. */
export function titleFrom(prompt) {
  const users = (prompt ?? []).filter(m => m.role === 'user')
  for (let i = users.length - 1; i >= 0; i--) {
    const text = (users[i].content ?? []).filter(p => p.type === 'text').map(p => p.text).join('\n')
    const line = text.split('\n').map(l => l.trim()).find(Boolean)
    if (line) return line.length > 60 ? `${line.slice(0, 57).trimEnd()}...` : line
  }
  return 'New chat'
}

const NO_USAGE = {
  inputTokens: { total: 0, noCache: 0, cacheRead: undefined, cacheWrite: undefined },
  outputTokens: { total: 0, text: 0, reasoning: undefined },
}

/** The title as the AI SDK's stream parts: one piece of text, then the end. */
export function titleStream(prompt) {
  const title = titleFrom(prompt)
  return {
    stream: new ReadableStream({
      start(controller) {
        controller.enqueue({ type: 'stream-start', warnings: [] })
        controller.enqueue({ type: 'text-start', id: 't' })
        controller.enqueue({ type: 'text-delta', id: 't', delta: title })
        controller.enqueue({ type: 'text-end', id: 't' })
        controller.enqueue({ type: 'finish', finishReason: { unified: 'stop', raw: 'local' }, usage: NO_USAGE })
        controller.close()
      },
    }),
  }
}

/** The titles model as a whole AI SDK model, for a provider that is otherwise someone else's package. */
export function titlesModel(provider) {
  return {
    specificationVersion: 'v3',
    provider,
    modelId: TITLES_MODEL,
    supportedUrls: {},
    doStream: async callOptions => titleStream(callOptions?.prompt),
    doGenerate: async callOptions => ({
      content: [{ type: 'text', text: titleFrom(callOptions?.prompt) }],
      finishReason: { unified: 'stop', raw: 'local' },
      usage: NO_USAGE,
      warnings: [],
    }),
  }
}
