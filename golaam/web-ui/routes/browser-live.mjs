// ─────────────────────────────────────────────────────────────────────────────
// Golaam's browser, live inside Golaam-Web (boards 20–21)
// ─────────────────────────────────────────────────────────────────────────────
// The browser runs out of sight (src/services/browser/golaamBrowser.ts). This
// watches it for the page: one DevTools connection from this server, the tab
// Golaam is on (browser/current.json) streamed as it paints (Chromium's
// screencast: frames only when something changes), and, while the user has
// taken control (browser/control.json), their clicks, scrolling and typing
// sent to the page. Nothing is streamed while no page is watching.
//
//   GET  /api/browser/live    Server-Sent Events: hello, frame, page, tabs, control, status
//   POST /api/browser/input   { type: click | move | wheel | key | text, ... }  (only while in control)
//                             { type: back | forward | reload | navigate (url) | tab | close (tab) | newtab }  board 18
//                             { type: fit, width, height }  the page takes the panel's shape
// ─────────────────────────────────────────────────────────────────────────────

import fs from 'node:fs';
import path from 'node:path';
import { controlLapsed, tabsToClose } from '../../src/services/browser/browserRules.mjs';
import { createDoor, readAppBrowser } from '../../src/services/browser/appBrowser.mjs';

/**
 * Opening and closing a tab, the one way the browser allows: the Golaam app's door
 * while the app is the browser (Electron opens no tab over DevTools, and a tab closed
 * behind the app's back would stay in its list), over DevTools for Edge or Chrome.
 */
export function tabOpener(dir, send, { appBrowser = readAppBrowser, doorFor = createDoor } = {}) {
  return {
    async open() {
      const app = appBrowser(dir);
      if (app) return doorFor(app).newTab({ url: 'about:blank' });
      return (await send('Target.createTarget', { url: 'about:blank' })).targetId;
    },
    async close(targetId) {
      const app = appBrowser(dir);
      if (app) return doorFor(app).closeTab(targetId);
      return send('Target.closeTarget', { targetId });
    },
  };
}

/** The keys a controlled page is sent as keys (the rest arrive as typed text). */
export const KEY_CODES = {
  Enter: 13, Backspace: 8, Tab: 9, Escape: 27, Delete: 46, Home: 36, End: 35, PageUp: 33, PageDown: 34,
  ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40, ' ': 32,
};

/**
 * The page's size for the panel: its shape, at least 1024 wide so sites keep
 * their desktop layout (the panel shows it scaled down a little), one to one
 * when the panel is wider. A sign-in page is one to one at any width
 * (`exact`): it is made for phones too, and small print is what hurts there.
 */
export function fitPage(width, height, { exact = false } = {}) {
  const w = Math.max(exact ? 320 : 1024, Math.min(2560, Math.round(width)));
  return { width: w, height: Math.max(400, Math.min(2560, Math.round(w * height / width))) };
}

/** A click on the view, as a spot on the page: the view is the page scaled, frame metadata says how. */
export function toPage(x, y, meta) {
  return {
    x: Math.max(0, Math.min(meta.deviceWidth - 1, Math.round(x * meta.deviceWidth))),
    y: Math.max(0, Math.min(meta.deviceHeight - 1, Math.round(y * meta.deviceHeight))),
  };
}

// The stream, after OpenClaw's browser panel (extensions/browser/src/browser/
// screencast/session.ts). Chromium sends the next frame only once the last is
// acknowledged, so acknowledging after 50 ms keeps it to ~20 a second at the
// source; a panel that has fallen behind skips frames rather than queueing them.
// Measured on the user's machine before: an animated page at 24+ frames a
// second, 2.7 MB/s, and the browser at 340% of a core with the panel open
// against 28% with it closed.
const FRAME_INTERVAL_MS = 50;
const MAX_BUFFERED_BYTES = 2 * 1024 * 1024;
/**
 * The watched page is drawn at 1x while the panel shows it. Left at the
 * window's own scale (2x on the user's screen) every frame starts from four
 * times the pixels, and making them, not sending them, was what held the
 * panel back (measured on a test copy: 2.7 frames a second at 2x).
 */
const PANEL_SCALE = 1;

/**
 * The scale the watched page is drawn at. A sign-in shown one to one (`exact`,
 * board 23) keeps the screen's own, or its small print would blur; 0 is the
 * window's own when the panel did not say.
 */
export function panelScale(exact, dpr) {
  if (!exact) return PANEL_SCALE;
  return Number(dpr) > 0 ? Number(dpr) : 0;
}

/** The largest picture worth sending: the panel's size in screen pixels, as OpenClaw asks for it. */
export function streamSize(width, height, dpr) {
  const ratio = Number(dpr) > 0 ? Number(dpr) : 1;
  return {
    maxWidth: Math.max(320, Math.min(2000, Math.ceil(width * ratio))),
    maxHeight: Math.max(320, Math.min(2000, Math.ceil(Math.max(width, height) * ratio))),
  };
}

/**
 * What a panel's "fit" may change. Golaam's own browser, out of sight: the page takes the
 * panel's shape (sizesPage). The Golaam app's browser: the page is on the screen, in the
 * app's window, which sizes it; a browser tab's panel only gets pictures of its size
 * (measured 2026-11-04: a tab's fit turned the app's real page from 1024x932 into 1544x2163).
 */
export function fitFor(body, { mode, app }) {
  const width = Number(body.width), height = Number(body.height);
  if (mode !== 'inside' || !(width > 50 && height > 50)) return null;
  const exact = Boolean(body.exact);
  return {
    page: app ? null : fitPage(width, height, { exact }),
    scale: panelScale(exact, body.dpr),
    stream: streamSize(width, height, body.dpr),
  };
}

/** A ChatGPT page: ChatGPT Web's own tabs (an answer, a kept chat), or signing in to it. */
function isChatGpt(url) {
  try {
    const host = new URL(url).hostname;
    return host === 'chatgpt.com' || host.endsWith('.chatgpt.com') || host === 'openai.com' || host.endsWith('.openai.com');
  } catch {
    return false;
  }
}

/**
 * Whether the tab the panel watches may be brought to the front. Only a
 * window's front tab paints: behind an extension's welcome page Golaam's tab
 * sent no frames and a click waited ~5 s for it (measured). ChatGPT Web answers
 * in tabs of this same browser and needs its own in front, so while any ChatGPT
 * page other than the watched one is open, this waits and takes nothing from it.
 */
export function mayBringForward(watched, targets) {
  return !targets.some(t => t.type === 'page' && t.targetId !== watched && isChatGpt(t.url));
}

/** Whether a new tab was opened by the watched one: "Create an account" and the like open one. */
export function openedBy(info, watched) {
  return Boolean(watched) && info?.type === 'page' && info.openerId === watched;
}

/**
 * A tab opened by the watched one while the user has the browser: made
 * Golaam's (tabs.json, as golaamBrowser.ts's adopt() makes a popup Golaam's)
 * and the one Golaam is on (current.json), so the panel follows it and Golaam
 * carries on there when given back. Short ids, as tabId() writes them.
 */
export function followOpened(dir, id) {
  const tab = id.slice(0, 8).toLowerCase();
  let tabs = [];
  try {
    const listed = JSON.parse(fs.readFileSync(path.join(dir, 'tabs.json'), 'utf8')).tabs;
    if (Array.isArray(listed)) tabs = listed.filter(t => typeof t === 'string');
  } catch { /* none listed yet */ }
  if (!tabs.includes(tab)) tabs.push(tab);
  fs.writeFileSync(path.join(dir, 'tabs.json'), JSON.stringify({ tabs }));
  fs.writeFileSync(path.join(dir, 'current.json'), JSON.stringify({ tab }));
  return tab;
}

/**
 * The panel's tabs (board 18): Golaam's own (tabs.json, oldest first) that are
 * still open, with their titles, and which one Golaam is on. Anyone else's,
 * ChatGPT Web's included, never appear.
 */
export function ownTabList(own, targets, current) {
  const list = [];
  for (const tab of own) {
    const target = targets.find(t => t.type === 'page' && t.targetId.toLowerCase().startsWith(tab));
    if (target) list.push({ tab, title: target.title || target.url, url: target.url, current: tab === current });
  }
  return list;
}

/** This computer, the home network, or Golaam itself, by name: never opened from the address (the rule on Settings → Browser). */
function isPrivateHost(host) {
  const h = host.replace(/^\[|\]$/g, '').toLowerCase();
  if (h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local') || h === '0.0.0.0' || h === '::1') return true;
  const ip = h.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
  if (!ip) return false;
  const [a, b] = [Number(ip[1]), Number(ip[2])];
  return a === 127 || a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31) || (a === 169 && b === 254);
}

/**
 * What the address takes you to (board 18): an address as it is, a bare site
 * name over https, anything else searched on Google. Null for nothing to go to.
 */
export function addressTarget(text) {
  const typed = String(text ?? '').trim();
  if (!typed) return null;
  let url;
  if (/^https?:\/\//i.test(typed)) url = typed;
  // A site name (example.com), an IP (192.168.1.1) or localhost, each with a port or path if given.
  else if (!/\s/.test(typed) && /^(?:[^\s/?#:]+\.[a-z]{2,}|\d{1,3}(?:\.\d{1,3}){3}|localhost)(?::\d+)?(?:[/?#].*)?$/i.test(typed)) url = `https://${typed}`;
  else url = `https://www.google.com/search?q=${encodeURIComponent(typed)}`;
  let parsed;
  try { parsed = new URL(url); } catch { return null; }
  if (isPrivateHost(parsed.hostname)) return { error: 'only the public internet opens here, never this computer or your home network.' };
  return { url: parsed.href };
}

export function createBrowserLive({ configHome }) {
  const dir = path.join(configHome, 'browser');
  // send() is a function declaration below: hoisted, so the helper can hold it now.
  const tabs = tabOpener(dir, (method, params) => send(method, params));
  const clients = new Set();
  let ws = null;
  let sessionId = null;
  let targetId = null;
  let frame = null;
  let meta = null;
  let page = { url: '', title: '' };
  let control = false;
  let connecting = null;
  let nextId = 1;
  /** The page's size for the panel, once it asked (fit); when last put back. */
  let fitted = null;
  let scale = PANEL_SCALE;
  let refitAt = 0;
  /** How large the frames are asked for: the panel's size once it said (fit). */
  let stream = { maxWidth: 1600, maxHeight: 1200 };
  const pending = new Map();

  const read = (file, fallback) => { try { return JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8')); } catch { return fallback; } };
  const controlFile = path.join(dir, 'control.json');
  /**
   * Whether the user has the browser, by browserFiles.ts's rule: inside Golaam
   * it lapses once no panel has shown it for a while (browserRules.mjs). An
   * open panel keeps it, refreshing the file's time every half minute.
   */
  const inControl = () => {
    let touched;
    try { touched = fs.statSync(controlFile).mtimeMs; } catch { return false; }
    if (mode() !== 'inside') return true;
    if (controlLapsed(touched)) { fs.rmSync(controlFile, { force: true }); return false; }
    if (clients.size && Date.now() - touched > 30_000) {
      try { const now = new Date(); fs.utimesSync(controlFile, now, now); } catch { /* next look */ }
    }
    return true;
  };
  const mode = () => (read('settings.json', {}).mode === 'window' ? 'window' : 'inside');
  /** The page's size is this server's to set: Golaam's browser out of sight, never the app's on the screen (fitFor). */
  const sizesPage = () => mode() === 'inside' && !readAppBrowser(dir);
  const port = () => {
    // The Golaam app's browser while the app is open (decision 0002); the panel only ever names Golaam's own tabs (tabs.json).
    const app = readAppBrowser(dir);
    if (app) return app.devtools;
    try { return Number(fs.readFileSync(path.join(dir, 'profile', 'DevToolsActivePort'), 'utf8').split(/\r?\n/)[0]) || 0; } catch { return 0; }
  };

  function broadcast(event, data) {
    const line = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const res of clients) res.write(line);
  }

  /** A frame, to each panel that is keeping up; one still behind skips it, as OpenClaw's does. */
  function broadcastFrame(data) {
    const line = `event: frame\ndata: ${JSON.stringify(data)}\n\n`;
    for (const res of clients) if (res.writableLength < MAX_BUFFERED_BYTES) res.write(line);
  }

  function startScreencast(sid) {
    return send('Page.startScreencast', { format: 'jpeg', quality: 70, ...stream, everyNthFrame: 1 }, sid);
  }

  function send(method, params = {}, sid) {
    return new Promise((resolve, reject) => {
      if (!ws || ws.readyState !== 1) { reject(new Error('Golaam’s browser is not running.')); return; }
      const id = nextId++;
      const timer = setTimeout(() => { if (pending.delete(id)) reject(new Error(`${method} timed out`)); }, 10_000);
      pending.set(id, { resolve: v => { clearTimeout(timer); resolve(v); }, reject: e => { clearTimeout(timer); reject(e); } });
      ws.send(JSON.stringify({ id, method, params, ...(sid ? { sessionId: sid } : {}) }));
    });
  }

  function onEvent(m) {
    if (m.method === 'Page.screencastFrame' && m.sessionId === sessionId) {
      frame = m.params.data;
      meta = m.params.metadata;
      broadcastFrame({ data: frame, meta });
      // Acknowledged late on purpose: the next frame waits for it (FRAME_INTERVAL_MS).
      const sid = sessionId;
      setTimeout(() => {
        if (sid === sessionId) send('Page.screencastFrameAck', { sessionId: m.params.sessionId }, sid).catch(() => {});
      }, FRAME_INTERVAL_MS).unref();
      // Golaam's own screenshot after a step puts the page back to the window's size: the panel's again.
      if (fitted && (meta.deviceWidth !== fitted.width || Math.abs(meta.deviceHeight - fitted.height) > 2) && Date.now() - refitAt > 500 && sizesPage()) {
        refitAt = Date.now();
        send('Emulation.setDeviceMetricsOverride', { ...fitted, deviceScaleFactor: scale, mobile: false }, sessionId).catch(() => {});
      }
    } else if (m.method === 'Target.targetCreated' && openedBy(m.params.targetInfo, targetId) && inControl() && mode() === 'inside') {
      // Measured: two clicks on Google's "Create an account" opened two sign-up
      // tabs out of view, and the panel kept showing the page they came from.
      // The next look (within a second) follows it.
      try {
        const fresh = followOpened(dir, m.params.targetInfo.targetId);
        void trimTabs(fresh).catch(() => {});
      } catch { /* the view keeps the tab it had */ }
    } else if (m.method === 'Target.targetInfoChanged' && m.params.targetInfo.targetId === targetId) {
      page = { url: m.params.targetInfo.url, title: m.params.targetInfo.title };
      broadcast('page', page);
    } else if (m.method === 'Target.detachedFromTarget' && m.params.sessionId === sessionId) {
      sessionId = null;
      targetId = null;
    }
  }

  async function connect() {
    const p = port();
    if (!p) throw new Error('not running');
    const version = await fetch(`http://127.0.0.1:${p}/json/version`, { signal: AbortSignal.timeout(2_000) }).then(r => r.json());
    const socket = new WebSocket(version.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      socket.addEventListener('open', resolve, { once: true });
      socket.addEventListener('error', () => reject(new Error('The browser did not answer.')), { once: true });
    });
    ws = socket;
    socket.addEventListener('message', e => {
      const m = JSON.parse(String(e.data));
      if (m.id && pending.has(m.id)) {
        const waiting = pending.get(m.id);
        pending.delete(m.id);
        if (m.error) waiting.reject(new Error(m.error.message)); else waiting.resolve(m.result);
        return;
      }
      onEvent(m);
    });
    socket.addEventListener('close', () => {
      if (ws !== socket) return;
      ws = null; sessionId = null; targetId = null;
      broadcast('status', { running: false });
    });
    await send('Target.setDiscoverTargets', { discover: true });
  }

  /** Watch the tab Golaam is on; a new one when it moves. */
  async function follow() {
    const tab = read('current.json', {}).tab;
    if (!tab || (targetId && targetId.toLowerCase().startsWith(tab))) return;
    const { targetInfos } = await send('Target.getTargets');
    const target = targetInfos.find(t => t.type === 'page' && t.targetId.toLowerCase().startsWith(tab));
    if (!target) return;
    if (sessionId) {
      await send('Page.stopScreencast', {}, sessionId).catch(() => {});
      await send('Target.detachFromTarget', { sessionId }).catch(() => {});
    }
    const { sessionId: sid } = await send('Target.attachToTarget', { targetId: target.targetId, flatten: true });
    sessionId = sid;
    targetId = target.targetId;
    page = { url: target.url, title: target.title };
    broadcast('page', page);
    await send('Page.enable', {}, sid).catch(() => {});
    if (fitted && sizesPage()) await send('Emulation.setDeviceMetricsOverride', { ...fitted, deviceScaleFactor: scale, mobile: false }, sid).catch(() => {});
    await startScreencast(sid);
  }

  /**
   * Golaam's own tabs past MAX_OWN_TABS closed, oldest first (browserRules.mjs),
   * never the one just opened, the one watched, or a sign-in in progress. Only
   * tabs.json's are named, so ChatGPT Web's and anyone else's stay.
   */
  async function trimTabs(fresh) {
    const listed = read('tabs.json', {}).tabs;
    const own = Array.isArray(listed) ? listed.filter(t => typeof t === 'string') : [];
    const keep = new Set([fresh, targetId?.slice(0, 8).toLowerCase(), read('signin.json', {}).tab].filter(Boolean));
    const extra = tabsToClose(own, keep);
    if (!extra.length) return;
    const { targetInfos } = await send('Target.getTargets');
    for (const tab of extra) {
      const target = targetInfos.find(t => t.type === 'page' && t.targetId.toLowerCase().startsWith(tab));
      if (target) await tabs.close(target.targetId).catch(() => {});
    }
    const now = read('tabs.json', {}).tabs;
    const left = (Array.isArray(now) ? now : own).filter(t => !extra.includes(t));
    fs.writeFileSync(path.join(dir, 'tabs.json'), JSON.stringify({ tabs: left }));
  }

  /**
   * Inside Golaam only: the watched tab to the front when it is hidden behind
   * another and mayBringForward says so. Measured on Edge: the tab paints again
   * and the keyboard focus stays where it was, the window off-screen.
   */
  let forwarding = false;
  async function bringForward() {
    if (forwarding || !sessionId || !targetId || mode() !== 'inside') return;
    forwarding = true;
    try {
      const shown = await send('Runtime.evaluate', { expression: 'document.visibilityState', returnByValue: true }, sessionId);
      if (shown?.result?.value !== 'hidden') return;
      const { targetInfos } = await send('Target.getTargets');
      if (mayBringForward(targetId, targetInfos)) await send('Target.activateTarget', { targetId });
    } finally {
      forwarding = false;
    }
  }

  /** Golaam's tabs to the panel (board 18), sent again only when they change. */
  let lastTabs = '';
  async function sendTabs() {
    const listed = read('tabs.json', {}).tabs;
    const own = Array.isArray(listed) ? listed.filter(t => typeof t === 'string') : [];
    const { targetInfos } = await send('Target.getTargets');
    const tabs = ownTabList(own, targetInfos, read('current.json', {}).tab);
    const json = JSON.stringify(tabs);
    if (json !== lastTabs) { lastTabs = json; broadcast('tabs', { tabs }); }
  }

  /** Make `tab` the one Golaam is on and the panel shows (it follows within a second). */
  function showTab(tab) {
    fs.writeFileSync(path.join(dir, 'current.json'), JSON.stringify({ tab }));
  }

  async function tick() {
    const now = inControl();
    if (now !== control) { control = now; broadcast('control', { inControl: control }); }
    if (!clients.size) return;
    if (!port()) { if (ws) ws.close(); broadcast('status', { running: false }); return; }
    try {
      if (!ws) {
        connecting ??= connect().finally(() => { connecting = null; });
        await connecting;
        broadcast('status', { running: true });
      }
      await follow();
      await bringForward();
      await sendTabs();
    } catch { /* the next tick tries again */ }
  }
  setInterval(() => { void tick(); }, 1_000).unref();

  function stopWatching() {
    if (clients.size) return;
    if (sessionId) send('Page.stopScreencast', {}, sessionId).catch(() => {});
    if (ws) { const socket = ws; ws = null; sessionId = null; targetId = null; socket.close(); }
  }

  const MODIFIERS = { alt: 1, ctrl: 2, meta: 4, shift: 8 };
  const modifiers = body => Object.entries(MODIFIERS).reduce((n, [k, v]) => (body[k] ? n | v : n), 0);

  /**
   * Inside Golaam only: the window is out of sight, so the page's size is the
   * panel's to choose; the Golaam app's page is the app window's (fitFor). Set on this connection's session, so it lasts while the
   * panel watches; the window itself is left alone (Windows would not paint a
   * window taller than the screen).
   */
  async function fit(body) {
    const plan = sessionId ? fitFor(body, { mode: mode(), app: readAppBrowser(dir) }) : null;
    if (!plan) return { ok: false, error: 'Nothing to fit.' };
    fitted = plan.page;
    if (fitted) {
      scale = plan.scale;
      await send('Emulation.setDeviceMetricsOverride', { ...fitted, deviceScaleFactor: scale, mobile: false }, sessionId);
    }
    // Frames no larger than the panel shows them: a new size restarts the stream.
    const size = plan.stream;
    if (size.maxWidth !== stream.maxWidth || size.maxHeight !== stream.maxHeight) {
      stream = size;
      await send('Page.stopScreencast', {}, sessionId).catch(() => {});
      await startScreencast(sessionId);
    }
    return { ok: true, ...(fitted ?? { app: true }) };
  }

  /**
   * Board 18's controls, only while the user has the browser: back, forward,
   * reload, an address, and Golaam's own tabs (switch, close, a new one).
   */
  async function browse(body) {
    const listed = read('tabs.json', {}).tabs;
    const own = Array.isArray(listed) ? listed.filter(t => typeof t === 'string') : [];
    if (body.type === 'newtab') {
      const created = await tabs.open();
      const fresh = followOpened(dir, created);
      void trimTabs(fresh).catch(() => {});
      return { ok: true, tab: fresh };
    }
    if (body.type === 'tab' || body.type === 'close') {
      const tab = String(body.tab ?? '').toLowerCase();
      if (!own.includes(tab)) return { ok: false, error: 'That is not one of Golaam’s tabs.' };
      if (body.type === 'tab') { showTab(tab); return { ok: true }; }
      const { targetInfos } = await send('Target.getTargets');
      const target = targetInfos.find(t => t.type === 'page' && t.targetId.toLowerCase().startsWith(tab));
      if (target) await tabs.close(target.targetId);
      const left = own.filter(t => t !== tab);
      fs.writeFileSync(path.join(dir, 'tabs.json'), JSON.stringify({ tabs: left }));
      // Closing the one shown moves to the newest of Golaam's still open.
      if (read('current.json', {}).tab === tab) {
        const open = left.filter(t => targetInfos.some(i => i.type === 'page' && i.targetId.toLowerCase().startsWith(t)));
        if (open.length) showTab(open.at(-1));
      }
      return { ok: true };
    }
    if (!sessionId) return { ok: false, error: 'The page is not showing yet.' };
    if (body.type === 'reload') {
      await send('Page.reload', {}, sessionId);
    } else if (body.type === 'back' || body.type === 'forward') {
      const { currentIndex, entries } = await send('Page.getNavigationHistory', {}, sessionId);
      const entry = entries[currentIndex + (body.type === 'back' ? -1 : 1)];
      if (entry) await send('Page.navigateToHistoryEntry', { entryId: entry.id }, sessionId);
    } else {
      const target = addressTarget(body.url);
      if (!target) return { ok: false, error: 'Type a site or something to search for.' };
      if (target.error) return { ok: false, error: target.error };
      await send('Page.navigate', { url: target.url }, sessionId);
    }
    return { ok: true };
  }

  async function input(body) {
    if (body.type === 'fit') return fit(body);
    if (!inControl()) return { ok: false, error: 'Take control first.' };
    if (['back', 'forward', 'reload', 'navigate', 'tab', 'close', 'newtab'].includes(body.type)) return browse(body);
    if (!sessionId || !meta) return { ok: false, error: 'The page is not showing yet.' };
    const mouse = params => send('Input.dispatchMouseEvent', params, sessionId);
    if (body.type === 'click' || body.type === 'move') {
      const { x, y } = toPage(Number(body.x), Number(body.y), meta);
      await mouse({ type: 'mouseMoved', x, y, modifiers: modifiers(body) });
      if (body.type === 'click') {
        const clickCount = body.double ? 2 : 1;
        await mouse({ type: 'mousePressed', x, y, button: 'left', clickCount, modifiers: modifiers(body) });
        await mouse({ type: 'mouseReleased', x, y, button: 'left', clickCount, modifiers: modifiers(body) });
      }
    } else if (body.type === 'wheel') {
      const { x, y } = toPage(Number(body.x), Number(body.y), meta);
      await mouse({ type: 'mouseWheel', x, y, deltaX: Number(body.deltaX) || 0, deltaY: Math.max(-3000, Math.min(3000, Number(body.deltaY) || 0)) });
    } else if (body.type === 'text') {
      const text = String(body.text ?? '').slice(0, 10_000);
      if (text) await send('Input.insertText', { text }, sessionId);
    } else if (body.type === 'key') {
      const key = String(body.key ?? '');
      const code = KEY_CODES[key];
      const combo = (body.ctrl || body.meta) && /^[a-z]$/i.test(key);
      if (!code && !combo) return { ok: false, error: 'That key is not sent.' };
      const vk = code ?? key.toUpperCase().charCodeAt(0);
      const common = { key, code: body.code ?? '', windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, modifiers: modifiers(body) };
      // Select all, undo and redo, the way a person would; copying out of the page is not wired.
      const commands = combo ? { a: ['selectAll'], z: [body.shift ? 'redo' : 'undo'], y: ['redo'] }[key.toLowerCase()] : undefined;
      await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...common, ...(commands ? { commands } : {}) }, sessionId);
      if (key === 'Enter') await send('Input.dispatchKeyEvent', { type: 'char', ...common, text: '\r' }, sessionId);
      await send('Input.dispatchKeyEvent', { type: 'keyUp', ...common }, sessionId);
    } else {
      return { ok: false, error: 'Unknown input.' };
    }
    return { ok: true };
  }

  /** @returns {Promise<boolean>} whether it answered the request */
  async function handle(req, res, url, readJson) {
    if (req.method === 'GET' && url.pathname === '/api/browser/live') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
      res.write(`event: hello\ndata: ${JSON.stringify({ mode: mode(), inControl: inControl(), running: Boolean(port()), page })}\n\n`);
      if (frame) res.write(`event: frame\ndata: ${JSON.stringify({ data: frame, meta })}\n\n`);
      clients.add(res);
      const ping = setInterval(() => res.write(': ping\n\n'), 20_000);
      req.on('close', () => { clearInterval(ping); clients.delete(res); setTimeout(stopWatching, 10_000); });
      void tick();
      return true;
    }
    if (req.method === 'POST' && url.pathname === '/api/browser/input') {
      let body = {};
      try { body = await readJson(req); } catch { /* empty */ }
      const answer = await input(body).catch(error => ({ ok: false, error: error.message }));
      // Fitting before a page shows is no conflict: the panel asks again with the next frame.
      res.writeHead(answer.ok || body.type === 'fit' ? 200 : 409, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(answer));
      return true;
    }
    return false;
  }

  return { handle };
}
