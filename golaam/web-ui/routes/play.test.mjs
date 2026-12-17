import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createPlayRoutes } from './play.mjs';

// The add-ons are fakes answering by URL, handed in as fetchJson; addons.json
// is written for real, into a throwaway GOLAAM_CONFIG_DIR. The address guard
// is the real one: 127.0.0.1 and a LAN address need no network to refuse.
const TOKEN = 'play-test-token';
const EXAMPLE = 'https://addon.example/manifest.json';
const OTHER = 'https://other.example/manifest.json';
const manifest = (id, name, extra = {}) => ({
  id, name, version: '1.0.0',
  resources: ['catalog', 'meta', 'stream', 'subtitles'], types: ['movie'],
  catalogs: [{ type: 'movie', id: 'top', name: 'Top', extra: [{ name: 'search' }] }],
  ...extra,
});
const HASH = '0123456789abcdef0123456789abcdef01234567';

let dir;
let savedHome;
let answers;
let asked;

function routes({ fake = true, restartEngine } = {}) {
  return createPlayRoutes({
    restartEngine,
    // As server.js's readJson: {} for an empty body, a rejection for bad JSON.
    readJson: async req => (req.body ? JSON.parse(req.body) : {}),
    token: TOKEN,
    fetchJson: fake
      ? async url => {
          asked.push(String(url));
          const answer = answers[String(url)];
          if (answer === undefined) throw new Error(`no fake answer for ${url}`);
          if (answer instanceof Error) throw answer;
          return structuredClone(answer);
        }
      : undefined,
  });
}

function response() {
  return {
    status: 0, json: undefined, headersSent: false, writableEnded: false,
    writeHead(status) { this.status = status; this.headersSent = true; return this; },
    end(body = '') { this.writableEnded = true; this.json = body ? JSON.parse(String(body)) : undefined; return this; },
    once() { return this; },
  };
}

async function request(api, method, path, body) {
  const res = response();
  const handled = await api.handle(
    { method, headers: {}, body: body === undefined ? '' : typeof body === 'string' ? body : JSON.stringify(body) },
    res,
    new URL(`http://x${path}`),
  );
  return { handled, status: res.status, json: res.json };
}

const saved = () => {
  const file = join(dir, 'play', 'addons.json');
  return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')).addons : null;
};

async function install(api, url = EXAMPLE) {
  const { json } = await request(api, 'POST', '/api/play/addons', { manifestUrl: url });
  return json.addon.key;
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'golaam-play-'));
  savedHome = process.env.GOLAAM_CONFIG_DIR;
  process.env.GOLAAM_CONFIG_DIR = dir;
  answers = { [EXAMPLE]: manifest('example', 'Example'), [OTHER]: manifest('other', 'Other') };
  asked = [];
});
afterEach(() => {
  if (savedHome === undefined) delete process.env.GOLAAM_CONFIG_DIR;
  else process.env.GOLAAM_CONFIG_DIR = savedHome;
  rmSync(dir, { recursive: true, force: true });
});

describe('which requests are Play’s', () => {
  test('only /api/play/ paths it knows; anything else falls through to the server', async () => {
    const api = routes();
    expect((await request(api, 'GET', '/api/research')).handled).toBe(false);
    expect((await request(api, 'GET', '/api/play/nothing')).handled).toBe(false);
    expect((await request(api, 'PUT', '/api/play/addons')).handled).toBe(false);
    expect((await request(api, 'GET', '/api/play/addons')).handled).toBe(true);
  });
});

describe('installing an add-on', () => {
  test('saves it by its manifest URL, and installing it again keeps one copy', async () => {
    const api = routes();
    const first = await request(api, 'POST', '/api/play/addons', { manifestUrl: 'https://addon.example' });
    expect(first.status).toBe(200);
    expect(asked).toEqual([EXAMPLE]);
    expect(first.json.addon).toMatchObject({ manifest: { name: 'Example' }, host: 'addon.example' });
    await request(api, 'POST', '/api/play/addons', { manifestUrl: EXAMPLE });
    expect(saved().map(a => [a.manifestUrl, a.key])).toEqual([[EXAMPLE, first.json.addon.key]]);
  });

  test('the page is told the host only: a personalised URL can carry an account key', async () => {
    const url = 'https://addon.example/SECRET-ACCOUNT-KEY/manifest.json';
    answers[url] = manifest('example', 'Example');
    const api = routes();
    await install(api, url);
    const listed = await request(api, 'GET', '/api/play/addons');
    expect(JSON.stringify(listed.json)).not.toContain('SECRET-ACCOUNT-KEY');
    expect(listed.json.addons[0].host).toBe('addon.example');
  });

  test('refuses no URL, plain HTTP and a manifest offering nothing, saving nothing', async () => {
    const api = routes();
    expect((await request(api, 'POST', '/api/play/addons', {})).json.error).toBe('A manifest URL is required.');
    expect((await request(api, 'POST', '/api/play/addons', { manifestUrl: 'http://addon.example/manifest.json' })).json.error)
      .toBe('Addon URLs must use HTTPS.');
    answers[EXAMPLE] = manifest('example', 'Example', { resources: [] });
    expect((await request(api, 'POST', '/api/play/addons', { manifestUrl: EXAMPLE })).json.error)
      .toBe('Manifest declares no supported resources.');
    expect(asked).toEqual([EXAMPLE]);
    expect(saved()).toBeNull();
  });

  test('the real fetcher will not reach this computer or the local network', async () => {
    const api = routes({ fake: false });
    for (const host of ['127.0.0.1', '192.168.1.10']) {
      const { status, json } = await request(api, 'POST', '/api/play/addons', { manifestUrl: `https://${host}/manifest.json` });
      expect({ status, error: json.error }).toEqual({ status: 400, error: 'Addon host must resolve only to public addresses.' });
    }
  });

  test('removing: an unknown key is a 404; a known one leaves the list', async () => {
    const api = routes();
    const key = await install(api);
    expect((await request(api, 'DELETE', '/api/play/addons?key=nope')).status).toBe(404);
    expect((await request(api, 'DELETE', `/api/play/addons?key=${key}`)).json).toEqual({ ok: true, addons: [] });
    expect(saved()).toEqual([]);
  });
});

describe('catalogues and search', () => {
  test("a catalogue is asked at the add-on's own address, and titles without an id are dropped", async () => {
    const api = routes();
    const key = await install(api);
    answers['https://addon.example/catalog/movie/top/search=matrix.json'] = {
      metas: [{ imdb_id: 'tt0133093', name: 'The Matrix' }, { name: 'no id at all' }],
    };
    const { json } = await request(api, 'GET', `/api/play/catalog?addon=${key}&type=movie&catalog=top&search=matrix`);
    expect(json.metas).toEqual([{ imdb_id: 'tt0133093', name: 'The Matrix', id: 'tt0133093', type: 'movie' }]);
    expect((await request(api, 'GET', `/api/play/catalog?addon=${key}&type=movie&catalog=nope`)).status).toBe(404);
  });

  test('search asks every searchable catalogue, lists a title once, and counts the ones that failed', async () => {
    const api = routes();
    await install(api);
    await install(api, OTHER);
    answers['https://addon.example/catalog/movie/top/search=matrix.json'] = { metas: [{ id: 'tt0133093', type: 'movie', name: 'The Matrix' }] };
    answers['https://other.example/catalog/movie/top/search=matrix.json'] = new Error('down');
    const { json } = await request(api, 'GET', '/api/play/search?q=matrix');
    expect(json.metas.map(m => [m.meta.name, m.addon.manifest.name])).toEqual([['The Matrix', 'Example']]);
    expect(json.unavailable).toBe(1);
    expect((await request(api, 'GET', '/api/play/search?q=m')).status).toBe(400);
  });

  test('a catalogue that answers every search with its usual list is left out, and named', async () => {
    // HdHub, for real: four catalogues declare search, and "Pirates of the
    // Caribbean" and "zzzzqqq" both get its featured list back.
    const api = routes();
    await install(api);
    await install(api, OTHER);
    const featured = { metas: [{ id: 'tt32321803', type: 'movie', name: 'The Get Out' }, { id: 'tt36893729', type: 'movie', name: 'Ice Cream Man' }] };
    answers['https://addon.example/catalog/movie/top/search=pirates.json'] = { metas: [{ id: 'tt0325980', type: 'movie', name: 'Pirates of the Caribbean: The Curse of the Black Pearl' }] };
    answers['https://addon.example/catalog/movie/top.json'] = { metas: [{ id: 'tt0111161', type: 'movie', name: 'The Shawshank Redemption' }] };
    answers['https://other.example/catalog/movie/top/search=pirates.json'] = featured;
    answers['https://other.example/catalog/movie/top.json'] = featured;
    const { json } = await request(api, 'GET', '/api/play/search?q=pirates');
    expect(json.metas.map(m => m.meta.name)).toEqual(['Pirates of the Caribbean: The Curse of the Black Pearl']);
    expect(json.ignored.map(i => i.addon.manifest.name)).toEqual(['Other']);
  });

  test('results come best match first, not in add-on install order', async () => {
    const api = routes();
    await install(api);
    await install(api, OTHER);
    answers['https://addon.example/catalog/movie/top/search=the%20matrix.json'] = { metas: [
      { id: 'tt0106062', type: 'movie', name: 'Matrix of Evil' },
      { id: 'tt0234215', type: 'movie', name: 'The Matrix Reloaded' },
    ] };
    answers['https://other.example/catalog/movie/top/search=the%20matrix.json'] = { metas: [{ id: 'tt0133093', type: 'movie', name: 'The Matrix' }] };
    const { json } = await request(api, 'GET', '/api/play/search?q=the%20matrix');
    expect(json.metas.map(m => m.meta.name)).toEqual(['The Matrix', 'The Matrix Reloaded', 'Matrix of Evil']);
  });

  test('details come from the add-on the page asked first, when it has them', async () => {
    const api = routes();
    await install(api);
    const other = await install(api, OTHER);
    answers['https://addon.example/meta/movie/tt1.json'] = { meta: { id: 'tt1', name: 'From Example' } };
    answers['https://other.example/meta/movie/tt1.json'] = { meta: { id: 'tt1', name: 'From Other' } };
    const { json } = await request(api, 'GET', `/api/play/meta?type=movie&id=tt1&addon=${other}`);
    expect([json.meta.name, json.addon.manifest.name]).toEqual(['From Other', 'Other']);
  });
});

describe('streams and subtitles', () => {
  test('a magnet becomes an info hash with its trackers; subtitles are HTTPS only and carry the token', async () => {
    const api = routes();
    await install(api);
    answers['https://addon.example/stream/movie/tt1.json'] = {
      streams: [
        { name: 'Torrent', url: `magnet:?xt=urn:btih:${HASH}&tr=udp://tracker.example:1337/announce` },
        {
          name: 'Direct', url: 'https://cdn.example/film.mp4',
          subtitles: [{ url: 'https://subs.example/en.vtt', lang: 'eng' }, { url: 'http://subs.example/insecure.vtt' }],
        },
      ],
    };
    const { json } = await request(api, 'GET', '/api/play/streams?type=movie&id=tt1');
    const torrent = json.streams.find(s => s.name === 'Torrent');
    const direct = json.streams.find(s => s.name === 'Direct');
    expect(torrent.infoHash).toBe(HASH);
    expect(torrent.sources).toContain('udp://tracker.example:1337/announce');
    expect(direct.subtitles.map(s => s.lang)).toEqual(['eng']);
    expect(new URL(direct.subtitles[0].proxiedUrl, 'http://x').searchParams.get('token')).toBe(TOKEN);
    expect(typeof direct.playability).toBe('string');
  });

  test('the subtitle list goes through the same rules', async () => {
    const api = routes();
    await install(api);
    answers['https://addon.example/subtitles/movie/tt1.json'] = {
      subtitles: [{ url: 'https://subs.example/fr.vtt', lang: 'fre' }, { url: 'file:///etc/passwd' }],
    };
    const { json } = await request(api, 'GET', '/api/play/subtitles?type=movie&id=tt1');
    expect(json.subtitles.map(s => s.lang)).toEqual(['fre']);
  });

  test('media and subtitle files will not be fetched from this computer or the local network', async () => {
    const api = routes();
    const cases = [
      ['/api/play/media?url=not-a-url', 'Invalid media URL.'],
      [`/api/play/media?url=${encodeURIComponent('ftp://cdn.example/film.mp4')}`, 'Media URLs must be credential-free HTTP(S) URLs.'],
      [`/api/play/media?url=${encodeURIComponent('http://127.0.0.1:3737/api/chat')}`, 'Addon host must resolve only to public addresses.'],
      [`/api/play/subtitle?url=${encodeURIComponent('http://192.168.1.10/x.vtt')}`, 'Addon host must resolve only to public addresses.'],
    ];
    for (const [path, error] of cases) {
      const { status, json } = await request(api, 'GET', path);
      expect({ path, status, error: json.error }).toEqual({ path, status: 502, error });
    }
  });
});

describe('P2P', () => {
  test('nothing starts without an explicit confirmation, or with a bad info hash', async () => {
    const api = routes();
    expect((await request(api, 'POST', '/api/play/p2p/start', { infoHash: HASH })).json.error)
      .toBe('P2P playback requires explicit confirmation.');
    const bad = await request(api, 'POST', '/api/play/p2p/start', { confirmed: true, infoHash: 'nope' });
    expect([bad.status, bad.json.error]).toEqual([400, 'This addon returned an invalid torrent info hash.']);
  });

  test('an unknown session: status and tracks 404, stop 404, video still loading', async () => {
    const api = routes();
    expect((await request(api, 'GET', '/api/play/p2p/status?id=nope')).status).toBe(404);
    expect((await request(api, 'GET', '/api/play/p2p/tracks?id=nope')).status).toBe(404);
    expect((await request(api, 'DELETE', '/api/play/p2p?id=nope')).json).toEqual({ ok: false });
    const video = await request(api, 'GET', '/api/play/p2p/video?id=nope');
    expect([video.handled, video.status]).toEqual([true, 425]);
  });
});

describe("Play's library route (My list, where you stopped)", () => {
  const film = { type: 'movie', id: 'tt0063350', name: 'Night of the Living Dead' };

  test('an empty home answers an empty library', async () => {
    const { status, json } = await request(routes(), 'GET', '/api/play/library');
    expect([status, json]).toEqual([200, { ok: true, list: [], continue: [], progress: {}, watched: [], hidden: [] }]);
  });

  test('a change is kept in <home>/play/library.json and answered whole', async () => {
    const api = routes();
    const added = await request(api, 'POST', '/api/play/library', { action: 'list-add', item: film });
    expect(added.json.list.map(entry => entry.id)).toEqual(['tt0063350']);
    await request(api, 'POST', '/api/play/library', { action: 'progress', place: { ...film, time: 600, duration: 5760 } });
    const again = await request(routes(), 'GET', '/api/play/library');
    expect(again.json.continue).toEqual([expect.objectContaining({ id: 'tt0063350', time: 600 })]);
    expect(existsSync(join(dir, 'play', 'library.json'))).toBe(true);
  });

  test('an unknown action or a bad body changes nothing and says so', async () => {
    const api = routes();
    expect((await request(api, 'POST', '/api/play/library', { action: 'wipe' })).json).toEqual({ ok: false, error: 'Unknown library action.' });
    expect((await request(api, 'POST', '/api/play/library', '{bad')).status).toBe(400);
    expect(existsSync(join(dir, 'play', 'library.json'))).toBe(false);
  });
});

describe("Golaam's picks (play_picks, through the server)", () => {
  const LIST = 'https://addon.example/catalog/movie/top.json';
  const film = (id, name) => ({ id, type: 'movie', name, genres: ['Horror'], releaseInfo: '1922', poster: 'https://img.example/p.jpg' });

  test('browse reads the add-ons own lists; pick keeps only what browse offered; the page reads and clears them', async () => {
    const api = routes();
    await install(api);
    answers[LIST] = { metas: [film('tt0013442', 'Nosferatu'), film('tt0017925', 'The General')] };
    const tool = async args => (await request(api, 'POST', '/api/play/picks/tool', { args })).json.output;

    const browsed = await tool({ action: 'browse', type: 'movie' });
    expect(browsed).toContain('movie:tt0013442 · Nosferatu (1922) · Horror');
    expect(asked).toContain(LIST);
    expect(await tool({ action: 'pick', picks: [{ id: 'movie:tt9999999', why: 'made up' }] })).toContain('Not saved');
    expect((await request(api, 'GET', '/api/play/picks')).json).toEqual({ ok: true, picks: null });

    expect(await tool({ action: 'pick', asked: 'a silent classic', picks: [{ id: 'movie:tt0013442', why: 'The first vampire on film.' }] })).toContain('Saved 1 pick');
    const shown = (await request(routes(), 'GET', '/api/play/picks')).json;
    expect(shown.picks.asked).toBe('a silent classic');
    expect(shown.picks.items).toEqual([expect.objectContaining({ id: 'tt0013442', name: 'Nosferatu', why: 'The first vampire on film.', addon: expect.objectContaining({ manifest: expect.objectContaining({ name: 'Example' }) }) })]);

    expect((await request(api, 'DELETE', '/api/play/picks')).json).toEqual({ ok: true, picks: null });
    expect(existsSync(join(dir, 'play', 'picks.json'))).toBe(false);
  });

  test('an add-on hidden on Home gives no picks', async () => {
    const api = routes();
    const key = await install(api);
    answers[LIST] = { metas: [film('tt0013442', 'Nosferatu')] };
    await request(api, 'POST', '/api/play/library', { action: 'hidden', keys: [key] });
    const out = (await request(api, 'POST', '/api/play/picks/tool', { args: { action: 'browse' } })).json.output;
    expect(out).toContain('No list');
    expect(asked).not.toContain(LIST);
  });

  test('the engine starts again only when the first add-on with lists comes, or the last goes', async () => {
    const restarts = [];
    const api = routes({ restartEngine: async () => { restarts.push('restart'); } });
    const first = await install(api);
    expect(restarts).toHaveLength(1);
    const second = await install(api, OTHER);
    expect(restarts).toHaveLength(1);
    await request(api, 'DELETE', `/api/play/addons?key=${first}`);
    expect(restarts).toHaveLength(1);
    await request(api, 'DELETE', `/api/play/addons?key=${second}`);
    expect(restarts).toHaveLength(2);
  });
});
