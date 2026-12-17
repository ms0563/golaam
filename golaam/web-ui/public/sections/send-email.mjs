// ─────────────────────────────────────────────────────────────────────────────
// "Send this email?": the ask card for an email (board "Mail at the desk", step 4)
// ─────────────────────────────────────────────────────────────────────────────
// The chat's own ask card (sections/approvals.mjs askPermissionInChat, the
// perm-card family) with the exact email: who it goes to, the subject, who it
// is from, every word. Keep as a draft, Change it, Send (board 7: the yes on
// the right, as on every card); never "Always allow"
// (each email is the user's yes on that email, routes/opencode-modes.mjs
// MAIL_SEND). Esc keeps it as a draft, as Esc answers no on every ask card;
// Send is not focused, so no Enter sends an email by chance. The email's words
// are shown as words, never as the page. Only the words here; approvals.mjs
// puts the card in the chat and answers.
// ─────────────────────────────────────────────────────────────────────────────
import { escapeHtml } from '../chat-format.mjs';
import { keysHint } from './trust.mjs';

const MAIL_ICON = '<svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/></svg>';

const people = list => (Array.isArray(list) ? list : []).map(String).filter(Boolean).join(', ');

const size = bytes => (bytes >= 1024 * 1024 ? `${(bytes / (1024 * 1024)).toFixed(1)} MB` : bytes >= 1024 ? `${Math.round(bytes / 1024)} KB` : `${bytes} bytes`);

/** One attached file in words (board 5.2): "form (filled).pdf · 2 pages · 184 KB". The terminal's and the phone's cards say it the same. */
export function attachedWords(a = {}) {
  const pages = Number.isInteger(a.pages) && a.pages > 0 ? `${a.pages} page${a.pages === 1 ? '' : 's'}` : '';
  return [String(a.filename ?? ''), pages, Number.isFinite(a.size) ? size(a.size) : ''].filter(Boolean).join(' · ');
}

/** The card's inside, from the ask's input ({from, to, cc, subject, text, inReplyTo, attachments}). */
export function emailCardHtml(input = {}) {
  const row = (label, value) => (value ? `<dt>${label}</dt><dd>${escapeHtml(value)}</dd>` : '');
  const from = `${input.from ?? ''}${input.inReplyTo ? ` · a reply to “${input.inReplyTo}”` : ''}`;
  const attached = (Array.isArray(input.attachments) ? input.attachments : []).map(attachedWords).filter(Boolean).join(', ');
  return (
    `<div class="perm-card-head"><span class="perm-card-icon">${MAIL_ICON}</span><b class="perm-card-title">Send this email?</b></div>` +
    `<dl class="perm-card-mail">${row('To', people(input.to))}${row('Cc', people(input.cc))}${row('Subject', String(input.subject ?? ''))}${row('Attached', attached)}${row('From', from)}</dl>` +
    `<div class="perm-card-mailbody">${escapeHtml(String(input.text ?? ''))}</div>` +
    `<div class="perm-card-foot">${keysHint('keeps it as a draft')}<button class="btn perm-no" type="button">Keep as a draft</button><button class="btn perm-change" type="button">Change it</button><button class="btn primary perm-yes" type="button">Send</button></div>`
  );
}

/** What the card says once answered: allow, deny (kept as a draft), or change. */
export function emailDoneLine(behavior, input = {}) {
  const subject = `“${String(input.subject ?? '')}”`;
  if (behavior === 'allow') return `Sending to ${people([...(input.to ?? []), ...(input.cc ?? [])])}: ${subject}`;
  if (behavior === 'change') return 'Not sent: say what to change';
  return `Kept as a draft: ${subject}`;
}
