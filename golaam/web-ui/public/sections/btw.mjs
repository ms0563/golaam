// ─────────────────────────────────────────────────────────────────────────────
// /btw on the page: a side question that does not derail the chat (board
// "Batch 1, drawn", C)
// ─────────────────────────────────────────────────────────────────────────────
// "/btw what does RAM stand for?" is caught in the box (chat.js), asked by the
// server in a copy of the chat with no tools (routes/btw.mjs), and answered in
// a card above the box, set apart by a gold edge. The question and the answer
// never enter the chat. Works while an answer is running. Close or Esc removes
// the card (Esc closes the card first, before it would stop a running answer).
// ─────────────────────────────────────────────────────────────────────────────
import { escapeHtml, renderMarkdown } from '../chat-format.mjs';

/** The question after /btw ('' when none), or null when the text is not /btw. */
export function btwQuestion(text) {
  const m = /^\/btw(?:\s+([\s\S]*))?$/.exec(String(text ?? '').trim());
  return m ? (m[1] ?? '').trim() : null;
}

/** The card in one of its states: asking, answer, error. */
export function btwCardHtml({ question, state, text = '' }) {
  const body = state === 'answer' ? renderMarkdown(text)
    : state === 'error' ? `<p class="btw-error">${escapeHtml(text)}</p>`
      : '<p class="btw-wait">Thinking…</p>';
  return `<div class="btw-head"><span class="btw-eb">btw</span><b class="btw-q">${escapeHtml(question || '(no question)')}</b></div>`
    + `<div class="btw-body">${body}</div>`
    + '<div class="btw-foot"><span>Not added to the chat.</span><button type="button" class="context-notice-btn" data-act="close">Close</button></div>';
}

/**
 * The page's part. `$card` is the card above the box; `body()` what the
 * server needs to find the chat and the model ({ chat, provider, model }).
 */
export function createBtw({ $card, body, fetchImpl = (...a) => fetch(...a) }) {
  let asked = 0;

  function close() {
    asked++;
    $card.hidden = true;
    $card.innerHTML = '';
  }

  async function ask(question) {
    const mine = ++asked;
    $card.innerHTML = btwCardHtml({ question, state: 'asking' });
    $card.hidden = false;
    let answer;
    try {
      const res = await fetchImpl('/api/btw', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...body(), question }) });
      answer = await res.json();
    } catch (err) {
      answer = { ok: false, error: `The side question was not answered: ${err?.message ?? err}` };
    }
    if (mine !== asked) return;
    $card.innerHTML = btwCardHtml(answer?.ok ? { question, state: 'answer', text: answer.answer } : { question, state: 'error', text: answer?.error ?? 'The side question was not answered.' });
  }

  $card.addEventListener('click', e => { if (e.target.closest?.('[data-act="close"]')) close(); });
  // Before the page's own Escape (which stops a running answer): the card goes first.
  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape' || $card.hidden) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    close();
  }, true);

  return { ask, close, isOpen: () => !$card.hidden };
}
