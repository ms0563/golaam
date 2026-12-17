// ─────────────────────────────────────────────────────────────────────────────
// /files on the page, and its words for both screens (board "Batch 2, drawn", E)
// ─────────────────────────────────────────────────────────────────────────────
// Every file this chat read, was given or changed (routes/chat-files.mjs),
// as a panel rising from the status bar like /context. A click opens the file
// in its own program; a program is shown in its folder instead. Files from
// before a tidy-up are dimmed: the model has only a summary of them (E1a).
// The terminal uses fileNote and FILES_EMPTY (golaam/terminal).
// ─────────────────────────────────────────────────────────────────────────────

export const FILES_EMPTY = 'No files yet: they show here once this chat reads, is given or changes one.';

/** The row's right side: "+12 −3", "new · +3", "as text", or that only a summary is left. */
export function fileNote(file, { long = false } = {}) {
  if (file.old) return long ? 'before the tidy-up: summary only' : 'summary only';
  const counts = file.how === 'changed' ? [file.additions ? `+${file.additions}` : '', file.deletions ? `−${file.deletions}` : ''].filter(Boolean).join(' ') : '';
  return [file.note, counts].filter(Boolean).join(' · ');
}

export function filesPanelHtml(answer, escapeHtml) {
  const head = n => `<div class="files-head"><h3>Files in this chat</h3>${n ? `<span class="files-count">${n}</span>` : ''}</div>`;
  if (!answer?.ok) return `<div class="up-inner">${head(0)}<p class="context-empty">${escapeHtml(answer?.error ?? 'Golaam could not read this chat.')}</p></div>`;
  if (!answer.files.length) return `<div class="up-inner">${head(0)}<p class="context-empty">${escapeHtml(FILES_EMPTY)}</p></div>`;
  const rows = answer.files.map(f => {
    const inner = `<span class="files-tag files-${f.how}">${f.how}</span><span class="files-name">${escapeHtml(f.shown)}</span><span class="files-note">${escapeHtml(fileNote(f))}</span>`;
    const old = f.old ? ' is-old' : '';
    if (!f.path) return `<div class="files-row is-plain${old}">${inner}</div>`;
    return `<button type="button" class="files-row${old}" data-file-path="${escapeHtml(f.path)}" title="${f.canOpen ? 'Open it' : 'Show it in its folder'}">${inner}</button>`;
  });
  return `<div class="up-inner">${head(answer.files.length)}<div class="files-list">${rows.join('')}</div></div>`;
}

/** The page's panel: open() for /files, a click opens a file. */
export function createChatFiles({ $panel, getChat, escapeHtml, addError, onBeforeOpen = () => {}, fetchImpl = (...a) => fetch(...a) }) {
  let shown = null;

  async function open() {
    onBeforeOpen();
    $panel.innerHTML = '<div class="up-inner"><div class="files-head"><h3>Files in this chat</h3></div><p class="context-empty">Looking…</p></div>';
    $panel.hidden = false;
    const chat = getChat();
    try {
      shown = chat ? await (await fetchImpl(`/api/chat-files?chat=${encodeURIComponent(chat)}`)).json() : { ok: true, files: [] };
    } catch (err) {
      shown = { ok: false, error: `Golaam could not read this chat: ${err?.message ?? err}` };
    }
    if (!$panel.hidden) $panel.innerHTML = filesPanelHtml(shown, escapeHtml);
  }

  function close() {
    $panel.hidden = true;
  }

  /** Opens a file on this chat's list (the route checks it is), or shows it in its folder. */
  async function openFile(path, action = 'open') {
    try {
      const answer = await (await fetchImpl('/api/chat-files/open', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chat: getChat(), path, action }) })).json();
      if (!answer.ok) addError(answer.error ?? 'That file did not open.');
    } catch (err) {
      addError(`That file did not open: ${err?.message ?? err}`);
    }
  }

  $panel.addEventListener('click', async e => {
    const row = e.target.closest?.('[data-file-path]');
    const file = row && shown?.files?.find(f => f.path === row.dataset.filePath);
    if (file) await openFile(file.path, file.canOpen ? 'open' : 'reveal');
  });
  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape' || $panel.hidden) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    close();
  }, true);

  return { open, close, openFile };
}
