// The app's break-it cases (MERGED.md, "The app": APP1-APP7), measured on the real main.cjs in a real Electron,
// on the system it runs on (Linux under Xvfb, a Mac through golaam-app-mac.yml; not Windows: the stand-in
// server is started through a shell script). Each case is a fresh app on a throwaway home and a throwaway
// HOME (so the system's Downloads folder is a throwaway too), with a stand-in Golaam (fake-golaam.cjs, started
// by the app itself through GOLAAM_BUN) and stand-in websites on 127.0.0.1. No network, no real Golaam, none
// of the person's files. Every box the app would show is answered here and noted (Electron's dialog module);
// a notification is noted, never shown; nothing is opened on the computer (shell).
//   electron golaam/app/checks/break-it-probe.cjs [case ...]      (Linux as root: add --no-sandbox)
// Prints one JSON line per check and ends 1 if any failed. TRAP: keep TMPDIR short: Electron aborts (SIGTRAP)
// when its lock socket path, made in TMPDIR, is over Unix's 108 letters.
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const CASES = ['no-program', 'ends-at-once', 'page-crash', 'page-keeps-crashing', 'page-load-fails', 'server-killed', 'server-stopped', 'server-restarted', 'early-download', 'tab-crash', 'tab-keeps-crashing', 'popups', 'popup-on-click', 'http-login'];

// ---------- the runner: each case in an app of its own ----------
if (!process.env.GN_PROBE_CASE) {
  const { app } = require('electron');
  const wanted = process.argv.slice(2).filter(a => !a.startsWith('-') && !a.endsWith('.cjs'));
  const flags = process.argv.slice(1).filter(a => a.startsWith('--'));
  const cases = wanted.length ? wanted : CASES;
  let failed = 0;
  (async () => {
    for (const name of cases) {
      const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'gn-break-probe-'));
      const lines = await new Promise(resolve => {
        const child = spawn(process.execPath, [__filename, ...flags], {
          env: { ...process.env, GN_PROBE_CASE: name, GN_PROBE_TMP: tmp, HOME: path.join(tmp, 'user'), ELECTRON_RUN_AS_NODE: '' },
          stdio: ['ignore', 'pipe', 'pipe'],
        });
        let out = '';
        child.stdout.on('data', d => { out += d; });
        child.stderr.on('data', () => {});
        const timer = setTimeout(() => child.kill('SIGKILL'), 90_000);
        child.on('exit', code => {
          clearTimeout(timer);
          const reports = out.split('\n').filter(l => l.startsWith('{"check"'));
          if (!reports.length) reports.push(JSON.stringify({ check: `${name}: the case ran`, ok: false, exit: code }));
          resolve(reports);
        });
      });
      for (const line of lines) { console.log(line); if (!JSON.parse(line).ok) failed++; }
      // The stand-in Golaam a case left running (the app starts it detached), then the throwaway folder.
      for (const pid of fs.readFileSync(path.join(tmp, 'home', 'fake-starts'), 'utf8').split('\n').filter(Boolean).map(Number)) {
        try { process.kill(pid, 'SIGKILL'); } catch { /* ended */ }
      }
      fs.rmSync(tmp, { recursive: true, force: true });
    }
    app.exit(failed ? 1 : 0);
  })().catch(error => { console.log(JSON.stringify({ check: 'the probe ran', ok: false, error: String(error?.stack ?? error) })); app.exit(1); });
  return;
}

// ---------- one case: the app itself, watched from inside its own main process ----------
const electron = require('electron');
const { app, BrowserWindow, Notification, dialog, shell, webContents: allContents } = electron;
const http = require('node:http');

const CASE = process.env.GN_PROBE_CASE;
const TMP = process.env.GN_PROBE_TMP;
const HOME = path.join(TMP, 'home');
const GOLAAM_DOWNLOADS = path.join(TMP, 'golaam-downloads');
fs.mkdirSync(HOME, { recursive: true });
fs.mkdirSync(path.join(TMP, 'user'), { recursive: true });
fs.writeFileSync(path.join(HOME, 'fake-starts'), '');

// The stand-in Golaam, started by the app as it starts bun: a script that runs fake-golaam.cjs.
const bun = path.join(TMP, 'bun');
fs.writeFileSync(bun, `#!/bin/sh\nELECTRON_RUN_AS_NODE=1 exec "${process.execPath}" "${path.join(__dirname, 'fake-golaam.cjs')}"\n`, { mode: 0o755 });
process.env.GOLAAM_NEXT_HOME = HOME;
process.env.GOLAAM_BUN = CASE === 'no-program' ? path.join(TMP, 'no-such-program') : bun;
process.env.GN_FAKE = CASE === 'ends-at-once' ? 'exit' : 'ok';
process.env.GN_FAKE_DOWNLOADS = GOLAAM_DOWNLOADS;
if (CASE === 'page-load-fails') process.env.GN_FAKE_PAGE_FAILS = '2';

let failedHere = 0;
const report = (check, ok, facts = {}) => { if (!ok) failedHere++; console.log(JSON.stringify({ check: `${CASE}: ${check}`, ok: Boolean(ok), platform: process.platform, ...facts })); };
const wait = ms => new Promise(r => setTimeout(r, ms));
/** A question to a page, answered within a second or not at all (a page mid-reload never answers: measured). */
const ask = (contents, code, otherwise = null) => Promise.race([contents.executeJavaScript(code, true).catch(() => otherwise), wait(1_000).then(() => otherwise)]);
async function until(test, ms, step = 200) {
  const end = Date.now() + ms;
  for (;;) {
    const value = await test();
    if (value || Date.now() > end) return value;
    await wait(step);
  }
}

// What the app shows, answered and noted: its boxes, Electron's own error box, notifications, what it opens.
const seen = { errorBoxes: [], boxes: [], notes: [], opened: [] };
/** How each box is answered: a function of the box (the label of the button to press), case by case. */
let answer = () => /quit/i;
dialog.showErrorBox = (title, content) => { seen.errorBoxes.push({ title, content: String(content).split('\n').slice(0, 2).join(' | ') }); };
const box = (...args) => {
  const options = args.find(a => a && typeof a === 'object' && Array.isArray(a.buttons)) ?? args.find(a => a && typeof a === 'object' && !a.webContents) ?? {};
  const shown = { message: options.message, detail: options.detail, buttons: options.buttons ?? [], at: Date.now() };
  seen.boxes.push(shown);
  const label = answer(shown);
  const index = Math.max(0, shown.buttons.findIndex(b => label.test(b)));
  return { response: index, checkboxChecked: false };
};
dialog.showMessageBox = async (...args) => box(...args);
dialog.showMessageBoxSync = (...args) => box(...args).response;
Notification.prototype.show = function () { seen.notes.push({ title: this.title, body: this.body }); };
// Noted, never shown: so "supported" even where the system has none (Linux without a desktop session; whether
// a real one starts is platform-probe.cjs's).
Notification.isSupported = () => true;
for (const name of ['openPath', 'showItemInFolder', 'openExternal']) {
  shell[name] = async target => { seen.opened.push({ how: name, target }); return ''; };
}

// Stand-in websites, another origin than Golaam's.
const site = http.createServer((req, res) => {
  const html = body => { res.writeHead(200, { 'content-type': 'text/html' }); res.end(`<!doctype html><body>${body}</body>`); };
  if (req.url === '/page') return html('<h1 id="site">a website</h1>');
  if (req.url === '/popups') return html('<p>pop-ups</p><script>for (let i = 0; i < 30; i++) window.open("/page?" + i);</script>');
  if (req.url === '/button') return html('<button id="b" style="position:fixed;left:0;top:0;width:600px;height:400px">open</button><script>b.onclick = () => window.open("/page?clicked")</script>');
  if (req.url === '/file') { res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-disposition': 'attachment; filename="report.pdf"' }); res.end('%PDF-1.4 a stand-in'); return; }
  if (req.url === '/auth') { res.writeHead(401, { 'www-authenticate': 'Basic realm="intranet"' }); res.end(); return; }
  res.writeHead(404); res.end();
});

const serverFile = () => { try { return JSON.parse(fs.readFileSync(path.join(HOME, 'web-server.json'), 'utf8')); } catch { return null; } };
const starts = () => fs.readFileSync(path.join(HOME, 'fake-starts'), 'utf8').split('\n').filter(Boolean).length;
/** Golaam's window, once it shows Golaam's page (the stand-in's heading). */
async function golaamWindow(ms = 20_000) {
  return until(async () => {
    for (const w of BrowserWindow.getAllWindows()) {
      if (w.isDestroyed() || w.webContents.isCrashed() || !/^Golaam/.test(w.getTitle())) continue;
      const shows = await ask(w.webContents, 'Boolean(document.getElementById("golaam"))', false);
      if (shows) return w;
    }
    return null;
  }, ms);
}
const door = async (method, where, body) => {
  const info = JSON.parse(fs.readFileSync(path.join(HOME, 'browser', 'app.json'), 'utf8'));
  const res = await fetch(`http://127.0.0.1:${info.door}${where}`, { method, headers: { 'x-golaam-app': info.secret, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  return res.json();
};
const views = async () => (await door('GET', '/views')).views;
const tabContents = url => allContents.getAllWebContents().find(w => !w.isDestroyed() && w.getURL().startsWith(url));

let finished = false;
function finish() {
  if (finished) return;
  finished = true;
  app.exit(failedHere ? 1 : 0);
}
// A case that ends with the app quitting reports in its box's answer; whatever happens, it ends in time.
setTimeout(() => { report('ended in time', false, { seen }); finish(); }, 75_000).unref();

const RUN = {
  // APP1: Golaam's program is missing. No Electron error box; a box in plain words that names the log;
  // Try again tries again; Open the log opens it; Quit ends the app.
  async 'no-program'() {
    let asked = 0;
    answer = () => (++asked === 1 ? /try again/i : asked === 2 ? /log/i : /quit/i);
    app.on('will-quit', () => {
      report("no Electron 'A JavaScript error' box", seen.errorBoxes.length === 0, { errorBoxes: seen.errorBoxes });
      report('a box in plain words, naming where the log is', seen.boxes.length > 0 && seen.boxes.every(b => b.detail?.includes(path.join(HOME, 'logs'))), { boxes: seen.boxes });
      report('Try again tries again (a second box)', seen.boxes.length >= 2, {});
      report('the log is opened from the box', seen.opened.some(o => o.target.startsWith(path.join(HOME, 'logs'))), { opened: seen.opened });
      report('Quit ends the app', true, {});
      finish();
    });
    await wait(20_000);
    report('Quit ends the app', false, { seen });
    finish();
  },

  // APP1: Golaam's program starts and ends at once (a broken install): said within seconds, not after 90.
  async 'ends-at-once'() {
    const started = Date.now();
    app.on('will-quit', () => {
      const first = seen.boxes[0];
      report('said within 10 s', first && first.at - started < 10_000, { box: first, seconds: first ? (first.at - started) / 1000 : null });
      report("no Electron 'A JavaScript error' box", seen.errorBoxes.length === 0, { errorBoxes: seen.errorBoxes });
      finish();
    });
    await wait(12_000);
    report('said within 10 s', false, { seen });
    finish();
  },

  // APP2: Golaam's page crashes: it comes back by itself.
  async 'page-crash'() {
    const win = await golaamWindow();
    if (!win) return report("Golaam's page opened", false, { seen });
    win.webContents.forcefullyCrashRenderer();
    await wait(500);
    const back = await golaamWindow(15_000);
    report("Golaam's page came back by itself", Boolean(back) && !back.webContents.isCrashed(), { boxes: seen.boxes });
    report('no box for one crash', seen.boxes.length === 0, { boxes: seen.boxes });
  },

  // APP2: Golaam's page crashes again and again: the third time in a while, a box says so; Quit ends the app.
  async 'page-keeps-crashing'() {
    app.on('will-quit', () => {
      const said = seen.boxes.find(b => /page could not open/.test(b.message));
      report('the third crash is said in a box, naming the log', said && said.detail.includes(path.join(HOME, 'logs')), { boxes: seen.boxes });
      report('the first two are reloaded without a box', seen.boxes.length === 1, {});
      finish();
    });
    for (let i = 0; i < 3; i++) {
      const win = await golaamWindow(15_000);
      if (!win) return report(`Golaam's page came back (${i})`, false, { boxes: seen.boxes });
      win.webContents.forcefullyCrashRenderer();
      await wait(500);
    }
    await wait(5_000);
    report('the third crash is said in a box', false, { boxes: seen.boxes });
    finish();
  },

  // APP2: Golaam's page fails to load (twice): the app tries again and it loads.
  async 'page-load-fails'() {
    const win = await golaamWindow(25_000);
    report("Golaam's page loaded after failing twice", Boolean(win), { boxes: seen.boxes, url: BrowserWindow.getAllWindows().map(w => w.webContents.getURL()) });
  },

  // APP3: Golaam's server is killed while the app is open: the app starts it again and its page follows.
  async 'server-killed'() {
    const win = await golaamWindow();
    const before = serverFile();
    if (!win || !before) return report("Golaam's page opened", false, { seen });
    process.kill(before.pid, 'SIGKILL');
    const again = await until(() => { const now = serverFile(); return starts() >= 2 && now && now.pid !== before.pid ? now : null; }, 30_000);
    report('Golaam started again', Boolean(again), { starts: starts() });
    const back = again && await until(async () => {
      const w = await golaamWindow(500);
      return w && new URL(w.webContents.getURL()).origin === new URL(again.url).origin ? w : null;
    }, 20_000);
    report('the page follows the new Golaam', Boolean(back), { url: win.isDestroyed() ? null : win.webContents.getURL(), now: again?.url });
    report('no box', seen.boxes.length === 0, { boxes: seen.boxes });
  },

  // APP3: Golaam stopped on purpose (golaam-next stop: its file goes): the app closes too (the user's choice).
  async 'server-stopped'() {
    const win = await golaamWindow();
    const before = serverFile();
    if (!win || !before) return report("Golaam's page opened", false, { seen });
    const stoppedAt = Date.now();
    app.on('will-quit', () => {
      const seconds = (Date.now() - stoppedAt) / 1000;
      report('the app closes too, after a while for a restart', seconds >= 15 && seconds < 35, { seconds });
      report('Golaam is not started again', starts() === 1, { starts: starts() });
      report('no box', seen.boxes.length === 0, { boxes: seen.boxes });
      finish();
    });
    process.kill(before.pid, 'SIGTERM');
    await wait(40_000);
    report('the app closes too, after a while for a restart', false, { starts: starts() });
    finish();
  },

  // APP3: golaam-next restart (stopped, then a new Golaam): the app follows the new one and stays.
  async 'server-restarted'() {
    const win = await golaamWindow();
    const before = serverFile();
    if (!win || !before) return report("Golaam's page opened", false, { seen });
    process.kill(before.pid, 'SIGTERM');
    await wait(4_000);
    spawn(path.join(TMP, 'bun'), [], { env: process.env, detached: true, stdio: 'ignore' }).unref();
    const again = await until(() => { const now = serverFile(); return now && now.pid !== before.pid ? now : null; }, 10_000);
    const back = again && await until(async () => {
      const w = await golaamWindow(500);
      return w && new URL(w.webContents.getURL()).origin === new URL(again.url).origin ? w : null;
    }, 15_000);
    report('the page follows the new Golaam', Boolean(back), { now: again?.url });
    await wait(20_000);
    report('the app stays open', BrowserWindow.getAllWindows().some(w => !w.isDestroyed()), {});
    report('the app started no Golaam of its own', starts() === 2, { starts: starts() });
  },

  // APP7: a website download before Golaam has told the app its folder: Golaam's folder, said once it lands.
  async 'early-download'() {
    if (!await golaamWindow()) return report("Golaam's page opened", false, { seen });
    await door('POST', '/tabs', { url: `${SITE}/file` });
    const landed = await until(() => fs.existsSync(path.join(GOLAAM_DOWNLOADS, 'report.pdf')), 10_000);
    report("it landed in Golaam's downloads folder", landed, { golaam: fs.existsSync(GOLAAM_DOWNLOADS) ? fs.readdirSync(GOLAAM_DOWNLOADS) : null, system: fs.existsSync(path.join(TMP, 'user', 'Downloads')) ? fs.readdirSync(path.join(TMP, 'user', 'Downloads')) : null });
    const said = await until(() => seen.notes.find(n => /report\.pdf/.test(`${n.title} ${n.body}`)), 5_000);
    report('it is said where it went', Boolean(said), { notes: seen.notes });
    report('no box', seen.boxes.length === 0, { boxes: seen.boxes });
  },

  // APP4: a website's tab crashes: never a dead tab in the list (reloaded, or gone from it).
  async 'tab-crash'() {
    if (!await golaamWindow()) return report("Golaam's page opened", false, { seen });
    const { targetId } = await door('POST', '/tabs', { url: `${SITE}/page` });
    const tab = await until(() => tabContents(`${SITE}/page`), 5_000);
    if (!tab) return report('the tab opened', false, {});
    tab.forcefullyCrashRenderer();
    await wait(4_000);
    const listed = (await views()).includes(targetId);
    const alive = !tab.isDestroyed() && !tab.isCrashed() && await ask(tab, 'Boolean(document.getElementById("site"))', false);
    report('the crashed tab is reloaded or gone from the list', !listed || alive, { listed, crashed: tab.isDestroyed() ? 'closed' : tab.isCrashed() });
  },

  // APP4: a tab that crashes again right after its reload is closed: gone from the list.
  async 'tab-keeps-crashing'() {
    if (!await golaamWindow()) return report("Golaam's page opened", false, { seen });
    const { targetId } = await door('POST', '/tabs', { url: `${SITE}/page` });
    const tab = await until(() => tabContents(`${SITE}/page`), 5_000);
    if (!tab) return report('the tab opened', false, {});
    tab.forcefullyCrashRenderer();
    await until(() => !tab.isCrashed() && ask(tab, 'Boolean(document.getElementById("site"))', false), 5_000);
    report('the first crash: loaded again, still listed, same id', (await views()).includes(targetId) && !tab.isCrashed(), {});
    tab.forcefullyCrashRenderer();
    const gone = await until(async () => !(await views()).includes(targetId), 5_000);
    report('the second: closed, gone from the list', gone, { views: await views() });
  },

  // APP5: a website opens 30 windows with no click: none open.
  async popups() {
    if (!await golaamWindow()) return report("Golaam's page opened", false, { seen });
    await door('POST', '/tabs', { url: `${SITE}/popups` });
    await wait(3_000);
    const count = (await views()).length;
    report('no tab opened without a click', count === 1, { tabs: count });
  },

  // APP5, the other side: a click (sent as Golaam's Browser tool sends one, over DevTools) still opens its window.
  async 'popup-on-click'() {
    if (!await golaamWindow()) return report("Golaam's page opened", false, { seen });
    await door('POST', '/tabs', { url: `${SITE}/button` });
    const tab = await until(() => tabContents(`${SITE}/button`), 5_000);
    await until(() => ask(tab, 'document.readyState === "complete"', false), 5_000);
    tab.debugger.attach('1.3');
    for (const type of ['mousePressed', 'mouseReleased']) await tab.debugger.sendCommand('Input.dispatchMouseEvent', { type, x: 100, y: 100, button: 'left', clickCount: 1 });
    tab.debugger.detach();
    const opened = await until(async () => (await views()).length === 2, 5_000);
    report("a click's window opens as a tab", opened, { tabs: (await views()).length });
  },

  // APP6: a site asks for a login box: a plain answer in the tab, never a blank page.
  async 'http-login'() {
    if (!await golaamWindow()) return report("Golaam's page opened", false, { seen });
    await door('POST', '/tabs', { url: `${SITE}/auth` });
    const tab = await until(() => tabContents(`${SITE}/auth`), 5_000);
    const text = await until(async () => (tab ? await ask(tab, 'document.body ? document.body.innerText.trim() : ""', '') : ''), 8_000);
    report('the tab says something, not a blank page', Boolean(text), { text: String(text).slice(0, 300) });
    report('the tab keeps the site address', tab && tab.getURL().startsWith(`${SITE}/auth`), { url: tab?.getURL() });
    report('no box', seen.boxes.length === 0, { boxes: seen.boxes });
  },
};

let SITE = '';
app.whenReady().then(async () => {
  await new Promise(r => site.listen(0, '127.0.0.1', r));
  SITE = `http://127.0.0.1:${site.address().port}`;
});
// The app itself: its whenReady runs after the one above, so the websites are up first.
require('../main.cjs');
app.whenReady().then(async () => {
  try {
    await RUN[CASE]();
  } catch (error) {
    report('the case ran', false, { error: String(error?.stack ?? error).slice(0, 800) });
  }
  // A case that ends with the app quitting finishes in its will-quit.
  if (!['no-program', 'ends-at-once', 'page-keeps-crashing', 'server-stopped'].includes(CASE)) finish();
});
