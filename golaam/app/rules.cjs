// The Golaam app's rules, apart from Electron so they are tested (rules.test.mjs): what its door accepts,
// where a download lands, what the browser calls itself, which tab is on the screen and how it is zoomed,
// and what the page may tell about its top bar. main.cjs does the rest.
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

/** Sites keep their desktop layout: narrower than this, the page is zoomed out (7d4b56a's rule). */
const DESKTOP_WIDTH = 1024;

/** The secret Golaam proves itself with at the door (app.json), compared in constant time. */
function sameSecret(given, secret) {
  const a = Buffer.from(String(given ?? ''));
  const b = Buffer.from(String(secret));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/** A new tab's address: a web address or a blank tab, never anything else (javascript:, file:, data:). */
function tabAddress(body) {
  const url = typeof body?.url === 'string' ? body.url : 'about:blank';
  return url === 'about:blank' || /^https?:\/\//i.test(url) ? url : null;
}

/** Where downloads go: a full path Golaam names (golaamBrowser.ts downloadsDir), or nothing. */
function downloadFolder(body) {
  const dir = body?.dir;
  return typeof dir === 'string' && path.isAbsolute(dir) ? dir : null;
}

/** The sites whose cookies are asked about: web addresses only, at most 20. */
function cookieAddresses(body) {
  return [].concat(body?.urls ?? []).filter(u => typeof u === 'string' && /^https?:\/\//i.test(u)).slice(0, 20);
}

/**
 * Which cookies a sign-out clears, as Playwright's clearCookies takes its domain: a name (a leading dot
 * either side), a pattern (its source and flags; only flags that change what matches, never g or y,
 * which would make it remember where it stopped), or none for all.
 */
function cookieMatcher(wanted) {
  if (wanted && typeof wanted === 'object') {
    const re = new RegExp(String(wanted.source), String(wanted.flags ?? '').replace(/[^imsu]/g, ''));
    return domain => re.test(domain);
  }
  if (typeof wanted === 'string') return domain => domain.replace(/^\./, '') === wanted.replace(/^\./, '');
  return () => true;
}

/**
 * A cookie carried from Golaam's browser before the app (Playwright's shape: name, value, domain, path,
 * expires, httpOnly, secure, sameSite) as Electron's cookies.set takes it; null if it is not one. A cookie
 * for its host alone (no leading dot) is set without a domain, so it stays its host's alone (as __Host-
 * cookies must); a session cookie (expires -1) stays one.
 */
function electronCookie(c) {
  if (!c || typeof c.name !== 'string' || typeof c.value !== 'string' || typeof c.domain !== 'string') return null;
  const host = c.domain.replace(/^\./, '');
  if (!host || !/^[a-z0-9.-]+$/i.test(host)) return null;
  const path = typeof c.path === 'string' && c.path.startsWith('/') ? c.path : '/';
  const sameSite = { Strict: 'strict', Lax: 'lax', None: 'no_restriction' }[c.sameSite] ?? 'unspecified';
  return {
    url: `http${c.secure ? 's' : ''}://${host}${path}`,
    name: c.name,
    value: c.value,
    ...(c.domain.startsWith('.') ? { domain: c.domain } : {}),
    path,
    secure: Boolean(c.secure),
    httpOnly: Boolean(c.httpOnly),
    ...(typeof c.expires === 'number' && c.expires > 0 ? { expirationDate: c.expires } : {}),
    sameSite,
  };
}

/**
 * A file's place in the folder: its own name made safe (never a path), "name (2).ext" beside one already
 * there. Read the same way on every system: \ as /, then the last part (measured: Windows' own reading
 * took "a:" for a drive and dropped it, where a Mac kept it).
 */
function freePath(dir, filename, exists = fs.existsSync) {
  const safe = path.posix.basename(String(filename || 'download').replace(/\\/g, '/')).replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').replace(/^\.+/, '') || 'download';
  const ext = path.extname(safe);
  const stem = safe.slice(0, safe.length - ext.length);
  let candidate = path.join(dir, safe);
  for (let n = 2; exists(candidate); n++) candidate = path.join(dir, `${stem} (${n})${ext}`);
  return candidate;
}

/** The browser says what it is, a Chromium, as Edge or Chrome say theirs: without the app's own words. */
function plainUserAgent(agent, appName) {
  const name = String(appName).replace(/[^\w.-]/g, '');
  return agent.replace(/ Electron\/\S+/i, '').replace(new RegExp(` ${name}/\\S+`, 'i'), '').replace(/\s{2,}/g, ' ').trim();
}

/** The panel's place on the page, as the page tells it: whole, on the screen, never absurd. */
function isRect(r) {
  return Boolean(r) && ['x', 'y', 'width', 'height'].every(k => Number.isFinite(r[k]) && r[k] >= 0 && r[k] < 20_000) && r.width >= 1 && r.height >= 1;
}

/** Whether a tab is the one on the screen: the tab Golaam is on (current.json), where the panel is, never a hidden one. */
function isShown(id, tab, { current, rect, window }) {
  return Boolean(window) && Boolean(rect) && !tab.hidden && Boolean(current) && id.toLowerCase().startsWith(current);
}

/** A shown page narrower than a desktop is zoomed out to keep the desktop layout. */
function zoomFor(width) {
  return width < DESKTOP_WIDTH ? width / DESKTOP_WIDTH : 1;
}

/**
 * What the page tells about its top bar ({height, symbol}), checked: the height whole and sensible, the
 * symbol a #rrggbb colour (else the one before). Null when nothing changes.
 */
function topbarFrom(bar, before) {
  const height = Math.round(Number(bar?.height));
  const symbol = typeof bar?.symbol === 'string' && /^#[0-9a-f]{6}$/i.test(bar.symbol) ? bar.symbol : before.symbol;
  if (!(height >= 24 && height <= 400) || (height === before.height && symbol === before.symbol)) return null;
  return { height, symbol };
}

/**
 * Golaam's own menu, in place of Electron's default (the keyboard audit, 2026-11-04: its Ctrl+R reloaded the
 * whole page, and there was no zoom). Its keys: editing (cut, copy, paste, undo, select all) and zoom,
 * which enlarges Golaam's page (`zoom`: in, out, reset; main.cjs does it). Never reload, the developer tools
 * or Electron's links. A Mac keeps its app and window menus, where its users look for them.
 */
function appMenu(platform) {
  const zoom = [
    { label: 'Bigger', accelerator: 'CommandOrControl+=', zoom: 'in' },
    { label: 'Bigger', accelerator: 'CommandOrControl+Plus', zoom: 'in', visible: false, acceleratorWorksWhenHidden: true },
    { label: 'Bigger', accelerator: 'CommandOrControl+numadd', zoom: 'in', visible: false, acceleratorWorksWhenHidden: true },
    { label: 'Smaller', accelerator: 'CommandOrControl+-', zoom: 'out' },
    { label: 'Smaller', accelerator: 'CommandOrControl+numsub', zoom: 'out', visible: false, acceleratorWorksWhenHidden: true },
    { label: 'Actual size', accelerator: 'CommandOrControl+0', zoom: 'reset' },
  ];
  const edit = { label: 'Edit', submenu: ['undo', 'redo', 'cut', 'copy', 'paste', 'selectAll'].map(role => ({ role })) };
  if (platform === 'darwin') return [{ role: 'appMenu' }, edit, { label: 'View', submenu: zoom }, { role: 'windowMenu' }];
  return [edit, { label: 'View', submenu: zoom }];
}

/**
 * A zoom key, from any of the app's views (Electron's before-input-event `input`): the menu hears its keys
 * only while Golaam's own page has the focus (measured: with the browser panel open, Ctrl+= did nothing).
 * Ctrl (Cmd on a Mac) with = or +, -, or 0; never with Alt.
 */
function zoomKey(input, platform = process.platform) {
  if (!input || input.type !== 'keyDown' || input.alt) return null;
  if (!(platform === 'darwin' ? input.meta : input.control)) return null;
  if (input.key === '=' || input.key === '+') return 'in';
  if (input.key === '-' || input.key === '_') return 'out';
  if (input.key === '0') return 'reset';
  return null;
}

/** The page's zoom, one step in or out (Chromium's levels, 0 is actual size), within what stays usable. */
function zoomStep(level, which) {
  if (which === 'reset') return 0;
  return Math.max(-3, Math.min(4, level + (which === 'in' ? 0.5 : -0.5)));
}

/** The panel's place as the page tells it (CSS pixels), in the window's own units at the page's zoom. */
function windowRect(rect, factor) {
  if (!rect) return null;
  const f = Number(factor) > 0 ? Number(factor) : 1;
  return { x: Math.round(rect.x * f), y: Math.round(rect.y * f), width: Math.round(rect.width * f), height: Math.round(rect.height * f) };
}

/**
 * Whether a page may use a permission (security review H3, 2026-11-05). With no handler Electron says
 * yes to every ask, so any website in the app's browser could turn on the camera or microphone, read the
 * location or the clipboard, with no prompt. A website: full screen (a video) and copying on a click,
 * which any browser allows without asking, and nothing else. Golaam's own page, by its exact origin:
 * the microphone for dictation (sound only, sections/dictation.mjs), copying, full screen.
 * `origin` may be a full address; `mediaTypes`: what a media ask wants (Electron's details.mediaTypes).
 */
const ANY_PAGE = new Set(['fullscreen', 'clipboard-sanitized-write']);
const GOLAAM_PAGE = new Set([...ANY_PAGE, 'media']);
function originOf(address) {
  try { const o = new URL(String(address)).origin; return o === 'null' ? '' : o; } catch { return ''; }
}
function permissionFor({ permission, origin, golaamOrigin, mediaTypes = [] } = {}) {
  if (ANY_PAGE.has(permission)) return true;
  const own = Boolean(golaamOrigin) && originOf(origin) === originOf(golaamOrigin);
  if (!own || !GOLAAM_PAGE.has(permission)) return false;
  if (permission === 'media') return (Array.isArray(mediaTypes) ? mediaTypes : []).every(type => type === 'audio');
  return true;
}

/**
 * Electron says yes to every permission a page asks for unless told otherwise: a website in the app's
 * browser could turn on the camera or microphone with no prompt. Every ask and every check on `ses` goes
 * to permissionFor (security review H3). main.cjs guards both of its sessions with it; checks/
 * permissions-probe.cjs measures it in a real Electron (on a Mac through golaam-mac.yml).
 */
function guardPermissions(ses, golaamOrigin) {
  // An origin, or a function giving the one now: Golaam started again may listen on another port (break-it APP3).
  const own = () => (typeof golaamOrigin === 'function' ? golaamOrigin() : golaamOrigin);
  ses.setPermissionRequestHandler((contents, permission, callback, details) => {
    callback(permissionFor({ permission, origin: details?.requestingUrl || contents?.getURL?.(), golaamOrigin: own(), mediaTypes: details?.mediaTypes }));
  });
  ses.setPermissionCheckHandler((contents, permission, requestingOrigin, details) => {
    const type = details?.mediaType;
    return permissionFor({ permission, origin: requestingOrigin || details?.requestingUrl, golaamOrigin: own(), mediaTypes: type && type !== 'unknown' ? [type] : [] });
  });
}

/**
 * The installer to run again, from the checkout, on this system: updateState.ts installerCommand's words
 * (rules.test.mjs holds them the same), so a Mac is never told install.cmd (break-it M15).
 */
function installerCommand(platform = process.platform) {
  return platform === 'win32' ? 'golaam\\install.cmd' : 'sh golaam/install.sh';
}

/** The same command with the checkout's real place on this computer, so it can be run from any folder. */
function installerAt(repo, platform = process.platform) {
  const tool = platform === 'win32' ? path.win32 : path.posix;
  const command = installerCommand(platform);
  return platform === 'win32' ? tool.join(repo, command) : `sh ${tool.join(repo, command.replace(/^sh /, ''))}`;
}

/**
 * Bun, the program Golaam's server runs on (break-it APP1): GOLAAM_BUN, else the first on PATH, else where
 * Bun installs itself (~/.bun/bin) and Homebrew's places. An app started from a Mac's Dock does not get the
 * terminal's PATH (MAP.md, J), so Bun installed the usual way would not be found there. Else plain "bun",
 * which then cannot start and is said so.
 */
function findBun({ env = process.env, platform = process.platform, home = '', exists = fs.existsSync } = {}) {
  if (env.GOLAAM_BUN) return env.GOLAAM_BUN;
  const tool = platform === 'win32' ? path.win32 : path.posix;
  const name = platform === 'win32' ? 'bun.exe' : 'bun';
  const onPath = String(env.PATH ?? env.Path ?? '').split(platform === 'win32' ? ';' : ':').filter(Boolean);
  const usual = [home && tool.join(home, '.bun', 'bin'), ...(platform === 'darwin' ? ['/opt/homebrew/bin', '/usr/local/bin'] : [])].filter(Boolean);
  for (const dir of [...onPath, ...usual]) {
    const candidate = tool.join(dir, name);
    if (exists(candidate)) return candidate;
  }
  return 'bun';
}

/** Whether a process still runs (a pid from web-server.json): EPERM is one that runs, as another user's. */
function pidAlive(pid, kill = process.kill) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try { kill(pid, 0); return true; } catch (error) { return error?.code === 'EPERM'; }
}

/**
 * The box when Golaam cannot start (break-it APP1; the user's words, 2026-11-05), in place of Electron's
 * own "A JavaScript error occurred in the main process". Why: 'missing' (Bun not found), 'ended' (it
 * stopped while starting), 'slow' (no answer in 90 s), 'keeps-stopping' (it stopped 3 times in a few
 * minutes). `installer`: installerAt's command; `logs`: the folder of Golaam's logs.
 */
const START_WHY = {
  // Every installer sets Bun up (step 9; until then they needed Bun first, measured by cloud session F).
  missing: installer => `Golaam needs Bun, the program it runs on, and it was not found on this computer. Run Golaam's installer again (${installer}): it sets Bun up. Then press Try again.`,
  ended: () => 'Golaam stopped while it was starting.',
  slow: () => 'Golaam took too long to start.',
  'keeps-stopping': () => 'Golaam stopped 3 times in a few minutes.',
};
const START_BUTTONS = ['Try again', 'Open the log', 'Quit'];
function startWords(reason, { installer, logs }) {
  const why = (START_WHY[reason] ?? START_WHY.ended)(installer);
  return { message: 'Golaam could not start', detail: `${why}\n\nWhat it said is in its log, in ${logs}.`, buttons: START_BUTTONS };
}

/**
 * Strikes within a time: add() notes one and says how many fell in the last `windowMs`, so a thing that
 * keeps failing is told apart from one that failed once (a page that crashes again right after its
 * reload, a server that keeps stopping). reset() after the person chose Try again.
 */
function createStrikes({ windowMs, now = Date.now } = {}) {
  let times = [];
  return {
    add() {
      const t = now();
      times = [...times.filter(at => t - at < windowMs), t];
      return times.length;
    },
    reset() { times = []; },
  };
}

/** How many times Golaam's page may close or fail to load in 2 minutes before the box (break-it APP2). */
const PAGE_TRIES = 3;
/** The box when Golaam's page keeps closing or failing to load (break-it APP2; the user's words). */
function pageWords({ logs }) {
  return { message: 'Golaam\'s page could not open', detail: `It closed or failed to load ${PAGE_TRIES} times in a row.\n\nWhat happened is in the app's log, in ${logs}.`, buttons: START_BUTTONS };
}

/** Whether a page's trouble is one to answer: it crashed (not closed on purpose); its own page failed to load (not a load stopped for another). */
function pageGone(details) {
  return Boolean(details) && details.reason !== 'clean-exit';
}
function loadFailed(errorCode, isMainFrame) {
  // -3 is ERR_ABORTED: a load stopped because another began, never a failure.
  return Boolean(isMainFrame) && errorCode !== -3;
}

/**
 * What became of the Golaam the app shows (break-it APP3), from web-server.json now (`file`) and the one it
 * knows (`known`): 'same' (it runs); 'moved' (another Golaam runs: golaam-next restart, or a start by hand:
 * follow it); 'crashed' (the file names a process that is gone: it did not stop on purpose, since a stop
 * removes the file, server.js stopGolaam: start it again); 'stopped' (no file: stopped on purpose).
 * A Golaam slow to answer is still 'same': only a process that is gone counts.
 */
function serverFate(file, known, alive = pidAlive) {
  if (!file || !Number.isInteger(file.pid)) return 'stopped';
  if (!alive(file.pid)) return 'crashed';
  return known && file.pid === known.pid && file.token === known.token ? 'same' : 'moved';
}
/** How often the app looks (ms), how long a stop on purpose waits for a new Golaam before the app closes too. */
const WATCH_MS = 3_000;
const STOPPED_GRACE_MS = 20_000;
/** Golaam started again this many times in 5 minutes: it keeps stopping, said in APP1's box. */
const RESTARTS = 3;

/**
 * The notification for a download that landed before Golaam named its folder (break-it APP7; the user's
 * words): its name, and its folder short (~ for the person's own folder, on every system).
 */
function downloadWords(file, home = '') {
  const tool = /^[a-z]:\\|\\\\/i.test(file) ? path.win32 : path.posix;
  const name = tool.basename(file);
  let folder = tool.dirname(file);
  const h = String(home || '');
  if (h && folder.toLowerCase().startsWith(h.toLowerCase()) && /^[\\/]?$/.test(folder.slice(h.length, h.length + 1))) folder = `~${folder.slice(h.length).replace(/\\/g, '/')}`;
  return { title: `Downloaded ${name}`, body: `Saved in ${folder}. Click to see it.` };
}

/** A website's tab that crashes this many times in a minute is closed, not loaded again (break-it APP4). */
const TAB_CRASHES = 2;

/**
 * Pop-ups (break-it APP5: a website opened 30 tabs with no click; Electron has no pop-up blocker). As a
 * browser does: a page may open a window only just after a person's click or key press in it (Chromium's
 * "user activation": 5 seconds), and one window per press. A click from Golaam's Browser tool or the live
 * panel arrives as input too (measured: Electron's input-event fires for DevTools clicks), so it counts.
 */
const POPUP_MS = 5_000;
const ACTIVATING = new Set(['mouseDown', 'mouseUp', 'keyDown', 'rawKeyDown', 'touchEnd', 'gestureTap']);
function createPopupGate({ now = Date.now, activeMs = POPUP_MS } = {}) {
  let pressed = 0;
  return {
    /** An input event's type (Electron's input-event): a press opens the gate for a while. */
    input(type) { if (ACTIVATING.has(type)) pressed = now(); },
    /** Whether a window may open now; one per press (the press is used up). */
    mayOpen() {
      if (!pressed || now() - pressed >= activeMs) return false;
      pressed = 0;
      return true;
    },
  };
}

/**
 * A site that asks for its own user name and password box (an HTTP sign-in, break-it APP6): Electron has no
 * such box, so the tab was blank. The note written in the tab instead, in the user's words: the person sees
 * it in the panel, and Golaam's Browser tool reads it. `address`: the site's.
 */
function loginWords(address) {
  return [
    "This site asks for a user name and password in a box of its own, which Golaam's browser cannot show yet.",
    `To sign in, open it in your own browser: ${address}`,
  ];
}

/**
 * The script that writes the note into the tab (run in a world of its own, apart from the site's scripts,
 * so it only draws): text only (never HTML from the site or its address), Golaam's tokens (DESIGN.md:
 * --bg, --text, --text-dim, --font-ui, --font-mono), dark and light.
 */
function loginNoteScript(address) {
  const [ask, open] = loginWords(address);
  return `(() => {
  const css = ':root{color-scheme:dark light}body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0e0f12;color:#e7e9ee;font:15px/1.5 "SF Pro Text","Segoe UI Variable Text","Segoe UI",system-ui,sans-serif}'
    + '.golaam-login{max-width:560px;padding:24px}.golaam-login p{margin:0 0 12px}.golaam-login-open{color:#9aa0ad}'
    + '.golaam-login-address{font-family:"JetBrains Mono","Cascadia Code",Consolas,monospace;font-size:13px;word-break:break-all;user-select:all}'
    // Light last, so it wins over the dark values above.
    + '@media (prefers-color-scheme: light){body{background:#faf9f6;color:#1f1f1f}.golaam-login-open{color:#6b6b6b}}';
  document.head?.replaceChildren();
  const style = document.createElement('style');
  style.textContent = css;
  (document.head || document.documentElement).append(style);
  const box = document.createElement('div');
  box.className = 'golaam-login';
  const first = document.createElement('p');
  first.textContent = ${JSON.stringify(ask)};
  const second = document.createElement('p');
  second.className = 'golaam-login-open';
  const [before] = ${JSON.stringify(open)}.split(${JSON.stringify(address)});
  second.append(before);
  const where = document.createElement('span');
  where.className = 'golaam-login-address';
  where.textContent = ${JSON.stringify(address)};
  second.append(where);
  box.append(first, second);
  if (!document.body) document.documentElement.append(document.createElement('body'));
  document.body.replaceChildren(box);
  return true;
})()`;
}

/**
 * The app's id on Windows (its notifications, its taskbar button, its Start entry). "Golaam.App" since
 * 2026-11-06: on the user's PC Windows had tied the first id, "Golaam", to electron.exe's name ("Electron")
 * and kept it; a new id starts clean.
 */
const APP_ID = 'Golaam.App';

/**
 * The fixed number Windows knows Golaam's notifications by (app.setToastActivatorCLSID). Electron makes a new
 * one at every start otherwise, and Golaam's Start entry must carry the same one (startEntryPlan).
 */
const TOAST_CLSID = '{9D1A364A-1748-4317-BD1C-1B80FD8BE3C8}';

/**
 * Golaam's Start entry, not Electron's (Windows, 2026-11-26; measured with a throwaway Electron). Electron's
 * program is no longer edited (brand.cjs), and whenever its notifications part is made Electron writes its own Start
 * entry (start-entry.cjs watches for it) named after the PROGRAM ("Electron.lnk"), which Start then lists. `links`: the Start folder's shortcuts
 * ({ file, target, appUserModelId, toastActivatorClsid }). Golaam's own entries (any other shortcut to this
 * program: the installer's "Golaam" or "Golaam Next") are GIVEN the app id and the number; Electron's, at this
 * program, is REMOVED, but only when Golaam has an entry of its own (else it is the one way back in from Start).
 * Another program's shortcuts are never touched.
 */
function startEntryPlan(links, execPath) {
  const same = target => typeof target === 'string' && target.replace(/\//g, '\\').toLowerCase() === execPath.replace(/\//g, '\\').toLowerCase();
  const mine = links.filter(l => same(l.target));
  const electrons = mine.filter(l => /(^|[\\/])electron\.lnk$/i.test(l.file));
  const ours = mine.filter(l => !electrons.includes(l));
  return {
    give: ours.filter(l => l.appUserModelId !== APP_ID || String(l.toastActivatorClsid ?? '').toUpperCase() !== TOAST_CLSID).map(l => l.file),
    remove: ours.length ? electrons.map(l => l.file) : [],
  };
}

/**
 * The window's own taskbar details on Windows (BrowserWindow.setAppDetails; step 9, seen on the user's PC,
 * 2026-11-06): the app's id ("Golaam", as app.setAppUserModelId), Golaam's orb, and how a pinned button starts
 * it again, named Golaam. Without them the button showed electron.exe's icon. The name Start shows comes from
 * Golaam's own Start entry (startEntryPlan).
 */
function taskbarDetails({ execPath, main, icon }) {
  return { appId: APP_ID, appIconPath: icon, appIconIndex: 0, relaunchCommand: `"${execPath}" "${main}"`, relaunchDisplayName: 'Golaam' };
}

/**
 * Settings › Look's theme as Electron's nativeTheme.themeSource (board "Titles, panel, theme", 2026-11-26):
 * "system", "dark" or "light"; anything else (a broken look.json, a page's odd message) is "system".
 * The window's buttons, its menus and the pages it shows follow it, on Windows and a Mac alike.
 */
function themeSourceFrom(value) {
  return value === 'dark' || value === 'light' ? value : 'system';
}

/** The theme Golaam's home keeps (<home>/look.json, routes/look.mjs), read when the app starts. */
function savedTheme(readFile) {
  try { return themeSourceFrom(JSON.parse(readFile())?.theme); } catch { return 'system'; }
}

/** Whether a notification can be shown. Every Windows this Electron runs on can; asked there, it writes its own Start entry (start-entry.cjs). */
function canTell(platform, isSupported) {
  return platform === 'win32' || isSupported();
}

module.exports = { APP_ID, TOAST_CLSID, startEntryPlan, canTell, taskbarDetails, loginWords, loginNoteScript, createPopupGate, POPUP_MS, TAB_CRASHES, downloadWords, serverFate, WATCH_MS, STOPPED_GRACE_MS, RESTARTS, createStrikes, PAGE_TRIES, pageWords, pageGone, loadFailed, installerCommand, installerAt, findBun, pidAlive, startWords, START_BUTTONS, permissionFor, guardPermissions, appMenu, zoomKey, zoomStep, windowRect, DESKTOP_WIDTH, sameSecret, tabAddress, downloadFolder, cookieAddresses, cookieMatcher, electronCookie, freePath, plainUserAgent, isRect, isShown, zoomFor, topbarFrom, themeSourceFrom, savedTheme };
