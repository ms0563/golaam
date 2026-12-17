// ─────────────────────────────────────────────────────────────────────────────
// Where Golaam is working: online or on this computer, and whether it can work
// ─────────────────────────────────────────────────────────────────────────────
// Board "Where Golaam is working" v2 (the user's OK 2026-12-15:
// https://claude.ai/artifact/DNagVRMRfvEg8Hn2sN24wT). The Connections button and
// the terminal's bar say Online, On this computer, or Offline (Golaam thinks
// online and there is no internet).
//
// Where comes from the AI picked: Ollama on this computer (or any AI whose
// address is this computer) is "on this computer", every other one "online".
// Whether it can work: a knock on the picked AI's own address (a connection
// opened and closed, no words sent, no other company told). Offline only after
// two knocks in a row fail, never before the first one: a hiccup never shows.
// An AI whose address Golaam does not know is never called offline.
// ─────────────────────────────────────────────────────────────────────────────
import net from 'node:net';

/** How soon to knock again: while it works, and while it does not. */
export const KNOCK_EVERY_MS = 30_000;
export const KNOCK_AGAIN_MS = 10_000;
/** Failed knocks in a row before "offline". */
export const FAILS_TO_OFFLINE = 2;
const KNOCK_TIMEOUT_MS = 5_000;

/**
 * The address an SDK uses when the catalogue gives none (OpenCode's catalogue
 * leaves the big vendors' blank: their libraries know it), and Golaam's own
 * providers. Anything else unknown: never called offline.
 */
const LIBRARY_HOSTS = {
  '@ai-sdk/openai': 'api.openai.com',
  '@ai-sdk/anthropic': 'api.anthropic.com',
  '@ai-sdk/google': 'generativelanguage.googleapis.com',
  '@ai-sdk/groq': 'api.groq.com',
  '@ai-sdk/mistral': 'api.mistral.ai',
  '@ai-sdk/xai': 'api.x.ai',
  '@ai-sdk/cohere': 'api.cohere.com',
  '@ai-sdk/perplexity': 'api.perplexity.ai',
  '@ai-sdk/togetherai': 'api.together.xyz',
  '@ai-sdk/deepinfra': 'api.deepinfra.com',
  '@ai-sdk/cerebras': 'api.cerebras.ai',
};
const OWN_HOSTS = { 'chatgpt-web': 'chatgpt.com', 'claude-plan': 'api.anthropic.com' };
const LOCAL_PROVIDERS = new Set(['ollama', 'local']);

/** "https://x.y:8443/v1" -> { host: 'x.y', port: 8443 }; null when not an address. */
export function addressOf(url) {
  try {
    const u = new URL(url);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
    return { host: u.hostname.replace(/^\[|\]$/g, ''), port: Number(u.port) || (u.protocol === 'https:' ? 443 : 80) };
  } catch {
    return null;
  }
}

/** This computer's own names. */
export function isThisComputer(host) {
  const h = String(host ?? '').toLowerCase();
  return h === 'localhost' || h === '::1' || h.endsWith('.localhost') || /^127\./.test(h) || h === '0.0.0.0';
}

/**
 * The address one provider answers at: a provider you added (its base URL), the
 * catalogue's (the model's, else the provider's), the library's own, Golaam's own; or null.
 */
export function providerAddress(provider, model, { catalog = null, custom = {}, ollamaBase = '' } = {}) {
  if (!provider) return null;
  if (LOCAL_PROVIDERS.has(provider)) return addressOf(ollamaBase || 'http://127.0.0.1:11434');
  if (custom?.[provider]?.baseUrl) return addressOf(custom[provider].baseUrl);
  const p = (Array.isArray(catalog?.all) ? catalog.all : []).find(x => x?.id === provider);
  const m = p ? (model && p.models?.[model]) || Object.values(p.models ?? {})[0] : null;
  const url = m?.api?.url || p?.api || '';
  if (url) return addressOf(url);
  const host = LIBRARY_HOSTS[m?.api?.npm ?? p?.npm ?? ''] ?? OWN_HOSTS[provider];
  return host ? { host, port: 443 } : null;
}

/**
 * Where Golaam works with this pick, and the address to knock to know whether
 * the internet is there: the picked AI's own when it is online; when it is on
 * this computer, another AI you connected (only to say what waits for the internet).
 */
export function reachTarget(provider, model, { catalog = null, custom = {}, ollamaBase = '' } = {}) {
  const own = providerAddress(provider, model, { catalog, custom, ollamaBase });
  if (own && isThisComputer(own.host)) {
    const connected = (Array.isArray(catalog?.connected) ? catalog.connected : []).filter(id => id !== provider && !LOCAL_PROVIDERS.has(id));
    for (const id of connected) {
      const other = providerAddress(id, '', { catalog, custom, ollamaBase });
      if (other && !isThisComputer(other.host)) return { where: 'local', knock: other };
    }
    return { where: 'local', knock: null };
  }
  return { where: 'online', knock: own };
}

/** A connection opened and closed: true when it opened in time. No words are sent. */
export function tcpKnock({ host, port }, timeoutMs = KNOCK_TIMEOUT_MS) {
  return new Promise(resolve => {
    const socket = net.connect({ host, port });
    const done = ok => { socket.destroy(); resolve(ok); };
    socket.setTimeout(timeoutMs, () => done(false));
    socket.once('connect', () => done(true));
    socket.once('error', () => done(false));
  });
}

/**
 * The knocks, one record per address: { state: unknown|online|offline, fails, at }.
 * `status(target, { force })` knocks when the last knock is old (30 s while it
 * works, 10 s while it does not) or when forced (Check now), and answers
 * { where, internet, retryMs }: internet is 'unknown' until it is known.
 */
export function createReach({ knock = tcpKnock, now = () => Date.now() } = {}) {
  const seen = new Map();
  const inFlight = new Map();

  async function knockOnce(key, address) {
    const was = seen.get(key) ?? { state: 'unknown', fails: 0, at: 0 };
    const ok = await knock(address).catch(() => false);
    const fails = ok ? 0 : was.fails + 1;
    const state = ok ? 'online' : fails >= FAILS_TO_OFFLINE ? 'offline' : was.state;
    const next = { state, fails, at: now() };
    seen.set(key, next);
    return next;
  }

  async function status(target, { force = false } = {}) {
    if (!target?.knock) return { where: target?.where ?? 'online', internet: 'unknown', retryMs: KNOCK_EVERY_MS };
    const key = `${target.knock.host}:${target.knock.port}`;
    let rec = seen.get(key);
    const wait = rec && rec.fails === 0 ? KNOCK_EVERY_MS : KNOCK_AGAIN_MS;
    if (force || !rec || now() - rec.at >= wait) {
      if (!inFlight.has(key)) inFlight.set(key, knockOnce(key, target.knock).finally(() => inFlight.delete(key)));
      rec = await inFlight.get(key);
    }
    return { where: target.where, internet: rec.state, retryMs: rec.fails === 0 ? KNOCK_EVERY_MS : KNOCK_AGAIN_MS };
  }

  return { status };
}
