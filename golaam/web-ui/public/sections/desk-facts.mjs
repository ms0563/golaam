// ─────────────────────────────────────────────────────────────────────────────
// The facts under Golaam's words at its desk (board "One Golaam: the front
// desk", step 1): the email's own sentence, who sent it and whether their mail
// provider confirmed them, what Golaam changed in Tracking, Undo, the email.
// ─────────────────────────────────────────────────────────────────────────────
// The words above are the model's; this line is the code's (src/services/
// activity/desk.ts keeps the facts), so you always see what actually happened.
// Drawn under a desk answer when a chat is replayed (transcript.mjs) and when
// one arrives live (chat.js addReport). Its look is DESIGN.md's: dim words, a
// dashed hairline above, link buttons.
// ─────────────────────────────────────────────────────────────────────────────

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const shortDay = iso => {
  const d = iso ? new Date(iso) : null;
  return d && !Number.isNaN(d.getTime()) ? d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) : '';
};

/** Only facts worth a line: a message's proof, or what Golaam changed or did not. A reminder's title is in the words already. */
export const factShown = f => Boolean(f && (f.quote || f.changed || f.unconfirmed));

/** One fact as its lines. */
export function factHtml(f) {
  const who = [f.from, shortDay(f.date)].filter(Boolean).join(', ');
  const proof = f.quote
    ? `<div class="desk-fact-proof">“${esc(f.quote)}”${who ? ` · ${esc(who)}` : ''}${f.confirmed ? ' · sender confirmed by its mail server' : f.from ? ' · <span class="desk-fact-warn">not confirmed by its mail server</span>' : ''}</div>`
    : '';
  const link = f.link ? ` · <a class="link-btn" href="${esc(f.link)}" target="_blank" rel="noopener noreferrer">Open the email ↗</a>` : '';
  let change = '';
  if (f.changed && f.undone) change = `<div class="desk-fact-change">Tracking changed: ${esc(f.changed)} · <span class="desk-fact-undone">Undone</span>${link}</div>`;
  else if (f.changed) change = `<div class="desk-fact-change">Tracking changed: ${esc(f.changed)}${f.undoable ? ` · <button type="button" class="link-btn" data-desk-undo="${esc(f.noticeId)}">Undo</button>` : ''}${link}</div>`;
  else if (f.unconfirmed) change = `<div class="desk-fact-change">Tracking not changed: the sender was not confirmed${link}</div>`;
  else if (link) change = `<div class="desk-fact-change">${link.slice(3)}</div>`;
  return `<div class="desk-fact" data-desk-notice="${esc(f.noticeId)}">${proof}${change}</div>`;
}

export function deskFactsHtml(facts) {
  const shown = (Array.isArray(facts) ? facts : []).filter(factShown);
  return shown.length ? `<div class="desk-facts">${shown.map(factHtml).join('')}</div>` : '';
}

/**
 * Under an answer's body: its facts, and Undo working in place. `undo(id)`
 * resolves to { ok } or { ok: false, error } (POST /api/activity/notices/:id/undo).
 */
export function drawDeskFacts(body, facts, { undo = id => fetch(`/api/activity/notices/${encodeURIComponent(id)}/undo`, { method: 'POST' }).then(r => r.json()) } = {}) {
  const html = deskFactsHtml(facts);
  if (!body || !html) return null;
  body.insertAdjacentHTML('beforeend', html);
  const el = body.lastElementChild;
  el.addEventListener('click', async event => {
    const btn = event.target.closest('[data-desk-undo]');
    if (!btn || btn.disabled) return;
    btn.disabled = true;
    const answer = await undo(btn.dataset.deskUndo).catch(() => ({ ok: false, error: 'It could not be undone.' }));
    if (answer?.ok) btn.outerHTML = '<span class="desk-fact-undone">Undone</span>';
    else {
      btn.disabled = false;
      btn.insertAdjacentHTML('afterend', ` <span class="desk-fact-warn">${esc(answer?.error ?? 'It could not be undone.')}</span>`);
    }
  });
  return el;
}
