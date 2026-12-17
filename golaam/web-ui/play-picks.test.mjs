import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { emptyLibrary } from './play-library.mjs';
import { catalogsFor, choosePicks, cleanPicks, createPicksStore, createPicksTool, marksFor, titleLine } from './play-picks.mjs';

// Two add-ons as the user installs them: Cinemeta-like (lists with genres and search) and one that needs a search.
const cinemeta = {
  key: 'cm', manifest: { name: 'Cinemeta', catalogs: [
    { type: 'movie', id: 'top', extra: [{ name: 'genre', options: ['Comedy', 'Horror'] }, { name: 'search' }] },
    { type: 'series', id: 'top', extra: [{ name: 'genre', options: ['Comedy'] }] },
  ] },
};
const searchOnly = { key: 'so', manifest: { name: 'Finder', catalogs: [{ type: 'movie', id: 'find', extra: [{ name: 'search', isRequired: true }] }] } };
const plain = { key: 'pl', manifest: { name: 'Plain', catalogs: [{ type: 'movie', id: 'new' }] } };

const film = (id, name, extra = {}) => ({ id, type: 'movie', name, releaseInfo: '1968', genres: ['Horror'], runtime: '96 min', imdbRating: '7.8', description: 'Strangers hide in a farmhouse.', poster: 'https://img.example/p.jpg', ...extra });

describe('which lists a browse reads', () => {
  test('a type keeps its lists; a list that needs a search is left out of a plain browse', () => {
    expect(catalogsFor([cinemeta, searchOnly, plain], { type: 'movie' }).map(list => `${list.addon.key}/${list.catalog.id}`)).toEqual(['cm/top', 'pl/new']);
  });

  test('a genre is asked of the lists that offer it; the others are read whole and filtered', () => {
    const lists = catalogsFor([cinemeta, plain], { type: 'movie', genre: 'comedy' });
    expect(lists.map(list => [list.catalog.id, list.extra, list.filterGenre])).toEqual([['top', 'genre=Comedy', false], ['new', '', true]]);
  });

  test('words are a search, asked only of lists that search (a required search included)', () => {
    expect(catalogsFor([cinemeta, searchOnly, plain], { query: 'night of' }).map(list => [list.addon.key, list.extra])).toEqual([['cm', 'search=night%20of'], ['so', 'search=night%20of']]);
  });

  test('a hidden add-on gives nothing', () => {
    expect(catalogsFor([cinemeta, plain], {}, ['cm']).map(list => list.addon.key)).toEqual(['pl']);
  });
});

describe('what the model reads', () => {
  test("one line a title, with what the user already did with it", () => {
    let library = emptyLibrary();
    library = { ...library, watched: { 'movie:tt1': 1, 'series:tt2:1:3': 2 }, list: [{ type: 'movie', id: 'tt1' }] };
    expect(marksFor(library, 'movie', 'tt1')).toEqual(['watched', 'on My list']);
    expect(marksFor(library, 'series', 'tt2')).toEqual(['watched some']);
    expect(titleLine(film('tt1', 'Night of the Living Dead'), ['watched'])).toBe('movie:tt1 · Night of the Living Dead (1968) · Horror · 96 min · IMDb 7.8 · watched · "Strangers hide in a farmhouse."');
  });
});

describe('a pick must be a title browse offered', () => {
  const offered = new Map([['movie:tt1', { card: { type: 'movie', id: 'tt1', name: 'A' }, addonKey: 'cm' }]]);

  test('an offered title is kept with its reason; a duplicate once', () => {
    expect(choosePicks([{ id: 'movie:tt1', why: '  A classic.  ' }, { id: 'tt1', why: 'again' }], offered).chosen).toEqual([{ type: 'movie', id: 'tt1', name: 'A', addonKey: 'cm', why: 'A classic.' }]);
  });

  test('a title browse never offered refuses the whole save, and names it', () => {
    expect(choosePicks([{ id: 'movie:tt1', why: 'x' }, { id: 'movie:tt999', why: 'made up' }], offered)).toEqual({
      error: "Not saved: movie:tt999 was not among the titles browse returned. Pick only from browse's list (browse again to see more).",
    });
    expect(choosePicks([], offered).error).toContain('Not saved');
  });
});

describe('the tool, end to end', () => {
  let dir;
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'golaam-play-picks-')); });
  afterEach(() => { rmSync(dir, { recursive: true, force: true }); });

  const tool = (overrides = {}) => {
    const store = createPicksStore({ file: () => join(dir, 'play', 'picks.json') });
    const asked = [];
    const run = createPicksTool({
      readAddons: async () => [cinemeta, plain],
      readLibrary: async () => ({ ...emptyLibrary(), watched: { 'movie:tt2': 1 } }),
      fetchList: async (addon, catalog, extra) => {
        asked.push(`${addon.key}/${catalog.type}/${catalog.id}?${extra}`);
        if (addon.key === 'pl') throw new Error('down');
        return catalog.type === 'movie' ? [film('tt1', 'Night of the Living Dead'), film('tt2', 'Nosferatu', { genres: ['Horror', 'Fantasy'] })] : [{ id: 'tt9', type: 'series', name: 'A show', genres: ['Comedy'] }];
      },
      store,
      now: () => 1000,
      ...overrides,
    });
    return { run, store, asked };
  };

  test('browse lists the titles, marks the watched one, and says a list did not answer', async () => {
    const { run, asked } = tool();
    const out = await run({ action: 'browse', type: 'movie' });
    expect(asked).toEqual(['cm/movie/top?', 'pl/movie/new?']);
    expect(out).toContain('movie:tt1 · Night of the Living Dead (1968)');
    expect(out).toContain('movie:tt2 · Nosferatu (1968) · Horror, Fantasy · 96 min · IMDb 7.8 · watched');
    expect(out).toContain('1 list did not answer.');
  });

  test('pick before browse saves nothing', async () => {
    const { run, store } = tool();
    expect(await run({ action: 'pick', picks: [{ id: 'movie:tt1', why: 'x' }] })).toContain('browse first');
    expect(await store.read()).toBeNull();
  });

  test("browse then pick saves to <home>/play/picks.json; a made-up title saves nothing", async () => {
    const { run, store } = tool();
    await run({ action: 'browse' });
    expect(await run({ action: 'pick', asked: 'a classic', picks: [{ id: 'movie:tt7', why: 'invented' }] })).toContain('Not saved: movie:tt7');
    expect(existsSync(join(dir, 'play', 'picks.json'))).toBe(false);
    const out = await run({ action: 'pick', asked: 'a classic', picks: [{ id: 'movie:tt1', why: 'The one that started it all.' }, { id: 'series:tt9', why: 'Light, for after.' }] });
    expect(out).toContain('Saved 2 picks');
    expect(await store.read()).toEqual({ asked: 'a classic', at: 1000, items: [
      expect.objectContaining({ type: 'movie', id: 'tt1', name: 'Night of the Living Dead', addonKey: 'cm', why: 'The one that started it all.' }),
      expect.objectContaining({ type: 'series', id: 'tt9', addonKey: 'cm', why: 'Light, for after.' }),
    ] });
  });

  test('a genre no list offers says which genres there are', async () => {
    const { run } = tool({ fetchList: async () => [film('tt1', 'X', { genres: ['Drama'] })] });
    const out = await run({ action: 'browse', type: 'movie', genre: 'Western' });
    expect(out).toContain('Nothing came back in Western');
    expect(out).toContain('Genres the lists offer: Comedy, Horror');
  });

  test('no add-ons: it says where to add one', async () => {
    const { run } = tool({ readAddons: async () => [] });
    expect(await run({ action: 'browse' })).toContain('Settings › Play add-ons');
  });

  test('picks on disk are cleaned; a store clears', async () => {
    expect(cleanPicks({ items: [{ type: 'movie', id: 'tt1', name: 'A', why: 'x', poster: 'javascript:1' }, { nope: 1 }] })).toEqual({ asked: '', at: 0, items: [expect.objectContaining({ id: 'tt1', poster: '', why: 'x' })] });
    expect(cleanPicks({ items: [] })).toBeNull();
    const { run, store } = tool();
    await run({ action: 'browse' });
    await run({ action: 'pick', picks: [{ id: 'movie:tt1', why: 'x' }] });
    await store.clear();
    expect(await store.read()).toBeNull();
  });
});
