// ─────────────────────────────────────────────────────────────────────────────
// Opening the page at one place: ?open=<where> in its address
// ─────────────────────────────────────────────────────────────────────────────
// The Next terminal's doors (board 6, "open it on the page") start the window
// with `open-golaam.ps1 -Open <where>`, which adds ?open=<where>: a section
// (activity, reach, studio, bots, play, chat), a Settings tab
// (settings:memory, settings:plugins, …), or Golaam's own chat (golaam: where
// its desk tells what it noticed). Anything else is ignored.
// ─────────────────────────────────────────────────────────────────────────────

export const OPEN_SECTIONS = ['chat', 'activity', 'reach', 'studio', 'bots', 'play'];

/** Where to open: { section }, { settings: tab } or { bot: 'golaam' }, or null for nothing (or anything unknown). */
export function parseOpen(value, settingsTabs = []) {
  if (typeof value !== 'string' || !value) return null;
  if (value === 'golaam') return { bot: 'golaam' };
  const m = /^settings(?::([a-z-]+))?$/.exec(value);
  if (m) return m[1] && !settingsTabs.includes(m[1]) ? null : { settings: m[1] ?? null };
  return OPEN_SECTIONS.includes(value) ? { section: value } : null;
}
