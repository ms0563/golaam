// ─────────────────────────────────────────────────────────────────────────────
// One rule for every sign-in panel (Settings' accounts, Claude (your plan), and
// the first setup's "I already pay", which draws the same panels under its rows)
// ─────────────────────────────────────────────────────────────────────────────
// A panel still waiting stays: pressing Sign in again must not start a second
// sign-in beside it. A panel that stopped (failed, refused, timed out) says
// "Press Sign in to try again", so pressing Sign in again starts a fresh one in
// its place. 2026-12-16, the user, walking through the first setup: after a
// failed Claude sign-in, pressing the row did nothing, however often.
// ─────────────────────────────────────────────────────────────────────────────

/** Marks a panel as stopped, so the next Sign in replaces it. */
export function endPanel(panel) {
  panel.dataset.ended = '1';
}

/** True when a fresh sign-in may start in `wrap` (a stopped panel there is removed); false while one waits. */
export function makeRoomForSignIn(wrap) {
  const open = wrap?.querySelector('.conn-signin');
  if (open && !open.dataset.ended) return false;
  open?.remove();
  return true;
}
