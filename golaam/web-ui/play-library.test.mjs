import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  MAX_LIST, addToList, applyLibraryAction, cleanLibrary, continueWatching, createPlayLibrary, emptyLibrary,
  inList, libraryView, nearTheEnd, recordProgress, removeFromList, setWatched, titleCard,
} from './play-library.mjs';

const film = { type: 'movie', id: 'tt0063350', name: 'Night of the Living Dead', poster: 'https://images.example/p.jpg', releaseInfo: '1968' };
const show = { type: 'series', id: 'tt9000001', name: 'A show' };

describe("Play's library: what a card keeps", () => {
  test('a title keeps its name, pictures and year; one without a type or id is nothing', () => {
    expect(titleCard(film)).toEqual({ type: 'movie', id: 'tt0063350', name: 'Night of the Living Dead', poster: 'https://images.example/p.jpg', background: '', year: '1968' });
    expect(titleCard({ id: 'x' })).toBeNull();
    expect(titleCard(null)).toBeNull();
  });

  test('a picture that is not a web address is dropped, never kept for the page to load', () => {
    expect(titleCard({ ...film, poster: 'javascript:alert(1)', background: 'file:///C:/secret.jpg' })).toMatchObject({ poster: '', background: '' });
  });

  test('whatever was on disk is cleaned: junk entries and unknown keys go, good ones stay', () => {
    const library = cleanLibrary({
      list: [film, { nope: 1 }, film],
      progress: { a: { ...film, time: 'x' }, b: { ...film, time: 120, updatedAt: 5 } },
      watched: { 'movie:tt1': 9, bad: 3, 'movie:tt2': -1 },
      secret: 'kept nowhere',
    });
    expect(library.list.map(entry => entry.id)).toEqual(['tt0063350']);
    expect(Object.keys(library.progress)).toEqual(['movie:tt0063350']);
    expect(library.watched).toEqual({ 'movie:tt1': 9 });
    expect('secret' in library).toBe(false);
    expect(cleanLibrary('garbage')).toEqual(emptyLibrary());
  });
});

describe('My list', () => {
  test('adding puts a title first; adding it again moves it, never twice', () => {
    let library = addToList(emptyLibrary(), film, 1);
    library = addToList(library, show, 2);
    library = addToList(library, film, 3);
    expect(library.list.map(entry => entry.id)).toEqual(['tt0063350', 'tt9000001']);
    expect(library.list[0].addedAt).toBe(3);
    expect(inList(library, 'movie', 'tt0063350')).toBe(true);
  });

  test('removing takes only that title out', () => {
    const library = removeFromList(addToList(addToList(emptyLibrary(), film, 1), show, 2), 'movie', 'tt0063350');
    expect(library.list.map(entry => entry.id)).toEqual(['tt9000001']);
  });

  test('the list has a ceiling, the oldest leave first', () => {
    let library = emptyLibrary();
    for (let i = 0; i < MAX_LIST + 3; i++) library = addToList(library, { type: 'movie', id: `tt${i}` }, i);
    expect(library.list).toHaveLength(MAX_LIST);
    expect(library.list[0].id).toBe(`tt${MAX_LIST + 2}`);
  });
});

describe('Where you stopped', () => {
  test('the first seconds are a start, not a place', () => {
    const library = emptyLibrary();
    expect(recordProgress(library, { ...film, time: 5, duration: 5760 }, 1)).toBe(library);
  });

  test('a place is kept, and a later one replaces it', () => {
    let library = recordProgress(emptyLibrary(), { ...film, time: 600, duration: 5760 }, 1);
    library = recordProgress(library, { ...film, time: 3730, duration: 5760 }, 2);
    expect(continueWatching(library)).toEqual([expect.objectContaining({ id: 'tt0063350', time: 3730, updatedAt: 2 })]);
  });

  test('near the end, the title is finished: it leaves Continue watching and is marked watched', () => {
    expect(nearTheEnd(5720, 5760)).toBe(true);
    expect(nearTheEnd(5000, 5760)).toBe(false);
    let library = recordProgress(emptyLibrary(), { ...film, time: 600, duration: 5760 }, 1);
    library = recordProgress(library, { ...film, time: 5730, duration: 5760 }, 2);
    expect(continueWatching(library)).toEqual([]);
    expect(libraryView(library).watched).toEqual(['movie:tt0063350']);
  });

  test('a show keeps one place, its newest episode; a finished episode is marked by its own id', () => {
    let library = recordProgress(emptyLibrary(), { ...show, videoId: 'tt9000001:1:2', season: 1, episode: 2, time: 300, duration: 1500 }, 1);
    library = recordProgress(library, { ...show, videoId: 'tt9000001:1:3', season: 1, episode: 3, time: 760, duration: 1500 }, 2);
    expect(continueWatching(library)).toEqual([expect.objectContaining({ videoId: 'tt9000001:1:3', episode: 3 })]);
    library = recordProgress(library, { ...show, videoId: 'tt9000001:1:3', time: 1490, duration: 1500 }, 3);
    expect(libraryView(library).watched).toEqual(['series:tt9000001:1:3']);
  });

  test('Continue watching lists the most recent first', () => {
    let library = recordProgress(emptyLibrary(), { ...film, time: 100 }, 1);
    library = recordProgress(library, { ...show, time: 100 }, 2);
    expect(continueWatching(library).map(entry => entry.id)).toEqual(['tt9000001', 'tt0063350']);
  });
});

describe('Watched marks', () => {
  test('marking a film watched ends its place; unmarking leaves no mark', () => {
    let library = recordProgress(emptyLibrary(), { ...film, time: 900, duration: 5760 }, 1);
    library = setWatched(library, film, true, 2);
    expect(continueWatching(library)).toEqual([]);
    expect(libraryView(setWatched(library, film, false)).watched).toEqual([]);
  });

  test("marking one episode leaves the show's place on another episode alone", () => {
    let library = recordProgress(emptyLibrary(), { ...show, videoId: 'tt9000001:1:3', time: 760 }, 1);
    library = setWatched(library, { ...show, videoId: 'tt9000001:1:1' }, true, 2);
    expect(continueWatching(library)).toHaveLength(1);
    expect(libraryView(library).watched).toEqual(['series:tt9000001:1:1']);
  });
});

describe('The page asks by action', () => {
  test('each action does its one thing; an unknown one changes nothing and says so', () => {
    const start = emptyLibrary();
    expect(applyLibraryAction(start, { action: 'list-add', item: film }, 1).library.list).toHaveLength(1);
    expect(applyLibraryAction(start, { action: 'progress', place: { ...film, time: 60 } }, 1).library.progress['movie:tt0063350'].time).toBe(60);
    expect(applyLibraryAction(start, { action: 'watched', ...film }, 1).library.watched).toEqual({ 'movie:tt0063350': 1 });
    expect(applyLibraryAction(start, { action: 'delete-everything' })).toEqual({ library: start, error: 'Unknown library action.' });
  });
});

describe('Hidden add-ons', () => {
  test('the page sets the whole hidden set; junk keys are dropped, each key once', () => {
    const { library } = applyLibraryAction(emptyLibrary(), { action: 'hidden', keys: ['a', 'a', '', 7, 'b'] });
    expect(libraryView(library).hidden).toEqual(['a', 'b']);
    expect(libraryView(applyLibraryAction(library, { action: 'hidden', keys: [] }).library).hidden).toEqual([]);
  });

  test('a library from before hidden add-ons reads as none hidden', () => {
    expect(cleanLibrary({ list: [] }).hidden).toEqual([]);
    expect(cleanLibrary({ hidden: 'x' }).hidden).toEqual([]);
  });
});

describe('The store', () => {
  let dir;
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'golaam-play-library-')); });
  afterEach(() => { rmSync(dir, { recursive: true, force: true }); });

  test('no file yet reads as an empty library; a change is written to <home>/play/library.json', async () => {
    const file = join(dir, 'play', 'library.json');
    const store = createPlayLibrary({ file: () => file, now: () => 7 });
    expect(await store.read()).toEqual(emptyLibrary());
    await store.update(library => ({ library: addToList(library, film, 7) }));
    expect(JSON.parse(readFileSync(file, 'utf8')).list[0]).toMatchObject({ id: 'tt0063350', addedAt: 7 });
  });

  test('two quick changes both land: the second starts from the first', async () => {
    const store = createPlayLibrary({ file: () => join(dir, 'library.json') });
    await Promise.all([
      store.update((library, now) => ({ library: addToList(library, film, now) })),
      store.update((library, now) => ({ library: addToList(library, show, now) })),
    ]);
    expect((await store.read()).list).toHaveLength(2);
  });

  test('an unreadable file reads as empty and is not crashed on', async () => {
    mkdirSync(join(dir, 'play'), { recursive: true });
    writeFileSync(join(dir, 'play', 'library.json'), '{not json');
    const store = createPlayLibrary({ file: () => join(dir, 'play', 'library.json') });
    expect(await store.read()).toEqual(emptyLibrary());
  });
});

describe('saving while the library is being read (Windows, measured live 2026-11-19)', () => {
  let dir;
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'golaam-play-library-busy-')); });
  afterEach(() => { rmSync(dir, { recursive: true, force: true }); });

  test('a file Windows calls busy is tried again, and the save lands', async () => {
    const { rename } = await import('node:fs/promises');
    let refused = 0;
    const busyTwice = async (from, to) => {
      if (refused < 2) { refused++; throw Object.assign(new Error('operation not permitted'), { code: 'EPERM' }); }
      return rename(from, to);
    };
    const store = createPlayLibrary({ file: () => join(dir, 'library.json'), rename: busyTwice });
    await store.update(library => ({ library: addToList(library, film, 1) }));
    expect(refused).toBe(2);
    expect((await store.read()).list).toHaveLength(1);
  });

  test('another error is not retried; the half-written file is cleaned away', async () => {
    const { replaceFile } = await import('./play-library.mjs');
    const tmp = join(dir, 'x.tmp');
    writeFileSync(tmp, '{}');
    let calls = 0;
    const broken = async () => { calls++; throw Object.assign(new Error('disk gone'), { code: 'EIO' }); };
    await expect(replaceFile(tmp, join(dir, 'x.json'), { rename: broken, wait: async () => {} })).rejects.toThrow('disk gone');
    expect(calls).toBe(1);
    expect(require('node:fs').existsSync(tmp)).toBe(false);
  });
});
