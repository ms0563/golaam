// ─────────────────────────────────────────────────────────────────────────────
// Golaam's Mode picker on OpenCode: each mode as OpenCode permission rules, and
// the answer to every question a chat's sessions ask
// ─────────────────────────────────────────────────────────────────────────────
// OpenCode checks each tool call against `merge(agent rules, session rules)`;
// the LAST rule that matches wins, and no match means ask
// (packages/opencode/src/permission/index.ts, evaluate). A rule is
// {permission, pattern, action: allow | ask | deny}. So a chat's own session
// rules, set from the page's mode, beat the agent's.
//
// Helpers (the task tool) are the hole: a helper's session keeps only the
// parent's deny and external_directory rules (agent/subagent-permissions.ts),
// and the turn loop reads a session's rules once, as it starts, so patching a
// helper's rules afterwards is a race. Instead Golaam's OpenCode config adds
// `"*": "ask"` to every agent (HELPER_CONFIG), so a helper asks for
// everything, and the engine answers each ask with decide() on the CHAT's
// rules: what the mode allows goes through, what it refuses is refused, and
// only what it would ask about reaches the page. The main chat's asks go
// through decide() as well; its rules said ask already, so they reach the page.
//
// Pure: no OpenCode, no page. Tested in opencode-modes.test.mjs.
// ─────────────────────────────────────────────────────────────────────────────

import { ownVerdict } from './own-rules.mjs';

/** Golaam's modes, as the page names them (public/index.html #mode-select). */
export const MODES = ['default', 'acceptEdits', 'plan', 'dontAsk', 'bypassPermissions'];

/**
 * The mode of a chat that names none (or one Golaam does not know): "Ask each time", so a missing
 * mode fails closed. It was Bypass, as the old Golaam-Web's (security review H1, 2026-11-05). The
 * page always names its mode, so a chat you put in Bypass stays in Bypass; GOLAAM_WEB_PERMISSION_MODE
 * pins another fallback on purpose.
 */
export function fallbackMode(env = process.env) {
  return MODES.includes(env.GOLAAM_WEB_PERMISSION_MODE) ? env.GOLAAM_WEB_PERMISSION_MODE : 'default';
}

/** What Golaam's OpenCode config adds to every agent: ask for everything. */
export const HELPER_CONFIG = { permission: { '*': 'ask' } };

/**
 * Tools that change nothing and reach nothing outside this computer: they run
 * in every mode that asks. `task` starts a helper, which follows the chat's
 * mode itself (see above), so starting one needs no question.
 */
const FREE = ['glob', 'grep', 'list', 'lsp', 'skill', 'todowrite', 'todoread', 'task'];

/**
 * The agent's own rules kept as they are, in their order: OpenCode's care
 * about reading `.env` files, folders outside the project (its temp and skill
 * folders allowed), and a model repeating one step over and over.
 */
const KEEP = new Set(['read', 'external_directory', 'doom_loop']);

const rule = (permission, action, pattern = '*') => ({ permission, pattern, action });

/**
 * Sending an email (board "Mail at the desk", step 4; plugins/mail.mjs): the
 * user's yes on that exact email, in EVERY mode. Its rule comes after the
 * mode's own, Bypass's "*" allow included, so OpenCode asks; decide() never
 * answers it by itself, and "Always allow" never does. "Never ask" refuses it
 * (nobody to answer), and the email is kept as a draft.
 */
export const MAIL_SEND = 'mail_send';

/**
 * A browser step for real (board H1, golaam/plugins/browser.mjs): it sends,
 * pays, submits, signs or deletes something. The same road as an email: the
 * user's yes on that step in EVERY mode, never answered here or by "Always".
 */
export const BROWSER_REAL = 'browser_real';

/**
 * A skill to keep (board 5.4, golaam/plugins/memory.mjs learn): it changes how Golaam does a
 * kind of task in every chat after, so the user's yes on its exact words, in every mode.
 */
export const SKILL_LEARN = 'skill_learn';

/**
 * A browser step on a site Golaam's browser is signed in to carries this before its site in its pattern
 * (golaam/plugins/browser.mjs SIGNED_IN). Golaam's "for real" check misses a modern site's JavaScript
 * buttons, so where Golaam can act as you Bypass asks too (security review H2); the card and its
 * "Always on this site" are the ordinary browser ones. Every other mode asks for every browser step.
 */
export const SIGNED_IN = 'signed-in:';

/** The asks only the user's yes on that one step answers. */
const YES_EACH_TIME = [MAIL_SEND, BROWSER_REAL, SKILL_LEARN];

/**
 * A mode's rules. `agentRules` are the answering agent's own (GET /agent), for
 * the KEEP rules; without them those fall to "*" (ask), which is stricter.
 */
export function modeRules(mode, agentRules = []) {
  if (mode === 'bypassPermissions') return [rule('*', 'allow'), rule('browser', 'ask', `${SIGNED_IN}*`), ...YES_EACH_TIME.map(p => rule(p, 'ask'))];
  const rules = [
    rule('*', 'ask'),
    ...FREE.map(p => rule(p, 'allow')),
    ...agentRules.filter(r => KEEP.has(r.permission)),
    // A question is itself an ask; "Never ask" skips it.
    rule('question', mode === 'dontAsk' ? 'deny' : 'allow'),
  ];
  if (mode === 'acceptEdits') rules.push(rule('edit', 'allow'));
  // "Plan only ... changes nothing": edits are refused, not asked about.
  if (mode === 'plan') rules.push(rule('edit', 'deny'));
  // The Mode picker is the one way to change modes; the model does not.
  rules.push(rule('plan_enter', 'deny'), rule('plan_exit', 'deny'));
  rules.push(...YES_EACH_TIME.map(p => rule(p, 'ask')));
  if (mode === 'dontAsk') return rules.map(r => (r.action === 'ask' ? { ...r, action: 'deny' } : r));
  return rules;
}

/**
 * A mode's rules as they are given to OpenCode for a chat's session: every
 * "deny" becomes "ask", and the engine answers that ask with no at once
 * (decide() on the real rules), with no card. Why: OpenCode ADDS a new mode's
 * rules after the old ones rather than replacing them, and a helper copies
 * every deny rule of its parent's session (agent/subagent-permissions.ts). Seen
 * live 2026-09-30: after "Never ask" then "Ask each time", a helper carried
 * the old `* deny` and could do nothing. With no deny given, a helper has
 * nothing stale to copy. The cost: tools a mode refuses stay visible to the
 * model and are refused when used, as in the old Golaam.
 */
export function sessionRules(rules) {
  return rules.map(r => (r.action === 'deny' ? { ...r, action: 'ask' } : r));
}

/**
 * What a bot may not use (golaam/bots/store.mjs off: tool names, skill names
 * or patterns) as real deny rules. A tool denied with pattern "*" is hidden
 * from the model (OpenCode permission/index.ts disabled()); a skill is refused
 * by name when the model asks for it.
 */
export function denyRules(deny) {
  const tools = Array.isArray(deny?.tools) ? deny.tools : [];
  const skills = Array.isArray(deny?.skills) ? deny.skills : [];
  return [...tools.map(t => rule(t, 'deny')), ...skills.map(s => rule('skill', 'deny', s))];
}

/** Which OpenCode agent answers in a mode: its plan agent is read-only by prompt. */
export function modeAgent(mode) {
  return mode === 'plan' ? 'plan' : 'build';
}

/** OpenCode's Wildcard.match (packages/core/src/util/wildcard.ts), as it is; `ignoreCase` as it is (Windows) unless asked. */
export function wildcardMatch(input, pattern, platform = process.platform, ignoreCase = platform === 'win32') {
  const normalized = String(input).replaceAll('\\', '/');
  let escaped = String(pattern)
    .replaceAll('\\', '/')
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*/g, '.*')
    .replace(/\?/g, '.');
  if (escaped.endsWith(' .*')) escaped = escaped.slice(0, -3) + '( .*)?';
  return new RegExp('^' + escaped + '$', ignoreCase ? 'si' : 's').test(normalized);
}

/** OpenCode's evaluate: the last matching rule, else ask. */
export function evaluate(rules, permission, pattern, platform) {
  for (let i = rules.length - 1; i >= 0; i--) {
    const r = rules[i];
    if (wildcardMatch(permission, r.permission, platform) && wildcardMatch(pattern, r.pattern, platform)) return r.action;
  }
  return 'ask';
}

/**
 * The answer to one of OpenCode's asks ({permission, patterns}) under a chat's
 * rules: 'once' (go ahead), 'reject', or 'ask' (show the page's card). One
 * refused pattern refuses the whole call, as in OpenCode. `own` are your
 * lasting rules (own-rules.mjs, board "Batch 3", C): a "never" refuses in every
 * mode; an "always allow" answers only what the mode would ask.
 */
export function decide(rules, request, platform, own = []) {
  // Your own lasting rules name a browser step by its plain site, signed in or not (security review H2).
  const plain = request?.permission === 'browser' && Array.isArray(request.patterns)
    ? { ...request, patterns: request.patterns.map(p => (typeof p === 'string' && p.startsWith(SIGNED_IN) ? p.slice(SIGNED_IN.length) : p)) }
    : request;
  const mine = ownVerdict(own, plain, platform);
  if (mine === 'deny') return 'reject';
  // An email, a browser step for real: only on the user's yes on it, never answered here, never by an "Always allow".
  if (YES_EACH_TIME.includes(request?.permission)) return evaluate(rules, request.permission, '*', platform) === 'deny' ? 'reject' : 'ask';
  const patterns = Array.isArray(request?.patterns) && request.patterns.length ? request.patterns : ['*'];
  let ask = false;
  for (const pattern of patterns) {
    const action = evaluate(rules, String(request?.permission ?? ''), pattern, platform);
    if (action === 'deny') return 'reject';
    if (action === 'ask') ask = true;
  }
  return ask ? (mine === 'allow' ? 'once' : 'ask') : 'once';
}

/**
 * An OpenCode ask as the page's `permission_request` wants it: the tool name
 * and input its card words (public/tool-views.mjs permissionWords: a command
 * shows the command, an edit the file, anything else "Use <name>?" with the
 * details under it).
 */
export function cardFor(request) {
  const m = request?.metadata && typeof request.metadata === 'object' ? request.metadata : {};
  const patterns = Array.isArray(request?.patterns) ? request.patterns : [];
  const toolUseId = request?.tool?.callID ?? null;
  // A Golaam plugin tool says what its card shows (golaam/plugins/media.mjs:
  // MakePicture / MakeVideo / MakeSpeech with their inputs, as the old cards).
  if (m.card && typeof m.card.toolName === 'string') {
    return { toolName: m.card.toolName, input: m.card.input && typeof m.card.input === 'object' ? m.card.input : {}, toolUseId };
  }
  switch (request?.permission) {
    case 'bash':
      return { toolName: 'Bash', input: { command: m.command ?? patterns.join(' ') }, toolUseId };
    case 'edit':
      return { toolName: 'Edit', input: { file_path: m.filepath ?? patterns[0] ?? '', diff: m.diff }, toolUseId };
    case 'read':
      return { toolName: 'Read', input: { file_path: patterns[0] ?? '' }, toolUseId };
    case 'webfetch':
      return { toolName: 'WebFetch', input: { url: m.url ?? patterns[0] }, toolUseId };
    case 'websearch':
      return { toolName: 'WebSearch', input: { query: m.query ?? patterns[0] }, toolUseId };
    case 'external_directory':
      return {
        toolName: 'files outside this folder',
        input: { folders: m.directories ?? patterns, ...(m.command ? { command: m.command } : {}), ...(m.filepath ? { file: m.filepath } : {}) },
        toolUseId,
      };
    case 'doom_loop':
      return { toolName: 'the same step again', input: { step: m.tool, input: m.input }, toolUseId };
    default:
      return { toolName: String(request?.permission ?? 'a tool'), input: { ...m, patterns }, toolUseId };
  }
}

/**
 * An OpenCode question ({questions: [{question, header, options, multiple}]})
 * as the page's question card wants it: AskUserQuestion's input.
 */
export function questionCardFor(request) {
  const questions = (Array.isArray(request?.questions) ? request.questions : []).map(q => ({
    question: String(q?.question ?? ''),
    header: q?.header ?? '',
    options: (Array.isArray(q?.options) ? q.options : []).map(o => ({ label: String(o?.label ?? ''), description: o?.description ?? '' })),
    multiSelect: q?.multiple === true,
  }));
  return { toolName: 'AskUserQuestion', input: { questions }, toolUseId: request?.tool?.callID ?? null };
}

/**
 * The page's answers ({question text: "a, b"}) as OpenCode takes them: one
 * list per question, in order. The page joins a multiple choice with ", "; it
 * goes back as that one string, which the model reads the same way.
 */
export function questionAnswers(request, answers) {
  const byText = answers && typeof answers === 'object' ? answers : {};
  return (Array.isArray(request?.questions) ? request.questions : []).map(q => {
    const a = byText[String(q?.question ?? '')];
    return typeof a === 'string' && a ? [a] : [];
  });
}
