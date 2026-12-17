import { describe, expect, test } from 'bun:test';
import {
  bigPictureTitles, browsableLists, dateLabel, durationLabel, endsAtLabel, episodeCode, episodesOf, initials,
  leftLabel, listsForTab, nextEpisode, pageTarget, PLAY_ASKS, plainText, seasonsOf, titleFacts, worthResuming,
} from './play-model.mjs';

// Cinemeta's own answer for a public-domain film (2026-11-19), trimmed.
const NOTLD = {
  id: 'tt0063350', type: 'movie', name: 'Night of the Living Dead', releaseInfo: '1968', runtime: '96 min', imdbRating: '7.8',
  genres: ['Horror', 'Thriller'], director: ['George A. Romero'], writer: ['John A. Russo', 'George A. Romero'],
  cast: ['Duane Jones', 'Judith O&apos;Dea', 'Karl Hardman'], country: 'United States', awards: '7 wins total',
  released: '1968-10-04T00:00:00.000Z', background: 'https://images.example/bg', logo: 'https://images.example/logo',
  trailers: [{ source: 'DIuI6T48Sj0', type: 'Trailer' }, { source: 'not a youtube id!', type: 'Trailer' }],
};

describe("what a title says", () => {
  test('entities inside the add-on\'s plain text are read as the letters they stand for', () => {
    expect(plainText('Judith O&apos;Dea &amp; friends &#233;&#x00e9;')).toBe("Judith O'Dea & friends éé");
    expect(plainText('<b>bold</b>')).toBe('<b>bold</b>');
    expect(plainText(null)).toBe('');
  });

  test('every fact the board draws comes from the add-on, cleaned', () => {
    const facts = titleFacts(NOTLD);
    expect(facts).toMatchObject({
      name: 'Night of the Living Dead', year: '1968', minutes: 96, runtime: '1h 36m', rating: '7.8',
      genres: ['Horror', 'Thriller'], directors: ['George A. Romero'], cast: ['Duane Jones', "Judith O'Dea", 'Karl Hardman'],
      country: 'United States', awards: '7 wins', trailers: ['DIuI6T48Sj0'],
    });
    expect(facts.released).toContain('1968');
  });

  test('what the add-on did not say stays empty, never guessed', () => {
    expect(titleFacts({ id: 'x', name: 'Bare' })).toMatchObject({ runtime: '', rating: '', genres: [], cast: [], released: '', trailers: [] });
  });

  test('lengths and what is left read as a person says them', () => {
    expect([durationLabel(96), durationLabel(52), durationLabel(120), durationLabel(0)]).toEqual(['1h 36m', '52m', '2h', '']);
    expect(leftLabel(3730, 5760)).toBe('34 min left');
    expect(leftLabel(1400, 5760)).toBe('1h 13m left');
    expect(leftLabel(10, 0)).toBe('');
  });

  test('"ends at" is now plus what is left, in the viewer\'s clock', () => {
    const now = new Date('2026-11-19T22:12:00');
    expect(endsAtLabel(96 * 60, now, 'en-GB')).toBe('23:48');
    expect(endsAtLabel(0, now)).toBe('');
  });

  test('a release date reads whole; anything else is left out', () => {
    expect(dateLabel('1968-10-04T00:00:00.000Z', 'en-GB')).toBe('4 October 1968');
    expect(dateLabel('soon')).toBe('');
  });

  test('a face with no photo shows its initials', () => {
    expect([initials('Duane Jones'), initials("Judith O&apos;Dea"), initials('George A. Romero'), initials('')]).toEqual(['DJ', 'JO', 'GR', '?']);
  });
});

describe('which lists become rows', () => {
  const addon = (key, catalogs) => ({ key, manifest: { name: key, catalogs } });
  const addons = [
    addon('cinemeta', [
      { type: 'movie', id: 'top', name: 'Popular', extra: [{ name: 'genre' }, { name: 'skip' }] },
      { type: 'series', id: 'top', name: 'Popular', extra: [] },
      { type: 'movie', id: 'year', name: 'By year', extra: [{ name: 'genre', isRequired: true }] },
      { type: 'movie', id: 'search', name: 'Search', extra: [{ name: 'search', isRequired: true }] },
    ]),
    addon('classics', [{ type: 'movie', id: 'pd', name: 'Public Domain Classics', extra: [] }]),
  ];

  test('a list that needs a choice first is not a row; a hidden add-on gives none', () => {
    expect(browsableLists(addons).map(row => row.key)).toEqual(['cinemeta:movie:top', 'cinemeta:series:top', 'classics:movie:pd']);
    expect(browsableLists(addons, new Set(['cinemeta'])).map(row => row.key)).toEqual(['classics:movie:pd']);
  });

  test('Films shows the film lists, Shows the series lists, Home all', () => {
    const lists = browsableLists(addons);
    expect(listsForTab(lists, 'films').map(row => row.key)).toEqual(['cinemeta:movie:top', 'classics:movie:pd']);
    expect(listsForTab(lists, 'shows').map(row => row.key)).toEqual(['cinemeta:series:top']);
    expect(listsForTab(lists, 'home')).toHaveLength(3);
  });
});

describe('the big picture', () => {
  const rows = [
    { addon: { key: 'a' }, metas: [{ id: '1', type: 'movie', background: 'b1' }, { id: '2', type: 'movie' }, { id: '3', type: 'movie', background: 'b3' }] },
    { addon: { key: 'b' }, metas: [{ id: '1', type: 'movie', background: 'b1' }, { id: '4', type: 'movie', background: 'b4' }] },
  ];

  test('only titles with a backdrop, never one twice, up to the limit', () => {
    expect(bigPictureTitles(rows).titles.map(entry => entry.meta.id)).toEqual(['1', '3', '4']);
    expect(bigPictureTitles(rows, { limit: 2 }).titles).toHaveLength(2);
  });

  test('it never moves by itself: each visit only chooses where it starts', () => {
    expect([0, 1, 2, 3].map(visit => bigPictureTitles(rows, { visit }).start)).toEqual([0, 1, 2, 0]);
    expect(bigPictureTitles([], { visit: 4 })).toEqual({ titles: [], start: 0 });
  });
});

describe('a show', () => {
  const videos = [
    { id: 's:2:1', season: 2, episode: 1, title: 'Back again' },
    { id: 's:1:2', season: 1, episode: 2, title: 'The farmhouse', overview: 'They board up the windows.' },
    { id: 's:1:1', season: 1, episode: 1, title: 'Pilot' },
    { id: 's:0:1', season: 0, episode: 1, title: 'Behind the scenes' },
  ];

  test('seasons in order, specials last', () => {
    expect(seasonsOf(videos)).toEqual([1, 2, 0]);
  });

  test("a season's episodes, oldest or newest first, and found by a word of their name or summary", () => {
    expect(episodesOf(videos, 1).map(video => video.id)).toEqual(['s:1:1', 's:1:2']);
    expect(episodesOf(videos, 1, { order: 'newest' }).map(video => video.id)).toEqual(['s:1:2', 's:1:1']);
    expect(episodesOf(videos, 1, { query: 'WINDOWS' }).map(video => video.id)).toEqual(['s:1:2']);
  });

  test('next is the episode left part-way, else the first not watched, else the first', () => {
    expect(nextEpisode(videos, { place: { videoId: 's:1:2', time: 760 } })).toEqual({ video: videos[1], resumeAt: 760 });
    expect(nextEpisode(videos, { watched: new Set(['s:1:1']) }).video.id).toBe('s:1:2');
    expect(nextEpisode(videos, { watched: new Set(['s:1:1', 's:1:2', 's:2:1', 's:0:1']) }).video.id).toBe('s:1:1');
    expect(nextEpisode([])).toBeNull();
  });

  test('an episode is named by its numbers, a special as a special', () => {
    expect([episodeCode(videos[1]), episodeCode(videos[3]), episodeCode({})]).toEqual(['S1 · E2', 'Special 1', '']);
  });
});

describe('resuming (the old player\'s lesson 9)', () => {
  test('a place is offered past the first 8 seconds and before the last 20', () => {
    expect([worthResuming(5, 5760), worthResuming(600, 5760), worthResuming(5750, 5760), worthResuming(600, 0)]).toEqual([false, true, false, true]);
  });
});

describe("a subtitle file the viewer picks (the old player's lesson 12)", () => {
  test('an .srt becomes WebVTT: numbers dropped, commas made dots, Windows line ends read', async () => {
    const { subtitleFileToVtt } = await import('./play-model.mjs');
    const srt = '﻿1\r\n00:00:01,5 --> 00:00:03,250\r\nThey\'re coming to get you, Barbara.\r\n\r\n2\r\n1:02:03,004 --> 1:02:05,000\r\nNext\r\n';
    expect(subtitleFileToVtt(srt)).toBe("WEBVTT\n\n00:00:01.500 --> 00:00:03.250\nThey're coming to get you, Barbara.\n\n\n01:02:03.004 --> 01:02:05.000\nNext\n");
  });
  test('a .vtt is left as it is', async () => {
    const { subtitleFileToVtt } = await import('./play-model.mjs');
    expect(subtitleFileToVtt('WEBVTT\n\n00:01.000 --> 00:02.000\nHi')).toBe('WEBVTT\n\n00:01.000 --> 00:02.000\nHi');
  });
  test('a language tag is named; one nobody can name stays itself', async () => {
    const { languageName } = await import('./play-model.mjs');
    expect(languageName('und')).toBe('Unknown language');
    expect(languageName('')).toBe('Unknown language');
    expect(typeof languageName('fr')).toBe('string');
  });
});

describe("a row's name", () => {
  test('two lists of one name say which kind they hold; a lone list keeps its name', async () => {
    const { listTitle } = await import('./play-model.mjs');
    const films = { type: 'movie', catalog: { name: 'Popular' } };
    const shows = { type: 'series', catalog: { name: 'Popular' } };
    const classics = { type: 'movie', catalog: { name: 'Public Domain Classics' } };
    const all = [films, shows, classics];
    expect([listTitle(films, all), listTitle(shows, all), listTitle(classics, all)]).toEqual(['Popular · Films', 'Popular · Shows', 'Public Domain Classics']);
    expect(listTitle(films, [films])).toBe('Popular');
  });
});

describe("a row's arrows", () => {
  // Ten posters 150 wide with a 20 gap, the row 2px in; 600 of it on screen.
  const items = Array.from({ length: 10 }, (_, i) => ({ left: 2 + i * 170, width: 150 }));
  const row = { items, pad: 2, viewWidth: 600, maxScroll: 2 + 9 * 170 + 150 - 600 };

  test('Next shows the poster cut off at the right edge first, never a half poster', () => {
    expect(pageTarget({ ...row, scrollLeft: 0 }, 1)).toBe(510); // poster 4 (left 512) was cut at 600
  });

  test('Back returns to the screen before, and both stop at the ends', () => {
    expect(pageTarget({ ...row, scrollLeft: 510 }, -1)).toBe(0);
    expect(pageTarget({ ...row, scrollLeft: row.maxScroll }, 1)).toBe(row.maxScroll);
    expect(pageTarget({ ...row, scrollLeft: 0 }, -1)).toBe(0);
  });

  test('Next then Back comes home, as on a real row (a screen of 1344, wider than whole posters)', () => {
    const real = { items: Array.from({ length: 24 }, (_, i) => ({ left: 2 + i * 170, width: 150 })), pad: 2, viewWidth: 1344, maxScroll: 3778 };
    const next = pageTarget({ ...real, scrollLeft: 0 }, 1);
    const twice = pageTarget({ ...real, scrollLeft: next }, 1);
    expect([next, twice]).toEqual([1360, 2720]);
    expect(pageTarget({ ...real, scrollLeft: twice }, -1)).toBe(next);
    expect(pageTarget({ ...real, scrollLeft: next }, -1)).toBe(0);
  });

  test('one poster wider than the screen still moves the row', () => {
    const wide = { items: [{ left: 0, width: 900 }, { left: 920, width: 900 }], pad: 0, viewWidth: 600, maxScroll: 1220 };
    expect(pageTarget({ ...wide, scrollLeft: 0 }, 1)).toBe(480);
  });
});

describe('"Not sure what to watch?"', () => {
  test("each button's words stand alone in the chat: they say watch, and the user's Play add-ons", () => {
    for (const ask of PLAY_ASKS) {
      expect(ask.words).toMatch(/watch/i);
      expect(ask.words).toContain('Play add-ons');
      expect(ask.label.length).toBeLessThan(45);
    }
  });
});
