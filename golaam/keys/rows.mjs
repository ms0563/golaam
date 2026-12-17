// ─────────────────────────────────────────────────────────────────────────────
// Which keys golaam-next asks for, and how Settings lists them
// ─────────────────────────────────────────────────────────────────────────────
// The rows and their wording are the old Golaam's (src/services/connections.ts
// keyRows/keyServices, src/services/api/providerCatalogue.ts), so nothing the
// page showed is silently dropped. Chat rows name the OpenCode provider that
// reads the key, with OpenCode's own variable names (measured 2026-10-01 from
// a throwaway OpenCode's /provider: the old names all match; Cloudflare also
// needs CLOUDFLARE_ACCOUNT_ID). Picture rows come from the picture engines'
// own table when the engines arrive (as they did in the old Golaam), so a new
// engine shows here without an edit.
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Chat vendors: the page's "Keys for chat models". Each row's model is Golaam's pick for that key (the model menu's
 * default and the first one a key check asks, golaamModel below). Measured 2026-12-13 against the engine's catalogue
 * (models.dev): the free rows' earlier picks were gone (nemotron-3-super) or deprecated, so hidden
 * (gemini-3.1-flash-lite), and a new person landed on the engine's default (Google: an image model). Gemini takes
 * Google's alias for its newest Flash-Lite, so a rename upstream cannot strand it again.
 */
export const CHAT_KEYS = [
  { id: 'nvidia', provider: 'nvidia', label: 'NVIDIA NIM', keys: ['NVIDIA_API_KEY'], model: 'nvidia/nemotron-3-ultra-550b-a55b', keyPage: 'https://build.nvidia.com/settings/api-keys' },
  // readAs: the name Google's library reads. OpenCode passes a key on only when a provider takes one
  // name, and Google takes two: listed as connected, every call failed "API key is missing" (found live 2026-10-20).
  { id: 'gemini', provider: 'google', label: 'Gemini Flash Lite (Google)', keys: ['GEMINI_API_KEY'], readAs: 'GOOGLE_GENERATIVE_AI_API_KEY', model: 'gemini-flash-lite-latest', keyPage: 'https://aistudio.google.com/apikey' },
  { id: 'openrouter', provider: 'openrouter', label: 'OpenRouter', keys: ['OPENROUTER_API_KEY'], model: 'nvidia/nemotron-3-ultra-550b-a55b:free', keyPage: 'https://openrouter.ai/keys' },
  // Measured by the old Golaam from Groq's own headers (Sept 2026): 8,000
  // tokens a minute on the free tier, and a turn is ~14,000.
  { id: 'groq', provider: 'groq', label: 'Groq', keys: ['GROQ_API_KEY'], model: 'openai/gpt-oss-120b', keyPage: 'https://console.groq.com/keys', freeTierNote: 'free tier too small for a Golaam turn (8,000 tokens a minute); needs the Dev tier' },
  // "OpenAI Platform API", not "OpenAI": the metered API, a separate product
  // from a ChatGPT account (no key comes with a Free or Plus plan).
  { id: 'openai', provider: 'openai', label: 'OpenAI Platform API', keys: ['OPENAI_API_KEY'], model: 'gpt-5.1', keyPage: 'https://platform.openai.com/api-keys', needsCredit: true },
  { id: 'siliconflow', provider: 'siliconflow', label: 'SiliconFlow', keys: ['SILICONFLOW_API_KEY'], model: 'deepseek-ai/DeepSeek-V4-Flash', keyPage: 'https://cloud.siliconflow.com/account/ak' },
  { id: 'cloudflare', provider: 'cloudflare-workers-ai', label: 'Cloudflare Workers AI', keys: ['CLOUDFLARE_API_KEY', 'CLOUDFLARE_ACCOUNT_ID'], model: '@cf/zai-org/glm-5.2', keyPage: 'https://dash.cloudflare.com/profile/api-tokens' },
];

/** Keys for what Golaam does besides chat (web search, stock footage). */
export const SERVICE_KEYS = [
  { id: 'serper', label: 'Serper', group: 'Web search', keys: ['SERPER_API_KEY'], keyPage: 'https://serper.dev', purpose: 'Google results, for models with no web search of their own' },
  { id: 'exa', label: 'Exa', group: 'Web search', keys: ['EXA_API_KEY'], keyPage: 'https://dashboard.exa.ai', purpose: 'Search by meaning, also used by /reach and /research' },
  { id: 'pexels', label: 'Pexels', group: 'Stock footage', keys: ['PEXELS_API_KEY'], keyPage: 'https://www.pexels.com/api/', purpose: 'Stock video for /studio-short; free, no card' },
  { id: 'pixabay', label: 'Pixabay', group: 'Stock footage', keys: ['PIXABAY_API_KEY'], keyPage: 'https://pixabay.com/api/docs/', purpose: 'Stock video for /studio-short; free, no card' },
  { id: 'coverr', label: 'Coverr', group: 'Stock footage', keys: ['COVERR_API_KEY'], keyPage: 'https://coverr.co/developers', purpose: 'Cinematic b-roll for /studio-short; free' },
];

const isSet = (env, name) => Boolean((env[name] ?? '').trim());

/** For the engine: a chat key also under the name its provider's library reads (a row's readAs), unless that one is set. */
export function engineKeyEnv(env = process.env) {
  const out = {};
  for (const row of CHAT_KEYS) {
    if (row.readAs && isSet(env, row.keys[0]) && !isSet(env, row.readAs)) out[row.readAs] = env[row.keys[0]].trim();
  }
  return out;
}

/**
 * The picture engines' rows, from their own table (golaam/engines
 * PICTURE_ENGINES), as the old Golaam built them: group "Pictures", the
 * engine's keys and key page, its cost line as the purpose.
 */
export function pictureKeyRows(engines = []) {
  return engines.map(engine => ({
    id: `picture:${engine.id}`,
    label: engine.label,
    group: 'Pictures',
    keys: [...engine.keys],
    keyPage: engine.keyPage,
    purpose: engine.cost ? engine.cost.charAt(0).toUpperCase() + engine.cost.slice(1) : '',
  }));
}

/**
 * Every key golaam-next uses and whether it is set, in the page's row shape:
 * {id, label, group, purpose, keys: [{name, set}], connected, keyPage}.
 * Names only: a value never leaves the server. `extra` rows (the picture
 * engines' own, later) join after the chat vendors.
 */
export function keyRows(env = process.env, extra = []) {
  const chat = CHAT_KEYS.map(row => ({
    id: row.id,
    // The OpenCode provider it feeds (the status bar's health card).
    provider: row.provider,
    label: row.label,
    group: 'Chat models',
    purpose: row.freeTierNote ? `Note: ${row.freeTierNote}` : row.needsCredit ? 'Paid: needs credit on the account' : `Chat, default model ${row.model}`,
    keys: row.keys.map(name => ({ name, set: isSet(env, name) })),
    connected: row.keys.every(name => isSet(env, name)),
    keyPage: row.keyPage,
  }));
  const services = [...extra, ...SERVICE_KEYS].map(row => ({
    id: row.id,
    label: row.label,
    group: row.group,
    purpose: row.purpose,
    keys: row.keys.map(name => ({ name, set: isSet(env, name) })),
    connected: row.keys.every(name => isSet(env, name)),
    keyPage: row.keyPage,
  }));
  return [...chat, ...services];
}

/** Every variable Settings may write; anything else (PATH, tokens) is refused. */
export function writableKeyNames(extra = []) {
  return new Set([...CHAT_KEYS, ...SERVICE_KEYS, ...extra].flatMap(row => row.keys));
}

/**
 * Golaam's own model for a provider (its key row's), when the engine offers it; else null, and the engine's default
 * answers. One answer for the model menu (routes/lists.mjs) and the key check (routes/connection-check.mjs).
 */
export function golaamModel(provider, offered = null) {
  const model = CHAT_KEYS.find(row => row.provider === provider)?.model ?? null;
  return model && (!offered || offered.includes(model)) ? model : null;
}

/** Is this a chat vendor's key (OpenCode must restart to see it)? */
export function isChatKey(name) {
  return CHAT_KEYS.some(row => row.keys.includes(name));
}
