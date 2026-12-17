// ─────────────────────────────────────────────────────────────────────────────
// Play's library: My list, where you stopped, and what you finished
// ─────────────────────────────────────────────────────────────────────────────
// Play v2 (board "Play v2 board", 2026-11-19). Kept by the server in Golaam's
// own folder (<home>/play/library.json), not in the browser: the page, the app
// window and Golaam's picks all read the same one, and clearing a browser's
// site data no longer forgets where a film was left.
//
// It holds only what Play needs to draw a card again (a title's name, poster,
// backdrop and year) and the viewer's own marks. Nothing here ever leaves the
// computer. The updates are pure functions over a plain object, so the tests
// can hold every rule without a disk; createPlayLibrary is the thin store.
// ─────────────────────────────────────────────────────────────────────────────

import fsp from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';

export const LIBRARY_VERSION = 1;
export const MAX_LIST = 500;
export const MAX_PROGRESS = 300;
export const MAX_WATCHED = 5000;
export const MAX_HIDDEN = 200;
/** A place under this many seconds is a start, not a place worth keeping. */
export const MIN_PLACE_SECONDS = 8;

const text = (value, max) => (typeof value === 'string' || typeof value === 'number')
  ? String(value).trim().slice(0, max)
  : '';

function imageUrl(value) {
  if (typeof value !== 'string' || !value) return '';
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href.slice(0, 2000) : '';
  } catch { return ''; }
}

function seconds(value) {
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? Math.round(number * 10) / 10 : null;
}

function whole(value) {
  const number = Number(value);
  return Number.isInteger(number) && number >= 0 ? number : null;
}

export const titleKey = (type, id) => `${type}:${id}`;

/** What Play keeps of a title to draw its card again; null without a type and id. */
export function titleCard(item) {
  const type = text(item?.type, 40);
  const id = text(item?.id, 300);
  if (!type || !id) return null;
  return {
    type,
    id,
    name: text(item.name, 300) || id,
    poster: imageUrl(item.poster),
    background: imageUrl(item.background),
    year: text(item.year ?? item.releaseInfo ?? '', 20),
  };
}

export function emptyLibrary() {
  return { version: LIBRARY_VERSION, list: [], progress: {}, watched: {}, hidden: [] };
}

/** Whatever was on disk, made safe: unknown keys dropped, every entry checked. */
export function cleanLibrary(raw) {
  const library = emptyLibrary();
  if (!raw || typeof raw !== 'object') return library;
  if (Array.isArray(raw.list)) {
    const seen = new Set();
    for (const entry of raw.list) {
      const card = titleCard(entry);
      if (!card || seen.has(titleKey(card.type, card.id))) continue;
      seen.add(titleKey(card.type, card.id));
      library.list.push({ ...card, addedAt: Number(entry.addedAt) || 0 });
      if (library.list.length >= MAX_LIST) break;
    }
  }
  if (raw.progress && typeof raw.progress === 'object') {
    for (const entry of Object.values(raw.progress)) {
      const place = placeEntry(entry, Number(entry?.updatedAt) || 0);
      if (place) library.progress[titleKey(place.type, place.id)] = place;
    }
  }
  if (raw.watched && typeof raw.watched === 'object') {
    for (const [key, at] of Object.entries(raw.watched)) {
      if (typeof key === 'string' && key.includes(':') && key.length <= 400 && Number(at) > 0) library.watched[key] = Number(at);
    }
  }
  library.hidden = hiddenKeys(raw.hidden);
  return library;
}

/** The add-ons hidden on Play's Home: their keys, each once. Kept here so Golaam's picks leave them out too. */
function hiddenKeys(value) {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.filter(key => typeof key === 'string' && key && key.length <= 200))].slice(0, MAX_HIDDEN);
}

function placeEntry(entry, updatedAt) {
  const card = titleCard(entry);
  const time = seconds(entry?.time);
  if (!card || time === null) return null;
  return {
    ...card,
    videoId: text(entry.videoId, 300) || null,
    season: whole(entry.season),
    episode: whole(entry.episode),
    episodeName: text(entry.episodeName, 300),
    time,
    duration: seconds(entry.duration),
    updatedAt,
  };
}

/** Is a place so near the end that the title counts as finished? The last minute, or the last 5% of a long one. */
export function nearTheEnd(time, duration) {
  if (!(duration > 0) || !(time >= 0)) return false;
  return time >= duration - Math.max(60, duration * 0.05);
}

/** The key a finished film or episode is marked under: an episode by its own video id. */
export const watchedKey = ({ type, id, videoId }) => titleKey(type, videoId || id);

/** Add a title to My list (newest first); one already there moves to the front. */
export function addToList(library, item, now = Date.now()) {
  const card = titleCard(item);
  if (!card) return library;
  const key = titleKey(card.type, card.id);
  const list = [{ ...card, addedAt: now }, ...library.list.filter(entry => titleKey(entry.type, entry.id) !== key)];
  return { ...library, list: list.slice(0, MAX_LIST) };
}

export function removeFromList(library, type, id) {
  const key = titleKey(type, id);
  return { ...library, list: library.list.filter(entry => titleKey(entry.type, entry.id) !== key) };
}

export const inList = (library, type, id) => library.list.some(entry => entry.type === type && entry.id === id);

/**
 * Remember where a title was left. One place per title: for a show, its
 * newest episode (that is the one Continue watching offers). A place near the
 * end marks it finished instead, and it leaves Continue watching.
 */
export function recordProgress(library, place, now = Date.now()) {
  const entry = placeEntry(place, now);
  if (!entry || entry.time < MIN_PLACE_SECONDS) return library;
  const key = titleKey(entry.type, entry.id);
  const progress = { ...library.progress };
  if (nearTheEnd(entry.time, entry.duration)) {
    delete progress[key];
    const watched = trimWatched({ ...library.watched, [watchedKey(entry)]: now });
    return { ...library, progress, watched };
  }
  progress[key] = entry;
  const kept = Object.entries(progress).sort(([, a], [, b]) => b.updatedAt - a.updatedAt).slice(0, MAX_PROGRESS);
  return { ...library, progress: Object.fromEntries(kept) };
}

function trimWatched(watched) {
  const entries = Object.entries(watched);
  if (entries.length <= MAX_WATCHED) return watched;
  return Object.fromEntries(entries.sort(([, a], [, b]) => b - a).slice(0, MAX_WATCHED));
}

/** Mark a film or one episode watched (or not). Watched ends a place kept for that same video. */
export function setWatched(library, target, isWatched, now = Date.now()) {
  const type = text(target?.type, 40);
  const id = text(target?.id, 300);
  if (!type || !id) return library;
  const videoId = text(target.videoId, 300) || null;
  const watched = { ...library.watched };
  const key = watchedKey({ type, id, videoId });
  if (isWatched) watched[key] = now; else delete watched[key];
  const progress = { ...library.progress };
  const place = progress[titleKey(type, id)];
  if (isWatched && place && (place.videoId || null) === videoId) delete progress[titleKey(type, id)];
  return { ...library, watched: trimWatched(watched), progress };
}

/** Continue watching: the places kept, the most recently watched first. */
export function continueWatching(library, limit = 12) {
  return Object.values(library.progress).sort((a, b) => b.updatedAt - a.updatedAt).slice(0, limit);
}

/** What the page is sent: everything it draws, in one answer. */
export function libraryView(library) {
  return {
    list: library.list,
    continue: continueWatching(library),
    progress: library.progress,
    watched: Object.keys(library.watched),
    hidden: library.hidden || [],
  };
}

/** Apply one change the page asked for. Unknown actions change nothing and say so. */
export function applyLibraryAction(library, body, now = Date.now()) {
  switch (body?.action) {
    case 'list-add': return { library: addToList(library, body.item, now) };
    case 'list-remove': return { library: removeFromList(library, text(body.type, 40), text(body.id, 300)) };
    case 'progress': return { library: recordProgress(library, body.place, now) };
    case 'watched': return { library: setWatched(library, body, body.watched !== false, now) };
    case 'hidden': return { library: { ...library, hidden: hiddenKeys(body.keys) } };
    default: return { library, error: 'Unknown library action.' };
  }
}

export function libraryPath(home = process.env.GOLAAM_CONFIG_DIR ?? path.join(os.homedir(), '.golaam-next')) {
  return path.join(home, 'play', 'library.json');
}

/**
 * Put the new file in place of the old. Windows refuses to replace a file
 * that is open at that moment (the page reading the library while a place is
 * saved: EPERM, measured live 2026-11-19), so a busy file is tried again a
 * few times, a moment apart, before the save fails.
 */
export async function replaceFile(from, to, { rename = fsp.rename, tries = 6, wait = ms => new Promise(resolve => setTimeout(resolve, ms)) } = {}) {
  for (let attempt = 1; ; attempt++) {
    try { return await rename(from, to); }
    catch (error) {
      if (attempt >= tries || !['EPERM', 'EBUSY', 'EACCES'].includes(error?.code)) {
        await fsp.rm(from, { force: true }).catch(() => {});
        throw error;
      }
      await wait(25 * attempt);
    }
  }
}

/** The store: reads on every call (small file), writes one at a time, atomically. */
export function createPlayLibrary({ file = () => libraryPath(), now = Date.now, rename } = {}) {
  let writing = Promise.resolve();

  async function read() {
    try { return cleanLibrary(JSON.parse(await fsp.readFile(file(), 'utf8'))); }
    catch { return emptyLibrary(); }
  }

  /** Run a change after any change already queued, so two quick saves never undo each other. */
  function update(change) {
    const run = writing.then(async () => {
      const before = await read();
      const { library, error } = change(before, now());
      if (error || library === before) return { library: before, error };
      const target = file();
      await fsp.mkdir(path.dirname(target), { recursive: true });
      const tmp = `${target}.${process.pid}.${crypto.randomUUID()}.tmp`;
      await fsp.writeFile(tmp, JSON.stringify(library, null, 2), 'utf8');
      await replaceFile(tmp, target, rename ? { rename } : {});
      return { library };
    });
    writing = run.catch(() => {});
    return run;
  }

  return { read, update };
}
