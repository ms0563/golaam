// ─────────────────────────────────────────────────────────────────────────────
// Studio's page: the bar (Desk · Projects · Library, search) and its three tabs
// ─────────────────────────────────────────────────────────────────────────────
// decisions/0004, slice 4b; board 3 ("Studio reimagined board", Desk) and its
// part 2 (Library, Projects, Made: the user, 2026-11-20, "go on with your calls").
//
// One road, every piece reused:
// - the bar is Play's (.play-bar, .activity-tabs, .play-search-box);
// - the Library is Made: the same /api/gallery list, opened in Made's own
//   dialog (gallery.mjs openDetail); Made's grid ends with a link here;
// - a project is a folder with its chat (web-ui/studio-projects.mjs): Open is
//   its latest chat in that folder, or a new one working there (chat.js
//   openFolderChat); the box is the chat's own, shown under every section:
//   on Studio, a chat not started yet works in Studio's folder (useStudio),
//   as board 3 drew it, never a second box;
// - Setup, Commands, every Settings dropdown and the renders list stay where
//   rail.mjs, studio.mjs and engines.mjs draw them, moved, not rewritten.
// Built later (board 3): a project's own page (4c), the Edit room (4d), Ready
// to post and the Desk's news (4e).
// ─────────────────────────────────────────────────────────────────────────────

import { bytesFmt, chatAgeLabel, escapeHtml } from '../chat-format.mjs';
import { clockOf, kindLabel, madeTitle } from './gallery.mjs';
import { enhanceSelect } from './listbox.mjs';

const ENDPOINT = { picture: '/api/image', video: '/api/video', audio: '/api/audio' };
const SHAPE_RATIO = { tall: '9 / 16', portrait: '4 / 5', square: '1 / 1', wide: '16 / 9' };
const KIND_OF = { pictures: 'picture', videos: 'video', voices: 'audio' };
const PLAY = '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M8 5v14l11-7z" fill="currentColor"/></svg>';
const WAVE = '<svg viewBox="0 0 24 24" width="30" height="30" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M3 12h1M7 8v8M11 5v14M15 9v6M19 7v10M22 12h0"/></svg>';

/** "2 recordings, 1 heard · 1 edit · 3 clips · 1 video": what a project holds, only what it has. */
export function projectCounts(p) {
  const n = (count, one, many) => (count ? `${count} ${count === 1 ? one : many}` : '');
  const recordings = p.footage ? `${n(p.footage, 'recording', 'recordings')}${p.heard ? (p.heard === p.footage ? (p.footage === 1 ? ', heard' : ', all heard') : `, ${p.heard} heard`) : ''}` : '';
  const parts = [recordings, n(p.edits, 'edit', 'edits'), n(p.clips, 'clip', 'clips'), n(p.renders, 'video', 'videos'), n(p.pictures, 'picture', 'pictures')].filter(Boolean);
  return parts.length ? parts.join(' · ') : 'Nothing in it yet';
}

/** Does an item, footage row or project match what was typed (any language: plain lower-case). */
export function matchesQuery(text, query) {
  const q = String(query ?? '').trim().toLowerCase();
  return !q || String(text ?? '').toLowerCase().includes(q);
}

/** The Library's list: the kind chosen, the project chosen, the words typed. */
export function libraryItems(items, { kind = 'all', project = '', query = '' } = {}) {
  return items.filter(item =>
    (kind === 'all' || item.kind === KIND_OF[kind])
    && (!project || item.project?.id === project)
    && matchesQuery(`${madeTitle(item)} ${item.name} ${item.made?.prompt ?? ''} ${item.project?.name ?? ''}`, query));
}

/** A tile's frame: the shape it was made in, a picture's own size, else wide. */
export function tileRatio(item) {
  if (item.story?.shape && SHAPE_RATIO[item.story.shape]) return SHAPE_RATIO[item.story.shape];
  if (item.kind === 'picture' && item.width && item.height) return `${item.width} / ${item.height}`;
  if (item.kind === 'audio') return '1 / 1';
  return item.story?.how === 'render' ? '9 / 16' : '16 / 9';
}

/** Footage's last column: heard, with its words; or not yet, and how. */
export function heardWords(row) {
  if (row.stock) return 'Stock footage, downloaded for a video · credits kept';
  if (!row.heard) return 'Not heard yet';
  return row.words != null ? `Heard · ${row.words.toLocaleString()} words` : 'Heard';
}

/**
 * @param {{ token: string, gallery: any, showSection: (s: string) => void,
 *   openFolderChat: (folder: string, name?: string) => Promise<void>,
 *   putInBox: (text: string) => void, addError?: (m: string) => void,
 *   useStudio?: (folder: string) => void }} page
 */
export function createStudioPage({ token: TOKEN, gallery, showSection, openFolderChat, putInBox, addError, openEditRoom = () => {}, useStudio = () => {} }) {
  const $ = id => document.getElementById(id);
  const $tabs = [...document.querySelectorAll('[data-studio-tab]')];
  const $panes = [...document.querySelectorAll('[data-studio-pane]')];
  const $search = $('studio-search-input');
  const $projectPick = $('studio-library-project');
  const state = { tab: 'desk', projects: [], studio: '', items: [], footage: [], bots: [], kind: 'all', project: '', query: '', loaded: false };

  const srcFor = (kind, path) => `${ENDPOINT[kind]}?path=${encodeURIComponent(path)}&token=${encodeURIComponent(TOKEN)}`;
  const getJson = url => fetch(url).then(r => r.json());

  function showTab(tab) {
    state.tab = tab;
    for (const button of $tabs) {
      const on = button.dataset.studioTab === tab;
      button.classList.toggle('is-on', on);
      button.setAttribute('aria-selected', String(on));
    }
    for (const pane of $panes) pane.hidden = pane.dataset.studioPane !== tab;
    $('section-studio')?.scrollTo({ top: 0 });
  }
  for (const button of $tabs) button.addEventListener('click', () => showTab(button.dataset.studioTab));

  // ---------- reading ----------

  async function refresh() {
    const [projects, made, footage, bots] = await Promise.all([
      getJson('/api/studio/projects').catch(() => null),
      getJson('/api/gallery?limit=500').catch(() => null),
      getJson('/api/studio/footage').catch(() => null),
      getJson('/api/bots').catch(() => null),
    ]);
    state.projects = projects?.projects ?? [];
    state.studio = projects?.studio ?? '';
    state.items = made?.items ?? [];
    state.footage = footage?.footage ?? [];
    state.bots = (bots?.bots ?? []).filter(b => !b.isDefault);
    state.loaded = true;
    // The chat's box, below: a chat not started yet works in Studio's folder.
    if (state.studio) useStudio(state.studio);
    draw();
  }

  function draw() {
    drawDesk();
    drawProjects();
    drawProjectPick();
    drawLibrary();
  }

  // ---------- the pieces ----------

  function thumb(item) {
    const ratio = tileRatio(item);
    let inner;
    if (item.kind === 'picture') inner = `<img src="${escapeHtml(srcFor('picture', item.path))}" alt="" loading="lazy">`;
    else if (item.kind === 'video') inner = `<video src="${escapeHtml(srcFor('video', item.path))}#t=0.5" preload="metadata" muted playsinline tabindex="-1"></video><span class="studio-play">${PLAY}</span>`;
    else inner = `<span class="studio-wave">${WAVE}</span>`;
    // A wide frame fills the tile's width; a tall or square one its height.
    const [w, h] = ratio.split('/').map(Number);
    return `<span class="studio-thumb"><span class="studio-thumb-frame${w / h > 1.05 ? ' is-wide' : ''}" style="aspect-ratio: ${ratio}">${inner}</span></span>`;
  }

  function tile(item, index) {
    const from = item.project?.name ?? (item.story ? 'from a chat' : item.made?.engine?.label ? `from a chat · ${item.made.engine.label}` : 'from a chat');
    return `<button type="button" class="studio-tile" data-index="${index}">${thumb(item)}`
      + `<span class="studio-tile-text"><b>${escapeHtml(madeTitle(item))}</b>`
      + `<span class="studio-kind">${escapeHtml(kindLabel(item))}</span>`
      + `<span class="studio-dim">${escapeHtml(from)}</span></span></button>`;
  }

  function projectCard(p) {
    const latest = p.latest?.path && !p.latest.audio && /\.(mp4|mov|m4v|webm)$/i.test(p.latest.name)
      ? `<video src="${escapeHtml(srcFor('video', p.latest.path))}#t=0.5" preload="metadata" muted playsinline tabindex="-1"></video>` : '';
    return `<article class="studio-project" data-project="${escapeHtml(p.id)}">`
      + `<div class="studio-project-art">${latest || `<span class="studio-project-letter">${escapeHtml((p.name || '?').trim().charAt(0).toUpperCase())}</span>`}</div>`
      + `<div class="studio-project-text"><b>${escapeHtml(p.name)}</b>`
      + `<span class="studio-dim">${escapeHtml(projectCounts(p))}</span>`
      + `<span class="studio-dim studio-small">${escapeHtml(p.updated ? `Worked on ${chatAgeLabel(p.updated)}` : '')}</span>`
      + `<span class="studio-project-acts"><button type="button" class="btn ghost" data-open-project="${escapeHtml(p.id)}">Open</button>`
      + `${p.workspaceId ? '' : '<span class="studio-dim studio-small">made by /studio-video or /studio-short</span>'}</span></div></article>`;
  }

  // ---------- the Desk ----------

  function drawDesk() {
    const $day = $('studio-day');
    if ($day) $day.textContent = `Studio · ${new Date().toLocaleDateString(undefined, { weekday: 'long' })}`;
    const $projects = $('studio-desk-projects');
    if ($projects) {
      const recent = state.projects.slice(0, 4);
      $projects.innerHTML = recent.length
        ? recent.map(p => projectCard(p)).join('')
        : '<p class="section-empty">No projects yet. Name one in Projects, or just say below what you want to make.</p>';
    }
    const $library = $('studio-desk-library');
    if ($library) {
      const count = kind => state.items.filter(i => i.kind === kind).length;
      const heard = state.footage.filter(f => f.heard && !f.stock);
      const own = state.footage.filter(f => !f.stock);
      const seconds = heard.reduce((sum, f) => sum + (f.seconds ?? 0), 0);
      const made = [
        [count('picture'), 'picture', 'pictures'], [count('video'), 'video', 'videos'], [count('audio'), 'voice-over', 'voice-overs'],
      ].filter(([n]) => n).map(([n, one, many]) => `${n} ${n === 1 ? one : many}`).join(', ');
      $library.innerHTML =
        `<button type="button" class="studio-cell" data-library="footage"><b>Footage</b><span class="studio-dim">${own.length ? `${own.length} recording${own.length === 1 ? '' : 's'}${heard.length ? ` · ${heard.length} heard${seconds ? `, ${clockOf(seconds)}` : ''}` : ''}` : 'Nothing brought in yet'}</span></button>`
        + `<button type="button" class="studio-cell" data-library="all"><b>Made</b><span class="studio-dim">${made || 'Nothing made yet'}</span></button>`;
    }
    const $crew = $('studio-desk-crew');
    if ($crew) {
      $crew.innerHTML = state.bots.length
        ? state.bots.slice(0, 5).map(b => `<div class="studio-crew-row"><span><b>${escapeHtml(b.displayName || b.name)}</b>${b.title ? ` <span class="studio-dim">· ${escapeHtml(b.title)}</span>` : ''}</span><span class="studio-dim">${escapeHtml(b.lastText || b.description || '')}</span></div>`).join('')
        : '<p class="studio-dim">No bots yet. A bot can be your editor, researcher or social manager, working while you sleep. <button type="button" class="link-btn inline" data-go="bots">Make one in Bots</button></p>';
    }
  }

  $('studio-desk-library')?.addEventListener('click', event => {
    const cell = event.target.closest?.('[data-library]');
    if (!cell) return;
    state.kind = 'all';
    showTab('library');
    drawLibrary();
    if (cell.dataset.library === 'footage') $('studio-footage-block')?.scrollIntoView({ block: 'start' });
  });
  $('studio-desk-crew')?.addEventListener('click', event => {
    if (event.target.closest?.('[data-go="bots"]')) showSection('bots');
  });
  $('studio-all-projects')?.addEventListener('click', () => showTab('projects'));



  // ---------- Projects ----------

  function drawProjects() {
    const $grid = $('studio-projects-grid');
    if (!$grid) return;
    const shown = state.projects.filter(p => matchesQuery(p.name, state.query));
    $grid.innerHTML = shown.length
      ? shown.map(p => projectCard(p)).join('')
      : `<p class="section-empty">${state.projects.length ? 'No project matches.' : 'No projects yet. Name your first above: a video, a series, a shop, anything.'}</p>`;
  }

  for (const id of ['studio-projects-grid', 'studio-desk-projects']) {
    $(id)?.addEventListener('click', event => {
      const button = event.target.closest?.('[data-open-project]');
      if (!button) return;
      const project = state.projects.find(p => p.id === button.dataset.openProject);
      if (project) void openProject(project);
    });
  }

  async function openProject(project) {
    await openFolderChat(project.path, project.name);
  }

  $('studio-new-project')?.addEventListener('submit', async event => {
    event.preventDefault();
    const $name = $('studio-new-project-name');
    const name = $name.value.trim();
    if (!name) { $name.focus(); return; }
    try {
      const made = await fetch('/api/studio/projects', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name }),
      }).then(r => r.json());
      if (!made.ok) throw new Error(made.error || 'The project was not made.');
      $name.value = '';
      await refresh();
      // A new project opens: its chat, working in its folder.
      await openFolderChat(made.project.path, made.project.name);
    } catch (error) {
      addError?.(error instanceof Error ? error.message : String(error));
    }
  });

  // ---------- the Library ----------

  function drawProjectPick() {
    if (!$projectPick) return;
    const options = [['', 'Every project'], ...state.projects.map(p => [p.id, p.name])];
    $projectPick.innerHTML = options.map(([v, label]) => `<option value="${escapeHtml(v)}"${v === state.project ? ' selected' : ''}>${escapeHtml(label)}</option>`).join('');
    enhanceSelect($projectPick)?.refresh();
  }
  $projectPick?.addEventListener('change', () => { state.project = $projectPick.value; drawLibrary(); });

  for (const chip of document.querySelectorAll('[data-studio-kind]')) {
    chip.addEventListener('click', () => { state.kind = chip.dataset.studioKind; drawLibrary(); });
  }

  let shownItems = [];
  function drawLibrary() {
    for (const chip of document.querySelectorAll('[data-studio-kind]')) {
      const on = chip.dataset.studioKind === state.kind;
      chip.classList.toggle('is-on', on);
      chip.setAttribute('aria-pressed', String(on));
    }
    const $grid = $('studio-library-grid');
    if ($grid) {
      shownItems = libraryItems(state.items, state);
      $grid.innerHTML = !state.loaded
        ? '<p class="section-empty">Reading what Golaam made…</p>'
        : shownItems.length
          ? shownItems.map(tile).join('')
          : `<p class="section-empty">${state.items.length ? 'Nothing matches.' : 'Nothing made yet. Ask for a picture, a video, a voice-over, or clips of your footage, in any chat.'}</p>`;
    }
    const $footage = $('studio-footage');
    if ($footage) {
      const rows = state.footage.filter(f => (!state.project || f.project.id === state.project) && matchesQuery(`${f.name} ${f.project.name}`, state.query));
      $footage.innerHTML = rows.length
        ? rows.map(f => `<div class="studio-footage-row"><b title="${escapeHtml(f.rel)}">${escapeHtml(f.name)}</b><span class="studio-dim">${escapeHtml(f.project.name)}</span><span class="studio-dim">${escapeHtml(f.seconds ? clockOf(f.seconds) : bytesFmt(f.size))}</span><span class="studio-dim">${escapeHtml(heardWords(f))}${f.heard && !f.stock ? ` · <button type="button" class="link-btn inline" data-room="${escapeHtml(f.project.id)}" data-file="${escapeHtml(f.rel)}">Open the Edit room</button>` : ''}${!f.heard && !f.stock ? ` · <button type="button" class="link-btn inline" data-listen="${escapeHtml(f.project.id)}" data-file="${escapeHtml(f.rel)}">Ask Golaam to listen</button>` : ''}</span></div>`).join('')
        : `<p class="section-empty">${state.footage.length ? 'Nothing matches.' : 'Nothing brought in yet. Drop a recording into a project\'s chat.'}</p>`;
    }
  }

  // An edit keeps the shape of what it was cut from, unknown until its video
  // loads: the tile then takes the video's real shape.
  $('studio-library-grid')?.addEventListener('loadedmetadata', event => {
    const video = event.target;
    if (!(video instanceof HTMLVideoElement) || !video.videoWidth || !video.videoHeight) return;
    const frame = video.closest('.studio-thumb-frame');
    if (!frame) return;
    frame.style.aspectRatio = `${video.videoWidth} / ${video.videoHeight}`;
    frame.classList.toggle('is-wide', video.videoWidth / video.videoHeight > 1.05);
  }, true);

  $('studio-library-grid')?.addEventListener('click', event => {
    const button = event.target.closest?.('.studio-tile');
    if (!button) return;
    const item = shownItems[Number(button.dataset.index)];
    if (item) gallery.openDetail(item, { from: 'library' });
  });

  // "Ask Golaam to listen": that project's chat, with the words in the box (you press Enter).
  $('studio-footage')?.addEventListener('click', async event => {
    const room = event.target.closest?.('[data-room]');
    if (room) {
      const project = state.projects.find(p => p.id === room.dataset.room);
      if (project) await openEditRoom({ project, rel: room.dataset.file });
      return;
    }
    const button = event.target.closest?.('[data-listen]');
    if (!button) return;
    const project = state.projects.find(p => p.id === button.dataset.listen);
    if (!project) return;
    await openProject(project);
    putInBox(`Listen to ${button.dataset.file}`);
  });

  // ---------- search ----------

  $('studio-search')?.addEventListener('submit', event => event.preventDefault());
  $search?.addEventListener('input', () => {
    state.query = $search.value;
    if (state.query.trim() && state.tab === 'desk') showTab('library');
    drawProjects();
    drawLibrary();
  });

  return {
    refresh,
    /** Made's "All of it in Studio's Library →". */
    openLibrary() { showSection('studio'); state.project = ''; state.kind = 'all'; showTab('library'); void refresh(); },
    /** Made's "<project> · open in Studio →": the Library, showing that project's work. */
    openProject(project) { showSection('studio'); state.project = project?.id ?? ''; state.kind = 'all'; showTab('library'); void refresh(); },
    /** Something deleted in Made's dialog: gone here too. */
    forget(item) { state.items = state.items.filter(i => i.path !== item.path); drawLibrary(); drawDesk(); },
  };
}
