// ─────────────────────────────────────────────────────────────────────────────
// The model the user last chatted with, for work that runs with nobody there
// ─────────────────────────────────────────────────────────────────────────────
// A schedule, a watch's follow-up or the heartbeat set in Settings carries no
// provider or model of its own (the old Golaam ran them on its default
// provider). golaam-next runs them on the one the user last chatted with:
// the server notes it after each chat turn (routes/chat.mjs), and a task's
// worker with no model of its own reads it (task-run.mjs).
//
//   <home>/activity/last-model.json   { provider, model, at }
// ─────────────────────────────────────────────────────────────────────────────

import fs from 'node:fs';
import path from 'node:path';

const fileOf = home => path.join(home, 'activity', 'last-model.json');

export function recordLastModel(home, provider, model, now = Date.now()) {
  if (typeof provider !== 'string' || !provider || typeof model !== 'string' || !model) return;
  try {
    fs.mkdirSync(path.dirname(fileOf(home)), { recursive: true });
    fs.writeFileSync(fileOf(home), JSON.stringify({ provider, model, at: now }));
  } catch { /* only a preference */ }
}

/**
 * What a worker runs on: what it was given (GOLAAM_ENGINE_PROVIDER/MODEL);
 * else the model the user last chatted with (a schedule, the heartbeat or a
 * research run carries none); else `pick`, the model picked on the page when
 * a run was started there (a research run's job.json, researchJob.ts pickOf);
 * else the page's default; else OpenCode's. Here beside readLastModel, so the
 * research list can name it before a run starts (board "Research start box");
 * worker-engine.mjs hands it on.
 *
 * The pick, found live 2026-11-13: a fresh Golaam that had never chatted ran an
 * Applications search on OpenCode's own default (its answer, the question's
 * first words cut off, held no options), while the card named the model
 * picked on the page.
 */
export function runsOnFor(home, given, env = process.env, pick = null) {
  if (given?.GOLAAM_ENGINE_PROVIDER) return { provider: given.GOLAAM_ENGINE_PROVIDER, model: given.GOLAAM_ENGINE_MODEL };
  const last = readLastModel(home);
  if (last) return last;
  if (pick?.provider && pick?.model) return { provider: pick.provider, model: pick.model };
  return { provider: env.GOLAAM_WEB_PROVIDER, model: env.GOLAAM_WEB_MODEL };
}

export function readLastModel(home) {
  try {
    const value = JSON.parse(fs.readFileSync(fileOf(home), 'utf8'));
    return typeof value?.provider === 'string' && typeof value?.model === 'string' ? { provider: value.provider, model: value.model } : null;
  } catch {
    return null;
  }
}

// ---------- each chat's own model, for the tools a chat calls ----------
// A chat that hands work off (the Delegate and Schedule tools, golaam/plugins/
// background.mjs) gives it the chat's own provider and model. OpenCode does
// not tell a tool which model called it, so the engine notes it at each turn
// (routes/opencode.mjs onTurnStart): <home>/activity/session-models.json,
// { [sessionID]: { provider, model, at } }, the newest 200.

const sessionsFile = home => path.join(home, 'activity', 'session-models.json');
const KEEP = 200;

export function recordSessionModel(home, sessionID, provider, model, now = Date.now()) {
  if (typeof sessionID !== 'string' || !sessionID || typeof provider !== 'string' || !provider) return;
  let all = {};
  try { all = JSON.parse(fs.readFileSync(sessionsFile(home), 'utf8')) ?? {}; } catch { /* a first note */ }
  all[sessionID] = { provider, ...(typeof model === 'string' && model ? { model } : {}), at: now };
  const kept = Object.entries(all).sort(([, a], [, b]) => (b.at ?? 0) - (a.at ?? 0)).slice(0, KEEP);
  try {
    fs.mkdirSync(path.dirname(sessionsFile(home)), { recursive: true });
    fs.writeFileSync(sessionsFile(home), JSON.stringify(Object.fromEntries(kept)));
  } catch { /* only a preference */ }
}

/** A chat's own provider and model; else the model last chatted with; else null. */
export function readSessionModel(home, sessionID) {
  try {
    const found = JSON.parse(fs.readFileSync(sessionsFile(home), 'utf8'))?.[sessionID];
    if (typeof found?.provider === 'string') return { provider: found.provider, model: found.model ?? null };
  } catch { /* none noted */ }
  return readLastModel(home);
}
