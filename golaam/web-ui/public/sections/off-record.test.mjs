import { describe, expect, test } from 'bun:test';
import { OFF_RECORD_WORDS, createOffRecord, offRecordState } from './off-record.mjs';

// Board "One Golaam", step 3: the page's switch and what it shows. A stand-in
// for the two elements and for localStorage; no browser, no server.
function element() {
  const listeners = {};
  return {
    hidden: false, title: '', innerHTML: '', textContent: '', attrs: {},
    classList: { set: new Set(), toggle(c, on) { if (on) this.set.add(c); else this.set.delete(c); }, contains(c) { return this.set.has(c); } },
    setAttribute(k, v) { this.attrs[k] = v; },
    addEventListener(type, fn) { listeners[type] = fn; },
    click() { listeners.click?.(); },
  };
}
function storage() {
  const m = new Map();
  return { getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), removeItem: k => m.delete(k), m };
}
function setup({ store = storage(), chat = 's_1' } = {}) {
  const $chip = element();
  const $line = element();
  const notices = [];
  let id = chat;
  const ui = createOffRecord({ $chip, $line, getSessionId: () => id, addNotice: m => notices.push(m), storage: store });
  return { ui, $chip, $line, notices, store, use: next => { id = next; } };
}

describe('the switch on a fresh chat', () => {
  test('off at first; on, it says so, its line shows, the box changes, the next message asks for it', () => {
    const { ui, $chip, $line } = setup();
    expect([$chip.hidden, ui.wanted(), $line.hidden, ui.placeholder()]).toEqual([false, false, true, null]);
    $chip.click();
    expect($chip.innerHTML).toContain(OFF_RECORD_WORDS.chipOn);
    expect($chip.classList.contains('is-on')).toBe(true);
    expect([$line.hidden, $line.textContent]).toEqual([false, OFF_RECORD_WORDS.line]);
    expect(ui.placeholder()).toBe(OFF_RECORD_WORDS.placeholder);
    expect(ui.wanted()).toBe(true);
    // Off again before the first message.
    $chip.click();
    expect(ui.wanted()).toBe(false);
  });

  test('the first message: its line at the start; the engine says it is off the record: a chip, no longer a switch', () => {
    const { ui, $chip, $line, notices } = setup();
    $chip.click();
    ui.opening();
    expect(notices).toEqual([OFF_RECORD_WORDS.start]);
    ui.confirm(true);
    expect([ui.isStarted(), $chip.classList.contains('is-locked'), $line.hidden]).toEqual([true, true, true]);
    $chip.click();
    expect(ui.isStarted()).toBe(true);
    expect(ui.wanted()).toBe(true);
  });

  test('asked for, but the engine says the chat had begun: told so plainly, and no longer shown as off the record', () => {
    const { ui, $chip, notices } = setup();
    $chip.click();
    ui.confirm(false);
    expect(notices).toEqual([OFF_RECORD_WORDS.notOff]);
    expect([ui.wanted(), ui.isStarted(), $chip.hidden]).toEqual([false, false, true]);
  });

  test('a chat begun on the record keeps no switch, even after a reload', () => {
    const store = storage();
    setup({ store }).ui.confirm(false);
    expect(setup({ store }).$chip.hidden).toBe(true);
  });

  test('a past chat or a bot: no switch; a fresh chat brings it back, off', () => {
    const { ui, $chip, use } = setup();
    ui.hide();
    expect([$chip.hidden, ui.wanted()]).toEqual([true, false]);
    use('s_2');
    ui.fresh();
    expect([$chip.hidden, ui.wanted()]).toEqual([false, false]);
  });

  test('only the chat id is kept in the browser, never a word; leaving forgets it', () => {
    const { ui, $chip, store } = setup();
    $chip.click();
    ui.confirm(true);
    expect([...store.m.entries()]).toEqual([['golaam:off-record:s_1', 'started']]);
    ui.left();
    expect([...store.m.entries()]).toEqual([]);
  });

  test('a private window (storage throws): it still works for this page', () => {
    const broken = { getItem() { throw new Error('no'); }, setItem() { throw new Error('no'); }, removeItem() { throw new Error('no'); } };
    const state = offRecordState(broken);
    state.write('s_1', 'on');
    expect(state.read('s_1')).toBe('on');
  });
});

// Board "The chat places" (the fix): the box is shared by every section, but the switch belongs to the chat.
describe('only in Chat', () => {
  test('on Bots, Studio, Applications, Research, Play: no chip and no line; back in Chat, as it was', () => {
    const { ui, $chip, $line } = setup();
    $chip.click();
    for (const section of ['bots', 'studio', 'jobs', 'reach', 'play', 'settings', 'activity']) {
      ui.section(section);
      expect([section, $chip.hidden, $line.hidden]).toEqual([section, true, true]);
    }
    ui.section('chat');
    expect($chip.hidden).toBe(false);
    expect($line.hidden).toBe(false);
    // What it asks for is the chat's: sending from another section opens Chat first.
    expect(ui.wanted()).toBe(true);
  });
});

describe('after a reload (T3a)', () => {
  test('held by the server: drawn again, marked; not held (erased when Golaam closed): a fresh chat', async () => {
    const store = storage();
    store.setItem('golaam:off-record:s_1', 'started');
    const seen = [];
    const realFetch = globalThis.fetch;
    let answer = { ok: true, on: true, entries: [{ kind: 'user', text: 'hi' }] };
    globalThis.fetch = async url => { seen.push(String(url)); return { json: async () => answer }; };
    try {
      const a = setup({ store });
      const drawn = [];
      expect(await a.ui.restore(e => drawn.push(...e), () => drawn.push('cleared'))).toBe(true);
      expect(seen).toEqual(['/api/off-record?chat=s_1']);
      expect(drawn).toEqual(['cleared', { kind: 'user', text: 'hi' }]);
      expect(a.notices).toEqual([OFF_RECORD_WORDS.start]);
      answer = { ok: true, on: false, entries: [] };
      const b = setup({ store });
      expect(await b.ui.restore(() => {}, () => {})).toBe(false);
      expect([b.ui.wanted(), b.$chip.hidden]).toEqual([false, false]);
    } finally {
      globalThis.fetch = realFetch;
    }
  });
});

describe('what it makes for you (board v3, T7a)', () => {
  test('the line at the start says plainly that files it makes stay', () => {
    expect(OFF_RECORD_WORDS.start).toContain('Files it makes for you stay.');
  });
});
