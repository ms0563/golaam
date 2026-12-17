import { describe, expect, test } from 'bun:test';
import { EventEmitter } from 'node:events';
import { createPresence } from './presence.mjs';

// "While Golaam is open" means a window is open (Settings › Background). Golaam-Next
// started hidden (golaam-next, golaam-next web) stops once its last window closes,
// after a moment for a page reload. golaam-next serve, run by hand, never stops by itself.

function clock() {
  let now = 0;
  const timers = new Set();
  return {
    set: (fn, ms) => { const t = { at: now + ms, fn }; timers.add(t); return t; },
    clear: t => timers.delete(t),
    advance(ms) {
      now += ms;
      for (const t of [...timers].sort((a, b) => a.at - b.at)) if (t.at <= now && timers.delete(t)) t.fn();
    },
  };
}

function windowOf(presence, screen, id = null) {
  const req = new EventEmitter();
  req.method = 'GET';
  const res = { writeHead() {}, write() {}, end() {}, headersSent: false };
  presence.handle(req, res, new URL(`http://x/api/presence?screen=${screen}${id ? `&window=${encodeURIComponent(id)}` : ''}`));
  return { close: () => req.emit('close') };
}

describe('a terminal window closing (board "Off the record" v3)', () => {
  test('says which window closed, once; a window id that is not plain letters is not passed on', () => {
    const closed = [];
    const presence = createPresence({ stopWhenClosed: false, onEmpty: () => {}, onClose: w => closed.push(w) });
    const one = windowOf(presence, 'terminal', 'w_abc123');
    const odd = windowOf(presence, 'terminal', '../x');
    const page = windowOf(presence, 'page');
    one.close();
    one.close();
    odd.close();
    page.close();
    expect(closed).toEqual([{ screen: 'terminal', window: 'w_abc123' }, { screen: 'terminal', window: null }, { screen: 'page', window: null }]);
  });
});

describe('Golaam is open while a window is', () => {
  test('the last window closes: it stops after the grace (10 s), not before', () => {
    const c = clock();
    let stopped = 0;
    const presence = createPresence({ stopWhenClosed: true, onEmpty: () => stopped++, setTimer: c.set, clearTimer: c.clear });
    presence.start();
    const terminal = windowOf(presence, 'terminal');
    const page = windowOf(presence, 'page');
    expect(presence.open()).toEqual({ page: 1, terminal: 1 });
    terminal.close();
    c.advance(60_000);
    expect(stopped).toBe(0);
    page.close();
    c.advance(9_000);
    expect(stopped).toBe(0);
    c.advance(1_000);
    expect(stopped).toBe(1);
  });
  test('a page reload (closed, open again within the grace) keeps it running', () => {
    const c = clock();
    let stopped = 0;
    const presence = createPresence({ stopWhenClosed: true, onEmpty: () => stopped++, setTimer: c.set, clearTimer: c.clear });
    presence.start();
    windowOf(presence, 'page').close();
    c.advance(2_000);
    windowOf(presence, 'page');
    c.advance(60_000);
    expect(stopped).toBe(0);
  });
  test('started and no window ever comes: it stops after three minutes', () => {
    const c = clock();
    let stopped = 0;
    const presence = createPresence({ stopWhenClosed: true, onEmpty: () => stopped++, setTimer: c.set, clearTimer: c.clear });
    presence.start();
    c.advance(179_000);
    expect(stopped).toBe(0);
    c.advance(1_000);
    expect(stopped).toBe(1);
  });
  test('golaam-next serve (run by hand, in its own window) never stops by itself', () => {
    const c = clock();
    let stopped = 0;
    const presence = createPresence({ stopWhenClosed: false, onEmpty: () => stopped++, setTimer: c.set, clearTimer: c.clear });
    presence.start();
    windowOf(presence, 'page').close();
    c.advance(600_000);
    expect(stopped).toBe(0);
  });
});
