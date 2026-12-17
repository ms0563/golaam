import { describe, expect, test } from 'bun:test';
import { createControlVisibility } from './play-visibility.mjs';

/**
 * The rule that decides whether the player's controls are on screen.
 *
 * This is the third attempt at the same bug — "in fullscreen the bar hides and
 * moving the mouse never brings it back, but the cursor still turns into a hand
 * where it should be" — and the first one that can be tested, because the rule
 * was previously spread across five DOM handlers in play.mjs and only reachable
 * through a real browser in real fullscreen.
 *
 * The cases below are written as the behaviour a person expects from a video
 * player, not as the shape of the implementation.
 */

/** A controllable clock, so nothing here sleeps. */
function fakeTimers() {
  let next = 1;
  const pending = new Map();
  return {
    api: {
      set(fn, ms) { pending.set(next, { fn, at: ms }); return next++; },
      clear(id) { pending.delete(id); },
    },
    /** Fire everything due within `ms`. */
    advance(ms) {
      for (const [id, entry] of [...pending]) {
        if (entry.at <= ms) { pending.delete(id); entry.fn(); }
      }
    },
    get armed() { return pending.size; },
  };
}

function setup({ paused = false, holdingOpen = false, delayMs = 2600 } = {}) {
  const timers = fakeTimers();
  const seen = [];
  const state = { paused, holdingOpen };
  const visibility = createControlVisibility({
    onVisibility: v => seen.push(v),
    isPaused: () => state.paused,
    isHoldingOpen: () => state.holdingOpen,
    delayMs,
    timers: timers.api,
  });
  return { visibility, timers, seen, state };
}

describe('while playing', () => {
  test('hides after the quiet period', () => {
    const { visibility, timers } = setup();
    visibility.poke();
    expect(visibility.isVisible()).toBe(true);
    timers.advance(2600);
    expect(visibility.isVisible()).toBe(false);
  });

  test('any movement brings them straight back', () => {
    // THE BUG. Showing must never be conditional: every previous version of
    // this had a guard on the show path that turned out to be reachable.
    const { visibility, timers } = setup();
    visibility.poke();
    timers.advance(2600);
    expect(visibility.isVisible()).toBe(false);

    visibility.poke();
    expect(visibility.isVisible()).toBe(true);
  });

  test('and they can be brought back over and over', () => {
    // Reported as "I keep moving the mouse, it never comes back" — so one
    // successful reveal is not enough to call this fixed.
    const { visibility, timers } = setup();
    for (let i = 0; i < 5; i++) {
      visibility.poke();
      expect(visibility.isVisible()).toBe(true);
      timers.advance(2600);
      expect(visibility.isVisible()).toBe(false);
    }
  });

  test('movement before the timeout postpones it', () => {
    const { visibility, timers } = setup();
    visibility.poke();
    timers.advance(1000);          // too early
    expect(visibility.isVisible()).toBe(true);
    visibility.poke();             // resets the countdown
    timers.advance(1000);
    expect(visibility.isVisible()).toBe(true);
  });

  test('only transitions are reported, not every movement', () => {
    // The listener toggles a class and the browser animates it; firing on
    // every mouse move would restart that animation continuously.
    const { visibility, seen } = setup();
    visibility.poke();
    visibility.poke();
    visibility.poke();
    expect(seen).toEqual([]);      // already visible; nothing changed
  });
});

describe('while paused', () => {
  test('never hides', () => {
    // A paused player with no controls is indistinguishable from a broken one,
    // and nothing is being watched, so there is nothing to keep clear.
    const { visibility, timers } = setup({ paused: true });
    visibility.poke();
    timers.advance(10_000);
    expect(visibility.isVisible()).toBe(true);
    expect(timers.armed).toBe(0);
  });

  test('pausing mid-countdown cancels the hide', () => {
    const { visibility, timers, state } = setup();
    visibility.poke();
    state.paused = true;
    timers.advance(2600);
    expect(visibility.isVisible()).toBe(true);
  });

  test('resuming starts the countdown again', () => {
    const { visibility, timers, state } = setup({ paused: true });
    visibility.poke();
    state.paused = false;
    visibility.refresh();
    timers.advance(2600);
    expect(visibility.isVisible()).toBe(false);
  });
});

describe('while something is holding them open', () => {
  test('an open settings panel keeps them', () => {
    // The panel sits above the bar; hiding the bar under an open menu leaves
    // the menu floating over the video with nothing beneath it.
    const { visibility, timers } = setup({ holdingOpen: true });
    visibility.poke();
    timers.advance(10_000);
    expect(visibility.isVisible()).toBe(true);
  });

  test('closing it lets them hide again', () => {
    const { visibility, timers, state } = setup({ holdingOpen: true });
    visibility.poke();
    state.holdingOpen = false;
    visibility.refresh();
    timers.advance(2600);
    expect(visibility.isVisible()).toBe(false);
  });
});

describe('teardown', () => {
  test('a destroyed player stops its countdown', () => {
    // Players are torn down on a source switch. A timer firing afterwards
    // touches a detached node.
    const { visibility, timers } = setup();
    visibility.poke();
    visibility.destroy();
    expect(timers.armed).toBe(0);
    timers.advance(2600);
    expect(visibility.isVisible()).toBe(true);
  });

  test('and ignores anything that arrives after', () => {
    const { visibility, timers, seen } = setup();
    visibility.destroy();
    visibility.poke();
    timers.advance(2600);
    expect(seen).toEqual([]);
  });
});

describe('the real clock', () => {
  test('works without injected timers', async () => {
    // The defaults have to survive being called for real. Handing out bare
    // `setTimeout` / `clearTimeout` references detaches them from `window`,
    // and a browser throws "Illegal invocation" on the first arm — which is
    // exactly what shipped here, invisible to every test above because they
    // all inject a fake clock. So one case uses the real one.
    const seen = [];
    const visibility = createControlVisibility({
      onVisibility: v => seen.push(v),
      isPaused: () => false,
      delayMs: 30,
    });
    expect(() => visibility.poke()).not.toThrow();
    await new Promise(resolve => setTimeout(resolve, 90));
    expect(seen).toEqual([false]);
    expect(visibility.isVisible()).toBe(false);
    expect(() => visibility.poke()).not.toThrow();
    expect(visibility.isVisible()).toBe(true);
    visibility.destroy();
  });
});
