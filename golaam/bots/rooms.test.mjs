import { afterEach, beforeEach, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRooms, roomKey, trimLog } from './rooms.mjs';

let home;
let rooms;
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'gn-room-'));
  rooms = createRooms({ home });
});
afterEach(() => rmSync(home, { recursive: true, force: true }));

test('a member reads only what is new to it, and the room survives a restart', async () => {
  await rooms.append('Launch crew', { kind: 'user', name: 'User' }, 'Plan it');
  expect((await rooms.takeNew('Launch crew', 'kit')).map(e => e.text)).toEqual(['Plan it']);
  await rooms.append('Launch crew', { kind: 'member', name: 'reya' }, 'Three sources.');
  expect((await rooms.takeNew('Launch crew', 'kit')).map(e => e.text)).toEqual(['Three sources.']);
  expect(await rooms.takeNew('Launch crew', 'kit')).toEqual([]);
  const again = createRooms({ home });
  expect((await again.read('Launch crew')).log).toHaveLength(2);
});

test('the log is bounded, and watermarks move with it (Hermes: trimGroupChatLog)', () => {
  const log = Array.from({ length: 100 }, (_, i) => ({ text: String(i) }));
  const out = trimLog(log, { kit: 90, reya: 2 }, 96);
  expect(out.log).toHaveLength(96);
  expect(out.log[0].text).toBe('4');
  expect(out.watermarks).toEqual({ kit: 86, reya: 0 });
});

test('"needs you" when a member writes @user; seen clears it; any label is a safe file name', async () => {
  await rooms.append('A/B: "odd" group', { kind: 'member', name: 'noor' }, '@user €49 or €59?');
  expect(await rooms.needsYouAll(['A/B: "odd" group', 'Other'])).toEqual({ 'A/B: "odd" group': true });
  await rooms.seen('A/B: "odd" group');
  expect(await rooms.needsYouAll(['A/B: "odd" group'])).toEqual({});
  expect(roomKey('A/B: "odd" group')).toMatch(/^[0-9a-f]{16}$/);
});
