// Settings › Look's Theme on the page (board "Titles, panel, theme", 2026-11-26, item 3).
// A plain script, not a module: index.html loads it right after style.css, so the theme is set before
// the first paint, with no flash of the other one (a module runs only after the page is drawn).
//
// Golaam has one light look already: style.css's "@media (prefers-color-scheme: light)" blocks, which
// follow the computer. A picked theme flips those blocks' own condition in place: Light makes them
// always apply, Dark never, "Same as this computer" puts the condition back. Nothing is written twice,
// and a light block added later follows the choice by itself.
//
// The choice is kept in Golaam's home (/api/look) so the page and the app agree; a copy in this
// browser (localStorage) is only for the first paint. In the app, the window follows too
// (golaamApp.setTheme: Electron's nativeTheme, so its buttons, menus and the pages it shows agree).
(function () {
  const THEMES = ['system', 'dark', 'light'];
  const KEY = 'golaamTheme';
  const LIGHT = /prefers-color-scheme\s*:\s*light/;
  const BG = { dark: '#0e0f12', light: '#faf9f6' };
  const original = new WeakMap(); // a rule → its own condition, kept to put back

  const clean = theme => (THEMES.includes(theme) ? theme : 'system');

  function lightRules(doc) {
    const found = [];
    for (const sheet of doc.styleSheets) {
      let rules;
      try { rules = sheet.cssRules; } catch { continue; } // another site's sheet: not Golaam's look
      for (const rule of rules) if (rule.media && (original.has(rule) || LIGHT.test(rule.media.mediaText))) found.push(rule);
    }
    return found;
  }

  /** Shows `theme` now. Returns the theme shown ("system" for anything unknown). */
  function apply(theme, doc = document, win = window) {
    const t = clean(theme);
    for (const rule of lightRules(doc)) {
      if (!original.has(rule)) original.set(rule, rule.media.mediaText);
      rule.media.mediaText = t === 'light' ? 'all' : t === 'dark' ? 'not all' : original.get(rule);
    }
    const root = doc.documentElement;
    if (t === 'system') root.removeAttribute('data-theme'); else root.setAttribute('data-theme', t);
    const lit = t === 'light' || (t === 'system' && Boolean(win.matchMedia?.('(prefers-color-scheme: light)').matches));
    doc.querySelector('meta[name="theme-color"]')?.setAttribute('content', lit ? BG.light : BG.dark);
    try { win.golaamApp?.setTheme?.(t); } catch { /* not the app */ }
    try { win.dispatchEvent(new win.Event('golaam-theme')); } catch { /* no listeners yet */ }
    return t;
  }

  function saved(store = window.localStorage) {
    try { return clean(store?.getItem(KEY)); } catch { return 'system'; }
  }
  function remember(theme, store = window.localStorage) {
    try { store?.setItem(KEY, clean(theme)); } catch { /* the server keeps it anyway */ }
  }

  window.golaamLook = { THEMES, KEY, clean, apply, saved, remember };
  apply(saved());
})();
