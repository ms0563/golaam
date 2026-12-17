// ─────────────────────────────────────────────────────────────────────────────
// Models for this computer (Settings › Accounts & models › Local models)
// ─────────────────────────────────────────────────────────────────────────────
// Board "Golaam board: models for this computer", artboard "Browser" (the user, 2026-12-16: "Yes, your
// picks"). What this computer is, Golaam's tested picks for it, and Ollama's whole library with how each
// model runs here: Fits, Runs slowly, Too big. Install (with its progress, Cancel), Use it, Remove.
// Ideas from Odysseus's Cookbook (its hardware chips, Rescan and Edit, the fit dots, a row's sizes,
// downloads that go on in the background), in Golaam's words. The server: routes/local-models.mjs.
//
// One screen, three doors: setup's On this computer, the model menu's "Find models for this computer…",
// and the Local models row in Accounts & models. It is a Settings page without a tab of its own
// (settings.mjs SUB_PANELS); its first line goes back to Accounts & models.
// ─────────────────────────────────────────────────────────────────────────────
import { attachMenu } from './popup.mjs';

const esc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export const FIT_WORDS = { fits: 'Fits', runs: 'Runs slowly', 'too-big': 'Too big' };
export const SPEED_WORDS = { fast: 'Fast', okay: 'Okay', slow: 'Slow' };
export const KINDS = [
  { id: 'everyday', words: 'Everyday' },
  { id: 'coding', words: 'Coding' },
  { id: 'vision', words: 'Sees pictures' },
  { id: 'thinking', words: 'Thinks first' },
];
export const SORTS = [
  { id: 'best', words: 'Best here' },
  { id: 'used', words: 'Most used' },
  { id: 'new', words: 'Newest' },
  { id: 'small', words: 'Smallest' },
];
const PAGE = 40;
const POPULAR_DAYS = 180;

/** The version a row shows: the one picked among its sizes, else the one the server offers. */
export function shownVersion(model, picked = {}) {
  return model.versions.find(v => v.tag === picked[model.name]) ?? model.versions.find(v => v.tag === model.offered) ?? model.versions[0];
}

/**
 * The rows to show, in order: a search (name or what it is), "Works with Golaam", a kind, Popular now
 * (changed in the last half year, most used first), and the sort. `hidden` counts what "Works with
 * Golaam" alone hides (the board's "159 more can't use Golaam's tools").
 */
export function filterModels(models, { search = '', works = true, kind = null, popular = false, sort = 'best', picked = {}, now = Date.now() } = {}) {
  const words = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const kindOf = m => kind === 'coding' ? m.coding
    : kind === 'vision' ? m.capabilities.includes('vision')
    : kind === 'thinking' ? m.capabilities.includes('thinking')
    : kind === 'everyday' ? !m.coding && !m.capabilities.includes('embedding')
    : true;
  const recent = m => { const t = Date.parse(m.updated); return Number.isFinite(t) && now - t < POPULAR_DAYS * 86_400_000; };
  const matches = models.filter(m => words.every(w => `${m.name} ${m.description}`.toLowerCase().includes(w)) && kindOf(m) && (!popular || recent(m)));
  const shown = works ? matches.filter(m => m.works) : matches;
  const fitRank = { fits: 0, runs: 1, 'too-big': 2 };
  const order = {
    best: (a, b) => Number(b.works) - Number(a.works) || fitRank[shownVersion(a, picked).fit] - fitRank[shownVersion(b, picked).fit] || b.pulls - a.pulls,
    used: (a, b) => b.pulls - a.pulls,
    new: (a, b) => (Date.parse(b.updated) || 0) - (Date.parse(a.updated) || 0),
    small: (a, b) => shownVersion(a, picked).bytes - shownVersion(b, picked).bytes,
  }[popular ? 'used' : sort] ?? (() => 0);
  return { rows: [...shown].sort(order), hidden: works ? matches.length - shown.length : 0 };
}

/** A download in words: "1.9 of 4.9 GB · about 3 min left". */
export function pullWords(pull, rate = 0) {
  const gb = b => (b / 1e9).toFixed(b >= 1e10 ? 0 : 1);
  if (!(pull.total > 0)) return 'Starting…';
  const left = rate > 0 ? Math.max(1, Math.round((pull.total - pull.completed) / rate / 60)) : null;
  return `${gb(pull.completed)} of ${gb(pull.total)} GB${left ? ` · about ${left} min left` : ''}`;
}

/** Models for this computer. `selection()`: what the menus at the top say. `useModel(id)`: answers with it. */
export function createLocalModels({ $root, selection = () => ({}), useModel = () => {}, onInstalled = () => {}, fetchImpl = (...a) => fetch(...a) }) {
  const state = { data: null, search: '', works: true, kind: null, popular: false, sort: 'best', open: null, picked: {}, limit: PAGE, setting: false, error: '' };
  const pulls = new Map(); // id → { ...pull, rate, at }
  const listeners = new Set(); // setup's On this computer, drawn again as a download goes
  let polling = null;
  let loading = null;

  const api = async (path, body) => {
    const res = await fetchImpl(path, body === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.ok === false) throw new Error(data.error || `Golaam said ${res.status}`);
    return data;
  };

  function takePulls(list) {
    const now = Date.now();
    for (const p of list ?? []) {
      const old = pulls.get(p.id);
      let rate = old?.rate ?? 0;
      if (old && p.status === 'downloading' && p.completed > old.completed && now > old.at) {
        const r = (p.completed - old.completed) / ((now - old.at) / 1000);
        rate = rate ? rate * 0.7 + r * 0.3 : r;
      }
      if (old?.status === 'downloading' && p.status === 'done') onInstalled(p.id);
      pulls.set(p.id, { ...p, rate, at: now });
    }
    for (const fn of listeners) { try { fn(); } catch { /* one listener's trouble is its own */ } }
    const running = [...pulls.values()].some(p => p.status === 'downloading');
    if (running && !polling) polling = setInterval(poll, 1000);
    if (!running && polling) { clearInterval(polling); polling = null; }
  }

  async function poll() {
    try {
      const before = new Set([...pulls.values()].filter(p => p.status === 'downloading').map(p => p.id));
      takePulls((await api('/api/local-models/pulls')).pulls);
      const finished = [...before].some(id => pulls.get(id)?.status !== 'downloading');
      // One finished: what is installed changed; read it all again.
      if (finished) await refresh();
      else draw();
    } catch { /* Golaam restarting: the next second asks again */ }
  }

  async function refresh({ scan = false } = {}) {
    loading = (async () => {
      try {
        state.data = scan ? await api('/api/local-models/scan', {}) : await api('/api/local-models');
        state.error = '';
        takePulls(state.data.pulls);
      } catch (err) {
        state.error = `Could not read this computer's models: ${err.message}`;
      }
      draw();
    })();
    return loading;
  }

  const usingNow = () => {
    const s = selection();
    return s.provider === 'ollama' ? s.model : null;
  };

  /* ---------- drawing ---------- */

  const dot = fit => `<span class="lm-dot" data-fit="${esc(fit)}" aria-hidden="true"></span>`;

  function computerHtml(d) {
    const c = d.computer;
    const chips = c.chips.map(t => `<span class="lm-chip">${esc(t)}</span>`).join('');
    const setLine = c.set ? '<span class="lm-set-note">set by you</span>' : '';
    const form = state.setting ? `
      <form class="lm-set" data-lm="set-form">
        <label>Graphics card memory <input type="number" name="gpuGb" min="0" max="1024" step="0.5" inputmode="decimal" required> GB</label>
        <span class="lm-set-hint">0 if it has none. On a Mac: how much of its memory models may use.</span>
        <button type="submit" class="btn primary">Save</button>
        ${c.set ? '<button type="button" class="link-btn" data-lm="set-forget">Use what Golaam reads</button>' : ''}
        <button type="button" class="link-btn" data-lm="set-cancel">Cancel</button>
      </form>` : '';
    return `
      <div class="lm-computer">
        <span class="lm-eyebrow">This computer</span>
        ${chips}${setLine}
        <span class="lm-grow"></span>
        <button type="button" class="link-btn lm-set-open" data-lm="set-open">Not right? Set it yourself</button>
        <button type="button" class="btn" data-lm="scan">↻ Scan again</button>
        ${form}
      </div>`;
  }

  function actionHtml(id, version, { installed, using, running }) {
    const pull = pulls.get(id);
    if (pull?.status === 'downloading') return `<button type="button" class="btn" data-lm="cancel" data-model="${esc(id)}">Cancel</button>`;
    if (using) return '<button type="button" class="btn" disabled>Using now</button>';
    if (installed) return `<button type="button" class="btn" data-lm="use" data-model="${esc(id)}">Use it</button><button type="button" class="link-btn danger" data-lm="remove" data-model="${esc(id)}">Remove</button>`;
    const off = running ? '' : ' disabled title="Start Ollama to install models"';
    const big = version?.fit === 'too-big';
    return `<button type="button" class="btn${big ? ' ghost lm-quiet' : ''}" data-lm="install" data-model="${esc(id)}"${off}>${big ? 'Install anyway' : 'Install'}</button>`;
  }

  function pullHtml(id) {
    const pull = pulls.get(id);
    if (!pull) return '';
    if (pull.status === 'downloading') {
      const pct = pull.total > 0 ? Math.min(100, Math.round((pull.completed / pull.total) * 100)) : 0;
      return `<div class="lm-pull"><div class="lm-bar" role="progressbar" aria-valuenow="${pct}" aria-valuemin="0" aria-valuemax="100" aria-label="Downloading ${esc(id)}"><span style="width:${pct}%"></span></div><span>${esc(pullWords(pull, pull.rate))} · keeps going if you close this; Golaam says when it's ready</span></div>`;
    }
    if (pull.status === 'failed') return `<div class="lm-pull lm-pull-failed">Didn't finish: ${esc(pull.error)}</div>`;
    if (pull.status === 'done') return '<div class="lm-pull lm-pull-done">Installed. It joins the model menu in a moment.</div>';
    return '';
  }

  function picksHtml(d) {
    if (!d.picks.length) return '';
    const using = usingNow();
    const installed = new Set(d.installed.map(i => i.id));
    // The lit button: the first pick not yet here (the board's "Install · 2.0 GB").
    const first = d.picks.findIndex(p => !installed.has(p.id) && pulls.get(p.id)?.status !== 'downloading');
    const cards = d.picks.map((p, i) => {
      const pull = pulls.get(p.id);
      const tag = p.id === using ? 'Using now' : pull?.status === 'downloading' && pull.total ? `Downloading ${Math.round((pull.completed / pull.total) * 100)}%` : '';
      const isInstalled = installed.has(p.id);
      let button;
      if (pull?.status === 'downloading') button = `<button type="button" class="btn" data-lm="cancel" data-model="${esc(p.id)}">Cancel</button>`;
      else if (p.id === using) button = '<button type="button" class="btn" disabled>Using now</button>';
      else if (isInstalled) button = `<button type="button" class="btn" data-lm="use" data-model="${esc(p.id)}">Use it</button>`;
      else button = `<button type="button" class="btn${i === first ? ' primary' : ''}" data-lm="install" data-model="${esc(p.id)}"${d.ollama.running ? '' : ' disabled'}>Install · ${esc(p.size)}</button>`;
      return `
        <div class="lm-pick${p.id === using ? ' is-using' : ''}">
          <div class="lm-pick-head"><span class="lm-pick-name">${esc(p.name)} · ${esc(p.tag)}</span><span class="lm-grow"></span><span class="lm-pick-tag">${esc(tag)}</span></div>
          <div class="lm-what">${esc(p.why)}</div>
          <div class="lm-pick-foot">${dot(p.fit)}<span>${esc(FIT_WORDS[p.fit])} · ${esc(SPEED_WORDS[p.speed] ?? '')}${p.speed === 'okay' ? ' speed' : ''}</span><span class="lm-grow"></span>${button}</div>
        </div>`;
    }).join('');
    return `
      <div class="lm-section">
        <div class="lm-head"><span class="lm-eyebrow">Best for Golaam here</span><span class="lm-head-note">tested by Golaam on real work: tools, files, reminders</span></div>
        <div class="lm-picks">${cards}</div>
      </div>`;
  }

  function toolbarHtml(total) {
    const press = (on, attrs, words) => `<button type="button" class="lm-filter" aria-pressed="${on}" ${attrs}>${words}</button>`;
    const sort = SORTS.find(s => s.id === state.sort) ?? SORTS[0];
    return `
      <div class="lm-toolbar">
        <span class="lm-eyebrow">All models · ${total}</span>
        <input type="search" class="lm-search" data-lm="search" placeholder="Search models…" aria-label="Search models" value="${esc(state.search)}">
        ${press(state.works, 'data-lm="works"', '✓ Works with Golaam')}
        ${KINDS.map(k => press(state.kind === k.id, `data-lm="kind" data-kind="${k.id}"`, esc(k.words))).join('')}
        <span class="gl-menu-anchor"><button type="button" class="lm-filter lm-sort" data-lm="sort">Sort: ${esc(sort.words)} ▾</button><div class="gl-menu" role="menu" hidden>${SORTS.map(s => `<button type="button" class="gl-menu-item" role="menuitem" data-sort="${s.id}" aria-pressed="${s.id === state.sort}"><span>${esc(s.words)}</span></button>`).join('')}</div></span>
        ${press(state.popular, 'data-lm="popular"', 'Popular now')}
      </div>`;
  }

  function rowHtml(m, d, using) {
    const v = shownVersion(m, state.picked);
    const installedHere = m.versions.filter(x => x.installed);
    const isUsing = v.id === using;
    const mark = isUsing ? '● Installed · using now' : v.installed ? '● Installed' : installedHere.length ? `● ${installedHere.map(x => x.tag).join(', ')} installed` : '';
    const open = state.open === m.name;
    const notGolaam = m.works ? '' : '<span class="lm-not">can\'t use Golaam\'s tools</span>';
    const sizes = open ? `
      <div class="lm-sizes">
        <div class="lm-sizes-note">Its sizes on this computer. Bigger is cleverer and slower. <a href="https://ollama.com/library/${encodeURIComponent(m.name)}" target="_blank" rel="noopener noreferrer">Ollama page ↗</a></div>
        <div class="lm-size-row">${m.versions.map(x => `<button type="button" class="lm-size" data-lm="size" data-name="${esc(m.name)}" data-tag="${esc(x.tag)}" aria-pressed="${x.tag === v.tag}" title="${esc(FIT_WORDS[x.fit])}">${dot(x.fit)}${esc(x.tag)} · ${esc(x.size)}</button>`).join('')}</div>
      </div>` : '';
    return `
      <div class="lm-row${open || isUsing ? ' is-lit' : ''}" data-fit="${esc(v.fit)}">
        <div class="lm-cells" data-lm="row" data-name="${esc(m.name)}" role="button" tabindex="0" aria-expanded="${open}">
          <span class="lm-fit">${dot(v.fit)}<span>${esc(FIT_WORDS[v.fit])}</span></span>
          <span class="lm-model"><span><span class="lm-name">${esc(m.name)} · ${esc(v.tag)}</span> <span class="lm-mark">${esc(mark)}</span>${notGolaam}</span><span class="lm-what">${esc(m.description)}</span></span>
          <span class="lm-dim">${esc(v.size)}</span>
          <span class="lm-dim">${esc(SPEED_WORDS[v.speed] ?? '—')}</span>
          <span class="lm-actions">${actionHtml(v.id, v, { installed: v.installed, using: isUsing, running: d.ollama.running })}</span>
        </div>
        ${pullHtml(v.id)}${sizes}
      </div>`;
  }

  /** Installed models the library does not list (made or pulled by other names). */
  function othersHtml(d, using) {
    return d.installed.filter(i => !i.inLibrary).map(i => `
      <div class="lm-row${i.id === using ? ' is-lit' : ''}" data-fit="${esc(i.fit)}">
        <div class="lm-cells">
          <span class="lm-fit">${dot(i.fit)}<span>${esc(FIT_WORDS[i.fit])}</span></span>
          <span class="lm-model"><span><span class="lm-name">${esc(i.id)}</span> <span class="lm-mark">${i.id === using ? '● Installed · using now' : '● Installed'}</span></span><span class="lm-what">On this computer; not in Ollama's library</span></span>
          <span class="lm-dim">${esc(i.size)}</span>
          <span class="lm-dim">${esc(SPEED_WORDS[i.speed] ?? '—')}</span>
          <span class="lm-actions">${actionHtml(i.id, i, { installed: true, using: i.id === using, running: d.ollama.running })}</span>
        </div>
      </div>`).join('');
  }

  function draw() {
    if (!$root) return;
    // Typing in the search box redraws the list only, so the box keeps its focus and caret.
    const d = state.data;
    if (!d) {
      $root.innerHTML = state.error ? `<p class="section-note lm-error">${esc(state.error)}</p>` : '<p class="section-note">Reading this computer…</p>';
      return;
    }
    const focused = document.activeElement?.dataset?.lm === 'search' && $root.contains(document.activeElement);
    const caret = focused ? document.activeElement.selectionStart : null;
    const ollama = d.ollama.running ? '' : `<p class="lm-note">Ollama is not running, so nothing can be installed yet. <a href="https://ollama.com/download" target="_blank" rel="noopener noreferrer">Get Ollama ↗</a> or start it, then press Scan again. The list still says what runs here.</p>`;
    $root.innerHTML = `${computerHtml(d)}${ollama}${picksHtml(d)}<div class="lm-section" data-lm="list"></div>${state.error ? `<p class="section-note lm-error">${esc(state.error)}</p>` : ''}`;
    drawList();
    if (focused) {
      const box = $root.querySelector('[data-lm="search"]');
      box?.focus();
      box?.setSelectionRange(caret, caret);
    }
  }

  function drawList() {
    const d = state.data;
    const $list = $root?.querySelector('[data-lm="list"]');
    if (!d || !$list) return;
    const using = usingNow();
    const { rows, hidden } = filterModels(d.models, state);
    const shown = rows.slice(0, state.limit);
    const more = rows.length - shown.length;
    const others = state.search || state.kind || state.popular ? '' : othersHtml(d, using);
    const empty = !shown.length && !others
      ? `<div class="lm-empty">${state.search ? `Nothing called “${esc(state.search)}”` : 'No model matches these'}${hidden ? ` that works with Golaam. ${hidden} more can't use its tools.` : '.'}</div>` : '';
    $list.innerHTML = `${toolbarHtml(d.models.length)}
      <div class="lm-table">
        <div class="lm-cells lm-header"><span>On this computer</span><span>Model</span><span>Size</span><span>Speed</span><span></span></div>
        ${others}${shown.map(m => rowHtml(m, d, using)).join('')}${empty}
        ${more > 0 ? `<div class="lm-foot"><button type="button" class="link-btn" data-lm="more">Show ${Math.min(more, PAGE)} more</button> · ${more} not shown yet</div>` : ''}
        ${hidden ? `<div class="lm-foot">${hidden} more can't use Golaam's tools (they chat, but can't open files, search or remind). <button type="button" class="link-btn" data-lm="works-off">Show them</button></div>` : ''}
      </div>`;
    // Sort ▾: the page's one pop-up (popup.mjs), drawn again with the toolbar.
    const sortButton = $list.querySelector('[data-lm="sort"]');
    const menu = sortButton?.nextElementSibling;
    if (!sortButton || !menu) return;
    const sortMenu = attachMenu({ button: sortButton, menu });
    menu.addEventListener('click', e => {
      const pick = e.target.closest('[data-sort]');
      if (!pick) return;
      state.sort = pick.dataset.sort;
      state.popular = false;
      sortMenu.close();
      drawList();
      $list.querySelector('[data-lm="sort"]')?.focus();
    });
  }

  /* ---------- what a press does ---------- */

  async function act(fn) {
    try {
      await fn();
    } catch (err) {
      state.error = err.message;
      draw();
    }
  }

  /** Downloads a model through Ollama; its progress shows here and in setup (onPulls). */
  async function install(id) {
    const r = await api('/api/local-models/pull', { model: id });
    state.error = '';
    takePulls([r.pull]);
    draw();
  }
  async function cancel(id) {
    await api('/api/local-models/cancel', { model: id });
    await poll();
  }

  $root?.addEventListener('click', e => {
    const t = e.target.closest('[data-lm]');
    if (!t || !$root.contains(t)) return;
    const id = t.dataset.model;
    switch (t.dataset.lm) {
      case 'scan': t.disabled = true; t.textContent = 'Scanning…'; void refresh({ scan: true }); break;
      case 'set-open': state.setting = true; draw(); $root.querySelector('[name="gpuGb"]')?.focus(); break;
      case 'set-cancel': state.setting = false; draw(); break;
      case 'set-forget': state.setting = false; void act(async () => { state.data = await api('/api/local-models/computer', { gpuGb: null }); draw(); }); break;
      case 'works': state.works = !state.works; state.limit = PAGE; drawList(); break;
      case 'works-off': state.works = false; drawList(); break;
      case 'kind': state.kind = state.kind === t.dataset.kind ? null : t.dataset.kind; state.limit = PAGE; drawList(); break;
      case 'popular': state.popular = !state.popular; state.limit = PAGE; drawList(); break;
      case 'more': state.limit += PAGE; drawList(); break;
      case 'row': if (!e.target.closest('button')) { state.open = state.open === t.dataset.name ? null : t.dataset.name; drawList(); } break;
      case 'size': state.picked[t.dataset.name] = t.dataset.tag; drawList(); break;
      case 'install': void act(() => install(id)); break;
      case 'cancel': void act(() => cancel(id)); break;
      case 'use': useModel(id); draw(); break;
      case 'remove':
        if (!confirm(`Remove ${id} from this computer?\n\nOllama deletes it, freeing its space. You can install it again later.`)) return;
        void act(async () => { await api('/api/local-models/remove', { model: id }); pulls.delete(id); await refresh(); });
        break;
      default:
    }
  });
  $root?.addEventListener('keydown', e => {
    const row = e.target.closest?.('[data-lm="row"]');
    if (row && (e.key === 'Enter' || e.key === ' ') && e.target === row) { e.preventDefault(); row.click(); }
  });
  $root?.addEventListener('input', e => {
    if (e.target.dataset?.lm !== 'search') return;
    state.search = e.target.value;
    state.limit = PAGE;
    // The toolbar is redrawn with the list: keep the box and its caret.
    const caret = e.target.selectionStart;
    drawList();
    const box = $root.querySelector('[data-lm="search"]');
    box?.focus();
    box?.setSelectionRange(caret, caret);
  });
  $root?.addEventListener('submit', e => {
    if (e.target.dataset?.lm !== 'set-form') return;
    e.preventDefault();
    const gpuGb = Number(new FormData(e.target).get('gpuGb'));
    state.setting = false;
    void act(async () => { state.data = await api('/api/local-models/computer', { gpuGb }); draw(); });
  });

  return {
    /** The screen opened: read it all again (what is installed may have changed in Ollama itself). */
    open: () => refresh(),
    refresh,
    /** Setup's On this computer installs Golaam's pick here, and shows its progress. */
    install: id => install(id).catch(err => { pulls.set(id, { id, status: 'failed', error: err.message, completed: 0, total: 0, rate: 0, at: Date.now() }); for (const fn of listeners) fn(); }),
    cancel: id => cancel(id).catch(() => {}),
    pull: id => pulls.get(id) ?? null,
    onPulls: fn => { listeners.add(fn); return () => listeners.delete(fn); },
    redraw: () => draw(),
    /** A model installed here is in the model menu now: its "joins the model menu in a moment" goes. */
    arrived: id => { if (pulls.get(id)?.status === 'done') pulls.delete(id); draw(); },
  };
}
