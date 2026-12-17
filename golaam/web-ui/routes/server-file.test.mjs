import { afterEach, beforeEach, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { noteEngine, readServerFile, removeServerFile, SERVER_FILE, writeServerFile } from './server-file.mjs';

let home;
beforeEach(() => { home = mkdtempSync(join(tmpdir(), 'gn-srvfile-')); });
afterEach(() => rmSync(home, { recursive: true, force: true }));

test("Golaam running: where it is and its token, for the app launcher, in the home folder", () => {
  writeServerFile(home, { port: 3747, token: 'abc123', pid: 4242, now: 1000 });
  expect(readServerFile(home)).toEqual({ port: 3747, token: 'abc123', pid: 4242, url: 'http://127.0.0.1:3747/', startedAt: 1000 });
  expect(JSON.parse(readFileSync(join(home, SERVER_FILE), 'utf8')).token).toBe('abc123');
  // Only its owner may read it (where the system keeps such modes).
  if (process.platform !== 'win32') expect(statSync(join(home, SERVER_FILE)).mode & 0o077).toBe(0);
});

test("the engine's address and password join it once the engine runs, for the Golaam terminal; a restart replaces them", () => {
  writeServerFile(home, { port: 3747, token: 'abc', pid: 7, now: 1 });
  expect(readServerFile(home).engine).toBeUndefined();
  noteEngine(home, { url: 'http://127.0.0.1:4096', password: 'pw1' }, 7);
  expect(readServerFile(home)).toMatchObject({ port: 3747, token: 'abc', engine: { url: 'http://127.0.0.1:4096', password: 'pw1' } });
  noteEngine(home, { url: 'http://127.0.0.1:5000', password: 'pw1' }, 7);
  expect(readServerFile(home).engine.url).toBe('http://127.0.0.1:5000');
  // Another Golaam's file is not ours to change.
  noteEngine(home, { url: 'http://127.0.0.1:6000', password: 'x' }, 8);
  expect(readServerFile(home).engine.url).toBe('http://127.0.0.1:5000');
});

test('a Golaam that stopped removes it; another one\'s file is left alone; nothing there reads as null', () => {
  writeServerFile(home, { port: 3747, token: 't', pid: 1 });
  removeServerFile(home, 2);
  expect(readServerFile(home)?.pid).toBe(1);
  removeServerFile(home, 1);
  expect(readServerFile(home)).toBeNull();
  writeFileSync(join(home, SERVER_FILE), 'not json');
  expect(readServerFile(home)).toBeNull();
  writeFileSync(join(home, SERVER_FILE), JSON.stringify({ port: 'x', token: 't', pid: 1 }));
  expect(readServerFile(home)).toBeNull();
});
