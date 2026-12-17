// The Golaam app's window, drawn by the page (board "App browser panel", 1 and "1 on a Mac"):
// the top bar is the window's title bar. Windows' own minimize, maximize and close sit at its
// right end, a Mac's traffic lights before the brand; the bar moves the window, its controls
// stay controls. Only in the app (preload.cjs); a browser tab is unchanged. Linux keeps its
// system frame until it is measured there.

/** The page's classes in the app: is-app, and which window frame it draws around. */
export function appWindowClasses(win = typeof window === 'undefined' ? undefined : window) {
  const app = win?.golaamApp;
  if (!app?.realBrowser) return [];
  const frame = { win32: 'is-app-win', darwin: 'is-app-mac' }[app.platform];
  return frame ? ['is-app', frame] : ['is-app'];
}

/** A CSS colour as the page computed it ("rgb(31, 31, 31)"), as #rrggbb; null if it is not one. */
export function hexColor(css) {
  const m = /^rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)/.exec(String(css ?? ''));
  if (!m) return null;
  return `#${[m[1], m[2], m[3]].map(n => Math.min(255, Number(n)).toString(16).padStart(2, '0')).join('')}`;
}

/**
 * The top bar as the window's buttons must match it: its height (it wraps on a narrow window) and its
 * text colour for their symbols. The page's own look, never the system's guess: measured, Electron said
 * "dark" while the page showed its light look, and the buttons were all but invisible.
 */
export function tellTopbar({ height, color }, win = typeof window === 'undefined' ? undefined : window) {
  const h = Math.round(Number(height));
  if (!win?.golaamApp?.setTopbar || !(h > 0)) return false;
  win.golaamApp.setTopbar({ height: h, symbol: hexColor(color) });
  return true;
}
