// What a page may use in the Golaam app, measured in a real Electron on the system it runs on (security
// review H3; run by .github/workflows/golaam-mac.yml on a real Mac, and by hand anywhere):
//   two pages on this computer, each its own origin: one stands for Golaam's own page, one for a website
//   in the app's browser. Each session is guarded exactly as main.cjs guards its two (rules.guardPermissions),
//   then each page asks for the microphone, the camera, the location and notifications, and reads what
//   the browser says it may use (navigator.permissions, the check handler's answer).
//   A website gets none of them; Golaam's page gets the microphone (dictation), nothing else.
// Chromium's fake microphone and camera stand in for real ones, so the answer is the app's rules, not
// whether the computer has a microphone. Prints one JSON line per check and ends 1 if any failed.
// Electron's data goes in a new folder in the system's temp, never the user's own (Electron writes there
// until it has quit, so it is left for the system to clear; the workflow points TMPDIR at the runner's
// scratch folder). Needs only Electron, not Golaam.
//   electron golaam/app/checks/permissions-probe.cjs
const { app, BrowserWindow, session } = require('electron');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const rules = require('../rules.cjs');

app.commandLine.appendSwitch('use-fake-device-for-media-stream');
const data = fs.mkdtempSync(path.join(os.tmpdir(), 'gn-permissions-probe-'));
app.setPath('userData', data);
// Each page has a window of its own, closed after: Electron would quit when the last one closes.
app.on('window-all-closed', () => {});

let failed = 0;
const report = (name, ok, facts) => { if (!ok) failed++; console.log(JSON.stringify({ check: name, ok, platform: process.platform, ...facts })); };

// What the page asks, in the page.
const ASK = `(async () => {
  const media = async c => { try { const s = await navigator.mediaDevices.getUserMedia(c); s.getTracks().forEach(t => t.stop()); return 'granted'; } catch (e) { return e.name; } };
  const where = () => new Promise(r => navigator.geolocation.getCurrentPosition(() => r('granted'), e => r(e.code === 1 ? 'denied' : 'error ' + e.code), { timeout: 8000 }));
  const may = async name => { try { return (await navigator.permissions.query({ name })).state; } catch (e) { return 'error ' + e.name; } };
  return {
    microphone: await media({ audio: true }),
    camera: await media({ video: true }),
    location: await where(),
    notifications: await Notification.requestPermission(),
    mayMicrophone: await may('microphone'),
    mayCamera: await may('camera'),
  };
})()`;

function serve() {
  return new Promise(resolve => {
    const server = http.createServer((_req, res) => { res.setHeader('Content-Type', 'text/html'); res.end('<!doctype html><title>probe</title><body>probe</body>'); });
    server.listen(0, '127.0.0.1', () => resolve({ server, origin: `http://127.0.0.1:${server.address().port}` }));
  });
}

async function asked(ses, origin) {
  const win = new BrowserWindow({ show: false, webPreferences: { session: ses, sandbox: true } });
  try {
    await win.loadURL(`${origin}/`);
    return await win.webContents.executeJavaScript(ASK, true);
  } finally {
    win.destroy();
  }
}

app.whenReady().then(async () => {
  const servers = [];
  try {
    const golaam = await serve();
    const site = await serve();
    servers.push(golaam.server, site.server);
    // As main.cjs: Golaam's page on the default session, websites on the browser's own.
    const browserSession = session.fromPartition('gn-permissions-probe');
    rules.guardPermissions(browserSession, golaam.origin);
    rules.guardPermissions(session.defaultSession, golaam.origin);

    const fromSite = await asked(browserSession, site.origin);
    report('a website: no microphone', fromSite.microphone === 'NotAllowedError' && fromSite.mayMicrophone === 'denied', fromSite);
    report('a website: no camera', fromSite.camera === 'NotAllowedError' && fromSite.mayCamera === 'denied', {});
    report('a website: no location', fromSite.location === 'denied', {});
    report('a website: no notifications', fromSite.notifications === 'denied', {});

    const fromGolaam = await asked(session.defaultSession, golaam.origin);
    report("Golaam's page: the microphone (dictation)", fromGolaam.microphone === 'granted' && fromGolaam.mayMicrophone === 'granted', fromGolaam);
    report("Golaam's page: no camera", fromGolaam.camera === 'NotAllowedError' && fromGolaam.mayCamera === 'denied', {});
    report("Golaam's page: no location", fromGolaam.location === 'denied', {});

    // The website, now on Golaam's own session: still a website (the origin decides, not the session).
    const siteOnDefault = await asked(session.defaultSession, site.origin);
    report("a website on Golaam's session: still no microphone", siteOnDefault.microphone === 'NotAllowedError', siteOnDefault);
  } catch (error) {
    report('the probe ran', false, { error: String(error?.stack ?? error).slice(0, 500) });
  }
  for (const server of servers) server.close();
  app.exit(failed ? 1 : 0);
});
