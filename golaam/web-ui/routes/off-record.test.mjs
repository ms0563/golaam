import { afterAll, beforeEach, describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createOffRecord } from '../../memory/off-record.mjs';
import { createOffRecordRoutes } from './off-record.mjs';

// Board "One Golaam", step 3: leaving a chat off the record erases it. Over a
// stand-in engine and a throwaway home; nothing leaves this process.
const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'gn-offr-'));
afterAll(() => fs.rmSync(ROOT, { recursive: true, force: true }));
let home;
let n = 0;
let offRecord;
let attachDir;
let steps;
let failDelete;

function engine(held = {}, parents = {}) {
  return {
    forget: chat => steps.push(['forget', chat]),
    sessionFor: chat => held[chat] ?? null,
    async request(route, opts = {}) {
      const asked = /^\/session\/([^/]+)$/.exec(route);
      if (asked && !opts.method) return { id: asked[1], parentID: parents[asked[1]] };
      steps.push([opts.method ?? 'GET', route, opts.directory]);
      if (opts.method === 'DELETE' && failDelete) throw new Error("Golaam's engine answered 500 (DELETE): locked");
      return true;
    },
    async transcript(id, cwd) {
      steps.push(['transcript', id, cwd]);
      return { ok: true, entries: [{ kind: 'user', text: 'a private question' }] };
    },
  };
}
const history = { update: async () => { steps.push(['numbers kept']); } };

beforeEach(() => {
  home = path.join(ROOT, String(++n));
  offRecord = createOffRecord({ home });
  attachDir = path.join(home, 'attachments');
  steps = [];
  failDelete = false;
});

describe('leaving a chat off the record', () => {
  test('its numbers first, then the engine\'s chat in its folder, its attached files, and off the list', async () => {
    offRecord.add({ session: 'ses_off', chat: 's_page', cwd: 'C:/work' });
    fs.mkdirSync(path.join(attachDir, 's_page'), { recursive: true });
    fs.writeFileSync(path.join(attachDir, 's_page', 'scan.pdf'), 'x');
    fs.mkdirSync(path.join(attachDir, 's_other'), { recursive: true });
    const routes = createOffRecordRoutes({ engine: engine(), offRecord, history, attachDir });
    expect(await routes.leave('s_page')).toBe(true);
    expect(steps).toEqual([['numbers kept'], ['forget', 's_page'], ['DELETE', '/session/ses_off', 'C:/work']]);
    expect(fs.existsSync(path.join(attachDir, 's_page'))).toBe(false);
    expect(fs.existsSync(path.join(attachDir, 's_other'))).toBe(true);
    expect(offRecord.list()).toEqual([]);
  });

  test('an ordinary chat left: nothing is erased', async () => {
    const routes = createOffRecordRoutes({ engine: engine(), offRecord, history, attachDir });
    expect(await routes.leave('s_plain')).toBe(false);
    expect(steps).toEqual([]);
  });

  test('the engine could not delete it: it stays listed, and the next sweep erases it', async () => {
    offRecord.add({ session: 'ses_off', chat: 's_page', cwd: 'C:/work' });
    failDelete = true;
    const routes = createOffRecordRoutes({ engine: engine(), offRecord, history, attachDir });
    expect(await routes.leave('s_page')).toBe(false);
    expect(offRecord.list().map(c => c.session)).toEqual(['ses_off']);
    failDelete = false;
    expect(await routes.sweep()).toBe(1);
    expect(offRecord.list()).toEqual([]);
  });

  test('the sweep (Golaam starting or stopping) erases every listed chat, /btw copies too', async () => {
    offRecord.add({ session: 'ses_a', chat: 's_a', cwd: 'C:/a' });
    offRecord.add({ session: 'ses_copy', cwd: 'C:/a' });
    const routes = createOffRecordRoutes({ engine: engine(), offRecord, history, attachDir });
    expect(await routes.sweep()).toBe(2);
    expect(steps.filter(s => s[0] === 'DELETE').map(s => s[1]).sort()).toEqual(['/session/ses_a', '/session/ses_copy']);
    expect(await routes.sweep()).toBe(0);
  });
});

describe('the Next terminal leaving its chat off the record (/offrecord, board v3)', () => {
  test('moved to another chat, a new one or the opening screen: erased; into one of its own helpers: kept', async () => {
    offRecord.add({ session: 'ses_t', cwd: 'C:/work', window: 'w_1' });
    const routes = createOffRecordRoutes({ engine: engine({}, { ses_helper: 'ses_t', ses_deeper: 'ses_helper' }), offRecord, history, attachDir });
    for (const to of ['ses_t', 'ses_helper', 'ses_deeper']) expect(await routes.leaveSession('ses_t', to)).toBe(false);
    expect(offRecord.list().map(c => c.session)).toEqual(['ses_t']);
    expect(await routes.leaveSession('ses_t', 'ses_other')).toBe(true);
    expect(steps).toContainEqual(['DELETE', '/session/ses_t', 'C:/work']);
    expect(offRecord.list()).toEqual([]);
    offRecord.add({ session: 'ses_u', cwd: 'C:/work', window: 'w_1' });
    expect(await routes.leaveSession('ses_u', null)).toBe(true);
  });

  test('an ordinary chat left: nothing is erased', async () => {
    const routes = createOffRecordRoutes({ engine: engine(), offRecord, history, attachDir });
    expect(await routes.leaveSession('ses_plain', 'ses_other')).toBe(false);
    expect(steps).toEqual([]);
  });

  test('its window closed: only that window\'s chats are erased', async () => {
    offRecord.add({ session: 'ses_t1', cwd: 'C:/work', window: 'w_1' });
    offRecord.add({ session: 'ses_t2', cwd: 'C:/work', window: 'w_2' });
    offRecord.add({ session: 'ses_page', chat: 's_page', cwd: 'C:/work' });
    let compacted = 0;
    const routes = createOffRecordRoutes({ engine: engine(), offRecord, history, attachDir, compact: async () => { compacted++; return true; } });
    expect(await routes.leaveWindow('w_1')).toBe(1);
    expect(offRecord.list().map(c => c.session)).toEqual(['ses_t2', 'ses_page']);
    expect(compacted).toBe(1);
    expect(await routes.leaveWindow('w_9')).toBe(0);
    expect(await routes.leaveWindow(null)).toBe(0);
    expect(compacted).toBe(1);
  });
});

describe("the engine's database after an erase (routes/engine-db.mjs)", () => {
  test('emptied of the chat once after a leave, once after a whole sweep; not when nothing was erased', async () => {
    let compacted = 0;
    const compact = async () => { compacted++; return true; };
    offRecord.add({ session: 'ses_a', chat: 's_a', cwd: 'C:/a' });
    const routes = createOffRecordRoutes({ engine: engine(), offRecord, history, attachDir, compact });
    await routes.leave('s_a');
    expect(compacted).toBe(1);
    await routes.leave('s_plain');
    expect(compacted).toBe(1);
    offRecord.add({ session: 'ses_b', chat: 's_b' });
    offRecord.add({ session: 'ses_c', chat: 's_c' });
    await routes.sweep();
    expect(compacted).toBe(2);
    await routes.sweep();
    expect(compacted).toBe(2);
  });
});

describe('GET /api/off-record (the page after a reload)', () => {
  const get = async (routes, chat) => {
    let out = '';
    const handled = await routes.handle({ method: 'GET' }, { writeHead() {}, end: s => { out = s; } }, new URL(`http://x/api/off-record?chat=${chat}`));
    return { handled, json: out ? JSON.parse(out) : null };
  };

  test('the chat the engine holds: on, and drawn again from its own folder', async () => {
    offRecord.add({ session: 'ses_off', chat: 's_page', cwd: 'C:/work' });
    const routes = createOffRecordRoutes({ engine: engine({ s_page: 'ses_off' }), offRecord, history, attachDir });
    const { json } = await get(routes, 's_page');
    expect(json).toEqual({ ok: true, on: true, entries: [{ kind: 'user', text: 'a private question' }] });
    expect(steps).toContainEqual(['transcript', 'ses_off', 'C:/work']);
  });

  test('not held (an ordinary chat, or one left from before a restart): off, nothing shown', async () => {
    offRecord.add({ session: 'ses_old', chat: 's_page', cwd: 'C:/work' });
    const routes = createOffRecordRoutes({ engine: engine(), offRecord, history, attachDir });
    expect((await get(routes, 's_page')).json).toEqual({ ok: true, on: false, entries: [] });
    expect((await get(routes, 's_plain')).json).toEqual({ ok: true, on: false, entries: [] });
    expect((await get(routes, '../x')).json.on).toBe(false);
  });
});
