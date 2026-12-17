import { describe, expect, test } from 'bun:test';
import { attachMenu, closeOpenPopup, currentPopup, onEscape, onPointerDown, popupClosed, popupOpened } from './popup.mjs';

// Board "One look, one road" (B): one pop-up open at a time, page-wide (Golaam's own list and every ▾ menu);
// a press outside it, or Esc, closes it. Measured before: Save as ▾, Make ▾, Keep me updated ▾, Add to my
// calendar ▾ and Keep looking ▾ stayed open on Esc and on a click away; the last two sat inside the card.
const node = (name, kids = []) => {
  const n = {
    name, kids, hidden: false, attrs: {}, focused: false, parent: null,
    contains: x => x === n || kids.some(k => k.contains(x)),
    setAttribute: (k, v) => { n.attrs[k] = String(v); },
    getAttribute: k => n.attrs[k] ?? null,
    focus: () => { focused = n; },
    querySelectorAll: () => kids.filter(k => k.name.startsWith('item')),
    addEventListener: (type, fn) => { n[`on${type}`] = fn; },
  };
  for (const k of kids) k.parent = n;
  return n;
};
let focused = null;
const menuOf = name => {
  const button = node(`${name}-button`);
  const menu = node(`${name}-menu`, [node('item-1'), node('item-2')]);
  menu.hidden = true;
  return { button, menu, api: attachMenu({ button, menu }) };
};

// Found live: the Next terminal reads the page's found.mjs (foundSummary), which loads this file, and OpenTUI
// sets window to {} (only requestAnimationFrame): the page-wide listeners failed there, Golaam's whole
// terminal plugin with them (no /applications). Loaded with that window, it must not fail.
describe('in the Next terminal', () => {
  test("OpenTUI's window ({}): loading it does not fail, and it adds no listeners", async () => {
    const before = globalThis.window;
    globalThis.window = {};
    try {
      const fresh = await import(`./popup.mjs?terminal=${Date.now()}`);
      expect(typeof fresh.attachMenu).toBe('function');
    } finally {
      if (before === undefined) delete globalThis.window;
      else globalThis.window = before;
    }
  });
});

describe('one pop-up at a time, page-wide', () => {
  test('a ▾ menu opens and closes on its button, saying so', async () => {
    const { button, menu, api } = menuOf('save');
    await button.onclick();
    expect([menu.hidden, button.attrs['aria-expanded'], button.attrs['aria-haspopup'], currentPopup()]).toEqual([false, 'true', 'menu', api]);
    expect(focused?.name).toBe('item-1');
    await button.onclick();
    expect([menu.hidden, button.attrs['aria-expanded'], currentPopup()]).toEqual([true, 'false', null]);
  });

  test('a press outside closes it; a press inside it, or on its button, does not', async () => {
    const { button, menu } = menuOf('make');
    await button.onclick();
    onPointerDown(menu.kids[1]);
    onPointerDown(button);
    expect(menu.hidden).toBe(false);
    onPointerDown(node('somewhere-else'));
    expect(menu.hidden).toBe(true);
  });

  test('Esc closes it and gives the focus back to its button, and says it did (so the report stays open)', async () => {
    const { button, menu } = menuOf('updates');
    await button.onclick();
    expect(onEscape()).toBe(true);
    expect([menu.hidden, focused?.name]).toEqual([true, 'updates-button']);
    expect(onEscape()).toBe(false);
  });

  test('opening one closes the other, whichever kind: a menu, or Golaam\'s own list', async () => {
    const a = menuOf('calendar');
    const b = menuOf('keep');
    await a.button.onclick();
    await b.button.onclick();
    expect([a.menu.hidden, b.menu.hidden]).toEqual([true, false]);
    const list = { closed: 0, close() { this.closed++; popupClosed(this); }, contains: () => false };
    popupOpened(list);
    expect(b.menu.hidden).toBe(true);
    expect(closeOpenPopup()).toBe(true);
    expect(list.closed).toBe(1);
  });

  test('the arrows move between its items', async () => {
    const { button, menu } = menuOf('arrows');
    await button.onclick();
    let prevented = false;
    menu.onkeydown({ key: 'ArrowDown', target: menu.kids[0], preventDefault: () => { prevented = true; } });
    expect([focused?.name, prevented]).toEqual(['item-2', true]);
    menu.onkeydown({ key: 'ArrowDown', target: menu.kids[1], preventDefault() {} });
    expect(focused?.name).toBe('item-1');
    menu.onkeydown({ key: 'ArrowUp', target: menu.kids[0], preventDefault() {} });
    expect(focused?.name).toBe('item-2');
    closeOpenPopup();
  });

  // Found by a probe in a real browser: each menu waited for the server (its looks, the phone, the setting)
  // before it showed, where Golaam's own list opens at once. It shows at once; onOpen fills in what it learns.
  test('it shows at once, before onOpen has its answer; the focus goes in once it is drawn', async () => {
    const button = node('b');
    const menu = node('m', [node('item-1')]);
    menu.hidden = true;
    let answer;
    const seen = [];
    const api = attachMenu({ button, menu, onOpen: () => { seen.push(menu.hidden); return new Promise(r => { answer = r; }); } });
    focused = null;
    const opening = api.open();
    expect([menu.hidden, button.attrs['aria-expanded'], seen]).toEqual([false, 'true', [false]]);
    answer();
    await opening;
    expect(focused?.name).toBe('item-1');
    api.close();
    expect([menu.hidden, currentPopup()]).toEqual([true, null]);
  });

  test('closed while it was still drawing: it stays closed, the focus is not taken', async () => {
    const button = node('b2');
    const menu = node('m2', [node('item-1')]);
    menu.hidden = true;
    let answer;
    const api = attachMenu({ button, menu, onOpen: () => new Promise(r => { answer = r; }) });
    focused = null;
    const opening = api.open();
    expect(onEscape()).toBe(true);
    answer();
    await opening;
    expect([menu.hidden, focused?.name]).toEqual([true, 'b2']);
  });
});
