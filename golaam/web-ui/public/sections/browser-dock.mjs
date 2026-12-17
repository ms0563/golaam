// ─────────────────────────────────────────────────────────────────────────────
// Golaam's browser, inside Golaam-Web (boards 20–21)
// ─────────────────────────────────────────────────────────────────────────────
// A panel beside the chat that plays the browser live (routes/browser-live.mjs
// streams it): where it is, what it shows as it paints. Take control turns it
// over to you: an orange frame and strip, and your clicks, scrolling and typing
// go to the page, right here; Give back hands it to Golaam. ⤢ fills the screen
// with it; ✕ tucks it away while Golaam keeps working. Its left edge drags
// it wider or narrower (remembered in this browser); a double-click there
// puts it back.
//
// The panel reads the stream only while it is open. It shows with the chat,
// not over Settings or Studio — except to sign in to ChatGPT (board 23): then
// it opens beside Settings → Accounts & models, already handed to the user, and
// Done checks the sign-in.
// ─────────────────────────────────────────────────────────────────────────────

import { pageStream } from '../page-channel.mjs';

const svg = (d, s = 14, extra = '') => `<svg viewBox="0 0 24 24" width="${s}" height="${s}" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"${extra}>${d}</svg>`;
const GLOBE = svg('<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/>', 15);
const HAND = svg('<path d="M18 11V6a2 2 0 0 0-4 0v5M14 10V4a2 2 0 0 0-4 0v6M10 10.5V6a2 2 0 0 0-4 0v8"/><path d="M18 8a2 2 0 1 1 4 0v6a8 8 0 0 1-8 8h-2c-2.8 0-4.5-.9-6-2.4l-3.6-3.6a2 2 0 0 1 2.8-2.8L7 15"/>', 13);
const HAND_STRIP = svg('<path d="M18 11V6a2 2 0 0 0-4 0v5M14 10V4a2 2 0 0 0-4 0v6M10 10.5V6a2 2 0 0 0-4 0v8"/><path d="M18 8a2 2 0 1 1 4 0v6a8 8 0 0 1-8 8h-2c-2.8 0-4.5-.9-6-2.4l-3.6-3.6a2 2 0 0 1 2.8-2.8L7 15"/>', 14);
const EXPAND = svg('<path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7"/>', 13);
const CLOSE = svg('<path d="M18 6L6 18M6 6l12 12"/>', 13);
const LOCK = svg('<rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>', 11);
const BACK = svg('<path d="M15 18l-6-6 6-6"/>', 15);
const FORWARD = svg('<path d="M9 18l6-6-6-6"/>', 15);
const RELOAD = svg('<path d="M21 12a9 9 0 1 1-3-6.7L21 8M21 3v5h-5"/>', 15);
const PLUS = svg('<path d="M12 5v14M5 12h14"/>', 14, ' stroke-width="2.2"');
const TAB_CLOSE = svg('<path d="M18 6L6 18M6 6l12 12"/>', 10, ' stroke-width="2.5"');
const escapeText = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

/** Keys sent to the page as keys while you have it; everything printable is sent as typed text. */
export const SENT_KEYS = new Set(['Enter', 'Backspace', 'Tab', 'Escape', 'Delete', 'Home', 'End', 'PageUp', 'PageDown', 'ArrowLeft', 'ArrowUp', 'ArrowRight', 'ArrowDown']);

/** A key press on the view, as what to send: a key, typed text, or nothing (left to the page around it). */
export function keyInput(e) {
  const mods = { ctrl: e.ctrlKey, meta: e.metaKey, alt: e.altKey, shift: e.shiftKey };
  if ((e.ctrlKey || e.metaKey) && /^[azy]$/i.test(e.key)) return { type: 'key', key: e.key.toLowerCase(), ...mods };
  if ((e.ctrlKey || e.metaKey) && /^v$/i.test(e.key)) return null; // the paste event brings the text
  if (SENT_KEYS.has(e.key)) return { type: 'key', key: e.key, code: e.code, ...mods };
  if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) return { type: 'text', text: e.key };
  return null;
}

/** What the status line says. `showing`: a page of Golaam's is playing here. `site`: the one being signed in to (board 5). */
export function dockStatus({ running, inControl, signingIn = false, showing = true, site = '' }) {
  if (signingIn) return `You’re in control · signing in to ${site || 'ChatGPT'}`;
  if (inControl) return 'You’re in control · Golaam waits';
  if (!running) return 'Closed · it opens when Golaam browses';
  // Open for ChatGPT Web, say, with no page of Golaam's in it yet.
  if (!showing) return 'Open · nothing of Golaam’s to show yet';
  return 'Live · Golaam is browsing';
}

/** The panel's width while dragging its edge: the chat keeps at least `keep`, the panel at least 360. */
export function dockWidth(pointerX, viewport, keep = 420) {
  return Math.round(Math.max(360, Math.min(viewport - keep, viewport - pointerX)));
}

/** The label while the edge moves (one look, board 7): "720 px · 56%" of the window. */
export function dockWidthLabel(px, viewport) {
  return `${Math.round(px)} px · ${Math.round((px / viewport) * 100)}%`;
}

/** The width after an arrow key on the edge: left widens, right narrows, 24 px a press. Null for any other key. */
export function dockStep(width, key, viewport, step = 24) {
  if (key !== 'ArrowLeft' && key !== 'ArrowRight') return null;
  return dockWidth(viewport - (width + (key === 'ArrowLeft' ? step : -step)), viewport);
}

/**
 * The one question the page asks the Golaam app (decision 0002): can this
 * screen show a real browser? Only the app's window has `golaamApp` (its
 * preload); a normal browser tab keeps the pictures.
 */
export function realBrowser(win = typeof window === 'undefined' ? undefined : window) {
  return Boolean(win?.golaamApp?.realBrowser);
}

/**
 * Whether anything of the page lies over the panel's view (board "App browser panel" 4: a pop-up, a menu,
 * a dialog): the topmost element at a grid of points over the view's box, its edges included, is not the
 * view's own. In the app the real page is drawn above the page, so whatever covers the view must be seen
 * in its place: the page then holds still under it.
 */
export function coveredAt(box, topAt, within, steps = 9) {
  if (!box || box.width < 2 || box.height < 2) return false;
  for (let i = 0; i < steps; i++) {
    for (let j = 0; j < steps; j++) {
      const top = topAt(box.left + 1 + ((box.width - 2) * i) / (steps - 1), box.top + 1 + ((box.height - 2) * j) / (steps - 1));
      if (top && !within(top)) return true;
    }
  }
  return false;
}

/** Where the app puts the real browser: the view's box on the page, or null while the panel is not shown. */
export function realRect(shown, box) {
  if (!shown || !box || box.width < 1 || box.height < 1) return null;
  return { x: Math.round(box.left), y: Math.round(box.top), width: Math.round(box.width), height: Math.round(box.height) };
}

export function createBrowserDock({ token = '', addError, $messages }) {
  const el = document.createElement('aside');
  el.className = 'browser-dock';
  el.hidden = true;
  el.setAttribute('aria-label', 'Golaam’s browser');
  el.innerHTML =
    `<div class="dock-resize" role="separator" tabindex="0" aria-orientation="vertical" aria-valuemin="360" aria-label="Resize Golaam’s browser: drag, or the arrow keys" title="Drag to resize · double-click for the usual width"><span class="dock-grip" aria-hidden="true"></span><span class="dock-width" aria-hidden="true" hidden></span></div>` +
    `<div class="dock-head"><span class="dock-icon">${GLOBE}</span><div class="dock-title"><span class="dock-name">Golaam’s browser</span><span class="dock-status"><span class="dock-dot"></span><span class="dock-status-text"></span></span></div>` +
      `<button type="button" class="browser-ghost dock-take" data-dock-take>${HAND} Take control</button>` +
      `<button type="button" class="dock-icon-btn" data-dock-expand aria-label="Fill the screen">${EXPAND}</button>` +
      `<button type="button" class="dock-icon-btn" data-dock-close aria-label="Tuck the browser away">${CLOSE}</button></div>` +
    `<div class="dock-tabs" role="tablist" aria-label="Golaam’s tabs" hidden></div>` +
    `<div class="dock-address">` +
      `<button type="button" class="dock-nav" data-dock-back aria-label="Back">${BACK}</button>` +
      `<button type="button" class="dock-nav" data-dock-forward aria-label="Forward">${FORWARD}</button>` +
      `<button type="button" class="dock-nav" data-dock-reload aria-label="Reload">${RELOAD}</button>` +
      `<form class="dock-url" data-dock-go>${LOCK}<input class="dock-url-text" aria-label="Address: a site or a search" spellcheck="false" autocomplete="off" readonly></form></div>` +
    `<div class="dock-strip"><span class="dock-strip-icon">${HAND_STRIP}</span><span class="dock-strip-text"><b>You’re in control.</b> <span class="dock-strip-words">Click and type right here. Golaam waits; your password stays in its browser.</span></span><button type="button" class="browser-primary" data-dock-give>Give back to Golaam</button></div>` +
    `<div class="dock-view" tabindex="-1"><img class="dock-frame" alt="Golaam’s browser, live" hidden><div class="dock-empty"></div></div>`;
  document.body.appendChild(el);

  const $status = el.querySelector('.dock-status-text');
  const $url = el.querySelector('.dock-url-text');
  const $tabs = el.querySelector('.dock-tabs');
  const $navs = el.querySelectorAll('.dock-nav');
  const $view = el.querySelector('.dock-view');
  const $img = el.querySelector('.dock-frame');
  const $empty = el.querySelector('.dock-empty');
  const $words = el.querySelector('.dock-strip-words');
  const $give = el.querySelector('[data-dock-give]');
  /** { onDone } while the user signs in to ChatGPT here (board 23). */
  const state = { open: false, running: false, inControl: false, url: '', signIn: null, tabs: [] };
  /** In the app: the real page shows itself where the panel's view is (decision 0002); no pictures come. */
  const real = realBrowser();
  /** A page of Golaam's is showing: its picture here, or in the app the real page Golaam is on. */
  const showing = () => (real ? state.running && Boolean(state.url) && state.url !== 'about:blank' : !$img.hidden);
  const listeners = new Set();
  let stream = null;
  let lastMove = 0;
  let fitted = '';
  /** The newest frame not yet shown, and whether one is being decoded (paintNewest). */
  let waiting = null;
  let painting = false;

  let toldApp = null;
  function draw() {
    // In the app: who has the browser, so its layer lets your mouse through only while it is yours (board 2).
    const yoursNow = state.inControl || Boolean(state.signIn);
    if (real && toldApp !== yoursNow) { toldApp = yoursNow; window.golaamApp.setInControl?.(yoursNow); }
    el.classList.toggle('is-in-control', state.inControl || Boolean(state.signIn));
    el.classList.toggle('is-signin', Boolean(state.signIn));
    $status.textContent = dockStatus({ ...state, signingIn: Boolean(state.signIn), showing: showing(), site: state.signIn?.site });
    el.classList.toggle('is-idle', state.running && !showing() && !state.signIn);
    $empty.textContent = state.running
      ? 'Nothing of Golaam’s to show yet. Its pages play here when it browses.'
      : 'Golaam’s browser is closed. It opens when Golaam browses.';
    $words.textContent = state.signIn
      ? `Sign in to ${state.signIn.site || 'ChatGPT'} right here. Your password stays in Golaam’s browser.`
      : 'Click and type right here. Golaam waits; your password stays in its browser.';
    $give.textContent = state.signIn ? 'Done' : 'Give back to Golaam';
    // Board 18: yours to use while you have the browser; dimmed, waiting, while Golaam browses.
    const yours = state.inControl || Boolean(state.signIn);
    for (const b of $navs) { b.disabled = !yours; b.title = yours ? '' : 'Take control to browse'; }
    $url.readOnly = !yours;
    $url.title = yours ? '' : 'Take control to browse';
    if (document.activeElement !== $url) $url.value = state.url || 'about:blank';
    $empty.hidden = state.running && showing();
    if (!state.running) $img.hidden = true;
    drawTabs();
  }

  /**
   * Golaam's own tabs (board 18). Rebuilt only when they or control change:
   * draw() runs on every frame, and a strip rebuilt under the pointer loses clicks.
   */
  let drawnTabs = '';
  function drawTabs() {
    const yours = state.inControl || Boolean(state.signIn);
    const key = JSON.stringify([yours, state.tabs]);
    if (key === drawnTabs) return;
    drawnTabs = key;
    $tabs.hidden = !state.tabs.length;
    $tabs.innerHTML = state.tabs.map(t => {
      const name = escapeText(t.title || t.url);
      return `<div class="dock-tab${t.current ? ' is-current' : ''}" role="tab" aria-selected="${t.current}">` +
        `<button type="button" class="dock-tab-go" data-dock-tab="${escapeText(t.tab)}" title="${name}"${yours ? '' : ' disabled'}>${name}</button>` +
        (yours ? `<button type="button" class="dock-tab-x" data-dock-tab-close="${escapeText(t.tab)}" aria-label="Close ${name}">${TAB_CLOSE}</button>` : '') +
        `</div>`;
    }).join('') + (yours ? `<button type="button" class="dock-tab-new" data-dock-new aria-label="New tab">${PLUS}</button>` : '');
  }

  /** Beside the chat only: the panel steps aside for Settings, Studio and the rest. */
  function place() {
    const chatShown = !$messages || !$messages.hidden;
    const shown = state.open && (chatShown || Boolean(state.signIn));
    el.hidden = !shown;
    document.body.classList.toggle('has-browser-dock', shown && chatShown);
    // Beside Settings, narrower, so the page it was opened from stays readable.
    document.body.classList.toggle('has-browser-dock-side', shown && !chatShown);
    el.classList.toggle('is-beside-page', shown && !chatShown);
    requestAnimationFrame(placeReal);
  }
  if ($messages) new MutationObserver(place).observe($messages, { attributes: true, attributeFilter: ['hidden'] });
  window.addEventListener('resize', place);

  // The width, by dragging the left edge. One width beside the chat, one beside
  // Settings, each remembered in this browser only.
  const widthKey = () => (el.classList.contains('is-beside-page') ? 'golaam.dockWidth.side' : 'golaam.dockWidth');
  const widthVar = () => (el.classList.contains('is-beside-page') ? '--dock-side-w' : '--dock-w');
  const setWidth = px => {
    if (px) document.documentElement.style.setProperty(widthVar(), `${px}px`);
    else document.documentElement.style.removeProperty(widthVar());
  };
  const loadWidths = () => {
    for (const [key, name] of [['golaam.dockWidth', '--dock-w'], ['golaam.dockWidth.side', '--dock-side-w']]) {
      let px = 0;
      try { px = Number(localStorage.getItem(key)) || 0; } catch { /* the usual width */ }
      if (px) document.documentElement.style.setProperty(name, `${dockWidth(innerWidth - px, innerWidth)}px`);
    }
  };
  loadWidths();
  const $resize = el.querySelector('.dock-resize');
  const $widthLabel = el.querySelector('.dock-width');
  // The edge says how wide while it moves (one look, board 7), and tells a
  // screen reader the same through aria-valuenow.
  const tell = px => {
    $widthLabel.textContent = dockWidthLabel(px, innerWidth);
    $resize.setAttribute('aria-valuenow', String(Math.round(px)));
    $resize.setAttribute('aria-valuemax', String(Math.max(360, innerWidth - 420)));
  };
  // A double-click or an arrow key moves it smoothly; a drag follows the pointer exactly.
  let easing = null;
  const ease = () => {
    document.body.classList.add('dock-easing');
    clearTimeout(easing);
    easing = setTimeout(() => document.body.classList.remove('dock-easing'), 320);
  };
  let labelTimer = null;
  const flashLabel = () => {
    $widthLabel.hidden = false;
    clearTimeout(labelTimer);
    labelTimer = setTimeout(() => { if (!document.body.classList.contains('is-resizing-dock')) $widthLabel.hidden = true; }, 900);
  };
  $resize.addEventListener('pointerdown', e => {
    if (e.button !== 0 || el.classList.contains('is-expanded')) return;
    e.preventDefault();
    $resize.setPointerCapture(e.pointerId);
    document.body.classList.add('is-resizing-dock');
    tell(el.getBoundingClientRect().width);
    $widthLabel.hidden = false;
    const move = ev => {
      const px = dockWidth(ev.clientX, innerWidth);
      setWidth(px);
      tell(px);
    };
    const up = ev => {
      $resize.removeEventListener('pointermove', move);
      $resize.removeEventListener('pointerup', up);
      $resize.removeEventListener('pointercancel', up);
      document.body.classList.remove('is-resizing-dock');
      $widthLabel.hidden = true;
      try { localStorage.setItem(widthKey(), String(dockWidth(ev.clientX, innerWidth))); } catch { /* this session only */ }
    };
    $resize.addEventListener('pointermove', move);
    $resize.addEventListener('pointerup', up);
    $resize.addEventListener('pointercancel', up);
  });
  $resize.addEventListener('dblclick', () => {
    ease();
    setWidth(0);
    try { localStorage.removeItem(widthKey()); } catch { /* nothing kept */ }
  });
  // From the keyboard: Tab to the edge, then the arrows (left widens, right narrows).
  $resize.addEventListener('keydown', e => {
    if (el.classList.contains('is-expanded')) return;
    const px = dockStep(el.getBoundingClientRect().width, e.key, innerWidth);
    if (px === null) return;
    e.preventDefault();
    ease();
    setWidth(px);
    tell(px);
    flashLabel();
    try { localStorage.setItem(widthKey(), String(px)); } catch { /* this session only */ }
  });

  function listen() {
    if (stream) return;
    // On the page's one channel: never one of the browser's 6 connections (page-channel.mjs, break-it H3).
    stream = pageStream('/api/browser/live', token);
    stream.addEventListener('hello', e => {
      const d = JSON.parse(e.data);
      state.running = d.running; state.url = d.page?.url ?? state.url;
      setControl(d.inControl);
    });
    stream.addEventListener('status', e => { state.running = JSON.parse(e.data).running; draw(); });
    stream.addEventListener('page', e => { state.url = JSON.parse(e.data).url; state.running = true; draw(); });
    stream.addEventListener('tabs', e => { state.tabs = JSON.parse(e.data).tabs ?? []; draw(); });
    stream.addEventListener('control', e => setControl(JSON.parse(e.data).inControl));
    stream.addEventListener('frame', e => {
      // In the app the real page shows itself; pictures are for a browser tab.
      if (real) return;
      waiting = JSON.parse(e.data).data;
      if (!painting) void paintNewest();
    });
  }
  /**
   * Only the newest frame is shown, after OpenClaw's panel: one that arrives
   * while another decodes replaces the one waiting, so the view never falls
   * behind the page. Decoded before it is swapped in, so the picture never blanks.
   */
  async function paintNewest() {
    painting = true;
    try {
      while (waiting) {
        const src = `data:image/jpeg;base64,${waiting}`;
        waiting = null;
        const next = new Image();
        next.src = src;
        await next.decode().catch(() => {});
        if (!stream) return;
        $img.src = src;
        $img.hidden = false;
        state.running = true;
        draw();
        fit();
      }
    } finally {
      painting = false;
    }
  }

  function unlisten() {
    stream?.close();
    stream = null;
    fitted = '';
    waiting = null;
  }

  /** In the app: the real browser goes exactly where the view is, or away while the panel is not shown. */
  let lastRect = '';
  /** Board 4: whether something of the page covers the view now; one look a frame at most. */
  let covered = false;
  let checking = false;
  function placeReal() {
    if (!real) return;
    const rect = realRect(state.open && !el.hidden, $view.getBoundingClientRect());
    const key = JSON.stringify(rect);
    if (key === lastRect) return;
    lastRect = key;
    window.golaamApp.setBrowserRect(rect);
    checkCovered();
  }

  /**
   * Board 4, in the app: a pop-up over the view (Past chats, a menu, a dialog) is seen, and the real page
   * under it holds still: the app sends a picture of it, the view shows that, and only then the app tucks
   * the real page away; it plays on when nothing covers the view.
   */
  function checkCovered() {
    if (!real || checking) return;
    checking = true;
    requestAnimationFrame(() => {
      checking = false;
      const box = state.open && !el.hidden ? $view.getBoundingClientRect() : null;
      // The view's own elements, and what holds it (its rounded corners show the panel behind): never a cover.
      const now = coveredAt(box, (x, y) => document.elementFromPoint(x, y), node => $view.contains(node) || node.contains($view));
      if (now === covered) return;
      covered = now;
      window.golaamApp.setCovered?.(now);
      if (!now) setTimeout(() => { if (!covered) $img.hidden = true; }, 150);
    });
  }

  /** The browser's page takes the panel's shape, so it fills the view (asked once per size). */
  function fit() {
    if (real) { placeReal(); return; }
    const size = `${$view.clientWidth}x${$view.clientHeight}${state.signIn ? ' exact' : ''}`;
    if (el.hidden || size === fitted || !$view.clientWidth) return;
    fitted = size;
    // Before a page shows there is nothing to size: the next frame asks again.
    void send({ type: 'fit', width: $view.clientWidth, height: $view.clientHeight, exact: Boolean(state.signIn), dpr: window.devicePixelRatio || 1 })
      .then(res => res?.json())
      .then(answer => { if (!answer?.ok && fitted === size) fitted = ''; }, () => { if (fitted === size) fitted = ''; });
  }
  let refit = null;
  // The real browser follows the panel at once (dragging its edge); the pictures' size is asked once it settles.
  new ResizeObserver(() => { placeReal(); clearTimeout(refit); refit = setTimeout(fit, 300); }).observe($view);

  function setControl(on) {
    const was = state.inControl;
    state.inControl = Boolean(on);
    draw();
    if (state.inControl && !was) $view.focus({ preventScroll: true });
    if (state.inControl !== was) for (const f of listeners) f(state.inControl);
  }

  function open() {
    state.open = true;
    place();
    listen();
    draw();
    requestAnimationFrame(placeReal);
  }
  function close() {
    state.open = false;
    state.signIn = null;
    el.classList.remove('is-expanded');
    place();
    unlisten();
    placeReal();
  }

  async function control(take) {
    try {
      const res = await fetch(`/api/browser/control${take ? '?take=1' : ''}`, { method: 'POST' }).then(r => r.json());
      if (!res.ok) throw new Error(res.error || 'The browser did not answer.');
      if (take) open();
      setControl(Boolean(res.inControl));
    } catch (error) {
      addError?.(`Golaam’s browser: ${error.message}`);
    }
  }

  // The app's layer over the real page has a Take control too: the same as this panel's.
  if (real) window.golaamApp.onTakeControl?.(() => void control(true));
  if (real) {
    // Anything opening, closing or moving on the page may cover the view (board 4).
    new MutationObserver(checkCovered).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['hidden', 'class', 'style', 'open'] });
    window.golaamApp.onStill?.(src => {
      if (!covered) return;
      $img.src = src;
      $img.hidden = false;
      void $img.decode().catch(() => {}).then(() => { if (covered) window.golaamApp.stillShown?.(); });
    });
  }

  function send(body) {
    return fetch('/api/browser/input', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).catch(() => {});
  }
  /** A board 18 control: sent, and a refusal said the way the panel says its other errors. */
  async function browse(body) {
    const answer = await send(body).then(res => res?.json()).catch(() => null);
    if (answer && !answer.ok && answer.error) addError?.(`Golaam’s browser: ${answer.error}`);
    return answer;
  }
  // The address: a site or a search, Enter to go. Escape puts the page's address back.
  el.querySelector('[data-dock-go]').addEventListener('submit', e => {
    e.preventDefault();
    if ($url.readOnly) return;
    void browse({ type: 'navigate', url: $url.value });
    $url.blur();
  });
  $url.addEventListener('focus', () => { if (!$url.readOnly) $url.select(); });
  $url.addEventListener('keydown', e => {
    // Kept here: Escape anywhere else also stops a turn (chat.js).
    if (e.key === 'Escape') { e.stopPropagation(); $url.value = state.url || 'about:blank'; $url.blur(); }
  });
  /** Where on the page a pointer is, as a share of the picture (the server scales it to the page). */
  function spot(e) {
    const r = $img.getBoundingClientRect();
    return { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height };
  }

  el.addEventListener('click', e => {
    const hit = sel => e.target.closest(sel);
    if (hit('[data-dock-take]')) void control(true);
    else if (hit('[data-dock-give]')) {
      if (state.signIn) state.signIn.onDone?.();
      else void control(false);
    }
    else if (hit('[data-dock-expand]')) el.classList.toggle('is-expanded');
    else if (hit('[data-dock-back]')) void browse({ type: 'back' });
    else if (hit('[data-dock-forward]')) void browse({ type: 'forward' });
    else if (hit('[data-dock-reload]')) void browse({ type: 'reload' });
    else if (hit('[data-dock-tab-close]')) void browse({ type: 'close', tab: hit('[data-dock-tab-close]').dataset.dockTabClose });
    else if (hit('[data-dock-tab]')) void browse({ type: 'tab', tab: hit('[data-dock-tab]').dataset.dockTab });
    else if (hit('[data-dock-new]')) {
      // A blank tab, the cursor in the address for where to go (as OpenClaw's does).
      void browse({ type: 'newtab' }).then(() => { $url.value = ''; $url.focus(); });
    }
    else if (hit('[data-dock-close]')) {
      // Put away while signing in: the sign-in is given up, as Cancel does.
      const signIn = state.signIn;
      close();
      signIn?.onCancel?.();
    }
  });
  // Your hands on the page, only while it is yours.
  $img.addEventListener('mousedown', e => {
    if (!state.inControl || e.button !== 0) return;
    e.preventDefault();
    $view.focus({ preventScroll: true });
    void send({ type: 'click', ...spot(e), double: e.detail === 2, shift: e.shiftKey, ctrl: e.ctrlKey, meta: e.metaKey, alt: e.altKey });
  });
  $img.addEventListener('mousemove', e => {
    if (!state.inControl || Date.now() - lastMove < 100) return;
    lastMove = Date.now();
    void send({ type: 'move', ...spot(e) });
  });
  $view.addEventListener('wheel', e => {
    if (!state.inControl || $img.hidden) return;
    e.preventDefault();
    void send({ type: 'wheel', ...spot(e), deltaX: e.deltaX, deltaY: e.deltaY });
  }, { passive: false });
  $view.addEventListener('keydown', e => {
    if (!state.inControl) return;
    const input = keyInput(e);
    if (!input) return;
    e.preventDefault();
    void send(input);
  });
  $view.addEventListener('paste', e => {
    if (!state.inControl) return;
    const text = e.clipboardData?.getData('text/plain');
    if (!text) return;
    e.preventDefault();
    void send({ type: 'text', text });
  });

  return {
    open,
    close,
    isOpen: () => state.open,
    takeControl: () => control(true),
    giveBack: () => control(false),
    /** Told when control changes: the chat's cards follow it. */
    onControl: f => listeners.add(f),
    /** Signing in here, beside the page (board 23; any site, board 5: `site`, else ChatGPT): Done calls onDone, ✕ onCancel. */
    openSignIn({ site = '', onDone, onCancel } = {}) {
      state.signIn = { site, onDone, onCancel };
      open();
    },
    /** Signed in, or given up: the panel goes. */
    endSignIn() {
      if (state.signIn) close();
    },
  };
}
