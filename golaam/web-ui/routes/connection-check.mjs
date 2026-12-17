// ─────────────────────────────────────────────────────────────────────────────
// Check now: does each account and key answer? (board E "Ready means it
// answers")
// ─────────────────────────────────────────────────────────────────────────────
// Board https://claude.ai/artifact/LsJuDukUfX13yj6YENhe5m (the user's OK: E1a
// only when asked: Check now, a key saved, /setup-golaam; E2a every account
// and chat key, ChatGPT Web only when it is the one picked, as it drives a
// browser). The idea is OpenDuet's setup checklist ("Ready means it works,
// not that something is set"). Each provider the engine has a key or sign-in
// for (its own list: GET /provider "connected") is asked one tiny thing on
// its default model; a failure is sorted as a failed chat is (fallback.mjs
// classify). Kept in <home>/connection-checks.json for the Connections card,
// Accounts & models, Settings › About and /setup-golaam (src/utils/setupState.ts).
// ─────────────────────────────────────────────────────────────────────────────
import fs from 'node:fs';
import path from 'node:path';
import { classify } from './fallback.mjs';
import { golaamModel } from '../../keys/rows.mjs';

const FILE = 'connection-checks.json';
/** A failure in the words the card shows (the key resting reasons of Accounts & models, and two more). */
const WORDS = { auth: 'key refused', credit: 'no credit', rate: 'busy', down: 'down', network: 'unreachable', refused: 'model not offered', overflow: 'answered', other: 'did not answer' };
const SYSTEM = 'Reply with OK and nothing else.';
/** Models tried for one provider when one is not offered, at most. */
const MAX_TRIES = 3;

export function createConnectionCheck({ engine, home, now = () => Date.now(), timeoutMs = 45_000 }) {
  const file = path.join(home, FILE);

  /** The models you picked lately for a provider, newest first (OpenCode's own list, which both screens keep). */
  function recentFor(provider) {
    try {
      const state = JSON.parse(fs.readFileSync(path.join(home, 'opencode', 'state', 'opencode', 'model.json'), 'utf8'));
      return (Array.isArray(state?.recent) ? state.recent : []).filter(r => r?.providerID === provider).map(r => r.modelID);
    } catch {
      return [];
    }
  }

  function read() {
    try {
      const kept = JSON.parse(fs.readFileSync(file, 'utf8'));
      return { at: Number(kept.at) || 0, results: kept.results && typeof kept.results === 'object' ? kept.results : {} };
    } catch {
      return { at: 0, results: {} };
    }
  }

  /** One provider asked once, with a time limit: answered (and how long), or why not. */
  async function ask(provider, model, name) {
    const start = now();
    let timer;
    try {
      await Promise.race([
        engine.talk({ provider, model, system: SYSTEM, message: 'OK?' }),
        new Promise((_, reject) => { timer = setTimeout(() => reject(Object.assign(new Error('no answer in time'), { timedOut: true })), timeoutMs); }),
      ]);
      return { name, model, ok: true, at: now(), ms: Math.max(0, now() - start) };
    } catch (err) {
      // Busy or slow is not broken (found live: three providers took longer than the limit): said, not flagged.
      if (err?.timedOut) return { name, model, ok: false, at: now(), kind: 'slow', words: 'slow: no answer in time' };
      const { kind, message } = classify(err?.engineError ?? { data: { message: String(err?.message ?? err) } });
      return { name, model, ok: false, at: now(), kind, words: WORDS[kind] ?? 'did not answer', message: String(message).slice(0, 200) };
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * Every provider with a key or sign-in (or `only` one), ChatGPT Web only when
   * `picked`. The others keep what they said last time.
   */
  async function run({ picked = '', only = '' } = {}) {
    const cat = await engine.catalog();
    const connected = new Set(cat?.connected ?? []);
    const providers = (cat?.all ?? []).filter(p => connected.has(p.id))
      .filter(p => (only ? p.id === only : p.id !== 'chatgpt-web' || p.id === picked));
    const kept = read();
    // All at once (found live: nine providers one after another took 186 s).
    const asked = await Promise.all(providers.map(async p => {
      // A model you used lately first, then Golaam's own for that key (the model menu's default, so a key is asked
      // on the model that will answer: the engine's Google default was an image model), then the engine's default,
      // then the rest: a model the account
      // does not offer is not the key failing (found live: GitHub Copilot's default), so the next is tried.
      // Only a model that takes and gives text (found live: Groq was asked on a speech model).
      const chats = m => { const io = p.models?.[m]?.modalities; return !io || ((io.input ?? ['text']).includes('text') && (io.output ?? ['text']).includes('text')); };
      const offered = Object.keys(p.models ?? {}).filter(chats);
      const tries = [...new Set([...recentFor(p.id), golaamModel(p.id), cat?.default?.[p.id], ...offered].filter(m => m && offered.includes(m)))].slice(0, MAX_TRIES);
      let result = null;
      for (const model of tries) {
        result = await ask(p.id, model, p.name ?? p.id);
        if (result.ok || result.kind !== 'refused') break;
      }
      return [p.id, result];
    }));
    for (const [id, result] of asked) if (result) kept.results[id] = result;
    // A provider no longer signed in is no longer listed.
    for (const id of Object.keys(kept.results)) if (!connected.has(id)) delete kept.results[id];
    const saved = { at: now(), results: kept.results };
    fs.mkdirSync(home, { recursive: true });
    fs.writeFileSync(file, JSON.stringify(saved, null, 1));
    return saved.results;
  }

  /** Providers whose key was refused last time (found live 2026-12-14: a refused key counted as connected). */
  function refused() {
    return new Set(Object.entries(read().results).filter(([, r]) => r && r.ok === false && r.kind === 'auth').map(([id]) => id));
  }

  /** A key changed: what these providers said last time no longer holds. */
  function forget(ids) {
    const kept = read();
    const gone = ids.filter(id => kept.results[id]);
    if (!gone.length) return;
    for (const id of gone) delete kept.results[id];
    fs.writeFileSync(file, JSON.stringify(kept, null, 1));
  }

  return { run, read, refused, forget };
}
