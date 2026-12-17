import { afterEach, describe, expect, test } from 'bun:test';
import { EventEmitter } from 'node:events';
import http from 'node:http';
import { createPageChannel, sameSite } from './page-channel.mjs';
import { createPresence } from './presence.mjs';

// The page's long streams over one WebSocket, each answered by the server's own handler
// (break-it H3: the browser's 6 connections to Golaam were held by them for ever).

function fakeSocket() {
  const ws = Object.assign(new EventEmitter(), { readyState: 1, bufferedAmount: 0, sent: [] });
  ws.send = text => ws.sent.push(JSON.parse(text));
  ws.say = message => ws.emit('message', Buffer.from(JSON.stringify(message)));
  return ws;
}

/** A handler that writes like an SSE route, and remembers what it was asked. */
function streamingHandler() {
  const asked = [];
  const handle = (req, res) => {
    const entry = { req, res, closed: false };
    asked.push(entry);
    req.on('close', () => { entry.closed = true; });
    if (req.headers['x-golaam-token'] !== 'good') { res.writeHead(401, { 'Content-Type': 'application/json' }); res.end('{}'); return; }
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    res.write(': open\n\n');
  };
  return { handle, asked };
}

describe('a page socket', () => {
  test('a stream is a GET to the server\'s own handler, with the token; its writes go down the socket', () => {
    const { handle, asked } = streamingHandler();
    const ws = fakeSocket();
    createPageChannel({ handle, tokenValid: () => true }).serve(ws, { host: '127.0.0.1:3000', token: 'good' });
    ws.say({ open: 1, path: '/api/browser/live' });
    expect(asked).toHaveLength(1);
    expect(asked[0].req.method).toBe('GET');
    expect(asked[0].req.url).toBe('/api/browser/live');
    expect(asked[0].req.headers['x-golaam-token']).toBe('good');
    asked[0].res.write('event: page\ndata: {}\n\n');
    expect(ws.sent).toEqual([{ id: 1, open: true }, { id: 1, text: ': open\n\n' }, { id: 1, text: 'event: page\ndata: {}\n\n' }]);
  });

  test('only the long streams go through, never another route', () => {
    const { handle, asked } = streamingHandler();
    const ws = fakeSocket();
    createPageChannel({ handle, tokenValid: () => true }).serve(ws, { host: 'h', token: 'good' });
    ws.say({ open: 1, path: '/api/chat' });
    ws.say({ open: 2, path: '/api/shutdown' });
    ws.say({ open: 3, path: 'http://elsewhere/api/presence' });
    expect(asked).toHaveLength(0);
    expect(ws.sent).toEqual([{ id: 1, failed: 400 }, { id: 2, failed: 400 }, { id: 3, failed: 400 }]);
  });

  test('the handler refusing it (a wrong token) is told to the page', () => {
    const { handle } = streamingHandler();
    const ws = fakeSocket();
    createPageChannel({ handle, tokenValid: () => true }).serve(ws, { host: 'h', token: 'bad' });
    ws.say({ open: 1, path: '/api/presence?screen=page' });
    expect(ws.sent).toEqual([{ id: 1, failed: 401 }]);
  });

  test('closing a stream, or the whole socket, closes its requests', () => {
    const { handle, asked } = streamingHandler();
    const ws = fakeSocket();
    createPageChannel({ handle, tokenValid: () => true }).serve(ws, { host: 'h', token: 'good' });
    ws.say({ open: 1, path: '/api/activity/changes' });
    ws.say({ open: 2, path: '/api/browser/live' });
    ws.say({ close: 1 });
    expect(asked.map(a => a.closed)).toEqual([true, false]);
    asked[0].res.write('late\n\n');
    expect(ws.sent.filter(m => m.id === 1 && m.text === 'late\n\n')).toEqual([]);
    ws.emit('close');
    expect(asked.map(a => a.closed)).toEqual([true, true]);
  });

  test('nonsense from the page is ignored', () => {
    const { handle, asked } = streamingHandler();
    const ws = fakeSocket();
    createPageChannel({ handle, tokenValid: () => true }).serve(ws, { host: 'h', token: 'good' });
    ws.emit('message', Buffer.from('not json'));
    ws.say({ open: -1, path: '/api/presence' });
    ws.say({ open: 1.5, path: '/api/presence' });
    ws.say({ open: 1 });
    expect(asked).toHaveLength(0);
  });
});

describe('the door', () => {
  const upgradeReq = (url, headers = {}) => ({ url, headers: { host: '127.0.0.1:3000', ...headers } });
  const socket = () => ({ ended: '', end(text) { this.ended = text; } });

  test('a wrong token, or a page from another site, is refused before any socket is made', () => {
    let made = 0;
    const channel = createPageChannel({ handle: () => {}, tokenValid: t => t === 'good', sockets: () => { made++; return { handleUpgrade() {} }; } });
    const wrong = socket();
    expect(channel.upgrade(upgradeReq('/api/page-channel?token=bad'), wrong, null)).toBe(true);
    expect(wrong.ended).toStartWith('HTTP/1.1 401');
    const elsewhere = socket();
    expect(channel.upgrade(upgradeReq('/api/page-channel?token=good', { origin: 'https://evil.example' }), elsewhere, null)).toBe(true);
    expect(elsewhere.ended).toStartWith('HTTP/1.1 401');
    expect(made).toBe(0);
  });

  test('another address is not this door\'s', () => {
    const channel = createPageChannel({ handle: () => {}, tokenValid: () => true });
    expect(channel.upgrade(upgradeReq('/somewhere'), socket(), null)).toBe(false);
  });

  test('the page itself (same site, right token) is let in', () => {
    let upgraded = 0;
    const channel = createPageChannel({ handle: () => {}, tokenValid: t => t === 'good', sockets: () => ({ handleUpgrade() { upgraded++; } }) });
    expect(channel.upgrade(upgradeReq('/api/page-channel?token=good', { origin: 'http://127.0.0.1:3000' }), socket(), null)).toBe(true);
    expect(upgraded).toBe(1);
  });

  test('same site: no origin (not a browser page), or the server\'s own address', () => {
    expect(sameSite({ headers: { host: 'localhost:3000' } })).toBe(true);
    expect(sameSite({ headers: { host: 'localhost:3000', origin: 'http://localhost:3000' } })).toBe(true);
    expect(sameSite({ headers: { host: 'localhost:3000', origin: 'http://localhost:4000' } })).toBe(false);
    expect(sameSite({ headers: { host: 'localhost:3000', origin: 'null' } })).toBe(false);
  });
});

describe('for real, on this machine: the page\'s presence over the channel', () => {
  let server;
  afterEach(() => server?.close());

  test('the window counts while the stream is open, and stops counting when the socket closes', async () => {
    const presence = createPresence({ stopWhenClosed: false, onEmpty: () => {} });
    const handle = (req, res) => {
      if (req.headers['x-golaam-token'] !== 'good') { res.writeHead(401); res.end(); return; }
      presence.handle(req, res, new URL(req.url, 'http://x'));
    };
    const channel = createPageChannel({ handle, tokenValid: t => t === 'good' });
    server = http.createServer(handle);
    server.on('upgrade', (req, socket, head) => { if (!channel.upgrade(req, socket, head)) socket.destroy(); });
    await new Promise(r => server.listen(0, '127.0.0.1', r));
    const ws = new WebSocket(`ws://127.0.0.1:${server.address().port}/api/page-channel?token=good`);
    const heard = [];
    ws.addEventListener('message', e => heard.push(JSON.parse(e.data)));
    await new Promise(r => ws.addEventListener('open', r));
    ws.send(JSON.stringify({ open: 1, path: '/api/presence?screen=page' }));
    for (let i = 0; i < 50 && heard.length < 2; i++) await new Promise(r => setTimeout(r, 20));
    expect(heard.slice(0, 2)).toEqual([{ id: 1, open: true }, { id: 1, text: ': open\n\n' }]);
    expect(presence.open()).toEqual({ page: 1, terminal: 0 });
    ws.close();
    for (let i = 0; i < 50 && presence.open().page; i++) await new Promise(r => setTimeout(r, 20));
    expect(presence.open()).toEqual({ page: 0, terminal: 0 });
  });
});
