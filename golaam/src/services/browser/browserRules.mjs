// ─────────────────────────────────────────────────────────────────────────────
// Golaam's browser: when control lapses, and which of its tabs to close
// ─────────────────────────────────────────────────────────────────────────────
// Plain JavaScript on purpose, like studio/renderJobs.mjs: the dependency-free
// Golaam-Web server (web-ui/routes/browser-live.mjs) imports it as it is, and
// Bun imports it from TypeScript (browserFiles.ts, golaamBrowser.ts), so both
// sides keep one rule.
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Inside Golaam, "you're in control" lapses when no panel has shown it for
 * this long. It stuck on the user's machine from 11:02 pm to the next
 * morning: the browser never counted as unused, so it never closed, and a
 * waiting step would have waited out its 20 minutes. A panel that is open
 * keeps it (browser-live.mjs refreshes control.json while one watches).
 */
export const CONTROL_LAPSE_MS = 15 * 60_000;

/** Whether control taken at `touchedMs` (control.json's time) has lapsed by `now`. */
export function controlLapsed(touchedMs, now = Date.now()) {
  return now - touchedMs > CONTROL_LAPSE_MS;
}

/**
 * At most this many of Golaam's own tabs stay open; the oldest beyond it
 * close. OpenClaw's default (DEFAULT_BROWSER_TAB_CLEANUP_MAX_TABS_PER_SESSION).
 * The user's browser had 13 Google sign-in tabs of Golaam's, one per click.
 */
export const MAX_OWN_TABS = 8;

/**
 * Which of Golaam's tabs to close, oldest first: `own` is tabs.json's list,
 * oldest first, and `keep` the ones never closed (the one Golaam is on, a
 * sign-in in progress). Only Golaam's own are ever named: ChatGPT Web's tabs
 * and anyone else's are not in `own`.
 */
export function tabsToClose(own, keep = new Set(), max = MAX_OWN_TABS) {
  const over = own.length - max;
  if (over <= 0) return [];
  return own.filter(tab => !keep.has(tab)).slice(0, over);
}
