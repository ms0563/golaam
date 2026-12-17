// ─────────────────────────────────────────────────────────────────────────────
// One pop-up at a time, page-wide (board "One look, one road", B)
// ─────────────────────────────────────────────────────────────────────────────
// Golaam's own list (listbox.mjs) and every ▾ menu behave the same: it floats
// over the page; a press anywhere outside it and its button, or Esc, closes it
// (Esc gives the focus back to its button, and goes no further, so a report
// open behind it stays open); opening one closes whichever was open. A menu's
// arrows move between its items, as the list's do. Measured before (the click
// audit, 21 October): Save as ▾, Make ▾ and Keep me updated ▾ stayed open on Esc
// and on a click away; Add to my calendar ▾ and Keep looking ▾ sat inside the
// card and pushed it down.
// ─────────────────────────────────────────────────────────────────────────────

/** The pop-up open now: { contains(node), close({ focus }) }. */
let current = null;

export const currentPopup = () => current;

/** A pop-up opening: whichever was open closes first. */
export function popupOpened(p) {
  if (current && current !== p) current.close();
  current = p;
}

export function popupClosed(p) {
  if (current === p) current = null;
}

/** Closes the one open, if any; true when there was one. */
export function closeOpenPopup({ focus = false } = {}) {
  if (!current) return false;
  current.close({ focus });
  return true;
}

/** A press somewhere on the page: outside the open pop-up (and its button) closes it. */
export function onPointerDown(target) {
  if (current && !current.contains(target)) current.close();
}

/** Esc: closes the open pop-up, the focus back on its button; true when it did (the key goes no further). */
export function onEscape() {
  return closeOpenPopup({ focus: true });
}

// A browser's window only: the Next terminal loads this too (through found.mjs), where OpenTUI's window is {}.
if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  // Capture, on window: before the report reader's own Esc (which closes the report) and before any list's.
  window.addEventListener('pointerdown', e => onPointerDown(e.target), true);
  window.addEventListener('keydown', e => {
    if (e.key !== 'Escape' || !onEscape()) return;
    e.preventDefault();
    e.stopImmediatePropagation();
  }, true);
  window.addEventListener('resize', () => closeOpenPopup());
}

const items = menu => [...menu.querySelectorAll('button:not(:disabled), a[href]')];

/**
 * A ▾ button and the menu it opens, as one pop-up. It shows at once, as
 * Golaam's own list does; onOpen then draws in it what it needs (its first rows
 * at once, from what it already knows; then what it fetches). Found by a probe
 * in a real browser: each menu waited for the server before it showed.
 * Returns { open, close, toggle, isOpen }. A pick closes it when its own
 * handler says so (api.close()): a look picked in Save as ▾ keeps it open.
 */
export function attachMenu({ button, menu, onOpen = async () => {} }) {
  const api = {
    contains: n => button.contains(n) || menu.contains(n),
    get isOpen() { return !menu.hidden; },
    async open() {
      if (!menu.hidden) return;
      popupOpened(api);
      menu.hidden = false;
      button.setAttribute('aria-expanded', 'true');
      await onOpen();
      // Closed again while it was drawing (Esc, a press away, another opened): the focus stays where it went.
      if (current === api && !menu.hidden) items(menu)[0]?.focus();
    },
    close({ focus = false } = {}) {
      popupClosed(api);
      if (menu.hidden) return;
      menu.hidden = true;
      button.setAttribute('aria-expanded', 'false');
      if (focus) button.focus();
    },
    toggle() { return menu.hidden ? api.open() : api.close(); },
  };
  button.setAttribute('aria-haspopup', 'menu');
  button.setAttribute('aria-expanded', 'false');
  button.addEventListener('click', () => api.toggle());
  menu.addEventListener('keydown', e => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    const list = items(menu);
    if (!list.length) return;
    e.preventDefault();
    const at = list.indexOf(e.target);
    list[(at + (e.key === 'ArrowDown' ? 1 : -1) + list.length) % list.length].focus();
  });
  return api;
}
