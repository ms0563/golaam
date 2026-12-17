// ─────────────────────────────────────────────────────────────────────────────
// When Golaam has stopped (break-it H4; board "H4: When Golaam has stopped",
// the user chose A2 and B1)
// ─────────────────────────────────────────────────────────────────────────────
// Golaam listens on this computer only (server.js HOST), so a page that cannot
// reach it means Golaam itself has stopped, crashed or is restarting: not "no
// internet". The page already holds one live line to it, the presence stream
// (chat.js): it fails the moment Golaam goes and opens again when Golaam is
// back. This turns that into the status pill's state (B1), and gives the words
// for a message that could not go (A2) and an answer cut short.
// ─────────────────────────────────────────────────────────────────────────────

export const GONE_WORDS = {
  pill: 'Golaam stopped',
  pillTitle: 'Golaam is not running on this computer. Start it again; this page picks up by itself.',
  notSentMark: 'Not sent',
  sendAgain: 'Send again',
  notSent: 'Golaam has stopped, so this was not sent. Start Golaam again, then press Send again.',
  midway: 'Golaam stopped in the middle of this answer. What it wrote is kept above: start Golaam again, then ask it to carry on.',
  before: 'Golaam stopped before it answered. Start Golaam again, then ask again.',
};

/** The red card's text: plain words first, the technical ones under Details (addError shows the first line). */
export function goneCard(words, technical) {
  return technical ? `${words}\n\n${technical}` : words;
}

/**
 * Whether Golaam can be reached, from the presence stream (an EventSource: 'error' when the line
 * drops, 'open' when it is back) and from a request that could not reach it (gone()).
 * onChange(gone) is told each time that flips.
 */
export function createGolaamLink({ source = null, onChange = () => {} } = {}) {
  let gone = false;
  const set = next => {
    if (next === gone) return;
    gone = next;
    onChange(gone);
  };
  // EventSource: readyState 1 = open; after a drop it is 0 (trying again) or 2 (given up).
  source?.addEventListener?.('error', () => { if (source.readyState !== 1) set(true); });
  source?.addEventListener?.('open', () => set(false));
  return {
    isGone: () => gone,
    /** A request found Golaam gone. */
    gone: () => set(true),
    /** Golaam answered again. */
    back: () => set(false),
  };
}
