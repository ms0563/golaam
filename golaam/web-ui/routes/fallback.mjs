// ─────────────────────────────────────────────────────────────────────────────
// When a model fails: ask, or switch to a backup the user chose
// ─────────────────────────────────────────────────────────────────────────────
// Board "golaam-next: when a model fails" (OK'd 2026-10-03). Three layers:
//
//   OpenCode's own retries   a hiccup (429, 5xx, network) is retried by OpenCode
//                            itself, up to 5 times (session/retry.ts); nothing
//                            here repeats that.
//   the old Golaam's rule    a model that still fails is NEVER swapped without a
//                            word: with no backups, the chat's card asks (try
//                            again, another model, another provider, stop).
//   Hermes' backups          (fallback-providers, MIT) when the user lists backup
//                            models, the failed message goes to the first that
//                            is not benched, for that ONE message, said in a line;
//                            the user's pick is back with the next message. A
//                            rate-limited model is benched until its declared
//                            reset, else 60 s doubling to 4 h, and skipped
//                            meanwhile when a backup exists.
//
// A switch happens only when the failed attempt did nothing yet (no words, no
// steps): the message is taken back (OpenCode's revert) and sent again, so the
// conversation never holds it twice; a command that already ran cannot be
// undone, so a half-done turn reports its error as before. Where nobody can
// answer (the phone, a task, a group room, a handoff), backups are used and
// otherwise the turn stops with its reason; it never waits on a question.
// ─────────────────────────────────────────────────────────────────────────────

import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';

/**
 * How long one sits out when its provider said nothing about when (board
 * "Fallback, compared", rule 8): busy 60 s doubling to 4 h (Hermes); down or
 * unreachable 30 s, and a refused key or no credit the whole provider for a day
 * (the old terminal's providerFallback.ts COOLDOWN_MS). A declared reset wins.
 */
const BENCH_FIRST_MS = 60_000;
const BENCH_MAX_MS = 4 * 3_600_000;
const BENCH_TRANSIENT_MS = 30_000;
const BENCH_PROVIDER_MS = 24 * 3_600_000;
/** How long a model its provider refused stays out of the pickers (it may be allowed later). */
const REFUSED_MS = 7 * 24 * 3_600_000;
/** OpenCode's retries (session/retry.ts RETRY_MAX_RETRIES). */
const OPENCODE_RETRIES = 5;

const text = v => (typeof v === 'string' ? v : '');

/**
 * What went wrong, from OpenCode's error ({name, data: {message, statusCode,
 * responseHeaders, responseBody}}): a kind, the status, and when the provider
 * said it reopens (ms), if it did.
 */
export function classify(errorData, now = Date.now()) {
  const name = text(errorData?.name);
  const data = errorData?.data ?? {};
  const status = typeof data.statusCode === 'number' ? data.statusCode : null;
  const words = `${text(data.message)} ${text(data.responseBody)}`.toLowerCase();
  // The words only: an error the engine passes on whole ("ProviderModelNotFoundError: … \n    at …") loses its class name and stack.
  const message = text(data.message).replace(/\n\s+at [\s\S]*$/, '').replace(/^[A-Z]\w*Error:\s*/, '').trim() || name || 'unknown error';
  if (name === 'MessageAbortedError') return { kind: 'aborted', status, message };
  if (name === 'ContextOverflowError' || /context (length|window)|too many tokens|maximum context/.test(words)) return { kind: 'overflow', status, message };
  const headers = data.responseHeaders ?? {};
  let resetAt = null;
  const ms = Number.parseFloat(headers['retry-after-ms'] ?? '');
  const s = Number.parseFloat(headers['retry-after'] ?? '');
  if (Number.isFinite(ms)) resetAt = now + ms;
  else if (Number.isFinite(s)) resetAt = now + s * 1000;
  else if (headers['retry-after'] && Number.isFinite(Date.parse(headers['retry-after']))) resetAt = Date.parse(headers['retry-after']);
  let kind = 'other';
  if (status === 402 || /insufficient|credit|quota|billing|payment|freeusagelimit|usage limit/.test(words)) kind = 'credit';
  else if (status === 429 || /rate.?limit|too many requests|resource.?exhausted/.test(words)) kind = 'rate';
  else if (status === 401 || status === 403 || /unauthori[sz]ed|invalid api key|invalid.*token|authentication|not signed in|signed out|api key is missing|missing api key|api key not valid/.test(words)) kind = 'auth';
  else if (/model_not_supported|model.*not (found|supported|available)|does not exist|unknown model|not supported/.test(words) || status === 404) kind = 'refused';
  // A model answered through a web page (ChatGPT Web) whose page stopped responding or
  // changed under it is a model that is not answering (the user, 2026-10-13).
  else if ((status !== null && status >= 500) || /overloaded|unavailable|internal (server )?error|bad gateway|did not respond|not responding|did not (expose|become ready)|\bdom\b/.test(words)) kind = 'down';
  else if (/fetch failed|econn|enotfound|eai_again|etimedout|socket|network|timed? ?out/.test(words)) kind = 'network';
  return { kind, status, message, resetAt };
}

/** Kinds another model can help with (an overflow or a stop cannot). */
export const canSwitch = kind => ['rate', 'credit', 'auth', 'refused', 'down', 'network'].includes(kind);

/** Why, in words (board 1): what the provider did, and whether it was already retried. */
export function causeText({ kind, status, message }, providerName, { keys = 1 } = {}) {
  const who = providerName || 'The provider';
  // Several keys, all tried (board "Several keys, compared"): "… (429) on both your keys."
  const code = `${status ? ` (${status})` : ''}${keys > 2 ? ` on all ${keys} of your keys` : keys === 2 ? ' on both your keys' : ''}`;
  const retried = `It tried ${OPENCODE_RETRIES} times over a minute.`;
  switch (kind) {
    case 'rate': return `${who} is limiting requests${code}. ${retried}`;
    case 'down': return `${who} is down or overloaded${code}. ${retried}`;
    case 'network': return `${who} could not be reached${code}. ${retried}`;
    case 'credit': return `${who} is out of credit or over its plan's limit${code}: ${message}`;
    case 'auth': return `${who} refused the sign-in or key${code}: ${message}`;
    case 'refused': {
      // "Not available for integrator …" (Copilot names the app it serves): in plain words, with what it does offer.
      const offered = /not available for integrator\b[^.]*\.\s*Available models:\s*\[([^\]]*)\]/i.exec(message);
      if (offered) return `${who} does not offer this model to apps like Golaam${code}. It offers: ${offered[1].trim().split(/\s+/).join(', ')}.`;
      return `${who} will not run this model${code}: ${message}`;
    }
    default: return message;
  }
}

/** "4:32 PM": when a benched model is back. */
const clock = at => new Date(at).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });

/**
 * The user's backups and the bench. `home`: <home>/fallback.json keeps the list.
 * The bench is in memory: a restart gives every model a fresh try.
 */
/**
 * Until when something that failed rests (rule 8): busy 60 s doubling to 4 h
 * (Hermes), down or unreachable 30 s, a refused key or no credit a day (old
 * Golaam); a reset time the provider declared wins. `strikes` counts this one.
 * One rule for a model, a provider and a key (routes/key-pool.mjs).
 */
export function restUntil(cls, strikes, at) {
  const wait = cls.kind === 'auth' || cls.kind === 'credit' ? BENCH_PROVIDER_MS
    : cls.kind === 'down' || cls.kind === 'network' ? BENCH_TRANSIENT_MS
      : Math.min(BENCH_FIRST_MS * 2 ** (Math.max(1, strikes) - 1), BENCH_MAX_MS);
  return cls.resetAt && cls.resetAt > at ? cls.resetAt : at + wait;
}

export function createFallback({ home, now = () => Date.now() }) {
  const file = path.join(home, 'fallback.json');
  const bench = new Map(); // "provider/model" -> { until, strikes, reason }
  const key = m => `${m.provider ?? ''}/${m.model ?? ''}`;

  function backups() {
    try {
      const list = JSON.parse(fs.readFileSync(file, 'utf8')).backups;
      return (Array.isArray(list) ? list : []).filter(b => typeof b?.provider === 'string' && typeof b?.model === 'string').map(b => ({ provider: b.provider, model: b.model }));
    } catch {
      return [];
    }
  }

  async function saveBackups(list) {
    const clean = [];
    for (const b of Array.isArray(list) ? list : []) {
      if (!/^[A-Za-z0-9._-]+$/.test(String(b?.provider ?? '')) || !String(b?.model ?? '').trim() || String(b.model).length > 200) continue;
      if (!clean.some(c => c.provider === b.provider && c.model === b.model)) clean.push({ provider: b.provider, model: String(b.model).trim() });
    }
    await fsp.mkdir(home, { recursive: true });
    const tmp = `${file}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
    await fsp.writeFile(tmp, JSON.stringify({ backups: clean.slice(0, 8) }, null, 2), 'utf8');
    await fsp.rename(tmp, file);
    return clean.slice(0, 8);
  }

  // A refused key or no credit is the provider's, not one model's: "<provider>/*".
  const providerKey = m => `${m.provider ?? ''}/*`;
  function benchModel(model, cls) {
    const whole = cls.kind === 'auth' || cls.kind === 'credit';
    const k = whole ? providerKey(model) : key(model);
    const strikes = (bench.get(k)?.strikes ?? 0) + 1;
    const until = restUntil(cls, strikes, now());
    bench.set(k, { until, strikes, reason: cls.kind });
    return until;
  }
  const benchedUntil = model => {
    const until = [bench.get(key(model)), bench.get(providerKey(model))].filter(b => b && b.until > now()).map(b => b.until);
    return until.length ? Math.max(...until) : null;
  };
  // Models a provider refused to run ("not supported", "not available"), kept in
  // <home>/refused-models.json so the pickers stop offering them, as the old
  // Golaam did for Copilot (copilotModels.ts markCopilotModelUnsupported): no
  // field in a model list predicts it. Forgotten after REFUSED_MS, on "Try
  // again", or when the model answers.
  const refusedFile = path.join(home, 'refused-models.json');
  const readRefused = () => {
    try {
      const data = JSON.parse(fs.readFileSync(refusedFile, 'utf8'));
      return data && typeof data === 'object' && !Array.isArray(data) ? data : {};
    } catch {
      return {};
    }
  };
  const writeRefused = data => {
    try {
      fs.mkdirSync(home, { recursive: true });
      const tmp = `${refusedFile}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
      fs.renameSync(tmp, refusedFile);
    } catch { /* a model offered again is the worst outcome */ }
  };
  // Read once: this server is the only writer, and the pickers ask per model.
  let refused = readRefused();
  function refuse(model) {
    refused = Object.fromEntries(Object.entries(refused).filter(([, until]) => until > now()));
    refused[key(model)] = now() + REFUSED_MS;
    writeRefused(refused);
  }
  const isRefused = model => (refused[key(model)] ?? 0) > now();
  const clear = model => {
    bench.delete(key(model));
    bench.delete(providerKey(model));
    if (key(model) in refused) {
      delete refused[key(model)];
      writeRefused(refused);
    }
  };

  return { file, backups, saveBackups, benchModel, benchedUntil, clear, key, refuse, isRefused };
}

/**
 * One message, with fallback. `args` is engine.runTurn's; `send` the page's
 * stream (or nothing). `ask(info)` asks the user and resolves with a choice
 * ({kind: retry | model | switch | cancel, provider?, model?}), or is absent
 * where nobody can answer. `names(providerId)` gives a provider's name.
 * Resolves with the last attempt's turn, plus `{backup, provider, model}`.
 */
export async function runWithFallback({ engine, args, fallback, send = () => {}, ask = null, names = id => id, choices = async () => ({ providers: [] }), pool = null }) {
  const pick = { provider: args.provider, model: args.model };
  const tried = new Set();
  let current = pick;
  let turn = null;
  let switched = false;

  // The fallbacks are for work nobody can be asked about (the phone, a task, a
  // bot): where someone can answer, Golaam never switches by itself; the card
  // asks (the old Golaam's rule; the user, board "Fallback, compared", A2).
  const nextBackup = () => (ask ? undefined : fallback.backups().find(b => !tried.has(fallback.key(b)) && fallback.key(b) !== fallback.key(current) && !fallback.benchedUntil(b)));
  const nameOf = async id => (await names(id)) || id;
  // A benched pick with a fallback at hand goes straight to it (Hermes: reset-aware), nobody being there to ask.
  const benched = pick.provider && fallback.benchedUntil(pick);
  if (benched && nextBackup()) {
    const b = nextBackup();
    send('switched', { text: `${await nameOf(pick.provider)} is skipped until ${clock(benched)}, so ${await nameOf(b.provider)} · ${b.model} answers this one. ${await nameOf(pick.provider)} again after that.` });
    tried.add(fallback.key(pick));
    current = b;
    switched = true;
  }

  for (let attempts = 0; attempts < 8; attempts++) {
    tried.add(fallback.key(current));
    // Held back while it is unknown whether another model will answer instead.
    const held = [];
    let produced = false;
    const attemptSend = (name, data) => {
      if (name === 'error') { held.push(data); return; }
      if (name === 'assistant_delta' || name === 'assistant_text' || name === 'tool_call') produced = true;
      send(name, data);
    };
    turn = await engine.runTurn({ ...args, provider: current.provider, model: current.model, send: attemptSend });
    const flush = () => { for (const e of held) send('error', e); };
    if (!turn.isError) {
      if (current.provider) fallback.clear(current);
      // B1: the answer names the key when it was not the first ("· work key").
      const used = pool?.usedBy(turn.sessionID);
      const key = used && !used.first && used.provider === current.provider ? used.label : undefined;
      return { ...turn, backup: switched, provider: current.provider, model: turn.model ?? current.model, ...(key ? { key } : {}) };
    }
    // An error the engine raised itself ("Model not found: x", a typed id it does not know) comes as text only.
    // An error the engine raised itself ("Model not found: x", a typed id it does not know) fails the request
    // with a bare 500; its reason comes as the error event held above, so that is what is read.
    let cls = classify(turn.errorData ?? (turn.error ? { name: 'UnknownError', data: { message: String(turn.error) } } : undefined));
    const said = held.map(e => String(e?.message ?? '')).filter(Boolean).join(' ');
    if (cls.kind === 'other' && said) cls = classify({ name: 'UnknownError', data: { message: said } });
    // The provider itself said no to this model (an answer with a status, not a
    // local "model not found"): the pickers stop offering it.
    if (cls.kind === 'refused' && cls.status !== null && current.provider && current.model) fallback.refuse?.(current);
    if (!canSwitch(cls.kind) || produced) { flush(); return { ...turn, backup: switched, provider: current.provider }; }
    const providerName = (current.provider && (await nameOf(current.provider))) || 'The model';

    // Take the failed message back before sending it again (OpenCode cleans it up at the next send).
    const takeBack = async () => {
      let id = turn.userMessageID;
      if (!id && turn.sessionID) {
        const msgs = await engine.request(`/session/${turn.sessionID}/message`, { directory: args.cwd }).catch(() => []);
        id = [...(Array.isArray(msgs) ? msgs : [])].reverse().find(m => m.info?.role === 'user')?.info?.id ?? null;
      }
      if (id) await engine.request(`/session/${turn.sessionID}/revert`, { method: 'POST', body: { messageID: id }, directory: args.cwd }).catch(() => {});
      // The next attempt continues the same session, not a new one.
      args = { ...args, resume: undefined };
    };

    // Another key of this provider answers the same model first, by itself: it is
    // still the model picked (board "Several keys, compared", A1; OpenClaw).
    const keys = pool && current.provider && KEY_ROTATES.has(cls.kind) ? await pool.failed(current.provider, current.model, turn.sessionID, cls).catch(() => null) : null;
    if (keys?.next) {
      await takeBack();
      continue;
    }
    // Every key out: the provider rests until the first key is back.
    const until = current.provider ? fallback.benchModel(current, keys?.readyAt ? { ...cls, resetAt: keys.readyAt } : cls) : null;
    const cause = causeText(cls, providerName, { keys: keys?.count ?? 1 });

    const b = nextBackup();
    if (b) {
      await takeBack();
      send('switched', { text: `${cause.replace(/ It tried .*$/, '').replace(/[.:]\s*$/, '')}, so ${await nameOf(b.provider)} · ${b.model} answers this one. ${providerName} again from your next message${until && cls.kind === 'rate' ? `; it is skipped until ${clock(until)}` : ''}.` });
      current = b;
      switched = true;
      continue;
    }
    if (!ask) {
      // Nobody to ask and no fallback: it stops, and says what would answer (the old Golaam's notice).
      const best = (await choices(current).catch(() => ({ providers: [] }))).providers?.[0];
      const next = best ? `\nBest next: ${best.label} · ${best.model} (pick it, or list it in Settings › Accounts & models › Fallbacks).` : '';
      for (const e of held) send('error', next ? { ...e, message: `${e.message ?? ''}${next}` } : e);
      return { ...turn, error: `${turn.error ?? cause}${next}`, backup: switched, provider: current.provider };
    }
    const options = await choices(current).catch(() => ({ providers: [] }));
    // refresh: the card again after a provider or key was added from it (board rule 5).
    const asking = current;
    const choice = await ask({ currentProviderName: providerName, failedLabel: `${providerName} · ${current.model ?? turn.model ?? ''}`.replace(/ · $/, ''), cause, currentProvider: current.provider, currentModel: current.model, ...options, refresh: () => choices(asking) });
    if (!choice || choice.kind === 'cancel') { flush(); return { ...turn, backup: switched, provider: current.provider, stopped: true }; }
    await takeBack();
    if (choice.kind === 'retry') { fallback.clear(current); await pool?.clear(current.provider); continue; }
    if (choice.kind === 'model') { current = { provider: current.provider, model: choice.model }; continue; }
    if (choice.kind === 'switch') { current = { provider: choice.provider, model: choice.model }; continue; }
    flush();
    return { ...turn, backup: switched, provider: current.provider };
  }
  return { ...turn, backup: switched, provider: current.provider };
}

/** What another key can help with: a busy, spent, refused or unreachable key (not a model the provider refuses). */
export const KEY_ROTATES = new Set(['rate', 'credit', 'auth', 'down', 'network']);

/** A model id as one may be typed on the card (the old card's "Type a model id…"). */
export const isModelId = id => typeof id === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:/@+-]{0,199}$/.test(id);

/**
 * The old terminal's order (providerFallback.ts CAPABILITY_ORDER): what is paid
 * for first (the least likely to be what failed), then the strongest free ones;
 * the rest after, in the engine's order. Claude on the plan and the computer's
 * own models have rows of their own.
 */
const RANKED = ['openai', 'github-copilot', 'nvidia', 'openrouter', 'google', 'groq'];
const CLAUDE = 'claude-plan';
const LOCAL = 'ollama';

/**
 * The card's rows (board "Fallback, compared", rule 4: the old Golaam's card;
 * B2: no notes). `providers`: the engine's ({id, name, models, default});
 * `keys`: Golaam's key rows (the model Golaam picks for a provider);
 * `benchedUntil(m)`: when one may be suggested again. Returns the other
 * providers that can answer, best first, each with its model; Claude (your
 * plan) and the computer's own models (Ollama), always, greyed when not ready;
 * and when the failed one is ready again.
 */
export function cardChoices({ providers, current, keys = [], benchedUntil = () => null, isRefused = () => false, now = Date.now() }) {
  const resting = m => (benchedUntil(m) ?? 0) > now;
  const pickFor = p => {
    const golaam = keys.find(k => k.provider === p.id)?.model;
    return golaam && p.models.includes(golaam) ? golaam : (p.default ?? p.models[0]);
  };
  const rank = id => (RANKED.includes(id) ? RANKED.indexOf(id) : RANKED.length);
  const others = providers
    .map((p, at) => ({ p, at }))
    .filter(({ p }) => p.id !== current.provider && p.id !== CLAUDE && p.id !== LOCAL && p.models?.length)
    .sort((a, b) => rank(a.p.id) - rank(b.p.id) || a.at - b.at)
    .map(({ p }) => ({ provider: p.id, label: p.name ?? p.id, model: pickFor(p) }))
    .filter(c => !resting(c) && !isRefused(c));
  const own = (id, label, notReady) => {
    // The one that failed is "Retry", not a row of its own.
    if (id === current.provider) return null;
    const p = providers.find(x => x.id === id && x.models?.length);
    return p ? { provider: id, label, model: pickFor(p) } : { provider: id, label, model: null, disabled: notReady };
  };
  const failed = current.provider ? benchedUntil(current) : null;
  return {
    providers: others,
    claude: own(CLAUDE, 'Claude (your plan)', 'needs sign-in'),
    local: own(LOCAL, 'On this computer (Ollama)', 'Ollama is not running'),
    retryAt: failed && failed > now ? failed : null,
  };
}

/**
 * The Next terminal's chats (board "Fallback, compared"): the terminal sends its
 * own messages to the engine, so a failure reaches Golaam as the engine's
 * session.error, after OpenCode's own retries. Someone is at the terminal, so
 * nothing is switched by itself (A2): the card's choices, the same rows as the
 * page's (cardChoices); the choice made there is sent again (the failed message
 * taken back, so never twice). Never after work started; never a chat the page
 * owns (its own runWithFallback answers those).
 */
export function createTerminalFallback({ engine, fallback, pool = null, choices, names = async id => id, listModels = async () => null, ownedByPage = async () => false }) {
  const pending = new Map(); // sessionID -> { current, user, directory, offered, models, base }
  const nameOf = async id => (await names(id)) || id;

  // A terminal chat lives in its own folder, and the engine finds it only when asked from there (as setTerminalMode does).
  async function lastTurn(sessionID) {
    const id = encodeURIComponent(sessionID);
    const directory = (await engine.request(`/session/${id}`).catch(() => null))?.directory || undefined;
    const msgs = await engine.request(`/session/${id}/message`, { directory }).catch(() => []);
    const list = Array.isArray(msgs) ? msgs : [];
    const user = [...list].reverse().find(m => m.info?.role === 'user') ?? null;
    const assistant = user ? [...list].reverse().find(m => m.info?.role === 'assistant' && m.info?.parentID === user.info.id) ?? null : null;
    return { user, assistant, directory };
  }

  /** The failed message taken back (OpenCode's revert) and sent again on `target`, without waiting for the answer. */
  async function resend(sessionID, user, target, directory) {
    const id = encodeURIComponent(sessionID);
    await engine.request(`/session/${id}/revert`, { method: 'POST', directory, body: { messageID: user.info.id } }).catch(() => {});
    const parts = (user.parts ?? [])
      .filter(p => (p.type === 'text' && !p.synthetic && p.text) || p.type === 'file')
      .map(p => (p.type === 'text' ? { type: 'text', text: p.text } : { type: 'file', mime: p.mime, url: p.url, filename: p.filename }));
    await engine.request(`/session/${id}/prompt_async`, {
      method: 'POST',
      directory,
      body: { model: { providerID: target.provider, modelID: target.model }, ...(user.info.agent ? { agent: user.info.agent } : {}), parts },
    });
  }

  /** The card's rows for `current`, and what may be chosen from them. */
  async function rows(current) {
    const options = await choices(current).catch(() => ({ providers: [] }));
    const listed = await listModels(current.provider).catch(() => null);
    const models = (listed?.fallbackModels ?? listed?.models ?? []).filter(m => m !== current.model);
    const ready = r => r && !r.disabled && r.model;
    const offered = [...(options.providers ?? []), ...[options.claude, options.local].filter(ready)];
    return { shown: { ...options, models }, offered, models };
  }

  /** A terminal chat failed: the card ({failedLabel, cause, …rows}), or nothing to offer ({none} / {page}). */
  async function failed(sessionID, errorData) {
    if (await ownedByPage(sessionID)) return { page: true };
    const { user, assistant, directory } = await lastTurn(sessionID);
    if (!user) return { none: true };
    const current = { provider: assistant?.info?.providerID ?? user.info.model?.providerID, model: assistant?.info?.modelID ?? user.info.model?.modelID };
    const produced = (assistant?.parts ?? []).some(p => (p.type === 'text' && String(p.text ?? '').trim()) || p.type === 'tool');
    const cls = classify(errorData ?? assistant?.info?.error);
    if (cls.kind === 'refused' && cls.status !== null && current.provider && current.model) fallback.refuse?.(current);
    if (!canSwitch(cls.kind) || produced || !current.provider) return { none: true };
    // Another key of this provider answers the same model first, by itself (board "Several keys, compared", A1).
    const keys = pool && KEY_ROTATES.has(cls.kind) ? await pool.failed(current.provider, current.model, sessionID, cls).catch(() => null) : null;
    if (keys?.next) {
      await resend(sessionID, user, current, directory);
      return { rotated: true, key: keys.next.label };
    }
    const providerName = await nameOf(current.provider);
    fallback.benchModel(current, keys?.readyAt ? { ...cls, resetAt: keys.readyAt } : cls);
    const base = { failedLabel: `${providerName} · ${current.model}`, cause: causeText(cls, providerName, { keys: keys?.count ?? 1 }), currentProviderName: providerName, currentProvider: current.provider, currentModel: current.model };
    const card = await rows(current);
    pending.set(sessionID, { current, user, directory, offered: card.offered, models: card.models, base });
    return { ...base, ...card.shown };
  }

  /** The card again, with what is ready now (a provider or key added from it while the message waited). */
  async function refresh(sessionID) {
    const p = pending.get(sessionID);
    if (!p) return { none: true };
    const card = await rows(p.current);
    Object.assign(p, { offered: card.offered, models: card.models });
    return { ...p.base, ...card.shown };
  }

  /** The card's choice, checked against what was offered: retry | model (listed or typed) | switch | cancel. */
  async function answer(sessionID, choice = {}) {
    const p = pending.get(sessionID);
    pending.delete(sessionID);
    if (!p || choice.kind === 'cancel') return { ok: true, sent: false };
    let target = null;
    if (choice.kind === 'retry') {
      fallback.clear(p.current);
      await pool?.clear(p.current.provider);
      target = p.current;
    } else if (choice.kind === 'model' && (p.models.includes(String(choice.model ?? '')) || isModelId(String(choice.model ?? '')))) target = { provider: p.current.provider, model: String(choice.model) };
    else if (choice.kind === 'switch') target = p.offered.find(o => o.provider === choice.provider && o.model === choice.model) ?? null;
    if (!target) return { ok: false, error: 'That choice was not offered.' };
    await resend(sessionID, p.user, target, p.directory);
    return { ok: true, sent: true, provider: target.provider, model: target.model };
  }

  return { failed, refresh, answer };
}

/**
 * GET /api/fallback: the backups, each with its provider's name; PUT the whole
 * list (Settings > Accounts & models, board 2).
 */
export function createFallbackRoutes({ fallback, readJson, names = async id => id }) {
  async function view() {
    return Promise.all(fallback.backups().map(async b => ({ ...b, label: (await names(b.provider)) || b.provider, benchedUntil: fallback.benchedUntil(b) })));
  }
  return {
    async handle(req, res, url) {
      if (url.pathname !== '/api/fallback') return false;
      const json = (status, body) => { res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(body)); };
      if (req.method === 'GET') return json(200, { ok: true, backups: await view() }), true;
      if (req.method === 'PUT') {
        const body = await readJson(req).catch(() => ({}));
        await fallback.saveBackups(body.backups);
        return json(200, { ok: true, backups: await view() }), true;
      }
      return false;
    },
  };
}
