// ─────────────────────────────────────────────────────────────────────────────
// A Studio project's work, beside its chat (decisions/0004, slice 4c)
// ─────────────────────────────────────────────────────────────────────────────
// Board 3 (decision B): a project is Golaam's chat with its folder, and the
// work beside it, "as the browser docks". So this panel docks at the chat's
// right edge exactly as Golaam's browser does (browser-dock.mjs: fixed, the
// chat column and the box move over), and shows whenever the chat works in a
// project's folder (the workspace chip's path is inside studio/work/<id>).
// ✕ tucks it away; "The project's work" chip beside the folder chip brings it
// back. Golaam's browser, when open, sits over it.
//
// One road, nothing kept twice:
// - what the project holds is its folder (GET /api/studio/projects/<id>);
// - what was made for it is Made's one list (/api/gallery): its edits, clips
//   and finished videos, and the pictures, videos and voices its chats asked
//   for (a sidecar's sessionId whose chat works in this folder); each opens
//   Made's own dialog;
// - every button puts words in the chat's box below (putInBox), never sends.
// Board 3's Script and Kit tabs come with the slices that fill them (4e).
// ─────────────────────────────────────────────────────────────────────────────

import { bytesFmt, escapeHtml } from '../chat-format.mjs';
import { clockOf, kindLabel, madeTitle } from './gallery.mjs';
import { kitPicture, packable, packAsk } from './post-room.mjs';

const CLOSE = '<svg viewBox="0 0 24 24" width="13" height="13" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M18 6L6 18M6 6l12 12"/></svg>';
const ENDPOINT = { picture: '/api/image', video: '/api/video', audio: '/api/audio' };
const REFRESH_MS = 10_000;

/** A folder path compared as the computer does: Windows' without case. */
export function sameFolder(a, b) {
  const clean = p => {
    const s = String(p || '').replace(/\\/g, '/').replace(/\/+$/, '');
    return /^[a-z]:\//i.test(s) ? s.toLowerCase() : s;
  };
  return !!a && clean(a) === clean(b);
}

/** The project a chat's folder is, if it is one. */
export function projectFor(folder, projects) {
  return projects.find(p => sameFolder(p.path, folder)) ?? null;
}

/**
 * What was made for a project, from Made's one list: what Golaam made in its
 * folder (by project), and what its chats asked for (by the chat's id).
 */
export function madeFor(items, project, chatIds) {
  return items.filter(item => item.project?.id === project.id || (item.made?.sessionId && chatIds.has(item.made.sessionId)));
}

/** The Edit tab: what was cut from a recording (edits and clips), never a picture or a finished video. */
export function cutOf(items) {
  return items.filter(item => item.story?.how === 'edit' || item.story?.how === 'clip');
}

/** The words a footage row's buttons put in the box. Plain sentences; the model decides the rest. */
export function footageAsks(row) {
  if (!row.words) return [['Listen', `Listen to ${row.rel}`]];
  return [
    ['Let Golaam cut it', `Edit ${row.rel} by its words: cut the fillers, slips and long silences`],
    ['Clips', `Make clips of the best moments of ${row.rel}`],
  ];
}

/**
 * @param {{ token: string, gallery: any, putInBox: (text: string) => void,
 *   showSection: (s: string) => void, openStudio: () => void,
 *   folder: () => string, onFolder: (fn: () => void) => void,
 *   watchSection: (fn: (name: string) => void) => void, activeSection: () => string }} page
 */
export function createProjectDock({ token: TOKEN, gallery, putInBox, openStudio, openEditRoom = () => {}, openPostRoom = () => {}, folder, onFolder, watchSection, activeSection }) {
  const el = document.createElement('aside');
  el.className = 'project-dock';
  el.hidden = true;
  el.setAttribute('aria-label', "This project's work");
  el.innerHTML =
    `<div class="project-dock-head"><button type="button" class="link-btn" data-pd-studio>‹ Studio</button>`
    + `<b class="project-dock-name"></b>`
    + `<button type="button" class="dock-icon-btn" data-pd-close aria-label="Tuck the project's work away">${CLOSE}</button></div>`
    + `<div class="activity-tabs project-dock-tabs" role="tablist" aria-label="This project's work">`
    + `<button type="button" role="tab" class="activity-tab is-on" aria-selected="true" data-pd-tab="footage">Footage</button>`
    + `<button type="button" role="tab" class="activity-tab" aria-selected="false" data-pd-tab="edit">Edit</button>`
    + `<button type="button" role="tab" class="activity-tab" aria-selected="false" data-pd-tab="made">Made</button>`
    + `<button type="button" role="tab" class="activity-tab" aria-selected="false" data-pd-tab="kit">Kit</button></div>`
    + `<div class="project-dock-stage" hidden><video controls preload="metadata"></video><span class="studio-dim project-dock-playing"></span></div>`
    + `<div class="project-dock-body"></div>`;
  document.body.appendChild(el);
  const $name = el.querySelector('.project-dock-name');
  const $body = el.querySelector('.project-dock-body');
  const $stage = el.querySelector('.project-dock-stage');
  const $video = $stage.querySelector('video');
  const $playing = $stage.querySelector('.project-dock-playing');
  const $chip = document.getElementById('project-work-chip');

  const state = { project: null, detail: null, items: [], tab: 'footage', tucked: new Set(), timer: null };
  const srcFor = (kind, path) => `${ENDPOINT[kind]}?path=${encodeURIComponent(path)}&token=${encodeURIComponent(TOKEN)}`;
  const getJson = url => fetch(url).then(r => r.json());

  function shown() {
    return !!state.project && activeSection() === 'chat' && !state.tucked.has(state.project.id);
  }

  function place() {
    const show = shown();
    el.hidden = !show;
    document.body.classList.toggle('has-project-dock', show);
    if ($chip) {
      $chip.hidden = !state.project || activeSection() !== 'chat';
      $chip.setAttribute('aria-pressed', String(show));
      $chip.innerHTML = `<span>${show ? 'Hide' : 'Show'} <b>the project's work</b></span>`;
    }
    clearInterval(state.timer);
    state.timer = show ? setInterval(() => { if (!document.hidden) void load(); }, REFRESH_MS) : null;
    if (!show) { $video.pause(); }
  }

  /** Which project this chat works in, if any; then what it holds. */
  async function follow() {
    const path = folder();
    let project = null;
    if (path) {
      const list = await getJson('/api/studio/projects').catch(() => null);
      project = projectFor(path, list?.projects ?? []);
    }
    const changed = project?.id !== state.project?.id;
    state.project = project;
    if (changed) { state.detail = null; state.items = []; $stage.hidden = true; $video.removeAttribute('src'); }
    place();
    if (project) await load();
  }

  async function load() {
    const project = state.project;
    if (!project) return;
    const [detail, made, chats] = await Promise.all([
      getJson(`/api/studio/projects/${encodeURIComponent(project.id)}`).catch(() => null),
      getJson('/api/gallery?limit=500').catch(() => null),
      getJson('/api/sessions?limit=200').catch(() => null),
    ]);
    if (state.project?.id !== project.id) return;
    state.detail = detail?.project ?? null;
    const chatIds = new Set((chats?.sessions ?? []).filter(row => sameFolder(row.cwd, project.path)).map(row => row.id));
    state.items = madeFor(made?.items ?? [], project, chatIds);
    draw();
  }

  function draw() {
    const detail = state.detail;
    $name.textContent = state.project?.name ?? '';
    const footage = (detail?.media ?? []).filter(m => m.kind === 'footage');
    const cut = cutOf(state.items);
    const kits = detail?.kits ?? [];
    const counts = { footage: footage.length, edit: cut.length, made: state.items.length, kit: kits.length };
    for (const tab of el.querySelectorAll('[data-pd-tab]')) {
      const name = tab.dataset.pdTab;
      const on = name === state.tab;
      tab.classList.toggle('is-on', on);
      tab.setAttribute('aria-selected', String(on));
      tab.textContent = `${{ footage: 'Footage', edit: 'Edit', made: 'Made', kit: 'Kit' }[name]}${counts[name] ? ` · ${counts[name]}` : ''}`;
    }
    if (state.tab === 'footage') drawFootage(footage);
    else if (state.tab === 'kit') drawKits(packable(state.items, kits));
    else drawMade(state.tab === 'edit' ? cut : state.items, state.tab);
  }

  function drawFootage(rows) {
    $body.innerHTML = rows.length
      ? rows.map((m, i) => `<div class="project-dock-row">`
        + `<button type="button" class="project-dock-file" data-play="${i}" title="Play it here"><b>${escapeHtml(m.rel)}</b>`
        + `<span class="studio-dim">${escapeHtml(m.audio ? 'Sound' : 'Video')} · ${escapeHtml(bytesFmt(m.size))} · ${m.words ? 'heard' : 'not heard yet'}</span></button>`
        + `<span class="project-dock-asks">${m.words ? `<button type="button" class="btn primary project-dock-room" data-room="${i}">Open the Edit room</button>` : ''}${footageAsks(m).map(([label, text]) => `<button type="button" class="activity-ghost" data-ask="${escapeHtml(text)}">${escapeHtml(label)}</button>`).join('')}</span></div>`).join('')
      : `<p class="section-empty">No footage here yet. Drop a recording into this chat, or ask Golaam to copy one into this project's folder.</p>`;
    $body.dataset.rows = JSON.stringify(rows.map(m => ({ path: m.path, rel: m.rel, audio: m.audio })));
  }

  function drawMade(items, tab) {
    $body.innerHTML = items.length
      ? items.map((item, i) => {
        const thumb = item.kind === 'picture'
          ? `<img src="${escapeHtml(srcFor('picture', item.path))}" alt="" loading="lazy">`
          : item.kind === 'video'
            ? `<video src="${escapeHtml(srcFor('video', item.path))}#t=0.5" preload="metadata" muted playsinline tabindex="-1"></video>`
            : '<span class="studio-wave">♪</span>';
        const prompt = item.made?.prompt
          ? `<p class="project-dock-prompt"><span class="studio-kind">The prompt Golaam wrote</span>${escapeHtml(item.made.prompt)}</p>`
            + `<span class="project-dock-asks"><button type="button" class="activity-ghost" data-ask="${escapeHtml(`Make it again, with this prompt: ${item.made.prompt}`)}">Make it again</button>`
            + `<button type="button" class="activity-ghost" data-ask="${escapeHtml(`Make a new version of ${item.name}, changing this prompt: ${item.made.prompt}`)}">Change the prompt</button></span>`
          : '';
        const room = cutOf([item]).length && item.project
          ?`<span class="project-dock-asks"><button type="button" class="activity-ghost" data-room-item="${i}">Open in the Edit room</button></span>` : '';
        return `<div class="project-dock-made"><button type="button" class="project-dock-thumb" data-open="${i}" aria-label="Open ${escapeHtml(madeTitle(item))}">${thumb}</button>`
          + `<div class="project-dock-made-text"><b>${escapeHtml(madeTitle(item))}</b><span class="studio-kind">${escapeHtml(kindLabel(item))}</span>${prompt}${room}</div></div>`;
      }).join('')
      : `<p class="section-empty">${tab === 'edit'
        ? 'Nothing cut yet. Ask Golaam to edit a recording by its words, or to make clips of its best moments.'
        : 'Nothing made for this project yet. Pictures, videos and voices asked for in this chat appear here.'}</p>`;
    shownItems = items;
  }
  let shownItems = [];

  // The Kit tab (slice 4e; film R, board "Studio's pictures, shown"): every kit Golaam packed, with its
  // picture, then each finished thing not packed yet. A row is laid out as Made's are.
  let shownKits = [];
  function drawKits(rows) {
    shownKits = rows;
    $body.innerHTML = rows.length
      ? rows.map(({ item, kit }, i) => {
        const what = kit
          ? [kit.files.length ? `${kit.files.length} file${kit.files.length === 1 ? '' : 's'}` : '', kit.covers.length ? `${kit.covers.length} cover${kit.covers.length === 1 ? '' : 's'} to test` : '', kit.caption || kit.titles.length ? 'words in your voice' : ''].filter(Boolean).join(' · ')
          : 'Not packed yet';
        const act = kit
          ? `<button type="button" class="btn primary project-dock-room" data-kit="${i}">Open Ready to post</button>`
          : `<button type="button" class="activity-ghost" data-pack="${i}">Make it ready to post</button>`;
        const picture = kitPicture(kit, item);
        const thumb = picture
          ? `<img src="${escapeHtml(srcFor('picture', picture))}" alt="" loading="lazy">`
          : item.kind === 'video' ? `<video src="${escapeHtml(srcFor('video', item.path))}#t=0.5" preload="metadata" muted playsinline tabindex="-1"></video>` : '';
        return `<div class="project-dock-made">${thumb ? `<span class="project-dock-thumb">${thumb}</span>` : ''}<div class="project-dock-made-text"><b>${escapeHtml(madeTitle(item))}</b><span class="studio-kind">${escapeHtml(kindLabel(item))}</span><span class="studio-dim studio-small">${escapeHtml(kit ? `Ready to post · ${what}` : what)}</span><span class="project-dock-asks">${act}</span></div></div>`;
      }).join('') + '<p class="studio-dim studio-small">Make it ready to post puts the ask in the box below; you press Enter. Nothing is posted: you send it.</p>'
      : "<p class=\"section-empty\">Nothing finished yet. An edit, a clip, a finished video or Studio's finished pictures show here, to pack ready to post.</p>";
  }

  el.addEventListener('click', event => {
    const target = event.target;
    const tab = target.closest?.('[data-pd-tab]');
    if (tab) { state.tab = tab.dataset.pdTab; draw(); return; }
    if (target.closest?.('[data-pd-close]')) { state.tucked.add(state.project?.id); place(); return; }
    if (target.closest?.('[data-pd-studio]')) { openStudio(); return; }
    const room = target.closest?.('[data-room]');
    if (room && state.project) {
      const row = JSON.parse($body.dataset.rows || '[]')[Number(room.dataset.room)];
      if (row) void openEditRoom({ project: state.project, rel: row.rel });
      return;
    }
    const roomItem = target.closest?.('[data-room-item]');
    if (roomItem && state.project) {
      const item = shownItems[Number(roomItem.dataset.roomItem)];
      if (item) void openEditRoom({ project: state.project, itemPath: item.path });
      return;
    }
    const pack = target.closest?.('[data-pack]');
    if (pack) { const row = shownKits[Number(pack.dataset.pack)]; if (row) putInBox(packAsk(row.item)); return; }
    const kitOpen = target.closest?.('[data-kit]');
    if (kitOpen && state.project) { const row = shownKits[Number(kitOpen.dataset.kit)]; if (row?.kit) void openPostRoom({ project: state.project, kitName: row.kit.name }); return; }
    const ask = target.closest?.('[data-ask]');
    if (ask) { putInBox(ask.dataset.ask); return; }
    const open = target.closest?.('[data-open]');
    if (open) { const item = shownItems[Number(open.dataset.open)]; if (item) gallery.openDetail(item, { from: 'library' }); return; }
    const play = target.closest?.('[data-play]');
    if (play) {
      const rows = JSON.parse($body.dataset.rows || '[]');
      const row = rows[Number(play.dataset.play)];
      if (!row) return;
      $video.src = srcFor(row.audio ? 'audio' : 'video', row.path);
      $playing.textContent = row.rel;
      $stage.hidden = false;
      void $video.play().catch(() => {});
    }
  });

  $chip?.addEventListener('click', () => {
    if (!state.project) return;
    if (state.tucked.has(state.project.id)) state.tucked.delete(state.project.id);
    else state.tucked.add(state.project.id);
    place();
  });

  onFolder(() => void follow());
  watchSection(() => place());
  void follow();

  return {
    /** Read again (a chat finished, a file was made). */
    refresh: () => void (state.project ? load() : follow()),
  };
}
