// ─────────────────────────────────────────────────────────────────────────────
// The chat places, saying what each one is (the Next page)
// ─────────────────────────────────────────────────────────────────────────────
// Board "The chat places" (https://claude.ai/artifact/SrDfT4WD6jMUxmnV8xA31v;
// the user's OK: C1a, C2a, C3a, coding named first). Three kinds of chat:
// Golaam's chat (the default bot's one chat, where Golaam tells you things),
// your chats (Past chats; the same memory), and Off the record (keeps
// nothing). Bots is the list of helpers. The words live here once: a fresh
// chat (index.html's first screen and chat.js's new chat), Past chats' pinned
// row (sections/history.mjs) and the Bots page (sections/bots.mjs).
// ─────────────────────────────────────────────────────────────────────────────

import { FIRST_SETUP_ON } from './first-setup.mjs';

// The ways to connect, in the words both screens use (the terminal's Accounts & models is that list itself).
const CONNECT_WAYS = 'Sign in to an AI you already use, add a key, or run one free on this computer with Ollama.';

export const PLACES_WORDS = {
  freshTitle: 'What can Golaam do for you?',
  freshText: 'Ask anything. Golaam can write and fix code and build apps, search and read the web, use its own browser, read and draft your mail, research, and make documents and pictures. It asks before anything is sent, paid or deleted.',
  // Which chat is for what (board "Which chat when", 2026-11-06; the user, after installing: "what are what?"):
  // the front desk decision (2026-10-22) said where a new chat starts. Each name in bold, then what it is.
  whichChat: [
    ['New chat', ': a room for one piece of work'],
    ["Golaam's chat", ' (top of Past chats): where Golaam tells you things'],
    ['Off the record', ': keeps nothing'],
  ],
  botsMemory: 'Golaam shares your memory with your chats; each bot you add has its own.',
  deskTitle: "Golaam's chat",
  deskSub: 'one chat that never starts over · where Golaam tells you things',
  yourChats: 'Your chats',
  // Board "First run, nothing connected" (R2a; R3: the user, 2026-10-29: no ChatGPT Web named here,
  // Ollama as the free way, and that Settings has every way, friendly and easy).
  connectTitle: 'First, connect a model',
  connectText: 'Golaam needs one AI model to answer you.',
  connectWaysHere: CONNECT_WAYS,
  connectWays: `${CONNECT_WAYS} Every way is in Settings › Accounts & models.`,
  connectButton: 'Connect a model',
  // R1a: a message sent with nothing connected is not sent; it stays in the box.
  noModel: 'No model is connected yet, so nothing can answer. Connect one, then send it again: your message is still in the box.',
};

const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
/**
 * The one door to connect a model: the first setup (sections/first-setup.mjs, data-open-setup in chat.js), or
 * with its switch off Settings › Accounts & models (settings.mjs data-open-settings).
 */
const connectButton = () => (FIRST_SETUP_ON
  ? `<button type="button" class="btn primary" data-open-setup>${esc(PLACES_WORDS.connectButton)}</button>`
  : `<button type="button" class="btn primary" data-open-settings="accounts">${esc(PLACES_WORDS.connectButton)}</button>`);

/**
 * A fresh chat's first screen; while nothing can answer (`connected: false`), connecting comes first, above the
 * welcome text (first-setup board C4: under it, at 1280×800, the card sat behind the message box).
 */
export function freshChatHtml({ connected = true } = {}) {
  const connect = connected ? '' : `
      <div class="empty-connect">
        <div class="empty-connect-title">${esc(PLACES_WORDS.connectTitle)}</div>
        <p>${esc(PLACES_WORDS.connectText)}</p>
        <p class="empty-connect-ways">${esc(PLACES_WORDS.connectWays)}</p>
        ${connectButton()}
      </div>`;
  return `
    <div class="empty-state">${connect}
      <div class="eyebrow">golaam</div>
      <h1>${esc(PLACES_WORDS.freshTitle)}</h1>
      <p>${esc(PLACES_WORDS.freshText)}</p>
      <div class="empty-memory">${PLACES_WORDS.whichChat.map(([name, what]) => `<b>${esc(name)}</b>${esc(what)}`).join(' · ')}</div>
    </div>
  `;
}

/** A message sent with nothing connected (R1a): plain words and the way to connect; the message stays in the box. */
export function noModelHtml() {
  return `<div class="no-model-notice" role="status"><p>${esc(PLACES_WORDS.noModel)}</p>${connectButton()}</div>`;
}

/** Past chats' top: Golaam's chat, always there, then the heading over your chats (C1a). */
export function pinnedDeskHtml() {
  return `<button type="button" class="history-desk" data-desk>` +
    `<span class="history-desk-orb activity-orb" aria-hidden="true"></span>` +
    `<span class="history-desk-text"><span class="history-desk-title">${esc(PLACES_WORDS.deskTitle)}</span><span class="history-desk-sub">${esc(PLACES_WORDS.deskSub)}</span></span>` +
    `</button><div class="history-label">${esc(PLACES_WORDS.yourChats)}</div>`;
}
