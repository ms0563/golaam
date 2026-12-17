// The pill hears about activity at once (a short phone reply came and went
// between two of its 30-second looks, and "replying on Telegram" never showed).
import { afterAll, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createActivityWatch } from './activity.mjs';

const dir = mkdtempSync(path.join(os.tmpdir(), 'golaam-activity-watch-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const wait = ms => new Promise(r => setTimeout(r, ms));

describe('the activity folder, watched for pages', () => {
  test('a task starting (a file in a task’s folder) tells every page once, soon', async () => {
    // A wider window than 50 ms, and waiting for the event rather than a fixed 400 ms: under a full run's
    // load the system spread one burst's events past 50 ms now and then (found 2026-10-23).
    const watch = createActivityWatch(dir, { debounceMs: 250 });
    let a = 0, b = 0;
    const stopA = watch.listen(() => a++);
    const stopB = watch.listen(() => b++);
    expect(watch.watching).toBe(true);
    mkdirSync(path.join(dir, 'tasks', 't_x'), { recursive: true });
    writeFileSync(path.join(dir, 'tasks', 't_x', 'status'), 'running');
    writeFileSync(path.join(dir, 'tasks', 't_x', 'doing.txt'), 'Reading UNGA.txt');
    for (let i = 0; i < 60 && a < 1; i++) await wait(50);
    await wait(600);
    // A burst of writes is one "changed", not one per file.
    expect(a).toBe(1);
    expect(b).toBe(1);
    stopA();
    stopB();
    // Nobody listening: no folder watch left open.
    expect(watch.watching).toBe(false);
  });
});
