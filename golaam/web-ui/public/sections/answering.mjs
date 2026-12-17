// ─────────────────────────────────────────────────────────────────────────────
// While Golaam answers (break-it H1; board "H1: Stop and switching chats", the
// user chose A1, B1 and the Esc rule as drawn)
// ─────────────────────────────────────────────────────────────────────────────
// One answer runs at a time on the page. This knows which chat it belongs to,
// so Stop stops that one (it sent the chat on screen, which New chat had already
// changed); what to say, once per answer, when you try to leave the chat or send
// again before it ends; and when Esc means Stop.
// ─────────────────────────────────────────────────────────────────────────────

/** Golaam's quiet notice for each, once per answer. `switching` is the words a bot's chat already used. */
export const ANSWERING_WORDS = {
  switching: 'Wait for the answer to finish, or press Stop, before opening another chat.',
  sending: 'Golaam is still answering. Your message stays in the box: send it when the answer ends, or press Stop.',
};

export function createAnswering() {
  let chat = null;
  let said = new Set();
  return {
    /** An answer starts, in this chat. */
    start(chatId) { chat = chatId; said = new Set(); },
    /** The server names the chat it runs this answer in (its `session` event). */
    named(chatId) { if (chat !== null && chatId) chat = chatId; },
    /** The answer is over, however it ended. */
    end() { chat = null; said = new Set(); },
    running: () => chat !== null,
    /** The chat whose answer is running: what Stop stops. */
    chat: () => chat,
    /** The words to show for `why` (switching, sending): once per answer, else null. */
    once(why) {
      if (chat === null || said.has(why) || !ANSWERING_WORDS[why]) return null;
      said.add(why);
      return ANSWERING_WORDS[why];
    },
  };
}

/**
 * Esc stops the answer only in the chat with nothing open over it: a panel, a menu or a card that
 * closes on Esc marks the key as used (preventDefault), and then it closes only that. Asked once
 * every handler has had the key.
 */
export function escStops({ running, section, used }) {
  return Boolean(running) && section === 'chat' && !used;
}

/**
 * The engine tries a model again (break-it M11; OpenCode's session.status "retry"): the live line
 * names the try (`attempt` counts the retries, so the first retry is try 2) and the line under it
 * says why the last one failed, in the engine's own words, as its terminal shows them.
 */
export function retryWords({ attempt, message } = {}) {
  const n = Number(attempt);
  return {
    label: Number.isInteger(n) && n > 0 ? `Trying again, try ${n + 1}` : 'Trying again',
    reason: message ? `The last try failed: ${message}` : '',
  };
}

/** An answer that came back empty after a failed try: what to say under "(no response)", else null. */
export function emptyAfterRetry(reason) {
  return reason ? `No answer came. The try before failed: ${reason}` : null;
}
