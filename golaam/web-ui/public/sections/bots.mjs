// ─────────────────────────────────────────────────────────────────────────────
// Golaam-Web's Bots: the roster, a bot's face, its menu, and the New bot panel
// ─────────────────────────────────────────────────────────────────────────────
// Board "golaam-next: Bots and dictation", 1 (OK'd 2026-10-02), Hermes' Bot
// Mode (MIT): a list of bots (face, name, title, last words, when), "Active
// now" above it (gone when nobody works), groups as sections with "Open group
// chat" and "needs you", a right-click menu (Open chat, Edit bot, Duplicate,
// Past chats, Routines, Move to group, Delete), and the New / Edit bot panel
// (Face | Generate | Upload; name, title, what it does; Advanced: start from,
// model, skills and tools, own rules). The server is routes/bots.mjs.
//
// It is handed what it opens (onOpenBot, onOpenGroup, onPastChat), addError and
// addNotice, and the page token (a face picture is an <img>). It gives back
// refresh, the roster, and the face drawing chat.js uses for a bot's answers.
// ─────────────────────────────────────────────────────────────────────────────

import { popupClosed, popupOpened } from './popup.mjs';
import { PLACES_WORDS } from './chat-places.mjs';
import { escapeHtml } from '../chat-format.mjs';

/** Hermes' face bodies, in a 40 x 40 box (plugin.js AVATAR_SHAPES), and where the eyes sit. */
const SHAPES = {
  circle: { body: '<circle cx="20" cy="20" r="18"/>', eyeY: 19 },
  squircle: { body: '<rect x="3" y="3" width="34" height="34" rx="11"/>', eyeY: 19 },
  pill: { body: '<rect x="2" y="9" width="36" height="22" rx="11"/>', eyeY: 20 },
  triangle: { body: '<path d="M20 3 L37 35 H3 Z"/>', eyeY: 25 },
  hexagon: { body: '<path d="M20 2 L36 11 V29 L20 38 L4 29 V11 Z"/>', eyeY: 20 },
  cloud: { body: '<path d="M11 32 a8 8 0 0 1 -1.5 -15.8 a10.5 10.5 0 0 1 20 -3 a8.5 8.5 0 0 1 1.5 18.8 Z"/>', eyeY: 22 },
  drop: { body: '<path d="M20 3 C26.5 12 32 18 32 25.5 a12 12 0 0 1 -24 0 C8 18 13.5 12 20 3 Z"/>', eyeY: 26 },
};

/** Light eyes on a dark body (Hermes: isDarkColor). */
export function isDark(hex) {
  const n = parseInt(String(hex).slice(1), 16);
  if (!Number.isFinite(n)) return false;
  return 0.2126 * ((n >> 16) & 255) + 0.7152 * ((n >> 8) & 255) + 0.0722 * (n & 255) < 110;
}

/**
 * A bot's face as markup: its picture, or Hermes' shape and colour with two
 * eyes (scanning while it works). `size` in px.
 */
export function faceHtml(bot, { size = 38, working = false, token = '' } = {}) {
  const label = escapeHtml(bot?.name ?? '');
  // Golaam, the default bot, wears its own face: the copper orb of every
  // answer and the Activity card, breathing while it works (the user,
  // 2026-10-03). The same .activity-orb, one look.
  if (bot?.isDefault || bot?.name === 'golaam') {
    return `<span class="bot-face bot-orb activity-orb${working ? ' is-live' : ''}" style="width:${size}px;height:${size}px" aria-hidden="true" data-bot="${label}"></span>`;
  }
  if (bot?.face?.image) {
    const v = encodeURIComponent(String(bot.lastAt ?? bot.createdAt ?? ''));
    return `<img class="bot-face bot-face-img${working ? ' working' : ''}" src="/api/bots/${encodeURIComponent(bot.name)}/face?token=${encodeURIComponent(token)}&v=${v}" width="${size}" height="${size}" alt="" data-bot="${label}">`;
  }
  const shape = SHAPES[bot?.face?.shape] ?? SHAPES.circle;
  const color = /^#[0-9a-f]{6}$/i.test(bot?.face?.color ?? '') ? bot.face.color : '#9ca3af';
  const eye = isDark(color) ? '#f5f5f4' : '#16110c';
  return `<svg class="bot-face${working ? ' working' : ''}" viewBox="0 0 40 40" width="${size}" height="${size}" aria-hidden="true" data-bot="${label}">`
    + `<g fill="${color}">${shape.body}</g>`
    + `<g class="bot-eyes" fill="${eye}"><ellipse cx="15" cy="${shape.eyeY}" rx="2.2" ry="3"/><ellipse cx="25" cy="${shape.eyeY}" rx="2.2" ry="3"/></g>`
    + '</svg>';
}

/** A model option's value, "provider::model", back to {provider, model}. */
export function modelFromOption(value) {
  const at = String(value).indexOf('::');
  return at > 0 ? { provider: value.slice(0, at), model: value.slice(at + 2) } : null;
}

/** "Reya", "Reya · Researcher". */
export const botLabel = bot => `${bot.name[0].toUpperCase()}${bot.name.slice(1)}`;

/** "now", "12 min", "2 h", "yesterday", a date: how long ago a bot last wrote. */
export function sinceText(at, now = Date.now()) {
  if (!at) return '';
  const min = Math.round((now - at) / 60_000);
  if (min < 1) return 'now';
  if (min < 60) return `${min} min`;
  const h = Math.round(min / 60);
  if (h < 24) return `${h} h`;
  if (h < 48) return 'yesterday';
  return new Date(at).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
}

/** What a row's second line says: the last words, "from <bot>:" when another bot wrote them. */
export function previewHtml(bot) {
  const text = escapeHtml(bot.lastText || bot.description || '');
  return bot.lastFrom ? `<span class="bot-from">from ${escapeHtml(botLabel({ name: bot.lastFrom }))}:</span> ${text}` : text;
}

/**
 * The Bots section.
 * @param {{ token: string, addError: Function, addNotice: Function,
 *           onOpenBot: (name: string) => void, onOpenGroup: (group: string) => void,
 *           onPastChat: (bot: object, session: object) => void, onChanged?: (roster) => void }} page
 */
export function createBots({ token, addError, onOpenBot, onOpenGroup, onPastChat, onChanged = () => {} }) {
  const $page = document.getElementById('bots-page');
  let roster = { bots: [], sections: [], active: [], needsYou: {}, faces: { shapes: [], colors: [] }, toolSets: [] };
  let search = '';
  let panel = null; // { mode: 'new' | 'edit', name?, form }
  let models = null; // [{ provider, providerLabel, model }]

  const json = async (url, init) => {
    const res = await fetch(url, init);
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.ok === false) throw new Error(data.message || data.error || `HTTP ${res.status}`);
    return data;
  };
  const send = (url, method, body) => json(url, { method, headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });

  async function refresh() {
    try {
      roster = await json('/api/bots');
      onChanged(roster);
      render();
    } catch (err) {
      if ($page) $page.innerHTML = `<p class="section-note">Bots could not be read: ${escapeHtml(err.message)}</p>`;
    }
    return roster;
  }

  const byName = name => roster.bots.find(b => b.name === name);

  // ---------- the list ----------

  function rowHtml(bot) {
    return `<button type="button" class="bot-row" data-bot="${escapeHtml(bot.name)}" aria-label="Open ${escapeHtml(botLabel(bot))}'s chat">`
      + `<span class="bot-row-face">${faceHtml(bot, { token, working: bot.active })}</span>`
      + `<span class="bot-row-text"><span class="bot-row-name"><b>${escapeHtml(botLabel(bot))}</b>${bot.title ? ` <span class="bot-dim">· ${escapeHtml(bot.title)}</span>` : ''}${bot.isDefault ? ' <span class="bot-dim">· the default, can\'t be deleted</span>' : ''}</span>`
      + `<span class="bot-row-prev">${previewHtml(bot)}</span></span>`
      + `<span class="bot-row-time">${escapeHtml(sinceText(bot.lastAt))}</span></button>`;
  }

  function render() {
    if (!$page) return;
    const needle = search.trim().toLowerCase();
    const shown = bot => !needle || bot.name.includes(needle) || (bot.title ?? '').toLowerCase().includes(needle);
    const active = roster.bots.filter(b => b.active);
    const sections = roster.sections.map(section => {
      const bots = section.bots.map(byName).filter(Boolean).filter(shown);
      if (!bots.length && section.group === null) return '';
      if (!bots.length) return '';
      const head = section.group === null ? '' : `<div class="bot-group-head"><span>${escapeHtml(section.group)}</span>`
        + `${roster.needsYou[section.group] ? '<span class="bot-needs-you">needs you</span>' : ''}`
        + `<button type="button" class="btn sm bot-open-group" data-group="${escapeHtml(section.group)}">Open group chat</button></div>`;
      return head + bots.map(rowHtml).join('');
    }).join('');
    $page.innerHTML = `
      <div class="bots-layout">
        <div class="bots-main">
          <div class="bots-head">
            <div class="bots-head-text">
              <h2 class="bots-title">Bots</h2>
              <p class="section-lede">Each bot has a name, a job, its own memory, and one chat that never resets. ${PLACES_WORDS.botsMemory}</p>
            </div>
            <input class="bots-search" type="search" placeholder="Search bots" aria-label="Search bots" value="${escapeHtml(search)}">
            <button type="button" class="btn primary bots-new">+ New bot</button>
          </div>
          ${active.length ? `<div class="bots-active"><span class="bots-active-label">Active now</span>${active.map(b => `<button type="button" class="btn sm bots-active-chip" data-bot="${escapeHtml(b.name)}">${faceHtml(b, { size: 16, token, working: true })}${escapeHtml(botLabel(b))}<span class="bots-live-dot" aria-hidden="true"></span></button>`).join('')}<span class="bot-dim bots-active-note">gone when nobody is working</span></div>` : ''}
          <div class="bots-list">${sections || '<p class="section-note">No bot matches that.</p>'}</div>
        </div>
        ${panel ? panelHtml() : ''}
      </div>`;
    wire();
  }

  function wire() {
    const $search = $page.querySelector('.bots-search');
    $search?.addEventListener('input', () => {
      search = $search.value;
      const at = $search.selectionStart;
      render();
      const again = $page.querySelector('.bots-search');
      again?.focus();
      again?.setSelectionRange(at, at);
    });
    $page.querySelector('.bots-new')?.addEventListener('click', () => openPanel('new'));
    for (const row of $page.querySelectorAll('.bot-row, .bots-active-chip')) {
      row.addEventListener('click', () => onOpenBot(row.dataset.bot));
    }
    for (const row of $page.querySelectorAll('.bot-row')) {
      row.addEventListener('contextmenu', e => { e.preventDefault(); openMenu(row.dataset.bot, e.clientX, e.clientY); });
    }
    for (const btn of $page.querySelectorAll('.bot-open-group')) btn.addEventListener('click', () => onOpenGroup(btn.dataset.group));
    if (panel) wirePanel();
  }

  // ---------- the right-click menu ----------

  let $menu = null;
  // The one pop-up (popup.mjs, board "One look, one road", B): opening it closes any other; a press away and Esc close it.
  const popup = { contains: n => Boolean($menu?.contains(n)), close: () => closeMenu() };
  function closeMenu() {
    $menu?.remove();
    $menu = null;
    popupClosed(popup);
  }

  function groupNames() {
    return [...new Set(roster.bots.map(b => b.group).filter(Boolean))].sort((a, b) => a.localeCompare(b));
  }

  function openMenu(name, x, y) {
    closeMenu();
    const bot = byName(name);
    if (!bot) return;
    $menu = document.createElement('div');
    $menu.className = 'bot-menu';
    $menu.setAttribute('role', 'menu');
    const item = (label, run, { danger = false, disabled = false } = {}) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `bot-menu-item${danger ? ' danger' : ''}`;
      b.setAttribute('role', 'menuitem');
      b.textContent = label;
      b.disabled = disabled;
      b.addEventListener('click', () => { closeMenu(); run(); });
      $menu.appendChild(b);
      return b;
    };
    item('Open chat', () => onOpenBot(name));
    item('Edit bot…', () => openPanel('edit', name));
    item('Duplicate', () => duplicate(bot));
    item('Past chats', () => pastChats(bot));
    item('Routines', () => onOpenBot(name));
    // Opens its own list of groups rather than acting, so it is not an item() that closes the menu.
    const move = document.createElement('button');
    move.type = 'button';
    move.className = 'bot-menu-item';
    move.setAttribute('role', 'menuitem');
    move.setAttribute('aria-haspopup', 'menu');
    move.textContent = 'Move to group ›';
    move.disabled = bot.isDefault;
    $menu.appendChild(move);
    for (const ev of ['click', 'mouseenter', 'focus']) move.addEventListener(ev, () => openGroupMenu(bot, move));
    const rule = document.createElement('div');
    rule.className = 'bot-menu-rule';
    $menu.appendChild(rule);
    item('Delete…', () => remove(bot), { danger: true, disabled: bot.isDefault });
    document.body.appendChild($menu);
    const w = $menu.offsetWidth;
    const h = $menu.offsetHeight;
    $menu.style.left = `${Math.min(x, window.innerWidth - w - 8)}px`;
    $menu.style.top = `${Math.min(y, window.innerHeight - h - 8)}px`;
    $menu.querySelector('.bot-menu-item')?.focus();
    popupOpened(popup);
  }

  function openGroupMenu(bot, anchor) {
    if (bot.isDefault || $menu?.querySelector('.bot-submenu')) return;
    const sub = document.createElement('div');
    sub.className = 'bot-menu bot-submenu';
    const pick = (label, group) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'bot-menu-item';
      b.textContent = label;
      b.addEventListener('click', async () => {
        closeMenu();
        let target = group;
        if (target === undefined) {
          target = window.prompt(`A new group for ${botLabel(bot)} (2 to 6 bots can chat in a group):`, '');
          if (!target?.trim()) return;
        }
        try {
          await send(`/api/bots/${encodeURIComponent(bot.name)}`, 'PATCH', { group: target });
          refresh();
        } catch (err) { addError(err.message); }
      });
      sub.appendChild(b);
    };
    for (const g of groupNames()) if (g !== bot.group) pick(g, g);
    pick('New group…', undefined);
    if (bot.group) pick('No group', null);
    $menu.appendChild(sub);
    const r = anchor.getBoundingClientRect();
    const m = $menu.getBoundingClientRect();
    sub.style.left = `${r.right - m.left + 4}px`;
    sub.style.top = `${r.top - m.top - 6}px`;
  }

  async function duplicate(bot) {
    const name = window.prompt(`A name for the copy of ${botLabel(bot)} (its settings, memory and face are copied):`, `${bot.name}-2`);
    if (!name) return;
    try {
      await send(`/api/bots/${encodeURIComponent(bot.name)}/duplicate`, 'POST', { name: name.trim().toLowerCase() });
      refresh();
    } catch (err) { addError(err.message); }
  }

  async function remove(bot) {
    if (!window.confirm(`Delete ${botLabel(bot)}? Its chat, memory and routines' chat go with it. This cannot be undone.`)) return;
    try {
      await send(`/api/bots/${encodeURIComponent(bot.name)}`, 'DELETE');
      if (panel?.name === bot.name) panel = null;
      refresh();
    } catch (err) { addError(err.message); }
  }

  async function pastChats(bot) {
    try {
      const { sessions } = await json(`/api/bots/${encodeURIComponent(bot.name)}/sessions`);
      onPastChat(bot, sessions);
    } catch (err) { addError(err.message); }
  }

  // ---------- the New / Edit bot panel ----------

  async function loadModels() {
    if (models) return models;
    try {
      const { providers = [] } = await json('/api/providers');
      const lists = await Promise.all(providers.map(p => json(`/api/models?provider=${encodeURIComponent(p.value)}`).then(m => (m.models ?? []).map(model => ({ provider: p.value, providerLabel: p.label, model }))).catch(() => [])));
      models = lists.flat();
    } catch {
      models = [];
    }
    return models;
  }

  async function openPanel(mode, name) {
    let form = { name: '', title: '', description: '', face: { shape: roster.faces.shapes[0], color: roster.faces.colors[4] }, model: null, off: { tools: [], skills: [] }, rules: '', startFrom: '', tab: 'face', advanced: false, pending: null, describe: '' };
    if (mode === 'edit') {
      try {
        const { bot, rules } = await json(`/api/bots/${encodeURIComponent(name)}`);
        form = { ...form, ...bot, rules: rules ?? '', face: bot.face.image ? { ...form.face, image: true } : bot.face, advanced: true };
      } catch (err) { addError(err.message); return; }
    }
    panel = { mode, name, form };
    render();
    loadModels().then(() => { if (panel) render(); });
  }

  const setOn = (list, names, on) => (on ? [...new Set([...list, ...names])] : list.filter(n => !names.includes(n)));
  const setIsOn = (form, set) => ![...(set.tools ?? [])].some(t => form.off.tools.includes(t)) && ![...(set.skills ?? [])].some(s => form.off.skills.includes(s));

  function panelHtml() {
    const { mode, form } = panel;
    const preview = { name: form.name || 'new', face: form.face.image && mode === 'edit' ? { image: true } : form.face, lastAt: Date.now(), isDefault: mode === 'edit' && panel.name === 'golaam' };
    const shapes = roster.faces.shapes.map(s => `<button type="button" class="bot-shape${form.face.shape === s && !form.face.image ? ' on' : ''}" data-shape="${s}" aria-label="${s}">${faceHtml({ name: s, face: { shape: s, color: '#9aa0ad' } }, { size: 18 })}</button>`).join('');
    const colors = roster.faces.colors.map(c => `<button type="button" class="bot-color${form.face.color === c && !form.face.image ? ' on' : ''}" data-color="${c}" style="background:${c}" aria-label="colour ${c}"></button>`).join('');
    const tab = form.tab;
    const faceTab = tab === 'face' ? `<div class="bot-face-pick"><div class="bot-face-row" aria-label="Shape">${shapes}</div><div class="bot-face-row" aria-label="Colour">${colors}</div></div>`
      : tab === 'generate' ? `<div class="bot-face-pick"><label class="bot-lbl">Describe it (optional)<input class="bot-inp" data-field="describe" value="${escapeHtml(form.describe)}" placeholder="From its name, title and job"></label><p class="bot-engine-note" data-engine-note>Checking the picture engine…</p>${mode === 'edit' ? '<button type="button" class="btn sm bot-generate">Generate</button>' : '<p class="bot-dim">Made when you press Create.</p>'}</div>`
        : `<div class="bot-face-pick"><label class="btn sm bot-upload-label">Choose a picture<input type="file" accept="image/png,image/jpeg,image/webp" class="bot-upload" hidden></label>${form.pending?.kind === 'upload' ? `<span class="bot-dim">${escapeHtml(form.pending.file.name)}</span>` : ''}</div>`;
    const modelOptions = (models ?? []).map(m => `<option value="${escapeHtml(`${m.provider}::${m.model}`)}"${form.model && form.model.provider === m.provider && form.model.model === m.model ? ' selected' : ''}>${escapeHtml(`${m.providerLabel} · ${m.model}`)}</option>`).join('');
    const pinnedMissing = form.model && !(models ?? []).some(m => m.provider === form.model.provider && m.model === form.model.model);
    const chips = roster.toolSets.map(set => `<button type="button" class="bot-chip${setIsOn(form, set) ? ' on' : ''}" data-set="${set.id}" aria-pressed="${setIsOn(form, set)}">${escapeHtml(set.label)}</button>`).join('');
    const startFrom = roster.bots.map(b => `<option value="${escapeHtml(b.name)}"${form.startFrom === b.name ? ' selected' : ''}>${escapeHtml(botLabel(b))}'s memory and settings</option>`).join('');
    const isDefault = mode === 'edit' && panel.name === 'golaam';
    return `
      <aside class="bot-panel" aria-label="${mode === 'new' ? 'New bot' : `Edit ${escapeHtml(botLabel({ name: panel.name }))}`}">
        <div class="bot-panel-head"><b>${mode === 'new' ? 'New bot' : `Edit ${escapeHtml(botLabel({ name: panel.name }))}`}</b><button type="button" class="icon-btn bot-panel-close" aria-label="Close">✕</button></div>
        ${preview.isDefault ? `<div class="bot-face-line"><span class="bot-face-big">${faceHtml(preview, { size: 52, token })}</span><span class="bot-dim">Golaam's face is its orb.</span></div>` : `<div class="bot-tabs" role="tablist">${['face', 'generate', 'upload'].map(t => `<button type="button" role="tab" class="bot-tab${tab === t ? ' on' : ''}" data-tab="${t}" aria-selected="${tab === t}">${t[0].toUpperCase()}${t.slice(1)}</button>`).join('')}</div>
        <div class="bot-face-line"><span class="bot-face-big">${faceHtml(preview, { size: 52, token })}</span>${faceTab}</div>`}
        <label class="bot-lbl">Name<input class="bot-inp" data-field="name" value="${escapeHtml(form.name)}" ${mode === 'edit' ? 'disabled' : ''} placeholder="lower case, e.g. sam" autocomplete="off" spellcheck="false"></label>
        <label class="bot-lbl">Title<input class="bot-inp" data-field="title" value="${escapeHtml(form.title)}" placeholder="e.g. Planner"></label>
        <label class="bot-lbl">What it does<input class="bot-inp" data-field="description" value="${escapeHtml(form.description)}" placeholder="e.g. Keeps my week in order"></label>
        <div class="bot-advanced">
          <button type="button" class="bot-adv-toggle" aria-expanded="${form.advanced}">Advanced ${form.advanced ? '▴' : '▾'} <span class="bot-dim">model, skills and tools, own rules</span></button>
          ${form.advanced ? `
            ${mode === 'new' ? `<label class="bot-lbl">Start from<select class="bot-inp" data-field="startFrom"><option value="">A fresh bot</option>${startFrom}</select></label>` : ''}
            <label class="bot-lbl">Model<select class="bot-inp" data-field="model"><option value="">Same as Golaam's (the pickers)</option>${pinnedMissing ? `<option value="${escapeHtml(`${form.model.provider}::${form.model.model}`)}" selected>${escapeHtml(`${form.model.provider} · ${form.model.model}`)}</option>` : ''}${modelOptions}</select></label>
            <div class="bot-lbl">Skills and tools<div class="bot-chips">${chips}</div></div>
            ${isDefault ? '<p class="bot-dim">Golaam\'s own rules are your instructions in Settings > Memory.</p>' : `<label class="bot-lbl">Own rules (optional, replaces the made-up persona)<textarea class="bot-inp bot-rules" data-field="rules" rows="3">${escapeHtml(form.rules)}</textarea></label>`}` : ''}
        </div>
        <button type="button" class="btn primary bot-save">${mode === 'new' ? `Create ${escapeHtml(form.name || 'bot')}` : 'Save'}</button>
      </aside>`;
  }

  function wirePanel() {
    const $p = $page.querySelector('.bot-panel');
    const form = panel.form;
    const keep = () => {
      for (const el of $p.querySelectorAll('[data-field]')) {
        const f = el.dataset.field;
        // provider::model: a provider id has no colon, a model id may. Not a
        // control character as before: HTML turns NUL into U+FFFD (seen live).
        if (f === 'model') form.model = el.value ? modelFromOption(el.value) : null;
        else if (f === 'name') form.name = el.value.trim().toLowerCase();
        else form[f] = el.value;
      }
    };
    $p.querySelector('.bot-panel-close').addEventListener('click', () => { panel = null; render(); });
    for (const t of $p.querySelectorAll('.bot-tab')) t.addEventListener('click', () => { keep(); form.tab = t.dataset.tab; render(); });
    for (const s of $p.querySelectorAll('.bot-shape')) s.addEventListener('click', () => { keep(); form.face = { shape: s.dataset.shape, color: form.face.color ?? roster.faces.colors[4] }; form.pending = null; render(); });
    for (const c of $p.querySelectorAll('.bot-color')) c.addEventListener('click', () => { keep(); form.face = { shape: form.face.shape ?? roster.faces.shapes[0], color: c.dataset.color }; form.pending = null; render(); });
    for (const c of $p.querySelectorAll('.bot-chip')) c.addEventListener('click', () => {
      keep();
      const set = roster.toolSets.find(s => s.id === c.dataset.set);
      const on = !setIsOn(form, set);
      form.off = { tools: setOn(form.off.tools, set.tools ?? [], !on), skills: setOn(form.off.skills, set.skills ?? [], !on) };
      render();
    });
    $p.querySelector('.bot-adv-toggle').addEventListener('click', () => { keep(); form.advanced = !form.advanced; render(); });
    $p.querySelector('[data-field="name"]')?.addEventListener('input', e => {
      form.name = e.target.value.trim().toLowerCase();
      const save = $p.querySelector('.bot-save');
      if (panel.mode === 'new') save.textContent = `Create ${form.name || 'bot'}`;
    });
    $p.querySelector('.bot-upload')?.addEventListener('change', e => {
      keep();
      const file = e.target.files?.[0];
      if (!file) return;
      if (panel.mode === 'edit') uploadFace(panel.name, file);
      else { form.pending = { kind: 'upload', file }; render(); }
    });
    const note = $p.querySelector('[data-engine-note]');
    if (note) {
      json(`/api/bots/${encodeURIComponent(panel.name ?? 'golaam')}/face/generate`).then(info => {
        note.textContent = info.ok ? `Uses ${info.engine}, ${info.model}: ${info.free ? 'free' : info.cost}.` : (info.message || 'No picture engine is connected.');
        if (panel.mode === 'new' && info.ok) form.pending = { kind: 'generate' };
      }).catch(err => { note.textContent = err.message; });
    }
    $p.querySelector('.bot-generate')?.addEventListener('click', async e => {
      keep();
      e.target.disabled = true;
      e.target.textContent = 'Making it…';
      try {
        await send(`/api/bots/${encodeURIComponent(panel.name)}/face/generate`, 'POST', { describe: form.describe });
        form.face = { ...form.face, image: true };
        await refresh();
      } catch (err) { addError(err.message); render(); }
    });
    $p.querySelector('.bot-save').addEventListener('click', () => { keep(); save(); });
  }

  async function uploadFace(name, file) {
    try {
      await json(`/api/bots/${encodeURIComponent(name)}/face`, { method: 'PUT', headers: { 'Content-Type': file.type || 'image/png' }, body: file });
      if (panel) panel.form.face = { ...panel.form.face, image: true };
      await refresh();
    } catch (err) { addError(err.message); }
  }

  async function save() {
    const { mode, form } = panel;
    const isGolaam = mode === 'edit' && panel.name === 'golaam';
    const body = { title: form.title, description: form.description, model: form.model, off: form.off, ...(form.face.image || isGolaam ? {} : { face: { shape: form.face.shape, color: form.face.color } }), ...(isGolaam ? {} : { rules: form.rules }) };
    try {
      if (mode === 'new') {
        const made = await send('/api/bots', 'POST', { name: form.name, ...body, ...(form.startFrom ? { startFrom: form.startFrom } : {}) });
        const name = made.bot.name;
        if (form.pending?.kind === 'upload') await uploadFace(name, form.pending.file);
        if (form.tab === 'generate' && form.pending?.kind === 'generate') await send(`/api/bots/${encodeURIComponent(name)}/face/generate`, 'POST', { describe: form.describe }).catch(err => addError(`The face could not be made: ${err.message}`));
      } else {
        await send(`/api/bots/${encodeURIComponent(panel.name)}`, 'PATCH', body);
      }
      panel = null;
      await refresh();
    } catch (err) {
      addError(err.message);
    }
  }

  return { refresh, roster: () => roster, byName, openPanel };
}
