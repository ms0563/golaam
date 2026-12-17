// ─────────────────────────────────────────────────────────────────────────────
// Ctrl+R in the message box: search what you sent (board "Batch 1, drawn", B)
// ─────────────────────────────────────────────────────────────────────────────
// Everything you ever sent in Golaam-Next, page and terminal, every chat
// (routes/history.mjs, B1a), newest first. It opens just above the box, drawn
// with the Past chats panel's own rows (history-row, history-title,
// history-meta), so the two lists look alike: that panel opens a whole chat,
// this one puts one of your messages back in the box. Enter puts it there to
// edit or send; it never sends by itself. Esc goes back to what you were typing.
// ─────────────────────────────────────────────────────────────────────────────
import { chatAgeLabel } from '../chat-format.mjs';

/** The text, escaped, with the first match marked. */
export function markMatch(text, q, escapeHtml) {
  const needle = String(q ?? '').trim();
  const at = needle ? text.toLowerCase().indexOf(needle.toLowerCase()) : -1;
  if (at < 0) return escapeHtml(text);
  return `${escapeHtml(text.slice(0, at))}<mark>${escapeHtml(text.slice(at, at + needle.length))}</mark>${escapeHtml(text.slice(at + needle.length))}`;
}

/** "2h ago · page · "Hello"": when, where (if known) and the chat. */
export function metaLine({ at, where, title }, now = Date.now()) {
  return [chatAgeLabel(at, now), where ?? '', title ? `"${title}"` : ''].filter(Boolean).join(' · ');
}

export function hintLine(shown, total) {
  return `↑ ↓ choose · Enter puts it in the box · Esc closes · ${shown} of ${total} message${total === 1 ? '' : 's'}`;
}

/** Ctrl+R alone (Cmd+R stays the Mac browser's reload): "find something you sent", anywhere on the page. */
export function isFindKey(e) {
  return Boolean(e.ctrlKey && !e.altKey && !e.shiftKey && !e.metaKey && (e.key === 'r' || e.key === 'R'));
}

/**
 * The page's part. `$pop` is its panel (above the box), `$input` the message
 * box. Returns open, close, and recent(n) for the box's ↑ ↓ recall.
 */
export function createSentSearch({ $pop, $input, escapeHtml, autoresize = () => {}, fetchImpl = (...a) => fetch(...a) }) {
  $pop.innerHTML = '<div class="sent-head">Search what you sent</div>'
    + '<input class="history-search sent-query" type="search" autocomplete="off" spellcheck="false" aria-label="Search what you sent" placeholder="Search…">'
    + '<div class="history-list sent-list" role="listbox" aria-label="What you sent"></div>'
    + '<div class="sent-hint"></div>';
  const $query = $pop.querySelector('.sent-query');
  const $list = $pop.querySelector('.sent-list');
  const $hint = $pop.querySelector('.sent-hint');
  let rows = [];
  let active = 0;
  let asked = 0;
  let timer = null;

  async function ask(q) {
    const mine = ++asked;
    try {
      const res = await fetchImpl(`/api/history?q=${encodeURIComponent(q)}&limit=50`);
      const data = await res.json();
      if (mine !== asked) return;
      rows = data.ok ? data.matches : [];
      draw(q, data.ok ? data.total : 0);
    } catch {
      if (mine === asked) { rows = []; draw(q, 0); }
    }
  }

  function draw(q, total) {
    active = 0;
    $list.innerHTML = rows.length
      ? rows.map((m, i) => `<button type="button" class="history-row" role="option" data-index="${i}">`
        + `<span class="history-title">${markMatch(m.text, q, escapeHtml)}</span>`
        + `<span class="history-meta">${escapeHtml(metaLine(m))}</span></button>`).join('')
      : `<div class="history-empty">${q.trim() ? 'Nothing you sent has that.' : 'Nothing sent yet.'}</div>`;
    $hint.textContent = hintLine(rows.length, total);
    mark();
  }

  function mark() {
    const buttons = [...$list.querySelectorAll('.history-row')];
    buttons.forEach((b, i) => {
      b.classList.toggle('active', i === active);
      b.setAttribute('aria-selected', String(i === active));
    });
    buttons[active]?.scrollIntoView({ block: 'nearest' });
  }

  function pick(i) {
    const m = rows[i];
    if (!m) return;
    $input.value = m.text;
    close();
    autoresize();
    $input.focus();
    $input.setSelectionRange?.(m.text.length, m.text.length);
  }

  function open() {
    $pop.hidden = false;
    $query.value = '';
    $query.focus();
    void ask('');
  }

  function close() {
    $pop.hidden = true;
    clearTimeout(timer);
  }

  $query.addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(() => void ask($query.value), 120);
  });
  $query.addEventListener('keydown', e => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (rows.length) { active = (active + (e.key === 'ArrowDown' ? 1 : -1) + rows.length) % rows.length; mark(); }
    } else if (e.key === 'Enter') {
      e.preventDefault();
      pick(active);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      close();
      $input.focus();
    }
  });
  $list.addEventListener('mousedown', e => {
    const row = e.target.closest?.('.history-row');
    if (!row) return;
    e.preventDefault();
    pick(Number(row.dataset.index));
  });
  // Ctrl+R anywhere on the page opens it, in the box (the user's choice, 2026-11-04: one meaning, as the
  // terminal's Ctrl+R; measured, outside the box it reloaded the whole page). Reload stays on F5.
  document.addEventListener('keydown', e => {
    if (e.defaultPrevented || !isFindKey(e)) return;
    e.preventDefault();
    if (document.activeElement !== $input) $input.focus();
    open();
  });

  /** Your newest `n` messages, oldest first, for the box's ↑ ↓. */
  async function recent(n = 50) {
    try {
      const data = await (await fetchImpl(`/api/history?q=&limit=${n}`)).json();
      return data.ok ? data.matches.map(m => m.text).reverse() : [];
    } catch {
      return [];
    }
  }

  return { open, close, recent };
}
