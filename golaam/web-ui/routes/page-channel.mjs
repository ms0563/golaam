// ─────────────────────────────────────────────────────────────────────────────
// The page's one channel: its long streams over one WebSocket (break-it H3)
// ─────────────────────────────────────────────────────────────────────────────
// A browser opens at most 6 connections to one site at a time. The page held 3
// of them for ever (presence, activity's changes, the browser panel's live
// view), so a few slow requests took the rest and everything else waited: a
// 4th tab of the page never loaded (break-it H3), and on a first start the
// panel said "Closed" for ~20 s and Take control took 32 s while the server had
// answered at once (measured 2026-11-04: 23 s waiting in the browser, 0.0 s at
// the server). A WebSocket is not one of those 6 (measured in the app's
// Electron: 8 sockets open, a request answered in 4 ms; 6 streams open, stuck).
//
// So the page opens these streams here, over one WebSocket, and nothing else
// changes: each stream is answered by the server's own handler, the same token
// check and the same route as a request for it (presence.mjs, activity.mjs,
// browser-live.mjs), its replies carried down the socket. The Next terminal
// keeps its presence request (a terminal has no such limit).
//
//   WS  /api/page-channel?token=…    the page → { open: id, path } | { close: id }
//                                    the page ← { id, open } | { id, failed: status } | { id, text } | { id, end }
// Only the streams in STREAMS go through; a page from another site is refused.
// ─────────────────────────────────────────────────────────────────────────────

import { EventEmitter } from 'node:events';
import { WebSocketServer } from 'ws';

export const CHANNEL_PATH = '/api/page-channel';
export const STREAMS = new Set(['/api/presence', '/api/activity/changes', '/api/browser/live']);
const MAX_STREAMS = 16;
const MAX_MESSAGE = 4096;

/** The page's own address only: a page from another site is never let in, token or not. */
export function sameSite(req) {
  const origin = req.headers.origin;
  if (!origin) return true;
  try { return new URL(origin).host === req.headers.host; } catch { return false; }
}

/**
 * `handle(req, res)`: the server's own request handler. `tokenValid(token)`: its token check.
 */
export function createPageChannel({ handle, tokenValid, sockets = () => new WebSocketServer({ noServer: true, maxPayload: MAX_MESSAGE }) }) {
  let server = null;

  /** One page's socket: each stream it opens is a request to `handle`, its writes sent down the socket. */
  function serve(ws, { host, token }) {
    const streams = new Map();
    const send = message => { if (ws.readyState === 1) ws.send(JSON.stringify(message)); };
    const finish = id => {
      const stream = streams.get(id);
      if (!stream) return;
      streams.delete(id);
      stream.req.emit('close');
      stream.res.emit('close');
    };

    function open(id, path) {
      const url = new URL(path, `http://${host}`);
      if (!STREAMS.has(url.pathname) || streams.has(id) || streams.size >= MAX_STREAMS) return send({ id, failed: 400 });
      const req = Object.assign(new EventEmitter(), {
        method: 'GET',
        url: url.pathname + url.search,
        headers: { host, 'x-golaam-token': token, accept: 'text/event-stream' },
      });
      const res = Object.assign(new EventEmitter(), {
        statusCode: 200,
        headersSent: false,
        get writableLength() { return ws.bufferedAmount ?? 0; },
        setHeader() {},
        writeHead(status) {
          res.statusCode = status;
          res.headersSent = true;
          if (!streams.has(id)) return res;
          send(status === 200 ? { id, open: true } : { id, failed: status });
          // Refused: the page gives up on it (as EventSource does), so nothing more is said.
          if (status !== 200) streams.delete(id);
          return res;
        },
        write(text) {
          if (!res.headersSent) res.writeHead(200);
          if (res.statusCode === 200 && streams.has(id)) send({ id, text: String(text) });
          return true;
        },
        end(text) {
          if (text) res.write(text);
          if (streams.has(id)) { send({ id, end: true }); streams.delete(id); }
          res.emit('finish');
        },
      });
      streams.set(id, { req, res });
      Promise.resolve(handle(req, res)).catch(() => { if (streams.has(id)) { send({ id, failed: 500 }); finish(id); } });
    }

    ws.on('message', raw => {
      let message;
      try { message = JSON.parse(String(raw)); } catch { return; }
      const id = message?.open ?? message?.close;
      if (!Number.isInteger(id) || id < 1 || id > 1e9) return;
      if (message.open !== undefined) {
        if (typeof message.path === 'string' && message.path.startsWith('/')) open(id, message.path);
        else send({ id, failed: 400 });
      } else {
        finish(id);
      }
    });
    ws.on('close', () => { for (const id of [...streams.keys()]) finish(id); });
  }

  return {
    serve,
    /** The server's 'upgrade': true when it was this channel's (let in or refused). */
    upgrade(req, socket, head) {
      let url;
      try { url = new URL(req.url, `http://${req.headers.host}`); } catch { return false; }
      if (url.pathname !== CHANNEL_PATH) return false;
      const token = url.searchParams.get('token') ?? '';
      if (!tokenValid(token) || !sameSite(req)) {
        socket.end('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n');
        return true;
      }
      server ??= sockets();
      server.handleUpgrade(req, socket, head, ws => serve(ws, { host: req.headers.host, token }));
      return true;
    },
  };
}
