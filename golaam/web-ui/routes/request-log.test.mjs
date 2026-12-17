import { describe, expect, test } from 'bun:test';
import { requestLine } from './request-log.mjs';

// Found live (board "Off the record" v3, 2026-10-27): logs/golaam.log kept a /research
// topic typed in a chat off the record after the chat was erased: the line held the
// whole address, and an address can carry what the user typed.
describe("the server's line per request (logs/golaam.log)", () => {
  test('the method, the path, the answer and the time; never the query', () => {
    expect(requestLine({ method: 'POST', url: '/api/research/start?topic=my+landlord&session=ses_x' }, 409, 12)).toBe('POST /api/research/start -> 409 (12ms)');
    expect(requestLine({ method: 'GET', url: '/api/history?q=secret' }, 200, 3)).toBe('GET /api/history -> 200 (3ms)');
    expect(requestLine({ method: 'GET', url: '/api/alive' }, 200, 1)).toBe('GET /api/alive -> 200 (1ms)');
    expect(requestLine({ method: 'GET' }, 404, 0)).toBe('GET  -> 404 (0ms)');
  });
});
