// ─────────────────────────────────────────────────────────────────────────────
// Play v2's rules, without a screen: what a title says, which lists become rows,
// what the big picture shows, which episode is next
// ─────────────────────────────────────────────────────────────────────────────
// Board "Play v2 board" (2026-11-19). Everything here is pure, so
// play-model.test.mjs can hold each rule; play-home.mjs, play-title.mjs and
// play-player.mjs only draw what these return.
//
// No language is routed or spelled out here: names come from the add-ons as
// they are, dates and times from Intl in the viewer's own language.
// ─────────────────────────────────────────────────────────────────────────────

import { runtimeMinutes } from '../chat-format.mjs';

const ENTITIES = { amp: '&', apos: "'", quot: '"', lt: '<', gt: '>', nbsp: ' ' };

/**
 * Text as a person reads it. Cinemeta sends HTML entities inside plain JSON
 * ("Judith O&apos;Dea"); the page writes text with textContent, so they would
 * show as typed. Only entities are decoded; nothing here ever becomes markup.
 */
export function plainText(value) {
  return String(value ?? '')
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (all, name) => {
      if (name[0] === '#') {
        const code = name[1] === 'x' || name[1] === 'X' ? parseInt(name.slice(2), 16) : Number(name.slice(1));
        return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : all;
      }
      return ENTITIES[name.toLowerCase()] ?? all;
    })
    .trim();
}

const names = value => (Array.isArray(value) ? value : value ? [value] : [])
  .map(plainText).filter(Boolean);

/** "1h 36m", "52m"; empty without a number. */
export function durationLabel(minutes) {
  if (!(minutes > 0)) return '';
  const whole = Math.round(minutes);
  const hours = Math.floor(whole / 60);
  const rest = whole % 60;
  return hours ? `${hours}h${rest ? ` ${rest}m` : ''}` : `${rest}m`;
}

/** How much is left of a place, in words: "34 min left", "1h 13m left". */
export function leftLabel(time, duration) {
  if (!(duration > 0) || !(time >= 0) || time >= duration) return '';
  const minutes = Math.max(1, Math.round((duration - time) / 60));
  return minutes < 60 ? `${minutes} min left` : `${durationLabel(minutes)} left`;
}

/** When a title would end if started (or resumed) now: a clock time in the viewer's own format. */
export function endsAtLabel(remainingSeconds, now = new Date(), locale = undefined) {
  if (!(remainingSeconds > 0)) return '';
  const end = new Date(now.getTime() + remainingSeconds * 1000);
  return end.toLocaleTimeString(locale, { hour: 'numeric', minute: '2-digit' });
}

/** A release date as a person writes it ("4 October 1968"); empty for anything that is not a date. */
export function dateLabel(value, locale = undefined) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleDateString(locale, { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
}

/** Two letters for a face with no photo. */
export function initials(name) {
  const words = plainText(name).split(/\s+/).filter(word => /\p{L}/u.test(word));
  if (!words.length) return '?';
  const first = [...words[0]][0];
  const last = words.length > 1 ? [...words[words.length - 1]][0] : '';
  return (first + last).toUpperCase();
}

/**
 * The facts a title page and the big picture show, from whatever a metadata
 * add-on sent. Each is empty when the add-on did not say: the page leaves
 * out what it does not know rather than guessing.
 */
export function titleFacts(meta) {
  const minutes = runtimeMinutes(meta?.runtime);
  const rating = Number(meta?.imdbRating);
  const year = plainText(meta?.releaseInfo ?? meta?.year ?? '');
  return {
    name: plainText(meta?.name) || plainText(meta?.id),
    description: plainText(meta?.description),
    year,
    minutes,
    runtime: durationLabel(minutes),
    rating: Number.isFinite(rating) && rating > 0 ? rating.toFixed(1) : '',
    genres: names(meta?.genres ?? meta?.genre).slice(0, 4),
    directors: names(meta?.director),
    writers: names(meta?.writer),
    cast: names(meta?.cast).slice(0, 12),
    country: plainText(meta?.country),
    awards: plainText(meta?.awards).replace(/\s+total$/i, ''),
    released: dateLabel(meta?.released),
    poster: typeof meta?.poster === 'string' ? meta.poster : '',
    background: typeof meta?.background === 'string' ? meta.background : '',
    logo: typeof meta?.logo === 'string' ? meta.logo : '',
    trailers: (Array.isArray(meta?.trailers) ? meta.trailers : [])
      .map(trailer => String(trailer?.source ?? ''))
      .filter(source => /^[A-Za-z0-9_-]{11}$/.test(source))
      .slice(0, 4),
  };
}

/**
 * The lists each add-on gives that can be shown as a row on their own. A list
 * that needs something chosen first (a genre it requires, or a search) is not
 * a row: asking it bare returns nothing or an error.
 */
export function browsableLists(addons, hidden = new Set()) {
  const rows = [];
  for (const addon of addons || []) {
    if (hidden.has(addon.key)) continue;
    for (const catalog of addon.manifest?.catalogs || []) {
      const needsChoice = (catalog.extra || []).some(extra => extra && typeof extra === 'object' && extra.isRequired);
      if (needsChoice) continue;
      rows.push({ key: `${addon.key}:${catalog.type}:${catalog.id}`, addon, catalog, type: catalog.type });
    }
  }
  return rows;
}

/**
 * A row's name. Add-ons often give two lists of one name (Cinemeta's
 * "Popular" for films and for shows); those say which kind they hold.
 */
export function listTitle(list, lists = []) {
  const name = plainText(list?.catalog?.name) || plainText(list?.catalog?.id) || 'List';
  const twins = lists.filter(other => other !== list && (plainText(other.catalog?.name) || plainText(other.catalog?.id)) === name);
  if (!twins.length) return name;
  const kind = { movie: 'Films', series: 'Shows', channel: 'Channels', tv: 'TV' }[list.type] || list.type;
  return kind ? `${name} · ${kind}` : name;
}

/** Which lists a tab shows: Films the film lists, Shows the series lists, Home all of them. */
export function listsForTab(lists, tab) {
  if (tab === 'films') return lists.filter(list => list.type === 'movie');
  if (tab === 'shows') return lists.filter(list => list.type === 'series');
  return lists;
}

/**
 * What the big picture can show: titles with a backdrop, from the first lists,
 * no title twice. It never changes by itself (DESIGN.md: nothing moves on its
 * own); `visit` picks where it starts, so each visit opens on a new one.
 */
export function bigPictureTitles(rows, { limit = 5, visit = 0 } = {}) {
  const seen = new Set();
  const found = [];
  for (const row of rows) {
    for (const meta of row.metas || []) {
      const key = `${meta?.type}:${meta?.id}`;
      if (!meta?.id || !meta.background || seen.has(key)) continue;
      seen.add(key);
      found.push({ meta, addon: row.addon });
      if (found.length >= limit) break;
    }
    if (found.length >= limit) break;
  }
  if (!found.length) return { titles: [], start: 0 };
  return { titles: found, start: ((visit % found.length) + found.length) % found.length };
}

/** A show's seasons in order, specials (season 0) last. */
export function seasonsOf(videos) {
  const seasons = [...new Set((videos || []).map(video => Number(video?.season)).filter(Number.isInteger))];
  return seasons.sort((a, b) => (a === 0) - (b === 0) || a - b);
}

/** One season's episodes, oldest or newest first, matched against a search of names and summaries. */
export function episodesOf(videos, season, { order = 'oldest', query = '' } = {}) {
  const needle = plainText(query).toLowerCase();
  const list = (videos || [])
    .filter(video => video?.id && Number(video.season) === season)
    .filter(video => !needle || `${plainText(video.title ?? video.name)} ${plainText(video.overview ?? video.description)}`.toLowerCase().includes(needle))
    .sort((a, b) => (Number(a.episode) || 0) - (Number(b.episode) || 0));
  return order === 'newest' ? list.reverse() : list;
}

/**
 * The episode a show's main button plays: the one left part-way, else the
 * first not yet watched (in season order, specials last), else the first.
 */
export function nextEpisode(videos, { watched = new Set(), place = null } = {}) {
  const all = (videos || []).filter(video => video?.id);
  if (!all.length) return null;
  if (place?.videoId) {
    const left = all.find(video => video.id === place.videoId);
    if (left) return { video: left, resumeAt: place.time };
  }
  const ordered = seasonsOf(all).flatMap(season => episodesOf(all, season));
  const next = ordered.find(video => !watched.has(video.id));
  return { video: next ?? ordered[0] ?? all[0], resumeAt: 0 };
}

/** "S1 · E3" for an episode, empty when the add-on gave no numbers. */
export function episodeCode(video) {
  const season = Number(video?.season);
  const episode = Number(video?.episode);
  if (!Number.isInteger(season) || !Number.isInteger(episode)) return '';
  return season === 0 ? `Special ${episode}` : `S${season} · E${episode}`;
}

/**
 * A subtitle file the viewer picked, as WebVTT (lesson 12): an .srt's cue
 * numbers dropped and its comma decimals made dots; a .vtt is left as it is.
 */
export function subtitleFileToVtt(text) {
  const source = String(text ?? '').replace(/^﻿/, '').replace(/\r\n?/g, '\n');
  if (/^WEBVTT/i.test(source)) return source;
  const body = source
    .replace(/^(\d+)\s*$/gm, '')
    .replace(/(?:(\d+):)?(\d{1,2}):(\d{2}),(\d{1,3})/g, (_all, hours = '0', minutes, secs, millis) =>
      `${String(Number(hours)).padStart(2, '0')}:${String(Number(minutes)).padStart(2, '0')}:${secs}.${millis.padEnd(3, '0').slice(0, 3)}`);
  return `WEBVTT\n\n${body.trim()}\n`;
}

/** A language tag's name in the viewer's own language; the tag itself when nobody can name it. */
export function languageName(tag) {
  const clean = String(tag || '').trim();
  if (!clean || clean === 'und') return 'Unknown language';
  try { return new Intl.DisplayNames(undefined, { type: 'language' }).of(clean) || clean; } catch { return clean; }
}

/** Where a saved place should be offered: past the first seconds and before the last 20 (lesson 9). */
export function worthResuming(time, duration) {
  if (!(time > 8)) return false;
  return !(duration > 0) || time < duration - 20;
}

/**
 * Where a row's arrow takes it: one screen of posters on, with the first
 * poster cut off at the right edge becoming the first one shown (Next), or
 * back to where that Next started (Back). Never past either
 * end; a poster wider than the screen moves by most of a screen instead.
 * items: [{ left, width }] in the row's own scroll coordinates.
 */
export function pageTarget({ items = [], scrollLeft = 0, viewWidth = 0, pad = 0, maxScroll = 0 }, direction) {
  const clamp = value => Math.max(0, Math.min(maxScroll, Math.round(value)));
  const step = Math.max(1, viewWidth * 0.8);
  if (direction > 0) {
    const cut = items.find(item => item.left + item.width > scrollLeft + viewWidth + 1);
    const target = cut ? cut.left - pad : maxScroll;
    return clamp(target > scrollLeft + 1 ? target : scrollLeft + step);
  }
  const first = items.find(item => item.left >= scrollLeft + pad - 1) ?? items[items.length - 1];
  if (!first) return clamp(scrollLeft - step);
  // The poster the screen before would begin in, so Back undoes Next exactly.
  const back = first.left - viewWidth;
  const start = items.filter(item => item.left - pad <= back).pop();
  const target = start ? start.left - pad : 0;
  return clamp(target < scrollLeft - 1 ? target : scrollLeft - step);
}

/**
 * "Not sure what to watch?": each button's short label, and the whole
 * sentence it puts in Golaam's box. The box's words reach the chat alone, not
 * the screen they came from, so each says it is about watching and about the
 * user's Play add-ons (live 2026-11-19: "Something funny for three of us
 * tonight", sent bare, got a joke from a local model).
 */
export const PLAY_ASKS = [
  { label: 'Something funny for three of us tonight', words: 'Pick something funny for the three of us to watch tonight, from my Play add-ons.' },
  { label: 'A classic I haven’t seen', words: 'Pick a classic film I haven’t watched yet, from my Play add-ons.' },
  { label: 'Under 90 minutes', words: 'Pick a good film under 90 minutes to watch tonight, from my Play add-ons.' },
];
