// ─────────────────────────────────────────────────────────────────────────────
// When the player's controls are on screen
// ─────────────────────────────────────────────────────────────────────────────
// One state machine, no DOM. It exists because the rule was previously spread
// across five places in play.mjs — two independent hide timers, a reveal guarded
// on `document.fullscreenElement === shell`, a mouseleave that armed its own
// 900ms hide, and a pause handler that cleared the class directly — and the bug
// they produced was reported three times:
//
//     "in fullscreen the bar hides and moving the mouse never brings it back,
//      but the cursor still turns into a hand where it should be"
//
// Every one of those fixes was a new condition on the SHOW path. This inverts
// it: showing is unconditional, and hiding happens in exactly one place, for
// exactly one reason — nothing has happened for a while and there is nothing
// holding the controls open.
//
// Injectable timers so the tests do not sleep.
// ─────────────────────────────────────────────────────────────────────────────

/**
 * @param {object} options
 * @param {(visible: boolean) => void} options.onVisibility  called only on CHANGE
 * @param {() => boolean} options.isPaused        paused players keep their controls
 * @param {() => boolean} [options.isHoldingOpen] a menu or panel that must stay reachable
 * @param {number} [options.delayMs]              quiet time before hiding
 * @param {{set: Function, clear: Function}} [options.timers]
 */
export function createControlVisibility({
  onVisibility,
  isPaused,
  isHoldingOpen = () => false,
  delayMs = 2600,
  // WRAPPED, not `{ set: setTimeout, clear: clearTimeout }`. Handing those out
  // as bare references detaches them from `window`, and a browser then throws
  // "Illegal invocation" on the first call — so the countdown never armed and
  // the controls never hid. The unit tests below inject a fake clock and so
  // never touched the real one; a browser probe is what found it.
  timers = { set: (fn, ms) => setTimeout(fn, ms), clear: id => clearTimeout(id) },
}) {
  let visible = true;
  let timer = null;
  let destroyed = false;

  const clear = () => {
    if (timer !== null) timers.clear(timer);
    timer = null;
  };

  /** Report only transitions — a listener redrawing on every mouse move is waste. */
  const apply = next => {
    if (next === visible) return;
    visible = next;
    onVisibility(next);
  };

  /**
   * Whether anything is currently holding the controls on screen.
   *
   * Paused counts: a paused player showing no controls is indistinguishable
   * from a broken one, and there is no reason to hide them — nothing is being
   * watched.
   */
  const held = () => isPaused() || isHoldingOpen();

  /**
   * Something happened: a pointer moved, a key was pressed, playback started.
   *
   * ALWAYS shows. There is deliberately no condition here — every past version
   * of this bug was a `return` on this path that turned out to be reachable in
   * a state nobody predicted.
   */
  function poke() {
    if (destroyed) return;
    clear();
    apply(true);
    if (held()) return;
    timer = timers.set(() => {
      timer = null;
      // Re-checked at fire time, not only when armed: a player paused during
      // the wait must not have its controls pulled out from under it.
      if (!destroyed && !held()) apply(false);
    }, delayMs);
  }

  /**
   * State changed underneath us — playback paused or resumed, a panel opened or
   * closed. Shows, and re-decides whether a countdown should be running.
   */
  function refresh() {
    poke();
  }

  function destroy() {
    destroyed = true;
    clear();
  }

  return { poke, refresh, destroy, isVisible: () => visible };
}
