import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createStorage } from './storage.mjs';

/**
 * What is using the disk, and the very few things safe to remove.
 *
 * Most of this file is about REFUSING. The panel reports on 2 GB of a user's
 * own work — their footage, their applications, the Python environment Studio
 * needs — and offers to delete a narrow slice of it. A rule that is slightly
 * too generous here deletes the source of a video they still have, so the
 * allow-list is tested from the outside, one wrong shape at a time.
 */

let home;
let storage;

/** A file of a given size, so the report has something to measure. */
function file(where, kb = 1) {
  mkdirSync(join(where, '..'), { recursive: true });
  writeFileSync(where, Buffer.alloc(kb * 1024, 7));
}

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'golaam-storage-'));
  storage = createStorage({ configHome: home });
});
afterEach(() => rmSync(home, { recursive: true, force: true }));

describe('what it reports', () => {
  test('names every group, including the ones it will never remove', () => {
    // "What is using my disk" deserves a complete answer, not only the part
    // that happens to be deletable.
    file(join(home, 'studio', 'venv', 'python.exe'), 40);
    file(join(home, 'projects', 'a.jsonl'), 8);
    file(join(home, 'job-search', 'cv.md'), 4);
    return storage.scanStorage().then(({ groups, total }) => {
      const ids = groups.map(g => g.id);
      expect(ids).toContain('studio-venv');
      expect(ids).toContain('chats');
      expect(ids).toContain('job-search');
      expect(total).toBeGreaterThan(50 * 1024);
    });
  });

  test('renders are listed one by one, biggest first', async () => {
    // The unit a person wants to throw away is ONE take, not a project: nine
    // renders of the same video at ~28 MB each is what this exists for.
    file(join(home, 'studio', 'work', 'reel', 'renders', 'v1', 'out.mp4'), 10);
    file(join(home, 'studio', 'work', 'reel', 'renders', 'v2', 'out.mp4'), 30);
    file(join(home, 'studio', 'work', 'reel', 'footage', 'clip.mp4'), 50);

    const { groups } = await storage.scanStorage();
    const renders = groups.find(g => g.id === 'studio-renders');
    expect(renders.items.map(i => i.label)).toEqual(['reel / v2', 'reel / v1']);
    expect(renders.items[0].bytes).toBeGreaterThan(renders.items[1].bytes);
  });

  test('footage counts as sources, not as renders', async () => {
    // They live in the same project folder. Counting footage as a render would
    // invite deleting the thing a video was made FROM.
    file(join(home, 'studio', 'work', 'reel', 'renders', 'v1', 'out.mp4'), 10);
    file(join(home, 'studio', 'work', 'reel', 'footage', 'clip.mp4'), 40);

    const { groups } = await storage.scanStorage();
    expect(groups.find(g => g.id === 'studio-renders').bytes).toBe(10 * 1024);
    expect(groups.find(g => g.id === 'studio-sources').bytes).toBe(40 * 1024);
  });

  test('footage says whether it could be fetched again', async () => {
    // .footage-seen sits at the PROJECT root and lists the stock URLs a render
    // pulled. Its presence is the evidence that these clips came from a
    // catalogue rather than from the user's own camera.
    file(join(home, 'studio', 'work', 'stocky', 'footage', '01.mp4'), 10);
    file(join(home, 'studio', 'work', 'stocky', '.footage-seen'), 1);
    file(join(home, 'studio', 'work', 'mine', 'footage', '01.mp4'), 10);

    const { groups } = await storage.scanStorage();
    const items = groups.find(g => g.id === 'studio-sources').items;
    expect(items.find(i => i.label.startsWith('stocky')).note).toMatch(/stock/i);
    expect(items.find(i => i.label.startsWith('mine')).note).toMatch(/your own/i);
  });

  test('an empty home reports nothing rather than failing', async () => {
    const { total, groups } = await storage.scanStorage();
    expect(total).toBe(0);
    expect(groups.every(g => g.bytes === 0)).toBe(true);
  });
});

describe('what it will remove', () => {
  test('one render, and the bytes it freed', async () => {
    const render = join(home, 'studio', 'work', 'reel', 'renders', 'v1');
    file(join(render, 'out.mp4'), 12);
    const result = await storage.removeStorageItem(render);
    expect(result.removed).toBe(true);
    expect(result.bytes).toBe(12 * 1024);
    expect(existsSync(render)).toBe(false);
  });

  test("a project's footage, which is the biggest thing here", async () => {
    // This was refused at first, on the grounds that deleting the source of a
    // video you still have is a bad trade. True of a seller's own clips; wrong
    // about 885 MB of stock .mp4 that a recorded URL list can restore. The user
    // needs the DISTINCTION, not the refusal — so both are offered, and the
    // row says which it is.
    const footage = join(home, 'studio', 'work', 'reel', 'footage');
    file(join(footage, '01.mp4'), 20);
    expect((await storage.removeStorageItem(footage)).removed).toBe(true);
    expect(existsSync(footage)).toBe(false);
  });

  test('removing footage leaves the project, its renders and its credits', async () => {
    const project = join(home, 'studio', 'work', 'reel');
    file(join(project, 'footage', '01.mp4'), 20);
    file(join(project, 'renders', 'v1', 'out.mp4'), 5);
    file(join(project, 'CREDITS.md'), 1);
    file(join(project, '.footage-seen'), 1);
    await storage.removeStorageItem(join(project, 'footage'));
    expect(existsSync(join(project, 'renders', 'v1', 'out.mp4'))).toBe(true);
    expect(existsSync(join(project, 'CREDITS.md'))).toBe(true);
    // The manifest outlives the clips on purpose: it is what makes them
    // fetchable again.
    expect(existsSync(join(project, '.footage-seen'))).toBe(true);
  });

  test('a cache, which is rebuilt on demand', async () => {
    const cache = join(home, 'studio', 'voice-cache');
    file(join(cache, 'said.wav'), 3);
    expect((await storage.removeStorageItem(cache)).removed).toBe(true);
    expect(existsSync(cache)).toBe(false);
  });
});

describe('what it refuses', () => {
  const cases = [
    ['the Python environment Studio needs', h => join(h, 'studio', 'venv')],
    ['the transcripts', h => join(h, 'projects')],
    ["the user's job-search documents", h => join(h, 'job-search')],
    ['pictures, which the gallery owns', h => join(h, 'pictures')],
    ['a whole studio project', h => join(h, 'studio', 'work', 'reel')],
    ['the renders folder itself, not one render', h => join(h, 'studio', 'work', 'reel', 'renders')],
    ['the config home', h => h],
    ['a climb out of it', h => join(h, 'studio', 'work', '..', '..', '..', 'elsewhere')],
  ];

  for (const [what, make] of cases) {
    test(`${what}`, async () => {
      const target = make(home);
      file(join(target, 'keep.bin'), 2);
      const result = await storage.removeStorageItem(target);
      expect(result.removed).toBe(false);
      expect(result.note).toMatch(/may remove|path required/);
      expect(existsSync(target)).toBe(true);
    });
  }

  test('an empty path', async () => {
    expect((await storage.removeStorageItem('')).removed).toBe(false);
    expect((await storage.removeStorageItem(undefined)).removed).toBe(false);
  });

  test('a sibling whose name merely starts the same', async () => {
    // `work-old` shares a prefix with `work`. A startsWith test without the
    // separator lets a render inside it through.
    const sneaky = join(home, 'studio', 'work-old', 'reel', 'renders', 'v1');
    file(join(sneaky, 'out.mp4'), 1);
    expect((await storage.removeStorageItem(sneaky)).removed).toBe(false);
    expect(existsSync(sneaky)).toBe(true);
  });
});
