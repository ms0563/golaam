// ─────────────────────────────────────────────────────────────────────────────
// The trust card (board 7, the user's T1a T2a T3a, 2026-11-04): what every ask
// card in the chat shares
// ─────────────────────────────────────────────────────────────────────────────
// One way to say yes, on every card (a command, an email, a skill, a browser
// step, a browser step for real):
//   - the facts Golaam checked itself, apart from what the AI says, which is
//     marked as its own ("Golaam says");
//   - the buttons in one order, [no] [the middle one] [yes named by its verb];
//   - the card takes no focus and plain Enter never answers: it sends a
//     message (found 2026-11-04: every card but the email's put the focus on
//     its yes, so an Enter meant for the message box could say yes); the yes
//     key is Ctrl+Enter, ⌘ Enter on a Mac (the user's choice, 2026-11-04);
//   - the yes wakes after half a second, so a click already on its way when
//     the card appears does not land on it;
//   - Esc says no to the newest open ask and Ctrl+Enter says yes, from
//     anywhere but a field being typed in (the message box counts as not
//     typing), and go no further: during a turn Esc also means Stop (chat.js).
// "You asked" (your own words) is shown only where they are not on the screen
// (T1a): One last look and the phone, not the chat, where they are just above.
// ─────────────────────────────────────────────────────────────────────────────
import { escapeHtml } from '../chat-format.mjs';

/** How long a yes sleeps after its card appears. */
export const WAKE_MS = 500;

/** A Mac's keyboard: ⌘ in place of Ctrl. */
export const IS_MAC = /Mac|iPhone|iPad/.test(globalThis.navigator?.platform ?? '');

/** The keys, in words, at the foot of a card: Esc and what it does there, and the yes key. */
export function keysHint(esc = 'for no', { mac = IS_MAC } = {}) {
  const yes = mac ? '⌘ Enter' : 'Ctrl+Enter';
  return `<span class="trust-note"><span class="trust-key">Esc</span> ${escapeHtml(esc)} · <span class="trust-key">${yes}</span> for yes</span>`;
}

/** The facts Golaam checked, as label and value rows; a row with no value is left out. */
export function factsHtml(rows) {
  const shown = rows.filter(([, value]) => value);
  if (!shown.length) return '';
  return `<dl class="trust-facts">${shown.map(([label, value]) => `<dt>${escapeHtml(label)}</dt><dd>${escapeHtml(value)}</dd>`).join('')}</dl>`;
}

/** What the AI says about the step, marked as its own; nothing when it said nothing. */
export function saysHtml(words) {
  const text = String(words ?? '').replace(/\s+/g, ' ').trim();
  return text ? `<div class="trust-says"><b>Golaam says:</b> ${escapeHtml(text)}</div>` : '';
}

/**
 * A browser step for real's reasons (golaam/src/services/browser/browserTool.ts realReasons) split into
 * what the AI says and what Golaam's code read from the page.
 */
export function realParts(real) {
  const lines = (Array.isArray(real) ? real : []).filter(r => typeof r === 'string');
  const said = lines.find(r => r.startsWith('Golaam says: '));
  return { says: said ? said.slice('Golaam says: '.length) : '', checked: lines.filter(r => r !== said) };
}

/** The yes buttons sleep for WAKE_MS, then wake (each `{disabled, classList}`). */
export function wake(buttons, { ms = WAKE_MS, later = setTimeout } = {}) {
  const sleeping = buttons.filter(Boolean);
  for (const b of sleeping) {
    b.disabled = true;
    b.classList.add('trust-wake');
  }
  later(() => {
    for (const b of sleeping) {
      b.disabled = false;
      b.classList.remove('trust-wake');
    }
  }, ms);
}

/** The open asks, oldest first: id -> { no, yes }. */
const open = new Map();

/**
 * An ask is open until `release` is called: Esc says no to the newest, Ctrl+Enter (⌘ Enter on a Mac)
 * presses its yes button, only once awake.
 */
export function holdAsk(id, no, yesButton = null) {
  open.set(id, { no, yesButton });
  return () => open.delete(id);
}

/**
 * Which answer a key gives, from where it was pressed: 'no' (Esc), 'yes' (Ctrl+Enter or ⌘ Enter; the
 * user's choice, 2026-11-04: plain Enter sends a message, so it never says yes), or null.
 */
export function answerKey(e) {
  if (!open.size) return null;
  // The message box counts as "not typing": the pop-up answered Escape from anywhere.
  if (e.target?.id !== 'input' && e.target?.closest?.('input, textarea, select, [contenteditable="true"]')) return null;
  if (e.key === 'Escape') return 'no';
  if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey) return 'yes';
  return null;
}

/** The key's answer to the newest ask; the key goes no further (during a turn Esc also means Stop, chat.js). */
export function onAnswerKey(e) {
  const answer = answerKey(e);
  if (!answer) return;
  e.preventDefault();
  e.stopImmediatePropagation();
  const ask = [...open.values()].pop();
  if (answer === 'no') ask.no();
  // A yes still asleep (just appeared) is not pressed: the key was meant for something else.
  else {
    // A dialog drawn again (One last look's Edit) gives its yes as a function: the button there now.
    const yes = typeof ask.yesButton === 'function' ? ask.yesButton() : ask.yesButton;
    if (yes && !yes.disabled) yes.click();
  }
}

if (typeof document !== 'undefined') document.addEventListener('keydown', onAnswerKey, true);
