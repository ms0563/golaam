// ─────────────────────────────────────────────────────────────────────────────
// "Learn this for next time?": the ask card for a skill (board 5.4, L2a L3a)
// ─────────────────────────────────────────────────────────────────────────────
// The chat's ask card for a way of doing a kind of task Golaam offers to keep
// (golaam/plugins/memory.mjs learn): its name, when it is used, every word;
// improving one shows what it was. Not now, Change it, Keep it (board 7: the
// yes on the right); never "Always
// allow" (each skill is the user's yes on those words, routes/opencode-modes.mjs
// SKILL_LEARN). Esc is Not now. Only the words here; approvals.mjs puts the
// card in the chat and answers, as it does an email's (sections/send-email.mjs).
// ─────────────────────────────────────────────────────────────────────────────
import { escapeHtml } from '../chat-format.mjs';
import { keysHint } from './trust.mjs';

const LEARN_ICON = '<svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l1.8 4.6L18.5 9l-4.7 1.4L12 15l-1.8-4.6L5.5 9l4.7-1.4z"/></svg>';

/** The card's inside, from the ask's input ({title, when, text, before}). */
export function learnCardHtml(input = {}) {
  const row = (label, value, cls = '') => (value ? `<dt>${label}</dt><dd${cls ? ` class="${cls}"` : ''}>${escapeHtml(value)}</dd>` : '');
  const title = input.before ? 'Improve how Golaam does this?' : 'Learn this for next time?';
  return (
    `<div class="perm-card-head"><span class="perm-card-icon">${LEARN_ICON}</span><b class="perm-card-title">${title}</b></div>` +
    `<dl class="perm-card-mail">${row('Skill', String(input.title ?? ''))}${row('When', String(input.when ?? ''))}${row('Was', String(input.before ?? ''), 'perm-card-was')}</dl>` +
    `<div class="perm-card-mailbody">${escapeHtml(String(input.text ?? ''))}</div>` +
    `<div class="perm-card-foot">${keysHint('says not now')}<button class="btn perm-no" type="button">Not now</button><button class="btn perm-change" type="button">Change it</button><button class="btn primary perm-yes" type="button">Keep it</button></div>`
  );
}

/** What the card says once answered: kept, not kept, or to be changed. */
export function learnDoneLine(behavior, input = {}) {
  const title = String(input.title ?? '');
  if (behavior === 'allow') return `Learned: ${title}`;
  if (behavior === 'change') return 'Not kept yet: say what to change';
  return `Not kept: ${title}`;
}
