// What the Golaam app relies on from the system, measured on the system it runs on (decision 0003: the Mac
// is first-class; run by .github/workflows/golaam-app-mac.yml on a real Mac, and by hand anywhere):
//   1. the parking window (main.cjs parkingWindow): placed off the screen and kept there, its tab visible,
//      drawing (~60 frames a second), a picture taken; on a Mac also clear and letting the mouse through;
//   2. the window's own buttons: a Mac's traffic lights where the top bar asks, Windows' overlay set;
//   3. the tray (the menu bar on a Mac) and notifications can start.
// Prints one JSON line per check and ends 1 if any failed. Needs only Electron, not Golaam.
//   electron golaam/app/checks/platform-probe.cjs
const { app, BrowserWindow, Notification, Tray, WebContentsView, nativeImage } = require('electron');
const path = require('node:path');

// The app's own switches (main.cjs): the three that keep a page out of sight running.
for (const name of ['disable-background-timer-throttling', 'disable-backgrounding-occluded-windows', 'disable-renderer-backgrounding']) app.commandLine.appendSwitch(name);

const MEASURE = `new Promise(resolve => { let f = 0; const s = performance.now(); const r = () => { f++; if (performance.now() - s < 1000) requestAnimationFrame(r) }; requestAnimationFrame(r); setTimeout(() => resolve({ size: innerWidth + 'x' + innerHeight, visibility: document.visibilityState, framesPerSecond: f }), 1100) })`;
let failed = 0;
const report = (name, ok, facts) => { if (!ok) failed++; console.log(JSON.stringify({ check: name, ok, platform: process.platform, ...facts })); };
const wait = ms => new Promise(r => setTimeout(r, ms));

app.whenReady().then(async () => {
  try {
    const mac = process.platform === 'darwin';
    const win = new BrowserWindow({
      width: 1000, height: 700, show: true,
      ...(mac ? { titleBarStyle: 'hidden', trafficLightPosition: { x: 16, y: 21 } } : process.platform === 'win32' ? { titleBarStyle: 'hidden', titleBarOverlay: { color: '#00000000', symbolColor: '#1f1f1f', height: 58 } } : {}),
    });
    await win.loadURL('data:text/html,<body style="margin:0;height:100vh;background:%23faf9f6">Golaam</body>');

    // 1. The parking window, made as main.cjs makes it.
    const parking = new BrowserWindow({
      x: -32000, y: -32000, width: 1280, height: 900,
      show: false, frame: false, skipTaskbar: true, focusable: false, excludedFromShownWindowsMenu: true,
      ...(process.platform === 'win32' ? { type: 'toolbar' } : {}),
      webPreferences: { backgroundThrottling: false, sandbox: true },
    });
    if (mac) { parking.setOpacity(0); parking.setIgnoreMouseEvents(true); }
    await parking.loadURL('about:blank');
    parking.showInactive();
    const tab = new WebContentsView({ webPreferences: { backgroundThrottling: false, sandbox: true } });
    parking.contentView.addChildView(tab);
    tab.setBounds({ x: 0, y: 0, width: 1280, height: 900 });
    await tab.webContents.loadURL('data:text/html,<h1>a parked tab</h1>');
    await wait(1500);
    const page = await tab.webContents.executeJavaScript(MEASURE);
    const picture = await tab.webContents.capturePage().then(img => img.getSize(), () => null);
    const placed = parking.getBounds();
    const offScreen = placed.x < -10000 || placed.y < -10000;
    report('parking window: kept off the screen', offScreen || (mac && parking.getOpacity() === 0), { placed, opacity: parking.getOpacity(), focusedIsMain: BrowserWindow.getFocusedWindow() === win });
    report('parking window: its tab visible and drawing', page.visibility === 'visible' && page.framesPerSecond >= 30 && page.size === '1280x900', page);
    report('parking window: a picture of its tab', Boolean(picture && picture.width > 0), { picture });

    // 2. The window's own buttons.
    if (mac) {
      win.setWindowButtonPosition({ x: 16, y: 25 });
      const at = win.getWindowButtonPosition();
      report('traffic lights where the top bar asks', Boolean(at) && at.x === 16 && at.y === 25, { at });
    } else if (process.platform === 'win32') {
      win.setTitleBarOverlay({ color: '#00000000', symbolColor: '#e7e9ee', height: 60 });
      report('Windows\' buttons over the top bar', true, {});
    }

    // 3. The tray and notifications.
    const orb = path.join(__dirname, '..', '..', 'web-ui', 'public', 'golaam-orb.png');
    const image = nativeImage.createFromPath(orb).resize({ width: mac ? 18 : 32, height: mac ? 18 : 32 });
    const tray = new Tray(image);
    report('the tray starts with Golaam\'s orb', !image.isEmpty() && !tray.isDestroyed(), { orbSize: image.getSize() });
    tray.destroy();
    report('notifications are supported', Notification.isSupported(), {});
  } catch (error) {
    report('the probe ran', false, { error: String(error?.stack ?? error).slice(0, 500) });
  }
  app.exit(failed ? 1 : 0);
});
