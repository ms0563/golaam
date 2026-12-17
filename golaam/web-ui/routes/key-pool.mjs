// ─────────────────────────────────────────────────────────────────────────────
// Several keys for one provider (board "Several keys, compared", OK'd
// 2026-10-08: A1, B1, C1, D1)
// ─────────────────────────────────────────────────────────────────────────────
// A provider connected by one key name (NVIDIA_API_KEY) can have more keys:
// NVIDIA_API_KEY_2 … _8, in golaam-next's own .env like key 1, each with an
// optional name (<home>/key-names.json: {"NVIDIA_API_KEY_2": "work"}).
//
// The one place that decides which key a chat uses (the engine plugin
// golaam/plugins/keys.mjs asks before each request; both screens read it):
// - C1, fill first (Hermes' default): key 1 until it rests, then the next.
// - A1, a key that fails rests and the next key answers the same model, before
//   any fallback card (OpenClaw: rotating keys is not switching the model).
// - A key rests by the fallback's own rule (fallback.mjs restUntil); the
//   provider rests only when every key does.
// - B1: which key a chat last used, so the answer can say "· work key" when
//   it was not the first.
// Only for providers whose library was measured to take a key per request
// (golaam/keys/key-headers.mjs); sign-ins are not keys (D1).
// ─────────────────────────────────────────────────────────────────────────────
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { restUntil } from './fallback.mjs';
import { keyHeader, takesKeyPerRequest } from '../../keys/key-headers.mjs';

export const MAX_KEYS = 8;
/** Key n's name: key 1 is the provider's own name, the rest add _2 … _8. */
export const keyEnvName = (base, n) => (n === 1 ? base : `${base}_${n}`);
/** "NVIDIA_API_KEY_3" -> {base: "NVIDIA_API_KEY", n: 3}; key 1 is any name without a number. */
export function splitKeyEnvName(name) {
  const m = /^(.+)_([2-8])$/.exec(String(name ?? ''));
  return m ? { base: m[1], n: Number(m[2]) } : { base: String(name ?? ''), n: 1 };
}
const cleanLabel = label => String(label ?? '').replace(/[\r\n\t]/g, ' ').trim().slice(0, 24);

/**
 * `keyOf(provider, model)` -> {name, npm} | null: the provider's one key name and
 * the model's library (null for sign-ins, several-value providers, unknown ones).
 */
export function createKeyPool({ home, env = process.env, keyOf, now = () => Date.now() }) {
  const namesFile = path.join(home, 'key-names.json');
  const rest = new Map(); // env name -> { until, strikes, reason }
  const chats = new Map(); // sessionID -> { provider, env, label, first }
  const messages = new Map(); // the user message a request answers -> the same (the terminal's line under an answer)

  const readNames = () => {
    try {
      const data = JSON.parse(fs.readFileSync(namesFile, 'utf8'));
      return data && typeof data === 'object' && !Array.isArray(data) ? data : {};
    } catch {
      return {};
    }
  };
  const labelOf = (name, n) => cleanLabel(readNames()[name]) || `key ${n}`;
  const resting = name => (rest.get(name)?.until ?? 0) > now();

  /** The keys there are for `base`, in order: [{env, n, label}]. */
  function present(base) {
    const out = [];
    for (let n = 1; n <= MAX_KEYS; n++) {
      const name = keyEnvName(base, n);
      if (String(env[name] ?? '').trim()) out.push({ env: name, n, label: labelOf(name, n) });
    }
    return out;
  }

  const view = k => {
    const r = rest.get(k.env);
    const value = String(env[k.env] ?? '').trim();
    return { env: k.env, n: k.n, label: k.label, last4: value.slice(-4), ...(r && r.until > now() ? { restingUntil: r.until, reason: r.reason } : {}) };
  };

  /** Every key of a provider for the screens: [{env, n, label, last4, restingUntil?, reason?}]. */
  async function keys(provider) {
    const info = await keyOf(provider).catch(() => null);
    return info?.name ? present(info.name).map(view) : [];
  }

  /** The key a request of this chat goes with: {header, env, label, first}, or null (the engine's own key). */
  async function pick(provider, model, sessionID, messageID) {
    const info = await keyOf(provider, model).catch(() => null);
    const list = info?.name && takesKeyPerRequest(info.npm) ? present(info.name) : [];
    const chosen = list.length > 1 ? list.find(k => !resting(k.env)) : null;
    if (!chosen) {
      if (sessionID) chats.delete(sessionID);
      if (messageID) messages.delete(messageID);
      return null;
    }
    const used = { provider, env: chosen.env, label: chosen.label, first: chosen === list[0] };
    if (messageID) {
      messages.delete(messageID);
      messages.set(messageID, used);
      if (messages.size > 2000) messages.delete(messages.keys().next().value);
    }
    if (sessionID) {
      chats.delete(sessionID);
      chats.set(sessionID, used);
      if (chats.size > 500) chats.delete(chats.keys().next().value);
    }
    return { header: keyHeader(info.npm, String(env[chosen.env]).trim()), env: chosen.env, label: chosen.label, first: used.first };
  }

  /**
   * A chat's request failed (`cls`: fallback.mjs classify): its key rests and the
   * next free key is named. null when the provider has one key (nothing to rotate).
   */
  async function failed(provider, model, sessionID, cls) {
    const info = await keyOf(provider, model).catch(() => null);
    const list = info?.name && takesKeyPerRequest(info.npm) ? present(info.name) : [];
    if (list.length < 2) return null;
    const usedEnv = chats.get(sessionID)?.provider === provider ? chats.get(sessionID).env : null;
    const failedKey = list.find(k => k.env === usedEnv) ?? list.find(k => !resting(k.env)) ?? list[0];
    const strikes = (rest.get(failedKey.env)?.strikes ?? 0) + 1;
    const until = restUntil(cls, strikes, now());
    rest.set(failedKey.env, { until, strikes, reason: cls.kind });
    const next = list.find(k => !resting(k.env)) ?? null;
    return {
      rested: { env: failedKey.env, label: failedKey.label, until },
      next: next ? { env: next.env, label: next.label } : null,
      readyAt: next ? null : Math.min(...list.map(k => rest.get(k.env)?.until ?? now())),
      count: list.length,
    };
  }

  /** Which key this chat last used: {provider, env, label, first}, or null. */
  const usedBy = sessionID => chats.get(sessionID) ?? null;
  /** Which key answered this user message: {provider, env, label, first}, or null. */
  const usedFor = messageID => messages.get(messageID) ?? null;

  /** "Retry": every key of the provider may answer again. */
  async function clear(provider) {
    const info = await keyOf(provider).catch(() => null);
    for (const k of info?.name ? present(info.name) : []) rest.delete(k.env);
  }

  /** Name a key ("work"); an empty name goes back to "key n". */
  function name(envName, label) {
    const names = readNames();
    const clean = cleanLabel(label);
    if (clean) names[envName] = clean;
    else delete names[envName];
    fs.mkdirSync(home, { recursive: true });
    const tmp = `${namesFile}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(names, null, 2), 'utf8');
    fs.renameSync(tmp, namesFile);
    return clean || null;
  }

  /** A key removed (its rest and name go too) or replaced (`keepName`: only its rest goes). */
  function forget(envName, { keepName = false } = {}) {
    rest.delete(envName);
    if (keepName) return;
    const names = readNames();
    if (envName in names) name(envName, '');
  }

  /** A provider removed whole (Settings' Remove all): its keys 2 … 8 go with key 1. Returns their names. */
  function extraNames(base) {
    return present(base).filter(k => k.n > 1).map(k => k.env);
  }

  return { keys, pick, failed, usedBy, usedFor, clear, name, forget, present, extraNames };
}

/**
 * The routes. POST /api/keys/pick {provider, model, sessionID}: the engine
 * plugin's question, answered only with the engine's secret
 * (x-golaam-engine-key), never with the page's token; server.js serves it
 * before the token gate. Behind the page's token: GET /api/keys/pool?provider=
 * (the keys, never a key itself), POST /api/keys/pool/add {provider, value,
 * label?}, /name {env, label}, /remove {env} (later keys move up, so key 1 is
 * always there: the engine lists a provider by it; key 1 changing restarts the
 * engine, as a key saved in Settings does).
 */
export function createKeyPoolRoutes({ pool, readJson, secret, keyOf, keyStore, env = process.env, checkValue = () => null, restartEngine = async () => {} }) {
  const json = (res, status, body) => { res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(body)); };
  const secretOk = given => {
    const a = Buffer.from(String(given ?? ''));
    const b = Buffer.from(String(secret ?? ''));
    return b.length > 0 && a.length === b.length && crypto.timingSafeEqual(a, b);
  };
  // Only where another key can be handed over (a measured library): elsewhere a second key would never be used.
  const baseOf = async provider => {
    const info = await keyOf(String(provider ?? '')).catch(() => null);
    return info?.name && takesKeyPerRequest(info.npm) ? info.name : null;
  };

  return {
    /** The engine's own route: served before the page's token is checked. */
    async handlePick(req, res, url) {
      if (url.pathname !== '/api/keys/pick') return false;
      if (req.method !== 'POST' || !secretOk(req.headers['x-golaam-engine-key'])) return json(res, 401, { ok: false }), true;
      const body = await readJson(req).catch(() => ({}));
      const picked = await pool.pick(String(body.provider ?? ''), String(body.model ?? ''), typeof body.sessionID === 'string' ? body.sessionID : '', typeof body.messageID === 'string' ? body.messageID : '').catch(() => null);
      return json(res, 200, { ok: true, header: picked?.header ?? null }), true;
    },

    async handle(req, res, url) {
      if (!url.pathname.startsWith('/api/keys/pool')) return false;
      // B1 in the terminal: the key that answered a message, when it was not the first ({key: "work"} or {key: null}).
      if (req.method === 'GET' && url.pathname === '/api/keys/pool/used') {
        const used = pool.usedFor(url.searchParams.get('message') ?? '');
        return json(res, 200, { ok: true, key: used && !used.first ? used.label : null }), true;
      }
      if (req.method === 'GET' && url.pathname === '/api/keys/pool') {
        const provider = url.searchParams.get('provider') ?? '';
        return json(res, 200, { ok: true, provider, canHaveMore: Boolean(await baseOf(provider)), keys: await pool.keys(provider) }), true;
      }
      if (req.method !== 'POST') return false;
      const body = await readJson(req).catch(() => ({}));
      const action = url.pathname.slice('/api/keys/pool/'.length);
      try {
        if (action === 'add') {
          const base = await baseOf(body.provider);
          if (!base) return json(res, 400, { ok: false, error: 'This provider takes one key only.' }), true;
          const value = String(body.value ?? '').trim();
          const problem = checkValue(value);
          if (problem) return json(res, 400, { ok: false, error: problem }), true;
          const have = pool.present(base);
          if (have.some(k => String(env[k.env]).trim() === value)) return json(res, 400, { ok: false, error: 'That key is saved already.' }), true;
          if (have.length >= MAX_KEYS) return json(res, 400, { ok: false, error: `${MAX_KEYS} keys at most.` }), true;
          const n = Array.from({ length: MAX_KEYS }, (_, i) => i + 1).find(i => !have.some(k => k.n === i));
          const name = keyEnvName(base, n);
          await keyStore.set(name, value);
          env[name] = value;
          if (body.label) pool.name(name, body.label);
          // Key 1 is the engine's own: it reads it at start.
          if (n === 1) await restartEngine().catch(() => {});
          return json(res, 200, { ok: true, env: name, keys: await pool.keys(String(body.provider)) }), true;
        }
        const { base, n } = splitKeyEnvName(body.env);
        const list = pool.present(base);
        if (!list.some(k => k.env === body.env)) return json(res, 400, { ok: false, error: 'No such key.' }), true;
        const provider = String(body.provider ?? '');
        if (action === 'name') {
          pool.name(body.env, body.label);
          return json(res, 200, { ok: true, keys: await pool.keys(provider) }), true;
        }
        if (action === 'replace') {
          const value = String(body.value ?? '').trim();
          const problem = checkValue(value);
          if (problem) return json(res, 400, { ok: false, error: problem }), true;
          await keyStore.set(body.env, value);
          env[body.env] = value;
          pool.forget(body.env, { keepName: true });
          if (n === 1) await restartEngine().catch(() => {});
          return json(res, 200, { ok: true, keys: await pool.keys(provider) }), true;
        }
        if (action === 'remove') {
          // Later keys move up one place, names with them: key 1 stays.
          const names = list.map(k => ({ env: k.env, value: String(env[k.env]).trim(), label: k.label.startsWith('key ') ? '' : k.label })).filter(k => k.env !== body.env);
          for (const k of list) {
            pool.forget(k.env);
            await keyStore.remove(k.env);
            delete env[k.env];
          }
          for (const [i, k] of names.entries()) {
            const name = keyEnvName(base, i + 1);
            await keyStore.set(name, k.value);
            env[name] = k.value;
            if (k.label) pool.name(name, k.label);
          }
          if (n === 1) await restartEngine().catch(() => {});
          return json(res, 200, { ok: true, keys: await pool.keys(provider) }), true;
        }
      } catch (err) {
        return json(res, 500, { ok: false, error: String(err?.message ?? err) }), true;
      }
      return false;
    },
  };
}
