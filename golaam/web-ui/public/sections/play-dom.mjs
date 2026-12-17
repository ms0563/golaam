// ─────────────────────────────────────────────────────────────────────────────
// Play v2's building blocks: one way to make an element, and Play's icons
// ─────────────────────────────────────────────────────────────────────────────
// Every word an add-on sends is written with textContent (h's `text`), never as
// markup. The icons are fixed strings of this file, so they alone use innerHTML.
// ─────────────────────────────────────────────────────────────────────────────

import { pageTarget } from './play-model.mjs';

/**
 * h('button', { class: 'btn', text: 'Play', type: 'button', on: { click } }, ...children)
 * Attributes are set as attributes; `text` is textContent; `icon` an ICONS name.
 */
export function h(tag, props = {}, ...children) {
  const element = document.createElement(tag);
  for (const [key, value] of Object.entries(props || {})) {
    if (value === undefined || value === null || value === false) continue;
    if (key === 'class') element.className = value;
    else if (key === 'text') element.textContent = value;
    else if (key === 'icon') continue; // after the words, so text cannot wipe it
    else if (key === 'on') for (const [type, handler] of Object.entries(value)) element.addEventListener(type, handler);
    else if (key === 'style' && typeof value === 'object') Object.assign(element.style, value);
    else if (key in element && typeof value !== 'string') element[key] = value;
    else element.setAttribute(key, value === true ? '' : String(value));
  }
  for (const child of children.flat()) {
    if (child === null || child === undefined || child === false) continue;
    element.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  if (props?.icon) element.insertAdjacentHTML('afterbegin', ICONS[props.icon] ?? '');
  return element;
}

const svg = (body, { size = 18, fill = false, width = 1.8 } = {}) =>
  `<svg viewBox="0 0 24 24" width="${size}" height="${size}" aria-hidden="true" fill="${fill ? 'currentColor' : 'none'}" stroke="${fill ? 'none' : 'currentColor'}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;

export const ICONS = {
  play: svg('<path d="M7 4l13 8-13 8z"/>', { size: 16, fill: true }),
  pause: svg('<rect x="6" y="5" width="4" height="14" rx="1"/><rect x="14" y="5" width="4" height="14" rx="1"/>', { size: 20, fill: true }),
  plus: svg('<path d="M12 5v14M5 12h14"/>', { width: 2 }),
  check: svg('<path d="M5 12l5 5 9-10"/>', { width: 2.4, size: 14 }),
  info: svg('<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.5v.01"/>', { size: 16 }),
  eye: svg('<path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>'),
  back: svg('<path d="M15 6l-6 6 6 6"/>', { width: 2, size: 16 }),
  next: svg('<path d="M9 6l6 6-6 6"/>', { width: 2, size: 16 }),
  close: svg('<path d="M6 6l12 12M18 6L6 18"/>', { width: 2 }),
  sound: svg('<path d="M4 9h4l5-4v14l-5-4H4z"/><path d="M16 9a4 4 0 010 6M18.5 6.5a8 8 0 010 11"/>', { size: 20 }),
  muted: svg('<path d="M4 9h4l5-4v14l-5-4H4z"/><path d="M17 9l5 6M22 9l-5 6"/>', { size: 20 }),
  subtitles: svg('<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M7 13h4M13 13h4M7 16h7"/>', { size: 21 }),
  sources: svg('<path d="M4 7h16M4 12h16M4 17h10"/>', { size: 20 }),
  settings: svg('<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M4.9 19.1L7 17M17 7l2.1-2.1"/>', { size: 21 }),
  pip: svg('<rect x="3" y="5" width="18" height="14" rx="2"/><rect x="12" y="11" width="7" height="6" rx="1"/>', { size: 20 }),
  fullscreen: svg('<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>', { size: 20 }),
  exitFullscreen: svg('<path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5"/>', { size: 20 }),
  nextEpisode: svg('<path d="M5 5l10 7-10 7z"/><path d="M19 5v14"/>', { size: 20 }),
  search: svg('<circle cx="11" cy="11" r="6"/><path d="M16 16l4 4"/>', { size: 15 }),
  external: svg('<path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 01-1 1H5a1 1 0 01-1-1V7a1 1 0 011-1h5"/>', { size: 12, width: 2 }),
  pageBack: svg('<path d="M15 5l-7 7 7 7"/>', { width: 2.2, size: 22 }),
  pageNext: svg('<path d="M9 5l7 7-7 7"/>', { width: 2.2, size: 22 }),
};

/** An empty or waiting line, in the section's own style. */
export function quiet(text) {
  return h('p', { class: 'section-empty', text });
}

/**
 * A row of posters that slides sideways. No scrollbar: two arrows show while
 * the pointer is over the row, each hidden at its own end, and page one screen
 * at a time (pageTarget). A trackpad, Shift and the wheel, and the keyboard
 * (each poster is a button) still move it as before. Motion only on a click,
 * and none for someone who asked their computer for less.
 */
export function strip(children, { label = '', className = '' } = {}) {
  const track = h('div', { class: `play-strip${className ? ` ${className}` : ''}` }, children);
  const arrow = (direction, icon, name) => h('button', {
    class: `play-strip-arrow ${direction > 0 ? 'is-next' : 'is-back'}`, type: 'button', icon, tabindex: '-1',
    'aria-label': label ? `${name}: ${label}` : name,
    on: { click: () => track.scrollTo({ left: pageTarget(measure(track), direction), behavior: calm() ? 'auto' : 'smooth' }) },
  });
  const wrap = h('div', { class: 'play-strip-wrap' }, track, arrow(-1, 'pageBack', 'Back'), arrow(1, 'pageNext', 'More'));
  const ends = () => {
    const max = track.scrollWidth - track.clientWidth;
    wrap.toggleAttribute('data-at-start', track.scrollLeft <= 2);
    wrap.toggleAttribute('data-at-end', track.scrollLeft >= max - 2);
  };
  track.addEventListener('scroll', ends, { passive: true });
  if (typeof ResizeObserver === 'function') new ResizeObserver(ends).observe(track);
  wrap.setAttribute('data-at-start', '');
  queueMicrotask(ends);
  return wrap;
}

function measure(track) {
  const pad = parseFloat(getComputedStyle(track).paddingLeft) || 0;
  const items = [...track.children].map(child => ({ left: child.offsetLeft, width: child.offsetWidth }));
  return { items, pad, scrollLeft: track.scrollLeft, viewWidth: track.clientWidth, maxScroll: track.scrollWidth - track.clientWidth };
}

const calm = () => globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
