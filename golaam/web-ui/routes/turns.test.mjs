import { describe, expect, test } from 'bun:test';
import { isSafeSessionId, makeSSE, newClientSessionId } from './turns.mjs';

describe('a chat id and its stream', () => {
  test("a new session id is one the upload route accepts; a crafted one is refused", () => {
    expect(isSafeSessionId(newClientSessionId())).toBe(true);
    for (const bad of ['../../etc', 'a b', 'x'.repeat(65), '', 42, undefined]) expect(isSafeSessionId(bad)).toBe(false);
  });

  test('the event stream: one "event:" and one "data:" line per event', () => {
    const res = { head: null, out: '', writeHead(status, headers) { this.head = [status, headers]; }, write(s) { this.out += s; }, end() { this.ended = true; } };
    const sse = makeSSE(res);
    sse.send('permission_request', { id: 'p1' });
    sse.end();
    expect(res.head).toEqual([200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', 'Connection': 'keep-alive' }]);
    expect(res.out).toBe('event: permission_request\ndata: {"id":"p1"}\n\n');
    expect(res.ended).toBe(true);
  });
});
