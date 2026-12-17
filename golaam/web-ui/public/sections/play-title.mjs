// ─────────────────────────────────────────────────────────────────────────────
// Play v2: a film's or a show's page
// ─────────────────────────────────────────────────────────────────────────────
// Board "Play v2 board", rows 2 and 3 (2026-11-19). The top is the same for a
// film and a show: the backdrop, the title art (or the name), the facts the
// metadata add-on gave, the main button and an information card. A film then
// has its Source card (what will play, and the length check's verdict); a show
// has its seasons and episodes. Both end with cast, trailers and more like this.
// Only what the add-ons said is shown; nothing is guessed (play-model.mjs).
// ─────────────────────────────────────────────────────────────────────────────

import { secondsLabel, streamProviders } from '../chat-format.mjs';
import { h, quiet, strip } from './play-dom.mjs';
import { enhanceSelect } from './listbox.mjs';
import {
  dateLabel, endsAtLabel, episodeCode, episodesOf, initials, leftLabel, nextEpisode, plainText, seasonsOf, titleFacts, worthResuming,
} from './play-model.mjs';
import { PREFERENCES, firstSource, sourceChoices, sourceName } from './play-sourcing.mjs';
import { scoreSource } from './play-player.mjs';

/**
 * @param {{
 *   view: HTMLElement,
 *   play: object,          // the conductor: library, details(), streams(), playTitle(), hidden(), preference
 *   onBack: () => void,
 * }} deps
 */
export function createTitlePage({ view, play, onBack }) {
  let shown = null; // { addon, type, id, meta, streams, provider, season, order, query }

  async function open({ addon, type, id, preview = {} }) {
    shown = { addon, type, id, meta: preview, streams: null, provider: '', season: null, order: 'oldest', query: '', sourceState: null };
    const mine = shown;
    draw();
    view.focus({ preventScroll: true });
    view.closest('.section')?.scrollTo({ top: 0 });
    const meta = await play.details(addon, type, id).catch(() => null);
    if (shown !== mine) return;
    if (meta) shown.meta = { ...preview, ...meta };
    draw();
    if (type !== 'series') {
      shown.streams = await play.streams(type, id).catch(() => []);
      if (shown === mine) drawSource();
    }
  }

  /** Draw again after the library changed (a place saved, a mark), keeping where the page was scrolled. */
  function refresh() { if (shown && view.isConnected && view.dataset.view === 'title') draw(); }

  /** What the player says about the source it is playing, for the Source card. */
  function noteSourceState(info) {
    if (!shown || !info?.stream) return;
    shown.sourceState = info;
    if (shown.type !== 'series') drawSource();
  }

  function draw() {
    const { meta, type } = shown;
    const facts = titleFacts(meta);
    view.dataset.view = 'title';
    view.replaceChildren(hero(facts), body(facts));
    if (type !== 'series') drawSource();
  }

  /* ---------- the top ---------- */
  function hero(facts) {
    const { type, id } = shown;
    const place = play.placeFor(type, id);
    const listed = play.inList(type, id);
    const watched = play.isWatched(type, id);
    const picture = facts.background || facts.poster;
    const actions = h('div', { class: 'play-actions' });
    if (type === 'series') {
      const videos = shown.meta.videos || [];
      const next = nextEpisode(videos, { watched: play.watchedSet(), place });
      if (next) {
        const label = next.resumeAt > 8 ? `Next: ${episodeCode(next.video)}, from ${secondsLabel(next.resumeAt)}` : `Play ${episodeCode(next.video) || 'the first episode'}`;
        actions.append(h('button', { class: 'btn primary', type: 'button', icon: 'play', text: label, on: { click: () => playEpisode(next.video, next.resumeAt) } }));
      } else {
        actions.append(h('button', { class: 'btn primary', type: 'button', disabled: true, text: 'No episodes listed' }));
      }
    } else if (place && worthResuming(place.time, place.duration)) {
      actions.append(
        h('div', { class: 'play-resume-bar' },
          h('button', { class: 'btn primary', type: 'button', icon: 'play', text: `Resume from ${secondsLabel(place.time)}`, on: { click: () => playFilm(place.time) } }),
          place.duration > 0 ? h('div', { class: 'play-track' }, h('i', { style: { width: `${Math.min(100, place.time / place.duration * 100)}%` } })) : null),
        h('button', { class: 'btn', type: 'button', text: 'Start over', on: { click: () => playFilm(0) } }));
    } else {
      actions.append(h('button', { class: 'btn primary', type: 'button', icon: 'play', text: 'Play', on: { click: () => playFilm(0) } }));
    }
    actions.append(h('button', {
      class: 'play-icon-btn', type: 'button', icon: listed ? 'check' : 'plus', 'aria-pressed': String(listed),
      'aria-label': listed ? 'In My list (take it out)' : 'Add to My list', title: listed ? 'In My list' : 'Add to My list',
      on: { click: async () => { await play.toggleList(shown.meta, type, id); refresh(); } },
    }));
    if (type !== 'series') {
      actions.append(h('button', {
        class: 'play-icon-btn', type: 'button', icon: 'eye', 'aria-pressed': String(watched),
        'aria-label': watched ? 'Watched (mark as not watched)' : 'Mark as watched', title: watched ? 'Watched' : 'Mark as watched',
        on: { click: async () => { await play.setWatched({ type, id }, !watched); refresh(); } },
      }));
    }

    const factLine = h('div', { class: 'play-facts' });
    const addFact = (node, dim = false) => {
      if (!node) return;
      if (factLine.childElementCount) factLine.append(h('span', { class: 'is-dim', text: '·', 'aria-hidden': 'true' }));
      factLine.append(typeof node === 'string' ? h('span', { class: dim ? 'is-dim' : '', text: node }) : node);
    };
    if (facts.rating) factLine.append(h('span', { class: 'play-rating', text: `IMDb ${facts.rating}` }));
    addFact(facts.year);
    addFact(facts.runtime);
    if (type !== 'series' && facts.minutes) addFact(`ends at ${endsAtLabel((facts.minutes * 60) - (place && worthResuming(place.time, place.duration) ? place.time : 0))}`, true);
    if (type === 'series') { const seasons = seasonsOf(shown.meta.videos).filter(season => season > 0).length; if (seasons) addFact(`${seasons} season${seasons === 1 ? '' : 's'}`); }
    addFact(facts.genres.join(', '));

    const credits = [
      facts.directors.length ? `Directed by ${facts.directors.join(', ')}` : '',
      facts.writers.length ? `Written by ${facts.writers.slice(0, 3).join(', ')}` : '',
    ].filter(Boolean).join(' · ');

    const info = h('aside', { class: 'play-info play-card-surface', 'aria-label': 'About this title' });
    const row = (label, value) => { if (value) info.append(h('div', { class: 'play-kv' }, h('span', { text: label }), h('span', { text: value }))); };
    if (type !== 'series') row('Runtime', facts.runtime ? `${facts.runtime} · ends ${endsAtLabel(facts.minutes * 60)}` : '');
    row('Released', facts.released);
    row('Country', facts.country);
    row('Awards', facts.awards);
    row('Details from', play.detailsSource(type, id) || shown.addon?.manifest?.name || '');
    if (type !== 'series') row('Plays from', playsFrom());

    return h('section', { class: 'play-title-hero', 'aria-label': facts.name },
      picture ? h('img', { class: 'play-backdrop', src: picture, alt: '' }) : null,
      h('button', { class: 'btn ghost play-back', type: 'button', icon: 'back', text: 'Play', on: { click: onBack } }),
      h('div', { class: 'play-title-main' },
        facts.logo ? h('img', { class: 'play-logo', src: facts.logo, alt: facts.name, on: { error: event => event.target.replaceWith(h('h1', { class: 'play-big-name', text: facts.name })) } })
          : h('h1', { class: 'play-big-name', text: facts.name }),
        factLine,
        facts.description ? h('p', { class: 'play-summary', text: facts.description }) : null,
        credits ? h('p', { class: 'play-credits', text: credits }) : null,
        actions),
      info.childElementCount ? info : null);
  }

  function playsFrom() {
    if (!shown.streams) return 'looking…';
    const names = [...new Set(shown.streams.flatMap(stream => streamProviders(stream)).filter(addon => !play.hidden().has(addon.key)).map(addon => addon.manifest?.name).filter(Boolean))];
    return names.length ? names.join(', ') : 'no add-on has it';
  }

  /* ---------- below the top ---------- */
  function body(facts) {
    const parts = [];
    if (shown.type !== 'series') parts.push(h('div', { class: 'play-source play-card-surface', id: 'play-source-card' }, quiet('Looking for sources…')));
    else parts.push(episodesBlock());
    if (facts.cast.length || facts.directors.length) {
      parts.push(h('section', { class: 'play-row', 'aria-label': 'Cast' },
        h('div', { class: 'play-row-head' }, h('div', {}, h('h2', { class: 'play-row-title', text: 'Cast' }), h('span', { class: 'play-row-note', text: 'Names from your add-ons. Photos need a movie-database key; not set up.' }))),
        h('div', { class: 'play-people' },
          facts.cast.map(name => person(name)),
          facts.directors.slice(0, 2).map(name => person(name, 'Director')))));
    }
    if (facts.trailers.length) {
      parts.push(h('section', { class: 'play-row', 'aria-label': 'Trailers' },
        h('div', { class: 'play-row-head' }, h('div', {}, h('h2', { class: 'play-row-title', text: 'Trailers' }), h('span', { class: 'play-row-note', text: 'Nothing loads from YouTube until you press one.' }))),
        strip(facts.trailers.map((source, index) => h('button', {
          class: 'play-trailer', type: 'button', icon: 'play', 'aria-label': `Play trailer ${index + 1}`,
          on: { click: event => openTrailer(source, event.currentTarget) },
        }, h('span', { text: `Trailer ${index + 1}` }))), { label: 'Trailers' })));
    }
    const more = play.moreLike(shown.meta, shown.type, shown.id);
    if (more.length) {
      parts.push(h('section', { class: 'play-row', 'aria-label': 'More like this' },
        h('div', { class: 'play-row-head' }, h('div', {}, h('h2', { class: 'play-row-title', text: 'More like this' }), h('span', { class: 'play-row-note', text: 'From your add-ons' }))),
        strip(more.map(item => play.posterCard(item.meta, item.addon)), { label: 'More like this' })));
    }
    return h('div', { class: 'play-body' }, parts);
  }

  function person(name, role = '') {
    return h('div', { class: 'play-person' }, h('span', { class: 'play-face', 'aria-hidden': 'true', text: initials(name) }), h('strong', { text: name }), role ? h('span', { text: role }) : null);
  }

  /* ---------- a film's Source card ---------- */
  function drawSource() {
    const card = view.querySelector('#play-source-card');
    if (!card || !shown) return;
    const streams = shown.streams;
    if (!streams) { card.replaceChildren(quiet('Looking for sources…')); return; }
    const offer = sourceChoices(streams, { hidden: play.hidden(), preference: play.preference(), provider: shown.provider });
    const best = firstSource(offer.choices, { score: scoreSource });
    const state = shown.sourceState;
    const current = state?.stream && offer.choices.includes(state.stream) ? state.stream : best;
    let headline;
    let line;
    if (offer.allHidden) { headline = 'Every add-on with a source is hidden'; line = 'Show one at the foot of Play’s home to use its sources.'; }
    else if (!streams.length) { headline = 'No add-on has a source for this title'; line = 'Add a stream add-on in Settings › Play add-ons.'; }
    else if (!current) { headline = 'Nothing here plays in a browser'; line = 'Choose “Everything” to see peer-to-peer sources and those that need a resolver.'; }
    else {
      headline = sourceName(current);
      if (state?.stream === current && state.state === 'right-length') line = `✓ Right film: the file runs ${secondsLabel(state.duration)}.`;
      else if (state?.stream === current && state.state === 'wrong-length') line = `This file runs ${secondsLabel(state.duration)}: it may be a different film. Try another source.`;
      else if (state?.stream === current && state.state === 'failed') line = 'This source failed last time. Play will try the next one by itself.';
      else line = scoreSource(current) > 0 ? 'Play picked it because it worked before. If it fails, Play tries the next one by itself.' : 'Play picked it. If it fails, Play tries the next one by itself.';
    }
    const text = h('div', { class: 'play-source-text' }, h('span', { class: 'play-eyebrow', text: 'Source' }), h('strong', { text: headline }));
    const lineNode = h('span', { text: line });
    if (line.startsWith('✓')) { lineNode.textContent = ''; lineNode.append(h('span', { class: 'is-ok', text: '✓ Right film' }), line.slice('✓ Right film'.length)); }
    text.append(lineNode);

    const controls = h('div', { class: 'play-source-controls' });
    const select = (label, options, value, onChange) => {
      const element = h('select', { class: 'play-stream-select', 'aria-label': label });
      for (const [optionValue, optionText] of options) element.append(h('option', { value: optionValue, text: optionText }));
      element.value = value;
      element.addEventListener('change', () => onChange(element.value));
      const wrap = h('label', {}, label, element);
      controls.append(wrap);
      try { enhanceSelect(element).refresh(); } catch { /* the plain select still works */ }
    };
    if (offer.providers.length > 1) {
      select('Add-on', [['', 'All add-ons'], ...offer.providers.map(addon => [addon.key, addon.manifest?.name || 'Add-on'])], shown.provider, value => { shown.provider = value; shown.sourceState = null; drawSource(); });
    }
    if (offer.choices.length) {
      const pick = offer.choices.indexOf(shown.picked) >= 0 ? String(offer.choices.indexOf(shown.picked)) : '';
      select(`Change source (${offer.choices.length})`, [['', 'Let Play choose'], ...offer.choices.map((stream, index) => [String(index), sourceName(stream)])], pick, value => {
        shown.picked = value === '' ? null : offer.choices[Number(value)];
        drawSource();
      });
    }
    select('Sources', PREFERENCES.map(entry => [entry.value, entry.label]), play.preference(), value => { play.setPreference(value); shown.picked = null; drawSource(); });
    card.replaceChildren(text, controls);
    // "Plays from" in the information card follows what the sources say.
    const plays = [...view.querySelectorAll('.play-kv')].find(node => node.firstChild?.textContent === 'Plays from');
    if (plays) plays.lastChild.textContent = playsFrom();
  }

  function playFilm(resumeAt) {
    const offer = sourceChoices(shown.streams || [], { hidden: play.hidden(), preference: play.preference(), provider: shown.provider });
    play.playTitle({
      meta: shown.meta, type: shown.type, id: shown.id, streamId: shown.id, streams: shown.streams, choices: offer.choices,
      startWith: shown.picked && offer.choices.includes(shown.picked) ? shown.picked : null, resumeAt,
    });
  }

  /* ---------- a show's seasons and episodes ---------- */
  function episodesBlock() {
    const videos = shown.meta.videos || [];
    const block = h('section', { class: 'play-row', 'aria-label': 'Episodes' });
    if (!videos.length) {
      block.append(quiet(shown.meta.videos ? 'Its add-on lists no episodes.' : 'Looking for episodes…'));
      return block;
    }
    const seasons = seasonsOf(videos);
    if (shown.season === null || !seasons.includes(shown.season)) {
      const place = play.placeFor(shown.type, shown.id);
      const next = nextEpisode(videos, { watched: play.watchedSet(), place });
      shown.season = Number(next?.video?.season ?? seasons[0]);
    }
    const watched = play.watchedSet();
    const place = play.placeFor(shown.type, shown.id);
    const next = nextEpisode(videos, { watched, place });

    const seasonSelect = h('select', { class: 'play-stream-select play-season-select', 'aria-label': 'Season' });
    for (const season of seasons) seasonSelect.append(h('option', { value: String(season), text: season === 0 ? 'Specials' : `Season ${season}` }));
    seasonSelect.value = String(shown.season);
    seasonSelect.addEventListener('change', () => { shown.season = Number(seasonSelect.value); shown.query = ''; redrawEpisodes(); });
    const search = h('input', { type: 'search', placeholder: 'Search episodes', 'aria-label': 'Search episodes', value: shown.query });
    search.addEventListener('input', () => { shown.query = search.value; drawGrid(); });
    const order = h('div', { class: 'activity-tabs', role: 'tablist', 'aria-label': 'Order' },
      ['oldest', 'newest'].map(value => h('button', {
        type: 'button', role: 'tab', class: `activity-tab${shown.order === value ? ' is-on' : ''}`, 'aria-selected': String(shown.order === value),
        text: value === 'oldest' ? 'Oldest' : 'Newest', on: { click: () => { shown.order = value; redrawEpisodes(); } },
      })));
    const inSeason = episodesOf(videos, shown.season);
    const allSeen = inSeason.length && inSeason.every(video => watched.has(video.id));
    const markSeason = h('button', {
      class: 'btn', type: 'button', text: allSeen ? 'Mark season not watched' : 'Mark season watched',
      on: { click: async () => { await play.setWatchedMany(inSeason.map(video => ({ type: shown.type, id: shown.id, videoId: video.id })), !allSeen); redrawEpisodes(); } },
    });
    const grid = h('div', { class: 'play-episodes' });
    const drawGrid = () => {
      const list = episodesOf(videos, shown.season, { order: shown.order, query: shown.query });
      grid.replaceChildren(...(list.length ? list.map(video => episodeCard(video, { watched, place, next })) : [quiet('No episode matches.')]));
    };
    drawGrid();
    block.append(
      h('div', { class: 'play-show-tools' },
        h('label', { class: 'play-season-label' }, seasonSelect),
        h('div', {}, h('label', { class: 'play-search-box' }, h('span', { icon: 'search' }), search), order, markSeason)),
      grid);
    queueMicrotask(() => { try { enhanceSelect(seasonSelect).refresh(); } catch { /* plain select */ } });
    return block;
  }

  function redrawEpisodes() {
    const old = view.querySelector('section[aria-label="Episodes"]');
    if (old) old.replaceWith(episodesBlock());
    const top = view.querySelector('.play-title-hero');
    if (top) top.replaceWith(hero(titleFacts(shown.meta)));
  }

  function episodeCard(video, { watched, place, next }) {
    const seen = watched.has(video.id);
    const here = place?.videoId === video.id ? place : null;
    const isNext = next?.video?.id === video.id;
    const name = plainText(video.title || video.name) || episodeCode(video);
    const aired = dateLabel(video.released || video.firstAired);
    const art = h('span', { class: 'play-episode-art' },
      video.thumbnail ? h('img', { src: video.thumbnail, alt: '', loading: 'lazy' }) : null,
      Number.isInteger(Number(video.episode)) ? h('span', { class: 'play-episode-tag is-code', text: `E${video.episode}` }) : null,
      here && here.duration > 0 ? h('span', { class: 'play-episode-tag is-length', text: leftLabel(here.time, here.duration) }) : null,
      here && here.duration > 0 ? h('span', { class: 'play-track' }, h('i', { style: { width: `${Math.min(100, here.time / here.duration * 100)}%` } })) : null,
      seen ? h('span', { class: 'play-episode-seen', icon: 'check', 'aria-label': 'Watched' }) : null);
    return h('button', {
      class: `play-episode${isNext ? ' is-next' : ''}`, type: 'button',
      'aria-label': `${episodeCode(video)} ${name}${seen ? ', watched' : ''}${here ? `, ${leftLabel(here.time, here.duration)}` : ''}`,
      on: { click: () => playEpisode(video, here && worthResuming(here.time, here.duration) ? here.time : 0) },
    },
    art,
    h('span', { class: 'play-episode-name', text: `${Number.isInteger(Number(video.episode)) ? `${video.episode} · ` : ''}${name}` }),
    plainText(video.overview || video.description) ? h('span', { class: 'play-episode-text', text: plainText(video.overview || video.description) }) : null,
    aired ? h('span', { class: 'play-episode-text', text: `Aired ${aired}` }) : null);
  }

  async function playEpisode(video, resumeAt) {
    play.playTitle({ meta: shown.meta, type: shown.type, id: shown.id, video, streamId: video.id, resumeAt });
  }

  /* ---------- a trailer, over the page ---------- */
  function openTrailer(source, opener) {
    const close = () => { dialog.remove(); document.removeEventListener('keydown', onKey, true); opener?.focus(); };
    const onKey = event => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(); } };
    const dialog = h('div', { class: 'play-dialog', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Trailer', on: { click: event => { if (event.target === dialog) close(); } } },
      h('div', { class: 'play-dialog-frame' }, h('iframe', {
        src: `https://www.youtube-nocookie.com/embed/${encodeURIComponent(source)}?autoplay=1`, title: 'Trailer',
        allow: 'autoplay; encrypted-media; picture-in-picture', allowfullscreen: true,
      })),
      h('button', { class: 'play-icon-btn play-dialog-close', type: 'button', icon: 'close', 'aria-label': 'Close the trailer', on: { click: close } }));
    document.body.append(dialog);
    document.addEventListener('keydown', onKey, true);
    dialog.querySelector('.play-dialog-close').focus();
  }

  return { open, refresh, noteSourceState, current: () => shown };
}
