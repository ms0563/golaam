// ─────────────────────────────────────────────────────────────────────────────
// Where each provider library carries its key (board "Several keys, compared")
// ─────────────────────────────────────────────────────────────────────────────
// Golaam's engine plugin (golaam/plugins/keys.mjs) hands a chat's key over per
// request through OpenCode's chat.headers hook; OpenCode passes those headers
// last, and every library below lets them win over the key it was started
// with. MEASURED 2026-10-08 against each library in packages/opencode (a fake
// provider on 127.0.0.1 saw the handed-over key, never the start key):
// Authorization "Bearer <key>" for most, x-api-key (Anthropic), x-goog-api-key
// (Google), api-key (Azure). A library not listed here was not measured: its
// providers keep one key (the engine's own).
// ─────────────────────────────────────────────────────────────────────────────

const BEARER = ['Authorization', key => `Bearer ${key}`];
const PLAIN = header => [header, key => key];

const HEADERS = {
  '@ai-sdk/openai': BEARER,
  '@ai-sdk/openai-compatible': BEARER,
  '@ai-sdk/groq': BEARER,
  '@ai-sdk/mistral': BEARER,
  '@ai-sdk/xai': BEARER,
  '@ai-sdk/cerebras': BEARER,
  '@ai-sdk/cohere': BEARER,
  '@ai-sdk/deepinfra': BEARER,
  '@ai-sdk/perplexity': BEARER,
  '@ai-sdk/togetherai': BEARER,
  '@ai-sdk/alibaba': BEARER,
  '@ai-sdk/vercel': BEARER,
  '@openrouter/ai-sdk-provider': BEARER,
  '@ai-sdk/anthropic': PLAIN('x-api-key'),
  '@ai-sdk/google': PLAIN('x-goog-api-key'),
  '@ai-sdk/azure': PLAIN('api-key'),
};

/** Can a provider on this library take a key per request? */
export const takesKeyPerRequest = npm => Object.hasOwn(HEADERS, String(npm ?? ''));

/** The header that carries `key` for this library: {name, value}, or null when not measured. */
export function keyHeader(npm, key) {
  const entry = HEADERS[String(npm ?? '')];
  return entry && key ? { name: entry[0], value: entry[1](key) } : null;
}
