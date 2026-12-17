// ─────────────────────────────────────────────────────────────────────────────
// Activity: the pill, its card, the Activity page, "One last look", and a
// task's card in the chat
// ─────────────────────────────────────────────────────────────────────────────
// Everything Golaam is doing away from the chat, as src/services/activity/
// lists it (the terminal's /activity reads the same list): tasks a chat handed
// off, Research runs, and Studio's renders. Drawn to the design's artboards:
//
//   "B · Status-bar pill + card"   the pill at the left of the status bar
//                                  ("Golaam · 2 working · 1 needs you") and its
//                                  card: Needs you, Working, Done today, and
//                                  "Open all activity". Kept short: the card
//                                  shows a glance, the page holds the rest.
//   "1 · B  a page of its own"     the Activity page, opened from the card: the
//                                  last 30 days by day, and one run in full.
//   "2  Stop"                      on a running task's row, and on its card in
//                                  the chat; asked once.
//   "One last look"                a task's request: what, where, why, exactly
//                                  what; Don't proceed, Edit, Approve.
//   "3 · B  Golaam tells you"      when a task ends, the chat that handed it off
//                                  says so, as Golaam's own message.
//   "5  Scheduled"                 the page's second tab (sections/scheduled.mjs).
//   "6  Setting one up"            a schedule or watch's card in the chat, and
//                                  the card's New (what Golaam noticed with no
//                                  chat open) and Coming up.
//   "15  The card, alive"          busy: each row says what it is doing now,
//                                  counted bars fill and the rest move, counts
//                                  match the rows, the middle scrolls; quiet:
//                                  last done, coming up, the heartbeat.
//
// Read by polling: every few seconds while something is going, rarely when not.
// ─────────────────────────────────────────────────────────────────────────────

import { escapeHtml, renderMarkdown } from '../chat-format.mjs';
import { pageStream } from '../page-channel.mjs';
import { shortPath } from './workspace.mjs';
import { fitLongTitles } from './long-title.mjs';
import { createScheduledView, hostOf, SCHEDULE_ICONS, scheduleCardHtml, shortWhen } from './scheduled.mjs';
import { createOpenView } from './open.mjs';
import { keepSteerFocus, liveHead, liveHtml, steerClick, steerInput } from './research-live.mjs';
import { holdAsk, keysHint, wake } from './trust.mjs';

const CLOSE_ICON = '<svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M18 6L6 18M6 6l12 12"/></svg>';
const DONE_ICON = '<svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6L9 17l-5-5"/></svg>';
const TASK_ICON = '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 11l3 3 8-8"/><path d="M20 12v7a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h9"/></svg>';
const STOP_ICON = '<svg viewBox="0 0 24 24" width="12" height="12" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="6" y="6" width="12" height="12" rx="2"/></svg>';
const BACK_ICON = '<svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M15 6l-6 6 6 6"/></svg>';
const CHAT_ICON = '<svg viewBox="0 0 24 24" width="13" height="13" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>';
const PAUSE_ICON = '<svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M10 9v6M14 9v6"/></svg>';
const PLAY_ICON = '<svg viewBox="0 0 24 24" width="12" height="12" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M7 5l12 7-12 7z"/></svg>';
const FILE_ICON = '<svg viewBox="0 0 24 24" width="13" height="13" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/></svg>';
// Telegram's paper plane, as the history list marks a phone chat (history.mjs).
const TG_ICON = '<svg viewBox="0 0 24 24" width="13" height="13" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 2L11 13"/><path d="M22 2l-7 20-4-9-9-4 20-7z"/></svg>';
const KIND_ICON = {
  write: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/>',
  edit: '<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/>',
  command: '<path d="M4 17l6-6-6-6"/><path d="M12 19h8"/>',
  web: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/>',
  browser: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/>',
  other: '<circle cx="12" cy="12" r="9"/><path d="M12 8v4M12 16h.01"/>',
};
const kindIcon = kind => `<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${KIND_ICON[kind] ?? KIND_ICON.other}</svg>`;

const FINISHED = new Set(['done', 'failed', 'stopped', 'interrupted']);
/** The card is a glance: past this many finished rows, the page has the rest. */
const CARD_DONE_ROWS = 3;

// ---------- words and numbers, as the artboards write them ----------

/**
 * "3 working · 1 needs you · 1 new · replying on Telegram", for the pill and
 * the card (board 15). Working is every row under Working, one waiting on you
 * included. A phone chat answering is not counted there: it says "replying on
 * Telegram", with its dots (board 12; the user asked for it back). Nothing
 * going: nothing, and the card says it is quiet.
 */
export function summaryParts({ items = [], counts, notices = [] }) {
  const parts = [];
  const replying = items.filter(i => i.chatTurn && (i.status === 'working' || i.status === 'queued')).length;
  const working = counts.working - replying;
  if (working > 0) parts.push({ text: `${working} working` });
  if (counts.needsYou) parts.push({ text: `${counts.needsYou} needs you`, accent: true });
  const fresh = notices.filter(n => !n.seen).length;
  if (fresh) parts.push({ text: `${fresh} new`, accent: true });
  if (replying) parts.push({ text: 'replying on Telegram', accent: true, live: true });
  return parts;
}

/**
 * One row under Working (board 15): its title, what is on the right, whether
 * its bar is counted (steps, a render's percent) or moves, and what it is
 * doing now, in words.
 */
export function workLine(item) {
  const { step, total, percent } = taskStep(item);
  const counted = Boolean(total) || item.percent !== undefined;
  const phone = item.kind === 'chat';
  const meta = total ? `${step}/${total}` : item.percent !== undefined ? `${item.percent}%` : item.status === 'queued' ? 'waiting' : phone ? 'on Telegram' : '';
  const said = item.stage || item.progress?.current || '';
  const doing = said ? said[0].toUpperCase() + said.slice(1)
    : item.status === 'queued' ? 'Waiting its turn'
      : item.status === 'needs_you' ? 'Waiting for you'
        : phone ? 'Replying' : item.kind === 'research' ? 'Researching' : 'Working';
  return { title: phone ? item.title.replace(/^Telegram · /, '') : item.title, meta, counted, percent: counted ? percent : 0, doing, phone, moving: !counted && item.status !== 'queued' };
}

/** What a file preview shows (board 13), by the kind activity-cli reports. */
export function previewBody(file, rawUrl) {
  if (file.kind === 'markdown') return `<div class="file-preview-md">${renderMarkdown(file.text ?? '')}</div>`;
  if (file.kind === 'text') return `<pre class="file-preview-text">${escapeHtml(file.text ?? '')}</pre>`;
  if (file.kind === 'image') return `<img class="file-preview-img" src="${escapeHtml(rawUrl)}" alt="${escapeHtml(file.name)}">`;
  if (file.kind === 'pdf') return `<iframe class="file-preview-pdf" src="${escapeHtml(rawUrl)}" title="${escapeHtml(file.name)}"></iframe>`;
  return '<p class="activity-note">No preview for this kind of file. Open it in its own app, or show it in its folder.</p>';
}

/** "2.1 KB" */
export function fileSize(bytes) {
  if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${bytes} bytes`;
}

/** Notices Golaam's desk tells in its chat (src/services/activity/desk.ts): a click opens it there. */
export const DESK_NOTICES = new Set(['heartbeat', 'briefing', 'road', 'watch']);

/** A notice's second line: where or what, and when. */
export function noticeDetail(notice, now = Date.now()) {
  const first = notice.kind === 'watch' ? notice.detail.split(' · ')[0] : notice.detail.split(/\r?\n/).find(l => l.trim()) ?? '';
  const text = first.length > 90 ? `${first.slice(0, 90)} …` : first;
  return [text, shortWhen(notice.at, now)].filter(Boolean).join(' · ');
}

/** A task's place in its own to-do list: "step 3 of 5", and how far the bar goes. */
export function taskStep(item) {
  const p = item.progress;
  // A render has no to-do list, but knows how far it is.
  if (!p || !p.total) return { step: 0, total: 0, percent: item.percent ?? 0 };
  const step = Math.min(p.total, p.done + (p.current ? 1 : 0));
  return { step, total: p.total, percent: Math.round(((p.done + (p.current ? 0.5 : 0)) / p.total) * 100) };
}

/** What a run is doing, in a few words. */
export function taskState(item) {
  // A chat from the phone: one row for all its messages (never "done", only quiet).
  if (item.kind === 'chat') {
    if (item.status === 'needs_you') return 'Needs you';
    if (item.status === 'working' || item.status === 'queued') return 'Replying';
    // Deleted in Chats: the row stays, marked, with nothing to open (board 26 B).
    if (item.chatGone) return `Chat deleted · ${item.messages} message${item.messages === 1 ? '' : 's'}`;
    return `Telegram chat · ${item.messages} message${item.messages === 1 ? '' : 's'}`;
  }
  if (item.status === 'queued') return 'Waiting to start';
  if (item.status === 'needs_you') return 'Needs you';
  if (item.status === 'done') return 'Done';
  if (item.status === 'failed') return 'Did not finish';
  if (item.status === 'stopped') return 'Stopped';
  if (item.status === 'interrupted') return 'Interrupted';
  const { step, total } = taskStep(item);
  if (total) return `Working · step ${step} of ${total}`;
  if (item.kind === 'research') return 'Researching';
  if (item.kind === 'render') return 'Rendering';
  return 'Working';
}

/** "Waits until tomorrow, 10:47 PM, then it is declined." */
export function expiryText(expires, now = Date.now()) {
  const when = new Date(expires);
  const day = d => new Date(d).setHours(0, 0, 0, 0);
  const days = Math.round((day(expires) - day(now)) / 86_400_000);
  const time = when.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  const date = days === 0 ? 'today' : days === 1 ? 'tomorrow' : when.toLocaleDateString(undefined, { weekday: 'long' });
  return `Waits until ${date}, ${time}, then it is declined.`;
}

/** "Today", "Yesterday", or the date: how the page groups runs. */
export function dayLabel(ms, now = Date.now()) {
  const day = d => new Date(d).setHours(0, 0, 0, 0);
  const days = Math.round((day(now) - day(ms)) / 86_400_000);
  if (days <= 0) return 'Today';
  if (days === 1) return 'Yesterday';
  return new Date(ms).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

/**
 * What the review shows of what will happen: its label, the text in the box,
 * and what Edit changes (content or command), if it can.
 */
export function reviewPreview(review) {
  const input = review.input ?? {};
  if (review.toolName === 'Write') {
    const content = String(input.content ?? '');
    const lines = content.split(/\r?\n/).filter(l => l.trim());
    const shown = lines.slice(0, 2).map(l => (l.length > 72 ? `${l.slice(0, 72)} …` : l));
    const rest = Math.max(0, lines.length - shown.length);
    const size = new Blob([content]).size;
    const sizeText = size >= 1024 ? `${(size / 1024).toFixed(1)} KB` : `${size} bytes`;
    return { label: 'What it will write · first lines', text: [...shown, rest ? `[${rest} more line${rest === 1 ? '' : 's'} · ${sizeText}]` : `[${sizeText}]`].join('\n'), editable: 'content', full: content };
  }
  if (review.toolName === 'Bash' || review.toolName === 'PowerShell') {
    return { label: 'What it will run', text: String(input.command ?? ''), editable: 'command', full: String(input.command ?? '') };
  }
  if (review.toolName === 'Edit') {
    const first = s => String(s ?? '').split(/\r?\n/)[0].slice(0, 90);
    return { label: 'What it will change', text: `- ${first(input.old_string)}\n+ ${first(input.new_string)}`, editable: null };
  }
  if (review.toolName === 'WebFetch') return { label: '', text: '', editable: null };
  // Golaam's browser (board 18): the picture and "What it will do" say it; its arguments add nothing.
  if (review.toolName === 'Browser') return { label: '', text: '', editable: null };
  const json = JSON.stringify(input, null, 2);
  return { label: 'What it sends', text: json.length > 600 ? `${json.slice(0, 600)} …` : json, editable: null };
}

/** A path as the design writes it: inside the task's folder, from there; else from ~. */
export function wherePath(where, cwd, home) {
  if (!where) return '';
  const norm = p => p.replace(/\\/g, '/').replace(/\/+$/, '');
  const w = norm(where);
  const c = cwd ? norm(cwd) : '';
  if (c && w.toLowerCase().startsWith(`${c.toLowerCase()}/`)) return w.slice(c.length + 1);
  return shortPath(where, home);
}

/** The files a row made, each with the task that made it (a chat's messages are several tasks). */
export function filesWithTask(item) {
  const seen = new Set();
  return (item.decisions ?? [])
    .filter(d => d.decision === 'approve' && (d.kind === 'write' || d.kind === 'edit') && d.where)
    .filter(d => !seen.has(d.where) && seen.add(d.where))
    .map(d => ({ path: d.where, taskId: d.taskId ?? item.id }));
}

/** The files a task made: every approved save or change, once each. */
export function filesMade(item) {
  const seen = new Set();
  return (item.decisions ?? [])
    .filter(d => d.decision === 'approve' && (d.kind === 'write' || d.kind === 'edit') && d.where)
    .filter(d => !seen.has(d.where) && seen.add(d.where))
    .map(d => d.where);
}

// openDesk(noticeId): Golaam's chat, where the desk told it (board "One Golaam", step 1).
/**
 * What a run nobody watched changed (board "What Golaam did while you were
 * away", 5.1; src/services/activity/trail.ts), each with what Undo can do, and
 * "Undo all that can be". `asking`: a file changed again since ({n, text}), or
 * Undo all's one question ({all: true}). Headed "What it changed": "What it
 * did" is already the run's own last words.
 */
export function trailHtml(item, { home = '', asking = null } = {}) {
  const rows = Array.isArray(item?.trail) ? item.trail : [];
  if (!rows.length) return '';
  const ICON = { 'file-new': '+', 'file-changed': '✎', 'file-removed': '−', memory: '◆', draft: '✉', sent: '✉', command: '$' };
  const FILE = new Set(['file-new', 'file-changed', 'file-removed']);
  const STATE = { done: 'undone', old: 'too old to undo', kept: 'kept in Drafts', never: 'can’t be undone' };
  const can = rows.filter(r => r.undo === 'can').length;
  const row = r => {
    const where = FILE.has(r.kind) ? wherePath(r.where, item.cwd, home) : r.where;
    const right = r.undo === 'can'
      ? `<button type="button" class="btn sm" data-trail-undo="${r.n}" data-trail-task="${escapeHtml(item.id)}">Undo</button>`
      : `<span class="activity-dim">${STATE[r.undo] ?? ''}</span>`;
    const ask = asking?.n === r.n
      ? `<div class="trail-ask"><span>${escapeHtml(asking.text)}</span><button type="button" class="btn sm" data-trail-leave>Leave it</button><button type="button" class="btn sm activity-primary" data-trail-anyway="${r.n}" data-trail-task="${escapeHtml(item.id)}">Undo anyway</button></div>` : '';
    return `<div class="trail-row${r.undo === 'done' ? ' is-undone' : ''}"><span class="trail-icon">${ICON[r.kind] ?? '·'}</span><span class="trail-text">${escapeHtml(r.title)}<small>${escapeHtml(where)}</small></span>${right}</div>${ask}`;
  };
  const all = !can ? ''
    : asking?.all
      ? `<div class="trail-ask"><span>Undo ${can} change${can === 1 ? '' : 's'} that can be undone?</span><button type="button" class="btn sm" data-trail-leave>Leave it</button><button type="button" class="btn sm activity-primary" data-trail-all-yes data-trail-task="${escapeHtml(item.id)}">Undo ${can === 1 ? 'it' : `all ${can}`}</button></div>`
      : `<div class="trail-all"><button type="button" class="btn sm" data-trail-all data-trail-task="${escapeHtml(item.id)}">Undo all that can be</button></div>`;
  return `<div class="activity-field"><span class="activity-head">What it changed · ${rows.length} change${rows.length === 1 ? '' : 's'}</span><div class="trail">${rows.map(row).join('')}</div>${all}</div>`;
}

export function createActivityPanel({ $pill, $card, $review, $page, addError, showSection, openChat, getSessionId, addReport, reportReader, openDesk = null, token = '' }) {
  let today = { items: [], counts: { working: 0, needsYou: 0 }, notices: [], coming: [] };
  /** The page's tab: Runs, or Scheduled (board 5). */
  let pageTab = 'runs';
  /** Unseen notices the open card is showing: seen once the card closes. */
  let noticesShown = [];
  /** Schedule and watch cards in chats: tool call id -> { el, scheduleId, title }. */
  const scheduleCards = new Map();
  /** Job cards in chats: tool call id -> its element. */
  const jobCards = new Map();
  // Activity › Open (board "One Golaam", step 2): the jobs you gave Golaam, and what it follows.
  const openView = createOpenView({ addError, rerender: () => renderPage() });
  let all = null;
  let home = '';
  // What a run changed (board 5.1): a question waiting on one change or on Undo all ({task, ask}), and what Undo all said ({task, text}).
  let trailAsk = null;
  let trailSaid = null;
  let timer = null;
  let selected = null;
  // A research report open in the details (board "Report in its card"): { id, job, md }.
  let reading = null;
  // Running Research runs whose live card shows every source ("+ N more" pressed).
  const liveOpen = new Set();
  const titlesOpen = new Set(); // which long headings someone opened (long-title.mjs)
  /** The review open in "One last look", and whether it is being edited. */
  let open = null;
  /** The open review's hold on the yes and no keys (sections/trust.mjs). */
  let releaseAsk = null;
  let editing = false;
  /** A Stop waiting for its second click: the task's id. */
  let confirmingStop = null;
  /** Task cards in chats: tool call id -> { el, taskId, last }. */
  const cards = new Map();

  // The orb pulses while anything works (board 15).
  const orb = size => `<span class="activity-orb${today.counts.working ? ' is-live' : ''}" style="width:${size}px;height:${size}px" aria-hidden="true"></span>`;
  const partsHtml = parts => parts.map(p => (p.accent ? `<span class="activity-accent">${escapeHtml(p.text)}</span>${p.live ? '<span class="activity-live" aria-hidden="true"><span></span><span></span><span></span></span>' : ''}` : escapeHtml(p.text))).join(' · ');
  const time = ms => new Date(ms ?? Date.now()).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  const findItem = id => today.items.find(i => i.id === id) ?? all?.find(i => i.id === id);
  const pageOpen = () => $page && !$page.closest('.section')?.hidden;

  /** The question Stop asks, in place of the row or card it was clicked on. */
  // A chat's row stops the message it is answering (taskId), not the row.
  // A research stopped ends with no report (board "Steer a research run", T2a); a task keeps what it made.
  const stopAsk = item => `<div class="activity-stop-ask"><span>${item.kind === 'research' ? 'Stop it? No report is written; what it read stays in its card.' : 'Stop it? What it made so far is kept.'}</span><button type="button" class="activity-ghost" data-stop-cancel>Keep going</button><button type="button" class="activity-ghost is-danger" data-stop-yes="${escapeHtml(item.taskId ?? item.id)}">Stop it</button></div>`;
  const resumeButton = item => `<button type="button" class="activity-ghost activity-resume" data-resume="${escapeHtml(item.id)}" aria-label="Resume ${escapeHtml(item.title)}">${PLAY_ICON} Resume</button>`;
  const stopButton = item => `<button type="button" class="activity-ghost activity-stop" data-stop="${escapeHtml(item.id)}" aria-label="Stop ${escapeHtml(item.title)}">${STOP_ICON} Stop</button>`;

  // ---------- the pill and its card ----------

  function renderPill() {
    const parts = summaryParts(today);
    // Always there, as the board draws it: the only way to the Activity page,
    // so hiding it when nothing ran today hid the page too.
    $pill.hidden = false;
    $pill.classList.toggle('is-quiet', !parts.length);
    $pill.innerHTML = `${orb(14)}<span>Golaam${parts.length ? ` · ${partsHtml(parts)}` : ''}</span>`;
    $pill.setAttribute('aria-label', `Golaam activity: ${parts.map(p => p.text).join(', ') || 'nothing going'}`);
    $pill.setAttribute('aria-expanded', String(!$card.hidden));
    $pill.classList.toggle('is-active', pageOpen());
  }

  function needsRows(items) {
    return items.flatMap(item => item.reviews.map(review =>
      `<div class="activity-need"><div class="activity-need-text"><div class="activity-need-title">${escapeHtml(review.title)}</div><div class="activity-need-where">${escapeHtml(wherePath(review.where, item.cwd, home) || review.toolName)}</div></div><button type="button" class="btn activity-primary" data-review="${escapeHtml(review.id)}" data-task="${escapeHtml(review.taskId ?? item.id)}">Review</button></div>`)).join('');
  }

  /**
   * The card (board 15). Busy: Needs you, New, Working (each row says what it
   * is doing now), Done today, Coming up. Quiet: what was done last, what comes
   * next, the heartbeat. Brand new: one line on how to start. The header and
   * "Open all activity" stay put; what is between scrolls.
   */
  function renderCard() {
    if ($card.hidden) return;
    const parts = summaryParts(today);
    const busy = Boolean(today.counts.working || today.counts.needsYou);
    const needs = today.items.filter(i => i.reviews.length);
    const working = today.items.filter(i => !FINISHED.has(i.status));
    const done = today.items.filter(i => FINISHED.has(i.status));
    const head = text => `<div class="activity-head">${text}</div>`;
    const workingRow = item => {
      const line = workLine(item);
      const mark = line.phone ? `<span class="activity-work-tg">${TG_ICON}</span>` : '';
      const titleLine = `${mark}<span class="activity-work-title">${escapeHtml(line.title)}</span><span class="activity-dim">${escapeHtml(line.meta)}</span>`;
      if (confirmingStop === item.id) return `<div class="activity-work is-asking"><div class="activity-work-line">${titleLine}</div>${stopAsk(item)}</div>`;
      const bar = line.counted
        ? `<div class="activity-bar"><div style="width:${Math.max(line.percent, 2)}%"></div></div>`
        : `<div class="activity-bar${line.moving ? ' is-moving' : ''}"></div>`;
      return `<div class="activity-work"><div class="activity-work-line">${titleLine}${item.canStop ? stopButton(item) : ''}</div>${bar}<div class="activity-doing"><span class="activity-dot${line.moving || line.counted ? ' is-live' : ''}" aria-hidden="true"></span><span>${escapeHtml(line.doing)}</span></div></div>`;
    };
    const doneRow = item => {
      const ok = item.status === 'done';
      const paused = item.status === 'interrupted';
      const markIcon = ok ? DONE_ICON : paused ? PAUSE_ICON : CLOSE_ICON;
      return `<div class="activity-done${ok ? '' : ' is-not-done'}${paused ? ' is-paused' : ''}"><span class="activity-done-mark">${markIcon}</span><span class="activity-done-title">${escapeHtml(item.title)}${ok ? '' : ` · ${escapeHtml(taskState(item).toLowerCase())}`}</span>${item.canResume ? resumeButton(item) : ''}<span class="activity-done-time">${escapeHtml(time(item.ended))}</span></div>`;
    };
    // Quiet: the last things done, any day. A phone chat reads as one, with its messages.
    const lastRow = item => {
      const phone = item.kind === 'chat';
      // A chat deleted in Chats reads as its row on the page does (board 27 A).
      const title = phone && item.chatGone ? taskState(item) : phone ? `Telegram chat · ${item.messages ?? 1} message${item.messages === 1 ? '' : 's'}` : item.title;
      const markIcon = phone ? TG_ICON : item.status === 'done' ? DONE_ICON : item.status === 'interrupted' ? PAUSE_ICON : CLOSE_ICON;
      return `<div class="activity-done${phone ? ' is-phone' : item.status === 'done' ? '' : ' is-not-done'}${phone && item.chatGone ? ' is-gone' : ''}"><span class="activity-done-mark">${markIcon}</span><span class="activity-done-title is-strong">${escapeHtml(title)}</span><span class="activity-done-time">${escapeHtml(lastWhen(item.ended))}</span></div>`;
    };
    const more = done.length - CARD_DONE_ROWS;
    const notices = today.notices ?? [];
    noticesShown = notices.filter(n => !n.seen).map(n => n.id);
    const noticeRow = n => `<button type="button" class="sched-notice${n.seen ? '' : ' is-new'}" data-notice="${escapeHtml(n.id)}"><span class="sched-notice-title"><span class="sched-notice-icon">${SCHEDULE_ICONS[n.kind] ?? SCHEDULE_ICONS.schedule}</span>${escapeHtml(n.title)}</span><span class="sched-notice-detail">${escapeHtml(noticeDetail(n))}</span></button>`;
    const coming = today.coming ?? [];
    const comingRow = c => `<button type="button" class="sched-coming" data-open-scheduled="${escapeHtml(c.id)}"><span>${escapeHtml(c.title)}</span><span>${escapeHtml(c.nextRunAt ? shortWhen(c.nextRunAt) : c.every ?? '')}</span></button>`;
    const beat = today.heartbeat;
    const beatRow = beat ? `<div class="activity-done activity-beat"><span class="activity-done-mark">${SCHEDULE_ICONS.heartbeat}</span><span class="activity-done-title">${escapeHtml(beat.lastRunAt ? `On · looked at ${time(beat.lastRunAt)}${beat.quiet ? ', nothing to tell you' : ''}` : 'On · not looked yet')}</span></div>` : '';
    const last = today.last ?? [];

    let body;
    if (busy) {
      body = (needs.length ? head('Needs you') + needsRows(needs) : '') +
        (notices.length ? head('New') + notices.map(noticeRow).join('') : '') +
        (working.length ? head(`Working · ${working.length}`) + `<div class="activity-work-list">${working.map(workingRow).join('')}</div>` : '') +
        (done.length ? head('Done today') + done.slice(0, CARD_DONE_ROWS).map(doneRow).join('') + (more > 0 ? `<div class="activity-more">and ${more} more</div>` : '') : '') +
        (coming.length ? head('Coming up') + coming.map(comingRow).join('') : '');
    } else if (notices.length || last.length || coming.length || beat) {
      body = (notices.length ? head('New') + notices.map(noticeRow).join('') : '') +
        (last.length ? head('Last done') + last.map(lastRow).join('') : '') +
        (coming.length ? head('Coming up') + coming.map(comingRow).join('') : '') +
        (beat ? head('Keeping an eye out') + beatRow : '');
    } else {
      body = '<p class="activity-start">Nothing yet. Ask me in a chat to work on something in the background, or to check on something every morning, and it shows here.</p>';
    }

    // A redraw every few seconds must not throw the reader back to the top.
    const scrolled = $card.querySelector('.activity-body')?.scrollTop ?? 0;
    $card.innerHTML =
      `<div class="activity-top">${orb(38)}<div class="activity-top-text"><div class="activity-name">Golaam</div><div class="activity-sub${busy ? '' : ' is-quiet'}">${partsHtml(parts) || 'Quiet · nothing running'}</div></div><button type="button" class="icon-btn activity-close" data-close aria-label="Close activity">${CLOSE_ICON}</button></div>` +
      `<div class="activity-body">${body}</div>` +
      `<div class="activity-foot"><button type="button" class="activity-link" data-open-page>Open all activity</button><span class="activity-scroll-hint" aria-hidden="true">scroll for more ↓</span></div>`;
    const $body = $card.querySelector('.activity-body');
    $body.scrollTop = scrolled;
    showScrollHint();
  }

  /** "scroll for more ↓" while there is more below. */
  function showScrollHint() {
    const $body = $card.querySelector('.activity-body');
    if (!$body) return;
    $card.classList.toggle('has-more', $body.scrollHeight - $body.scrollTop - $body.clientHeight > 4);
  }
  // Scrolling does not bubble; catch it on the way down.
  $card.addEventListener('scroll', showScrollHint, true);

  /** "11:46 PM" today, "yesterday 7:12 PM", or the date. */
  function lastWhen(ms) {
    const label = dayLabel(ms);
    if (label === 'Today') return time(ms);
    return `${label === 'Yesterday' ? 'yesterday' : label} ${time(ms)}`;
  }

  // ---------- the Activity page ----------

  function renderPage() {
    if (!$page || !pageOpen()) return;
    // A Change form being filled in is not redrawn under the person's hands.
    if (pageTab === 'scheduled' && scheduled.isEditing() && $page.querySelector('.sched-form-field')) return;
    if (pageTab === 'open' && openView.isEditing() && $page.querySelector('[data-job-text]')) return;
    const count = scheduled.count();
    const open = openView.count();
    const tabs = `<div class="activity-tabs" role="tablist">${[['runs', 'Runs'], ['scheduled', `Scheduled${count ? ` · ${count}` : ''}`], ['open', `Open${open ? ` · ${open}` : ''}`]].map(([id, label]) => `<button type="button" role="tab" class="activity-tab${pageTab === id ? ' is-on' : ''}" aria-selected="${pageTab === id}" data-page-tab="${id}">${escapeHtml(label)}</button>`).join('')}</div>`;
    const top = `<div class="activity-page-top"><button type="button" class="activity-ghost" data-back>${BACK_ICON} Back to chat</button></div>` +
      `<header class="section-head"><h2>Activity</h2><p class="section-lede">Everything Golaam did in the background, the last 30 days.</p></header>` + tabs;
    if (pageTab === 'scheduled') {
      $page.innerHTML = top + scheduled.html();
      return;
    }
    if (pageTab === 'open') {
      $page.innerHTML = top + openView.html();
      return;
    }
    const items = all ?? today.items;
    if (!selected || !items.some(i => i.id === selected)) selected = items[0]?.id ?? null;
    const mark = item => item.kind === 'chat' && FINISHED.has(item.status) ? `<span class="activity-mark is-chat${item.chatGone ? ' is-gone' : ''}">${CHAT_ICON}</span>`
      : item.status === 'done' ? `<span class="activity-mark is-done">${DONE_ICON}</span>`
      : item.status === 'interrupted' ? `<span class="activity-mark is-paused">${PAUSE_ICON}</span>`
      : FINISHED.has(item.status) ? `<span class="activity-mark">${CLOSE_ICON}</span>`
        : `<span class="activity-mark is-going"></span>`;
    let lastDay = '';
    const list = items.map(item => {
      const label = dayLabel(item.ended ?? item.started ?? Date.now());
      const heading = label !== lastDay ? `<div class="activity-head">${escapeHtml(label)}</div>` : '';
      lastDay = label;
      const at = item.status === 'interrupted' && item.progress?.total ? ` · step ${taskStep(item).step} of ${item.progress.total}` : '';
      const sub = FINISHED.has(item.status) ? `${taskState(item)} · ${time(item.ended)}${at}` : taskState(item) + (item.reviews.length && item.status !== 'needs_you' ? ' · needs you' : '');
      return `${heading}<button type="button" class="activity-row${item.id === selected ? ' is-on' : ''}${item.chatGone && item.kind === 'chat' ? ' is-gone' : ''}" data-select="${escapeHtml(item.id)}">${mark(item)}<span class="activity-row-text"><span class="activity-row-title">${escapeHtml(item.title)}</span><span class="activity-row-sub">${escapeHtml(sub)}</span></span></button>`;
    }).join('');
    const item = items.find(i => i.id === selected);
    $page.innerHTML = top +
      (items.length
        ? `<div class="activity-page"><div class="activity-page-list">${list}</div><div class="activity-detail">${item ? detail(item) : ''}</div></div>`
        : `<p class="section-note">Nothing yet. When a chat hands long work to the background, or you start a Research run, it shows here.</p>`);
    fitLongTitles($page, titlesOpen);
    const host = $page.querySelector('.activity-report-host');
    if (host && reading) reportReader.mount(host, reading.job, reading.md, () => { reading = null; renderPage(); });
  }

  function detail(item) {
    const took = item.started && item.ended ? ` · took ${Math.max(1, Math.round((item.ended - item.started) / 60_000))} min` : '';
    const where = item.cwd ? ` · in ${escapeHtml(shortPath(item.cwd, home))}` : '';
    const why = item.status === 'interrupted' && item.error ? ` · ${escapeHtml(item.error.replace(/\.$/, '').replace(/^./, c => c.toLowerCase()))}` : '';
    const meta = item.kind === 'chat'
      ? `${taskState(item)}${FINISHED.has(item.status) ? ` · last ${dayLabel(item.ended ?? Date.now()).toLowerCase()}, ${time(item.ended)}` : ''}${where}`
      : item.status === 'interrupted'
      ? `${taskState(item)} ${dayLabel(item.ended ?? Date.now()).toLowerCase()}, ${time(item.ended)}${why}${where}`
      : FINISHED.has(item.status)
      // Board 5.1: work handed off or a routine runs with nobody watching (OpenBot's word for it).
      ? `${taskState(item)} ${dayLabel(item.ended ?? Date.now()).toLowerCase()}, ${time(item.ended)}${took}${where}${item.kind === 'task' && !item.chatTurn ? ' · nobody watching' : ''}`
      : `${taskState(item)}${item.live ? ` · ${liveHead(item.live)}` : ''}${where}`;
    const actions = [
      item.canResume ? `<button type="button" class="btn activity-primary" data-resume="${escapeHtml(item.id)}">${PLAY_ICON} Pick up where it stopped</button>` : '',
      (item.kind === 'task' || item.kind === 'chat') && item.origin?.sessionId && !item.chatGone ? `<button type="button" class="activity-ghost" data-open-chat="${escapeHtml(item.id)}">${CHAT_ICON} Open its chat</button>` : '',
      item.kind === 'chat' && item.chatGone ? `<button type="button" class="activity-ghost" data-forget-chat="${escapeHtml(item.id)}">Remove from Activity</button>` : '',
      item.kind === 'research' ? `<button type="button" class="activity-ghost" data-open-research>Open in Research</button>` : '',
      item.kind === 'render' ? `<button type="button" class="activity-ghost" data-open-studio>Open in Studio</button>` : '',
      // A research's Stop is on its card, with the other three (board "Steer a research run", T1a).
      item.canStop && confirmingStop !== item.id && !(item.kind === 'research' && item.live) ? stopButton(item) : '',
    ].join('');
    const field = (label, body) => `<div class="activity-field"><span class="activity-head">${label}</span>${body}</div>`;
    const files = filesWithTask(item);
    const decided = (item.decisions ?? []).map(d =>
      `<div class="activity-decided"><span class="activity-done-mark${d.decision === 'approve' ? '' : ' is-no'}">${d.decision === 'approve' ? DONE_ICON : CLOSE_ICON}</span><span class="activity-done-title">${d.auto && d.kind === 'web' ? 'Read a web page' : `${escapeHtml(d.decision === 'approve' ? (d.auto ? 'Allowed (always allow)' : 'Approved') : d.expired ? 'Declined (no answer in a day)' : 'Didn’t proceed')}: ${escapeHtml(d.title.toLowerCase())}`}${d.where ? ` ${escapeHtml(wherePath(d.where, item.cwd, home))}` : ''}</span><span>${escapeHtml(time(d.decidedAt))}</span></div>`).join('');
    // A running Research run: its live card under the bar (board "Research live card"), as in Research.
    const progress = !FINISHED.has(item.status) && item.live
      ? `<div class="activity-bar activity-detail-bar"><div style="width:${Math.max(taskStep(item).percent, 2)}%"></div></div>${liveHtml(item.live, { all: liveOpen.has(item.id), id: item.id, steer: item.steer })}`
      : !FINISHED.has(item.status) && (item.progress?.current || item.stage)
      ? `<div class="activity-bar activity-detail-bar"><div style="width:${Math.max(taskStep(item).percent, 2)}%"></div></div><div class="activity-dim">${escapeHtml(item.progress?.current || item.stage)}</div>` : '';
    // Where an interrupted task got to: its own to-do list, and the step it was on.
    const steps = item.status === 'interrupted' && item.progress?.steps?.length
      ? field('Where it got to', `<div class="activity-steps">${item.progress.steps.map(st => `<div class="activity-step is-${st.status}"><span class="activity-step-mark">${st.status === 'completed' ? DONE_ICON : st.status === 'in_progress' ? PAUSE_ICON : ''}</span><span>${escapeHtml(st.title)}</span></div>`).join('')}</div>`) : '';
    // Interrupted: the buttons sit on their own row under the title, as board 4 draws them.
    const top = item.status === 'interrupted'
      ? `<div class="activity-detail-top"><span class="task-card-icon">${item.kind === 'chat' ? CHAT_ICON : TASK_ICON}</span><div class="activity-detail-text"><div class="activity-detail-title long-title" data-long-title="${escapeHtml(item.id)}">${escapeHtml(item.title)}</div><div class="activity-dim">${meta}</div></div></div><div class="activity-actions">${actions}</div>`
      : `<div class="activity-detail-top"><span class="task-card-icon">${item.kind === 'chat' ? CHAT_ICON : TASK_ICON}</span><div class="activity-detail-text"><div class="activity-detail-title long-title" data-long-title="${escapeHtml(item.id)}">${escapeHtml(item.title)}</div><div class="activity-dim">${meta}</div></div><div class="activity-actions">${actions}</div></div>`;
    return top +
      (confirmingStop === item.id ? stopAsk(item) : '') +
      progress +
      (item.reviews.length ? field('Needs you', needsRows([item])) : '') +
      (item.result ? field(item.kind === 'chat' ? 'Its last reply' : 'What it did', `<div class="activity-result">${renderMarkdown(item.result)}</div>`) : '') +
      (item.resultFile && item.kind === 'research' && /report\.md$/i.test(item.resultFile) && reportReader
        ? field('Report', (reading?.id === item.id ? '<div class="activity-report-host"></div>' : `<button type="button" class="btn ghost" data-read-report="${escapeHtml(item.id)}">Read it</button>`) + `<span class="activity-file is-quiet">${FILE_ICON}${escapeHtml(shortPath(item.resultFile, home))}</span>`)
        : item.resultFile ? field(item.kind === 'render' ? 'Video' : 'Report', `<span class="activity-file">${FILE_ICON}${escapeHtml(shortPath(item.resultFile, home))}</span>`) : '') +
      trailHtml(item, { home, asking: trailAsk?.task === item.id ? trailAsk.ask : null }) +
      (trailSaid?.task === item.id ? `<p class="activity-note">${escapeHtml(trailSaid.text)}</p>` : '') +
      steps +
      (item.error && item.status !== 'interrupted' ? field(item.status === 'stopped' ? 'Stopped' : 'Why it did not finish', `<div>${escapeHtml(item.error)}</div>`) : '') +
      (files.length ? field('Files it made', `<div class="activity-files">${files.map(f => `<button type="button" class="activity-file is-link" title="${escapeHtml(f.path)}" data-file="${escapeHtml(f.path)}" data-file-task="${escapeHtml(f.taskId)}">${FILE_ICON}${escapeHtml(wherePath(f.path, item.cwd, home))}</button>`).join('')}</div>`) : '') +
      (decided ? field('What you decided', decided) : '') +
      (item.canResume ? `<p class="activity-note">It picks up from its own conversation, so it remembers what it did. Anything it was waiting for you to approve was not answered; it asks again if it still needs to.</p>` : '');
  }

  // ---------- a task's card in the chat ----------

  function renderCards() {
    for (const [, card] of cards) {
      if (!card.taskId) continue;
      const item = findItem(card.taskId) ?? card.last;
      if (!item) continue;
      card.last = item;
      const { total, percent } = taskStep(item);
      const running = !FINISHED.has(item.status);
      const detailText = item.status === 'done' ? (item.result || '').split('\n')[0]
        : item.status === 'failed' ? item.error
          : item.progress?.current || (item.status === 'needs_you' ? 'Waiting for your review in Activity' : '');
      const right = running ? `<span class="task-card-where">in background</span>${item.canStop && confirmingStop !== item.id ? stopButton(item) : ''}` : '';
      card.el.innerHTML =
        `<div class="task-card-top"><span class="task-card-icon">${TASK_ICON}</span><div class="task-card-text"><div class="task-card-title">${escapeHtml(item.title)}</div><div class="task-card-state">${escapeHtml(taskState(item))}</div></div>${right}</div>` +
        (confirmingStop === item.id ? stopAsk(item) : '') +
        (running || total ? `<div class="activity-bar task-card-bar"><div style="width:${item.status === 'done' ? 100 : Math.max(total ? percent : 0, 2)}%"></div></div>` : '') +
        (detailText ? `<div class="task-card-detail">${escapeHtml(detailText)}</div>` : '');
    }
  }

  function renderScheduleCards() {
    for (const [, card] of scheduleCards) {
      if (!card.scheduleId || !scheduled.loaded()) continue;
      const s = scheduled.find(card.scheduleId);
      // A matter just followed can be undone from its card (board "One Golaam", step 2).
      const undo = card.undoable && s ? '<button type="button" class="link-btn task-card-undo" data-card-undo>Undo</button>' : '';
      card.el.innerHTML = `<div class="task-card-top">${scheduleCardHtml(s ?? { ...card.last, removed: true })}${undo}</div>`;
      if (s) card.last = s;
    }
  }

  function render() {
    renderPill();
    renderCard();
    renderPage();
    renderCards();
    renderScheduleCards();
    if (open && !findItem(open.item.id)?.reviews.some(r => r.id === open.review.id)) closeReview();
  }

  // ---------- reading ----------

  let inFlight = false;
  /** A change heard while looking: look again once this look ends. */
  let again = false;
  async function refresh() {
    if (inFlight) { again = true; return; }
    inFlight = true;
    try {
      const res = await fetch('/api/activity').then(r => r.json());
      if (res.ok) today = { items: res.items, counts: res.counts, notices: res.notices ?? [], coming: res.coming ?? [], last: res.last ?? [], heartbeat: res.heartbeat ?? null };
      if ((pageOpen() && pageTab === 'scheduled') || !scheduled.loaded() || [...scheduleCards.values()].some(c => c.scheduleId && !c.last)) await scheduled.load();
      if (pageOpen() && !openView.isEditing()) await openView.load();
      if (pageOpen()) {
        const everything = await fetch('/api/activity/all').then(r => r.json());
        if (everything.ok) all = everything.items;
      }
      // 3 · B: what this chat said by itself when its task ended.
      const sessionId = getSessionId?.();
      if (sessionId && addReport) {
        const reports = await fetch(`/api/chat/reports?sessionId=${encodeURIComponent(sessionId)}`).then(r => r.json());
        for (const report of reports.reports ?? []) if (report.text) addReport(report.text, report.desk);
      }
    } catch { /* keep what is shown */ }
    inFlight = false;
    // The "Also look at…" box in an open research keeps its words and focus.
    keepSteerFocus($page, render);
    schedule();
    if (again) { again = false; void refresh(); }
  }

  // The server says when anything in Golaam's activity changes: look at once,
  // rather than wait up to 30 seconds (a short phone reply came and went unseen).
  try {
    const changes = pageStream('/api/activity/changes', token);
    changes.addEventListener('changed', () => void refresh());
  } catch { /* the timer below still looks */ }

  function schedule() {
    clearTimeout(timer);
    const busy = today.counts.working || today.counts.needsYou || !$card.hidden || pageOpen()
      || [...cards.values()].some(c => c.taskId && !FINISHED.has(c.last?.status));
    timer = setTimeout(refresh, busy ? 3000 : 30_000);
  }

  /** The unseen notices the card showed, now seen. */
  function markSeen(ids) {
    if (!ids.length) return;
    today.notices = (today.notices ?? []).map(n => (ids.includes(n.id) ? { ...n, seen: true } : n));
    fetch('/api/activity/notices/seen', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ids }) }).catch(() => {});
  }

  function toggleCard(force) {
    const show = force ?? $card.hidden;
    if (!show && !$card.hidden) markSeen(noticesShown);
    $card.hidden = !show;
    confirmingStop = null;
    render();
    if (show) void refresh();
  }

  function openScheduled(id) {
    toggleCard(false);
    pageTab = 'scheduled';
    if (id) scheduled.select(id);
    showSection('activity');
    render();
    void refresh();
  }

  function openPage(id) {
    toggleCard(false);
    pageTab = 'runs';
    if (id) selected = id;
    showSection('activity');
    all = null;
    render();
    void refresh();
  }

  // ---------- One last look ----------

  function openReview(taskId, reviewId) {
    // A chat's row holds its messages' reviews: find the row by the review.
    const rows = [...today.items, ...(all ?? [])];
    const item = findItem(taskId) ?? rows.find(i => i.reviews.some(r => r.id === reviewId));
    const review = item?.reviews.find(r => r.id === reviewId);
    if (!review) return;
    open = { item, review };
    editing = false;
    drawReview();
    $review.hidden = false;
    // Board 7: the focus on the dialog, never on its yes (an Enter said yes); the yes asleep a moment;
    // Ctrl+Enter says yes, Esc closes as before (the review waits, nothing is decided).
    $review.querySelector('.review-dialog')?.focus();
    wake([$review.querySelector('[data-decide="approve"]')]);
    releaseAsk?.();
    releaseAsk = holdAsk(`review:${review.id}`, closeReview, () => $review.querySelector('[data-decide="approve"]'));
  }

  function closeReview() {
    releaseAsk?.();
    releaseAsk = null;
    open = null;
    editing = false;
    $review.hidden = true;
  }

  function drawReview() {
    const { item, review } = open;
    const preview = reviewPreview(review);
    const box = editing && preview.editable
      ? `<textarea class="review-edit" aria-label="Change what it will ${preview.editable === 'command' ? 'run' : 'write'}" spellcheck="false">${escapeHtml(preview.full)}</textarea>`
      : preview.text ? `<div class="review-box">${escapeHtml(preview.text)}</div>` : '';
    const onWeb = review.kind === 'web' || review.kind === 'browser';
    const where = review.where ? (onWeb ? review.where : shortPath(review.where, home)) : item.cwd ? shortPath(item.cwd, home) : '';
    // Golaam's browser acting (board 18): the page as it looked, the element ringed, and what it will do.
    const picture = review.picture
      ? `<div class="review-picture"><img alt="The page, with what it will act on ringed" src="/api/activity/review-picture?task=${encodeURIComponent(review.taskId ?? item.id)}&review=${encodeURIComponent(review.id)}&token=${encodeURIComponent(token)}"></div>` : '';
    const allow = review.allowDir && (review.kind === 'write' || review.kind === 'edit')
      ? `<label class="review-allow"><input type="checkbox" data-always> Always allow this task to save files in ${escapeHtml(shortPath(review.allowDir, home))}</label>` : '';
    // Board 7: what it is for, as the person's own words only when they are theirs (tasks.ts reviewWords).
    const asked = review.asked ? `<div class="review-field"><span class="review-label">${review.yours ? 'You asked' : 'The task'}</span><span class="review-asked">${escapeHtml(review.asked)}</span></div>` : '';
    $review.innerHTML =
      `<div class="review-dialog" role="dialog" aria-modal="true" aria-labelledby="review-title" tabindex="-1">` +
        `<div class="review-top"><div><h2 id="review-title">One last look</h2><div class="review-lede">A background task wants to do this. Nothing happens until you decide.</div></div><button type="button" class="icon-btn" data-close-review aria-label="Close">${CLOSE_ICON}</button></div>` +
        `<div class="review-body">` +
          `<div class="review-what"><span class="review-icon">${kindIcon(review.kind)}</span><div><div class="review-title">${escapeHtml(review.title)}</div><div class="review-from">${escapeHtml(review.toolName)} · from “${escapeHtml(item.title)}”</div></div></div>` +
          asked +
          (where ? `<div class="review-field"><span class="review-label">Where</span><span class="review-where">${escapeHtml(where)}</span></div>` : '') +
          picture +
          (review.detail ? `<div class="review-field"><span class="review-label">What it will do</span><span>${escapeHtml(review.detail)}</span></div>` : '') +
          (review.why ? `<div class="review-field"><span class="review-label">Golaam says why</span><span>${escapeHtml(review.why)}</span></div>` : '') +
          (box ? `<div class="review-field review-field-box">${preview.label ? `<span class="review-label">${escapeHtml(editing ? preview.label.replace(' · first lines', '') : preview.label)}</span>` : ''}${box}</div>` : '') +
          allow +
        `</div>` +
        // Board 7: [no] [the middle ones] [yes named by what it does]; the keys and the wait in words.
        `<div class="review-foot"><span class="review-expiry">${keysHint('closes')}<span class="review-wait">${escapeHtml(expiryText(review.expires))}</span></span>` +
          `<button type="button" class="btn" data-decide="decline">${escapeHtml(review.no ?? 'Don’t proceed')}</button>` +
          (review.kind === 'browser' ? `<button type="button" class="btn" data-browser-take>Take control</button>` : '') +
          (preview.editable ? `<button type="button" class="btn" data-edit>${editing ? 'Undo edit' : 'Edit'}</button>` : '') +
          `<button type="button" class="btn activity-primary" data-decide="approve">${escapeHtml(review.yes ?? 'Approve')}</button>` +
        `</div>` +
      `</div>`;
  }

  async function decide(decision) {
    const { item, review } = open;
    const preview = reviewPreview(review);
    const edited = editing && preview.editable ? $review.querySelector('.review-edit')?.value : undefined;
    const body = { decision, alwaysAllow: Boolean($review.querySelector('[data-always]')?.checked) };
    if (decision === 'approve' && edited !== undefined) body[preview.editable] = edited;
    closeReview();
    try {
      const res = await fetch(`/api/activity/tasks/${encodeURIComponent(review.taskId ?? item.id)}/reviews/${encodeURIComponent(review.id)}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      }).then(r => r.json());
      if (!res.ok) addError(res.error || 'That review could not be answered.');
    } catch {
      addError('That review could not be answered.');
    }
    void refresh();
  }

  /** One change undone (board 5.1); a file changed since asks first, in place. */
  async function undoChange(task, n, force) {
    const answer = await fetch(`/api/activity/tasks/${encodeURIComponent(task)}/undo?n=${n}${force ? '&force=1' : ''}`, { method: 'POST' })
      .then(r => r.json()).catch(() => ({ ok: false, error: 'Golaam could not be reached.' }));
    trailAsk = answer.ask ? { task, ask: { n, text: answer.ask } } : null;
    trailSaid = null;
    if (!answer.ok && !answer.ask) addError(answer.error || 'It could not be undone.');
    await refresh();
    showTrailAsk();
  }

  /** A question on a change is brought into view, above the typing box (found live, board 5.1). */
  function showTrailAsk() {
    if (trailAsk) $page.querySelector('.trail-ask')?.scrollIntoView({ block: 'nearest' });
  }

  /** Undo all that can be: what changed since the run is left for its own question, and said. */
  async function undoEverything(task) {
    const answer = await fetch(`/api/activity/tasks/${encodeURIComponent(task)}/undo?all=1`, { method: 'POST' })
      .then(r => r.json()).catch(() => ({ ok: false, error: 'Golaam could not be reached.' }));
    trailAsk = null;
    if (!answer.ok) addError(answer.error || 'It could not be undone.');
    else trailSaid = { task, text: `Undone: ${answer.undone}.${answer.asked ? ` ${answer.asked} changed after the run: Undo each to choose.` : ''}` };
    await refresh();
  }

  async function resume(id) {
    try {
      const res = await fetch(`/api/activity/tasks/${encodeURIComponent(id)}/resume`, { method: 'POST' }).then(r => r.json());
      if (!res.ok) addError(res.error || 'That task could not be picked up.');
    } catch {
      addError('That task could not be picked up.');
    }
    void refresh();
  }

  async function stop(id) {
    confirmingStop = null;
    render();
    try {
      const res = await fetch(`/api/activity/tasks/${encodeURIComponent(id)}/stop`, { method: 'POST' }).then(r => r.json());
      if (!res.ok) addError(res.error || 'That task could not be stopped.');
    } catch {
      addError('That task could not be stopped.');
    }
    void refresh();
  }

  /** Remove from Activity: a phone chat whose chat was deleted (board 26 B). */
  async function forgetChat(id) {
    try {
      const res = await fetch(`/api/activity/chats/${encodeURIComponent(id)}/forget`, { method: 'POST' }).then(r => r.json());
      if (!res.ok) addError(res.error || 'That could not be removed from Activity.');
    } catch {
      addError('That could not be removed from Activity.');
    }
    void refresh();
  }

  // ---------- a file it made (board 13) ----------

  const FOLDER_ICON = '<svg viewBox="0 0 24 24" width="13" height="13" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg>';
  const EXT_ICON = '<svg viewBox="0 0 24 24" width="12" height="12" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 3h7v7"/><path d="M10 14L21 3"/><path d="M21 14v5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5"/></svg>';
  const $file = document.createElement('div');
  $file.className = 'review-overlay';
  $file.hidden = true;
  document.body.appendChild($file);
  let fileOpen = null;

  async function openFile(taskId, path) {
    fileOpen = { taskId, path };
    const q = `task=${encodeURIComponent(taskId)}&path=${encodeURIComponent(path)}`;
    $file.innerHTML = `<div class="review-dialog file-dialog" role="dialog" aria-modal="true" aria-label="File"><div class="review-body"><p class="activity-note">Opening…</p></div></div>`;
    $file.hidden = false;
    let file;
    try {
      file = await fetch(`/api/activity/file?${q}`).then(r => r.json());
    } catch {
      file = { ok: false, error: 'The file could not be read.' };
    }
    if (fileOpen?.path !== path) return;
    if (!file.ok) {
      $file.innerHTML = `<div class="review-dialog file-dialog" role="dialog" aria-modal="true" aria-label="File"><div class="review-top"><div><h2>${escapeHtml(path.split(/[\\/]/).pop() ?? '')}</h2><div class="review-lede">${escapeHtml(file.error)}</div></div><button type="button" class="icon-btn" data-file-close aria-label="Close">${CLOSE_ICON}</button></div></div>`;
      return;
    }
    fileOpen.canOpen = file.canOpen;
    $file.innerHTML =
      `<div class="review-dialog file-dialog" role="dialog" aria-modal="true" aria-labelledby="file-title">` +
        `<div class="review-top file-top"><span class="review-icon">${FILE_ICON}</span><div><h2 id="file-title">${escapeHtml(file.name)}</h2><div class="review-lede file-meta">${escapeHtml(shortPath(file.dir, home))} · ${escapeHtml(fileSize(file.size))} · ${escapeHtml(time(file.modified))}</div></div><button type="button" class="icon-btn" data-file-close aria-label="Close">${CLOSE_ICON}</button></div>` +
        `<div class="file-body">${previewBody(file, `/api/activity/file/raw?${q}&token=${encodeURIComponent(token)}`)}${file.truncated ? '<p class="activity-note">Only the start is shown here.</p>' : ''}</div>` +
        `<div class="review-foot"><span class="review-expiry"></span><button type="button" class="btn" data-file-reveal>${FOLDER_ICON} Show in folder</button>${file.canOpen ? `<button type="button" class="btn" data-file-launch>${EXT_ICON} Open</button>` : ''}<button type="button" class="btn activity-primary" data-file-close>Done</button></div>` +
      `</div>`;
    $file.querySelector('[data-file-close]')?.focus();
  }

  function closeFile() {
    fileOpen = null;
    $file.hidden = true;
    $file.innerHTML = '';
  }

  async function fileAction(action) {
    if (!fileOpen) return;
    try {
      const res = await fetch(`/api/activity/file/${action}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ taskId: fileOpen.taskId, path: fileOpen.path }) }).then(r => r.json());
      if (!res.ok) addError(res.error || 'That could not be done.');
    } catch {
      addError('That could not be done.');
    }
  }

  $file.addEventListener('click', event => {
    if (event.target === $file || event.target.closest('[data-file-close]')) closeFile();
    else if (event.target.closest('[data-file-reveal]')) void fileAction('reveal');
    else if (event.target.closest('[data-file-launch]')) void fileAction('open');
  });

  // ---------- events: one handler for every surface this draws ----------

  // Steering a running research from its open card (board "Steer a research run", T1a).
  const steering = {
    redraw: () => keepSteerFocus($page, renderPage),
    refresh: () => void refresh(),
    error: message => addError(message),
    // A paper draft's outline is edited against the run's own (board "Paper draft").
    liveOf: id => findItem(id)?.live,
  };

  function onClick(event) {
    const t = event.target;
    const hit = selector => t.closest(selector);
    if (hit('[data-close]')) { toggleCard(false); return true; }
    if (hit('[data-open-page]')) { openPage(); return true; }
    const tab = hit('[data-page-tab]');
    if (tab) { pageTab = tab.dataset.pageTab; render(); void refresh(); if (pageTab === 'open') void openView.load(); return true; }
    if (pageTab === 'open' && hit('[data-follow-close], [data-follow-reopen], [data-job-remove], [data-job-change], [data-job-cancel], [data-job-save]')) { void openView.click(event.target, $page); return true; }
    const notice = hit('[data-notice]');
    if (notice) {
      const n = (today.notices ?? []).find(x => x.id === notice.dataset.notice);
      markSeen([notice.dataset.notice]);
      // What the desk tells (the look, the briefing, reminders, watches) is said in Golaam's chat: opened there.
      if (openDesk && n && DESK_NOTICES.has(n.kind)) { toggleCard(false); void openDesk(n.id); }
      else if (n?.taskId) openPage(n.taskId);
      else openScheduled(n?.scheduleId);
      return true;
    }
    const upcoming = hit('[data-open-scheduled]');
    if (upcoming) { openScheduled(upcoming.dataset.openScheduled); return true; }
    const review = hit('[data-review]');
    if (review) { openReview(review.dataset.task, review.dataset.review); return true; }
    const resumeBtn = hit('[data-resume]');
    if (resumeBtn) { void resume(resumeBtn.dataset.resume); return true; }
    // What a run changed (board 5.1): Undo one, Undo anyway after its question, Undo all after its one question.
    const undoOne = hit('[data-trail-undo]') ?? hit('[data-trail-anyway]');
    if (undoOne) { void undoChange(undoOne.dataset.trailTask, Number(undoOne.dataset.trailUndo ?? undoOne.dataset.trailAnyway), Boolean(undoOne.dataset.trailAnyway)); return true; }
    if (hit('[data-trail-leave]')) { trailAsk = null; render(); return true; }
    const allAsk = hit('[data-trail-all]');
    if (allAsk) { trailAsk = { task: allAsk.dataset.trailTask, ask: { all: true } }; render(); showTrailAsk(); return true; }
    const allYes = hit('[data-trail-all-yes]');
    if (allYes) { void undoEverything(allYes.dataset.trailTask); return true; }
    const stopBtn = hit('[data-stop]');
    if (stopBtn) { confirmingStop = stopBtn.dataset.stop; render(); return true; }
    if (hit('[data-stop-cancel]')) { confirmingStop = null; render(); return true; }
    const yes = hit('[data-stop-yes]');
    if (yes) { void stop(yes.dataset.stopYes); return true; }
    const pick = hit('[data-select]');
    if (pick) { selected = pick.dataset.select; confirmingStop = null; render(); return true; }
    if (hit('[data-back]')) { showSection('chat'); render(); return true; }
    const madeFile = hit('[data-file]');
    if (madeFile) { void openFile(madeFile.dataset.fileTask, madeFile.dataset.file); return true; }
    const forget = hit('[data-forget-chat]');
    if (forget) { void forgetChat(forget.dataset.forgetChat); return true; }
    const chat = hit('[data-open-chat]');
    if (chat) {
      const item = findItem(chat.dataset.openChat);
      if (item?.origin?.sessionId) { openChat(item.origin.sessionId, item.title); showSection('chat'); }
      return true;
    }
    if (hit('[data-open-research]')) { showSection('reach'); return true; }
    if (hit('[data-live-more]') && selected) { liveOpen.add(selected); renderPage(); return true; }
    if (steerClick(t, steering)) return true;
    const read = hit('[data-read-report]');
    if (read) {
      const item = findItem(read.dataset.readReport);
      if (!item?.resultFile) return true;
      const dir = item.resultFile.replace(/[\\/]report\.md$/i, '');
      fetch(`/api/research/report?dir=${encodeURIComponent(dir)}`)
        .then(res => (res.ok ? res.text() : Promise.reject(new Error(`${res.status}`))))
        .then(md => {
          // The run's folder too, for Save as PDF or Word (board "Save as PDF, Word or Markdown").
          reading = { id: item.id, job: { topic: item.title.replace(/^Research:\s*/i, ''), started: item.started, report: item.resultFile, dir: String(item.resultFile ?? '').replace(/[\\/][^\\/]*$/, '') }, md };
          renderPage();
        })
        .catch(err => addError(`The report could not be read: ${err.message}`));
      return true;
    }
    if (hit('[data-open-studio]')) { showSection('studio'); return true; }
    return false;
  }

  $pill.addEventListener('click', event => {
    event.stopPropagation();
    toggleCard();
  });
  $card.addEventListener('click', event => {
    event.stopPropagation();
    onClick(event);
  });
  $page?.addEventListener('click', event => {
    if (onClick(event)) return;
    if (pageTab === 'scheduled') void scheduled.onClick(event, $page);
  });
  $page?.addEventListener('change', event => { if (pageTab === 'scheduled') scheduled.onChange(event, $page); });
  // Typing in an open research's "Also look at…" (board "Steer a research run").
  $page?.addEventListener('input', event => steerInput(event, steering));
  $page?.addEventListener('keydown', event => steerInput(event, steering));
  // A schedule's row is a button to the keyboard too.
  $page?.addEventListener('keydown', event => {
    if ((event.key === 'Enter' || event.key === ' ') && event.target.matches?.('[data-sched-select]')) {
      event.preventDefault();
      event.target.click();
    }
  });
  document.addEventListener('click', event => {
    if (!$card.hidden && !$card.contains(event.target) && $review.hidden) toggleCard(false);
  });
  $review.addEventListener('click', event => {
    if (event.target === $review || event.target.closest('[data-close-review]')) { closeReview(); return; }
    const choice = event.target.closest('[data-decide]');
    if (choice) { void decide(choice.dataset.decide); return; }
    if (event.target.closest('[data-edit]')) {
      editing = !editing;
      drawReview();
      $review.querySelector('.review-edit')?.focus();
    }
  });
  document.addEventListener('keydown', event => {
    if (event.key !== 'Escape') return;
    // Whatever it closes, the key is used (preventDefault): the chat's Esc then stops no answer (break-it H1).
    if (!$file.hidden) { event.preventDefault(); closeFile(); return; }
    if (!$review.hidden) { event.preventDefault(); closeReview(); }
    else if (confirmingStop) { event.preventDefault(); confirmingStop = null; render(); }
    else if (!$card.hidden) { event.preventDefault(); toggleCard(false); }
  });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) void refresh(); });

  const scheduled = createScheduledView({
    getHome: () => home,
    addError,
    refresh: render,
    openRun: id => { pageTab = 'runs'; selected = id; all = null; render(); void refresh(); },
  });

  fetch('/api/workspaces').then(r => r.json()).then(d => { home = d.home || ''; render(); }).catch(() => {});
  void refresh();

  return {
    /** Closes the card, as its ✕ does (one pop-up at a time: chat.js). */
    closeCard: () => toggleCard(false),
    /** A Delegate call in the chat: its card, in place of the plain tool block. */
    addTaskCard(body, toolId, input) {
      const el = document.createElement('div');
      el.className = 'task-card';
      el.innerHTML = `<div class="task-card-top"><span class="task-card-icon">${TASK_ICON}</span><div class="task-card-text"><div class="task-card-title">${escapeHtml(input?.title ?? 'Background task')}</div><div class="task-card-state">Starting&hellip;</div></div></div>`;
      el.addEventListener('click', onClick);
      body.appendChild(el);
      cards.set(toolId, { el, taskId: null, last: null });
    },
    /** A Schedule call that sets one up (board 6): its card, in place of the plain tool block. */
    addScheduleCard(body, toolId, input) {
      const el = document.createElement('div');
      el.className = 'task-card sched-card';
      el.innerHTML = `<div class="task-card-top"><span class="sched-icon">${SCHEDULE_ICONS[input?.action === 'watch' ? 'watch' : 'schedule']}</span><div class="task-card-text"><div class="task-card-title">${escapeHtml(input?.title ?? 'Schedule')}</div><div class="task-card-state">${escapeHtml(input?.url ? hostOf(input.url) : 'Setting it up')}&hellip;</div></div></div>`;
      const follow = input?.action === 'track';
      el.addEventListener('click', async event => {
        const card = scheduleCards.get(toolId);
        if (!card?.scheduleId) return;
        if (event.target.closest('[data-card-undo]')) {
          event.stopPropagation();
          card.undoable = false;
          try { await fetch(`/api/activity/schedules/${encodeURIComponent(card.scheduleId)}/remove`, { method: 'POST' }); } catch { addError('It could not be undone.'); }
          await scheduled.load();
          render();
          return;
        }
        if (follow) { pageTab = 'open'; openPage(); void openView.load(); }
        else openScheduled(card.scheduleId);
      });
      body.appendChild(el);
      scheduleCards.set(toolId, { el, scheduleId: null, last: null, undoable: follow });
    },
    /** A job given in the chat (board "One Golaam", step 2): its card, with Undo. */
    addJobCard(body, toolId, input) {
      const el = document.createElement('div');
      el.className = 'task-card sched-card';
      const text = String(input?.job ?? '').replace(/\s+/g, ' ').trim();
      el.innerHTML = `<div class="task-card-top"><span class="sched-icon">${SCHEDULE_ICONS.heartbeat}</span><div class="task-card-text"><div class="task-card-title">Job: ${escapeHtml(text || 'a job')}</div><div class="task-card-state">a job you gave Golaam · in Activity › Open</div></div><button type="button" class="link-btn task-card-undo" data-card-undo>Undo</button></div>`;
      el.addEventListener('click', async event => {
        if (event.target.closest('[data-card-undo]')) {
          event.stopPropagation();
          event.target.closest('[data-card-undo]').remove();
          try {
            const res = await fetch('/api/activity/jobs', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'remove', text }) }).then(r => r.json());
            el.querySelector('.task-card-state').textContent = res.ok ? 'removed' : (res.error || 'It could not be undone.');
          } catch { addError('It could not be undone.'); }
          return;
        }
        pageTab = 'open';
        openPage();
        void openView.load();
      });
      body.appendChild(el);
      jobCards.set(toolId, el);
    },
    hasTaskCard: toolId => cards.has(toolId) || scheduleCards.has(toolId) || jobCards.has(toolId),
    /** The hand-off's answer: the task's id, which the card then follows. */
    bindTaskCard(toolId, content, isError) {
      const text = typeof content === 'string' ? content : Array.isArray(content) ? content.map(c => c?.text ?? '').join('') : '';
      const job = jobCards.get(toolId);
      if (job) {
        if (isError) { job.querySelector('.task-card-state').textContent = text || 'It could not be kept.'; job.classList.add('is-failed'); job.querySelector('[data-card-undo]')?.remove(); }
        return;
      }
      const sched = scheduleCards.get(toolId);
      if (sched) {
        const id = /\bId (s_[a-z0-9]+_[0-9a-f]{6})\b/.exec(text)?.[1];
        if (isError || !id) {
          sched.el.querySelector('.task-card-state').textContent = text || 'It could not be set up.';
          sched.el.classList.add('is-failed');
          return;
        }
        sched.scheduleId = id;
        void scheduled.load().then(render);
        return;
      }
      const card = cards.get(toolId);
      if (!card) return;
      const id = /\(task (t_[a-z0-9]+_[0-9a-f]{6})\)/.exec(text)?.[1];
      if (isError || !id) {
        card.el.querySelector('.task-card-state').textContent = text || 'It could not be started.';
        card.el.classList.add('is-failed');
        return;
      }
      card.taskId = id;
      void refresh();
    },
    /** Called when the Activity page is shown. */
    drawPage: () => { all = null; render(); void refresh(); },
    refresh,
  };
}
