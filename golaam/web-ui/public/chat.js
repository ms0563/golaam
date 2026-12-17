// golaam-web client. Streams Server-Sent Events from /api/chat and renders
// assistant text, tool calls and tool results in a ChatGPT-style layout.
//
// The pure parts — markdown, highlighting, formatting, and the Play helpers
// that map a stream to a label or a storage key — live in chat-format.mjs so
// they can be imported and tested. This file cannot be: it reaches for ~74
// elements by id at module scope. See web-ui/public/chat-format.test.mjs.
//
// A section that stands on its own lives in sections/, as a factory handed
// what it needs from this file: sections/connections.mjs is Settings →
// Connections and the status bar's connection count; sections/play.mjs is Play;
// sections/studio.mjs is Studio's renders and settings; sections/engines.mjs is
// Settings → Pictures and Videos; sections/research.mjs is Reach's research runs;
// sections/dictation.mjs is the microphone; sections/approvals.mjs is a turn's
// questions (the fallback dialog, approvals, Claude's question cards);
// sections/usage.mjs is the plan-usage strip; sections/models.mjs is the provider
// and model pickers; sections/transcript.mjs draws the conversation itself;
// sections/rail.mjs is the rail and what each section shows;
// sections/settings.mjs is Settings and the status bar along the bottom.
import { pageToken } from './page-token.mjs';
import { watchPictures } from './md-pictures.mjs';
import {
  answerModelLine,
  bytesFmt,
  escapeHtml,
  renderMarkdown,
} from './chat-format.mjs';
import { createReportReader } from './sections/report-reader.mjs';
import { closeOpenPopup } from './sections/popup.mjs';
import { reportHtml } from './sections/report.mjs';
import { createConnections } from './sections/connections.mjs';
import { createProviderPicker } from './sections/provider-picker.mjs';
import { createClaudePlan } from './sections/claude-plan.mjs';
import { FIRST_SETUP_ON, createFirstSetup } from './sections/first-setup.mjs';
import { enterSends } from './sections/command-menu.mjs';
import { createPlay } from './sections/play.mjs';
import { createStudio } from './sections/studio.mjs';
import { createStudioPage } from './sections/studio-page.mjs';
import { createProjectDock } from './sections/project-dock.mjs';
import { createEditRoom } from './sections/edit-room.mjs';
import { createPostRoom } from './sections/post-room.mjs';
import { createEngines } from './sections/engines.mjs';
import { createResearch, startQuery } from './sections/research.mjs';
// Board "Research live card": research.mjs and activity.mjs draw it; imported here as every section is.
import { liveHtml } from './sections/research-live.mjs';
import { createDictation } from './sections/dictation.mjs';
import { createApprovals } from './sections/approvals.mjs';
// Board "Mail at the desk": the email's ask card; approvals.mjs draws it, imported here as every section is.
import { emailCardHtml } from './sections/send-email.mjs';
import { learnCardHtml } from './sections/learn-skill.mjs';
// Board 7, the trust card: every ask card's keys, facts and wake; approvals.mjs and browser.mjs use it, imported here as every section is.
import { keysHint } from './sections/trust.mjs';
// A Mail step in words (board "Mail at the desk"): tool-views.mjs uses it, imported here as every section is.
import { mailStep } from './sections/mail-steps.mjs';
import { FORM_OPEN } from './sections/form-fill.mjs';
import { MADE_REVEAL } from './sections/made-document.mjs';
import { createUsage } from './sections/usage.mjs';
import { createContextMeter, TIDIED } from './sections/context.mjs';
import { createSentSearch } from './sections/sent-search.mjs';
import { btwQuestion, createBtw } from './sections/btw.mjs';
import { createStats } from './sections/stats.mjs';
import { createChatFiles } from './sections/chat-files.mjs';
import { createKeysPanel } from './sections/keybindings.mjs';
import { CHAT_COLORS, COLOR_CHOICES, cleanColor, colorDotHtml } from './sections/chat-color.mjs';
import { createWelcome } from './sections/welcome.mjs';
import { tagNotice } from './sections/history.mjs';
import { createSpend } from './sections/spend.mjs';
import { createStatusLine } from './sections/status-line.mjs';
import { createPermissionRules } from './sections/permissions.mjs';
import { createModels } from './sections/models.mjs';
import { createLocalModels } from './sections/local-models.mjs';
import { createTranscript, DESK_ROLE } from './sections/transcript.mjs';
import { drawDeskFacts } from './sections/desk-facts.mjs';
// Activity › Open's own module (sections/activity.mjs draws the tab); named here as every section is (imports.test.mjs).
import { closable } from './sections/open.mjs';
import { HINT_AFTER_MS, nextHint } from './sections/hints.mjs';
import { createRail } from './sections/rail.mjs';
import { freshChatHtml, noModelHtml } from './sections/chat-places.mjs';
import { refreshJobSteps } from './sections/job-steps.mjs';
import { createYou } from './sections/studies.mjs';
import { createAsk } from './sections/understand.mjs';
import { createRoads, UNCHECKED } from './sections/roads.mjs';
import { createFound } from './sections/found.mjs';
import { createTracking } from './sections/tracking.mjs';
import { createSettings } from './sections/settings.mjs';
import { parseOpen } from './open-link.mjs';
import { pageStream } from './page-channel.mjs';
import { appWindowClasses, tellTopbar } from './sections/app-window.mjs';

// In the Golaam app the top bar is the window's title bar (sections/app-window.mjs).
document.documentElement.classList.add(...appWindowClasses());
import { createHistory } from './sections/history.mjs';
import { createAnswering, emptyAfterRetry, escStops, retryWords } from './sections/answering.mjs';
import { createUploads, uploadingWords, waitingWords } from './sections/uploads.mjs';
import { GONE_WORDS, createGolaamLink, goneCard } from './sections/golaam-gone.mjs';
import { STILL_ANSWERING, createTabChat } from './sections/tab-chat.mjs';
import { createWorkspacePicker } from './sections/workspace.mjs';
import { createOffRecord } from './sections/off-record.mjs';
import { createGallery } from './sections/gallery.mjs';
import { createStoragePanel } from './sections/storage.mjs';
import { createMemoryPanel } from './sections/memory.mjs';
import { createBackgroundPanel, prettyModelId } from './sections/scheduled.mjs';
import { createMailPanel } from './sections/your-mail.mjs';
import { createTelegramPanel } from './sections/telegram.mjs';
import { createActivityPanel } from './sections/activity.mjs';
import { createBrowserCards } from './sections/browser.mjs';
import { createBrowserSettings } from './sections/browser-settings.mjs';
import { createBrowserDock } from './sections/browser-dock.mjs';
import { enhanceAll } from './sections/listbox.mjs';
import { botLabel, createBots } from './sections/bots.mjs';
import { createBotChat } from './sections/bot-chat.mjs';
import { createBackups } from './sections/backups.mjs';

// Defuse any leftover service workers from previous projects on this origin
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.getRegistrations().then(regs => {
    if (regs.length) {
      Promise.all(regs.map(r => r.unregister())).then(() => location.reload());
    }
  });
}

// ---------- auth token ----------
// Every /api request needs Golaam's key. An opener gives this page a one-time
// ?code= (never the key itself: security L2), swapped once for the key; a
// screen's printed address still gives ?token=. Either leaves the address bar
// at once, and the key is kept in sessionStorage so a refresh still works
// (page-token.mjs).
const TOKEN = await pageToken({
  href: location.href,
  storage: sessionStorage,
  replace: address => history.replaceState(null, '', address),
});

// Pictures written into an answer (![…](a picture on this computer)), filled in from Golaam's own
// folders wherever an answer is drawn (md-pictures.mjs; film R, 2026-11-27).
watchPictures(document.body, TOKEN);

// While this page is open it holds one stream, so "While Golaam is open"
// (Settings › Background) counts it, and a Golaam started hidden stops a moment
// after its last window closes (routes/presence.mjs). A reload reconnects within
// that moment; the stream tries again by itself if Golaam restarts. On the page's
// one channel, never one of the browser's 6 connections (page-channel.mjs, break-it H3).
// The same line tells the status pill when Golaam has stopped and when it is back (board H4, B1).
const golaamLink = createGolaamLink({
  source: TOKEN ? pageStream('/api/presence?screen=page', TOKEN) : null,
  onChange: gone => drawGolaamGone(gone),
});

/** The pill where "Connected" sits: "Golaam stopped" while Golaam is gone; its own state again once back. */
function drawGolaamGone(gone) {
  const $pill = document.getElementById('status-connections');
  $pill?.classList.toggle('is-gone', gone);
  if (gone) {
    const $label = document.getElementById('status-connections-label');
    if ($label) $label.textContent = GONE_WORDS.pill;
    document.getElementById('status-connections-dot')?.setAttribute('class', 'conn-dot is-gone');
    document.getElementById('status-connections-where')?.replaceChildren();
    if ($pill) $pill.title = GONE_WORDS.pillTitle;
  } else {
    if ($pill) $pill.title = 'Connections';
    void refreshConnections();
    // Golaam back after a restart: this tab's chat is tied again at once (break-it H5).
    void attachTab();
    // The provider and model lists it missed while gone (break-it APP3).
    void reloadIfMissed();
  }
}

// Wrap fetch once so every /api call carries the token — there are four call
// sites and adding a header at each is how one gets missed later.
const rawFetch = window.fetch.bind(window);
window.fetch = (input, init = {}) => {
  const url = typeof input === 'string' ? input : input?.url ?? '';
  if (!url.startsWith('/api/')) return rawFetch(input, init);
  const headers = new Headers(init.headers ?? {});
  headers.set('X-Golaam-Token', TOKEN);
  return rawFetch(input, { ...init, headers });
};

const $messages = document.getElementById('messages');
const $modelSelect = document.getElementById('model-select');
const $modelControl = document.getElementById('model-control');
const $providerSelect = document.getElementById('provider-select');
const $form = document.getElementById('composer');
const $input = document.getElementById('input');
const $send = document.getElementById('send');
const $stop = document.getElementById('stop');
const $newChat = document.getElementById('new-chat');
const $historyToggle = document.getElementById('history-toggle');
const $historyPop = document.getElementById('history-pop');
const $historySearch = document.getElementById('history-search');
const $historyList = document.getElementById('history-list');
const $historyTabs = document.querySelector('.pop-tabs');
const $madeGrid = document.getElementById('made-grid');
const $fileInput = document.getElementById('file-input');
const $tray = document.getElementById('attachments-tray');
const $dropOverlay = document.getElementById('drop-overlay');
const $cmdMenu = document.getElementById('cmd-menu');
const $modeSelect = document.getElementById('mode-select');
const $permOverlay = document.getElementById('perm-overlay');
const $permToolName = document.getElementById('perm-tool-name');
const $permInput = document.getElementById('perm-input');
const $permAllow = document.getElementById('perm-allow');
const $permDeny = document.getElementById('perm-deny');

const MODEL_KEY = 'golaam:model';
const PROVIDER_KEY = 'golaam:provider';
// The first setup (sections/first-setup.mjs): whether this page has ever had something that answers (then the
// setup never opens by itself before the list comes), and a Skip for now, kept for this window only.
const ANSWERED_ONCE_KEY = 'golaam:answered-once';
const SETUP_SKIPPED_KEY = 'golaam:setup-skipped';
/** Created further down, once Settings' connections are; the provider list's first answer can only come later. */
let firstSetup = null;
// The same setup's four cards and lists at the top of Settings › Accounts & models (board "Setup on one road", C1 A).
let connectAi = null;
/** Whether the provider list has answered once (then the setup's early "Getting Golaam ready" is not needed). */
let providersCame = false;
const MODE_KEY = 'golaam:permissionMode';

// ---------- permission mode ----------
// The mode a chat runs in. The last one chosen sticks, and Settings →
// Permissions sets the same thing. With nothing chosen yet it is "Ask each
// time": a new tab used to open in Bypass permissions — every tool running
// unasked before anyone had decided that — only because the <select> listed it
// first.
const DEFAULT_MODE = 'default';
$modeSelect.value = (() => {
  const saved = localStorage.getItem(MODE_KEY);
  return saved && [...$modeSelect.options].some(o => o.value === saved) ? saved : DEFAULT_MODE;
})();
$modeSelect.addEventListener('change', () => {
  localStorage.setItem(MODE_KEY, $modeSelect.value);
  syncDefaultModeSetting();
});

// ---------- the conversation: sections/transcript.mjs ----------
// Messages, streamed replies, tool runs and what they made. Created first: the
// pickers and approvals below are handed addError, showThinking and
// hideThinking as the page loads.
const {
  scrollToBottom, ensureMessagesInner, addUserMessage, addAssistantWrap, showThinking, showRetry, hideThinking,
  appendAssistantText, flushTyping, appendAssistantDelta, addToolBlock, setToolResult, addError, addNotice,
  replayTranscript, setToolCards, finishAnswer, stopReading, appendThinkingDelta, restAnswer,
} = createTranscript({ $messages, token: TOKEN, isAnswering: () => inflight, hints: { after: HINT_AFTER_MS, next: nextHint } });

// ---------- provider + model list: sections/models.mjs ----------
// Created here, above approvals, which is handed modelKeyFor and loadModels as
// the page loads.
const { loadProviders, modelKeyFor, loadModels, reloadIfMissed, canAnswer } = createModels({
  $modelSelect, $modelControl, $providerSelect, MODEL_KEY, PROVIDER_KEY, addError,
  // A list that could not reach Golaam: the pill says it stopped (board H4), never "Make sure Ollama is
  // running" (break-it APP3); the lists come again once it is back (drawGolaamGone).
  onUnreachable: () => golaamLink.gone(),
  // A wrapper, not the function itself: createRail runs further down, so
  // forgetSetupChecks does not exist yet at this line. Same reason the rail's
  // own refresh callbacks below are wrapped.
  onSelectionChanged: () => forgetSetupChecks(),
  // First run (board "First run, nothing connected", R2a): a fresh chat's first screen says to connect
  // a model while nothing can answer, and stops saying it once something can.
  onAnswerable: yes => {
    if ($messages.querySelector('.empty-state')) drawFreshChat();
    firstRun(yes);
  },
});

/**
 * The first setup opens by itself while nothing can answer (board "First setup" v2, C1 A), unless Skip for now
 * was pressed in this window; once something has answered here, it never opens by itself before the list comes.
 */
function firstRun(yes) {
  providersCame = true;
  if (!firstSetup) return;
  if (yes) localStorage.setItem(ANSWERED_ONCE_KEY, '1');
  firstSetup.answerableChanged(yes);
  connectAi?.answerableChanged(yes);
  if (!yes && !firstSetup.isOpen() && !sessionStorage.getItem(SETUP_SKIPPED_KEY)) void firstSetup.open('first', { ready: true });
}

/** A fresh chat's first screen, with "First, connect a model" while nothing can answer. */
function drawFreshChat() {
  $messages.innerHTML = freshChatHtml({ connected: canAnswer() });
}
// Every list on the page, drawn by Golaam instead of Windows (canvas
// "Golaam-Web, one look", board 4): sections/listbox.mjs, for the ones in the
// page now and every one code adds later. The selects stay underneath and in
// charge, so everything that fills, reads or watches them is unchanged.
enhanceAll();

// ---------- provider fallback, and approvals: sections/approvals.mjs ----------
// The dialogs for a turn's questions. Created here, near the top, because
// $fbOverlay is needed as the page loads (dictation checks it). inflight and
// videoCostNote are defined further down, so they are handed over as functions.
// The card's "Add a provider or key…": the Add a provider list, set once Connections exists (below).
let openAddProvider = () => {};
const { $fbOverlay, showFallback, refreshFallback, fallbackResolved, askPermission, askQuestions, closeQuestionCard, closePermissionCard } = createApprovals({
  addProvider: () => openAddProvider(),
  $modelSelect, $providerSelect, $permOverlay, $permToolName, $permInput, $permAllow, $permDeny,
  PROVIDER_KEY, showThinking, hideThinking, addError, modelKeyFor, loadModels,
  inflight: () => inflight,
  videoCostNote: input => videoCostNote(input),
});


// This tab's own chat (sections/tab-chat.mjs, break-it H5): a reload keeps it, a new tab starts fresh.
const tabChat = createTabChat();
let sessionId = tabChat.pageChat() || newSessionId();
// The past chat this browser session is continuing, or null for a new one.
// It rides along with EVERY message rather than just the first: the server
// keys its warm worker on the resumed id, so dropping it mid-conversation
// would change the key, kill the worker and respawn it without the history.
// Cleared by + New chat, which is the one action that means "forget that".
let pendingResume = tabChat.engineChat();
/** The engine chat this tab continues (break-it H5): kept in the tab, so a reload or a restart finds it. */
function setResume(id) {
  pendingResume = id ?? null;
  tabChat.setEngineChat(pendingResume);
}
tabChat.setPageChat(sessionId);

let pendingAttachments = []; // [{name, path, size}]
let waitingForUpload = false; // Send is waiting for a file on its way (break-it M12)
let uploads = null; // the files on their way (sections/uploads.mjs), made below with the tray
let inflight = false;
// The answer running now (break-it H1, board "H1: Stop and switching chats"): its chat, and the notices said once.
const answering = createAnswering();
/** Golaam's quiet notice for `why` (switching, sending), once per answer (board A1, B1). */
const sayOnceWhileAnswering = why => {
  const words = answering.once(why);
  if (words) addNotice(words);
};

// ---------- the folder this chat works in: sections/workspace.mjs ----------
// A new chat starts in ~/Golaam, or a folder chosen above the composer before
// the first message; after that it is the chat's for good.
const workspacePicker = createWorkspacePicker({
  $chip: document.getElementById('workspace-chip'),
  $menu: document.getElementById('workspace-menu'),
  getSessionId: () => sessionId,
  addError: message => addError(message),
});

function newSessionId() {
  return 's_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8);
}

/**
 * Swap send for stop while a turn runs.
 *
 * Every path that clears `inflight` must call this, including the early
 * returns — a stop button left visible after a failed request looks like the
 * turn is still going, and clicking it kills a worker that is already idle.
 */
// A turn's moments, for whoever shows them away from the chat (the Edit room,
// sections/edit-room.mjs): start, asking, error, done (the answer's text), idle.
const turnWatchers = new Set();
function tellTurn(kind, data) {
  for (const fn of turnWatchers) { try { fn(kind, data); } catch { /* a watcher's trouble is its own */ } }
}

function setInflightUI(running) {
  if (!running) tellTurn('idle');
  // Which chat's answer runs (sections/answering.mjs): what Stop stops, whatever the screen shows later.
  if (running) answering.start(sessionId);
  else answering.end();
  $send.hidden = running;
  $stop.hidden = !running;
  $send.disabled = running || !$input.value.trim();
}

/** Abort controller for the in-flight SSE read, so Stop closes it immediately. */
let currentAbort = null;

$stop.addEventListener('click', async () => {
  if (!inflight) return;
  $stop.disabled = true;
  // A group's room: its rounds stop after the turn running now (routes/bot-rooms.mjs).
  if (botChat.current()?.kind === 'group') botChat.stopGroup();
  try {
    // Server-side kill first: the CLI has no cancel message, so the worker
    // process is what has to end. Aborting only the fetch would leave it
    // generating into a stream nobody reads.
    await fetch('/api/stop', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      // The answer's own chat: the one on screen may have changed since (break-it H1).
      body: JSON.stringify({ sessionId: answering.chat() ?? sessionId }),
    });
  } catch {
    // Even if the request fails, still drop the client side below.
  }
  try { currentAbort?.abort(); } catch {}
  $stop.disabled = false;
});

// ---------- header blur on scroll ----------
// The reference site fades a 40px blur in as you leave the top; caught
// mid-transition at 39.33px, so it is tweened rather than toggled. Here the bar
// is already translucent, so the class strengthens it rather than creating it.
//
// Bound to .messages and every section, not window: this app scrolls an inner
// column, so window.scrollY never moves and a window listener would never fire.
// The one showing decides, so switching sections updates the bar too.
{
  const topbar = document.querySelector('.topbar');
  const scrollers = [$messages, ...document.querySelectorAll('.section')];
  let ticking = false;
  // rAF-throttled: scroll fires far faster than the compositor can paint, and
  // toggling a class 200 times a second is how a blur starts to stutter.
  const soon = () => {
    if (ticking) return;
    ticking = true;
    requestAnimationFrame(() => {
      const shown = scrollers.find(el => !el.hidden);
      topbar.classList.toggle('scrolled', (shown?.scrollTop ?? 0) > 8);
      ticking = false;
    });
  };
  // The composer's shade stops at the scrollbar instead of painting over it.
  // Every scroller keeps its gutter (scrollbar-gutter), so this is one width:
  // 8px here, 0 where scrollbars float over the page.
  const gutter = () => {
    const shown = scrollers.find(el => !el.hidden);
    if (shown) document.documentElement.style.setProperty('--scrollbar-w', `${shown.offsetWidth - shown.clientWidth}px`);
  };
  window.addEventListener('resize', gutter);
  gutter();
  const switched = new MutationObserver(() => { soon(); gutter(); });
  for (const el of scrollers) {
    el.addEventListener('scroll', soon, { passive: true });
    switched.observe(el, { attributes: true, attributeFilter: ['hidden'] });
  }

  // The rail and the browser panel start where this bar ends. It wraps to two
  // rows on a middling window, so its height is measured, never assumed: a
  // fixed 57px put the rail over the second row.
  // In the app its window buttons take the bar's height and look too (sections/app-window.mjs).
  const measure = () => {
    document.documentElement.style.setProperty('--topbar-h', `${Math.round(topbar.getBoundingClientRect().bottom)}px`);
    tellTopbar({ height: topbar.getBoundingClientRect().height, color: getComputedStyle(topbar).color });
  };
  new ResizeObserver(measure).observe(topbar);
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', measure);
  window.addEventListener('golaam-theme', measure); // Settings › Look (look.js)
  measure();
}

// ---------- slash-command autocomplete ----------
// The terminal shows a menu as you type `/`; the browser had none, so 20
// working commands were undiscoverable and the 42 interactive ones looked
// identical to them until you tried one.
let allCommands = [];
let cmdMatches = [];
let cmdIndex = 0;
// Plugins that can be named with @ in a message: the ready ones, from the
// Connections list. The same menu as `/` shows them.
let mentionables = [];

async function loadCommands() {
  try {
    const res = await fetch('/api/commands');
    const data = await res.json();
    allCommands = data.commands ?? [];
  } catch {
    // No autocomplete is a degraded experience, not a broken one — typing a
    // command by hand still works.
    allCommands = [];
  }
}

/** The `/word` being typed, or null when the menu should not be open. */
function currentCommandQuery() {
  const v = $input.value;
  // Only at the very start: `/` mid-sentence is a path or a date, not a command.
  const m = /^\s*\/([A-Za-z0-9_-]*)$/.exec(v);
  return m ? m[1] : null;
}

/** The `@word` being typed where the caret is, or null. `@` must start a word. */
function currentMentionQuery() {
  const caret = $input.selectionStart ?? $input.value.length;
  const m = /(?:^|\s)@([A-Za-z0-9_-]*)$/.exec($input.value.slice(0, caret));
  return m ? { query: m[1], start: caret - m[1].length - 1, end: caret } : null;
}

/** `@` names a connected plugin, so the chat is sure to use it whichever model answers. */
function renderMentionMenu() {
  const at = currentMentionQuery();
  if (!at || !(mentionables.length || botMentionables().length)) { closeCmdMenu(); return; }
  const needle = at.query.toLowerCase();
  cmdMatches = [...botMentionables(), ...mentionables]
    .filter(p => p.name.toLowerCase().includes(needle))
    .sort((a, b) =>
      Number(b.name.toLowerCase().startsWith(needle)) - Number(a.name.toLowerCase().startsWith(needle))
      || a.name.localeCompare(b.name))
    .map(p => ({ ...p, mention: at }));
  if (cmdMatches.length === 0) { closeCmdMenu(); return; }
  if (cmdIndex >= cmdMatches.length) cmdIndex = 0;
  $cmdMenu.innerHTML = '';
  cmdMatches.forEach((p, i) => {
    const row = document.createElement('div');
    row.className = 'cmd-row' + (i === cmdIndex ? ' active' : '');
    row.setAttribute('role', 'option');
    const name = document.createElement('span');
    name.className = 'cmd-name';
    name.textContent = `@${p.name}`;
    const desc = document.createElement('span');
    desc.className = 'cmd-desc';
    desc.textContent = p.description ?? '';
    const tag = document.createElement('span');
    tag.className = 'cmd-tag';
    tag.textContent = p.kind ?? 'plugin';
    row.append(name, desc, tag);
    row.addEventListener('mousedown', e => { e.preventDefault(); pickCommand(i); });
    $cmdMenu.appendChild(row);
  });
  $cmdMenu.hidden = false;
}

function insertMention(p) {
  const { start, end } = p.mention;
  const v = $input.value;
  $input.value = `${v.slice(0, start)}@${p.name} ${v.slice(end)}`;
  const caret = start + p.name.length + 2;
  $input.setSelectionRange(caret, caret);
  closeCmdMenu();
  $input.focus();
  autoresize();
  $send.disabled = false;
}

function renderCmdMenu() {
  const q = currentCommandQuery();
  if (q === null) { renderMentionMenu(); return; }

  const needle = q.toLowerCase();
  cmdMatches = allCommands
    // Prefix match first, then substring: typing "reach" should find /reach,
    // but typing "doctor" should still surface /reach-doctor rather than
    // nothing. Prefix hits rank above substring hits below.
    .filter(c => {
      const n = c.name.toLowerCase();
      return n.startsWith(needle) || n.includes(needle);
    })
    .sort((a, b) => {
      const an = a.name.toLowerCase();
      const bn = b.name.toLowerCase();
      const ap = an.startsWith(needle) ? 0 : 1;
      const bp = bn.startsWith(needle) ? 0 : 1;
      if (ap !== bp) return ap - bp;
      // Runnable first: the ones that work here should be the ones you reach.
      if (a.runnable !== b.runnable) return a.runnable ? -1 : 1;
      return an.localeCompare(bn);
    });
  // NOT capped. The list was cut to 12 of 91, so typing `/` showed a seemingly
  // arbitrary sixth of the commands and the rest looked absent. The menu has
  // its own max-height and scrolls, so length is a scrolling problem, not a
  // truncation one.

  if (cmdMatches.length === 0) { closeCmdMenu(); return; }
  if (cmdIndex >= cmdMatches.length) cmdIndex = 0;

  $cmdMenu.innerHTML = '';
  cmdMatches.forEach((c, i) => {
    const row = document.createElement('div');
    row.className = 'cmd-row' + (i === cmdIndex ? ' active' : '') + (c.runnable ? '' : ' unavailable');
    row.setAttribute('role', 'option');
    row.innerHTML = `
      <span class="cmd-name">/${escapeHtml(c.name)}</span>
      <span class="cmd-desc">${escapeHtml(c.description || '')}</span>
      ${c.runnable ? '' : '<span class="cmd-tag">terminal only</span>'}
    `;
    row.addEventListener('mousedown', e => { e.preventDefault(); pickCommand(i); });
    $cmdMenu.appendChild(row);
  });
  $cmdMenu.hidden = false;
}

function closeCmdMenu() {
  $cmdMenu.hidden = true;
  cmdMatches = [];
  cmdIndex = 0;
}

function pickCommand(i) {
  const c = cmdMatches[i];
  if (!c) return;
  if (c.mention) { insertMention(c); return; }
  // Trailing space so an argument can be typed straight away; commands that
  // take one advertise it via argumentHint.
  $input.value = `/${c.name} `;
  closeCmdMenu();
  $input.focus();
  autoresize();
  $send.disabled = false;
}

// ---------- attachments ----------
function renderTray() {
  $tray.innerHTML = '';
  const going = uploads?.uploading() ?? [];
  if (!pendingAttachments.length && !going.length) { $tray.hidden = true; return; }
  $tray.hidden = false;
  for (let i = 0; i < pendingAttachments.length; i++) {
    const a = pendingAttachments[i];
    const chip = document.createElement('div');
    chip.className = 'attachment-chip';
    chip.innerHTML = `
      <span class="name">📎 ${escapeHtml(a.name)}</span>
      <span class="size">${bytesFmt(a.size)}</span>
      <button type="button" class="remove" title="Remove">×</button>
    `;
    chip.querySelector('.remove').addEventListener('click', () => {
      pendingAttachments.splice(i, 1);
      renderTray();
    });
    $tray.appendChild(chip);
  }
  // A file on its way (break-it M12): the same chip, "Uploading 37%" in place of its size; × stops it.
  for (const u of going) {
    const chip = document.createElement('div');
    chip.className = 'attachment-chip';
    chip.dataset.uploading = u.id;
    chip.innerHTML = `
      <span class="name">📎 ${escapeHtml(u.name)}</span>
      <span class="size">${escapeHtml(uploadingWords(u.loaded, u.size))}</span>
      <button type="button" class="remove" title="Remove">×</button>
    `;
    chip.querySelector('.remove').addEventListener('click', () => uploads.remove(u.id));
    $tray.appendChild(chip);
  }
}

// One file at a time, so each shows how much went (fetch cannot tell): its own request, with the token
// the page's fetch adds to every /api call.
function sendFile(file, sid, onProgress) {
  const xhr = new XMLHttpRequest();
  const done = new Promise((resolve, reject) => {
    xhr.open('POST', '/api/upload');
    xhr.setRequestHeader('X-Golaam-Token', TOKEN);
    xhr.setRequestHeader('x-session-id', sid);
    xhr.upload.onprogress = e => { if (e.lengthComputable) onProgress(e.loaded, e.total); };
    xhr.onload = () => {
      let data = null;
      try { data = JSON.parse(xhr.responseText); } catch { /* not JSON: said below */ }
      if (xhr.status >= 200 && xhr.status < 300 && data) resolve(data);
      else reject(new Error(data?.error || `HTTP ${xhr.status}`));
    };
    xhr.onerror = () => reject(new Error('the connection to Golaam was lost'));
    xhr.onabort = () => reject(Object.assign(new Error('removed'), { aborted: true }));
    const fd = new FormData();
    fd.append('file', file, file.name);
    xhr.send(fd);
  });
  return { done, abort: () => xhr.abort() };
}

// Files on their way (sections/uploads.mjs): over 1 GB refused at once; the tray shows each; Send waits.
uploads = createUploads({
  transfer: sendFile,
  onChange: () => renderTray(),
  onArrived: files => { pendingAttachments.push(...files); renderTray(); },
  onFailed: (name, message) => addError(`Upload failed: ${name}: ${message}`),
});

function uploadFiles(fileList) {
  for (const f of fileList) {
    const started = uploads.add(f, sessionId);
    if (started.error) addError(started.error);
  }
}

$fileInput.addEventListener('change', () => {
  if (!$fileInput.files?.length) return;
  uploadFiles($fileInput.files);
  $fileInput.value = '';
});

// ---------- drag-drop ----------
let dragDepth = 0;
window.addEventListener('dragenter', e => {
  if (!e.dataTransfer?.types?.includes('Files')) return;
  dragDepth++;
  $dropOverlay.hidden = false;
});
window.addEventListener('dragover', e => { e.preventDefault(); });
window.addEventListener('dragleave', () => {
  dragDepth = Math.max(0, dragDepth - 1);
  if (dragDepth === 0) $dropOverlay.hidden = true;
});
window.addEventListener('drop', async e => {
  e.preventDefault();
  dragDepth = 0;
  $dropOverlay.hidden = true;
  const files = e.dataTransfer?.files;
  if (!files?.length) return;
  uploadFiles(files);
});

// ---------- keyboard shortcuts ----------
/**
 * The subset of the CLI's bindings that mean anything in a browser.
 *
 * From src/keybindings/defaultBindings.ts, which is the source of truth:
 *
 *   escape        chat:cancel        → stop the running turn
 *   shift+tab     chat:cycleMode     → cycle the permission mode
 *   up / down     history:previous   → recall what you last sent
 *   ctrl+l        app:redraw         → here, clear the view
 *
 * NOT taken, because they mean nothing here or are actively wrong: ctrl+c and
 * ctrl+d (copy and end-of-input in a browser — rebinding either would be
 * hostile), ctrl+o transcript, ctrl+t todos, and the meta+ chords that only
 * fire on kitty-protocol terminals.
 */
const sentHistory = [];
let historyIndex = -1;

document.addEventListener('keydown', e => {
  // Dialogs own the keyboard while open, and the command menu has its own
  // arrow handling — neither should be stolen from here.
  if (!$permOverlay.hidden || !$fbOverlay.hidden) return;
  if (!$cmdMenu.hidden) return;

  const typing = document.activeElement === $input;

  // Escape → cancel the turn. The CLI binds this to chat:cancel. Only in the chat with nothing open over it
  // (board "H1: Stop and switching chats", Esc): asked once every handler has had the key, so a panel,
  // menu or card that closed on it (and marked it used: preventDefault) closes only that.
  if (e.key === 'Escape' && inflight) {
    setTimeout(() => {
      if (escStops({ running: inflight, section: activeSection(), used: e.defaultPrevented })) $stop.click();
    }, 0);
    return;
  }

  // Shift+Tab → cycle permission mode, matching MODE_CYCLE_KEY: in the message box only (the user's
  // choice, 2026-11-04). Everywhere else it is the browser's own "back one field", which people who use
  // only the keyboard need; and a key already used (the browser panel, in control) is the site's.
  if (e.key === 'Tab' && e.shiftKey && typing && !e.defaultPrevented) {
    e.preventDefault();
    const opts = [...$modeSelect.options];
    const next = (opts.findIndex(o => o.value === $modeSelect.value) + 1) % opts.length;
    $modeSelect.value = opts[next].value;
    $modeSelect.dispatchEvent(new Event('change', { bubbles: true }));
    addNotice(`Mode: ${opts[next].textContent}`);
    return;
  }

  // Ctrl+L → clear the view. The CLI redraws; here the equivalent is a fresh
  // chat, which is why it goes through the same button rather than wiping the
  // DOM (that would leave the server holding a session the page no longer shows).
  // Same reasoning as Shift+Tab: gated on !typing it could never fire, and
  // Ctrl+L is not a text-editing key.
  if (e.key === 'l' && (e.ctrlKey || e.metaKey)) {
    e.preventDefault();
    $newChat.click();
    return;
  }

  // Up/Down → recall sent messages. Entering history requires an empty box or
  // the caret at the very start, so arrow keys keep working normally inside a
  // multi-line draft — the more common thing to want.
  //
  // Once you are ALREADY walking history (historyIndex >= 0) that guard is
  // dropped: recalling a message leaves the caret at its end, so re-testing
  // "at start" would reject the very next Up and pin you to one entry. Measured
  // exactly that — the second Up came back defaultPrevented:false with the
  // caret at 13. Any keystroke that is not Up/Down exits history (below).
  if (typing && (e.key === 'ArrowUp' || e.key === 'ArrowDown') && sentHistory.length) {
    const atStart = $input.selectionStart === 0 && $input.selectionEnd === 0;
    const empty = $input.value === '';
    const walking = historyIndex >= 0;
    if (!walking && !empty && !atStart) return;
    if (e.key === 'ArrowUp') {
      if (historyIndex + 1 >= sentHistory.length) return;
      e.preventDefault();
      historyIndex += 1;
    } else {
      if (historyIndex <= 0) {
        if (historyIndex === 0) { e.preventDefault(); historyIndex = -1; $input.value = ''; autoresize(); }
        return;
      }
      e.preventDefault();
      historyIndex -= 1;
    }
    $input.value = sentHistory[sentHistory.length - 1 - historyIndex] ?? '';
    autoresize();
    $input.setSelectionRange($input.value.length, $input.value.length);
  }
});

// ---------- paste ----------
/**
 * Ctrl+V for images and files.
 *
 * Drag-and-drop already worked; paste did not, so the single most common way
 * to share a screenshot — Win+Shift+S then Ctrl+V — silently did nothing.
 *
 * Bound to the document rather than the textarea: a screenshot is usually
 * pasted the moment the window is focused, before anyone clicks into the input.
 */
document.addEventListener('paste', async e => {
  // Never intercept a paste aimed at a dialog's own field.
  if (!$permOverlay.hidden || !$fbOverlay.hidden) return;

  const items = [...(e.clipboardData?.items ?? [])];
  const files = items
    .filter(i => i.kind === 'file')
    .map(i => i.getAsFile())
    .filter(Boolean);
  if (files.length === 0) return;   // plain text: let the textarea handle it

  // Only now: a paste carrying files should not also drop its text into the box.
  e.preventDefault();

  // Clipboard images arrive named "image.png" — every one of them. Stamping the
  // name keeps a conversation with several screenshots from showing four
  // identical chips, and stops each upload overwriting the last on disk.
  const stamped = files.map(f => {
    if (!/^image\//.test(f.type)) return f;
    const ext = (f.type.split('/')[1] || 'png').replace(/[^a-z0-9]/gi, '');
    const name = `pasted-${new Date().toISOString().replace(/[:.]/g, '-')}.${ext}`;
    return new File([f], name, { type: f.type });
  });

  try {
    await uploadFiles(stamped);
    $input.focus();
  } catch (err) {
    addError(`Could not attach pasted file: ${err.message}`);
  }
});

// ---------- dictation: sections/dictation.mjs ----------
// The microphone button and the ctrl+shift+space chord; text lands in the
// composer, never sent.
createDictation({ $input, $cmdMenu, $permOverlay, $fbOverlay, addError, addNotice, autoresize });
// Usage is NOT kicked off here: it needs $providerSelect.value, and the
// provider list is loaded at the bottom of this file. Called there instead,
// after loadProviders() resolves — starting it early asked about `local`
// every time and the strip stayed empty.

// ---------- plan usage: sections/usage.mjs ----------
// The strip in the status bar, its card, and Settings → Usage.
const { refreshUsage, drawSettingsUsage, toggleUsagePanel } = createUsage({
  $providerSelect, currentSessionId: () => sessionId, toggleConnPop: force => toggleConnPop(force),
});

// ---------- how full this chat is: sections/context.mjs ----------
// The chip beside the usage strip, its panel (/context), and the notice once
// per chat past 85% (board "Batch 1", A). Read again after every answer.
const contextMeter = createContextMeter({
  $chip: document.getElementById('context-chip'),
  $panel: document.getElementById('context-panel'),
  $notice: document.getElementById('context-notice'),
  getSessionId: () => sessionId,
  escapeHtml,
});

// ---------- what you sent: sections/sent-search.mjs ----------
// Ctrl+R in the box searches everything you sent, page and terminal (board
// "Batch 1", B); the box's ↑ ↓ start from the same history, so they survive a reload.
const sentSearch = createSentSearch({ $pop: document.getElementById('sent-pop'), $input, escapeHtml, autoresize });
sentSearch.recent(50).then(list => { if (!sentHistory.length) sentHistory.push(...list); });

// ---------- /btw: sections/btw.mjs ----------
// A side question, answered in a card above the box, never added to the chat
// (board "Batch 1", C). Asked with the model picked now.
const btwCard = createBtw({
  $card: document.getElementById('btw-card'),
  body: () => ({ chat: sessionId, provider: $providerSelect.value, model: $modelSelect.value }),
});

// ---------- /stats: sections/stats.mjs ----------
// Your usage at a glance, as a panel rising from the status bar (board "Batch 1", D).
const statsPanel = createStats({ $panel: document.getElementById('stats-panel') });

// ---------- /files: sections/chat-files.mjs ----------
// The files this chat read, was given or changed, a panel like /context (board "Batch 2", E).
// ---------- /color: sections/chat-color.mjs ----------
// This chat's dot before the Golaam chip (board "Batch 3", A); read when a chat opens or answers.
const $chatColorDot = document.getElementById('chat-color-dot');
function showChatColor(color) {
  const c = cleanColor(color);
  $chatColorDot.hidden = !c;
  $chatColorDot.innerHTML = colorDotHtml(c);
}
const chatColor = {
  async refresh() {
    if (!sessionId) return showChatColor(null);
    try { showChatColor((await (await fetch(`/api/color?chat=${encodeURIComponent(sessionId)}`)).json()).color); } catch { /* no dot */ }
  },
};

// ---------- /keybindings: sections/keybindings.mjs ----------
// The page's own keys, a panel like /stats (board "Batch 3", D).
const keysPanel = createKeysPanel({ $panel: document.getElementById('keys-panel'), escapeHtml });

const filesPanel = createChatFiles({ $panel: document.getElementById('files-panel'), getChat: () => sessionId, escapeHtml, addError });
// A filled form's Open it (board 5.2, sections/form-fill.mjs), and a made document's Open it and
// Show in folder (step 8, sections/made-document.mjs): the same door as /files.
document.addEventListener('click', e => {
  const button = e.target.closest?.(FORM_OPEN);
  if (button) void filesPanel.openFile(button.dataset.openFile);
  const reveal = e.target.closest?.(MADE_REVEAL);
  if (reveal) void filesPanel.openFile(reveal.dataset.revealFile, 'reveal');
});

// ---------- the spend warning: sections/spend.mjs ----------
// What the providers you pay for cost, the notice once past your amount, and its
// form in Settings › Usage (board "Batch 2", C). Read again after every answer.
const spendWarning = createSpend({
  $chip: document.getElementById('spend-chip'),
  $notice: document.getElementById('spend-notice'),
  $form: document.getElementById('settings-spend'),
  escapeHtml,
});

// ---------- your rules: sections/permissions.mjs ----------
// On top of the mode, in Settings › Permissions (board "Batch 3", C). Read when the page opens.
const permissionRules = createPermissionRules({ $box: document.getElementById('settings-rules'), escapeHtml, addError });
void permissionRules.refresh();
// Read again whenever the Permissions tab is opened (an "Always allow" in the terminal adds one too).
document.addEventListener('click', e => {
  if (e.target.closest?.('.settings-tab[data-tab="permissions"], [data-open-settings="permissions"]')) void permissionRules.refresh();
});

// ---------- your own status line: sections/status-line.mjs ----------
// One part at the end of the status bar, for this chat's folder (board "Batch 3", B).
const statusLine = createStatusLine({
  $part: document.getElementById('status-line-part'),
  $form: document.getElementById('settings-status-line'),
  // The chat's folder once it has one; until its first answer, the folder it will start in.
  query: () => `${sessionId ? `chat=${encodeURIComponent(sessionId)}&` : ''}workspace=${encodeURIComponent(workspacePicker.selectedId() ?? '')}`,
  escapeHtml,
});

// ---------- welcome back: sections/welcome.mjs ----------
// After an hour with the tab hidden, a note on where you left off (board "Batch 1", E).
const welcomeCard = createWelcome({
  $card: document.getElementById('welcome-card'),
  chat: () => sessionId,
  // With changes (board 5.1): the run that made the most, its list open.
  openActivity: run => { showSection('activity'); if (run) activityPanel.openRun(run); },
});

// Applications' "You": the study profile, in its own file (sections/studies.mjs).
const youBlock = createYou({ host: document.getElementById('jobs-you') });
// Your roads (step 2c): research runs of kind "road"; the report reader (made further down) at click time.
const roadsBlock = createRoads({
  host: document.getElementById('jobs-roads'),
  block: document.getElementById('jobs-roads-block'),
  reportReader: { mount: (...args) => reportReader.mount(...args) },
  activeSection: () => activeSection(),
});
// Tracking (step 4): roads followed, cards tracked, Job search's applications; one tracker, read only.
const trackingBlock = createTracking({
  host: document.getElementById('jobs-tracking'),
  block: document.getElementById('jobs-tracking-block'),
});
// Found for you (step 4): research runs of kind "options", their cards checked by Golaam; the same reader.
const foundBlock = createFound({
  host: document.getElementById('jobs-found'),
  block: document.getElementById('jobs-found-block'),
  reportReader: { mount: (...args) => reportReader.mount(...args) },
  activeSection: () => activeSection(),
  unchecked: UNCHECKED,
  onTracked: () => trackingBlock.refresh(),
  // Write the … and a date into Google Calendar: the words in the box below, as Job search's steps (B1a).
  putInBox: text => putInBox(text),
});
// Applications' one box (step 2b): the model the page's pickers name; a job puts /scrape in the box below.
createAsk({
  host: document.getElementById('jobs-ask'),
  currentSelection: () => ({ provider: $providerSelect.value, model: $modelSelect.value }),
  // Named as Research's cost line names it ("Claude Opus 5.5"); the picker shows the raw id.
  modelName: () => prettyModelId($modelSelect.value || ''),
  putInBox: text => putInBox(text),
  // A road (step 2c) or options (step 4): a research run of that kind, through Research's own start route.
  startRun: async ({ kind, topic, target }) => {
    // With the model the card names (the page's pickers): a fresh Golaam that had never chatted ran it
    // on OpenCode's own default instead (found live 2026-11-13; routes/last-model.mjs runsOnFor).
    const pick = $providerSelect.value && $modelSelect.value ? { provider: $providerSelect.value, model: $modelSelect.value } : {};
    const a = await (await fetch(`/api/research/start?${new URLSearchParams({ topic, kind, target, ...pick })}`, { method: 'POST' })).json();
    // A road in Your roads; options and people (board "Prepare", 3) in Found for you.
    if (a.ok && a.job) (kind === 'road' ? roadsBlock : foundBlock).refresh();
    return a.ok && a.job ? { ok: true, job: a.job } : { ok: false, error: a.error ?? 'It did not start.' };
  },
  onSaved: () => youBlock.refresh(),
});

// ---------- the rail, and sections: sections/rail.mjs ----------
// Which section is showing, and what each one shows. Created here, where it
// always was. Studio, Reach, Play and Settings come further down, so their
// refresh calls are handed over as functions.
// Studio's page is made further down (it needs Made's dialog); declared here so
// the rail's refresh can reach it without touching it before it exists.
let studioPage = null;
const { showSection, putInBox, drawSetup, activeSection, watchSection, forgetSetupChecks } = createRail({
  $messages, $input, autoresize,
  // Studio: its renders, and its page (Desk, Projects, Library).
  refreshRenders: () => { refreshRenders(); void studioPage?.refresh(); },
  refreshResearch: () => refreshResearch(),
  refreshPlay: () => refreshPlay(),
  // Backup models re-read too: one may have been saved since (board "when a model fails" 2).
  refreshSettings: () => { refreshSettings(); backups.refresh(); },
  refreshActivity: () => activityPanel.drawPage(),
  refreshBots: () => botsSection.refresh(),
  // Applications (board "Applications", 3.1): You (step 2a), and Job search's six steps, read from its files (step 1).
  refreshJobs: putInBox => {
    youBlock.refresh();
    refreshJobSteps(document.getElementById('jobs-steps'), putInBox);
    roadsBlock.refresh();
    foundBlock.refresh();
    trackingBlock.refresh();
  },
  // What About should describe: the provider and model THIS PAGE will use.
  currentSelection: () => ({ provider: $providerSelect.value, model: $modelSelect.value }),
});
// A chat may have installed something (/studio-setup tools, a key): Setup is read again after each
// answer, not kept for the page's life (film R: the Desk said "not installed" right after the install).
turnWatchers.add(kind => { if (kind === 'idle') forgetSetupChecks(); });


// ---------- placeholder ----------
// The full hint does not fit a phone: measured 63px of text in the 41px box at
// 375px, so it rendered as "Message golaam…  (Enter to" and cut off mid-clause.
// The keyboard half is the part to drop — a touch keyboard has no Shift+Enter,
// so it was advice that could not be followed crowding out the part that says
// what the field is for. CSS cannot swap placeholder text, hence JS.
const FULL_PLACEHOLDER = $input.getAttribute('placeholder');
// A place's own hint while it shows (the Edit room's "Or tell Golaam…").
let boxHint = null;
const SHORT_PLACEHOLDER = 'Message golaam…';
const narrow = matchMedia('(max-width: 860px)');
// Off the record (board "One Golaam", step 3): created just below; the box says so while it is.
let offRecordUi = null;
function syncPlaceholder() {
  $input.placeholder = boxHint ?? offRecordUi?.placeholder(narrow.matches) ?? (narrow.matches ? SHORT_PLACEHOLDER : FULL_PLACEHOLDER);
}
syncPlaceholder();
// Fires on rotation and on desktop window resizes across the breakpoint.
narrow.addEventListener('change', syncPlaceholder);

// ---------- off the record: sections/off-record.mjs ----------
// A chip beside "Working in" on a fresh chat; leaving such a chat erases it (the server, /api/new-session).
offRecordUi = createOffRecord({
  $chip: document.getElementById('off-record-chip'),
  $line: document.getElementById('off-record-line'),
  getSessionId: () => sessionId,
  syncPlaceholder,
  addNotice: message => addNotice(message),
});
// Its switch belongs to Chat: not on Bots, Studio, Applications, Research or Play (board "The chat places").
watchSection(name => offRecordUi.section(name));
offRecordUi.section(activeSection());

// ---------- send ----------
function autoresize() {
  $input.style.height = 'auto';
  $input.style.height = Math.min(200, $input.scrollHeight) + 'px';
  $send.disabled = !$input.value.trim() || inflight;
}
$input.addEventListener('input', () => {
  autoresize();
  cmdIndex = 0;
  renderCmdMenu();
  // Editing a recalled message leaves history: from here the text is a draft,
  // and Up should move the caret through it rather than replace it. Without
  // this the box stays latched to a history position it no longer contains.
  historyIndex = -1;
});
// Clicking away should dismiss the menu, but not before a mousedown on a row
// has been handled — that handler calls preventDefault to keep focus.
$input.addEventListener('blur', () => setTimeout(closeCmdMenu, 120));
$input.addEventListener('keydown', e => {
  // Menu keys are handled FIRST and swallowed, so Enter picks a command rather
  // than sending `/mod` as a message and Escape closes the menu rather than
  // doing nothing.
  if (!$cmdMenu.hidden && cmdMatches.length > 0) {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      cmdIndex = (cmdIndex + 1) % cmdMatches.length;
      renderCmdMenu();
      return;
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      cmdIndex = (cmdIndex - 1 + cmdMatches.length) % cmdMatches.length;
      renderCmdMenu();
      return;
    }
    // The whole command already typed: Enter runs it (sections/command-menu.mjs), below.
    if (e.key === 'Enter' && !e.shiftKey && enterSends($input.value, cmdMatches[cmdIndex])) {
      closeCmdMenu();
    } else if (e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey)) {
      e.preventDefault();
      pickCommand(cmdIndex);
      return;
    }
    if (e.key === 'Escape') {
      e.preventDefault();
      closeCmdMenu();
      return;
    }
  }
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    $form.requestSubmit();
  }
});

// A "Not sent" message's Send again (board H4, A2): sent by this same handler, your box left as it is.
let resend = null;

$form.addEventListener('submit', async e => {
  e.preventDefault();
  const again = resend;
  resend = null;
  // `let`: a Send that waited for a file sends the box as it is then (break-it M12).
  let text = (again ? again.text : $input.value).trim();
  if (!text) return;
  // A reloaded chat is drawn first (restoreTabChat), then whatever this sends shows below it: drawn after,
  // it wiped what came first (found live: /tag's line after a reload). Break-it H5.
  await restoring;
  // Sending moves on, as a press away does: a menu left open closes (sections/popup.mjs).
  closeOpenPopup();

  // /btw: a side question, even while an answer is running (board "Batch 1", C).
  const side = btwQuestion(text);
  if (side !== null) {
    $input.value = '';
    autoresize();
    void btwCard.ask(side);
    return;
  }
  // /tag word: a word on this chat; /tag alone: Past chats, where tags show and come off (board "Batch 2", A).
  const tagged = /^\/tag(?:\s+([\s\S]*))?$/.exec(text);
  if (tagged) {
    $input.value = '';
    autoresize();
    if (!tagged[1]?.trim()) { openHistory(); return; }
    try {
      const answer = await (await fetch('/api/tags', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chat: sessionId, tag: tagged[1] }) })).json();
      if (answer.ok) addNotice(tagNotice(answer.tags.at(-1) ?? tagged[1].trim(), answer.tags));
      else addError(answer.error ?? 'This chat was not tagged.');
    } catch (err) {
      addError(`This chat was not tagged: ${err.message}`);
    }
    return;
  }
  // /stats: the page's own panel, no model involved, at any time (board "Batch 1", D).
  if (/^\/stats\s*$/.test(text)) {
    $input.value = '';
    autoresize();
    statsPanel.open();
    return;
  }
  // /files: the page's own panel, read from the chat, at any time (board "Batch 2", E).
  if (/^\/files\s*$/.test(text)) {
    $input.value = '';
    autoresize();
    filesPanel.open();
    return;
  }
  // /color: a dot for this chat (board "Batch 3", A); alone, the colours.
  const colored = /^\/color(?:\s+(\S+))?\s*$/.exec(text);
  if (colored) {
    $input.value = '';
    autoresize();
    if (!colored[1]) {
      addNotice(`Colours for a chat: ${Object.keys(CHAT_COLORS).join(', ')}. Type /color and one, e.g. /color blue; /color none takes it off.`);
      return;
    }
    try {
      const answer = await (await fetch('/api/color', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chat: sessionId, color: colored[1] }) })).json();
      if (!answer.ok) { addError(answer.error ?? COLOR_CHOICES); return; }
      showChatColor(answer.color);
      addNotice(answer.color ? `This chat is ${answer.color} now.` : 'This chat has no colour now.');
    } catch (err) {
      addError(`This chat was not coloured: ${err.message}`);
    }
    return;
  }
  // /keybindings: the page's keys, at any time (board "Batch 3", D).
  if (/^\/keybindings\s*$/.test(text)) {
    $input.value = '';
    autoresize();
    keysPanel.open();
    return;
  }
  // Sent while an answer runs: the message stays in the box, and Golaam says so once (board H1, B1).
  if (inflight) { sayOnceWhileAnswering('sending'); return; }

  // /context opens the context panel: the page's own, no model involved (board "Batch 1", A).
  if (/^\/context\s*$/.test(text)) {
    $input.value = '';
    autoresize();
    contextMeter.open();
    return;
  }
  // Anything sent: the context notice and the welcome-back note have been seen.
  contextMeter.hideNotice();
  spendWarning.hideNotice();
  welcomeCard.close();

  // /research is a JOB, not a turn.
  //
  // Intercepted here rather than sent to the CLI because it is local-jsx —
  // headless mode filters those out (processUserInput.ts:461), so a turn would
  // silently answer the topic from the model's own knowledge instead of
  // researching it. A run takes minutes and outlives this tab, so it goes to
  // the job folder and appears in the Reach section.
  const research = /^\/research\s+(.+)$/s.exec(text);
  if (research) {
    const topic = research[1].trim();
    $input.value = '';
    autoresize();
    try {
      // The depth and engine picked in the Research section's start box (board "Research start box").
      // The chat it was typed in: refused off the record (board "Off the record" v3, T6a).
      const started = await (await fetch(`/api/research/start?${startQuery({ topic, ...researchChoices() })}&chat=${encodeURIComponent(sessionId)}${offRecordUi?.wanted() ? '&offRecord=1' : ''}`, { method: 'POST' })).json().catch(() => ({}));
      if (started?.offRecord) {
        $input.value = text;
        autoresize();
        addNotice(started.error);
        return;
      }
      // Show it where it lives, so starting one is not a silent act.
      showSection('reach');
      refreshResearch();
    } catch {
      $input.value = text;   // hand the command back rather than losing it
      autoresize();
    }
    return;
  }

  // /setup-golaam and /update-golaam run on this computer, not in a model
  // (routes/golaam-commands.mjs): asked here, and the report is the answer.
  // /insights: a report on your last 30 days, written by the model picked now, shown here and
  // never added to the chat (routes/insights.mjs; board "Batch 2", B).
  if (/^\/insights\s*$/.test(text)) {
    if (activeSection() !== 'chat') showSection('chat');
    $input.value = '';
    autoresize();
    addUserMessage(text, []);
    const wrap = addAssistantWrap({ live: true });
    const body = wrap.querySelector('.body');
    showThinking(body, 'writing your report');
    inflight = true;
    setInflightUI(true);
    try {
      const data = await (await fetch('/api/insights', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ provider: $providerSelect.value, model: $modelSelect.value }) })).json();
      if (data.ok) appendAssistantText(body, `${data.text}\n\n*Written by ${data.model} from your chats' titles and first questions (${data.chats} chats, last 30 days). Not added to any chat.*`);
      else { hideThinking(body); addError(data.error ?? 'The report was not written.'); }
    } catch (err) {
      hideThinking(body);
      addError(`/insights did not run: ${err.message}`);
    } finally {
      restAnswer(wrap);
      inflight = false;
      setInflightUI(false);
      autoresize();
    }
    return;
  }

  const own = /^\/(setup-golaam|update-golaam)(?:\s+([\s\S]*))?$/.exec(text);
  // One door (board "First setup" v2): /setup-golaam opens the setup; its last step is this same list.
  if (own?.[1] === 'setup-golaam' && !own[2]?.trim() && firstSetup) {
    $input.value = '';
    autoresize();
    void firstSetup.open('again');
    return;
  }
  if (own) {
    if (activeSection() !== 'chat') showSection('chat');
    $input.value = '';
    autoresize();
    addUserMessage(text, []);
    const wrap = addAssistantWrap({ live: true });
    const body = wrap.querySelector('.body');
    showThinking(body, own[1] === 'update-golaam' ? 'checking for updates' : 'checking this computer');
    inflight = true;
    setInflightUI(true);
    try {
      const res = await fetch('/api/golaam-command', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        // The one picked: /setup-golaam checks it too, ChatGPT Web included (board E).
        body: JSON.stringify({ command: own[1], arguments: own[2] ?? '', provider: $providerSelect.value }),
      });
      const data = await res.json();
      // As written: its columns and marks line up in a block.
      appendAssistantText(body, `\`\`\`\n${data.text ?? 'No answer.'}\n\`\`\``);
    } catch (err) {
      hideThinking(body);
      addError(`${text} did not run: ${err.message}`);
    } finally {
      restAnswer(wrap);
      inflight = false;
      setInflightUI(false);
      autoresize();
    }
    return;
  }

  // A file still on its way (break-it M12, the user's choice): this Send waits for it and says so, then
  // goes on with the box as it is then. One that fails or is removed meanwhile sends nothing: the text stays.
  if (!again && uploads?.busy()) {
    if (waitingForUpload) return;
    waitingForUpload = true;
    const note = addNotice(waitingWords(uploads.uploading().map(u => u.name)));
    const arrived = await uploads.wait();
    waitingForUpload = false;
    note?.remove();
    if (!arrived) return;
    text = $input.value.trim();
    if (!text || inflight) return;
  }

  // First run (board "First run, nothing connected", R1a): with nothing that can answer, the message is
  // not sent (the engine answered a red "500 UnknownError"); it stays in the box, and the way to connect is said.
  if (!canAnswer()) {
    if (activeSection() !== 'chat') showSection('chat');
    $messages.querySelector('.no-model-notice')?.remove();
    $messages.insertAdjacentHTML('beforeend', noModelHtml());
    $messages.lastElementChild?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    return;
  }

  // Sending a message means you want to see the answer. The transcript is
  // hidden while a section is open, so a turn started from Studio streamed
  // into a panel nobody was looking at — reported as "I pressed Enter and
  // NOTHING HAPPENED", which is exactly what it looked like.
  //
  // Deliberately not the same as a chip click: putting a command IN the box
  // should leave you where you are, but SENDING one is a request for a reply.
  // The one exception is the Edit room (board 3; the user, 2026-11-20): its
  // words and the box sit together, so you stay, and the answer shows there.
  if (activeSection() !== 'chat' && !openRoom()) showSection('chat');
  // From the room, the message says which recording it is about (shown as sent);
  // the up arrow recalls what you typed.
  const typed = text;
  if (openRoom() && !again) text = `${openRoom().note()}\n${text}`;
  tellTurn('start', text);

  inflight = true;
  setInflightUI(true);
  const model = $modelSelect.value;
  const provider = $providerSelect.value;
  const permissionMode = $modeSelect.value;
  // Feed the up-arrow recall. Capped so a long session does not grow this
  // unbounded, and reset to -1 so the next Up starts from the newest.
  sentHistory.push(typed);
  if (sentHistory.length > 100) sentHistory.shift();
  historyIndex = -1;

  const attachmentsForDisplay = again ? again.attachments : [...pendingAttachments];
  const attachmentPaths = attachmentsForDisplay.map(a => a.path);

  // Off the record's line goes first, at the start of the chat.
  offRecordUi.opening();
  const $sent = addUserMessage(text, attachmentsForDisplay);
  if (!again) {
    $input.value = '';
    pendingAttachments = [];
    renderTray();
  }
  autoresize();

  // A group's room (board 3): the rounds come as the room's own events.
  if (botChat.current()?.kind === 'group') {
    currentAbort = new AbortController();
    try {
      await botChat.sendToGroup(text, { provider, model, permissionMode, signal: currentAbort.signal });
    } catch (err) {
      if (err.name !== 'AbortError') addError(`Request failed: ${err.message}`);
    }
    currentAbort = null;
    inflight = false;
    setInflightUI(false);
    autoresize();
    $input.focus();
    return;
  }

  // Its orb breathes until the turn is over, however it ends (board 24).
  const wrap = addAssistantWrap({ live: true });
  // A bot's answer wears its face (board 2).
  botChat.dress(wrap, botChat.answerer(), { working: true });
  const body = wrap.querySelector('.body');
  showThinking(body, 'thinking');

  let res;
  try {
    currentAbort = new AbortController();
    res = await fetch('/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: currentAbort.signal,
      body: JSON.stringify({
        sessionId,
        resume: pendingResume,
        // By ID; the server resolves the folder. A resumed chat keeps its own.
        workspace: pendingResume ? undefined : workspacePicker.selectedId(),
        message: text,
        model,
        provider,
        permissionMode,
        attachments: attachmentPaths,
        // Off the record, asked for; the engine says in `done` whether it is (sections/off-record.mjs).
        ...(offRecordUi.wanted() ? { offRecord: true } : {}),
        // In a bot's chat: which bot (routes/bots.mjs runs it in its one chat).
        ...botChat.botFields(),
      }),
    });
  } catch (err) {
    hideThinking(body);
    restAnswer(wrap);
    // Nothing came back, so no answer to show (board H4).
    wrap.remove();
    if (err?.name === 'AbortError') {
      addNotice('Stopped.');
    } else {
      // Golaam could not be reached: it has stopped (it listens on this computer only). Your message
      // stays where it was, marked Not sent, with Send again (board H4, A2).
      golaamLink.gone();
      addError(goneCard(GONE_WORDS.notSent, err.message));
      markNotSent($sent, { text, attachments: attachmentsForDisplay }, [...$messages.querySelectorAll('.error-card')].at(-1));
    }
    inflight = false; setInflightUI(false); autoresize(); return;
  }

  // Golaam answered: it is there (the pill goes back to its own state, board H4 B1).
  golaamLink.back();
  // The chat has started in its folder: the chip now says where, and stays.
  if (res.ok) workspacePicker.lock();

  if (!res.ok || !res.body) {
    hideThinking(body);
    restAnswer(wrap);
    addError(`HTTP ${res.status}`);
    inflight = false; setInflightUI(false); autoresize(); return;
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = '';
  async function handle(eventName, data) {
    switch (eventName) {
      case 'session':
        // A bot's chat id is the bot's, never this tab's own chat to come back to.
        if (data.sessionId) { sessionId = data.sessionId; answering.named(data.sessionId); if (!botChat.current()) tabChat.setPageChat(sessionId); workspacePicker.sessionChanged(); }
        break;
      case 'engine_chat':
        // The engine's own id for this chat (break-it H5): kept in the tab, so a reload or a restart finds
        // it. A bot's chat is the bot's, never this tab's own to come back to.
        if (data.id && !botChat.current()) setResume(data.id);
        break;
      case 'init':
        // Could surface model/tools list here if desired
        break;
      case 'fallback':
        showFallback(data);
        break;
      case 'fallback_resolved':
        fallbackResolved(data.id);
        break;
      case 'switched': {
        // A backup answers this one (board "when a model fails" 3): said in a
        // line ABOVE the answer, whose space already exists.
        addNotice(data.text ?? 'Another model answers this one.');
        const note = [...$messages.querySelectorAll('.notice-banner')].at(-1);
        const answer = body.closest('.message');
        if (note && answer?.parentNode) answer.parentNode.insertBefore(note, answer);
        break;
      }
      case 'permission_request': {
        tellTurn('asking');
        // Not awaited inside the event loop: the SSE reader must keep draining
        // while the dialog is open, or the stream stalls behind the very turn
        // this is meant to unblock.
        // Claude's multiple-choice questions come the same way, and are
        // answered in the chat instead of approved.
        const asked = data.toolName === 'AskUserQuestion'
          ? askQuestions(body, data).then(answers => ({ behavior: answers ? 'allow' : 'deny', answers }))
          // Golaam's browser asks under its card, the element ringed (board 16).
          : data.toolName === 'Browser'
            ? browserCards.ask(body, data).then(behavior => ({ behavior }))
            : askPermission(data, body).then(behavior => {
              // Kept as your rule: the list in Settings › Permissions shows it next time it is seen.
              if (behavior === 'always') setTimeout(() => void permissionRules.refresh(), 1000);
              // An email's "Change it" (board "Mail at the desk"): a no that asks for a change.
              if (behavior === 'change') return { behavior: 'deny', change: true };
              return behavior === 'always' ? { behavior: 'allow', always: true } : { behavior };
            });
        asked.then(answer =>
          fetch('/api/permission/answer', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ id: data.id, ...answer }),
          }).catch(() => {}),
        );
        break;
      }
      case 'permission_resolved':
        if (closeQuestionCard(data.id, 'This question expired, so it was skipped.')) break;
        if (browserCards.closeAsk(data.id)) break;
        if (closePermissionCard(data.id, 'This request expired, so it was not allowed.')) break;
        // The server gave up waiting (timeout, or the turn ended). Close the
        // dialog so a dead question does not sit on screen.
        if (!$permOverlay.hidden) {
          $permOverlay.hidden = true;
          addNotice('Permission request expired — denied.');
        }
        break;
      case 'notice':
        // Server-side explanation, e.g. an interactive command that cannot run
        // here. Rendered in the bubble rather than as a banner so it reads as
        // Golaam's reply to what was typed.
        hideThinking(body);
        appendAssistantText(body, data.message ?? '');
        break;
      case 'retrying': {
        // The engine tries the model again (break-it M11): said on the live line, the reason under it.
        const words = retryWords(data);
        if (data.message) body.dataset.retryReason = String(data.message);
        showRetry(body, words);
        break;
      }
      case 'tidied':
        // The chat filled and Golaam tidied it up by itself: one line, never the summary as an answer.
        addNotice(TIDIED);
        break;
      case 'thinking_delta':
        // What the model thought, when it shares it (board 16).
        if (data.text) appendThinkingDelta(body, data.text);
        break;
      case 'assistant_delta':
        if (data.text) appendAssistantDelta(body, data.index ?? 0, data.text);
        break;
      case 'assistant_text':
        // Only arrives when the turn produced no deltas — the server suppresses
        // the completed block otherwise, so this cannot double-print.
        if (data.text) appendAssistantText(body, data.text);
        break;
      case 'tool_call':
        // A hand-off to the background shows as the task's own card, kept current.
        if (data.name === 'Delegate') activityPanel.addTaskCard(body, data.id, data.input);
        // Setting up a schedule or a watch shows its card (board 6); list and remove stay plain.
        else if (data.name === 'Schedule' && ['schedule', 'watch', 'track'].includes(data.input?.action)) activityPanel.addScheduleCard(body, data.id, data.input);
        // A job given (board "One Golaam", step 2): its card, with Undo.
        else if (data.name === 'Schedule' && data.input?.action === 'job') activityPanel.addJobCard(body, data.id, data.input);
        // Golaam's browser: a step on its card (board 16).
        else if (data.name === 'Browser') browserCards.addStep(body, data.id, data.input);
        else addToolBlock(body, data.id, data.name, data.input);
        showThinking(body, 'thinking');
        break;
      case 'tool_result':
        if (activityPanel.hasTaskCard(data.id)) activityPanel.bindTaskCard(data.id, data.content, data.isError);
        else if (browserCards.has(data.id)) browserCards.result(data.id, data.content, data.isError);
        else setToolResult(body, data.id, data.content, data.isError, data.images, data.videos, data.audios);
        showThinking(body, 'thinking');
        break;
      case 'done':
        hideThinking(body);
        // The chat is what the engine holds: off the record, or begun on it.
        offRecordUi.confirm(Boolean(data.offRecord));
        // A turn is the only thing that moves these numbers, so this is when a
        // fresh read is worth the network call — the 60s cache covers
        // everything else.
        refreshUsage({ fresh: true });
        void contextMeter.refresh();
        void statusLine.refresh();
        void chatColor.refresh();
        void spendWarning.refresh();
        // Paint whatever is still queued before deciding the turn produced
        // nothing — the check below reads the DOM, and mid-flight text lives in
        // the queue rather than in it.
        flushTyping();
        // If we never appended any visible text, surface the final result
        if (!body.querySelector('.content') && data.result) {
          appendAssistantText(body, data.result);
        }
        if (!body.querySelector('.content') && !body.querySelector('.tool-block, .task-card')) {
          appendAssistantText(body, '(no response)');
          // Empty after a failed try (break-it M11): the reason the engine gave, not hidden.
          const why = emptyAfterRetry(body.dataset.retryReason);
          if (why && !data.isError) addError(why);
        }
        // The line under the answer (board 13B): the model that answered, and how long the turn took.
        finishAnswer(body.closest('.message'), { model: answerModelLine(data), ms: data.durationMs });
        tellTurn('done', [...body.querySelectorAll('.content')].map(c => c.innerText).join('\n\n'));
        botChat.dress(body.closest('.message'), botChat.answerer());
        break;
      case 'error':
        hideThinking(body);
        addError(data.message || 'Unknown error');
        tellTurn('error', data.message);
        break;
    }
  }

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      const chunks = buf.split('\n\n');
      buf = chunks.pop() ?? '';
      for (const chunk of chunks) {
        let event = 'message';
        let data = '';
        for (const line of chunk.split('\n')) {
          if (line.startsWith('event: ')) event = line.slice(7).trim();
          else if (line.startsWith('data: ')) data += line.slice(6);
        }
        if (!data) continue;
        let parsed; try { parsed = JSON.parse(data); } catch { continue; }
        await handle(event, parsed);
      }
    }
  } catch (err) {
    // An abort is the user pressing Stop, not a failure. Reporting it as
    // "Stream error: The user aborted a request" reads like a bug in the very
    // action they just took.
    // Either way, paint what already arrived rather than leaving it stuck in
    // the queue — on a stop, the partial reply is what the user chose to keep.
    flushTyping();
    // The turn is over either way: its "thinking" dots go (they stayed on
    // after Stop, as if it were still working).
    hideThinking(body);
    if (err?.name === 'AbortError') {
      addNotice('Stopped.');
    } else {
      // The line to Golaam broke mid-answer: it stopped (board H4). What it wrote stays; an empty answer goes.
      golaamLink.gone();
      const wrote = body.querySelector('.content, .tool-block, .task-card');
      if (!wrote) wrap.remove();
      addError(goneCard(wrote ? GONE_WORDS.midway : GONE_WORDS.before, err.message));
    }
  }

  // However it ended (a stream that closed without "done" too), nothing is thinking now.
  hideThinking(body);
  restAnswer(wrap);
  currentAbort = null;
  inflight = false;
  setInflightUI(false);
  autoresize();
  $input.focus();
});

/**
 * A message that could not go (board H4, A2): kept where it is, faded, "Not sent" and Send again under it.
 * Send again takes it and its red card away and sends it as Enter would; your box is left alone.
 */
function markNotSent($msg, message, $card) {
  if (!$msg) return;
  $msg.classList.add('not-sent');
  const foot = document.createElement('div');
  foot.className = 'not-sent-foot';
  const mark = document.createElement('span');
  mark.textContent = GONE_WORDS.notSentMark;
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'btn not-sent-again';
  button.textContent = GONE_WORDS.sendAgain;
  button.addEventListener('click', () => {
    if (inflight) { sayOnceWhileAnswering('sending'); return; }
    $msg.remove();
    $card?.remove();
    resend = message;
    $form.requestSubmit();
  });
  foot.append(mark, button);
  ($msg.querySelector('.bubble') ?? $msg).append(foot);
}

// ---------- new chat ----------
async function startNewChat() {
  // Not while an answer runs: it would stream into nothing (break-it H1; board A1, as a bot's chat).
  if (inflight) { sayOnceWhileAnswering('switching'); return; }
  // A new chat: nothing from the old one is still being read aloud.
  stopReading();
  // Out of a group's room (board 3) first: the new chat is your own.
  if (botChat.current()) botChat.leave();
  // Golaam gone (board H4): a stopped Golaam holds no chat to forget (it starts again empty); the page goes on.
  await fetch('/api/new-session', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ sessionId }),
  }).catch(() => {});
  offRecordUi.left();
  sessionId = newSessionId();
  tabChat.setPageChat(sessionId);
  setResume(null);
  contextMeter.hideNotice();
  void contextMeter.refresh();
  void statusLine.refresh();
  void chatColor.refresh();
  workspacePicker.reset();
  offRecordUi.fresh();
  // Another chat: a file still on its way stops (break-it M12).
  uploads?.clear();
  pendingAttachments = [];
  renderTray();
  drawFreshChat();
}
$newChat.addEventListener('click', () => void startNewChat());

// ---------- past chats: sections/history.mjs ----------
// Picking a chat retires the current worker and mints a fresh browser session,
// exactly as + New chat does, then arms pendingResume for the next message.
// NOTHING is resumed on the click itself: spawning a CLI the moment a row is
// chosen would start a process for a chat someone is only glancing at, and the
// warm-worker path is the one place this file has already had bugs twice.
// ---------- what Golaam made: sections/gallery.mjs ----------
// The popover's second tab, plus the dialog a tile opens. Created first, so
// createHistory below can be handed it as the thing that fills that tab.
const made = createGallery({
  $grid: $madeGrid,
  $overlay: document.getElementById('made-overlay'),
  $title: document.getElementById('made-title'),
  $stage: document.getElementById('made-stage'),
  $prompt: document.getElementById('made-prompt'),
  $dl: document.getElementById('made-dl'),
  $copy: document.getElementById('made-copy'),
  $delete: document.getElementById('made-delete'),
  $close: document.getElementById('made-close'),
  $back: document.getElementById('made-back'),
  $reveal: document.getElementById('made-reveal'),
  // Back returns to the popover, on the tab you were looking at.
  onBack: () => openHistory('made'),
  token: TOKEN,
  addError,
  // A picture leads back to the conversation that asked for it. Only possible
  // because the sidecar records the session id AND the web can now resume one.
  onOpenChat: sessionId_ => resumeChat({ id: sessionId_, title: 'the chat that made that file' }),
  // One list with Studio's Library (decisions/0004, slice 4b): the way there,
  // a project's way in, and a delete here is gone there too.
  onOpenLibrary: () => { closeHistory(); studioPage?.openLibrary(); },
  onOpenProject: project => studioPage?.openProject(project),
  onOpenEditRoom: how => openEditRoom(how),
  onDeleted: item => studioPage?.forget(item),
});

/**
 * Ties this tab's page chat to its engine chat on the server (break-it H5): a reload, Golaam back after a
 * restart, a chat from Past chats. Then /tag, /color and the chat's bars find it before any new message.
 */
async function attachTab() {
  if (!pendingResume) return null;
  const answer = await fetch('/api/chat/attach', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ sessionId, chat: pendingResume }),
  }).then(r => r.json()).catch(() => null);
  if (answer?.ok) {
    void contextMeter.refresh();
    void statusLine.refresh();
    void chatColor.refresh();
  }
  return answer;
}

// Each pick of a past chat counts: only the last one draws (break-it H5: two fast picks showed it twice).
let picks = 0;

/** Retire this browser session and arm the next message to resume `session`. */
async function resumeChat(session) {
  // Not while an answer runs (break-it H1; board A1): Past chats, a picture's chat, Activity's.
  if (inflight) { sayOnceWhileAnswering('switching'); return; }
  const pick = ++picks;
  // Golaam gone (board H4): a stopped Golaam holds no chat to forget (it starts again empty); the page goes on.
  await fetch('/api/new-session', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ sessionId }),
  }).catch(() => {});
  if (pick !== picks) return;
  offRecordUi.left();
  sessionId = newSessionId();
  tabChat.setPageChat(sessionId);
  setResume(session.id);
  // A past chat is never off the record: no switch.
  offRecordUi.hide();
  contextMeter.hideNotice();
  // Tied at once, so /tag, /color and the bars find it (break-it H5); they ask again once it is.
  void attachTab();
  workspacePicker.showResumed(session.cwd);
  // Another chat: a file still on its way stops (break-it M12).
  uploads?.clear();
  pendingAttachments = [];
  renderTray();
  // Empty, not a fresh chat's splash: this is not a new
  // chat, and offering that prompt would say the opposite of what happened.
  $messages.innerHTML = '';
  $input.focus();
  // The whole conversation, as it was said (board 12); you carry on below it.
  const opening = pendingResume;
  let shown = false;
  try {
    const res = await fetch(`/api/sessions/transcript?id=${encodeURIComponent(session.id)}`).then(r => r.json());
    // Another chat picked meanwhile (or this one again): this pick is no longer the one on screen.
    if (pendingResume !== opening || pick !== picks) return;
    // Deleted meanwhile (board 26): said so, and the next message starts a fresh chat.
    if (res.gone) {
      setResume(null);
      addNotice('This chat was deleted.');
      return;
    }
    if (res.ok && res.entries?.length) {
      if (res.phone || session.source === 'telegram') {
        const started = session.createdAt ? new Date(session.createdAt).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }) : '';
        addNotice(`A Telegram chat${started ? ` · started ${started}` : ''} · you can carry on here or on your phone`);
      }
      replayTranscript(res.entries);
      shown = true;
    }
  } catch { /* the notice below says what it can */ }
  if (!shown && pendingResume === opening && pick === picks) addNotice(`Continuing "${session.title || 'untitled chat'}". Send a message to pick it up.`);
}

// ---------- Backup models: sections/backups.mjs (board "when a model fails" 2) ----------
const backups = createBackups({ addError });
backups.refresh();

// ---------- Bots: sections/bots.mjs, sections/bot-chat.mjs ----------
// Board "Bots and dictation" 1-3 (Hermes' Bot Mode): the roster, and a bot's
// one chat or a group's room in the message column. A bot's chat id never
// becomes this tab's own chat (a reload comes back to your chats).
let botRoster = null;
const botChat = createBotChat({
  token: TOKEN, $messages, $input, $providerSelect, $modelSelect, $modelControl,
  $newChatGroup: $newChat.closest('.split-btn'),
  $workspaceBar: document.querySelector('.workspace-bar'),
  addAssistantWrap, addUserMessage, appendAssistantText, finishAnswer, showThinking, hideThinking, restAnswer,
  replayTranscript, addNotice, addError, scrollToBottom, loadModels,
  getBots: () => botRoster, refreshBots: () => botsSection.refresh(), showSection,
  restorePlaceholder: () => syncPlaceholder(),
  onLeave: () => startOwnChat(),
});
const botsSection = createBots({
  token: TOKEN, addError, addNotice,
  onOpenBot: name => openBotChat(name),
  onOpenGroup: group => openGroupChat(group),
  onPastChat: (bot, sessions) => showBotPastChats(bot, sessions),
  onChanged: roster => { botRoster = roster; },
});
botsSection.refresh();

/**
 * Leaving this tab's own chat for a bot's: one off the record is erased on the
 * way (the server, through /api/new-session, as New chat does); and no switch
 * in a bot's chat.
 */
async function leaveOwnChatForBot() {
  if (offRecordUi.isStarted() && !botChat.current()) {
    await fetch('/api/new-session', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sessionId }) }).catch(() => {});
  }
  if (!botChat.current()) offRecordUi.left();
  offRecordUi.hide();
}

/** Leave whatever chat this tab is in for a bot's one chat. */
async function openBotChat(name) {
  if (inflight) { sayOnceWhileAnswering('switching'); return; }
  await leaveOwnChatForBot();
  stopReading();
  setResume(null);
  // Another chat: a file still on its way stops (break-it M12).
  uploads?.clear();
  pendingAttachments = [];
  renderTray();
  const id = await botChat.openBot(name);
  if (id) sessionId = id;
  contextMeter.hideNotice();
  void contextMeter.refresh();
  void statusLine.refresh();
  void chatColor.refresh();
}

async function openGroupChat(group) {
  if (inflight) { sayOnceWhileAnswering('switching'); return; }
  await leaveOwnChatForBot();
  stopReading();
  setResume(null);
  await botChat.openGroup(group);
  sessionId = newSessionId();
  contextMeter.hideNotice();
  void contextMeter.refresh();
  void statusLine.refresh();
  void chatColor.refresh();
}

/** Back from a bot's chat: a fresh chat of your own, as + New chat starts. */
function startOwnChat() {
  sessionId = newSessionId();
  tabChat.setPageChat(sessionId);
  setResume(null);
  contextMeter.hideNotice();
  void contextMeter.refresh();
  void statusLine.refresh();
  void chatColor.refresh();
  workspacePicker.reset();
  offRecordUi.fresh();
  drawFreshChat();
}

/** Hermes' "Sessions" for a bot: its one chat, and each group room it is in. */
function showBotPastChats(bot, sessions) {
  showSection('chat');
  const inner = ensureMessagesInner();
  const box = document.createElement('div');
  box.className = 'bot-routine-form';
  box.innerHTML = `<b>${botLabel(bot)}'s chats</b>`;
  const add = (label, run) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'btn sm';
    b.textContent = label;
    b.addEventListener('click', run);
    box.appendChild(b);
  };
  if (!sessions.length) box.append('No chats yet.');
  for (const s of sessions) {
    if (s.kind === 'group' && s.group) add(`Group: ${s.group}`, () => openGroupChat(s.group));
    else if (s.kind === 'chat') add('Its one chat', () => openBotChat(bot.name));
  }
  inner.appendChild(box);
  scrollToBottom();
}

/** Who @ can name here: the group's bots and @everyone in a room; any other bot elsewhere. */
function botMentionables() {
  const here = botChat.current();
  if (here?.kind === 'group') {
    return [
      ...here.members.map(b => ({ name: b.name, description: b.title ?? '', kind: 'bot' })),
      { name: 'everyone', description: 'every bot in the group', kind: 'bot' },
    ];
  }
  return (botRoster?.bots ?? [])
    .filter(b => !(here?.kind === 'bot' && here.bot.name === b.name))
    .map(b => ({ name: b.name, description: b.title ? `${b.title}: hand it a job` : 'hand it a job', kind: 'bot' }));
}

const { openHistory, closeHistory } = createHistory({
  $toggle: $historyToggle,
  $tabs: $historyTabs,
  made,
  $pop: $historyPop,
  $search: $historySearch,
  $list: $historyList,
  addError,
  onPick: resumeChat,
  // Golaam's chat, pinned on top (board "The chat places", C1a).
  onDesk: () => void openBotChat('golaam'),
  // A tag's × (board "Batch 2", A1a): taken off that chat, by its engine session and folder.
  onUntag: async (session, tag) => {
    try {
      const answer = await (await fetch('/api/tags/remove', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ session: session.id, directory: session.cwd ?? undefined, tag }) })).json();
      if (!answer.ok) { addError(answer.error ?? 'The tag was not taken off.'); return null; }
      return answer.tags;
    } catch (err) {
      addError(`The tag was not taken off: ${err.message}`);
      return null;
    }
  },
});

// Providers first, then models: loadModels() reads $providerSelect.value to
// decide which catalogue to ask for, so populating it afterwards would send
// the first request with an empty provider.
loadProviders().then(loadModels).then(() => {
  refreshUsage();
  void contextMeter.refresh();
  void statusLine.refresh();
  void chatColor.refresh();
  void spendWarning.refresh();
  // Also fills the status bar's "accounts · keys" count.
  refreshAccounts();
});
// Not awaited: the catalogue spawns a runtime and takes a few seconds, and
// nothing else depends on it. Typing `/` before it lands simply shows no menu.
loadCommands();
autoresize();
$input.focus();

// ---------- research (reach section): sections/research.mjs ----------
// Its runs, reports and deleting them. It is handed a getter for the page's
// current section, so it polls only while Reach is open.
// A finished report, read inside its card in Research and in Activity (boards "Reading a research
// report", "Report in its card"). "Ask about this" puts the terminal's words in the box below (B1a).
const reportReader = createReportReader({
  renderMarkdown,
  draw: reportHtml,
  addNotice,
  addError,
  onAsk: text => putInBox(text),
  // A deeper run started from the reader: the Research list shows it at once.
  onChanged: () => refreshResearch(),
});
const { refreshResearch, researchChoices } = createResearch({ activeSection, reportReader, onAsk: text => putInBox(text), currentSelection: () => ({ provider: $providerSelect.value, model: $modelSelect.value }) });


/* ---------- Play (Stremio-compatible addons) ----------
   Add-ons, their catalogues, sources and the player: sections/play.mjs. It is
   handed the token its media URLs carry, and showSection for "Browse in Play". */
const { refreshPlay } = createPlay({ token: TOKEN, showSection, putInBox: text => putInBox(text) });


/* ---------- Studio: sections/studio.mjs ----------
   Its renders list and its settings. It is handed the token its video URLs carry. */
const { refreshRenders } = createStudio({ token: TOKEN, onFinished: () => void studioPage?.refresh() });

/**
 * Studio (sections/studio-page.mjs): a chat working in `folder`, a project's
 * or Studio's own. Its latest chat there is opened (a project IS its chat and
 * its folder), as Past chats opens one; with none there yet, a new chat
 * starts working in it, the cursor in the box. Nothing is sent: only the box
 * sends (DESIGN.md).
 */
async function openFolderChat(folder, name, { stay = false } = {}) {
  if (!folder) return;
  if (inflight) { sayOnceWhileAnswering('switching'); return; }
  // Windows' folders compare without case; a Mac's and Linux's with it.
  const same = p => {
    const clean = String(p || '').replace(/\\/g, '/').replace(/\/+$/, '');
    return /^[a-z]:\//i.test(clean) ? clean.toLowerCase() : clean;
  };
  const rows = await fetch('/api/sessions?limit=200').then(r => r.json()).then(d => d.sessions ?? []).catch(() => []);
  const last = rows.find(row => same(row.cwd) === same(folder));
  if (last) { if (!stay) showSection('chat'); await resumeChat(last); return; }
  await startNewChat();
  const added = await fetch('/api/workspaces', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path: folder, name }),
  }).then(r => r.json()).catch(() => null);
  if (added?.ok) workspacePicker.use(added.workspace, added.workspaces);
  else addError(added?.error || 'Could not work in that folder.');
  if (stay) return;
  showSection('chat');
  $input.focus();
}

/* ---------- Studio's pages that hold the box: the Edit room (sections/edit-room.mjs)
   and Ready to post (sections/post-room.mjs) ----------
   Board 3: the work and the box together. While one shows on Studio, the box sits in
   its right column (body.in-studio-room), sending keeps you there, and the message
   says which recording or kit it is about. One rule for both, here. */
const studioRooms = [];
function openRoom() { return activeSection() === 'studio' ? studioRooms.find(room => room.isOpen()) ?? null : null; }
function syncRooms() {
  const room = openRoom();
  document.body.classList.toggle('in-studio-room', !!room);
  boxHint = room?.hint ?? null;
  syncPlaceholder();
}
const editRoom = createEditRoom({
  token: TOKEN, gallery: made, putInBox: text => putInBox(text), openFolderChat, addError,
  showChat: () => showSection('chat'),
  onClose: syncRooms, changed: syncRooms,
  onTurn: fn => turnWatchers.add(fn),
});
const postRoom = createPostRoom({
  token: TOKEN, addError, onClose: syncRooms, changed: syncRooms,
  onTurn: fn => turnWatchers.add(fn),
});
studioRooms.push(editRoom, postRoom);
watchSection(name => { for (const room of studioRooms) room.shown(name === 'studio'); });
/** Open the Edit room on a project's recording (or an edit or clip of it). */
async function openEditRoom(how) {
  if (postRoom.isOpen()) postRoom.close();
  showSection('studio');
  await editRoom.open(how);
}
/** Open Ready to post on a project's kit; the box works in the project's chat. */
async function openPostRoom({ project, kitName }) {
  if (editRoom.isOpen()) editRoom.close();
  showSection('studio');
  await openFolderChat(project.path, project.name, { stay: true });
  await postRoom.open({ project, kitName });
}

studioPage = createStudioPage({
  token: TOKEN, gallery: made, showSection, openFolderChat, addError, openEditRoom,
  putInBox: text => putInBox(text),
  // Board 3: on Studio the box says "Working in Studio". Only for a chat not
  // started yet that is still in Golaam's own folder: a folder you picked, or
  // a chat already going, stays as it is.
  useStudio: async folder => {
    if (activeSection() !== 'studio' || !workspacePicker.isFresh()) return;
    const added = await fetch('/api/workspaces', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path: folder, name: 'Studio' }),
    }).then(r => r.json()).catch(() => null);
    if (added?.ok && workspacePicker.isFresh()) workspacePicker.use(added.workspace, added.workspaces);
  },
});

/* ---------- a Studio project's work, beside its chat: sections/project-dock.mjs ----------
   Docked as Golaam's browser docks, whenever this chat works in a project's folder. */
const projectDock = createProjectDock({
  token: TOKEN, gallery: made, putInBox: text => putInBox(text),
  openStudio: () => { showSection('studio'); },
  openEditRoom, openPostRoom,
  folder: () => workspacePicker.folder(),
  onFolder: fn => workspacePicker.onFolder(fn),
  watchSection, activeSection,
});

/* ---------- pictures, videos and voices: sections/engines.mjs ----------
   Settings → Pictures, Videos and Voices, and the approval dialog's price
   for a video. */
const { loadPictureEngines, loadVideoEngines, loadVoiceEngines, videoCostNote } = createEngines();


/* ---------- connections ----------
   Every account, key and service Golaam can use: sections/connections.mjs.
   It is handed the two things it changes elsewhere on the page: the @ menu's
   list, and what is reloaded once a key changes. */
const { refreshConnections, showProviderPicker, signInAccount, keyForm: connectionKeyForm, signInInto } = createConnections({
  createProviderPicker,
  // Board 23: ChatGPT's sign-in, in Golaam's browser beside Settings.
  chatGptSignIn: {
    open: options => browserDock.openSignIn(options),
    end: () => browserDock.endSignIn(),
  },
  onMentionables: list => { mentionables = list; },
  onChecksChanged: () => { loadProviders(); },
  // The Connections card's "No internet" box (board "Where Golaam is working" v2): think on this computer now, or
  // set that up (the first setup's own step; Settings › Accounts & models when the first setup is off).
  onWhereAction: what => {
    if (what === 'use-local') pickProvider('ollama');
    else if (firstSetup) void firstSetup.open('again', { to: 'local' });
    else openSettings('accounts');
  },
  onKeysChanged: () => {
    forgetSetupChecks();
    loadPictureEngines({ fresh: true });
    loadVideoEngines({ fresh: true });
    loadVoiceEngines({ fresh: true });
    loadProviders();
    // A fallback card waiting on a new provider or key: it again, with it on.
    void refreshFallback();
  },
});
openAddProvider = showProviderPicker;

// ---------- Claude on your own plan: sections/claude-plan.mjs ----------
// Its row in Accounts & models; refreshed whenever the accounts are. Saving or
// removing its token changes the provider list, so the pickers follow.
const claudePlan = createClaudePlan({ onChanged: () => { loadProviders().then(loadModels); } });
const refreshAccounts = () => {
  void claudePlan.refresh();
  return refreshConnections();
};

// ---------- Models for this computer: sections/local-models.mjs ----------
// A page of Settings › Accounts & models. Use it answers with that model (the menus at the top); a model
// installed joins the model menu once Golaam's engine has started again with it (routes/local-models.mjs).
const localModels = createLocalModels({
  $root: document.getElementById('local-models'),
  selection: () => ({ provider: $providerSelect.value, model: $modelSelect.value }),
  useModel: id => useLocalModel(id),
  onInstalled: id => { void localModelArrives(id); },
});
// Setup's "You can Continue: Golaam switches to it when it's ready": the models installed from there.
const useWhenReady = new Set();

// The model menu's "Find models for this computer…" (listbox.mjs gl-more): that screen.
$modelSelect.addEventListener('gl-more', () => openSettings('local-models'));

/** Answers with this local model: the model menu remembers it for Ollama, and Ollama becomes the provider. */
function useLocalModel(id) {
  localStorage.setItem(modelKeyFor('ollama'), id);
  if ($providerSelect.value === 'ollama') void loadModels().then(() => { forgetSetupChecks(); localModels.redraw(); });
  else pickProvider('ollama', id);
  // The provider changed: its list comes in a moment, then the screen says "Using now" on the right row.
  setTimeout(() => localModels.redraw(), 1500);
}

/** A model just installed: once the engine offers it (it starts again with it, some seconds), the menus show it. */
async function localModelArrives(id) {
  for (let i = 0; i < 40; i++) {
    await new Promise(r => setTimeout(r, 3000));
    try {
      const data = await fetch('/api/models?provider=ollama').then(r => r.json());
      if (!data.models?.includes(id)) continue;
      await loadProviders();
      if (useWhenReady.delete(id)) useLocalModel(id);
      else if ($providerSelect.value === 'ollama') await loadModels();
      localModels.arrived(id);
      return;
    } catch { /* the engine starting again */ }
  }
}

// ---------- the first setup: sections/first-setup.mjs ----------
// Choose your AI, About you, Ready. Everything it connects goes through the pieces above: Settings' key form
// and sign-ins, Claude's sign-in, Add a provider. FIRST_SETUP_ON false: none of it, the page as before.
if (FIRST_SETUP_ON) {
  // One kit for both places the setup draws: the full window and Settings › Accounts & models.
  const setupKit = {
      keyForm: (entry, options) => connectionKeyForm(entry, options),
      signIn: (id, wrap) => {
        if (id === 'claude') claudePlan.signInInto(wrap);
        else void signInInto(id, wrap);
        return true;
      },
      showProviderPicker: options => showProviderPicker(options),
      // On this computer: Golaam's pick installs here (Models for this computer's downloads); its screen.
      local: {
        install: (id, { useWhenReady: use = false } = {}) => { if (use) useWhenReady.add(id); return localModels.install(id); },
        cancel: id => { useWhenReady.delete(id); return localModels.cancel(id); },
        pull: id => localModels.pull(id),
        onPulls: fn => localModels.onPulls(fn),
        openScreen: () => openSettings('local-models'),
      },
  };
  const setupLabel = () => {
    const picked = $providerSelect.selectedOptions[0];
    if (!picked || picked.disabled) return '';
    return [picked.textContent, $modelSelect.selectedOptions[0]?.textContent].filter(Boolean).join(' · ');
  };
  firstSetup = createFirstSetup({
    $root: document.getElementById('first-setup'),
    kit: setupKit,
    canAnswer,
    pickProvider,
    // Step 3's "Your AI": the provider and the model that will answer, as the menus at the top say.
    providerLabel: setupLabel,
    selection: () => ({ provider: $providerSelect.value, model: $modelSelect.value }),
    onClose: ({ how }) => {
      if (how === 'skip') sessionStorage.setItem(SETUP_SKIPPED_KEY, '1');
      if ($messages.querySelector('.empty-state')) drawFreshChat();
      $input.focus();
    },
  });
  connectAi = createFirstSetup({
    $root: document.getElementById('connect-ai'),
    place: 'settings',
    kit: setupKit,
    canAnswer,
    pickProvider,
    providerLabel: setupLabel,
    selection: () => ({ provider: $providerSelect.value, model: $modelSelect.value }),
  });
  // A page that has never had anything answer (a fresh install): the setup comes before the list does, saying
  // "Getting Golaam ready" while the engine starts (a minute or two the first time). Not at once: someone already
  // set up, on this page's first visit after an update, would see it flash (the list comes in about a second).
  if (!localStorage.getItem(ANSWERED_ONCE_KEY) && !sessionStorage.getItem(SETUP_SKIPPED_KEY)) {
    setTimeout(() => { if (!providersCame) void firstSetup.open('first'); }, 1500);
  }
  // The welcome's Connect a model, a no-model notice's, and Settings › About's Run setup again: one door.
  document.addEventListener('click', event => {
    if (!event.target.closest?.('[data-open-setup]')) return;
    event.preventDefault();
    void firstSetup.open('again');
  });
} else {
  document.getElementById('setup-again-row')?.remove();
  document.getElementById('connect-ai')?.remove();
  const note = document.getElementById('about-setup-note');
  if (note) note.textContent = 'What this computer has for Golaam, and what is still missing. Type /setup-golaam in a chat for the same list, and /update-golaam to get the newest Golaam.';
}

/**
 * Picks what answers, as the menus at the top do (their change handler saves it). No provider: keep the pick
 * if it can answer, else the first one that can (a key just saved: Golaam answers with it).
 */
function pickProvider(provider, model) {
  const options = [...$providerSelect.options];
  const target = provider
    ? options.find(o => o.value === provider && !o.disabled)
    : ($providerSelect.selectedOptions[0]?.disabled === false ? null : options.find(o => !o.disabled));
  if (model && provider) localStorage.setItem(modelKeyFor(provider), model);
  if (!target || target.value === $providerSelect.value) return;
  $providerSelect.value = target.value;
  $providerSelect.dispatchEvent(new Event('change'));
}

/* ---------- settings, and the status bar: sections/settings.mjs ----------
   One page for what configures Golaam, and the thin bar along the bottom that
   opens it. Created last, where both always were; the usage strip near the
   top is handed toggleConnPop as a function for that reason. */
// ---------- storage: sections/storage.mjs ----------
// What is using the disk, under Settings beside Usage. Created before
// createSettings, which draws it when that tab opens.
const { drawStorage } = createStoragePanel({
  $total: document.getElementById('storage-total'),
  $groups: document.getElementById('storage-groups'),
  $home: document.getElementById('storage-home'),
  addError,
});

// ---------- activity: sections/activity.mjs ----------
// Work handed off to the background: the pill at the left of the status bar,
// its card, the reviews it waits on, and a task's card where a chat handed it off.
const activityPanel = createActivityPanel({
  $pill: document.getElementById('activity-pill'),
  // A finished research report reads in its card there too (board "Report in its card").
  reportReader,
  $card: document.getElementById('activity-card'),
  $review: document.getElementById('review-overlay'),
  $page: document.getElementById('activity-page'),
  addError,
  showSection,
  openChat: (id, title) => resumeChat({ id, title }),
  getSessionId: () => sessionId,
  // A picture or PDF in the file preview is an <img>/<iframe>, which the fetch
  // wrapper above never reaches: its address carries the token.
  token: TOKEN,
  // 3 · B: when a task ends, the chat that handed it off says so, as Golaam's
  // own message, marked as coming from the background task.
  // Golaam's desk (board "One Golaam", step 1): what it said by itself in its chat, with the code's facts under it.
  addReport: (text, desk) => {
    const wrap = addAssistantWrap();
    wrap.querySelector('.role').textContent = desk ? DESK_ROLE : 'golaam · from the background task';
    appendAssistantText(wrap.querySelector('.body'), text);
    if (desk) drawDeskFacts(wrap.querySelector('.body'), desk);
  },
  // A notice the desk tells (board "One Golaam", step 1) opens Golaam's chat, at its facts when they are there.
  openDesk: async noticeId => {
    await openBotChat('golaam');
    const at = noticeId ? $messages.querySelector(`[data-desk-notice="${CSS.escape(noticeId)}"]`) : null;
    at?.scrollIntoView({ block: 'center' });
  },
});

// ---------- Golaam's browser: sections/browser.mjs ----------
// Browser tool steps draw one card per run of steps (board 16): where it is, a
// picture of the page, each step; Take control and Give back (board 17).
// Inside Golaam (boards 20–21) the page plays live in a panel beside the chat.
const browserDock = createBrowserDock({ token: TOKEN, addError, $messages });
const browserCards = createBrowserCards({ addError, token: TOKEN, dock: browserDock });
browserDock.onControl(on => browserCards.setControl(on));
setToolCards({
  claim: (body, id, name, input) => name === 'Browser' && browserCards.addStep(body, id, input, { replay: true }),
  result: (id, text, isError) => browserCards.result(id, text, isError, { replay: true }),
});
void browserCards.load();
// Settings → Browser (boards 19 and 22).
const browserSettings = createBrowserSettings({
  $root: document.getElementById('settings-browser'),
  addError,
  showBrowser: () => { showSection('chat'); browserDock.open(); },
  onMode: mode => browserCards.setMode(mode),
  // Sign in again, in the app (board "App browser panel" 5): the panel's sign-in, and ChatGPT's own in Connections.
  signIn: { open: options => browserDock.openSignIn(options), end: () => browserDock.endSignIn(), isOpen: () => browserDock.isOpen() },
  signInAccount: id => signInAccount(id),
});

// ---------- memory: sections/memory.mjs ----------
// What Golaam remembers, under Settings. It opens on the notes of the folder
// the current chat works in.
const { drawMemory } = createMemoryPanel({
  $root: document.getElementById('settings-memory'),
  getWorkspaceId: () => workspacePicker.selectedId(),
  addError,
});

// When Golaam runs with no chat open, and the heartbeat: Settings → Background.
const { drawBackground } = createBackgroundPanel({
  $root: document.getElementById('settings-background'),
  addError,
});

// Your mail: Settings → Your mail, the one place a mailbox is set (board "Mail at the desk").
const { drawMail } = createMailPanel({
  $root: document.getElementById('settings-mail'),
  addError,
});

// Golaam on your phone: Settings → Your phone.
const { drawTelegram } = createTelegramPanel({
  $root: document.getElementById('connections-telegram'),
  addError,
});

const { refreshSettings, syncDefaultModeSetting, toggleConnPop, openSettings } = createSettings({
  $modeSelect, MODE_KEY, showSection, drawSetup, drawSettingsUsage, toggleUsagePanel, refreshConnections: refreshAccounts, refreshPlay,
  drawStorage: () => drawStorage(),
  drawMemory: () => drawMemory(),
  drawBackground: () => drawBackground(),
  drawMail: () => drawMail(),
  drawBrowserSettings: () => browserSettings.draw(),
  drawTelegram: () => drawTelegram(),
  drawLocalModels: () => localModels.open(),
  drawAccounts: () => connectAi?.show(),
});

// ---------- one pop-up at a time (canvas "Golaam-Web, one look", board 3) ----------
// Opening one closes the others, each through its own close, so its button and
// state follow. The usage and connections cards already did this for each other.
{
  const closers = {
    'history-pop': () => closeHistory(),
    'workspace-menu': () => workspacePicker.close(),
    'usage-panel': () => toggleUsagePanel(false),
    'conn-pop': () => toggleConnPop(false),
    'context-panel': () => contextMeter.close(),
    'stats-panel': () => statsPanel.close(),
    'files-panel': () => filesPanel.close(),
    'keys-panel': () => keysPanel.close(),
    'sent-pop': () => sentSearch.close(),
    'activity-card': () => activityPanel.closeCard(),
  };
  const oneAtATime = new MutationObserver(records => {
    for (const { target } of records) {
      if (target.hidden) continue;
      for (const [id, close] of Object.entries(closers)) {
        if (id !== target.id && document.getElementById(id)?.hidden === false) close();
      }
    }
  });
  for (const id of Object.keys(closers)) {
    const el = document.getElementById(id);
    if (el) oneAtATime.observe(el, { attributes: true, attributeFilter: ['hidden'] });
  }
}

// ---------- a reload keeps a chat off the record (board "One Golaam", step 3, T3a) ----------
// Drawn again, marked, if the server still holds it; erased meanwhile (Golaam closed): a fresh chat.
void offRecordUi.restore(entries => replayTranscript(entries), () => { $messages.innerHTML = ''; });

// ---------- a reload brings this tab's chat back (break-it H5, R1) ----------
// What you see is what Golaam remembers: the chat this tab was in is drawn again (as Past chats draws one)
// and tied to the server at once. Deleted meanwhile: a fresh chat. Still answering (C1: closing the page
// does not stop it): a quiet line says so, Stop works, and the answer is drawn when it is done.
async function restoreTabChat() {
  const id = pendingResume;
  if (!id || botChat.current()) return;
  const tied = await attachTab();
  if (tied?.gone) { setResume(null); return; }
  let res = null;
  try { res = await fetch(`/api/sessions/transcript?id=${encodeURIComponent(id)}`).then(r => r.json()); } catch { /* Golaam gone: the pill says so */ }
  if (pendingResume !== id || !res?.ok) return;
  // A past chat is never off the record: no switch.
  offRecordUi.hide();
  if (res.cwd) workspacePicker.showResumed(res.cwd);
  $messages.innerHTML = '';
  if (res.entries?.length) replayTranscript(res.entries);
  if (res.busy) await followRunningAnswer(id);
}

/** An answer this tab did not start here (it was reloaded mid-answer): shown when it is done. */
async function followRunningAnswer(id) {
  inflight = true;
  setInflightUI(true);
  addNotice(STILL_ANSWERING);
  while (pendingResume === id) {
    await new Promise(r => setTimeout(r, 3000));
    const res = await fetch(`/api/sessions/transcript?id=${encodeURIComponent(id)}`).then(r => r.json()).catch(() => null);
    // Golaam gone meanwhile, or still writing: look again.
    if (!res?.ok || res.busy) continue;
    $messages.innerHTML = '';
    replayTranscript(res.entries ?? []);
    break;
  }
  inflight = false;
  setInflightUI(false);
}
// A message sent before it is drawn waits for it: drawing it afterwards would wipe the new answer off the
// screen while it streams (found live: the answer showed empty).
const restoring = restoreTabChat().catch(() => {});

// ---------- opened at one place: ?open=<where> (open-link.mjs) ----------
// The Next terminal's "open it on the page" doors start the window this way; the
// Golaam app's tray asks the open window the same (Golaam's chat, Activity).
function openAt(where) {
  const tabs = [...document.querySelectorAll('.settings-tab')].map(b => b.dataset.tab);
  const open = parseOpen(where, tabs);
  if (open?.settings !== undefined) openSettings(open.settings ?? undefined);
  else if (open?.bot) void openBotChat(open.bot);
  else if (open?.section) showSection(open.section);
}
window.golaamApp?.onOpen?.(openAt);
{
  const url = new URL(location.href);
  openAt(url.searchParams.get('open'));
  if (url.searchParams.has('open')) {
    url.searchParams.delete('open');
    history.replaceState(null, '', url.pathname + url.search + url.hash);
  }
}
