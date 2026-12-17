// The Golaam app's one door into the page (decision 0001, §6): the page asks one question,
// "can this screen show a real browser?" (sections/browser-dock.mjs realBrowser), tells the
// app where its panel is and who has the browser, and hears the layer's Take control.
// Nothing else of the app is reachable from the page.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('golaamApp', {
  realBrowser: true,
  /** Which window frame the page draws: Windows' buttons at the top bar's end, a Mac's lights before the brand (sections/app-window.mjs). */
  platform: process.platform,
  /** The top bar's height and text colour ({height, symbol}): the window's buttons take them. */
  setTopbar: bar => ipcRenderer.send('golaam:topbar', bar),
  /** Settings › Look's theme ("system", "dark" or "light"): the window, its menus and the pages it shows follow it. */
  setTheme: theme => ipcRenderer.send('golaam:theme', String(theme)),
  /** The panel's view on the page ({x, y, width, height}), or null while it is not shown. */
  setBrowserRect: rect => ipcRenderer.send('golaam:browser-rect', rect),
  /** Who has the browser: the person (their mouse reaches the page) or Golaam (the layer stops it, board 2). */
  setInControl: on => ipcRenderer.send('golaam:in-control', Boolean(on)),
  /** Something of the page covers the panel's view (board 4): the real page is to hold still under it. */
  setCovered: on => ipcRenderer.send('golaam:covered', Boolean(on)),
  /** A picture of the real page to show in its place while it holds still (a data: URL). */
  onStill: handler => ipcRenderer.on('golaam:still', (_event, src) => { if (typeof src === 'string' && src.startsWith('data:image/')) handler(src); }),
  /** The picture is showing: the real page may step away. */
  stillShown: () => ipcRenderer.send('golaam:still-shown'),
  /** The tray asks the page to open at a place, as ?open=<where> does (open-link.mjs): golaam, activity. */
  onOpen: handler => ipcRenderer.on('golaam:open', (_event, where) => { if (typeof where === 'string') handler(where); }),
  /** The layer's Take control was pressed: the page takes control its own way. */
  onTakeControl: handler => ipcRenderer.on('golaam:take-control', () => handler()),
});
