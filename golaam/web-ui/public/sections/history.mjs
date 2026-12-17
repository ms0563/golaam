// ─────────────────────────────────────────────────────────────────────────────
// Past conversations: the caret half of "+ New chat", and the popover it opens
// ─────────────────────────────────────────────────────────────────────────────
// Rows come from /api/sessions, which spawns the CLI's own session lister
// (web-ui/list-sessions.mjs). ALL projects, terminal and browser alike: the web
// runs the CLI, so both write the same transcripts to the same place, and a
// list that showed only one of them would be lying about what exists.
//
// NOT a rail sector. The rail is five WORK sectors (Chat, Studio, Jobs, Reach,
// Play); choosing which chat you are in is a chat-level action, so it sits
// beside the other one. Same primitive as the slash-command menu — an anchored,
// filterable listbox — rather than a new one, because a surface that invents
// its own interaction reads as a different application.
//
// The search field is a FILTER over rows already fetched, not a second place to
// type. Filtering happens in the browser: a page is at most 200 rows, and going
// back to the server on every keystroke would spawn a process per character.
//
// It is handed the caret, the popover and its two children, a resume callback,
// and addError. It gets back openHistory/closeHistory so the composer can shut
// it the way it shuts the command menu.
// ─────────────────────────────────────────────────────────────────────────────

import { chatAgeLabel, chatFolderLabel, escapeHtml } from '../chat-format.mjs';
import { colorDotHtml } from './chat-color.mjs';
import { pinnedDeskHtml } from './chat-places.mjs';

/** Telegram's paper plane, for a chat from the phone. */
export const TG_ICON = '<svg viewBox="0 0 24 24" width="12" height="12" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 2L11 13"/><path d="M22 2l-7 20-4-9-9-4 20-7z"/></svg>';

/** The history popover: what is in it, and how a row is chosen. */
/** Whether a chat matches the search: its title, folder, branch, or one of its tags (board "Batch 2", A). */
export function matchesSession(session, needle) {
  const n = String(needle ?? '').trim().toLowerCase();
  if (!n) return true;
  return `${session.title || ''} ${session.cwd || ''} ${session.gitBranch || ''} ${(session.tags ?? []).join(' ')}`.toLowerCase().includes(n);
}

/** A row's tags, each with an × that takes it off. Spans, not buttons: the row itself is a button. */
/** A row's title: the chat's colour dot (board "Batch 3", A), the phone's mark, the title (already escaped). */
export function historyTitleHtml({ title, phone, color }) {
  return `<span class="history-title">${colorDotHtml(color)}${phone ? `<span class="history-tg" aria-label="From Telegram">${TG_ICON}</span>` : ''}${title}</span>`;
}

export function tagChipsHtml(tags, index, escapeHtml) {
  return (tags ?? []).map(t => {
    const tag = escapeHtml(t);
    return `<span class="history-tag">${tag}<span class="history-tag-x" data-index="${index}" data-tag="${tag}" role="button" aria-label="Take the tag ${tag} off this chat" title="Take the tag off">×</span></span>`;
  }).join('');
}

/** What the chat says after /tag. */
export function tagNotice(tag, tags) {
  return `Tagged "${tag}". This chat: ${tags.join(' · ')}`;
}

/**
 * Past chats' top (board "The chat places", C1a): Golaam's chat, pinned and
 * always there, then "Your chats". Not a chat row, so the rows' positions
 * and the arrow keys stay your chats'. None when the page cannot open it.
 */
export function deskTop(onDesk) {
  return onDesk ? pinnedDeskHtml() : '';
}

export function createHistory({ $toggle, $pop, $search, $list, $tabs, made, onPick, addError, onUntag = null, onDesk = null }) {
  /** The last page fetched. Filtering reads this; it is never the DOM's job. */
  let loaded = [];
  let activeIndex = -1;
  /** Which tab is showing: 'chats' or 'made'. One search box serves both. */
  let tab = 'chats';

  function isOpen() {
    return !$pop.hidden;
  }

  function visibleRows() {
    return [...$list.querySelectorAll('.history-row')];
  }

  /** Move the highlight, and keep it inside the scroll box. */
  function setActive(index) {
    const rows = visibleRows();
    if (!rows.length) {
      activeIndex = -1;
      return;
    }
    // Wrap, so Down from the last row returns to the first rather than sticking.
    activeIndex = ((index % rows.length) + rows.length) % rows.length;
    rows.forEach((row, i) => row.classList.toggle('active', i === activeIndex));
    rows[activeIndex]?.scrollIntoView({ block: 'nearest' });
  }

  function render(rows) {
    if (!rows.length) {
      $list.innerHTML = deskTop(onDesk) + '<div class="history-empty">No past chats found.</div>';
      activeIndex = -1;
      return;
    }
    // One string, one write: 200 rows appended one at a time is 200 layouts.
    //
    // The row is a button and so is its delete, which is why they are siblings
    // inside a wrapper rather than nested — a button inside a button is invalid
    // and browsers resolve it by dropping one of them.
    $list.innerHTML = deskTop(onDesk) + rows
      .map((session, i) => {
        // escapeHtml on BOTH lines. A chat's title is the first thing the user
        // typed, so it is user input on a round trip through disk — and a
        // folder name is whatever the filesystem holds.
        const title = escapeHtml(session.title || '(untitled chat)');
        // A chat from the phone says so (board 12): the Telegram mark, and "Telegram" in its line.
        const phone = session.source === 'telegram';
        const meta = [chatAgeLabel(session.lastModified), phone ? 'Telegram' : '', chatFolderLabel(session.cwd), phone ? '' : session.gitBranch]
          .filter(Boolean)
          .map(escapeHtml)
          .join(' · ');
        return (
          `<div class="history-row-wrap">` +
          `<button type="button" class="history-row" role="option" aria-selected="false" data-index="${i}">` +
          historyTitleHtml({ title, phone, color: session.color }) +
          `<span class="history-meta">${meta}${tagChipsHtml(session.tags, i, escapeHtml)}</span>` +
          `</button>` +
          `<button type="button" class="history-del" data-index="${i}" ` +
          `title="Delete this chat" aria-label="Delete this chat">&#215;</button>` +
          `</div>`
        );
      })
      .join('');
    setActive(0);
  }

  /**
   * The rows as currently rendered, in order.
   *
   * One definition, used by the renderer, the click handler and the keyboard,
   * so a row's position can never mean two different things.
   */
  function filteredRows() {
    const needle = $search.value.trim().toLowerCase();
    if (!needle) return loaded;
    return loaded.filter(session => matchesSession(session, needle));
  }

  function applyFilter() {
    // Redrawing replaces the buttons, so nothing stays armed across a filter.
    render(filteredRows());
  }

  async function load() {
    $list.innerHTML = deskTop(onDesk) + '<div class="history-empty">Reading past chats…</div>';
    try {
      const res = await fetch('/api/sessions?limit=60');
      const data = await res.json();
      loaded = Array.isArray(data.sessions) ? data.sessions : [];
      // A note means the lister could not answer — say so in the panel rather
      // than showing an empty list, which reads as "you have no chats".
      if (data.note) {
        $list.innerHTML = deskTop(onDesk) + `<div class="history-empty">${escapeHtml(data.note)}</div>`;
        return;
      }
      applyFilter();
    } catch (error) {
      loaded = [];
      $list.innerHTML = deskTop(onDesk) + '<div class="history-empty">Could not read past chats.</div>';
      addError?.(error instanceof Error ? error.message : String(error));
    }
  }

  function closeHistory() {
    if (!isOpen()) return;
    $pop.hidden = true;
    $toggle.setAttribute('aria-expanded', 'false');
    disarmDeletes(null);
  }

  /**
   * Open the popover, optionally on a given tab.
   *
   * The tab argument is what lets the detail dialog's back arrow return you to
   * Made rather than dropping you on Chats — closing a dialog should put you
   * where you were, not where the popover happens to start.
   */
  function openHistory(tab = 'chats') {
    if (isOpen()) return;
    $pop.hidden = false;
    $toggle.setAttribute('aria-expanded', 'true');
    $search.value = '';
    $search.focus();
    showTab(tab);
    // Chats are loaded whichever tab is showing: the list is wanted the moment
    // you switch, and it is one request.
    void load();
  }

  /** Show one tab, load it the first time it is asked for. */
  function showTab(name) {
    tab = name === 'made' ? 'made' : 'chats';
    for (const button of $tabs?.querySelectorAll('.pop-tab') ?? []) {
      const on = button.dataset.tab === tab;
      button.classList.toggle('is-active', on);
      button.setAttribute('aria-selected', String(on));
    }
    $list.hidden = tab !== 'chats';
    if (made?.$grid) made.$grid.hidden = tab !== 'made';
    $search.placeholder = tab === 'made' ? 'Search what was made…' : 'Search chats…';
    if (tab === 'made') {
      // Scanned when this tab is opened, not with the popover: someone looking
      // for a chat should not pay for a directory scan they never asked to see.
      //
      // Scanned EVERY time it is opened, though. It used to load once per page
      // load and re-render from memory after that, so a picture made since then
      // was missing until the page was reloaded — while the chats beside it
      // were current, because those reload on every open. What is already in
      // hand is painted first so the tiles do not blink while the scan runs.
      if (made?.isLoaded()) made.renderMade($search.value);
      void made?.loadMade($search.value);
    } else {
      applyFilter();
    }
  }

  $tabs?.addEventListener('click', event => {
    const button = event.target.closest?.('.pop-tab');
    if (button?.dataset.tab) showTab(button.dataset.tab);
  });

  $toggle.addEventListener('click', event => {
    event.stopPropagation();
    if (isOpen()) closeHistory();
    else openHistory();
  });

  $search.addEventListener('input', () => {
    // ONE box, two lists. Filtering whichever is showing is what makes a
    // single search field honest — the alternative is two boxes in a 216px
    // popover, which is the crowding the tabs exist to avoid.
    if (tab === 'made') made?.renderMade($search.value);
    else applyFilter();
  });
  // Touching the search box disarms too. Listening only on the list left an
  // armed "Delete?" sitting there while attention had clearly moved on, so the
  // next click on it destroyed a chat with no confirmation in between.
  $search.addEventListener('focus', () => disarmDeletes(null));
  $search.addEventListener('click', () => disarmDeletes(null));

  /**
   * Delete, confirmed in place.
   *
   * Two clicks, not one: this is the only irreversible thing the panel does,
   * and an X that fires immediately sits a few pixels from the row you meant to
   * open. The first click arms THIS button and disarms any other; clicking
   * anything else, filtering, or closing the panel disarms it, so an armed
   * button cannot be left lying in wait.
   *
   * A modal would be the other answer, and is too much furniture for a popover.
   */
  function disarmDeletes(except) {
    for (const button of $list.querySelectorAll('.history-del.is-armed')) {
      if (button === except) continue;
      button.classList.remove('is-armed');
      button.textContent = '×';
      button.title = 'Delete this chat';
    }
  }

  async function onDeleteClick(button) {
    const session = filteredRows()[Number(button.dataset.index)];
    if (!session) return;
    if (!button.classList.contains('is-armed')) {
      disarmDeletes(button);
      button.classList.add('is-armed');
      button.textContent = 'Delete?';
      button.title = 'Click again to delete permanently';
      return;
    }
    button.disabled = true;
    button.textContent = '…';
    try {
      const res = await fetch(`/api/sessions?id=${encodeURIComponent(session.id)}`, { method: 'DELETE' });
      const data = await res.json().catch(() => ({}));
      if (!data.deleted) throw new Error(data.note || 'the server refused');
      // Drop it from the page's copy too, or the next filter redraws the row
      // that no longer exists and offers to delete it again.
      loaded = loaded.filter(s => s.id !== session.id);
      applyFilter();
    } catch (error) {
      button.disabled = false;
      button.textContent = '×';
      button.classList.remove('is-armed');
      addError?.(`Could not delete that chat: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  $list.addEventListener('click', event => {
    // A tag's ×: take that tag off the chat (board "Batch 2", A1a); the chat is not opened.
    const untag = event.target.closest?.('.history-tag-x');
    if (untag && onUntag) {
      event.stopPropagation();
      event.preventDefault();
      const session = filteredRows()[Number(untag.dataset.index)];
      if (session) {
        void onUntag(session, untag.dataset.tag).then(tags => {
          if (!Array.isArray(tags)) return;
          session.tags = tags;
          render(filteredRows());
        });
      }
      return;
    }
    const del = event.target.closest?.('.history-del');
    if (del) {
      event.stopPropagation();
      void onDeleteClick(del);
      return;
    }
    disarmDeletes(null);
    // Golaam's chat, pinned on top (C1a).
    if (event.target.closest?.('[data-desk]')) {
      closeHistory();
      onDesk?.();
      return;
    }
    const row = event.target.closest?.('.history-row');
    if (!row) return;
    // data-index counts the RENDERED rows, which the filter has already
    // narrowed — so it indexes filteredRows(), never `loaded`. Getting this
    // wrong resumes whichever chat happens to sit at that position unfiltered,
    // which looks like the panel opening the wrong conversation at random.
    const picked = filteredRows()[Number(row.dataset.index)];
    if (picked) onPick(picked);
    closeHistory();
  });

  // Arrow keys and Enter, so the panel is usable without the mouse — the same
  // contract the command menu offers over the composer.
  $pop.addEventListener('keydown', event => {
    if (event.key === 'Escape') {
      event.preventDefault();
      closeHistory();
      $toggle.focus();
      return;
    }
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setActive(activeIndex + 1);
      return;
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActive(activeIndex - 1);
      return;
    }
    if (event.key === 'Enter') {
      event.preventDefault();
      const picked = filteredRows()[activeIndex];
      if (picked) onPick(picked);
      closeHistory();
    }
  });

  // Clicking anywhere else closes it. Registered on document, and the toggle
  // stops propagation above so its own click does not immediately re-close.
  document.addEventListener('click', event => {
    if (!isOpen()) return;
    if (!$pop.contains(event.target)) closeHistory();
  });

  return { openHistory, closeHistory };
}
