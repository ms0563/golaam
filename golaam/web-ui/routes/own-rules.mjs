// ─────────────────────────────────────────────────────────────────────────────
// Your own lasting rules on top of the mode (board "Batch 3, drawn", C; C1a, C2a)
// ─────────────────────────────────────────────────────────────────────────────
// A rule is { kind, pattern, action }: kind is the engine's name for a step
// (bash, edit, webfetch, websearch, read, a tool's name), action 'allow'
// ("always allow") or 'deny' ("never"). How they work with the mode
// (opencode-modes.mjs decide): "never" refuses in every mode, Bypass too;
// "always allow" answers only what the mode would ask, so Plan only still
// changes nothing. A "never" kind is also given to the engine as an ask
// (ownSessionRules), so a mode that allows by itself still meets the rule.
// "Always allow" on an ask saves a narrow rule (lastingFrom), never the
// engine's own "everything of this kind". Pure: kept by routes/permissions.mjs.
// ─────────────────────────────────────────────────────────────────────────────
import { wildcardMatch } from './opencode-modes.mjs';

/** The kinds in words, as both screens list them; any other kind shows its own name. */
export const KIND_WORDS = { bash: 'Run', edit: 'Edit', webfetch: 'Read pages on', websearch: 'Search the web', read: 'Read', external_directory: 'Use files outside the folder' };
const FOLDER_KINDS = new Set(['edit', 'read', 'external_directory']);
// Steps that are about the chat itself, never something to allow for good.
// mail_send, browser_real, skill_learn: an email, a browser step for real, a skill to keep: only on a yes
// on that one (opencode-modes.mjs YES_EACH_TIME; own-rules.test.mjs holds the two lists together).
const NEVER_LASTING = new Set(['doom_loop', 'question', 'plan_enter', 'plan_exit', 'mail_send', 'browser_real', 'skill_learn']);

const fwd = s => String(s ?? '').replaceAll('\\', '/');
const absolute = p => /^[A-Za-z]:\//.test(p) || p.startsWith('/');
const dirOf = p => p.replace(/\/[^/]*$/, '');

function hostOf(input) {
  const raw = String(input ?? '').trim();
  if (!raw) return '';
  const star = raw.startsWith('*.');
  try {
    const host = new URL(/^[a-z]+:\/\//i.test(raw) ? raw : `https://${star ? raw.slice(2) : raw}`).hostname.toLowerCase();
    return star ? `*.${host}` : host;
  } catch {
    return '';
  }
}

/** A rule as typed (Settings › Permissions, /permissions), made exact; null when it cannot be one. */
export function cleanRule(rule, home) {
  const kind = String(rule?.kind ?? '').trim();
  const action = rule?.action;
  if (!kind || !['allow', 'deny'].includes(action)) return null;
  let pattern = String(rule?.pattern ?? '').trim();
  if (kind === 'bash') {
    if (!pattern) return null;
    if (!pattern.includes('*')) pattern = `${pattern} *`;
  } else if (FOLDER_KINDS.has(kind)) {
    pattern = fwd(pattern);
    if (pattern === '~' || pattern.startsWith('~/')) pattern = fwd(home) + pattern.slice(1);
    pattern = pattern.replace(/\/+$/, '');
    if (!absolute(pattern)) return null;
    if (!pattern.includes('*')) pattern = `${pattern}/*`;
  } else if (kind === 'webfetch') {
    pattern = hostOf(pattern);
    if (!pattern) return null;
  } else {
    pattern = pattern || '*';
  }
  return { kind, pattern, action };
}

/** What a step touches, as a rule of its kind is matched against. */
function subjectsOf(request) {
  const m = request?.metadata && typeof request.metadata === 'object' ? request.metadata : {};
  const patterns = Array.isArray(request?.patterns) && request.patterns.length ? request.patterns : ['*'];
  const kind = request?.permission;
  if (kind === 'webfetch') return [hostOf(m.url ?? patterns[0])].filter(Boolean);
  if (FOLDER_KINDS.has(kind)) {
    const files = Array.isArray(m.files) ? m.files.map(f => f?.movePath ?? f?.filePath).filter(Boolean) : [];
    if (files.length) return files.map(fwd);
    if (typeof m.filepath === 'string' && absolute(fwd(m.filepath))) return [fwd(m.filepath)];
  }
  return patterns.map(String);
}

/** 'deny' when a "never" covers any of it, 'allow' when an "always" covers all of it, else null (the mode decides). */
export function ownVerdict(own, request, platform = process.platform) {
  const mine = (Array.isArray(own) ? own : []).filter(r => r?.kind === request?.permission);
  if (!mine.length) return null;
  const subjects = subjectsOf(request);
  // A Mac's disk ignores case like Windows' (APFS; the shell runs RM as rm): there a "never" does too.
  // An "always" keeps OpenCode's own matching: a wider never is safe, a wider always is not (break-it M5).
  const covered = (s, action) => mine.some(r => r.action === action && wildcardMatch(s, r.pattern, platform, platform === 'win32' || (action === 'deny' && platform === 'darwin')));
  if (subjects.some(s => covered(s, 'deny'))) return 'deny';
  return subjects.length && subjects.every(s => covered(s, 'allow')) ? 'allow' : null;
}

/** Each "never" kind as an ask for the engine, so it always asks Golaam first about that kind. */
export function ownSessionRules(own) {
  const kinds = [...new Set((Array.isArray(own) ? own : []).filter(r => r?.action === 'deny').map(r => r.kind))];
  return kinds.map(kind => ({ permission: kind, pattern: '*', action: 'ask' }));
}

/** "Always allow" on an ask: the narrow lasting rule(s) it stands for. */
export function lastingFrom(request) {
  const kind = String(request?.permission ?? '');
  if (!kind || NEVER_LASTING.has(kind)) return [];
  let patterns;
  if (kind === 'bash') patterns = (Array.isArray(request.always) ? request.always : []).filter(p => p && p !== '*');
  else if (kind === 'external_directory') patterns = (Array.isArray(request.always) ? request.always : []).map(fwd).filter(p => p && p !== '*');
  else if (FOLDER_KINDS.has(kind)) patterns = subjectsOf(request).filter(absolute).map(p => `${dirOf(p)}/*`);
  else if (kind === 'webfetch') patterns = subjectsOf(request);
  else patterns = ['*'];
  return [...new Set(patterns)].map(pattern => ({ kind, pattern, action: 'allow' }));
}

/** { what: 'Edit', shown: '~/Documents/notes/*' }. */
export function ruleWords(rule, home) {
  const h = fwd(home);
  const p = String(rule?.pattern ?? '');
  const shown = p === '*' ? 'anything' : h && p.toLowerCase().startsWith(h.toLowerCase() + '/') ? `~${p.slice(h.length)}` : p;
  return { what: KIND_WORDS[rule?.kind] ?? String(rule?.kind ?? ''), shown };
}
