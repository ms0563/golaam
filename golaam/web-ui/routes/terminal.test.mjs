import { describe, expect, test } from 'bun:test';
import { createTerminalRoutes, isSessionID } from './terminal.mjs';

function call(routes, { method = 'POST', path = '/api/terminal/mode', body } = {}) {
  let status = 0;
  let out = null;
  const res = { writeHead: s => { status = s; }, end: text => { out = JSON.parse(text); } };
  const req = { method, body };
  return routes.handle(req, res, new URL(`http://x${path}`)).then(handled => ({ handled, status, out }));
}

describe('POST /api/terminal/mode', () => {
  const seen = [];
  const routes = createTerminalRoutes({
    readJson: async req => req.body,
    setMode: async (sessionID, mode) => { seen.push([sessionID, mode]); return { mode, agent: mode === 'plan' ? 'plan' : 'build' }; },
  });

  test("sets the chat's mode and says which agent to send with", async () => {
    expect(await call(routes, { body: { sessionID: 'ses_abc123XYZ', mode: 'plan' } })).toEqual({ handled: true, status: 200, out: { ok: true, mode: 'plan', agent: 'plan' } });
    expect(seen).toEqual([['ses_abc123XYZ', 'plan']]);
  });

  test('refuses what is not a chat or not a mode, without touching the engine', async () => {
    seen.length = 0;
    for (const body of [{ sessionID: '../x', mode: 'plan' }, { sessionID: 'ses_abc123XYZ', mode: 'yolo' }, {}]) {
      const r = await call(routes, { body });
      expect([r.handled, r.status, r.out.ok]).toEqual([true, 400, false]);
    }
    expect(seen).toEqual([]);
  });

  test("an engine failure is said plainly, in Golaam's words", async () => {
    const failing = createTerminalRoutes({ readJson: async req => req.body, setMode: async () => { throw new Error('boom'); } });
    const r = await call(failing, { body: { sessionID: 'ses_abc123XYZ', mode: 'default' } });
    expect(r.status).toBe(502);
    expect(r.out.error).toBe('Golaam could not set the mode: boom');
  });

  test('other paths and methods are not its business', async () => {
    expect((await call(routes, { method: 'GET' })).handled).toBe(false);
    expect((await call(routes, { path: '/api/other', body: {} })).handled).toBe(false);
  });
});

test('isSessionID', () => {
  expect(isSessionID('ses_ee80a188affearWeclFosP9Zam')).toBe(true);
  expect(isSessionID('ses_')).toBe(false);
  expect(isSessionID('chat1')).toBe(false);
  expect(isSessionID(42)).toBe(false);
});

describe('POST /api/terminal/off-record (board "Off the record" v3: /offrecord)', () => {
  // L4 (2026-10-31): 'C:/work/notes' is a full path only on Windows; on macOS and Linux it was rightly
  // refused. A full path as each system writes one.
  const win = process.platform === 'win32';
  const NOTES = win ? 'C:/work/notes' : '/work/notes';
  const WORK = win ? 'C:/work' : '/work';
  const seen = [];
  const routes = createTerminalRoutes({
    readJson: async req => req.body,
    setMode: async () => ({}),
    offRecord: {
      start: async ({ cwd, window }) => { seen.push(['start', cwd, window]); return { sessionID: 'ses_off123' }; },
      leave: async (sessionID, to) => { seen.push(['leave', sessionID, to]); return true; },
    },
  });

  test("starts one in the terminal's folder, for its window", async () => {
    const r = await call(routes, { path: '/api/terminal/off-record', body: { directory: NOTES, window: 'w_abc' } });
    expect(r).toEqual({ handled: true, status: 200, out: { ok: true, sessionID: 'ses_off123' } });
    expect(seen.pop()).toEqual(['start', NOTES, 'w_abc']);
  });

  test('refuses a folder that is not a full path, or a window that is not plain letters', async () => {
    for (const body of [{ directory: 'notes', window: 'w_abc' }, { directory: WORK, window: '../x' }, { window: 'w_abc' }]) {
      const r = await call(routes, { path: '/api/terminal/off-record', body });
      expect([r.status, r.out.ok]).toEqual([400, false]);
    }
    expect(seen).toEqual([]);
  });

  test('leaving it: where the terminal went (another chat, or none)', async () => {
    expect((await call(routes, { path: '/api/terminal/off-record/leave', body: { sessionID: 'ses_off123', to: 'ses_next456' } })).out).toEqual({ ok: true, erased: true });
    expect((await call(routes, { path: '/api/terminal/off-record/leave', body: { sessionID: 'ses_off123', to: null } })).out).toEqual({ ok: true, erased: true });
    expect(seen.splice(0)).toEqual([['leave', 'ses_off123', 'ses_next456'], ['leave', 'ses_off123', null]]);
    const bad = await call(routes, { path: '/api/terminal/off-record/leave', body: { sessionID: '../x' } });
    expect(bad.status).toBe(400);
    expect(seen).toEqual([]);
  });
});
