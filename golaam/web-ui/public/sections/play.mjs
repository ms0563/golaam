// ─────────────────────────────────────────────────────────────────────────────
// Golaam's Play: the conductor (Play v2, board "Play v2 board", 2026-11-19)
// ─────────────────────────────────────────────────────────────────────────────
// Play shows films and shows from Stremio-compatible add-ons the person
// installs; Golaam brings none. This file holds Play's state (the add-ons,
// which are hidden, the library, what the lists answered) and hands it to the
// three screens: play-home.mjs (Home, Films, Shows, My list, search),
// play-title.mjs (a film's or a show's page) and play-player.mjs (the player
// over the whole window). It also draws the add-on list in Settings › Play
// add-ons, from the same array, so the two never disagree.
//
// The page hands it its token (the media URLs a <video> asks for itself must
// carry it), showSection, and putInBox (Play's suggestions put words in
// Golaam's box; nothing sends by itself). It gives back refreshPlay.
// ─────────────────────────────────────────────────────────────────────────────

import { playerProgressKey, runtimeMinutes } from '../chat-format.mjs';
import { h } from './play-dom.mjs';
import { createHome } from './play-home.mjs';
import { browsableLists, episodeCode, episodesOf, nextEpisode, plainText, seasonsOf } from './play-model.mjs';
import { createPlayer } from './play-player.mjs';
import { PREFERENCES, sourceChoices } from './play-sourcing.mjs';
import { createTitlePage } from './play-title.mjs';

const PREFERENCE_KEY = 'golaam:play-source-preference';
const HIDDEN_KEY = 'golaam:play-hidden-addons';

/**
 * @param {{ token: string, showSection: (name: string) => void, putInBox?: (text: string) => void }} page
 */
export function createPlay({ token: TOKEN, showSection, putInBox = () => {} }) {
  const $view = document.getElementById('play-view');
  const $tabs = [...document.querySelectorAll('[data-play-tab]')];
  const $search = document.getElementById('play-search');
  const $searchInput = document.getElementById('play-search-input');
  // Settings › Play add-ons
  const $connAddonInstall = document.getElementById('conn-addon-install');
  const $connAddonAdd = document.getElementById('conn-addon-add');
  const $connAddonUrl = document.getElementById('conn-addon-url');
  const $connAddons = document.getElementById('connections-addons');
  const $connAddonHint = document.getElementById('conn-addon-hint');

  const state = {
    addons: [],
    hidden: new Set(),
    preference: 'recommended',
    library: { list: [], continue: [], progress: {}, watched: [] },
    picks: null,
    tab: 'home',
    lists: new Map(),     // a list's key → its titles (this visit)
    details: new Map(),   // type:id → { meta, addon }
    loaded: false,
  };
  // Hidden add-ons are kept by the server's library now (so Golaam's picks
  // leave them out too); what this browser kept before moves there once.
  let hiddenHere = [];
  try {
    const saved = localStorage.getItem(PREFERENCE_KEY);
    if (PREFERENCES.some(entry => entry.value === saved)) state.preference = saved;
    const hidden = JSON.parse(localStorage.getItem(HIDDEN_KEY) || '[]');
    if (Array.isArray(hidden)) hiddenHere = hidden.filter(value => typeof value === 'string');
    state.hidden = new Set(hiddenHere);
  } catch { /* preferences are optional */ }
  const saveLocal = () => {
    try { localStorage.setItem(PREFERENCE_KEY, state.preference); } catch { /* private mode, or a full quota */ }
  };
  const saveHidden = () => libraryAction({ action: 'hidden', keys: [...state.hidden] });

  const getJson = async url => {
    const data = await fetch(url).then(response => response.json());
    if (!data.ok) throw new Error(data.error || 'Play could not answer.');
    return data;
  };

  /* ---------- the library (play-library.mjs on the server) ---------- */
  async function loadLibrary() {
    try {
      state.library = await getJson('/api/play/library');
      const kept = new Set(state.library.hidden || []);
      if (hiddenHere.length) {
        for (const key of hiddenHere) kept.add(key);
        hiddenHere = [];
        state.hidden = kept;
        await saveHidden();
        try { localStorage.removeItem(HIDDEN_KEY); } catch { /* it is kept on the server now either way */ }
      } else state.hidden = kept;
    } catch { /* an empty library still draws */ }
  }

  /* ---------- Golaam's picks (play-picks.mjs on the server: the play_picks tool writes them) ---------- */
  async function loadPicks() {
    try {
      const data = await getJson('/api/play/picks');
      state.picks = data.picks ? {
        asked: data.picks.asked,
        items: data.picks.items.map(item => ({
          meta: { type: item.type, id: item.id, name: item.name, poster: item.poster, background: item.background, releaseInfo: item.year },
          addon: item.addon || state.addons.find(addon => addon.key === item.addonKey) || null,
          why: item.why,
        })),
      } : null;
    } catch { /* no picks is a fine answer */ }
  }
  async function clearPicks() {
    try { await fetch('/api/play/picks', { method: 'DELETE' }); } catch { /* the next load will tell */ }
    state.picks = null;
    home.draw(state.tab);
  }
  async function libraryAction(body) {
    try {
      const data = await fetch('/api/play/library', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then(response => response.json());
      if (data.ok) state.library = data;
    } catch { /* the next load will tell */ }
  }
  const watchedKeys = () => new Set(state.library.watched || []);
  const watchedSet = () => new Set((state.library.watched || []).map(key => key.slice(key.indexOf(':') + 1)));
  /** Where a title was left: the library's place, else one the old player kept in this browser (so nobody loses theirs). */
  function placeFor(type, id) {
    const place = state.library.progress?.[`${type}:${id}`];
    if (place) return place;
    try {
      const legacy = JSON.parse(localStorage.getItem(playerProgressKey({ type, id })) || 'null');
      if (legacy?.time > 8) return { type, id, time: legacy.time, duration: null, videoId: null };
    } catch { /* nothing kept */ }
    return null;
  }

  /* ---------- what the add-ons answer ---------- */
  const lists = () => browsableLists(state.addons, state.hidden);
  async function listTitles(row) {
    if (state.lists.has(row.key)) return state.lists.get(row.key);
    const data = await getJson(`/api/play/catalog?addon=${encodeURIComponent(row.addon.key)}&type=${encodeURIComponent(row.catalog.type)}&catalog=${encodeURIComponent(row.catalog.id)}`);
    const metas = (data.metas || []).filter(meta => meta?.id && meta?.type);
    state.lists.set(row.key, metas);
    return metas;
  }
  async function details(addon, type, id) {
    const key = `${type}:${id}`;
    if (state.details.has(key)) return state.details.get(key).meta;
    const data = await getJson(`/api/play/meta?addon=${encodeURIComponent(addon?.key || '')}&type=${encodeURIComponent(type)}&id=${encodeURIComponent(id)}`);
    if (!data.meta) return null;
    state.details.set(key, { meta: data.meta, addon: data.addon });
    return data.meta;
  }
  async function streams(type, id) {
    const data = await getJson(`/api/play/streams?type=${encodeURIComponent(type)}&id=${encodeURIComponent(id)}`);
    return data.streams || [];
  }
  /** More like this: titles from lists already loaded that share a genre, then from the same list; never the title itself. */
  function moreLike(meta, type, id) {
    const genres = new Set((meta?.genres || meta?.genre || []).map(genre => String(genre).toLowerCase()));
    const seen = new Set([`${type}:${id}`]);
    const sameGenre = [];
    const sameList = [];
    for (const row of lists()) {
      const metas = state.lists.get(row.key) || [];
      const holdsIt = metas.some(entry => entry.type === type && entry.id === id);
      for (const entry of metas) {
        const key = `${entry.type}:${entry.id}`;
        if (seen.has(key) || entry.type !== type) continue;
        const shares = (entry.genres || entry.genre || []).some(genre => genres.has(String(genre).toLowerCase()));
        if (shares) { seen.add(key); sameGenre.push({ meta: entry, addon: row.addon }); }
        else if (holdsIt) { seen.add(key); sameList.push({ meta: entry, addon: row.addon }); }
      }
    }
    return [...sameGenre, ...sameList].slice(0, 12);
  }

  /* ---------- a poster ---------- */
  function posterCard(meta, addon, { why = '', source = '' } = {}) {
    const name = plainText(meta.name) || meta.id;
    const year = plainText(meta.releaseInfo || meta.year || '');
    const listed = state.library.list.some(entry => entry.type === meta.type && entry.id === meta.id);
    return h('button', {
      class: 'play-card', type: 'button', 'aria-label': [name, year, listed ? 'in My list' : ''].filter(Boolean).join(', '),
      on: { click: () => openTitle(addon, meta) },
    },
    h('span', { class: 'play-card-art' },
      meta.poster ? h('img', { src: meta.poster, alt: '', loading: 'lazy', on: { error: event => event.target.replaceWith(h('span', { class: 'play-card-blank', text: name })) } })
        : h('span', { class: 'play-card-blank', text: name })),
    h('span', { class: 'play-card-name', text: name }),
    why ? h('span', { class: 'play-card-why', text: why }) : h('span', { class: 'play-card-meta', text: [year, source && `from ${source}`].filter(Boolean).join(' · ') }));
  }

  /* ---------- the player ---------- */
  const player = createPlayer({
    token: TOKEN,
    saveProgress: place => { void libraryAction({ action: 'progress', place }); },
    onSourceState: info => titlePage.noteSourceState(info),
    onClosed: async () => {
      await loadLibrary();
      if ($view.dataset.view === 'title') titlePage.refresh();
      else if (['home', 'films', 'shows', 'list'].includes($view.dataset.view)) home.draw(state.tab);
    },
  });

  /**
   * Play a film or an episode. The title page passes what it already has; a
   * Continue watching card passes only its place, and the rest is asked for.
   */
  async function playTitle({ meta = null, type, id, video = null, streamId, streams: known = null, choices = null, startWith = null, resumeAt, opener = document.activeElement }) {
    try {
      const full = meta?.videos || type !== 'series' ? meta : (await details(null, type, id).catch(() => null)) || meta;
      const list = known || await streams(type, streamId);
      const offer = choices || sourceChoices(list, { hidden: state.hidden, preference: state.preference }).choices;
      const videos = full?.videos || [];
      let nextUp = null;
      if (type === 'series' && video) {
        const ordered = seasonsOf(videos).flatMap(season => episodesOf(videos, season));
        const after = ordered[ordered.findIndex(entry => entry.id === video.id) + 1];
        if (after) nextUp = { label: `${episodeCode(after)}${after.title || after.name ? ` · ${plainText(after.title || after.name)}` : ''}`, play: () => playTitle({ meta: full, type, id, video: after, streamId: after.id, resumeAt: 0 }) };
      }
      const name = plainText(full?.name) || id;
      player.open({
        context: {
          type, id: streamId, titleType: type, titleId: id, titleName: name,
          name: video ? `${name} · ${episodeCode(video)}` : name,
          subtitle: video ? plainText(video.title || video.name) : plainText(full?.releaseInfo || full?.year || ''),
          runtime: type === 'movie' ? runtimeMinutes(full?.runtime) : null,
          poster: full?.poster, background: full?.background, year: plainText(full?.releaseInfo || full?.year || ''),
          videoId: video?.id || null, season: video ? Number(video.season) : null, episode: video ? Number(video.episode) : null,
          episodeName: video ? plainText(video.title || video.name) : '',
        },
        choices: offer, startWith, resumeAt, nextUp, opener,
        savedPlace: resumeAt === undefined ? placeFor(type, id) : null,
      });
    } catch (error) {
      alertInPlay(error.message || 'Play could not find sources for this.');
    }
  }

  /** Continue watching: straight back into the film or episode, at its place. */
  async function playPlace(place) {
    const meta = await details(null, place.type, place.id).catch(() => null);
    const video = place.type === 'series' ? (meta?.videos || []).find(entry => entry.id === place.videoId) || null : null;
    if (place.type === 'series' && !video) { openTitle(null, { type: place.type, id: place.id, name: place.name, poster: place.poster, background: place.background }); return; }
    playTitle({ meta: meta || { id: place.id, type: place.type, name: place.name }, type: place.type, id: place.id, video, streamId: video?.id || place.id, resumeAt: place.time });
  }

  function alertInPlay(message) {
    const note = h('p', { class: 'section-empty', role: 'status', text: message, style: { padding: '0 var(--play-gutter)' } });
    $view.prepend(note);
    setTimeout(() => note.remove(), 8000);
  }

  /* ---------- the screens ---------- */
  const play = {
    addons: () => state.addons,
    lists,
    listTitles,
    details,
    detailsSource: (type, id) => state.details.get(`${type}:${id}`)?.addon?.manifest?.name || '',
    streams,
    moreLike,
    posterCard,
    library: () => state.library,
    picks: () => state.picks,
    hidden: () => state.hidden,
    preference: () => state.preference,
    setPreference: value => { state.preference = value; saveLocal(); },
    tab: () => state.tab,
    placeFor,
    inList: (type, id) => state.library.list.some(entry => entry.type === type && entry.id === id),
    isWatched: (type, id) => watchedKeys().has(`${type}:${id}`),
    watchedSet,
    async toggleList(meta, type, id) {
      const listed = play.inList(type, id);
      await libraryAction(listed ? { action: 'list-remove', type, id } : { action: 'list-add', item: { ...meta, type, id, name: plainText(meta?.name) || id } });
    },
    setWatched: (target, watched) => libraryAction({ action: 'watched', ...target, watched }),
    async setWatchedMany(targets, watched) { for (const target of targets) await libraryAction({ action: 'watched', ...target, watched }); },
    async toggleHidden(key) {
      if (state.hidden.has(key)) state.hidden.delete(key); else state.hidden.add(key);
      home.draw(state.tab);
      await saveHidden();
    },
    clearPicks,
    ask: text => putInBox(text),
    showTab,
    showList: async row => home.listPage(row, await listTitles(row)),
    openTitle,
    playTitle,
    playPlace,
  };
  const home = createHome({ view: $view, play });
  const titlePage = createTitlePage({ view: $view, play, onBack: () => showTab(state.tab) });

  function showTab(tab) {
    state.tab = tab;
    for (const button of $tabs) {
      const on = button.dataset.playTab === tab;
      button.classList.toggle('is-on', on);
      button.setAttribute('aria-selected', String(on));
    }
    home.draw(tab);
    $view.closest('.section')?.scrollTo({ top: 0 });
  }

  async function openTitle(addon, meta, { autoplay = false } = {}) {
    await titlePage.open({ addon, type: meta.type, id: meta.id, preview: meta });
    if (!autoplay) return;
    const shown = titlePage.current();
    if (!shown) return;
    if (meta.type === 'series') {
      const next = nextEpisode(shown.meta.videos || [], { watched: watchedSet(), place: placeFor(meta.type, meta.id) });
      if (next) playTitle({ meta: shown.meta, type: meta.type, id: meta.id, video: next.video, streamId: next.video.id, resumeAt: next.resumeAt });
    } else {
      const place = placeFor(meta.type, meta.id);
      playTitle({ meta: shown.meta, type: meta.type, id: meta.id, streamId: meta.id, streams: shown.streams, resumeAt: place?.time > 8 ? place.time : 0 });
    }
  }

  async function search(query) {
    home.searchPage(query, null);
    try {
      const data = await getJson(`/api/play/search?q=${encodeURIComponent(query)}`);
      home.searchPage(query, data);
    } catch (error) {
      home.searchPage(query, { metas: [], ignored: [], unavailable: 0 });
      alertInPlay(error.message || 'Search could not be done.');
    }
  }

  async function refreshPlay() {
    try {
      const [addons] = await Promise.all([getJson('/api/play/addons'), loadLibrary(), loadPicks()]);
      const before = state.addons.map(addon => addon.key).join();
      state.addons = addons.addons || [];
      if (before !== state.addons.map(addon => addon.key).join()) state.lists.clear();
    } catch {
      if (!state.loaded) $view.replaceChildren(h('p', { class: 'section-empty', text: 'Could not load your add-on list.', style: { padding: 'var(--s8)' } }));
    }
    state.loaded = true;
    drawConnectionAddons();
    if ($view.dataset.view !== 'title' && $view.dataset.view !== 'search') home.draw(state.tab);
  }

  for (const button of $tabs) button.addEventListener('click', () => showTab(button.dataset.playTab));
  // The bar is clear over the big picture and takes the page's colour once scrolled.
  const $section = $view.closest('.section');
  const $bar = document.querySelector('#section-play .play-bar');
  $section?.addEventListener('scroll', () => $bar?.classList.toggle('is-scrolled', $section.scrollTop > 24), { passive: true });
  $search?.addEventListener('submit', event => {
    event.preventDefault();
    const query = $searchInput.value.trim();
    if (query.length >= 2) search(query);
  });

  /* ---------- Settings › Play add-ons ---------- */
  function drawConnectionAddons() {
    if (!$connAddons) return;
    $connAddons.textContent = '';
    if (!state.addons.length) { $connAddons.append(h('p', { class: 'panel-hint', text: 'No add-ons yet.' })); return; }
    for (const addon of state.addons) {
      const facts = [
        addon.manifest.description,
        addon.host && `from ${addon.host}`,
        addon.manifest.behaviorHints?.p2p && 'P2P streams may expose your IP',
      ].filter(Boolean).join(' · ');
      $connAddons.append(h('div', { class: 'setup-row' },
        h('span', { class: 'setup-name', text: addon.manifest.name }),
        h('span', { class: 'setup-detail', text: facts, title: facts }),
        h('span', { class: 'conn-actions' },
          h('button', { type: 'button', class: 'link-btn', text: 'Browse in Play', on: { click: () => { showSection('play'); showTab('home'); } } }),
          h('button', { type: 'button', class: 'link-btn danger', text: 'Remove', on: { click: () => removeAddon(addon.key) } }))));
    }
  }

  async function installAddon(event) {
    event.preventDefault();
    const manifestUrl = $connAddonUrl.value.trim();
    if (!manifestUrl) return;
    const button = $connAddonInstall.querySelector('button');
    button.disabled = true; button.textContent = 'Installing…';
    if ($connAddonHint) $connAddonHint.textContent = '';
    try {
      const data = await fetch('/api/play/addons', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ manifestUrl }) }).then(response => response.json());
      if (!data.ok) throw new Error(data.error);
      state.addons = data.addons || []; state.lists.clear();
      $connAddonUrl.value = '';
      drawConnectionAddons();
      showAddonForm(false);
    } catch (err) {
      // A network failure arrives as Node's code ("getaddrinfo ENOTFOUND host"): say what it means.
      const message = String(err?.message ?? '');
      const unreachable = /ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ECONNRESET|ETIMEDOUT|fetch failed/i.test(message);
      if ($connAddonHint) $connAddonHint.textContent = unreachable ? 'Could not reach that address. Check the manifest URL, and that this computer is online.' : message || 'Could not install this add-on.';
    } finally { button.disabled = false; button.textContent = 'Install'; }
  }

  async function removeAddon(key) {
    const addon = state.addons.find(entry => entry.key === key);
    if (!confirm(`Remove ${addon?.manifest.name ?? 'this add-on'}?\n\nIts lists and sources leave Play until it is installed again.`)) return;
    try {
      const data = await fetch(`/api/play/addons?key=${encodeURIComponent(key)}`, { method: 'DELETE' }).then(response => response.json());
      if (!data.ok) throw new Error(data.error);
      state.addons = data.addons || []; state.lists.clear();
      state.hidden.delete(key); void saveHidden();
      drawConnectionAddons();
    } catch (err) { if ($connAddonHint) $connAddonHint.textContent = err.message || 'Could not remove this add-on.'; }
  }

  function showAddonForm(open) {
    if (!$connAddonInstall || !$connAddonAdd) return;
    $connAddonInstall.hidden = !open;
    $connAddonAdd.setAttribute('aria-expanded', String(open));
    if (open) $connAddonUrl?.focus();
  }
  $connAddonInstall?.addEventListener('submit', installAddon);
  $connAddonAdd?.addEventListener('click', () => showAddonForm($connAddonInstall?.hidden ?? false));

  return { refreshPlay };
}
