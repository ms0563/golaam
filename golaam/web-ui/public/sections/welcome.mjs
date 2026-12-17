// ─────────────────────────────────────────────────────────────────────────────
// Welcome back: where you left off, after a break (board "Batch 1, drawn", E)
// ─────────────────────────────────────────────────────────────────────────────
// After an hour or more away (E1b), one short note when you come back: the
// chat you were in, your last question, the start of the answer, and what
// finished in the background meanwhile. Put together from what is saved
// (routes/welcome.mjs, E2a): no model call, nothing sent anywhere. Away is the
// page's tab hidden, or the terminal's window unfocused; where a console never
// says so, the first key after an hour without one. The words and the rule are
// shared with the terminal (golaam/terminal); createWelcome draws the page's card.
// ─────────────────────────────────────────────────────────────────────────────
import { escapeHtml } from '../chat-format.mjs';

export const AWAY_MS = 3_600_000;

/** When you are back after a break: { since, away } once, else undefined. */
export function awayWatch(threshold = AWAY_MS) {
  let leftAt = null;
  let toldFocus = false;
  let lastKey = null;
  return {
    left(t) { toldFocus = true; leftAt = t; },
    back(t) {
      toldFocus = true;
      const since = leftAt;
      leftAt = null;
      return since !== null && t - since >= threshold ? { since, away: t - since } : undefined;
    },
    /** The terminal's fallback, only where the console never reports its window's focus. */
    key(t) {
      const since = lastKey;
      lastKey = t;
      if (toldFocus) return undefined;
      return since !== null && t - since >= threshold ? { since, away: t - since } : undefined;
    },
  };
}

/** "away 2 h 10 min", "away 1 h", "away 2 days". */
export function awayText(ms) {
  const minutes = Math.round(ms / 60_000);
  const hours = Math.floor(minutes / 60);
  if (hours >= 24) {
    const days = Math.floor(hours / 24);
    return `away ${days} day${days === 1 ? '' : 's'}`;
  }
  const rest = minutes % 60;
  if (!hours) return `away ${Math.max(1, rest)} min`;
  return `away ${hours} h${rest ? ` ${rest} min` : ''}`;
}

/** One line, at most `n` characters, cut at a word ("…maybe…", not "…maybe so…"). */
const clip = (text, n) => {
  const line = String(text ?? '').replace(/\s+/g, ' ').trim();
  if (line.length <= n) return line;
  const cut = line.slice(0, n - 1);
  const space = cut.lastIndexOf(' ');
  return `${(space > n / 2 ? cut.slice(0, space) : cut).replace(/[\s,.;:]+$/, '')}…`;
};

/** The note's lines, or null when there is nothing to say. `terminal` adds where to look. */
export function welcomeLines({ chat, finished, changes = 0 }, { terminal = false } = {}) {
  const lines = [];
  if (chat?.asked) {
    const answered = String(chat.answered ?? '').split('\n')[0];
    lines.push(`You were in "${chat.title || 'a chat'}" with ${chat.model || 'its model'}. You asked: "${clip(chat.asked, 60)}".`
      + (answered.trim() ? ` Golaam answered: "${clip(answered, 60)}"` : ''));
  }
  // What they changed (board 5.1), each with its Undo in Activity.
  const changed = changes > 0 ? ` · ${changes} change${changes === 1 ? '' : 's'}` : '';
  if (finished > 0) lines.push(`While you were away: ${finished} task${finished === 1 ? '' : 's'} finished${changed}${terminal ? ' (/activity)' : ''}.`);
  return lines.length ? lines : null;
}

/** The page's card. `chat()`: this page's chat id; `openActivity()`: the Activity page. */
export function createWelcome({ $card, chat, openActivity, fetchImpl = (...a) => fetch(...a), now = () => Date.now() }) {
  const watch = awayWatch();
  // What the note says now: its button opens the run that changed the most (board 5.1).
  let shown = null;

  function close() {
    $card.hidden = true;
    $card.innerHTML = '';
  }

  async function show({ since, away }) {
    let data;
    try {
      data = await (await fetchImpl(`/api/welcome?since=${since}&chat=${encodeURIComponent(chat())}`)).json();
    } catch {
      return;
    }
    const lines = data?.ok ? welcomeLines(data) : null;
    if (!lines) return;
    shown = data;
    $card.innerHTML = `<div class="btw-head"><b>Welcome back</b><span class="welcome-away">${escapeHtml(awayText(away))}</span></div>`
      + `<p class="welcome-text">${lines.map(escapeHtml).join('<br>')}</p>`
      + `<div class="btw-foot"><span></span>${data.finished > 0 ? `<button type="button" class="context-notice-btn btn primary" data-act="activity">${data.changes > 0 ? 'See what it did' : 'Open Activity'}</button>` : ''}<button type="button" class="context-notice-btn" data-act="close">Close</button></div>`;
    $card.hidden = false;
  }

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') { watch.left(now()); return; }
    const back = watch.back(now());
    if (back) void show(back);
  });
  $card.addEventListener('click', e => {
    const act = e.target.closest?.('[data-act]')?.dataset.act;
    if (act === 'close') close();
    if (act === 'activity') { close(); openActivity(shown?.changedIn); }
  });

  return { close, show };
}
