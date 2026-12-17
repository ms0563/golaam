// ─────────────────────────────────────────────────────────────────────────────
// Golaam's own dropdown list, over a real <select> (canvas "Golaam-Web, one
// look", board 4)
// ─────────────────────────────────────────────────────────────────────────────
// Windows draws a <select>'s list itself: square, grey, a blue highlight and
// another font. This draws Golaam's instead and keeps the select underneath,
// invisible and still in charge: every piece of code that reads its value,
// fills its options, disables it or listens for "change" works as before.
// Picking sets the select and sends the same "input" and "change" a pick in
// the native list sends. When code refills the options, disables it, or sets
// its value, the button follows (a MutationObserver, and the instance's own
// value / selectedIndex setters).
//
// The keyboard does what a select does: Enter, Space or the arrows open it;
// the arrows move, Enter picks, Escape closes, typing jumps to a match. A long
// list (more than SEARCH_AFTER) gets a search box instead of the typing jump.
// The button sits inside the select's <label>, before it, so the label names
// it and clicking the label opens it. It is as wide as the select would be,
// so the header does not move when the choice changes.
// ─────────────────────────────────────────────────────────────────────────────

import { escapeHtml } from '../chat-format.mjs';
import { popupClosed, popupOpened } from './popup.mjs';

export const SEARCH_AFTER = 12;
const CHECK = '<svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6L9 17l-5-5"/></svg>';
const CARET = '<svg viewBox="0 0 24 24" width="12" height="12" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9l6 6 6-6"/></svg>';
let lists = 0;
// The list open now is popup.mjs's: one pop-up at a time, a list or a ▾ menu; a press away and Esc close it there.
/** Every list drawn, by its select: one set of page-wide listeners serves them all. */
const drawn = new Map();

/** A select that code removed takes its list with it (Scheduled and Memory redraw theirs). */
function prune() {
  for (const [select, api] of drawn) if (!select.isConnected) { api.destroy(); drawn.delete(select); }
}
let listening = false;
function listenOnce() {
  if (listening) return;
  listening = true;
  window.addEventListener('resize', () => {
    for (const api of drawn.values()) api.measure();
  });
}

/**
 * A select's options as rows: { value, label, group, disabled, selected, note, fit }. An option's
 * data-note is a quiet line under its words, with a dot when it has a data-fit (the model menu says how a
 * local model runs on this computer there: board "models for this computer", Menu).
 */
export function readOptions(select) {
  return [...select.options].map(o => ({
    value: o.value,
    label: o.textContent.trim(),
    group: o.parentElement?.tagName === 'OPTGROUP' ? o.parentElement.label : '',
    disabled: o.disabled,
    selected: o.selected,
    note: o.dataset?.note ?? '',
    fit: o.dataset?.fit ?? '',
  }));
}

/**
 * The rows a list shows: those the search keeps, then the select's data-more line, if it has one (the
 * model menu's "Find models for this computer…"). Picking that line picks nothing: the select hears
 * "gl-more", and whoever drew it opens what it names.
 */
export function shownRows(rows, query, more = '') {
  const kept = filterOptions(rows, query);
  return more ? [...kept, { value: '', label: more, group: '', disabled: false, selected: false, note: '', fit: '', more: true }] : kept;
}

/** The rows a search keeps: every word typed appears in the label or the value, in any order. */
export function filterOptions(rows, query) {
  const words = String(query ?? '').toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return rows;
  return rows.filter(r => words.every(w => `${r.label} ${r.value}`.toLowerCase().includes(w)));
}

/** The next row the arrows land on, skipping disabled ones; stays put at either end. */
export function stepIndex(rows, from, by) {
  for (let i = from + by; i >= 0 && i < rows.length; i += by) if (!rows[i].disabled) return i;
  return from;
}

/** Typing a few letters: the first enabled row whose label starts with them, after the current one first. */
export function typeaheadIndex(rows, typed, from = -1) {
  const t = typed.toLowerCase();
  const order = [...rows.keys()].map(i => (from + 1 + i) % rows.length);
  return order.find(i => !rows[i].disabled && rows[i].label.toLowerCase().startsWith(t)) ?? -1;
}

/**
 * Draws Golaam's list over every <select> on the page, now and whenever code
 * adds one; one marked data-native keeps Windows' list.
 */
export function enhanceAll(root = document.body) {
  for (const select of root.querySelectorAll('select')) enhanceSelect(select);
  new MutationObserver(records => {
    for (const r of records) {
      for (const node of r.addedNodes) {
        if (node.nodeType !== 1) continue;
        if (node.matches('select')) enhanceSelect(node);
        for (const select of node.querySelectorAll?.('select') ?? []) enhanceSelect(select);
      }
      if (r.removedNodes.length) prune();
    }
  }).observe(root, { childList: true, subtree: true });
}

/** Draws Golaam's list over `select`. Returns { refresh, close }; the same again for one already drawn. */
export function enhanceSelect(select) {
  if (drawn.has(select)) return drawn.get(select);
  if (select.hasAttribute('data-native') || select.multiple || select.size > 1) return null;
  listenOnce();
  const id = `gl-list-${++lists}`;
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'gl-select';
  button.setAttribute('aria-haspopup', 'listbox');
  button.setAttribute('aria-expanded', 'false');
  button.setAttribute('aria-controls', id);
  if (select.id) button.id = `${select.id}-button`;
  button.innerHTML = `<span class="gl-select-text"></span><span class="gl-select-caret">${CARET}</span>`;
  const $text = button.firstElementChild;
  select.before(button);
  // What named the select names the button: <label for=…> now points at it; an
  // aria-label is carried over with the choice ("Voice, Andrew").
  if (select.id) for (const label of document.querySelectorAll(`label[for="${CSS.escape(select.id)}"]`)) label.htmlFor = button.id;
  const ariaName = select.getAttribute('aria-label');

  const pop = document.createElement('div');
  pop.className = 'gl-listbox';
  pop.id = id;
  pop.hidden = true;
  document.body.append(pop);

  const api = {
    refresh: () => refresh(),
    close: options => close(options),
    measure: () => measure(),
    contains: node => pop.contains(node) || button.contains(node),
    destroy: () => { close(); pop.remove(); sizes.disconnect(); },
  };
  drawn.set(select, api);
  let rows = [];
  let shown = [];
  let active = -1;
  let query = '';
  let typed = '';
  let typedAt = 0;

  /**
   * The button takes the select's place exactly: the width and height the
   * select has where it stands (its longest option, or its row's width when
   * its styles stretch it), measured with the select put back for a moment.
   * A select not shown yet measures nothing; it is measured again when it is.
   */
  function measure() {
    if (!select.isConnected) return;
    // The select alone where the button stands. With both in the row at once,
    // a squeezed row (the top bar at 700px) shared its room between them, so
    // each measure moved the next: the button shook a pixel every frame.
    const display = button.style.display;
    button.style.display = 'none';
    select.classList.remove('gl-native');
    const { width: w, height: h } = select.getBoundingClientRect();
    select.classList.add('gl-native');
    button.style.display = display;
    // Exactly the select's width, so nothing around it moves; its padding and
    // caret take the room Windows' arrow took, so the same words fit. Written
    // only when it changed, so the resize it causes does not measure again.
    if (w && Math.abs((parseFloat(button.style.width) || 0) - w) > 0.5) button.style.width = `${w}px`;
    if (h && Math.abs((parseFloat(button.style.height) || 0) - h) > 0.5) button.style.height = `${h}px`;
  }

  /** The button: the chosen option's words, and the select's disabled and hidden state. */
  function refresh() {
    rows = readOptions(select);
    const chosen = rows.find(r => r.selected) ?? rows[0];
    $text.textContent = chosen?.label ?? '';
    button.disabled = select.disabled;
    button.hidden = select.hidden;
    button.title = chosen?.label ?? '';
    if (ariaName) button.setAttribute('aria-label', `${ariaName}, ${chosen?.label ?? ''}`);
    if (!pop.hidden) draw();
  }

  function draw() {
    shown = shownRows(rows, query, select.dataset.more);
    const long = rows.length > SEARCH_AFTER;
    let group = null;
    const items = shown.map((r, i) => {
      const head = r.group && r.group !== group ? `<div class="gl-group" role="presentation">${escapeHtml(r.group)}</div>` : '';
      group = r.group;
      const words = r.note
        ? `<span class="gl-option-text gl-option-two"><span>${escapeHtml(r.label)}</span><span class="gl-option-note">${r.fit ? `<span class="gl-fit" data-fit="${escapeHtml(r.fit)}" aria-hidden="true"></span>` : ''}${escapeHtml(r.note)}</span></span>`
        : `<span class="gl-option-text">${escapeHtml(r.label)}</span>`;
      return `${head}<div class="gl-option${r.more ? ' gl-more' : ''}${i === active ? ' is-active' : ''}${r.selected ? ' is-selected' : ''}${r.disabled ? ' is-disabled' : ''}" role="option" id="${id}-${i}" data-i="${i}" aria-selected="${r.selected}"${r.disabled ? ' aria-disabled="true"' : ''}>${words}${r.selected ? `<span class="gl-check">${CHECK}</span>` : ''}</div>`;
    }).join('');
    // The frame (search box, rows, hint) is built once per opening; after that
    // only the rows are redrawn, so the search box keeps its focus and caret.
    let $rows = pop.querySelector('.gl-rows');
    if (!$rows || Boolean(pop.querySelector('.gl-search')) !== long) {
      pop.innerHTML =
        (long ? `<div class="gl-search"><input type="text" spellcheck="false" autocomplete="off" placeholder="Find" aria-label="Find in the list" aria-controls="${id}-rows"></div>` : '') +
        `<div class="gl-rows" id="${id}-rows" role="listbox" aria-label="${escapeHtml(button.closest('label')?.firstChild?.textContent?.trim() || 'Choices')}"></div>` +
        `<div class="gl-hint" aria-hidden="true"><span>↑↓ to move · Enter to pick</span><span>Esc</span></div>`;
      $rows = pop.querySelector('.gl-rows');
    }
    $rows.innerHTML = items || '<div class="gl-empty">Nothing matches.</div>';
    pop.querySelector(`#${id}-${active}`)?.scrollIntoView({ block: 'nearest' });
    button.setAttribute('aria-activedescendant', active >= 0 ? `${id}-${active}` : '');
  }

  function place() {
    const r = button.getBoundingClientRect();
    const width = Math.min(420, Math.max(r.width, 240));
    const left = Math.min(r.left, innerWidth - width - 8);
    pop.style.left = `${Math.max(8, left)}px`;
    pop.style.top = `${Math.round(r.bottom + 6)}px`;
    pop.style.width = `${width}px`;
    pop.style.maxHeight = `${Math.max(160, innerHeight - r.bottom - 24)}px`;
  }

  function open() {
    if (select.disabled || !pop.hidden) return;
    popupOpened(api);
    // In full screen (Play's player) only what is inside it shows.
    const host = document.fullscreenElement ?? document.body;
    if (pop.parentElement !== host) host.append(pop);
    refresh();
    query = '';
    shown = rows;
    active = Math.max(0, rows.findIndex(r => r.selected));
    pop.innerHTML = '';
    draw();
    place();
    pop.hidden = false;
    button.setAttribute('aria-expanded', 'true');
    // After drawing, never before: a redraw would replace the box being typed in.
    pop.querySelector('.gl-search input')?.focus();
  }

  function close({ focus = false } = {}) {
    if (pop.hidden) return;
    popupClosed(api);
    pop.hidden = true;
    button.setAttribute('aria-expanded', 'false');
    button.removeAttribute('aria-activedescendant');
    if (focus) button.focus();
  }

  function pick(i) {
    const row = shown[i];
    if (!row || row.disabled) return;
    close({ focus: true });
    if (row.more) { select.dispatchEvent(new CustomEvent('gl-more', { bubbles: true })); return; }
    if (select.value === row.value) return;
    select.value = row.value;
    select.dispatchEvent(new Event('input', { bubbles: true }));
    select.dispatchEvent(new Event('change', { bubbles: true }));
  }

  function key(e) {
    if (pop.hidden) {
      if (['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(e.key)) { e.preventDefault(); open(); }
      return;
    }
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close({ focus: true }); return; }
    if (e.key === 'Tab') { close(); return; }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); active = stepIndex(shown, active, e.key === 'ArrowDown' ? 1 : -1); draw(); return; }
    if (e.key === 'Home' || e.key === 'End') { e.preventDefault(); active = e.key === 'Home' ? stepIndex(shown, -1, 1) : stepIndex(shown, shown.length, -1); draw(); return; }
    if (e.key === 'Enter') { e.preventDefault(); pick(active); return; }
    // A short list: typing jumps to a match, as a select does.
    if (!pop.querySelector('.gl-search') && e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
      const now = Date.now();
      typed = now - typedAt > 700 ? e.key : typed + e.key;
      typedAt = now;
      const i = typeaheadIndex(shown, typed, typed.length > 1 ? active - 1 : active);
      if (i >= 0) { active = i; draw(); }
    }
  }

  button.addEventListener('click', () => (pop.hidden ? open() : close({ focus: true })));
  button.addEventListener('keydown', key);
  pop.addEventListener('keydown', key);
  pop.addEventListener('input', e => {
    if (!e.target.matches('.gl-search input')) return;
    query = e.target.value;
    active = stepIndex(shownRows(rows, query, select.dataset.more), -1, 1);
    draw();
  });
  pop.addEventListener('mousemove', e => {
    const row = e.target.closest('.gl-option');
    if (!row || Number(row.dataset.i) === active) return;
    active = Number(row.dataset.i);
    for (const el of pop.querySelectorAll('.gl-option')) el.classList.toggle('is-active', el === row);
  });
  pop.addEventListener('click', e => {
    const row = e.target.closest('.gl-option');
    if (row) pick(Number(row.dataset.i));
  });
  // Code changes the select: its options, its disabled or hidden state, or its value.
  new MutationObserver(refresh).observe(select, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['disabled', 'hidden', 'data-more'] });
  // Shown at last (a Settings tab, Studio), or its row resized: measured again.
  const sizes = new ResizeObserver(() => measure());
  sizes.observe(select);
  if (select.parentElement) sizes.observe(select.parentElement);
  select.addEventListener('change', refresh);
  const proto = HTMLSelectElement.prototype;
  for (const prop of ['value', 'selectedIndex']) {
    const d = Object.getOwnPropertyDescriptor(proto, prop);
    Object.defineProperty(select, prop, {
      configurable: true,
      get() { return d.get.call(this); },
      set(v) { d.set.call(this, v); refresh(); },
    });
  }
  select.classList.add('gl-native');
  select.tabIndex = -1;
  select.setAttribute('aria-hidden', 'true');
  measure();
  refresh();
  return api;
}
