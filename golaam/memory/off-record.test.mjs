import { afterAll, beforeEach, describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { OFF_RECORD_FILE, createOffRecord } from './off-record.mjs';

// Hermetic: every test gets a home of its own under the temp folder.
const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'gn-off-'));
afterAll(() => fs.rmSync(ROOT, { recursive: true, force: true }));
let home;
let off;
let n = 0;
beforeEach(() => {
  home = path.join(ROOT, String(++n));
  off = createOffRecord({ home, now: () => 1000 });
});

describe('the off-the-record list', () => {
  test('a session added is listed at once, on disk, with its chat and folder', () => {
    off.add({ session: 'ses_a', chat: 's_page', cwd: '/g' });
    expect(off.listed('ses_a')).toBe(true);
    expect(JSON.parse(fs.readFileSync(path.join(home, OFF_RECORD_FILE), 'utf8')).chats).toEqual([{ session: 'ses_a', chat: 's_page', cwd: '/g', at: 1000 }]);
    // Another process (the memory plugin) reads the same file.
    expect(createOffRecord({ home }).listed('ses_a')).toBe(true);
    expect(off.ofChat('s_page')?.session).toBe('ses_a');
  });

  test('removed, it is no longer off the record; nothing else changes', () => {
    off.add({ session: 'ses_a' });
    off.add({ session: 'ses_b' });
    off.remove('ses_a');
    expect(off.list().map(c => c.session)).toEqual(['ses_b']);
  });

  test("a helper is off the record through its parent, at any depth", async () => {
    off.add({ session: 'ses_chat' });
    const parents = { ses_helper: 'ses_chat', ses_deeper: 'ses_helper', ses_other: null };
    const parentOf = async id => parents[id] ?? null;
    expect(await off.isOff('ses_deeper', parentOf)).toBe(true);
    expect(await off.isOff('ses_other', parentOf)).toBe(false);
    // Without a way to find parents, only the session itself counts.
    expect(await off.isOff('ses_helper')).toBe(false);
  });

  test('a parent lookup that fails is not off the record, and never throws', async () => {
    off.add({ session: 'ses_chat' });
    expect(await off.isOff('ses_x', async () => { throw new Error('engine gone'); })).toBe(false);
  });

  test('an unreadable list is an empty one', () => {
    fs.mkdirSync(home, { recursive: true });
    fs.writeFileSync(path.join(home, OFF_RECORD_FILE), 'not json');
    expect(off.list()).toEqual([]);
    expect(off.listed('ses_a')).toBe(false);
  });
});
