// ─────────────────────────────────────────────────────────────────────────────
// A running research's live card (board "Research live card"; L1a six, then
// "+ N more"; L2a a source left out is shown, greyed), and steering it (board
// "Steer a research run"; T1a the same four buttons wherever the card is)
// ─────────────────────────────────────────────────────────────────────────────
// One drawing of what a run knows (its live.json, researchJob.ts ResearchLive)
// and how it is being steered (its steer.json, researchJob.ts readSteer): the
// round, what it reads now, each source as it was judged, what you asked.
// Drawn in its Research card (research.mjs), in Activity's open run
// (activity.mjs), and as lines in the terminal's /activity
// (golaam/terminal/activity-door.ts): the same words in all three.
// ─────────────────────────────────────────────────────────────────────────────
import { escapeHtml } from '../chat-format.mjs';
import { hostOf } from './report.mjs';

/** How many judged sources show before "+ N more" (L1a). */
export const LIVE_SHOWN = 6;

/** @type {{ more: string[], skip: string[], write: boolean, stop: boolean }} */
const NO_STEER = { more: [], skip: [], write: false, stop: false };

/** The five reference styles (src/services/search/references.ts REFERENCE_STYLES); APA the default. */
export const STYLE_NAMES = { apa: 'APA', mla: 'MLA', chicago: 'Chicago', harvard: 'Harvard', ieee: 'IEEE' };
/** What a run makes, in the card's words (boards "Literature review", "Paper draft"). */
const KIND_WORDS = { review: 'literature review', paper: 'paper draft' };

/** A paper draft past its reading: its outline waiting, or its sections being written (board "Paper draft"). */
const paperStage = live => (live?.kind !== 'paper' ? '' : live.waiting && live.outline ? 'waiting' : live.sections?.length ? 'writing' : '');

/**
 * "round 2 of up to 8" on Proper; "quick" on Quick; then how it is narrowed (board "Narrow a research");
 * a literature review or a paper draft says so first, academic before the rest; a paper draft
 * waiting for its outline, or writing, says that instead (board "Paper draft").
 */
export function liveHead(live) {
  const stage = paperStage(live);
  if (stage === 'waiting') return 'paper draft · outline ready · waiting for you';
  if (stage === 'writing') {
    const now = live.sections.find(s => s?.state === 'writing');
    return now ? `paper draft · writing ${now.n} of ${now.of}` : 'paper draft · the abstract and the citation check';
  }
  const n = live?.narrow ?? {};
  const academicKind = Boolean(KIND_WORDS[live?.kind]);
  const narrowed = academicKind
    ? ['academic', n.lastYear ? 'last year' : '', String(n.place ?? '').trim()]
    : [n.lastYear ? 'last year' : '', n.academic ? 'academic' : '', String(n.place ?? '').trim()];
  return [KIND_WORDS[live?.kind] ?? '', live?.depth === 'proper' ? `round ${live.round} of up to ${live.of}` : 'quick', ...narrowed].filter(Boolean).join(' · ');
}

/** The Research card's state: "… · researching" while it reads; a paper's outline and its writing say it themselves. */
export function liveStatus(live) {
  return paperStage(live) ? liveHead(live) : `${liveHead(live)} · researching`;
}

// ── A paper draft's outline in the card (board "Paper draft"): changed here, sent with "Write it" ──

/** Their changes not sent yet, by run id: kept across the card being drawn again every few seconds. */
const outlineDrafts = new Map();
/** The outline as they are changing it: their draft, else the one the run proposed. */
export function outlineDraft(id, live) {
  return outlineDrafts.get(id) ?? structuredClone(live?.outline ?? { title: '', sections: [] });
}
/** Their changes, forgotten once sent. */
export function forgetOutline(id) {
  outlineDrafts.delete(id);
}
/** One change: { title: [i, words] }, { covers: [i, words] }, { up: i }, { remove: i }, { add: true }. */
export function editOutline(id, live, change) {
  const o = outlineDraft(id, live);
  const s = o.sections;
  if (change.title && s[change.title[0]]) s[change.title[0]].title = String(change.title[1]).slice(0, 120);
  if (change.covers && s[change.covers[0]]) s[change.covers[0]].covers = String(change.covers[1]).slice(0, 300);
  if (Number.isInteger(change.up) && change.up > 0 && change.up < s.length) [s[change.up - 1], s[change.up]] = [s[change.up], s[change.up - 1]];
  if (Number.isInteger(change.remove) && s.length > 1) s.splice(change.remove, 1);
  if (change.add && s.length < 15) s.push({ title: 'New section', covers: '', papers: [] });
  outlineDrafts.set(id, o);
  return o;
}

/** "from 2 papers: Menye 2025, O'Kane 2022": a section's papers, by the names the run gave each number. */
function fromLine(live, section) {
  const names = new Map();
  (live?.outline?.sections ?? []).forEach((x, i) => (x.papers ?? []).forEach((n, j) => { const name = live.from?.[i]?.[j]; if (name) names.set(n, name); }));
  const list = (section.papers ?? []).map(n => names.get(n)).filter(Boolean);
  return list.length ? `from ${list.length} paper${list.length === 1 ? '' : 's'}: ${list.slice(0, 3).join(', ')}${list.length > 3 ? ', …' : ''}` : '';
}

/** The outline, to type over: each section's name and what it covers, ↑ and ×, + A section; the counts. */
function outlineHtml(id, live) {
  const o = outlineDraft(id, live);
  const papers = (live?.sources ?? []).filter(s => s.state === 'noted');
  const confirmed = papers.filter(s => s.confirmed === true).length;
  const notConfirmed = papers.filter(s => s.confirmed === false).length;
  const counts = [
    `${papers.length} paper${papers.length === 1 ? '' : 's'} read`,
    confirmed ? `${confirmed} confirmed` : '',
    notConfirmed ? `${notConfirmed} not confirmed` : '',
    live?.style ? `References: ${STYLE_NAMES[live.style] ?? live.style}` : '',
    'the abstract is written last',
  ].filter(Boolean).join(' · ');
  return `<p class="live-outline-title">${escapeHtml(o.title)}</p><div class="live-outline">`
    + o.sections.map((s, i) => {
      const from = fromLine(live, s);
      return `<div class="live-sec"><span class="live-sec-n">${i + 1}</span>`
        + `<input class="live-sec-title" type="text" maxlength="120" data-outline-title="${i}" value="${escapeHtml(s.title)}" aria-label="Section ${i + 1}">`
        + `<input class="live-sec-covers" type="text" maxlength="300" data-outline-covers="${i}" value="${escapeHtml(s.covers)}" aria-label="What section ${i + 1} covers">`
        + `<button type="button" class="live-sec-tool" data-outline-up="${i}" aria-label="Move section ${i + 1} up"${i === 0 ? ' disabled' : ''}>↑</button>`
        + `<button type="button" class="live-sec-tool" data-outline-x="${i}" aria-label="Remove section ${i + 1}"${o.sections.length === 1 ? ' disabled' : ''}>×</button></div>`
        + (from ? `<p class="live-sec-from">${escapeHtml(from)}</p>` : '');
    }).join('')
    + `</div><button type="button" class="link-btn live-sec-add" data-outline-add>+ A section</button><p class="live-counts">${escapeHtml(counts)}</p>`;
}

/** While it writes: each section written, the one being written, those to come. */
function sectionsHtml(live) {
  const done = (live.sections ?? []).filter(Boolean);
  const next = (live.outline?.sections ?? []).slice(done.length).map((s, k) => `${done.length + k + 1} ${s.title}`);
  return '<div class="live-sections">'
    + done.map(s => (s.state === 'writing'
      ? `<div class="live-sec-line is-writing"><span class="live-dot" aria-hidden="true"></span>${escapeHtml(`${s.n} ${s.title}`)} <span class="live-note">· writing now</span></div>`
      : `<div class="live-sec-line is-done"><span class="live-ok">✓</span> ${escapeHtml(`${s.n} ${s.title}`)} <span class="live-note">· ${s.words ?? 0} words${s.cited ? ` · ${s.cited} paper${s.cited === 1 ? '' : 's'} cited` : ''}</span></div>`)).join('')
    + `<p class="live-note">${escapeHtml([...next, 'then the abstract and the citation check'].join(' · '))}</p></div>`;
}

/** A literature review's paper: known to two databases, or not (board "Literature review", P1a). */
const confirmWords = s => (s.confirmed === true ? '✓ confirmed' : s.confirmed === false ? 'not confirmed' : '');

/** A site the person skipped: its own address or one under it. */
const skippedBy = (steer, url) => {
  const site = hostOf(url).toLowerCase();
  return Boolean(site) && (steer?.skip ?? []).some(s => site === s || site.endsWith(`.${s}`));
};
const isSkipped = (s, steer) => s.state === 'skipped' || skippedBy(steer, s.url);

/** A source's note: its kind and trust (a video read by its words), or that it was left out, skipped or not read. */
export function sourceNote(s, short = false, steer = NO_STEER) {
  if (isSkipped(s, steer)) return 'skipped by you';
  // Narrowed to the last year (board "Narrow a research").
  if (s.old) return short ? 'older than a year' : 'older than a year, left out';
  if (s.state === 'out') return short ? 'left out' : 'not about the question, left out';
  if (s.state === 'unread') return short ? 'not read, snippet kept' : 'could not be read, its search snippet kept';
  const judged = [s.kind, s.trust].filter(Boolean).join(', ') || 'read';
  if (s.own) return ownNote(s, judged);
  const said = /ytdlp/.test(s.via ?? '') ? `${judged} · read its words` : judged;
  return s.dateUnknown ? `${said} · date unknown` : said;
}

/** Its dot: how far it is trusted, or that it was left out (or skipped) or not read. */
export function sourceTone(s, steer = NO_STEER) {
  if (isSkipped(s, steer)) return 'out';
  if (s.state === 'out' || s.state === 'unread') return s.state;
  return s.trust ?? 'fair';
}

// A file of theirs by its name; any other source by its site and title.
// A literature review's paper by its journal (board "Literature review": "Energies — …").
const named = s => (s.own === 'file' ? s.title : `${s.venue || hostOf(s.url) || s.url} — ${s.title}`);
/** How a source of theirs was read (board "Research with your own sources"): in parts; off the question but kept (O2a). */
const ownNote = (s, judged) => (s.offTopic ? 'looked off the question, kept' : [s.parts > 1 ? `read in ${s.parts} parts` : '', judged].filter(Boolean).join(' · '));

/** What it reads now, what it judged (newest first), the counts, and what you asked that it has not looked at yet. */
export function liveSummary(live, steer = NO_STEER) {
  const sources = [...(live?.sources ?? [])].sort((a, b) => (b.at ?? 0) - (a.at ?? 0));
  const reading = sources.filter(s => (s.state === 'reading' || s.state === 'read') && !isSkipped(s, steer));
  const done = sources.filter(s => s.state === 'noted' || s.state === 'out' || s.state === 'unread' || isSkipped(s, steer));
  const count = test => done.filter(test).length;
  const skipped = count(s => isSkipped(s, steer));
  const out = count(s => s.state === 'out' && !isSkipped(s, steer));
  const unread = count(s => s.state === 'unread' && !isSkipped(s, steer));
  const read = count(s => s.state === 'noted' && !isSkipped(s, steer)) + out;
  const yours = count(s => s.own && !isSkipped(s, steer));
  const confirmed = count(s => s.confirmed === true);
  const notConfirmed = count(s => s.confirmed === false);
  const counts = [
    `${read} read`,
    yours ? `${yours} of them yours` : '',
    confirmed ? `${confirmed} confirmed` : '',
    notConfirmed ? `${notConfirmed} not confirmed` : '',
    out ? `${out} left out` : '',
    skipped ? `${skipped} skipped by you` : '',
    unread ? `${unread} could not be read` : '',
  ].filter(Boolean).join(' · ');
  // Three named, the rest counted: on Proper up to 16 pages wait for their notes at once.
  const now = [...reading.slice(0, 3).map(named), ...(reading.length > 3 ? [`and ${reading.length - 3} more`] : [])];
  const asked = (steer?.more ?? []).filter(q => !(live?.asked ?? []).includes(q));
  return { head: liveHead(live), reading: now.join(' · '), done, counts, asked };
}

/** Which ask is open under a run's buttons ("more", "skip", "stop"), by run id: kept across redraws. */
export const steerAsking = new Map();
/** Words typed in "Also look at…" and not sent yet, by run id: kept across redraws. */
const drafts = new Map();

/** The sites it found so far and you have not skipped, newest first: for "Skip a site" (the terminal's too). */
export function steerSites(live, steer = NO_STEER) {
  const seen = [];
  for (const s of [...(live?.sources ?? [])].sort((a, b) => (b.at ?? 0) - (a.at ?? 0))) {
    const site = hostOf(s.url).toLowerCase();
    if (site && !seen.includes(site) && !skippedBy(steer, s.url) && s.state !== 'skipped') seen.push(site);
  }
  return seen;
}

/** The buttons and, under them, what the open one asks (board "Steer a research run"). */
function steerHtml(id, live, steer) {
  if (steer.stop) return '';
  const button = (how, label, cls = 'btn') => `<button type="button" class="${cls}" data-steer="${how}">${label}</button>`;
  const stage = paperStage(live);
  const restAsked = (steer.writeAt ?? 0) > (steer.outlineAt ?? 0) && stage === 'writing';
  const actions = stage === 'waiting'
    ? '<button type="button" class="btn primary" data-outline-write>Write it</button>' + button('stop', 'Stop', 'btn is-danger')
    : stage === 'writing'
      ? (restAsked ? '' : button('write', 'Write the rest now', 'btn primary')) + button('stop', 'Stop', 'btn is-danger')
      : steer.write
        ? button('stop', 'Stop', 'btn is-danger')
        : button('more', '+ Also look at…') + button('skip', 'Skip a site') + button('write', 'Write it now', 'btn primary') + button('stop', 'Stop', 'btn is-danger');
  const asking = steerAsking.get(id);
  let ask = '';
  if (asking === 'more' && !steer.write && !stage) {
    ask = `<div class="live-ask"><label for="live-more-${escapeHtml(id)}">What else should it look at?</label>`
      + `<input id="live-more-${escapeHtml(id)}" class="live-ask-input" type="text" maxlength="300" autocomplete="off" data-steer-text value="${escapeHtml(drafts.get(id) ?? '')}">`
      + '<div class="live-actions"><button type="button" class="btn primary" data-steer-add>Add</button><button type="button" class="btn" data-steer-cancel>Cancel</button></div></div>';
  } else if (asking === 'skip' && !steer.write && !stage) {
    const sites = steerSites(live, steer);
    ask = '<div class="live-ask"><span>Skip which site? Its pages are not read, and any it read are left out.</span><div class="live-actions">'
      + (sites.length ? sites.map(site => `<button type="button" class="btn" data-steer-site="${escapeHtml(site)}">${escapeHtml(site)}</button>`).join('') : '<span class="live-note">No sites yet.</span>')
      + '<button type="button" class="btn" data-steer-cancel>Cancel</button></div></div>';
  } else if (asking === 'stop') {
    ask = '<div class="live-ask"><span>Stop it? No report is written; what it read stays in its card.</span>'
      + '<div class="live-actions"><button type="button" class="btn" data-steer-cancel>Keep going</button><button type="button" class="btn is-danger" data-steer-yes>Stop it</button></div></div>';
  }
  return `<div class="live-steer"><div class="live-actions">${actions}</div>${ask}</div>`;
}

/** The card on the page: under a running run's head, in Research and in Activity. */
export function liveHtml(live, { all = false, id = '', steer = NO_STEER } = {}) {
  const s = steer ?? NO_STEER;
  // A paper draft past its reading (board "Paper draft"): its outline to approve, or its sections.
  const stage = paperStage(live);
  if (stage) {
    const rest = stage === 'writing' && (s.writeAt ?? 0) > (s.outlineAt ?? 0);
    return `<div class="live-card"${id ? ` data-live-id="${escapeHtml(id)}"` : ''}>`
      + (s.stop ? '<p class="live-you">Stopping (you asked).</p>' : rest ? '<p class="live-you">Writing the rest now (you asked).</p>' : '')
      + (stage === 'waiting' ? (id ? outlineHtml(id, live) : `<p class="live-outline-title">${escapeHtml(live.outline.title)}</p>`) : sectionsHtml(live))
      + (id ? steerHtml(id, live, s) : '')
      + '</div>';
  }
  const { reading, done, counts, asked } = liveSummary(live, s);
  const shown = all ? done : done.slice(0, LIVE_SHOWN);
  return `<div class="live-card"${id ? ` data-live-id="${escapeHtml(id)}"` : ''}>`
    + (s.stop ? '<p class="live-you">Stopping (you asked).</p>' : s.write ? `<p class="live-you">${live?.kind === 'paper' ? 'Making the outline now' : 'Writing the report now'} (you asked).</p>` : '')
    + (reading && !s.stop ? `<p class="live-reading">Reading now: ${escapeHtml(reading)}</p>` : '')
    + shown.map(x => `<div class="live-src is-${sourceTone(x, s)}"><span class="live-dot" aria-hidden="true"></span><span>${escapeHtml(named(x))} ${x.own ? '<span class="live-yours">· yours</span> ' : ''}<span class="live-note">· ${escapeHtml(sourceNote(x, false, s))}</span>${confirmWords(x) ? ` <span class="live-${x.confirmed ? 'ok' : 'no'}">${confirmWords(x)}</span>` : ''}</span></div>`).join('')
    + (done.length > shown.length ? `<button type="button" class="link-btn live-more" data-live-more>+ ${done.length - shown.length} more</button>` : '')
    + (asked.length && !s.write && !s.stop ? `<p class="live-you">You asked it to also look at: ${escapeHtml(asked.join(' · '))}</p>` : '')
    + (done.length ? `<p class="live-counts">${escapeHtml(counts)}</p>` : '')
    + (id ? steerHtml(id, live, s) : '')
    + '</div>';
}

/** One note to the run (routes/research.mjs → researchJob.ts steerJob). */
export async function steerSend(id, action, text = '') {
  const params = new URLSearchParams({ id, action, ...(text ? { text } : {}) });
  const res = await fetch(`/api/research/steer?${params}`, { method: 'POST' });
  const answer = await res.json().catch(() => ({ ok: false }));
  if (!answer.ok) throw new Error(answer.error || 'The run could not be steered.');
}

/**
 * A click on a card's buttons or asks, wherever the card is: true when it was
 * one. redraw() draws the card again; refresh() fetches the run again once a
 * note was left; error(message) says what went wrong.
 */
export function steerClick(target, { redraw, refresh, error = () => {}, liveOf }) {
  const root = target.closest?.('[data-live-id]');
  if (!root) return false;
  const id = root.dataset.liveId;
  const send = (action, text) => steerSend(id, action, text).then(refresh, e => error(e.message));
  const open = target.closest('[data-steer]');
  if (open) {
    const how = open.dataset.steer;
    if (how === 'write') { steerAsking.delete(id); void send('write'); redraw(); return true; }
    steerAsking.set(id, steerAsking.get(id) === how ? null : how);
    redraw();
    if (how === 'more') root.ownerDocument?.querySelector?.(`[data-live-id="${CSS.escape(id)}"] [data-steer-text]`)?.focus();
    return true;
  }
  if (target.closest('[data-steer-cancel]')) { steerAsking.delete(id); redraw(); return true; }
  // A paper draft's outline (board "Paper draft"): moved, removed, added; "Write it" sends it as it stands.
  const live = liveOf?.(id);
  const up = target.closest('[data-outline-up]');
  if (up) { editOutline(id, live, { up: Number(up.dataset.outlineUp) }); redraw(); return true; }
  const x = target.closest('[data-outline-x]');
  if (x) { editOutline(id, live, { remove: Number(x.dataset.outlineX) }); redraw(); return true; }
  if (target.closest('[data-outline-add]')) { editOutline(id, live, { add: true }); redraw(); return true; }
  if (target.closest('[data-outline-write]')) {
    const outline = outlineDraft(id, live);
    outlineDrafts.delete(id);
    void send('outline', JSON.stringify(outline));
    redraw();
    return true;
  }
  if (target.closest('[data-steer-add]')) {
    const input = root.querySelector('[data-steer-text]');
    const text = input?.value.trim() ?? '';
    if (!text) { input?.focus(); return true; }
    steerAsking.delete(id);
    drafts.delete(id);
    void send('more', text);
    redraw();
    return true;
  }
  const site = target.closest('[data-steer-site]');
  if (site) { steerAsking.delete(id); void send('skip', site.dataset.steerSite); redraw(); return true; }
  if (target.closest('[data-steer-yes]')) { steerAsking.delete(id); void send('stop'); redraw(); return true; }
  return false;
}

/** Typing in "Also look at…": kept across redraws; Enter adds it. */
export function steerInput(event, ctx) {
  // A section's name or what it covers, typed over (board "Paper draft"): kept across redraws.
  const field = event.target.closest?.('[data-outline-title], [data-outline-covers]');
  if (field) {
    const id = field.closest('[data-live-id]')?.dataset.liveId;
    if (event.type === 'input' && id) {
      const i = Number(field.dataset.outlineTitle ?? field.dataset.outlineCovers);
      editOutline(id, ctx?.liveOf?.(id), field.dataset.outlineTitle !== undefined ? { title: [i, field.value] } : { covers: [i, field.value] });
    }
    return true;
  }
  const input = event.target.closest?.('[data-steer-text]');
  if (!input) return false;
  const id = input.closest('[data-live-id]')?.dataset.liveId;
  if (event.type === 'input' && id) drafts.set(id, input.value);
  if (event.type === 'keydown' && event.key === 'Enter' && !event.isComposing) {
    event.preventDefault();
    steerClick(input.closest('[data-live-id]').querySelector('[data-steer-add]'), ctx);
  }
  return true;
}

/** Draws again keeping the typing box's focus and caret, as the card is redrawn every few seconds. */
export function keepSteerFocus(container, redraw) {
  const active = container?.ownerDocument?.activeElement;
  // The "also look at" box, or a section's fields in a paper's outline.
  const which = active?.matches?.('[data-steer-text]') ? '[data-steer-text]'
    : active?.matches?.('[data-outline-title]') ? `[data-outline-title="${active.dataset.outlineTitle}"]`
      : active?.matches?.('[data-outline-covers]') ? `[data-outline-covers="${active.dataset.outlineCovers}"]` : '';
  const id = which ? active.closest('[data-live-id]')?.dataset.liveId : null;
  const at = id ? active.selectionStart : 0;
  redraw();
  if (!id) return;
  const box = container.querySelector(`[data-live-id="${CSS.escape(id)}"] ${which}`);
  box?.focus();
  box?.setSelectionRange?.(at, at);
}

/** The same card as the terminal's lines: { kind, text, note } ("src-strong"… colours the dot; "you" is what you asked). */
export function liveLines(live, steer = NO_STEER) {
  const s = steer ?? NO_STEER;
  // A paper draft past its reading (board "Paper draft").
  const stage = paperStage(live);
  if (stage === 'waiting') {
    return [
      ...(s.stop ? [{ kind: 'you', text: 'Stopping (you asked).' }] : [{ kind: 'you', text: 'The outline is ready for your OK: enter opens it.' }]),
      { kind: 'text', text: '' },
      { kind: 'text', text: live.outline.title },
      ...live.outline.sections.map((x, i) => ({ kind: 'text', text: `${i + 1} ${x.title}`, ...(x.covers ? { note: `· ${x.covers}` } : {}) })),
    ];
  }
  if (stage === 'writing') {
    const done = live.sections.filter(Boolean);
    const next = (live.outline?.sections ?? []).slice(done.length).map((x, k) => `${done.length + k + 1} ${x.title}`);
    return [
      ...(s.stop ? [{ kind: 'you', text: 'Stopping (you asked).' }] : (s.writeAt ?? 0) > (s.outlineAt ?? 0) ? [{ kind: 'you', text: 'Writing the rest now (you asked).' }] : []),
      { kind: 'text', text: '' },
      ...done.map(x => (x.state === 'writing'
        ? { kind: 'dim', text: `${x.n} ${x.title}`, note: '· writing now' }
        : { kind: 'src-strong', text: `${x.n} ${x.title}`, note: `· ${x.words ?? 0} words${x.cited ? ` · ${x.cited} paper${x.cited === 1 ? '' : 's'} cited` : ''}` })),
      { kind: 'dim', text: [...next, 'then the abstract and the citation check'].join(' · ') },
    ];
  }
  const { reading, done, counts, asked } = liveSummary(live, s);
  const shown = done.slice(0, LIVE_SHOWN);
  return [
    ...(s.stop ? [{ kind: 'you', text: 'Stopping (you asked).' }] : s.write ? [{ kind: 'you', text: 'Writing the report now (you asked).' }] : []),
    ...(reading && !s.stop ? [{ kind: 'dim', text: `Reading now: ${reading}` }] : []),
    { kind: 'text', text: '' },
    ...shown.map(x => ({ kind: `src-${sourceTone(x, s)}`, text: named(x), note: `· ${x.own ? 'yours · ' : ''}${sourceNote(x, true, s)}${confirmWords(x) ? ` · ${confirmWords(x)}` : ''}` })),
    ...(done.length > shown.length ? [{ kind: 'dim', text: `+ ${done.length - shown.length} more on the page (ctrl+o)` }] : []),
    ...(asked.length && !s.write && !s.stop ? [{ kind: 'you', text: `You asked it to also look at: ${asked.join(' · ')}` }] : []),
    ...(done.length ? [{ kind: 'text', text: '' }, { kind: 'dim', text: counts }] : []),
  ];
}
