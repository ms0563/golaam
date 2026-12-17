// ─────────────────────────────────────────────────────────────────────────────
// "Working in": the folder a chat works in, above the composer
// ─────────────────────────────────────────────────────────────────────────────
// Every web chat used to run inside Golaam's own checkout. A new chat now
// starts in a workspace (routes/workspaces.mjs): ~/Golaam by default, or a
// folder the user added. This chip shows which, and changes it.
//
// Only BEFORE the first message. The folder is baked into the chat's CLI when
// it starts, so moving an ongoing chat would silently start a new conversation
// somewhere else; after the first message the chip says where the chat works
// and a new chat is the way to work elsewhere. A chat picked from the history
// panel shows the folder it was held in, for the same reason.
//
// The menu is the design's "Workspace" artboard: the default folder, the
// folders used lately under "Recent", and "Choose a folder…", which opens the
// computer's own folder window (the server opens it: a web page is never told
// where a folder is on disk). Only where no such window can open — Golaam used
// from another device — does a box for pasting a path take its place.
//
// The page never names a folder for a chat to run in: it sends the
// workspace's ID, and the server resolves it.
//
// Remembered per browser session, so reloading the page mid-chat does not
// forget the folder and restart the conversation in the default one.
// ─────────────────────────────────────────────────────────────────────────────

import { escapeHtml } from '../chat-format.mjs';

const DEFAULT_ID = 'golaam';
const FOLDER_ICON = '<svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/></svg>';
const CARET_ICON = '<svg viewBox="0 0 24 24" width="12" height="12" aria-hidden="true"><path d="M6 9l6 6 6-6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';

/** The last part of a path, for a folder's name. */
function folderName(p) {
  const parts = String(p || '').split(/[\\/]+/).filter(Boolean);
  return parts.length ? parts[parts.length - 1] : String(p || '');
}

/**
 * A chat you go back to: its folder named as you named it (a workspace, such
 * as a Studio project), else by the last part of its path. Windows compares
 * folders without case; a Mac and Linux with it.
 */
export function resumedFolder(cwd, workspaces = []) {
  if (!cwd) return { id: '', name: 'its own folder' };
  const clean = p => {
    const s = String(p || '').replace(/\\/g, '/').replace(/\/+$/, '');
    return /^[a-z]:\//i.test(s) ? s.toLowerCase() : s;
  };
  const known = workspaces.find(w => w.path && clean(w.path) === clean(cwd));
  return known ? { id: known.id, name: known.name || folderName(cwd) } : { id: '', name: folderName(cwd) };
}

/** C:\Users\name\Golaam as ~/Golaam: shorter, and what the design shows. Other paths as they are. */
export function shortPath(p, home) {
  const full = String(p || '');
  if (!home) return full;
  const win = /^[a-z]:\\/i.test(home);
  const same = win ? full.toLowerCase() : full;
  const base = win ? home.toLowerCase() : home;
  if (same === base) return '~';
  const sep = win ? '\\' : '/';
  if (!same.startsWith(base.endsWith(sep) ? base : base + sep)) return full;
  return '~/' + full.slice(base.length).replace(/^[\\/]+/, '').split(/[\\/]+/).join('/');
}

export function createWorkspacePicker({ $chip, $menu, getSessionId, addError }) {
  /** Every workspace, as the server lists them: the default first, then by last use. */
  let workspaces = [];
  let home = '';
  /** { id, name, path, locked } for the current browser session. */
  let current = { id: DEFAULT_ID, name: 'Golaam', path: '', locked: false };
  /** While the folder window is open, the row says so instead of offering another. */
  let picking = false;
  /** Set only when the folder window cannot open here: a box for a path instead. */
  let pasteReason = '';

  const storageKey = () => `golaam:workspace:${getSessionId()}`;
  // Told when the chat's folder changes (a Studio project's panel follows it).
  const folderWatchers = new Set();
  let lastPath = null;
  function save() {
    try { localStorage.setItem(storageKey(), JSON.stringify(current)); } catch { /* optional */ }
    const now = current.path || workspaces.find(w => w.id === current.id)?.path || '';
    if (now !== lastPath) { lastPath = now; for (const fn of folderWatchers) fn(); }
  }
  function restore() {
    try {
      const saved = JSON.parse(localStorage.getItem(storageKey()) || 'null');
      if (saved && typeof saved.id === 'string') current = saved;
    } catch { /* optional */ }
  }

  function render() {
    const path = current.path || workspaces.find(w => w.id === current.id)?.path || '';
    $chip.classList.toggle('is-locked', !!current.locked);
    $chip.setAttribute('aria-expanded', String(!$menu.hidden));
    $chip.title = current.locked
      ? 'The folder this chat works in. Start a new chat to work in another.'
      : 'Choose the folder this chat works in';
    $chip.innerHTML = `<span class="workspace-chip-icon">${FOLDER_ICON}</span><span class="workspace-label">Working in <b>${escapeHtml(current.name || folderName(path))}</b></span>${path ? `<span class="workspace-path" title="${escapeHtml(path)}">${escapeHtml(shortPath(path, home))}</span>` : ''}${current.locked ? '' : `<span class="workspace-caret">${CARET_ICON}</span>`}`;
  }

  async function load() {
    try {
      const data = await fetch('/api/workspaces').then(r => r.json());
      if (data.ok) { workspaces = data.workspaces; home = data.home || ''; }
    } catch { /* the chip still works with the default */ }
    const known = workspaces.find(w => w.id === current.id);
    if (known && !current.locked) current = { ...current, name: known.name, path: known.path };
    else if (!known && !current.locked) current = { id: DEFAULT_ID, name: 'Golaam', path: workspaces[0]?.path ?? '', locked: false };
    render();
  }

  function close() {
    $menu.hidden = true;
    pasteReason = '';
    render();
  }

  function choose(w) {
    current = { id: w.id, name: w.name, path: w.path, locked: false };
    save();
    close();
  }

  function option(w) {
    const on = w.id === current.id;
    const button = document.createElement('button');
    button.type = 'button';
    button.className = `workspace-option${on ? ' is-on' : ''}`;
    button.setAttribute('role', 'option');
    button.setAttribute('aria-selected', String(on));
    button.disabled = w.exists === false;
    button.innerHTML = `<span class="workspace-option-icon">${FOLDER_ICON}</span><span class="workspace-option-text"><span class="workspace-option-name">${escapeHtml(w.name)}</span><span class="workspace-option-path" title="${escapeHtml(w.path)}">${escapeHtml(shortPath(w.path, home))}</span></span>${w.isDefault ? '<span class="workspace-tag">default</span>' : w.exists === false ? '<span class="workspace-tag">missing</span>' : ''}`;
    button.addEventListener('click', event => { event.stopPropagation(); choose(w); });
    return button;
  }

  function heading(text) {
    const head = document.createElement('div');
    head.className = 'workspace-menu-head';
    head.textContent = text;
    return head;
  }

  /** "Choose a folder…": the computer's own folder window, opened by the server. */
  function chooseRow() {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'workspace-option workspace-choose';
    button.disabled = picking;
    button.innerHTML = `<span class="workspace-option-icon">${FOLDER_ICON}</span><span class="workspace-option-text"><span class="workspace-option-name">${picking ? 'Choosing a folder&hellip;' : 'Choose a folder&hellip;'}</span><span class="workspace-option-path">${picking ? 'in the window that opened; it may be behind this one' : 'any folder on this computer'}</span></span>`;
    button.addEventListener('click', async event => {
      event.stopPropagation();
      picking = true;
      open();
      let res;
      try {
        res = await fetch('/api/workspaces/pick', { method: 'POST' }).then(r => r.json());
      } catch {
        res = { ok: false, unavailable: true, error: 'The folder window could not be opened.' };
      }
      picking = false;
      if (res.ok) {
        workspaces = res.workspaces;
        if (res.home) home = res.home;
        choose(res.workspace);
        return;
      }
      if (res.unavailable) pasteReason = res.error || 'The folder window cannot open here.';
      else if (!res.cancelled) addError(res.error || 'Could not use that folder.');
      if (!$menu.hidden) open();
    });
    return button;
  }

  /** Where the folder window cannot open: the folder's path, pasted. */
  function pasteForm() {
    const form = document.createElement('form');
    form.className = 'workspace-paste';
    form.innerHTML = `<p class="workspace-paste-why"></p><div class="workspace-paste-row"><input type="text" class="workspace-paste-input" placeholder="Paste the folder's full path" aria-label="Folder path" spellcheck="false"><button type="submit" class="btn">Add</button></div>`;
    form.querySelector('.workspace-paste-why').textContent = pasteReason;
    form.addEventListener('click', event => event.stopPropagation());
    form.addEventListener('submit', async event => {
      event.preventDefault();
      const res = await fetch('/api/workspaces', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: form.querySelector('input').value }),
      }).then(r => r.json()).catch(() => ({ ok: false, error: 'Could not add that folder.' }));
      if (!res.ok) { addError(res.error || 'Could not add that folder.'); return; }
      workspaces = res.workspaces;
      choose(res.workspace);
    });
    return form;
  }

  function open() {
    if (current.locked) return;
    // The folder window takes a few seconds to get ready; start that now, so
    // "Choose a folder…" opens it at once. Asked once per opening of the menu.
    if ($menu.hidden) fetch('/api/workspaces/pick/warm', { method: 'POST' }).catch(() => {});
    const [first, ...recent] = workspaces;
    $menu.replaceChildren(heading('This chat works in'));
    if (first) $menu.append(option(first));
    if (recent.length) $menu.append(heading('Recent'), ...recent.map(option));
    const divider = document.createElement('div');
    divider.className = 'workspace-divider';
    $menu.append(divider, pasteReason ? pasteForm() : chooseRow());
    $menu.hidden = false;
    render();
    $menu.querySelector('.workspace-paste-input')?.focus();
  }

  $chip.addEventListener('click', event => {
    event.stopPropagation();
    if ($menu.hidden) open(); else close();
  });
  document.addEventListener('click', event => {
    if (!$menu.hidden && !picking && !$menu.contains(event.target)) close();
  });
  document.addEventListener('keydown', event => {
    // The key is used: the chat's Esc then stops no answer (break-it H1).
    if (event.key === 'Escape' && !$menu.hidden && !picking) { event.preventDefault(); close(); }
  });

  restore();
  render();
  void load();

  return {
    /** Closes the menu, as Escape does (one pop-up at a time: chat.js). */
    close,
    /** The workspace ID a new chat's first message carries. */
    selectedId: () => current.id,
    /** After the first message: the folder is now this chat's for good. */
    lock() {
      if (current.locked) return;
      current = { ...current, locked: true };
      save();
      render();
    },
    /** The server can rename the session on its first reply; keep the folder under the new name. */
    sessionChanged: save,
    /** The folder this chat works in. */
    folder: () => current.path || workspaces.find(w => w.id === current.id)?.path || '',
    /** Told whenever that folder changes. */
    onFolder: fn => { folderWatchers.add(fn); },
    /** A chat not started yet, still in Golaam's own folder (nothing picked). */
    isFresh: () => !current.locked && current.id === DEFAULT_ID,
    /** Studio: this new chat works in `w` (a project's folder, Studio's own), just added. */
    use(w, list) {
      if (Array.isArray(list)) workspaces = list;
      choose(w);
      render();
    },
    /** A new chat starts in the default workspace again. */
    reset() {
      current = { id: DEFAULT_ID, name: 'Golaam', path: workspaces[0]?.path ?? '', locked: false };
      save();
      close();
    },
    /** A chat picked from history works in the folder it was held in. */
    showResumed(cwd) {
      const named = resumedFolder(cwd, workspaces);
      current = { id: '', name: named.name, path: cwd || '', locked: true };
      save();
      close();
    },
  };
}
