// ─────────────────────────────────────────────────────────────────────────────
// The hints while Golaam works, for both screens (board "Batch 2, drawn", D;
// D1a: after 5 seconds of working)
// ─────────────────────────────────────────────────────────────────────────────
// One short line under the working line: a Golaam feature you may not know, a
// different one each time. OpenCode's own home-screen tips stay off (they name
// its files and keys). Each screen names only what it has: the terminal has no
// @plugin menu or chat-wide Ctrl+O; the page keeps memory and the phone in
// Settings. The page draws it in sections/transcript.mjs, the terminal in
// golaam/terminal (WorkingLine).
// ─────────────────────────────────────────────────────────────────────────────

export const HINT_AFTER_MS = 5000;

const BOTH = [
  '/btw asks a side question without derailing this chat',
  'Ctrl+R in the box finds anything you sent before',
  '/context shows what fills this chat',
  '/stats shows your usage',
  'Shift+Tab changes how much Golaam asks first',
  '/research runs a deep search in the background',
  'Esc stops an answer',
  '/tag puts a word on a chat to find it later',
];
const OWN = {
  terminal: ['/memory shows what Golaam remembers about you', '/settings has your fallbacks and the phone'],
  page: ["@ and a plugin's name makes it use that plugin", 'Settings has your fallbacks, the phone and your memory', 'Type golaam in a terminal to use Golaam there'],
};

/** The hints for 'terminal' or 'page'. */
export function hintsFor(screen) {
  return [...BOTH, ...(OWN[screen] ?? [])];
}

/** A hint for this reply, never the last one again. */
export function nextHint(screen, last, random = Math.random) {
  const list = hintsFor(screen).filter(h => h !== last);
  return list[Math.min(list.length - 1, Math.floor(random() * list.length))];
}
