import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';

// Settings › Look's theme on the page (look.js; board "Titles, panel, theme", 2026-11-26, item 3).
// It flips style.css's own light blocks: Light = always, Dark = never, the computer's = as written.
const source = readFileSync(new URL('./look.js', import.meta.url), 'utf8');

function page(stored = null) {
  const rule = text => ({ media: { mediaText: text } });
  const light = rule('(prefers-color-scheme: light)');
  const print = rule('print');
  const attrs = {};
  const told = [];
  const meta = { content: '#0e0f12', setAttribute: (_k, v) => { meta.content = v; } };
  const document = {
    styleSheets: [{ cssRules: [light, print, { selectorText: 'body' }] }],
    documentElement: { setAttribute: (k, v) => { attrs[k] = v; }, removeAttribute: k => { delete attrs[k]; } },
    querySelector: () => meta,
  };
  const store = { value: stored, getItem() { return this.value; }, setItem(_k, v) { this.value = v; } };
  const window = {
    localStorage: store, golaamApp: { setTheme: t => told.push(t) }, Event: class { constructor(type) { this.type = type; } },
    dispatchEvent: e => told.push(e.type), matchMedia: () => ({ matches: false }),
  };
  new Function('window', 'document', source)(window, document);
  return { look: window.golaamLook, light, print, attrs, told, meta, store };
}

describe('the theme on the page', () => {
  test("first paint: this browser's copy; nothing saved is the computer's own, as before", () => {
    const p = page();
    expect(p.light.media.mediaText).toBe('(prefers-color-scheme: light)');
    expect(p.attrs['data-theme']).toBeUndefined();
    expect(page('light').light.media.mediaText).toBe('all');
  });
  test('Light, Dark, and back to the computer\'s own; other rules untouched; the app told', () => {
    const p = page();
    expect(p.look.apply('light')).toBe('light');
    expect(p.light.media.mediaText).toBe('all');
    expect(p.attrs['data-theme']).toBe('light');
    expect(p.meta.content).toBe('#faf9f6');
    p.look.apply('dark');
    expect(p.light.media.mediaText).toBe('not all');
    expect(p.meta.content).toBe('#0e0f12');
    p.look.apply('system');
    expect(p.light.media.mediaText).toBe('(prefers-color-scheme: light)');
    expect(p.attrs['data-theme']).toBeUndefined();
    expect(p.print.media.mediaText).toBe('print');
    expect(p.told).toEqual(['system', 'golaam-theme', 'light', 'golaam-theme', 'dark', 'golaam-theme', 'system', 'golaam-theme']);
  });
  test('an unknown theme is the computer\'s own; remember keeps only a known one', () => {
    const p = page();
    expect(p.look.apply('neon')).toBe('system');
    p.look.remember('neon');
    expect(p.store.value).toBe('system');
    p.look.remember('dark');
    expect(p.look.saved()).toBe('dark');
  });
  test('index.html loads it right after style.css, as a plain script', () => {
    const html = readFileSync(new URL('./index.html', import.meta.url), 'utf8');
    expect(html).toContain('<link rel="stylesheet" href="/style.css" />\n  <!-- Settings › Look\'s theme, set before the first paint (look.js says why it is not a module). -->\n  <script src="/look.js"></script>');
  });
});
