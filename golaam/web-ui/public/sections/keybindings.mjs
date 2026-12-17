// ─────────────────────────────────────────────────────────────────────────────
// /keybindings on the page: the page's own keys (board "Batch 3, drawn", D)
// ─────────────────────────────────────────────────────────────────────────────
// A panel rising from the status bar, like /stats. The page's keys are fixed
// (a browser keeps some for itself); the terminal's are changed there
// (golaam/terminal/keybindings-door.ts). Each key here is one chat.js or a
// section answers: Esc and Shift+Tab and Ctrl+L (chat.js), a card's Ctrl+Enter
// and Esc (trust.mjs), Ctrl+R
// (sent-search.mjs, anywhere on the page), Ctrl+Shift+Space (dictation.mjs).
// ─────────────────────────────────────────────────────────────────────────────

export const PAGE_KEYS = [
  ['Stop the answer', 'Esc'],
  ['Say yes to a card (Golaam asks first)', 'Ctrl+Enter'],
  ['Say no to a card', 'Esc'],
  ['Change the mode (in the message box)', 'Shift+Tab'],
  ['Find something you sent', 'Ctrl+R'],
  ['New chat', 'Ctrl+L'],
  ['Talk instead of typing', 'Ctrl+Shift+Space'],
];

export function keysPanelHtml(escapeHtml) {
  const rows = PAGE_KEYS.map(([what, key]) => `<div class="key-row"><span>${escapeHtml(what)}</span><kbd>${escapeHtml(key)}</kbd></div>`).join('');
  return `<div class="up-inner"><div class="files-head"><h3>The page's keys</h3></div><div class="key-list">${rows}</div>`
    + '<p class="context-empty">The page\'s keys are fixed (a browser keeps some for itself). The terminal\'s are yours to change: /keybindings there.</p></div>';
}

export function createKeysPanel({ $panel, escapeHtml, onBeforeOpen = () => {} }) {
  function open() {
    onBeforeOpen();
    $panel.innerHTML = keysPanelHtml(escapeHtml);
    $panel.hidden = false;
  }
  function close() {
    $panel.hidden = true;
  }
  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape' || $panel.hidden) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    close();
  }, true);
  return { open, close };
}
