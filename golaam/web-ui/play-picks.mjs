// ─────────────────────────────────────────────────────────────────────────────
// Golaam's picks for Play: "Picked for tonight", chosen from the user's own add-ons
// ─────────────────────────────────────────────────────────────────────────────
// Play v2, step 5 (board "Play v2 board", 2026-11-19: "Golaam picks in v2").
// One tool, play_picks, in two steps:
//   browse: the titles the user's add-ons list right now (Play's own server
//           fetches them, with its public-address pinning), each with what the
//           user already did with it (watched, on My list, half watched);
//   pick:   3 to 10 of THOSE titles, each with a one-line reason, saved to
//           <home>/play/picks.json for Play's Home to draw.
// A pick that browse did not offer is refused, so the row never shows a title
// the model made up, and every card opens a title the add-ons really have.
// Golaam provides no content: this only reads lists the user installed.
//
// The rules are pure functions here; createPicksTool joins them to the server
// (routes/play.mjs gives it the add-ons, the lists and the library), and both
// roads to the tool use it: OpenCode's plugin (golaam/plugins/play.mjs, over
// POST /api/play/picks/tool) and Claude on the plan (routes/claude-plan.mjs).
// ─────────────────────────────────────────────────────────────────────────────

import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { replaceFile, titleCard, titleKey } from './play-library.mjs';

export const PICKS_TOOL_NAME = 'play_picks';
export const PICKS_DESCRIPTION = [
  "Films and shows for the user to watch, only from their own Play add-ons (Golaam provides no content).",
  'First browse: the titles their add-ons list now, with what they watched or saved; narrow by type, genre or words.',
  "Then pick: save 3 to 10 of those titles, each with a one-line reason, to Play's Home (Picked for tonight).",
  'Only titles browse returned can be picked; never offer others as available.',
].join('\n');

export const MAX_PICKS = 10;
const MAX_LINES = 80;
const MAX_CATALOGS = 16;
const PER_LIST = 40;
const OFFERED_TTL = 3 * 60 * 60_000;
const MAX_OFFERED = 3000;

const words = (value, max) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const extraName = extra => (typeof extra === 'string' ? extra : extra?.name) || '';
const extraOf = (catalog, name) => (catalog.extra || []).find(extra => extraName(extra) === name);

/**
 * Which lists to read for a browse, and what to ask each: a type keeps only
 * its lists; a genre is asked of the lists that offer it (the others are read
 * whole and their titles filtered); words are a search, asked only of lists
 * that search. A list that needs something else to answer is left out.
 */
export function catalogsFor(addons, { type = '', genre = '', query = '' } = {}, hidden = []) {
  const skip = new Set(hidden);
  const out = [];
  for (const addon of addons || []) {
    if (!addon?.manifest || skip.has(addon.key)) continue;
    for (const catalog of addon.manifest.catalogs || []) {
      if (!catalog?.id || !catalog?.type || (type && catalog.type !== type)) continue;
      const required = (catalog.extra || []).filter(extra => extra?.isRequired).map(extraName);
      const genreExtra = extraOf(catalog, 'genre');
      const option = genre && Array.isArray(genreExtra?.options)
        ? genreExtra.options.find(value => String(value).toLowerCase() === genre.toLowerCase()) : null;
      const extra = [];
      if (query) {
        if (!extraOf(catalog, 'search')) continue;
        extra.push(`search=${encodeURIComponent(query)}`);
      } else if (option) extra.push(`genre=${encodeURIComponent(option)}`);
      const given = new Set(extra.map(part => part.split('=')[0]));
      if (required.some(name => !given.has(name))) continue;
      out.push({ addon, catalog, extra: extra.join('&'), filterGenre: Boolean(genre && !option && !query) });
    }
  }
  return out.slice(0, MAX_CATALOGS);
}

/** The genres the user's lists offer, to name when a genre asked for is not one of them. */
export function genresOffered(addons, type = '') {
  const all = new Set();
  for (const addon of addons || []) for (const catalog of addon?.manifest?.catalogs || []) {
    if (type && catalog.type !== type) continue;
    for (const value of extraOf(catalog, 'genre')?.options || []) if (!/^\d{4}$/.test(String(value))) all.add(String(value));
  }
  return [...all].slice(0, 40);
}

const genresOf = meta => (Array.isArray(meta?.genres) ? meta.genres : Array.isArray(meta?.genre) ? meta.genre : []).map(String);

/** What the user already did with a title, from Play's library. */
export function marksFor(library, type, id) {
  const marks = [];
  const watched = library?.watched || {};
  if (type === 'series' ? Object.keys(watched).some(key => key.startsWith(`series:${id}:`) || key === `series:${id}`) : watched[titleKey(type, id)]) {
    marks.push(type === 'series' ? 'watched some' : 'watched');
  }
  if (library?.progress?.[titleKey(type, id)]) marks.push('half watched');
  if ((library?.list || []).some(entry => entry.type === type && entry.id === id)) marks.push('on My list');
  return marks;
}

/** One title as one line for the model: enough to choose well, short enough for 80 of them. */
export function titleLine(meta, marks = []) {
  const year = words(meta.releaseInfo ?? meta.year ?? '', 12);
  const genres = genresOf(meta).slice(0, 3).join(', ');
  const rating = Number.parseFloat(meta.imdbRating);
  const about = words(meta.description, 110);
  return [
    `${meta.type}:${meta.id}`,
    `${words(meta.name, 120)}${year ? ` (${year})` : ''}`,
    genres,
    words(meta.runtime, 12),
    Number.isFinite(rating) && rating > 0 ? `IMDb ${rating}` : '',
    marks.join(', '),
    about ? `"${about}${String(meta.description).length > 110 ? '…' : ''}"` : '',
  ].filter(Boolean).join(' · ');
}

/** A pick's reason: one plain line. */
const reason = value => words(value, 200);

/**
 * The picks the model sent, checked against what browse offered: every one
 * must be a title an add-on returned. An unknown one refuses the whole save
 * (nothing half-written) and says which, so the model can browse again.
 */
export function choosePicks(picks, offered) {
  if (!Array.isArray(picks) || !picks.length) return { error: 'Not saved: give the titles to pick (from browse), each with a reason.' };
  const chosen = [];
  const unknown = [];
  const seen = new Set();
  for (const pick of picks.slice(0, MAX_PICKS)) {
    const id = words(pick?.id, 300);
    const [maybeType, ...rest] = id.split(':');
    const typed = ['movie', 'series'].includes(maybeType) && rest.length ? { type: maybeType, id: rest.join(':') } : { type: words(pick?.type, 40), id };
    const hit = typed.type ? offered.get(titleKey(typed.type, typed.id)) : [...offered.values()].find(entry => entry.card.id === typed.id);
    if (!hit) { unknown.push(id || '(no id)'); continue; }
    const key = titleKey(hit.card.type, hit.card.id);
    if (seen.has(key)) continue;
    seen.add(key);
    chosen.push({ ...hit.card, addonKey: hit.addonKey, why: reason(pick?.why) || 'Picked for you.' });
  }
  if (unknown.length) {
    return { error: `Not saved: ${unknown.join(', ')} ${unknown.length === 1 ? 'was' : 'were'} not among the titles browse returned. Pick only from browse's list (browse again to see more).` };
  }
  return { chosen };
}

/**
 * Does any installed add-on give a list? Read when the engine starts, to offer
 * play_picks only when it can work (plugins/play.mjs).
 */
export function hasPlayLists(home = process.env.GOLAAM_CONFIG_DIR ?? path.join(os.homedir(), '.golaam-next')) {
  try {
    const state = JSON.parse(fs.readFileSync(path.join(home, 'play', 'addons.json'), 'utf8'));
    return (state?.addons || []).some(addon => (addon?.manifest?.catalogs || []).length > 0);
  } catch { return false; }
}

export function picksPath(home = process.env.GOLAAM_CONFIG_DIR ?? path.join(os.homedir(), '.golaam-next')) {
  return path.join(home, 'play', 'picks.json');
}

/** Whatever picks.json holds, made safe; null when there are none. */
export function cleanPicks(raw) {
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.items)) return null;
  const items = raw.items.map(item => {
    const card = titleCard(item);
    return card ? { ...card, addonKey: words(item.addonKey, 200) || null, why: reason(item.why) } : null;
  }).filter(Boolean).slice(0, MAX_PICKS);
  return items.length ? { asked: words(raw.asked, 200), at: Number(raw.at) || 0, items } : null;
}

/** The store: one set of picks at a time; a new set replaces the last. */
export function createPicksStore({ file = () => picksPath() } = {}) {
  let writing = Promise.resolve();
  async function read() {
    try { return cleanPicks(JSON.parse(await fsp.readFile(file(), 'utf8'))); } catch { return null; }
  }
  function save(picks) {
    const run = writing.then(async () => {
      const target = file();
      await fsp.mkdir(path.dirname(target), { recursive: true });
      const tmp = `${target}.${process.pid}.${crypto.randomUUID()}.tmp`;
      await fsp.writeFile(tmp, JSON.stringify({ version: 1, ...picks }, null, 2), 'utf8');
      await replaceFile(tmp, target);
    });
    writing = run.catch(() => {});
    return run;
  }
  function clear() {
    const run = writing.then(() => fsp.rm(file(), { force: true }));
    writing = run.catch(() => {});
    return run;
  }
  return { read, save, clear };
}

/**
 * The tool itself. readAddons, fetchList(addon, catalog, extra) → metas and
 * readLibrary come from Play's server; what browse offered is remembered here
 * (three hours) so pick can check against it.
 */
export function createPicksTool({ readAddons, fetchList, readLibrary, store, now = Date.now }) {
  const offered = new Map();

  function remember(meta, addon) {
    const card = titleCard({ ...meta, name: words(meta.name, 300) });
    if (!card) return;
    offered.delete(titleKey(card.type, card.id));
    offered.set(titleKey(card.type, card.id), { card, addonKey: addon.key, at: now() });
  }
  function forgetOld() {
    for (const [key, entry] of offered) if (now() - entry.at > OFFERED_TTL) offered.delete(key);
    while (offered.size > MAX_OFFERED) offered.delete(offered.keys().next().value);
  }

  async function browse(args) {
    const type = ['movie', 'series'].includes(args.type) ? args.type : '';
    const genre = words(args.genre, 40);
    const query = words(args.query, 160);
    const [addons, library] = await Promise.all([readAddons(), readLibrary()]);
    const lists = catalogsFor(addons, { type, genre, query }, library?.hidden || []);
    if (!lists.length) {
      if (!addons.length) return 'The user has no Play add-ons. Play gets films and shows only from add-ons they install (Settings › Play add-ons).';
      if (query) return `None of the user's add-ons can search${type ? ` ${type === 'movie' ? 'films' : 'shows'}` : ''}. Browse without words instead.`;
      return `No list of the user's add-ons gives ${type === 'series' ? 'shows' : type === 'movie' ? 'films' : 'titles'}${genre ? ` in ${genre}` : ''}.`;
    }
    const answers = await Promise.allSettled(lists.map(async list => ({ list, metas: await fetchList(list.addon, list.catalog, list.extra) })));
    const seen = new Set();
    const lines = [];
    let more = 0;
    for (const answer of answers) {
      if (answer.status !== 'fulfilled') continue;
      const { list, metas } = answer.value;
      for (const meta of (metas || []).slice(0, PER_LIST)) {
        if (!meta?.id || !meta?.name) continue;
        const kind = meta.type || list.catalog.type;
        if (type && kind !== type) continue;
        if (list.filterGenre && !genresOf(meta).some(value => value.toLowerCase() === genre.toLowerCase())) continue;
        const key = titleKey(kind, meta.id);
        if (seen.has(key)) continue;
        seen.add(key);
        if (lines.length >= MAX_LINES) { more++; continue; }
        remember({ ...meta, type: kind }, list.addon);
        lines.push(titleLine({ ...meta, type: kind }, marksFor(library, kind, meta.id)));
      }
    }
    forgetOld();
    const failed = answers.filter(answer => answer.status === 'rejected').length;
    if (!lines.length) {
      const offeredGenres = genre ? genresOffered(addons, type) : [];
      return `Nothing came back${genre ? ` in ${genre}` : ''}${query ? ` for "${query}"` : ''}.${offeredGenres.length ? ` Genres the lists offer: ${offeredGenres.join(', ')}.` : ''}${failed ? ` ${failed} list${failed === 1 ? '' : 's'} did not answer.` : ''}`;
    }
    return [
      `${lines.length} titles from the user's add-ons (id · name · genres · length · rating · what the user did · about):`,
      ...lines,
      more ? `${more} more not shown: narrow by type, genre or words.` : '',
      failed ? `${failed} list${failed === 1 ? '' : 's'} did not answer.` : '',
      'Prefer titles the user has not watched. Then pick, with the ids exactly as above.',
    ].filter(Boolean).join('\n');
  }

  async function pick(args) {
    forgetOld();
    if (!offered.size) return 'Not saved: browse first (action browse; a genre like Comedy or a type narrows it), then pick from the titles it returns. Do it now, without asking the user.';
    const { chosen, error } = choosePicks(args.picks, offered);
    if (error) return error;
    await store.save({ asked: words(args.asked, 200), at: now(), items: chosen });
    return [
      `Saved ${chosen.length} pick${chosen.length === 1 ? '' : 's'}. They are at the top of Play's Home, under "Picked for tonight", each with its reason.`,
      'Tell the user, giving each title with its reason in one line. Do not say a title can be played: whether a source plays it depends on their add-ons.',
    ].join('\n');
  }

  return async function run(args = {}) {
    try {
      if (args.action === 'browse') return await browse(args);
      if (args.action === 'pick') return await pick(args);
      return 'Say browse or pick.';
    } catch (error) {
      return `Play could not answer: ${error?.message || error}`;
    }
  };
}
