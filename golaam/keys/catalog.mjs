// ─────────────────────────────────────────────────────────────────────────────
// Every provider Golaam's engine knows, for Settings > Add a provider
// ─────────────────────────────────────────────────────────────────────────────
// Golaam runs on OpenCode's engine, which knows every provider in its catalogue
// (models.dev: 226 providers, 8,390 models, measured 2026-10-06). The old
// Golaam's Settings could only offer its own nine key rows; this lists them all
// (board "golaam-next: every provider", OK'd 2026-10-06), in the shape the key
// rows already have, so the same form saves a key to the same .env.
//
// From OpenCode's GET /provider ({ all, connected }). Its entries can carry a
// provider's key (`key`) and options: nothing here passes either on.
// Pure: tested in catalog.test.mjs.
// ─────────────────────────────────────────────────────────────────────────────

/** OpenCode's own paid services (their free tier refuses Golaam) and providers Golaam has rows of its own for. */
const HIDDEN = new Set(['opencode', 'opencode-go', 'claude-plan', 'chatgpt-web', 'ollama']);

/** The top of the list, in this order (OpenCode's own "Popular", plus the ones Golaam users reach for). */
export const POPULAR = ['openai', 'anthropic', 'google', 'openrouter', 'github-copilot', 'deepseek', 'mistral', 'xai', 'nvidia'];

/** Providers connected by an account under Accounts, and whether they also take a key. */
const ACCOUNTS = { 'github-copilot': { account: 'copilot', keyToo: false }, openai: { account: 'chatgpt-plan', keyToo: true } };

/**
 * A name Settings may write to .env: a variable's shape, and never one that
 * runs the computer, the runtime, the engine or Golaam itself. A second lock:
 * only names the catalogue lists for a provider are asked for at all.
 */
const NEVER = /^(PATH|PATHEXT|HOME|USERPROFILE|APPDATA|LOCALAPPDATA|TEMP|TMP|SHELL|COMSPEC|SYSTEMROOT|WINDIR|NODE_.*|BUN_.*|NPM_.*|OPENCODE_.*|GOLAAM_.*|XDG_.*|HTTPS?_PROXY|NO_PROXY|SSL_.*|LD_.*|DYLD_.*|PORT)$/;
export function isSafeKeyName(name) {
  return typeof name === 'string' && /^[A-Z0-9][A-Z0-9_]{1,63}$/.test(name) && !NEVER.test(name);
}

const listed = data => (Array.isArray(data?.all) ? data.all : []).filter(p => p && typeof p.id === 'string' && !HIDDEN.has(p.id));

/** The names a provider is connected by: its suggested row's (Golaam measured those), else the catalogue's safe ones. */
export function keysFor(provider) {
  if (provider.suggested) return [...provider.suggested.keys];
  return (Array.isArray(provider.env) ? provider.env : []).filter(isSafeKeyName);
}

/** Every name the page may write for a catalogue provider. */
export function catalogKeyNames(data) {
  return new Set(listed(data).flatMap(p => keysFor(p)));
}

/**
 * The list: [{id, name, models, how, account?, keys: [{name, set}], connected,
 * connectedBy, popular, suggested?, keyPage?}], popular first, then A to Z.
 * `how`: 'key' (one), 'settings' (two or more), 'account' (a sign-in only).
 * `connectedBy`: OpenCode's source ('env' = a key in the environment, 'api' =
 * kept by the engine: a sign-in or the terminal's /connect).
 * `custom`: the user's own OpenAI-compatible providers (listed as rows already).
 * `suggested`: Golaam's own key rows ({id, provider, keys, keyPage}).
 * `docs`: {id: url} from the engine's own catalogue file (models.dev's "doc"),
 * which its provider list leaves out; only a web address is kept.
 */
export function catalogEntries(data, env = {}, { custom = [], suggested = [], docs = {} } = {}) {
  const connected = new Set(Array.isArray(data?.connected) ? data.connected : []);
  const hiddenCustom = new Set(custom);
  const isSet = name => Boolean(String(env[name] ?? '').trim());
  const entries = listed(data).filter(p => !hiddenCustom.has(p.id)).map(p => {
    const row = suggested.find(r => r.provider === p.id);
    const account = ACCOUNTS[p.id];
    const names = account && !account.keyToo ? [] : keysFor({ env: p.env, suggested: row });
    const on = connected.has(p.id);
    return {
      id: p.id,
      name: String(p.name ?? p.id),
      // As the picker will show them: the engine leaves deprecated and alpha models out (provider.ts).
      models: Object.values(p.models ?? {}).filter(m => m?.status !== 'deprecated' && m?.status !== 'alpha').length,
      how: names.length === 0 ? 'account' : names.length > 1 ? 'settings' : 'key',
      ...(account ? { account: account.account } : {}),
      keys: names.map(name => ({ name, set: isSet(name) })),
      connected: on,
      connectedBy: on ? (p.source === 'api' ? 'api' : p.source === 'env' ? 'env' : String(p.source ?? 'env')) : null,
      popular: POPULAR.includes(p.id),
      ...(row ? { suggested: row.id, ...(row.keyPage ? { keyPage: row.keyPage } : {}) } : {}),
      ...(/^https:\/\/\S+$/.test(String(docs[p.id] ?? '')) ? { doc: docs[p.id] } : {}),
    };
  });
  const rank = e => (e.popular ? POPULAR.indexOf(e.id) : POPULAR.length);
  return entries.sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }));
}

/**
 * The connected ones as Settings rows, in the key rows' shape, for those with
 * no suggested row of their own (that row shows them already). One connected in
 * the engine (a sign-in, or the terminal's /connect) is removed by signing out.
 */
export function catalogRows(entries, { suggestedProviders = [] } = {}) {
  return entries
    .filter(e => e.connected && !e.account && !suggestedProviders.includes(e.id))
    .map(e => ({
      id: `catalog:${e.id}`,
      provider: e.id,
      label: e.name,
      group: 'Chat models',
      purpose: e.connectedBy === 'api' ? `${e.models} models · connected in Golaam’s engine (the terminal, or a sign-in)` : `${e.models} models · added from the list`,
      keys: e.keys,
      connected: true,
      catalog: true,
      ...(e.connectedBy === 'api' ? { signOut: true } : {}),
    }));
}
