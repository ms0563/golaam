// ─────────────────────────────────────────────────────────────────────────────
// The Golaam app (decisions 0001-0003): a third screen of the one Golaam
// ─────────────────────────────────────────────────────────────────────────────
// A thin shell. It shows the Next page of the one Golaam (finding a running
// Golaam, or starting it the way `golaam-next serve` does), and adds the one
// thing a browser tab cannot: Golaam's browser as a real browser, shown where
// the page's panel is. Golaam drives it as it drives any browser (Playwright
// over the DevTools protocol, browserHost.ts); the app only keeps its tabs.
//
//   <home>/browser/app.json   { devtools, door, secret, pid }: where the app's
//                             browser is (src/services/browser/appBrowser.mjs)
//   the door (127.0.0.1)      GET /views · POST /tabs {url, hidden} · DELETE /tabs/<id>
//                             (Electron cannot open a tab over DevTools)
//
// Which tab shows: the one Golaam is on, <home>/browser/current.json, the file
// Golaam already writes for the panel. Where: the rectangle the page's panel
// reports (preload.cjs, sections/browser-dock.mjs).
//
// PROOF STAGE (step 4): Windows checked; the tray, notifications, the Mac's
// window and menu bar, signing and the installer come after the user's yes.
// ─────────────────────────────────────────────────────────────────────────────
const { app, BrowserWindow, Menu, Notification, Tray, WebContentsView, dialog, ipcMain, nativeImage, nativeTheme, session, shell } = require('electron');
const { pathToFileURL } = require('node:url');
const { trayMenu, needsDot, paintDot } = require('./tray.cjs');
const rules = require('./rules.cjs');
const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');

const REPO = path.resolve(__dirname, '..', '..');
const HOME = process.env.GOLAAM_NEXT_HOME || path.join(os.homedir(), '.golaam-next');
const BROWSER_DIR = path.join(HOME, 'browser');
const APP_FILE = path.join(BROWSER_DIR, 'app.json');
/** The browser's own storage (its sign-ins), apart from the app window's. */
const PARTITION = 'persist:golaam-browser';

if (!app.requestSingleInstanceLock()) {
  app.quit();
  return;
}
app.setPath('userData', path.join(HOME, 'app'));
// Windows names a notification by its app's id: Golaam's, not "Electron".
if (process.platform === 'win32') app.setAppUserModelId(rules.APP_ID);
// And by one fixed number, which Golaam's Start entry carries too (tidyStart): Electron makes a new one each start.
if (process.platform === 'win32') app.setToastActivatorCLSID(rules.TOAST_CLSID);
// Chromium listens on 127.0.0.1 only; the port is free and written to DevToolsActivePort.
app.commandLine.appendSwitch('remote-debugging-port', '0');
// The same switch Golaam's Edge starts with, for the same reason (browserHost.ts LAUNCH_ARGS): a DevTools
// port alone makes the browser report navigator.webdriver = true, which sites read as a bot, at sign-in the
// worst moment. Measured in the app too (decision 0002, probe1): webdriver true, and chatgpt.com's robot check.
app.commandLine.appendSwitch('disable-blink-features', 'AutomationControlled');
// And the three that keep a page out of sight running (browserHost.ts LAUNCH_ARGS: "a hidden window without them
// can stall mid-answer"). Measured in the app's Electron: without them a tab in the off-screen parking window
// (below) counted itself hidden at 0 frames a second, some minutes but not others; with them, visible at ~60.
for (const name of ['disable-background-timer-throttling', 'disable-backgrounding-occluded-windows', 'disable-renderer-backgrounding']) {
  app.commandLine.appendSwitch(name);
}

const secret = crypto.randomBytes(24).toString('hex');
/** Where downloads go: Golaam's choice (golaamBrowser.ts downloadsDir), told through the door; until then the browser asks. */
let downloadDir = null;
/** targetId -> { view, hidden } */
const tabs = new Map();
let win = null;
let rect = null;
/** The layer over the real page while Golaam has it (overlay.html), and who has the browser (the page says). */
let overlay = null;
let inControl = false;

/** Golaam's logs (golaam-common.ps1 Start-GolaamHidden keeps them here too), and the app's own, app.log. */
const LOGS = path.join(HOME, 'logs');
function appLog(line) {
  try { fs.mkdirSync(LOGS, { recursive: true }); fs.appendFileSync(path.join(LOGS, 'app.log'), `${new Date().toISOString()} ${line}\n`); } catch { /* never in the way */ }
}

/** Why Golaam did not start (rules.startWords): 'missing', 'ended', 'slow'. */
class StartFailed extends Error {
  constructor(reason, more = '') { super(`Golaam did not start (${reason})${more ? `: ${more}` : ''}`); this.reason = reason; }
}

const readServerFile = () => { try { return JSON.parse(fs.readFileSync(path.join(HOME, 'web-server.json'), 'utf8')); } catch { return null; } };
async function serverAnswers(server) {
  if (!server?.url) return false;
  try {
    // web-server.json's url ends in "/": joined as an address, never by gluing strings.
    // With its token, as golaam-common.ps1's Read-Running asks: every route but none checks it first.
    const answer = await fetch(new URL('/api/alive', server.url), { headers: { 'x-golaam-token': String(server.token ?? '') }, signal: AbortSignal.timeout(2_000) }).then(r => r.json());
    return answer?.ok === true && answer?.name === 'Golaam';
  } catch { return false; }
}

/**
 * A running Golaam (web-server.json, /api/alive), or one started the way `golaam-next serve` starts it.
 * Break-it APP1: a program that cannot start ('error') or a Golaam that ends while starting ('exit') is
 * known at once, never waited on for 90 s, and never Electron's own error box; a Golaam that runs but is
 * slow to answer is waited for, never a second one started beside it.
 */
async function findOrStartGolaam() {
  let server = readServerFile();
  if (await serverAnswers(server)) return server;
  const wait = () => new Promise(r => setTimeout(r, 500));
  if (server && rules.pidAlive(server.pid)) {
    for (let i = 0; i < 180 && rules.pidAlive(server.pid); i++) {
      await wait();
      server = readServerFile() ?? server;
      if (await serverAnswers(server)) return server;
    }
  }
  const env = { ...process.env, GOLAAM_NEXT_HOME: HOME, GOLAAM_STOP_WHEN_CLOSED: '1' };
  delete env.ELECTRON_RUN_AS_NODE;
  fs.mkdirSync(LOGS, { recursive: true });
  const out = fs.openSync(path.join(LOGS, 'golaam.log'), 'a');
  const err = fs.openSync(path.join(LOGS, 'golaam-errors.log'), 'a');
  const bun = rules.findBun({ env: process.env, platform: process.platform, home: os.homedir() });
  let failed = null;
  const child = spawn(bun, [path.join(REPO, 'golaam', 'web-ui', 'server.js')], {
    cwd: REPO, env, detached: true, stdio: ['ignore', out, err], windowsHide: true,
  });
  child.on('error', error => { failed ??= new StartFailed(error?.code === 'ENOENT' ? 'missing' : 'ended', `${bun}: ${error?.message ?? error}`); });
  child.on('exit', (code, signal) => { failed ??= new StartFailed('ended', `exit ${code ?? signal}`); });
  child.unref();
  fs.closeSync(out);
  fs.closeSync(err);
  for (let i = 0; i < 180; i++) {
    await wait();
    server = readServerFile();
    if (await serverAnswers(server)) return server;
    if (failed) throw failed;
  }
  throw new StartFailed('slow', '90 s');
}

/**
 * Golaam found or started, or the box that says why not (break-it APP1, the user's words): Try again
 * tries again; Open the log opens the logs' folder, then asks again; Quit (or closing the box) ends the
 * app. Null when it ends.
 */
async function openGolaam(reason = null) {
  for (;;) {
    if (!reason) {
      try { return await findOrStartGolaam(); } catch (error) { reason = error?.reason ?? 'ended'; appLog(String(error?.message ?? error)); }
    }
    if (!(await askAgain(rules.startWords(reason, { installer: rules.installerAt(REPO, process.platform), logs: LOGS })))) return null;
    reason = null;
  }
}

/** A box with Try again / Open the log / Quit: true for Try again; Quit ends the app. */
async function askAgain(words) {
  for (;;) {
    const options = { type: 'warning', title: 'Golaam', message: words.message, detail: words.detail, buttons: words.buttons, defaultId: 0, cancelId: 2, noLink: true };
    const { response } = win && !win.isDestroyed() ? await dialog.showMessageBox(win, options) : await dialog.showMessageBox(options);
    if (response === 0) return true;
    if (response === 1) { await shell.openPath(LOGS); continue; }
    quitting = true;
    app.quit();
    return false;
  }
}

/** A tab's DevTools target id: the app's word on which pages are the browser's (the guard). */
async function targetIdOf(webContents) {
  webContents.debugger.attach('1.3');
  try {
    return (await webContents.debugger.sendCommand('Target.getTargetInfo')).targetInfo.targetId;
  } finally {
    webContents.debugger.detach();
  }
}

/** The tab Golaam is on (browser/current.json): the first 8 letters of its target id. */
function currentTab() {
  try { return String(JSON.parse(fs.readFileSync(path.join(BROWSER_DIR, 'current.json'), 'utf8')).tab || ''); } catch { return ''; }
}

/** Board 4: something of the page covers the view (covered); its picture is showing there (holdingStill). */
let covered = false;
let holdingStill = false;

/** The page's picture of the tab on the screen, for it to hold still under a pop-up (board 4). */
async function stillPicture() {
  const current = currentTab();
  for (const [id, tab] of tabs) {
    if (!tab.parked && rules.isShown(id, tab, { current, rect, window: win })) {
      const image = await tab.view.webContents.capturePage().catch(() => null);
      return image && !image.isEmpty() ? image.toDataURL() : null;
    }
  }
  return null;
}

/** The tab Golaam is on, where the panel is; every other tab out of sight; the layer over it while Golaam has it. */
function show() {
  const current = currentTab();
  let showing = false;
  // The page tells the panel's place in its own pixels; zoomed (the menu's Bigger), the window's are larger.
  const at = rules.windowRect(rect, pageZoom());
  for (const [id, tab] of tabs) {
    // Board 4: holding still under a pop-up of the page, the tab waits with the others, its picture in its
    // place (measured: hidden in the window instead, the window's top band went blank, the pop-up unseen).
    const on = rules.isShown(id, tab, { current, rect, window: win }) && !holdingStill;
    if (on) {
      if (tab.parked) {
        win.contentView.addChildView(tab.view);
        // The layer stays the topmost view: adding a view already there brings it to the top.
        if (overlay) win.contentView.addChildView(overlay);
        tab.parked = false;
      }
      tab.view.setBounds(at);
      tab.view.webContents.setZoomFactor(rules.zoomFor(at.width));
      showing = true;
    } else if (!tab.parked) {
      parkView(tab.view);
      tab.parked = true;
    }
  }
  // Board 2: while Golaam browses, a press or a scroll reaches nothing of the page; it says so, with Take control.
  if (overlay) {
    const covering = showing && !inControl;
    if (covering) overlay.setBounds(at);
    overlay.setVisible(covering);
  }
}

/**
 * The window's own title bar is Golaam's top bar (board "App browser panel", 1 and "1 on a Mac"; the
 * page's side: sections/app-window.mjs). As OpenCode's desktop app draws it (packages/desktop windows.ts):
 * Windows' minimize, maximize and close over the bar's right end, on a clear background, their symbols
 * the bar's own text colour, which the page tells (Electron's "dark" can differ from the page's look: measured); a Mac's traffic lights before the brand, in the
 * bar's middle. Both take the bar's height, which the page tells (it wraps on a narrow window).
 * Linux keeps its system frame until it is measured there.
 */
let topbarHeight = 58;
/** The bar's text colour, as the page tells it (the system's dark or light can differ from the page's: measured). */
let symbolColor = null;
function titleBar() {
  if (process.platform === 'win32') return { titleBarStyle: 'hidden', titleBarOverlay: windowButtons() };
  if (process.platform === 'darwin') return { titleBarStyle: 'hidden', trafficLightPosition: trafficLights() };
  return {};
}
/** The page's zoom (the menu's Bigger and Smaller), as a factor: what its pixels are in the window's. */
function pageZoom() {
  return win && !win.isDestroyed() ? win.webContents.getZoomFactor() : 1;
}
function windowButtons() {
  return { color: '#00000000', symbolColor: symbolColor ?? (nativeTheme.shouldUseDarkColors ? '#e7e9ee' : '#1f1f1f'), height: Math.round(topbarHeight * pageZoom()) };
}
function trafficLights() {
  return { x: 16, y: Math.max(0, Math.round((topbarHeight * pageZoom() - 16) / 2)) };
}

/** Golaam's own menu and its keys (rules.cjs appMenu): editing and zoom, never Electron's reload. */
function setMenu() {
  const wire = items => items.map(item => {
    const { zoom, submenu, ...rest } = item;
    if (submenu) return { ...rest, submenu: wire(submenu) };
    if (!zoom) return rest;
    return {
      ...rest,
      click: () => zoomPage(zoom),
    };
  });
  Menu.setApplicationMenu(Menu.buildFromTemplate(wire(rules.appMenu(process.platform))));
}

/** Golaam's page one step bigger, smaller, or its actual size; the window's buttons and the panel follow. */
function zoomPage(which) {
  if (!win || win.isDestroyed()) return;
  win.webContents.setZoomLevel(rules.zoomStep(win.webContents.getZoomLevel(), which));
  fitTitleBar();
  show();
}

/** The zoom keys, heard in a view whatever has the focus there (the menu hears them only on Golaam's page). */
function hearZoomKeys(webContents) {
  webContents.on('before-input-event', (event, input) => {
    const which = rules.zoomKey(input);
    if (!which) return;
    event.preventDefault();
    zoomPage(which);
  });
}
function fitTitleBar() {
  if (!win || win.isDestroyed()) return;
  if (process.platform === 'win32') win.setTitleBarOverlay(windowButtons());
  else if (process.platform === 'darwin') win.setWindowButtonPosition(trafficLights());
}

/** The world the sign-in note is drawn in: apart from the site's own scripts (Electron's isolated worlds). */
const LOGIN_WORLD = 1001;
const TAB_PREFERENCES = { partition: PARTITION, backgroundThrottling: false, sandbox: true, contextIsolation: true };
/**
 * Every tab out of sight waits in one window of its own, off the screen, at the size of Golaam's own
 * browser's windows (browserHost.ts WINDOW_SIZE), as the old Golaam keeps ChatGPT's chats in off-screen
 * windows (d11d10a: a tab not drawn at full rate got 1-2 frames a second). Measured in Electron 42 on
 * Windows: a view hidden in the app's window is 0x0 or, sized, counts itself hidden with no frames and no
 * picture (ChatGPT Web's wait for its box timed out); in a shown off-screen window it is 1280x900, visible,
 * ~60 frames a second, a picture taken, and moved to the app's window and back it keeps its page.
 * A Mac may pull a window back onto the screen: there it is also fully clear and lets the mouse through
 * (unmeasured until the Mac checks). Linux on Wayland cannot place a window off the screen.
 */
const PARKED = { x: 0, y: 0, width: 1280, height: 900 };
let parking = null;
function parkingWindow() {
  if (parking && !parking.isDestroyed()) return parking;
  parking = new BrowserWindow({
    x: -32000, y: -32000, width: PARKED.width, height: PARKED.height,
    show: false, frame: false, skipTaskbar: true, focusable: false, excludedFromShownWindowsMenu: true,
    // Windows: a tool window, never in Alt+Tab or on the taskbar (measured: WS_EX_TOOLWINDOW set, still ~60 frames).
    ...(process.platform === 'win32' ? { type: 'toolbar' } : {}),
    title: 'Golaam (tabs out of sight)', webPreferences: { backgroundThrottling: false, sandbox: true },
  });
  if (process.platform === 'darwin') { parking.setOpacity(0); parking.setIgnoreMouseEvents(true); }
  // Its own page loads once (blank): a page that has loaded nothing keeps DevTools clients waiting (measured: connectOverCDP timed out).
  void parking.loadURL('about:blank').catch(() => {});
  parking.showInactive();
  return parking;
}
// Its zoom is left as it is: Chromium zooms a whole site, every tab of it (measured: setZoomFactor,
// setZoomLevel and the zoomFactor preference all spread), so un-zooming a parked tab would un-zoom the
// shown one; a parked tab of the shown site is only laid out wider.
function parkView(view) {
  parkingWindow().contentView.addChildView(view);
  view.setBounds(PARKED);
}

/** A tab of the browser's, kept: out of sight until shown, its new windows its own new tabs, listed for the guard. */
async function keepTab(view, hidden) {
  parkView(view);
  hearZoomKeys(view.webContents);
  // A page's new window opens AS ITSELF in a new tab, its opener kept: Golaam's Browser tool follows a
  // popup by it (golaamBrowser.ts adopt), and the panel follows a tab the watched page opened (c71bc83).
  // Break-it APP6: a site asking for its own user name and password box. Electron has none (the tab stayed
  // blank): the ask is turned down (as with no handler) and, once its page has loaded, the note says why and
  // where to sign in (rules.loginNoteScript), keeping the site's address. A proxy's ask is left as it was.
  let loginAsked = null;
  view.webContents.on('login', (event, details, authInfo, callback) => {
    event.preventDefault();
    callback();
    if (!authInfo?.isProxy) loginAsked = details.url;
  });
  view.webContents.on('did-finish-load', () => {
    if (!loginAsked) return;
    const address = loginAsked;
    loginAsked = null;
    appLog(`a site asked for its own sign-in box: ${address}`);
    view.webContents.executeJavaScriptInIsolatedWorld(LOGIN_WORLD, [{ code: rules.loginNoteScript(address) }]).catch(() => {});
  });
  // Break-it APP5: a window only just after a press in this tab (rules.createPopupGate), as a browser blocks pop-ups.
  const popups = rules.createPopupGate();
  view.webContents.on('input-event', (_event, input) => popups.input(input.type));
  view.webContents.setWindowOpenHandler(({ url }) => {
    if (!/^https?:/i.test(url)) return { action: 'deny' };
    if (!popups.mayOpen()) return { action: 'deny' };
    return {
      action: 'allow',
      createWindow: options => {
        const opened = new WebContentsView({ webContents: options.webContents, webPreferences: TAB_PREFERENCES });
        void keepTab(opened, false);
        return opened.webContents;
      },
    };
  });
  const targetId = await targetIdOf(view.webContents);
  tabs.set(targetId, { view, hidden, parked: true });
  view.webContents.once('destroyed', () => { tabs.delete(targetId); show(); });
  // Break-it APP4: a website's tab that crashed is never a dead tab in the list. Loaded again (it keeps its
  // id, so Golaam's Browser tool keeps it: measured); crashed again within a minute, closed (out of the list).
  const crashes = rules.createStrikes({ windowMs: 60_000 });
  view.webContents.on('render-process-gone', (_event, details) => {
    if (!rules.pageGone(details)) return;
    appLog(`a tab closed (${details.reason}, exit ${details.exitCode}): ${view.webContents.getURL()}`);
    // Never inside this event: Electron's main process aborts (SIGTRAP, measured); a moment after it is fine.
    const again = crashes.add() < rules.TAB_CRASHES;
    setTimeout(() => {
      if (view.webContents.isDestroyed()) return;
      if (again) view.webContents.reload();
      else closeTab(targetId);
    }, 500);
  });
  show();
  return targetId;
}

async function newTab(url = 'about:blank', hidden = false) {
  const view = new WebContentsView({ webPreferences: TAB_PREFERENCES });
  const targetId = await keepTab(view, hidden);
  // Always a first load, about:blank too: a view that has loaded nothing is never handed over to the
  // driving code (measured: its target listed with an empty address, Playwright never made it a page).
  view.webContents.loadURL(url).catch(() => {});
  return targetId;
}

function closeTab(targetId) {
  const tab = tabs.get(targetId);
  if (!tab) return false;
  tabs.delete(targetId);
  (tab.parked ? parking : win)?.contentView.removeChildView(tab.view);
  tab.view.webContents.close();
  show();
  return true;
}

/** The door: only Golaam, with the secret in app.json, on 127.0.0.1. */
function startDoor() {
  const door = http.createServer((req, res) => {
    const reply = (status, body) => { res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify(body)); };
    if (!rules.sameSecret(req.headers['x-golaam-app'], secret)) return reply(403, { ok: false });
    let raw = '';
    // A whole profile's sign-ins come in one request (cookies/set); still only from Golaam, with the secret.
    req.on('data', chunk => { raw += chunk; if (raw.length > 8_000_000) req.destroy(); });
    req.on('end', async () => {
      try {
        if (req.method === 'GET' && req.url === '/views') return reply(200, { views: [...tabs.keys()] });
        if (req.method === 'POST' && req.url === '/tabs') {
          const body = raw ? JSON.parse(raw) : {};
          const url = rules.tabAddress(body);
          if (!url) return reply(400, { ok: false, error: 'A tab opens a web address.' });
          return reply(200, { targetId: await newTab(url, body.hidden === true) });
        }
        if (req.method === 'POST' && req.url === '/downloads') {
          const dir = rules.downloadFolder(raw ? JSON.parse(raw) : {});
          if (!dir) return reply(400, { ok: false, error: 'A download folder is a full path.' });
          fs.mkdirSync(dir, { recursive: true });
          downloadDir = dir;
          return reply(200, { ok: true });
        }
        if (req.method === 'POST' && req.url === '/cookies') {
          // Which cookies a site has (ChatGPT Web's "signed in yet?"): names only, a value never leaves the app.
          const urls = rules.cookieAddresses(raw ? JSON.parse(raw) : {});
          const store = session.fromPartition(PARTITION).cookies;
          const seen = new Map();
          for (const url of urls) {
            for (const c of await store.get({ url })) {
              seen.set(`${c.domain}|${c.path}|${c.name}`, { name: c.name, domain: c.domain ?? '', path: c.path ?? '/', expires: c.expirationDate ?? -1, httpOnly: Boolean(c.httpOnly), secure: Boolean(c.secure) });
            }
          }
          return reply(200, { cookies: [...seen.values()] });
        }
        if (req.method === 'POST' && req.url === '/cookies/set') {
          // The sign-ins of Golaam's browser before the app, carried once (golaamBrowser.ts carryIntoApp).
          const cookies = [].concat(raw ? JSON.parse(raw).cookies ?? [] : []).slice(0, 20_000);
          const store = session.fromPartition(PARTITION).cookies;
          let set = 0;
          let refused = 0;
          for (const cookie of cookies) {
            const details = rules.electronCookie(cookie);
            if (!details) { refused++; continue; }
            try { await store.set(details); set++; } catch { refused++; }
          }
          await store.flushStore();
          return reply(200, { ok: true, set, refused });
        }
        if (req.method === 'POST' && req.url === '/cookies/clear') {
          // Signing out of a site: the browser's own storage (DevTools' clearCookies does not reach it, measured).
          const matches = rules.cookieMatcher(raw ? JSON.parse(raw).domain : null);
          const store = session.fromPartition(PARTITION).cookies;
          let cleared = 0;
          for (const cookie of await store.get({})) {
            if (!matches(String(cookie.domain ?? ''))) continue;
            const host = String(cookie.domain).replace(/^\./, '');
            await store.remove(`http${cookie.secure ? 's' : ''}://${host}${cookie.path || '/'}`, cookie.name);
            cleared++;
          }
          await store.flushStore();
          return reply(200, { ok: true, cleared });
        }
        if (req.method === 'POST' && req.url === '/forget') {
          // Settings › Browser, Forget every sign-in and site data: all of the browser's storage.
          const browserStorage = session.fromPartition(PARTITION);
          await browserStorage.clearStorageData();
          await browserStorage.clearCache();
          return reply(200, { ok: true });
        }
        const closing = /^\/tabs\/([^/]+)$/.exec(req.url ?? '');
        if (req.method === 'DELETE' && closing) return reply(closeTab(decodeURIComponent(closing[1])) ? 200 : 404, { ok: true });
        return reply(404, { ok: false });
      } catch (error) {
        return reply(500, { ok: false, error: String(error?.message ?? error) });
      }
    });
  });
  return new Promise(resolve => door.listen(0, '127.0.0.1', () => resolve(door.address().port)));
}

/** app.json: where the app's browser is, for Golaam's browser code and the panel (appBrowser.mjs). */
async function announce(doorPort) {
  const portFile = path.join(app.getPath('userData'), 'DevToolsActivePort');
  for (let i = 0; i < 100 && !fs.existsSync(portFile); i++) await new Promise(r => setTimeout(r, 100));
  const devtools = Number(fs.readFileSync(portFile, 'utf8').split(/\r?\n/)[0]);
  fs.mkdirSync(BROWSER_DIR, { recursive: true });
  const temp = `${APP_FILE}.${process.pid}.tmp`;
  fs.writeFileSync(temp, JSON.stringify({ devtools, door: doorPort, secret, pid: process.pid }), { mode: 0o600 });
  fs.renameSync(temp, APP_FILE);
  // When the app first became Golaam's browser: the sites signed in to before, in the browser before it,
  // are Settings › Browser's "Sign in again" (board 5; golaamBrowser.ts signInAgain). Written once.
  const since = path.join(BROWSER_DIR, 'app-since.json');
  if (!fs.existsSync(since)) fs.writeFileSync(since, JSON.stringify({ at: Date.now() }));
}

function forget() {
  try {
    if (JSON.parse(fs.readFileSync(APP_FILE, 'utf8')).pid === process.pid) fs.rmSync(APP_FILE, { force: true });
  } catch { /* gone already */ }
}

/**
 * Start lists Golaam by its own entry, not "Electron" (Windows; rules.cjs startEntryPlan, measured 2026-11-26):
 * Golaam's entry is given the app's id and notification number, and the entry Electron writes for itself at
 * this program (at a start's first notification) is removed. Run at start and after that first notification.
 */
function tidyStart() {
  if (process.platform !== 'win32') return;
  try {
    const dir = path.join(app.getPath('appData'), 'Microsoft', 'Windows', 'Start Menu', 'Programs');
    // A path in its long form: Windows may keep a folder short (RUNNER~1) in a shortcut (install.ps1 Get-LongPath).
    const long = p => { try { return fs.realpathSync.native(p); } catch { return p; } };
    const links = fs.readdirSync(dir).filter(f => /\.lnk$/i.test(f)).map(f => path.join(dir, f)).flatMap(file => {
      try {
        const d = shell.readShortcutLink(file);
        return [{ file, target: long(d.target), appUserModelId: d.appUserModelId, toastActivatorClsid: d.toastActivatorClsid }];
      } catch { return []; }
    });
    const plan = rules.startEntryPlan(links, long(process.execPath));
    for (const file of plan.give) shell.writeShortcutLink(file, 'update', { appUserModelId: rules.APP_ID, toastActivatorClsid: rules.TOAST_CLSID });
    for (const file of plan.remove) fs.rmSync(file, { force: true });
    if (plan.give.length || plan.remove.length) appLog(`Start: gave ${plan.give.map(f => path.basename(f)).join(', ') || 'none'} Golaam's id; removed ${plan.remove.map(f => path.basename(f)).join(', ') || 'none'}`);
  } catch (error) {
    appLog(`Start entries not tidied: ${error?.message ?? error}`);
  }
}

/** After a start's first notification, once: Electron has just written its own Start entry (tidyStart). */
let tidiedAfterNote = false;
function noteShown() {
  if (tidiedAfterNote || process.platform !== 'win32') return;
  tidiedAfterNote = true;
  setTimeout(tidyStart, 3000).unref?.();
}

app.whenReady().then(async () => {
  tidyStart();
  // Settings › Look's theme, before the window shows (the page sends a new one as it changes).
  nativeTheme.themeSource = rules.savedTheme(() => fs.readFileSync(path.join(HOME, 'look.json'), 'utf8'));
  setMenu();
  const browserSession = session.fromPartition(PARTITION);
  browserSession.setUserAgent(rules.plainUserAgent(browserSession.getUserAgent(), app.getName()));
  // Downloads into the workspace's downloads folder without asking (board 19). Break-it APP7: before Golaam's
  // browser code has named it, never Electron's "Save as" box (it opened over the hidden parking window,
  // unseen): the folder Golaam said at the start (/api/browser/info), else the computer's own Downloads, and
  // said in a notification once it lands.
  browserSession.on('will-download', (_event, item) => {
    const told = !downloadDir;
    const dir = downloadDir ?? golaamDownloads ?? app.getPath('downloads');
    try { fs.mkdirSync(dir, { recursive: true }); } catch { /* setSavePath then fails as Electron's own */ }
    const file = rules.freePath(dir, item.getFilename());
    item.setSavePath(file);
    if (told) item.once('done', (_e, state) => { if (state === 'completed') tellDownload(file); });
  });
  const server = await openGolaam();
  if (!server) return;
  golaamServer = server;
  void askDownloads(server);
  // Every permission a page asks for is answered here, before any window or tab (security review H3).
  // The origin of the Golaam shown now: one started again may listen on another port (break-it APP3).
  const golaamOrigin = () => (golaamServer ? new URL(golaamServer.url).origin : '');
  rules.guardPermissions(browserSession, golaamOrigin);
  rules.guardPermissions(session.defaultSession, golaamOrigin);
  const doorPort = await startDoor();
  await announce(doorPort);

  win = new BrowserWindow({
    width: 1440, height: 900, title: 'Golaam', backgroundColor: '#0e0f12',
    // Not on the board: hidden on Windows and Linux (Alt shows it); a Mac keeps its menu, where Edit's copy and paste live.
    autoHideMenuBar: true,
    ...titleBar(),
    icon: path.join(REPO, 'golaam', 'web-ui', 'public', 'golaam.ico'),
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, sandbox: true },
  });
  // Windows: the taskbar button's orb and name come from the window itself (rules.taskbarDetails). Seen on the
  // user's PC (2026-11-06): with only the app's id, the button showed electron.exe's icon; stamping that id on the
  // Start menu shortcut fixed the icon but Start then listed the app as "Electron". The shortcut stays as made.
  if (process.platform === 'win32') win.setAppDetails(rules.taskbarDetails({ execPath: process.execPath, main: path.join(__dirname, 'main.cjs'), icon: path.join(REPO, 'golaam', 'web-ui', 'public', 'golaam.ico') }));
  // The window shows Golaam's page and nothing else; links out open in the person's own browser.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/i.test(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (event, url) => { if (new URL(url).origin !== golaamOrigin()) event.preventDefault(); });
  overlay = new WebContentsView({ webPreferences: { preload: path.join(__dirname, 'overlay-preload.cjs'), sandbox: true, contextIsolation: true } });
  overlay.setBackgroundColor('#00000000');
  overlay.setVisible(false);
  hearZoomKeys(win.webContents);
  hearZoomKeys(overlay.webContents);
  win.contentView.addChildView(overlay);
  void overlay.webContents.loadFile(path.join(__dirname, 'overlay.html'));
  ipcMain.on('golaam:take-control', event => {
    if (event.sender === overlay?.webContents) win?.webContents.send('golaam:take-control');
  });
  // Board 4: a pop-up of the page over the view. Its picture first, the real page away only once the
  // page shows it (never a blank moment); back, playing on, when nothing covers the view.
  ipcMain.on('golaam:covered', async (event, on) => {
    if (event.sender !== win?.webContents) return;
    covered = on === true;
    if (!covered) { holdingStill = false; show(); return; }
    const picture = await stillPicture();
    if (covered && picture) win?.webContents.send('golaam:still', picture);
  });
  ipcMain.on('golaam:still-shown', event => {
    if (event.sender !== win?.webContents || !covered) return;
    holdingStill = true;
    show();
  });
  ipcMain.on('golaam:in-control', (event, on) => {
    if (event.sender !== win.webContents) return;
    inControl = on === true;
    show();
  });
  ipcMain.on('golaam:topbar', (event, bar) => {
    if (event.sender !== win?.webContents) return;
    const told = rules.topbarFrom(bar, { height: topbarHeight, symbol: symbolColor });
    if (!told) return;
    topbarHeight = told.height;
    symbolColor = told.symbol;
    fitTitleBar();
  });
  // Settings › Look: the window follows the page's theme (rules.themeSourceFrom).
  ipcMain.on('golaam:theme', (event, theme) => {
    if (event.sender !== win?.webContents) return;
    nativeTheme.themeSource = rules.themeSourceFrom(theme);
    fitTitleBar();
  });
  ipcMain.on('golaam:browser-rect', (event, next) => {
    if (event.sender !== win.webContents) return;
    rect = rules.isRect(next) ? { x: Math.round(next.x), y: Math.round(next.y), width: Math.round(next.width), height: Math.round(next.height) } : null;
    show();
  });
  // Golaam moving to another tab: current.json changes; a glance each second as well, in case a change is missed.
  try { fs.watch(BROWSER_DIR, (_kind, name) => { if (name === 'current.json') show(); }); } catch { /* the glance below */ }
  setInterval(show, 1_000).unref();
  // Closing the window follows Settings › Background › Golaam runs (decision 0003): with the computer it
  // goes to the tray; while Golaam is open it closes Golaam, as today (d3a9b5d846). A Mac follows the same rule.
  win.on('close', event => {
    if (quitting || runMode() !== 'computer') return;
    event.preventDefault();
    win.hide();
    tellOnceInTray();
  });
  // Closing Golaam's window closes the tabs' parking window too, so the app ends as before (window-all-closed).
  win.on('closed', () => { win = null; if (parking && !parking.isDestroyed()) parking.close(); });
  // Break-it APP2: Golaam's page that crashed or failed to load comes back by itself.
  win.webContents.on('render-process-gone', (_event, details) => { if (rules.pageGone(details)) pageTrouble(`closed (${details.reason}, exit ${details.exitCode})`); });
  win.webContents.on('did-fail-load', (_event, code, description, _url, isMainFrame) => { if (rules.loadFailed(code, isMainFrame)) pageTrouble(`did not load (${code} ${description})`); });
  startTray(server);
  await loadPage();
  carrySignIns(server);
  setInterval(() => void watchGolaam(), rules.WATCH_MS).unref();
});

/**
 * Break-it APP3: what became of Golaam while the app is open (rules.serverFate), every few seconds.
 * Crashed: started again, and its page follows; three times in five minutes, APP1's box ("it keeps
 * stopping"). Another Golaam (golaam-next restart): followed. Stopped on purpose (golaam-next stop, the
 * Start menu's Stop): the app closes too (the user's choice, 2026-11-05), once no new Golaam came in 20 s.
 */
const restarts = rules.createStrikes({ windowMs: 5 * 60_000 });
let watching = false;
let restarting = false;
let stoppedSince = null;
async function watchGolaam() {
  if (watching || quitting || !golaamServer) return;
  watching = true;
  try {
    const file = readServerFile();
    const fate = rules.serverFate(file, golaamServer);
    if (fate !== 'stopped') stoppedSince = null;
    if (fate === 'moved') {
      if (await serverAnswers(file)) await follow(file);
    } else if (fate === 'crashed') {
      appLog(`Golaam stopped without being asked (process ${file.pid}); starting it again`);
      restarting = true;
      const tooOften = restarts.add() >= rules.RESTARTS;
      const server = await openGolaam(tooOften ? 'keeps-stopping' : null);
      restarting = false;
      if (tooOften) restarts.reset();
      if (server) await follow(server);
    } else if (fate === 'stopped') {
      stoppedSince ??= Date.now();
      if (Date.now() - stoppedSince >= rules.STOPPED_GRACE_MS) {
        appLog('Golaam was stopped; the app closes with it');
        quitting = true;
        app.quit();
      }
    }
  } finally {
    restarting = false;
    watching = false;
  }
}

/**
 * Where Golaam puts downloads (golaamBrowser.ts downloadsDir, through Settings › Browser's own road,
 * GET /api/browser/info), asked once Golaam is found: the folder for a download that comes before Golaam's
 * browser code names it (break-it APP7). One choice of folder, Golaam's.
 */
let golaamDownloads = null;
async function askDownloads(server) {
  try {
    const info = await fetch(new URL('/api/browser/info', server.url), { headers: { 'x-golaam-token': server.token }, signal: AbortSignal.timeout(30_000) }).then(r => r.json());
    const dir = rules.downloadFolder({ dir: info?.downloads });
    if (dir) golaamDownloads = dir;
  } catch { /* the computer's own Downloads until then */ }
}

/** A download no one in Golaam asked for landed (break-it APP7): where it went, said once; a click shows it. */
function tellDownload(file) {
  appLog(`a download landed before Golaam named its folder: ${file}`);
  if (!Notification.isSupported()) return;
  const note = new Notification({ ...rules.downloadWords(file, os.homedir()), icon: ORB });
  showing.add(note);
  note.on('click', () => { showing.delete(note); shell.showItemInFolder(file); });
  note.on('close', () => showing.delete(note));
  note.show();
  noteShown();
}

/** The app now shows this Golaam: its tray and notifications ask it, and its page opens with its code. */
async function follow(server) {
  appLog(`following Golaam at ${server.url} (process ${server.pid})`);
  golaamServer = server;
  pageStrikes.reset();
  void askDownloads(server);
  await loadPage();
}

/** Golaam's page in the window, with a fresh one-time code (a crashed or reloaded page has none left). */
async function loadPage() {
  if (!win || win.isDestroyed() || !golaamServer) return;
  // A failed load is did-fail-load's (below); here it is only not left unhandled.
  await win.loadURL(await pageAddress(new URL(golaamServer.url), golaamServer)).catch(() => {});
}

/**
 * Break-it APP2: Golaam's page closed (its renderer gone) or failed to load. It loads again by itself, a
 * second later; the third time in two minutes the box says so (rules.pageWords): Try again, Open the log, Quit.
 */
const pageStrikes = rules.createStrikes({ windowMs: 120_000 });
let askingAboutPage = false;
function pageTrouble(what) {
  appLog(`Golaam's page ${what}`);
  if (quitting || !win || win.isDestroyed() || askingAboutPage) return;
  // Golaam itself is being started again: its page follows it then (watchGolaam), never counted here.
  if (restarting) return;
  if (pageStrikes.add() < rules.PAGE_TRIES) {
    setTimeout(() => void loadPage(), 1_000);
    return;
  }
  askingAboutPage = true;
  void askAgain(rules.pageWords({ logs: LOGS })).then(again => {
    askingAboutPage = false;
    if (!again) return;
    pageStrikes.reset();
    void loadPage();
  });
}

/**
 * Golaam's page with a one-time code, never its key (routes/open-codes.mjs, security L2): one road for every
 * opener. The key only if Golaam gave no code (a Golaam started before codes existed).
 */
async function pageAddress(golaam, server) {
  const start = new URL('/', golaam);
  const code = await fetch(new URL('/api/open-code', server.url), {
    method: 'POST',
    headers: { 'x-golaam-token': server.token, 'content-type': 'application/json' },
    body: '{}',
    signal: AbortSignal.timeout(5_000),
  }).then(r => (r.ok ? r.json() : {}), () => ({})).then(answer => answer?.code);
  if (typeof code === 'string' && code) start.searchParams.set('code', code);
  else start.searchParams.set('token', server.token);
  return start.href;
}

/**
 * The first start: the sign-ins of Golaam's browser before the app carried in once, behind (the user's
 * choice, 2026-11-04: "Bring them over"; golaamBrowser.ts carryIntoApp). A site that did not come over
 * stays in Settings › Browser's "Sign in again".
 */
function carrySignIns(server) {
  if (fs.existsSync(path.join(BROWSER_DIR, 'app-carried.json'))) return;
  void fetch(new URL('/api/browser/carry-into-app', server.url), {
    method: 'POST',
    headers: { 'x-golaam-token': server.token },
    signal: AbortSignal.timeout(420_000),
  }).catch(() => { /* tried again at the next start */ });
}

// ---------- the tray, or the menu bar on a Mac (board 8a, 8b; decision 0003; its words: tray.cjs) ----------
// No new setting: it shows while the app runs, and Start with the computer IS Settings › Background's
// "With the computer" (POST /api/activity/runmode, the page's own door). Left-click opens Golaam (Windows,
// Linux); a Mac shows the menu, as its menu bar does.
const ORB = path.join(REPO, 'golaam', 'web-ui', 'public', 'golaam-orb.png');
const TOLD_FILE = path.join(HOME, 'app', 'told.json');
let tray = null;
let golaamServer = null;
let quitting = false;
let lastSeen = { summary: [], unseen: false, needsYou: 0 };

/** Settings › Background › Golaam runs, read where Golaam keeps it (activity/runner.ts getActivitySettings). */
function runMode() {
  try { return JSON.parse(fs.readFileSync(path.join(HOME, 'activity', 'settings.json'), 'utf8')).runMode === 'computer' ? 'computer' : 'open'; } catch { return 'open'; }
}

function showWindow(where) {
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
  if (where) win.webContents.send('golaam:open', where);
}

function orbIcon(dot) {
  const size = process.platform === 'darwin' ? 18 : 32;
  const image = nativeImage.createFromPath(ORB).resize({ width: size, height: size, quality: 'best' });
  if (!dot || image.isEmpty()) return image;
  return nativeImage.createFromBitmap(paintDot(image.toBitmap(), size), { width: size, height: size });
}

function trayItems() {
  return Menu.buildFromTemplate(trayMenu({ ...lastSeen, withComputer: runMode() === 'computer' }).map(item => {
    const { action, ...rest } = item;
    return action ? { ...rest, click: menuItem => void act(action, menuItem) } : rest;
  }));
}

async function act(action, menuItem) {
  if (action === 'open') showWindow();
  else if (action === 'chat') showWindow('golaam');
  else if (action === 'activity') showWindow('activity');
  else if (action === 'quit') { quitting = true; app.quit(); }
  else if (action === 'with-computer' && golaamServer) {
    await fetch(new URL('/api/activity/runmode', golaamServer.url), {
      method: 'POST',
      headers: { 'x-golaam-token': golaamServer.token, 'content-type': 'application/json' },
      body: JSON.stringify({ runMode: menuItem.checked ? 'computer' : 'open' }),
      signal: AbortSignal.timeout(15_000),
    }).catch(() => {});
    void refreshTray();
  }
}

/** What Golaam is doing, in the activity pill's own words (activity.mjs summaryParts), and the orb's dot. */
async function refreshTray() {
  if (!tray || !golaamServer) return;
  try {
    const today = await fetch(new URL('/api/activity', golaamServer.url), { headers: { 'x-golaam-token': golaamServer.token }, signal: AbortSignal.timeout(15_000) }).then(r => r.json());
    if (today?.counts) {
      const { summaryParts } = await import(pathToFileURL(path.join(REPO, 'golaam', 'web-ui', 'public', 'sections', 'activity.mjs')).href);
      lastSeen = { summary: summaryParts(today).map(part => part.text), unseen: (today.notices ?? []).some(n => !n.seen), needsYou: today.counts.needsYou ?? 0 };
    }
  } catch { /* it keeps what it last knew */ }
  if (!tray || tray.isDestroyed()) return;
  tray.setImage(orbIcon(needsDot(lastSeen)));
  tray.setToolTip(lastSeen.summary.length ? `Golaam · ${lastSeen.summary.join(' · ')}` : 'Golaam');
  if (process.platform === 'darwin') tray.setContextMenu(trayItems());
}

function startTray(server) {
  golaamServer = server;
  tray = new Tray(orbIcon(false));
  tray.setToolTip('Golaam');
  if (process.platform === 'darwin') tray.setContextMenu(trayItems());
  else {
    tray.on('click', () => showWindow());
    tray.on('right-click', () => tray.popUpContextMenu(trayItems()));
  }
  void refreshTray().then(tellNew);
  setInterval(() => void refreshTray().then(tellNew), 30_000).unref();
}

// ---------- notifications: the phone's road (activity/tell.ts, decision 0003 point 3; board 8a) ----------
// What the phone gets (a yes waiting, what was noticed, work that ended), in a notification's words, each
// told once by the app's own record. Only when the window is not in front: there the page shows it. A
// notification never answers: a click opens its place (the card in Activity, Golaam's chat).
const MOST_AT_ONCE = 3;
const showing = new Set();

function notify({ title, body, open }) {
  const note = new Notification({ title, body, icon: ORB });
  showing.add(note);
  note.on('click', () => { showing.delete(note); showWindow(open); });
  note.on('close', () => showing.delete(note));
  note.show();
  noteShown();
}

async function tellNew() {
  if (!golaamServer || !Notification.isSupported()) return;
  const headers = { 'x-golaam-token': golaamServer.token };
  let items = [];
  try {
    items = (await fetch(new URL('/api/activity/tell?channel=app', golaamServer.url), { headers, signal: AbortSignal.timeout(15_000) }).then(r => r.json())).items ?? [];
  } catch { return; }
  if (!items.length) return;
  if (!(win && win.isVisible() && win.isFocused())) {
    for (const item of items.slice(0, MOST_AT_ONCE)) notify(item);
    const more = items.length - MOST_AT_ONCE;
    if (more > 0) notify({ title: `And ${more} more`, body: 'In Golaam’s Activity.', open: 'activity' });
  }
  await fetch(new URL('/api/activity/told', golaamServer.url), {
    method: 'POST',
    headers: { ...headers, 'content-type': 'application/json' },
    body: JSON.stringify({ channel: 'app', items: items.map(({ kind, id }) => ({ kind, id })) }),
    signal: AbortSignal.timeout(15_000),
  }).catch(() => {});
}

/** Once, the first time the window closes into the tray (board 8a): where Golaam went, and where to change it. */
function tellOnceInTray() {
  let told = {};
  try { told = JSON.parse(fs.readFileSync(TOLD_FILE, 'utf8')); } catch { /* never told */ }
  if (told.tray || !Notification.isSupported()) return;
  const place = process.platform === 'darwin' ? 'menu bar' : 'tray';
  const note = new Notification({ title: `Golaam keeps going in the ${place}`, body: 'You chose "With the computer". Change it in Settings › Background.', icon: ORB, silent: true });
  note.on('click', () => showWindow('settings:background'));
  note.show();
  noteShown();
  try { fs.mkdirSync(path.dirname(TOLD_FILE), { recursive: true }); fs.writeFileSync(TOLD_FILE, JSON.stringify({ ...told, tray: new Date().toISOString() })); } catch { /* told again next time */ }
}

app.on('second-instance', () => showWindow());
app.on('activate', () => showWindow());
app.on('before-quit', () => { quitting = true; tray?.destroy(); tray = null; });
app.on('window-all-closed', () => app.quit());
app.on('will-quit', forget);
process.on('exit', forget);
