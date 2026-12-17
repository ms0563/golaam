// ─────────────────────────────────────────────────────────────────────────────
// Play v2: Home, Films, Shows and My list
// ─────────────────────────────────────────────────────────────────────────────
// Board "Play v2 board", row 1 (2026-11-19). From the top: the big picture (a
// title with a backdrop, changed only by its arrows: nothing moves by itself),
// "Not sure what to watch?" (its suggestions put words in Golaam's box, the
// family's rule: nothing sends by itself), Continue watching, Picked for
// tonight when Golaam has picked, My list, one row per list the add-ons give,
// and the add-ons themselves at the foot. Films and Shows are the same page
// with only their kind of list; My list is the list alone.
// ─────────────────────────────────────────────────────────────────────────────

import { secondsLabel } from '../chat-format.mjs';
import { h, quiet, strip } from './play-dom.mjs';
import { PLAY_ASKS, bigPictureTitles, endsAtLabel, episodeCode, leftLabel, listTitle, listsForTab, titleFacts } from './play-model.mjs';

const VISIT_KEY = 'golaam-play-visit';

/**
 * @param {{ view: HTMLElement, play: object }} deps
 */
export function createHome({ view, play }) {
  let drawn = 0; // each draw's number: an answer from an older draw is dropped
  let hero = { titles: [], index: 0 };

  function visitNumber() {
    try {
      const next = (Number(sessionStorage.getItem(VISIT_KEY)) || Number(localStorage.getItem(VISIT_KEY)) || 0) + 1;
      localStorage.setItem(VISIT_KEY, String(next));
      return next;
    } catch { return Math.floor(Date.now() / 86_400_000); }
  }

  async function draw(tab = 'home') {
    const mine = ++drawn;
    view.dataset.view = tab;
    const addons = play.addons();
    if (!addons.length) { view.replaceChildren(emptyPlay()); return; }
    if (tab === 'list') { view.replaceChildren(myListPage()); return; }

    const lists = listsForTab(play.lists(), tab);
    const heroHost = h('div');
    const body = h('div', { class: 'play-body' });
    view.replaceChildren(heroHost, body);

    if (tab === 'home') body.append(askStrip());
    const place = continueRow(tab);
    if (place) body.append(place);
    if (tab === 'home') {
      const picks = picksRow();
      if (picks) body.append(picks);
      const listRow = myListRow();
      if (listRow) body.append(listRow);
    }
    if (!lists.length) body.append(quiet(tab === 'films' ? 'None of your add-ons gives a list of films.' : tab === 'shows' ? 'None of your add-ons gives a list of shows.' : 'Your add-ons give no lists to browse. Search above still works.'));
    const rows = lists.map(list => ({ ...list, metas: null, title: listTitle(list, lists) }));
    const rowNodes = rows.map(row => {
      const node = listRow(row);
      body.append(node);
      return node;
    });
    if (tab === 'home') body.append(addonsStrip());

    // Each list loads on its own and is drawn the moment it answers.
    const visit = visitNumber();
    let heroDrawn = false;
    await Promise.all(rows.map(async (row, index) => {
      row.metas = await play.listTitles(row).catch(error => ({ error }));
      if (mine !== drawn) return;
      rowNodes[index].replaceWith(rowNodes[index] = listRow(row));
      if (!heroDrawn) {
        const ready = rows.filter(entry => Array.isArray(entry.metas));
        const pick = bigPictureTitles(ready, { visit });
        if (pick.titles.length) { heroDrawn = true; hero = { titles: pick.titles, index: pick.start }; drawHero(heroHost, mine); }
      }
    }));
    if (mine !== drawn || heroDrawn) return;
    // No list sent backdrops: ask for the first titles' details, which usually have them.
    const firsts = rows.filter(row => Array.isArray(row.metas)).flatMap(row => row.metas.slice(0, 3).map(meta => ({ meta, addon: row.addon }))).slice(0, 6);
    const detailed = await Promise.all(firsts.map(async ({ meta, addon }) => ({ meta: { ...meta, ...(await play.details(addon, meta.type, meta.id).catch(() => null) || {}) }, addon })));
    if (mine !== drawn) return;
    const pick = bigPictureTitles([{ metas: detailed.map(entry => entry.meta), addon: null }], { visit });
    if (pick.titles.length) {
      hero = { titles: pick.titles.map(entry => ({ meta: entry.meta, addon: detailed.find(item => item.meta.id === entry.meta.id)?.addon })), index: pick.start };
      drawHero(heroHost, mine);
    }
  }

  /* ---------- the big picture ---------- */
  async function drawHero(host, mine) {
    const entry = hero.titles[hero.index];
    if (!entry) { host.replaceChildren(); return; }
    paintHero(host, entry.meta, entry.addon);
    // The list's entry is short; the details fill in the title art, rating and length.
    const full = await play.details(entry.addon, entry.meta.type, entry.meta.id).catch(() => null);
    if (mine !== drawn || hero.titles[hero.index] !== entry || !full) return;
    paintHero(host, { ...entry.meta, ...full }, entry.addon);
  }

  function paintHero(host, meta, addon) {
    const facts = titleFacts(meta);
    const factLine = h('div', { class: 'play-facts' });
    const add = text => { if (!text) return; if (factLine.childElementCount) factLine.append(h('span', { class: 'is-dim', text: '·', 'aria-hidden': 'true' })); factLine.append(h('span', { text })); };
    if (facts.rating) factLine.append(h('span', { class: 'play-rating', text: `IMDb ${facts.rating}` }));
    add(facts.year); add(facts.runtime); add(facts.genres.join(', '));
    const listed = play.inList(meta.type, meta.id);
    const count = hero.titles.length;
    host.replaceChildren(h('section', { class: 'play-hero', 'aria-label': `Featured: ${facts.name}` },
      h('img', { class: 'play-backdrop', src: facts.background, alt: '' }),
      h('div', { class: 'play-hero-body' },
        addon?.manifest?.name ? h('span', { class: 'play-eyebrow', text: `From ${addon.manifest.name} · your add-on` }) : null,
        facts.logo ? h('img', { class: 'play-logo', src: facts.logo, alt: facts.name, on: { error: event => event.target.replaceWith(h('h2', { class: 'play-big-name', text: facts.name })) } })
          : h('h2', { class: 'play-big-name', text: facts.name }),
        factLine.childElementCount ? factLine : null,
        facts.description ? h('p', { class: 'play-summary', text: facts.description }) : null,
        h('div', { class: 'play-actions' },
          h('button', { class: 'btn primary', type: 'button', icon: 'play', text: 'Play', on: { click: () => play.openTitle(addon, meta, { autoplay: true }) } }),
          h('button', { class: 'btn', type: 'button', icon: listed ? 'check' : 'plus', text: 'My list', 'aria-pressed': String(listed), on: { click: async () => { await play.toggleList(meta, meta.type, meta.id); paintHero(host, meta, addon); } } }),
          h('button', { class: 'btn ghost', type: 'button', icon: 'info', text: 'Details', on: { click: () => play.openTitle(addon, meta) } }))),
      count > 1 ? h('div', { class: 'play-pager' },
        h('button', { class: 'play-icon-btn', type: 'button', icon: 'back', 'aria-label': 'Previous pick', on: { click: () => { hero.index = (hero.index - 1 + count) % count; drawHero(host, drawn); } } }),
        h('span', { class: 'play-pager-count', text: `${hero.index + 1} / ${count}` }),
        h('button', { class: 'play-icon-btn', type: 'button', icon: 'next', 'aria-label': 'Next pick', on: { click: () => { hero.index = (hero.index + 1) % count; drawHero(host, drawn); } } })) : null));
  }

  /* ---------- Golaam, when you don't know what to watch ---------- */
  function askStrip() {
    return h('div', { class: 'play-ask play-card-surface' },
      h('span', { class: 'play-orb', 'aria-hidden': 'true' }),
      h('div', { class: 'play-ask-text' }, h('strong', { text: 'Not sure what to watch?' }), h('span', { text: 'Tell Golaam what you feel like. It looks only in your add-ons.' })),
      PLAY_ASKS.map(ask => h('button', { class: 'chip', type: 'button', text: ask.label, title: ask.words, on: { click: () => play.ask(ask.words) } })));
  }

  function picksRow() {
    const picks = play.picks();
    if (!picks?.items?.length) return null;
    return h('section', { class: 'play-row', 'aria-label': 'Picked for tonight' },
      h('div', { class: 'play-row-head' },
        h('div', {}, h('span', { class: 'play-orb is-small', 'aria-hidden': 'true' }), h('h2', { class: 'play-row-title', text: 'Picked for tonight' }),
          picks.asked ? h('span', { class: 'play-row-note', text: `by Golaam, for “${picks.asked}”` }) : null),
        h('span', { class: 'play-row-actions' },
          h('span', { class: 'play-row-note', text: 'From your add-ons only' }),
          h('button', { class: 'link-btn', type: 'button', text: 'Clear', 'aria-label': 'Clear Golaam’s picks', on: { click: () => play.clearPicks() } }))),
      strip(picks.items.map(item => play.posterCard(item.meta, item.addon, { why: item.why })), { label: 'Picked for tonight' }));
  }

  /* ---------- your places and your list ---------- */
  function continueRow(tab) {
    const kind = tab === 'films' ? 'movie' : tab === 'shows' ? 'series' : null;
    const places = play.library().continue.filter(place => !kind || place.type === kind);
    if (!places.length) return null;
    return h('section', { class: 'play-row', 'aria-label': 'Continue watching' },
      h('div', { class: 'play-row-head' }, h('div', {}, h('h2', { class: 'play-row-title', text: 'Continue watching' }))),
      strip(places.map(place => {
        const picture = place.background || place.poster;
        const label = place.type === 'series' && place.episode ? `${episodeCode(place)}${place.episodeName ? ` · ${place.episodeName}` : ''}` : '';
        return h('button', {
          class: 'play-card is-wide', type: 'button',
          'aria-label': `${place.name}${label ? `, ${label}` : ''}: resume from ${secondsLabel(place.time)}${place.duration ? `, ${leftLabel(place.time, place.duration)}` : ''}`,
          on: { click: () => play.playPlace(place) },
        },
        h('span', { class: 'play-card-art' },
          picture ? h('img', { src: picture, alt: '', loading: 'lazy' }) : h('span', { class: 'play-card-blank', text: place.name }),
          place.duration > 0 ? h('span', { class: 'play-card-progress' }, h('span', { class: 'play-track' }, h('i', { style: { width: `${Math.min(100, place.time / place.duration * 100)}%` } }))) : null),
        h('span', { class: 'play-card-name', text: place.name }),
        h('span', { class: 'play-card-meta', text: [label, place.duration > 0 ? `${leftLabel(place.time, place.duration)} · ends ${endsAtLabel(place.duration - place.time)}` : ''].filter(Boolean).join(' · ') }));
      }), { label: 'Continue watching' }));
  }

  function myListRow() {
    const list = play.library().list;
    if (!list.length) return null;
    return h('section', { class: 'play-row', 'aria-label': 'My list' },
      h('div', { class: 'play-row-head' }, h('div', {}, h('h2', { class: 'play-row-title', text: 'My list' })),
        h('button', { class: 'link-btn', type: 'button', text: 'See all ›', on: { click: () => play.showTab('list') } })),
      strip(list.slice(0, 20).map(item => play.posterCard(item, null)), { label: 'My list' }));
  }

  function myListPage() {
    const list = play.library().list;
    return h('div', { class: 'play-body', style: { paddingTop: 'var(--s4)' } },
      h('section', { class: 'play-row', 'aria-label': 'My list' },
        h('div', { class: 'play-row-head' }, h('div', {}, h('h2', { class: 'play-row-title', text: 'My list' }), h('span', { class: 'play-row-note', text: list.length ? `${list.length} title${list.length === 1 ? '' : 's'}` : '' }))),
        list.length ? h('div', { class: 'play-grid-cards' }, list.map(item => play.posterCard(item, null)))
          : quiet('Nothing yet. The + on a title, or My list in the big picture, puts it here.')));
  }

  /* ---------- one row per list the add-ons give ---------- */
  function listRow(row) {
    const head = h('div', { class: 'play-row-head' },
      h('div', {}, h('h2', { class: 'play-row-title', text: row.title || listTitle(row) }), h('span', { class: 'play-row-note', text: row.addon.manifest?.name || '' })),
      Array.isArray(row.metas) && row.metas.length > 12 ? h('button', { class: 'link-btn', type: 'button', text: 'See all ›', on: { click: () => play.showList(row) } }) : null);
    let content;
    if (row.metas === null) content = h('div', { class: 'play-strip play-loading', 'aria-busy': 'true' }, quiet('Loading…'));
    else if (row.metas?.error) content = quiet(/HTTP 504/.test(row.metas.error?.message || '') ? 'This list is not answering right now. Try again shortly.' : (row.metas.error?.message || 'This list could not be loaded.'));
    else if (!row.metas.length) content = quiet('This list is empty.');
    else content = strip(row.metas.slice(0, 30).map(meta => play.posterCard(meta, row.addon)), { label: row.title || listTitle(row) });
    return h('section', { class: 'play-row', 'aria-label': row.title || listTitle(row) }, head, content);
  }

  /** A whole list, as a grid: "See all". */
  function listPage(row, metas) {
    view.dataset.view = 'list-page';
    view.replaceChildren(h('div', { class: 'play-body', style: { paddingTop: 'var(--s4)' } },
      h('button', { class: 'btn ghost', type: 'button', icon: 'back', text: 'Play', style: { alignSelf: 'flex-start' }, on: { click: () => play.showTab(play.tab()) } }),
      h('section', { class: 'play-row', 'aria-label': row.catalog.name || row.catalog.id },
        h('div', { class: 'play-row-head' }, h('div', {}, h('h2', { class: 'play-row-title', text: row.catalog.name || row.catalog.id }), h('span', { class: 'play-row-note', text: row.addon.manifest?.name || '' }))),
        h('div', { class: 'play-grid-cards' }, metas.map(meta => play.posterCard(meta, row.addon))))));
  }

  /** Search results across every add-on that can search. */
  function searchPage(query, results) {
    view.dataset.view = 'search';
    const body = h('div', { class: 'play-body', style: { paddingTop: 'var(--s4)' } });
    const head = h('div', { class: 'play-row-head' }, h('div', {}, h('h2', { class: 'play-row-title', text: `“${query}”` }), h('span', { class: 'play-row-note', text: results ? `${results.metas.length} found` : 'Searching your add-ons…' })));
    body.append(h('button', { class: 'btn ghost', type: 'button', icon: 'back', text: 'Play', style: { alignSelf: 'flex-start' }, on: { click: () => play.showTab(play.tab()) } }), head);
    if (results) {
      const ignored = [...new Set((results.ignored || []).map(entry => entry.addon?.manifest?.name).filter(Boolean))];
      if (ignored.length) body.append(quiet(`Left out ${ignored.join(', ')}: ${ignored.length === 1 ? 'it gives' : 'they give'} the same list whatever you search.`));
      if (!results.metas.length) body.append(quiet(`Nothing matched in your add-ons that can search.${results.unavailable ? ` ${results.unavailable} list${results.unavailable === 1 ? ' was' : 's were'} not answering.` : ''}`));
      else body.append(h('div', { class: 'play-grid-cards' }, results.metas.map(result => play.posterCard(result.meta, result.addon, { source: result.addon?.manifest?.name }))));
    }
    view.replaceChildren(body);
  }

  /* ---------- your add-ons, at the foot ---------- */
  function addonsStrip() {
    const hidden = play.hidden();
    return h('section', { class: 'play-row', 'aria-label': 'Your add-ons' },
      h('div', { class: 'play-row-head' }, h('div', {}, h('h2', { class: 'play-row-title', style: { fontSize: '16px' }, text: 'Your add-ons' })),
        h('button', { class: 'link-btn', type: 'button', 'data-open-settings': 'addons', text: 'Add or remove them in Settings › Play add-ons' })),
      h('div', { class: 'play-addons-strip' }, play.addons().map(addon => {
        const isHidden = hidden.has(addon.key);
        const kinds = addonKinds(addon);
        const hints = addon.manifest.behaviorHints || {};
        // The old Play's note, kept: a generic manifest that needs its settings gives nothing until they are chosen.
        const needsSetup = Boolean(hints.configurationRequired);
        const status = isHidden ? 'Hidden: its lists and sources are left out' : needsSetup ? 'Needs its settings before it gives anything' : kinds;
        return h('div', { class: `play-addon-card play-card-surface${isHidden ? ' is-hidden-provider' : ''}` },
          h('div', { class: 'play-addon-text' },
            h('strong', { text: addon.manifest.name, title: addon.manifest.name }),
            h('span', { class: needsSetup && !isHidden ? 'is-warning' : '', text: status })),
          h('div', { class: 'play-addon-actions' },
            addon.configureUrl && (hints.configurable || hints.configurationRequired)
              ? h('a', { class: 'chip', href: addon.configureUrl, target: '_blank', rel: 'noopener noreferrer', icon: 'external', text: 'Configure', title: 'Opens the add-on’s own settings page' }) : null,
            h('button', { class: 'chip', type: 'button', text: isHidden ? 'Show' : 'Hide', 'aria-pressed': String(isHidden), on: { click: () => play.toggleHidden(addon.key) } })));
      })));
  }

  function emptyPlay() {
    return h('div', { class: 'play-body', style: { paddingTop: 'var(--s8)' } },
      h('div', { class: 'play-ask play-card-surface', style: { maxWidth: '720px' } },
        h('div', { class: 'play-ask-text' },
          h('strong', { text: 'Play shows films and shows from add-ons you choose.' }),
          h('span', { text: 'Golaam brings none of its own. Add a Stremio-compatible add-on by its address, and its lists, details and sources appear here.' })),
        h('button', { class: 'btn primary', type: 'button', 'data-open-settings': 'addons', text: 'Add an add-on' })));
  }

  return { draw, listPage, searchPage };
}

/** What an add-on does, in words: "Films and shows · lists and details · plays them". */
export function addonKinds(addon) {
  const types = addon.manifest?.types || [];
  const resources = addon.manifest?.resources || [];
  const kinds = [types.includes('movie') && 'films', types.includes('series') && 'shows', types.filter(type => !['movie', 'series'].includes(type)).length && 'more'].filter(Boolean);
  const does = [
    (resources.includes('catalog') || resources.includes('meta')) && 'lists and details',
    resources.includes('stream') && 'plays them',
    resources.includes('subtitles') && 'subtitles',
  ].filter(Boolean);
  const head = kinds.length ? kinds.join(' and ') : '';
  const flags = addon.manifest?.behaviorHints?.p2p ? 'peer-to-peer: may share your IP' : '';
  return [head && head[0].toUpperCase() + head.slice(1), does.join(', '), flags].filter(Boolean).join(' · ') + (resources.includes('stream') ? '' : (does.length ? ' · plays nothing itself' : ''));
}
