// ─────────────────────────────────────────────────────────────────────────────
// Golaam-Web's approvals: the questions a turn asks the browser, parked until
// answered — may a tool run, and what now that a provider failed
// ─────────────────────────────────────────────────────────────────────────────
// Moved out of server.js (One Road, step 4). Covered by approvals.test.mjs.
//
// It is handed the chat turn's live event streams (liveStreams: a question can
// only reach the tab watching its session), readJson, and, for the fallback,
// listProviderModels and isValidProviderSelection. It hands back its routes,
// and the parked maps and settle functions /api/chat's end-of-turn cleanup
// uses to answer whatever the finished turn left open.
// ─────────────────────────────────────────────────────────────────────────────

import crypto from 'node:crypto';
import { isModelId } from './fallback.mjs';

/** What routes() returns for a path that is not one of the approval routes. */
const NOT_APPROVAL = Symbol('not an approval route');

/**
 * @param {{
 *   readJson: (req: import('node:http').IncomingMessage) => Promise<any>,
 *   liveStreams: Map<string, { send: (event: string, data: any) => void }>,
 *   listProviderModels: (provider: string) => Promise<any>,
 *   isValidProviderSelection: (provider: string) => boolean,
 * }} deps
 */
export function createApprovalRoutes({ readJson, liveStreams, listProviderModels, isValidProviderSelection }) {
  /**
   * Questions waiting on a human, keyed by an id the browser echoes back.
   *
   * The flow, end to end:
   *   OpenCode asks (routes/opencode.mjs: permission.asked, question.asked)
   *     → ask() below → parked HERE
   *       → SSE `permission_request` → the card in the chat
   *         → POST /api/permission/answer → resolves the parked promise
   *           → the engine replies to OpenCode → the tool runs or is refused
   *
   * In memory only. A pending approval is meaningless across a restart: the turn
   * that asked is gone, so persisting it would resurrect a question nobody is
   * waiting on.
   */
  const pendingPermissions = new Map(); // id -> { resolve, sessionId, timer }
  const pendingFallbacks = new Map(); // id -> { resolve, sessionId, timer }

  /**
   * How long a question waits before answering itself with a denial.
   *
   * Something must eventually decide, or a closed tab leaves a turn blocked
   * forever. Ten minutes is long enough to walk away from a
   * question and come back, and short enough that a forgotten tab does not pin a
   * turn for the life of the server. It denies rather than allows: unattended
   * must never mean yes.
   */
  const PERMISSION_TIMEOUT_MS = 10 * 60_000;
  const FALLBACK_TIMEOUT_MS = 10 * 60_000;

  function settlePermission(id, answer) {
    const entry = pendingPermissions.get(id);
    if (!entry) return false;
    clearTimeout(entry.timer);
    pendingPermissions.delete(id);
    entry.resolve(answer);
    return true;
  }

  function settleFallback(id, choice) {
    const entry = pendingFallbacks.get(id);
    if (!entry) return false;
    clearTimeout(entry.timer);
    pendingFallbacks.delete(id);
    entry.resolve(choice);
    return true;
  }

  // ---------- /api/permission ----------
  /**
   * Ask the tab watching a chat, and wait for its answer: {behavior, message?,
   * answers?}. The one road: the engine calls it in this process
   * (routes/opencode.mjs). The old CLI's approver asked over HTTP; it went with
   * golaam-next's cleanup (2026-10-02).
   */
  async function ask(sessionId, body = {}) {
    const sse = liveStreams.get(sessionId);

    // No live stream means no tab is watching this turn — the user closed it, or
    // the request arrived between turns. Deny immediately rather than park a
    // question nobody can see; the asker gets a clear reason instead of hanging.
    if (!sse) {
      return {
        behavior: 'deny',
        message: 'No browser is watching this session, so the request could not be shown.',
      };
    }

    const id = `p_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`;
    const answer = new Promise(resolve => {
      const timer = setTimeout(() => {
        pendingPermissions.delete(id);
        sse.send('permission_resolved', { id, behavior: 'deny', reason: 'timeout' });
        resolve({
          behavior: 'deny',
          message: 'Timed out waiting for approval in the browser.',
        });
      }, PERMISSION_TIMEOUT_MS);
      pendingPermissions.set(id, { resolve, sessionId, timer });
    });

    sse.send('permission_request', {
      id,
      toolName: body.toolName ?? 'unknown tool',
      input: body.input ?? {},
      toolUseId: body.toolUseId ?? null,
      // "Always allow" and the rule it keeps, in words (board "Batch 3", C; routes/opencode.mjs).
      ...(typeof body.always === 'string' && body.always ? { always: body.always } : {}),
    });

    return answer;
  }

  /**
   * A question's answers as AskUserQuestion takes them: question text -> answer.
   * Strings only and bounded, because they go straight into the model's context.
   */
  function cleanAnswers(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
    const out = {};
    for (const [question, answer] of Object.entries(value).slice(0, 8)) {
      if (typeof answer === 'string' && question.length <= 2000) out[question] = answer.slice(0, 4000);
    }
    return Object.keys(out).length ? out : undefined;
  }

  /** The browser's click. Resolves the parked promise above. */
  async function handlePermissionAnswer(req, res) {
    const body = await readJson(req).catch(() => ({}));
    const behavior = body.behavior === 'allow' ? 'allow' : 'deny';
    // An email's "Change it" (board "Mail at the desk"): a no that asks for a change (routes/opencode.mjs passes it on).
    const change = behavior === 'deny' && body.change === true;
    const settled = settlePermission(body.id, {
      behavior,
      ...(change ? { change: true } : {}),
      message: change ? 'The user wants to change it before it is sent: ask what to change.' : behavior === 'deny' ? 'Denied in the Golaam web UI.' : undefined,
      // Claude's multiple-choice questions: what was picked.
      answers: behavior === 'allow' ? cleanAnswers(body.answers) : undefined,
      // "Always allow" (board "Batch 3", C): the engine keeps it as your lasting rule.
      always: behavior === 'allow' && body.always === true ? true : undefined,
    });
    res.writeHead(200, { 'Content-Type': 'application/json' });
    // `settled:false` is not an error — a question that already timed out is
    // gone, and the browser should stop showing it either way.
    res.end(JSON.stringify({ ok: true, settled }));
  }

  // ---------- the model failed: the chat's card (routes/fallback.mjs) ----------
  /**
   * Ask the tab watching a chat what to do now that its model failed (board
   * "when a model fails" 1), and wait for the choice: {kind: retry | model |
   * switch | cancel, provider?, model?}. `info`: failedLabel, cause,
   * currentProvider, currentModel, providers [{provider, label, model}] (other
   * providers that can answer). The models of the failed provider come from its
   * live list here, so an answer can be checked against what was offered.
   * No tab watching: "cancel" at once, never a question nobody sees.
   */
  /**
   * What the card shows (board "Fallback, compared", rule 4: the old Golaam's
   * rows): the other providers, Claude (your plan) and the computer's own
   * models (greyed when not ready), the failed provider's other models, and
   * when the failed one is ready again. `offered`: what may be chosen.
   */
  async function cardInfo(info) {
    const listed = info.currentProvider ? await listProviderModels(info.currentProvider).catch(() => null) : null;
    const models = (listed?.fallbackModels ?? listed?.models ?? []).filter(m => m !== info.currentModel);
    const providers = (Array.isArray(info.providers) ? info.providers : []).filter(p => p?.provider && p?.model && p.provider !== info.currentProvider);
    const own = row => (row?.provider ? { provider: row.provider, label: row.label, model: row.model ?? null, ...(row.disabled ? { disabled: row.disabled } : {}) } : null);
    const claude = own(info.claude);
    const local = own(info.local);
    const offered = [...providers, ...[claude, local].filter(r => r && !r.disabled && r.model)];
    return { models, providers, claude, local, offered, retryAt: typeof info.retryAt === 'number' ? info.retryAt : null };
  }

  async function askFallback(sessionId, info = {}) {
    const sse = liveStreams.get(sessionId);
    if (!sse) return { kind: 'cancel' };
    const card = await cardInfo(info);
    if (liveStreams.get(sessionId) !== sse) return { kind: 'cancel' };
    const id = `f_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`;
    const base = {
      failedLabel: info.failedLabel ?? 'The model',
      cause: info.cause ?? 'It failed.',
      currentProvider: info.currentProvider ?? null,
      currentProviderName: info.currentProviderName ?? info.currentProvider ?? null,
      currentModel: info.currentModel ?? null,
    };
    const choice = new Promise(resolve => {
      const expire = () => setTimeout(() => {
        pendingFallbacks.delete(id);
        sse.send('fallback_resolved', { id, reason: 'timeout' });
        resolve({ kind: 'cancel' });
      }, FALLBACK_TIMEOUT_MS);
      // refresh: after a provider or key was added from the card, while the message waits (rule 5).
      pendingFallbacks.set(id, { resolve, sessionId, timer: expire(), expire, models: card.models, providers: card.offered, base, refresh: info.refresh ?? null });
    });
    const { offered: _offered, ...shown } = card;
    sse.send('fallback', { id, ...base, ...shown });
    return choice;
  }

  /** The card again, with what is ready now (a provider or key added meanwhile); its wait starts over. */
  async function handleFallbackRefresh(req, res) {
    const body = await readJson(req).catch(() => ({}));
    const pending = pendingFallbacks.get(body.id);
    const send = (status, payload) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(payload)); };
    if (!pending) return send(200, { ok: false, error: 'That question is no longer open.' });
    const fresh = pending.refresh ? await pending.refresh().catch(() => null) : null;
    const card = await cardInfo({ ...pending.base, ...(fresh ?? {}), providers: fresh?.providers ?? pending.providers });
    clearTimeout(pending.timer);
    Object.assign(pending, { timer: pending.expire(), models: card.models, providers: card.offered });
    const { offered: _offered, ...shown } = card;
    send(200, { ok: true, id: body.id, ...pending.base, ...shown });
  }

  /** The tab's choice, checked against what was offered; anything else is "cancel". */
  async function handleFallbackAnswer(req, res) {
    const body = await readJson(req).catch(() => ({}));
    const raw = body.choice ?? {};
    const pending = pendingFallbacks.get(body.id);
    let choice = { kind: 'cancel' };
    if (pending && raw.kind === 'retry') choice = { kind: 'retry' };
    // One from the provider's list, or one typed (the old card's "Type a model id…").
    else if (pending && raw.kind === 'model' && (pending.models.includes(String(raw.model ?? '').trim()) || isModelId(String(raw.model ?? '').trim()))) choice = { kind: 'model', model: String(raw.model).trim() };
    else if (pending && raw.kind === 'switch') {
      const offered = pending.providers.find(p => p.provider === raw.provider && p.model === raw.model);
      if (offered) choice = { kind: 'switch', provider: offered.provider, model: offered.model };
    }
    const settled = settleFallback(body.id, choice);
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, settled, choice }));
  }

  async function routes(req, res, url) {
    if (req.method === 'POST' && url.pathname === '/api/permission/answer') {
      return handlePermissionAnswer(req, res);
    }
    if (req.method === 'POST' && url.pathname === '/api/provider-fallback/answer') {
      return handleFallbackAnswer(req, res);
    }
    if (req.method === 'POST' && url.pathname === '/api/provider-fallback/refresh') {
      return handleFallbackRefresh(req, res);
    }
    return NOT_APPROVAL;
  }

  /** Answers an approval request and returns true; returns false for anything else. */
  async function handle(req, res, url) {
    if (!/^\/api\/(permission|provider-fallback)\//.test(url.pathname)) return false;
    return (await routes(req, res, url)) !== NOT_APPROVAL;
  }

  return { handle, ask, askFallback, pendingPermissions, pendingFallbacks, settlePermission, settleFallback };
}
