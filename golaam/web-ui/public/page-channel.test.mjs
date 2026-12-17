import { describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import path from 'node:path';
import { createEventReader, createPageChannel } from './page-channel.mjs';

// The page's long streams over one WebSocket (routes/page-channel.mjs): a browser opens at most
// 6 connections to Golaam, and the page held 3 for ever (break-it H3; the app's slow first start).

function fakeSockets() {
  const made = [];
  class Socket {
    constructor(address) {
      this.address = address;
      this.readyState = 0;
      this.sent = [];
      this.listeners = {};
      made.push(this);
    }
    addEventListener(type, fn) { (this.listeners[type] ??= []).push(fn); }
    send(text) { this.sent.push(JSON.parse(text)); }
    emit(type, event = {}) { for (const fn of this.listeners[type] ?? []) fn(event); }
    up() { this.readyState = 1; this.emit('open'); }
    say(message) { this.emit('message', { data: JSON.stringify(message) }); }
    down() { this.readyState = 3; this.emit('close'); }
  }
  return { Socket, made };
}

function timers() {
  const waiting = [];
  return { set: (fn, ms) => { waiting.push({ fn, ms }); return waiting.length; }, run: () => { for (const t of waiting.splice(0)) t.fn(); }, waiting };
}

describe('Server-Sent Events text, read back into events', () => {
  test('events in pieces, comments skipped, several data lines joined', () => {
    const read = createEventReader();
    expect(read(': open\n\nevent: page\ndata: {"url":')).toEqual([]);
    expect(read('"https://example.com/"}\n\n: still\n\ndata: a\ndata: b\n\n')).toEqual([
      { type: 'page', data: '{"url":"https://example.com/"}' },
      { type: 'message', data: 'a\nb' },
    ]);
  });
  test('Windows line ends, and an event with no data is not one', () => {
    const read = createEventReader();
    expect(read('event: changed\r\ndata: {}\r\n\r\nevent: nothing\n\n')).toEqual([{ type: 'changed', data: '{}' }]);
  });
});

describe('streams on one channel', () => {
  test('one socket for every stream; each is opened on it and hears only its own events', () => {
    const { Socket, made } = fakeSockets();
    const channel = createPageChannel('ws://127.0.0.1:1/api/page-channel?token=t', { Socket });
    const live = channel.stream('/api/browser/live');
    const changes = channel.stream('/api/activity/changes');
    expect(made).toHaveLength(1);
    made[0].up();
    expect(made[0].sent).toEqual([{ open: 1, path: '/api/browser/live' }, { open: 2, path: '/api/activity/changes' }]);
    const heard = [];
    live.addEventListener('page', e => heard.push(['live', JSON.parse(e.data).url]));
    changes.addEventListener('changed', () => heard.push(['changes']));
    made[0].say({ id: 1, open: true });
    expect(live.readyState).toBe(1);
    made[0].say({ id: 1, text: 'event: page\ndata: {"url":"https://example.com/"}\n\n' });
    made[0].say({ id: 2, text: 'event: changed\ndata: {}\n\n' });
    expect(heard).toEqual([['live', 'https://example.com/'], ['changes']]);
  });

  test('a stream opened once the socket is up is opened at once; close tells the server', () => {
    const { Socket, made } = fakeSockets();
    const channel = createPageChannel('ws://x/api/page-channel?token=t', { Socket });
    const first = channel.stream('/api/presence?screen=page');
    made[0].up();
    const second = channel.stream('/api/browser/live');
    expect(made[0].sent.at(-1)).toEqual({ open: 2, path: '/api/browser/live' });
    second.close();
    expect(made[0].sent.at(-1)).toEqual({ close: 2 });
    expect(second.readyState).toBe(2);
    expect(first.readyState).toBe(0);
  });

  test('Golaam gone: every stream says error (not open), the socket is tried again, and each stream comes back open', () => {
    const { Socket, made } = fakeSockets();
    const clock = timers();
    const channel = createPageChannel('ws://x/api/page-channel?token=t', { Socket, setTimer: clock.set });
    const presence = channel.stream('/api/presence?screen=page');
    const said = [];
    presence.addEventListener('error', () => said.push(`error:${presence.readyState}`));
    presence.addEventListener('open', () => said.push('open'));
    made[0].up();
    made[0].say({ id: 1, open: true });
    made[0].down();
    expect(said).toEqual(['open', 'error:0']);
    clock.run();
    expect(made).toHaveLength(2);
    made[1].up();
    expect(made[1].sent).toEqual([{ open: 1, path: '/api/presence?screen=page' }]);
    made[1].say({ id: 1, open: true });
    expect(said).toEqual(['open', 'error:0', 'open']);
  });

  test('refused (a wrong token): the stream gives up, as EventSource does', () => {
    const { Socket, made } = fakeSockets();
    const channel = createPageChannel('ws://x/api/page-channel?token=t', { Socket });
    const live = channel.stream('/api/browser/live');
    let errors = 0;
    live.addEventListener('error', () => errors++);
    made[0].up();
    made[0].say({ id: 1, failed: 401 });
    expect(live.readyState).toBe(2);
    expect(errors).toBe(1);
  });

  test('a stream the route ended is asked for again a moment later', () => {
    const { Socket, made } = fakeSockets();
    const clock = timers();
    const channel = createPageChannel('ws://x/api/page-channel?token=t', { Socket, setTimer: clock.set });
    channel.stream('/api/activity/changes');
    made[0].up();
    made[0].say({ id: 1, open: true });
    made[0].say({ id: 1, end: true });
    expect(made[0].sent).toHaveLength(1);
    clock.run();
    expect(made[0].sent.at(-1)).toEqual({ open: 1, path: '/api/activity/changes' });
  });
});

test('the page opens no EventSource of its own: its long streams use the one channel (break-it H3)', () => {
  const found = [];
  const walk = dir => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const at = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(at);
      else if (/\.(m?js)$/.test(entry.name) && !/\.test\.m?js$/.test(entry.name) && /new EventSource\(/.test(fs.readFileSync(at, 'utf8'))) found.push(path.relative(import.meta.dir, at));
    }
  };
  walk(import.meta.dir);
  expect(found).toEqual([]);
});
