// ─────────────────────────────────────────────────────────────────────────────
// Golaam-Web's Research runs: the Reach section's list, reports, and deleting them
// ─────────────────────────────────────────────────────────────────────────────
// Moved out of chat.js (One Road, step 4). A run is a detached job the CLI
// writes to disk (routes/research.mjs relays it), so it survives a model
// switch, a stop, or closing the tab; this draws the list and polls it while
// a run is in flight and the section is open.
//
// The page hands it activeSection (a getter: the page's current section) and
// gets back refreshResearch, and researchChoices for starting a run from the
// composer with the depth and engine chosen here.
//
// The start box (board "Research start box", S1a): the question, Quick or
// Proper with its cost said first, the search engine (S2a), Start. /research
// in the chat box starts the same run with the same choices (startQuery).
// ─────────────────────────────────────────────────────────────────────────────
import { prettyModelId } from './scheduled.mjs';
import { escapeHtml } from '../chat-format.mjs';
import { askAboutTwo } from './report-reader.mjs';
import { keepSteerFocus, liveHtml, liveStatus, steerClick, steerInput, STYLE_NAMES } from './research-live.mjs';

export { STYLE_NAMES };

// ── The library (board "After a research is done") ──

/** What a run made, to show only one kind. */
export const KIND_FILTERS = [
  { id: 'all', name: 'All' },
  { id: 'report', name: 'Reports' },
  { id: 'review', name: 'Literature reviews' },
  { id: 'paper', name: 'Paper drafts' },
];
/** An original's deeper runs, named on its card (board "After a research is done", A3a). */
export const deeperLine = job => (job?.deeper?.length ? `Deeper: ${job.deeper.map(d => d.section).join(' · ')}` : '');
export const byKind = (jobs, kind) => (kind === 'all' ? jobs : jobs.filter(j => (j.kind ?? 'report') === kind));
/** The line it was found in: escaped, each word asked for marked, in any case. */
export function hitHtml(snippet, q) {
  const words = String(q ?? '').toLowerCase().split(/\s+/).filter(Boolean);
  const text = String(snippet ?? '');
  const lower = text.toLowerCase();
  const marks = [];
  for (const w of words) for (let at = lower.indexOf(w); at >= 0; at = lower.indexOf(w, at + w.length)) marks.push([at, at + w.length]);
  marks.sort((a, b) => a[0] - b[0]);
  let out = '';
  let from = 0;
  for (const [a, b] of marks) {
    if (a < from) continue;
    out += `${escapeHtml(text.slice(from, a))}<mark>${escapeHtml(text.slice(a, b))}</mark>`;
    from = b;
  }
  return out + escapeHtml(text.slice(from));
}

/** Quick and Proper in words: the engine's two depths (src/commands/research/ResearchOrchestrator.ts DEPTH). */
export const DEPTHS = {
  quick: { name: 'Quick', cost: 'about 2–3 min · ~5 AI calls', does: 'it reads about 8 sources and writes a short report' },
  proper: { name: 'Proper', cost: 'about 5–10 min · ~20–30 AI calls', does: 'it reads 16–24 sources, judges each one and writes 1,500+ words' },
};
const depthOf = depth => (depth === 'proper' ? 'proper' : 'quick');

/** A literature review (board "Literature review"): always Proper, academic papers only, references in a style. */
export const REVIEW = { cost: 'about 10–15 min · ~25–35 AI calls', does: 'reads 16–24 academic papers, checks each one is real in two databases, and lists its references in the style picked' };
/** A paper draft (board "Paper draft"): a review's reading, then an outline for your OK, then section by section. */
export const PAPER = {
  cost: 'about 15–25 min, and your OK on the outline · ~35–50 AI calls',
  note: 'A paper draft reads 16–24 academic papers, checks each one, brings you an outline to approve, then writes it section by section with references in the style picked. Have results or data of your own? Add them under "My own links or files": the outline builds on them.',
};
export const STYLES = Object.keys(STYLE_NAMES);
/** The kinds that read academic papers only, always Proper, with references in a style. */
const ACADEMIC = ['review', 'paper'];
const kindOf = kind => (ACADEMIC.includes(kind) ? kind : 'report');
const styleOf = style => (STYLES.includes(style) ? style : 'apa');

/** "About 2–3 min · ~5 AI calls on Claude Opus 5.5": said before Start; their own sources counted (board "Research with your own sources"). */
export function costLine(depth, model, own = 0, kind = 'report') {
  const cost = kind === 'paper' ? PAPER.cost : kind === 'review' ? REVIEW.cost : DEPTHS[depthOf(depth)].cost;
  const line = cost[0].toUpperCase() + cost.slice(1);
  return [line, own ? ', +1 for each of yours' : '', model ? `${own ? ',' : ''} on ${model}` : ''].join('');
}

/** The other depth in a line, and that /research in the chat box starts the same run. */
export function depthNote(depth, kind = 'report') {
  if (kind === 'paper') return PAPER.note;
  if (kind === 'review') return `A literature review ${REVIEW.does}. /research in the chat box starts the same run with these choices.`;
  const other = DEPTHS[depthOf(depth) === 'quick' ? 'proper' : 'quick'];
  return `${other.name}: ${other.cost}; ${other.does}. /research in the chat box starts the same run with these choices.`;
}

/** The model a run will use (GET /api/research runsOn), in words. */
export function modelLabel(runsOn) {
  return runsOn?.model ? prettyModelId(runsOn.model) : '';
}

/**
 * The start request, the same from the box and from /research: an engine only when one is named.
 * A literature review is Proper and academic whatever the box held, and searches no web engine (board "Literature review").
 * @param {{ topic: string, depth?: string, engine?: string, links?: string[], files?: string[], lastYear?: boolean, academic?: boolean, place?: string, kind?: string, style?: string }} choices
 */
export function startQuery({ topic, depth, engine, links = [], files = [], lastYear = false, academic = false, place = '', kind = 'report', style = 'apa', provider = '', model = '' }) {
  const review = ACADEMIC.includes(kind);
  const params = new URLSearchParams({ topic: String(topic ?? '').trim(), depth: review ? 'proper' : depthOf(depth) });
  if (!review && (engine === 'serper' || engine === 'exa')) params.set('engine', engine);
  // The model picked on the page, as a pair: used while no model has been chatted with yet (runsOnFor).
  if (provider && model) { params.set('provider', provider); params.set('model', model); }
  // How it is narrowed (board "Narrow a research").
  if (lastYear) params.set('lastYear', '1');
  if (academic || review) params.set('academic', '1');
  if (String(place ?? '').trim()) params.set('place', String(place).trim());
  if (review) { params.set('kind', kind); params.set('style', styleOf(style)); }
  // Their own (board "Research with your own sources"): links, and the files the page uploaded.
  for (const link of links) params.append('link', link);
  for (const file of files) params.append('file', file);
  return params.toString();
}

/** The links typed in the box: http(s) ones, one a line. */
export function ownLinks(text) {
  return String(text ?? '').split(/\s+/).map(s => s.trim()).filter(s => /^https?:\/\/\S+$/i.test(s));
}

/**
 * Draws the Reach section's research runs.
 * @param {{ activeSection: () => string }} page
 */
// currentSelection(): the provider and model picked on the page; a run uses them while no model has
// been chatted with yet (routes/last-model.mjs runsOnFor), so the cost line names them then too.
export function createResearch({ activeSection, reportReader, onAsk = () => {}, currentSelection = () => ({}) }) {
  // The report open in its card (board "Report in its card"): kept across the list's redraws.
  let openDir = null;
  let openMd = '';
  let lastJobs = [];
  // Running runs whose live card shows every source ("+ N more" pressed), kept across redraws.
  const liveOpen = new Set();
  // ---------- research (reach section) ----------
  //
  // A run is a detached job, so unlike /research in the terminal it survives a
  // model switch, a Stop, and this tab closing. Everything here READS the job
  // folder through the server; nothing decides a run's state client-side.

  const $researchJobs = document.getElementById('research-jobs');
  // The library (board "After a research is done"): search inside, by kind, two ticked to compare.
  const $search = document.getElementById('research-search');
  const $kindFilters = [...document.querySelectorAll('#research-kinds [data-kind-filter]')];
  const $compare = document.getElementById('research-compare');
  const $askTwo = document.getElementById('research-ask-two');
  let kindFilter = 'all';
  let searchQ = '';
  /** What the search found (each a run, with the line it was found in); null when nothing is searched. */
  let searchMatches = null;
  /** The runs ticked to compare, by folder: two at most. */
  const picked = new Map();
  const $researchClear = document.getElementById('research-clear');
  const $researchTopic = document.getElementById('research-topic');
  const $researchStart = document.getElementById('research-start');
  const $researchCost = document.getElementById('research-cost');
  const $researchEngine = document.getElementById('research-engine');
  const $researchHint = document.getElementById('research-hint');
  const $depthButtons = [...document.querySelectorAll('#research-depth [data-depth]')];
  // A report or a literature review, and a review's reference style (board "Literature review").
  const $kindButtons = [...document.querySelectorAll('#research-kind [data-kind]')];
  const $enginePick = document.getElementById('research-engine-pick');
  const $stylePick = document.getElementById('research-style-pick');
  const $style = document.getElementById('research-style');
  // Their own sources (board "Research with your own sources").
  const $ownToggle = document.getElementById('research-own-toggle');
  const $ownArea = document.getElementById('research-own');
  const $ownLinks = document.getElementById('research-own-links');
  const $ownPick = document.getElementById('research-own-pick');
  const $ownInput = document.getElementById('research-own-input');
  const $ownFiles = document.getElementById('research-own-files');
  /** Files uploaded for the next run: { name, path } (the page's /api/upload, as chat attachments are). */
  let ownFiles = [];

  // Remembered across reloads, the way Odysseus persists its research settings.
  const RESEARCH_PREFS = 'golaamResearchPrefs';
  let depth = 'quick';
  let kind = 'report';
  // How the next run is narrowed (board "Narrow a research"): the last year and academic remembered (N2a), the place asked each time.
  const narrow = { lastYear: false, academic: false, place: '' };
  const $narrowChips = [...document.querySelectorAll('#research-narrow [data-narrow]')];
  const $placeBox = document.getElementById('research-place-box');
  const $place = document.getElementById('research-place');
  /** The model a new run will use, as the list last said (GET /api/research runsOn). */
  let runsOn = null;

  function loadResearchPrefs() {
    try {
      const saved = JSON.parse(localStorage.getItem(RESEARCH_PREFS) ?? '{}');
      depth = depthOf(saved.depth);
      kind = kindOf(saved.kind);
      if ($style) $style.value = styleOf(saved.style);
      narrow.lastYear = saved.lastYear === true;
      narrow.academic = saved.academic === true;
      if (saved.engine && $researchEngine) $researchEngine.value = saved.engine;
    } catch {
      /* a corrupt entry just means the defaults */
    }
    drawStartBox();
  }

  function saveResearchPrefs() {
    try {
      localStorage.setItem(RESEARCH_PREFS, JSON.stringify({ depth, kind, style: $style?.value, engine: $researchEngine?.value, lastYear: narrow.lastYear, academic: narrow.academic }));
    } catch {
      /* private mode, or a full quota — the choices still work this session */
    }
    drawStartBox();
  }

  /** Quick or Proper picked, its cost on the model the run will use, the other in a line. */
  function drawStartBox() {
    // A literature review locks what it needs: Proper (Quick greyed) and academic (its chip on, dashed).
    const review = ACADEMIC.includes(kind);
    for (const b of $kindButtons) b.setAttribute('aria-checked', String(b.dataset.kind === kind));
    for (const b of $depthButtons) {
      b.setAttribute('aria-checked', String(b.dataset.depth === (review ? 'proper' : depth)));
      b.disabled = review && b.dataset.depth === 'quick';
    }
    if ($enginePick) $enginePick.hidden = review;
    if ($stylePick) $stylePick.hidden = !review;
    if ($researchCost) $researchCost.textContent = costLine(depth, modelLabel(runsOn) || modelLabel(currentSelection()), ownLinks($ownLinks?.value).length + ownFiles.length, kind);
    if ($researchHint) $researchHint.textContent = depthNote(depth, kind);
    for (const chip of $narrowChips) {
      const how = chip.dataset.narrow;
      const locked = review && how === 'academic';
      const on = how === 'place' ? Boolean(narrow.place) : narrow[how] || locked;
      chip.classList.toggle('is-locked', locked);
      chip.setAttribute('aria-disabled', String(locked));
      chip.classList.toggle('is-on', Boolean(on));
      chip.setAttribute('aria-pressed', String(Boolean(on)));
      const words = { lastYear: 'Only the last year', academic: 'Academic sources only', place: 'A language or country' }[how];
      chip.textContent = how === 'place' && narrow.place ? `✓ ${narrow.place}` : `${on ? '✓' : '+'} ${words}`;
    }
  }
  // A chip turns its filter on or off; the place opens a small box, and its chip turns it off again.
  for (const chip of $narrowChips) {
    chip.addEventListener('click', () => {
      const how = chip.dataset.narrow;
      if (ACADEMIC.includes(kind) && how === 'academic') return;
      if (how === 'place') {
        if (narrow.place) { narrow.place = ''; if ($place) $place.value = ''; if ($placeBox) $placeBox.hidden = true; }
        else if ($placeBox) { $placeBox.hidden = !$placeBox.hidden; if (!$placeBox.hidden) $place?.focus(); }
      } else {
        narrow[how] = !narrow[how];
      }
      saveResearchPrefs();
    });
  }
  $place?.addEventListener('input', () => { narrow.place = $place.value.trim().slice(0, 80); drawStartBox(); });
  $place?.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); if ($placeBox) $placeBox.hidden = true; drawStartBox(); } });

  for (const b of $depthButtons) {
    b.addEventListener('click', () => { if (ACADEMIC.includes(kind)) return; depth = depthOf(b.dataset.depth); saveResearchPrefs(); });
  }
  for (const b of $kindButtons) {
    b.addEventListener('click', () => { kind = kindOf(b.dataset.kind); saveResearchPrefs(); });
  }
  $researchEngine?.addEventListener('change', saveResearchPrefs);
  $style?.addEventListener('change', saveResearchPrefs);
  loadResearchPrefs();

  /** The depth and engine chosen here, for a run started from the composer. */
  function researchChoices() {
    const { provider = '', model = '' } = currentSelection() ?? {};
    return { depth, engine: $researchEngine?.value, ...narrow, kind, style: $style?.value, provider, model };
  }

  // ---------- their own links and files ----------

  function drawOwn() {
    if ($ownToggle) $ownToggle.textContent = $ownArea?.hidden ? '+ My own links or files' : '− My own links or files';
    if ($ownToggle) $ownToggle.setAttribute('aria-expanded', String(!$ownArea?.hidden));
    if ($ownFiles) {
      $ownFiles.textContent = '';
      ownFiles.forEach((f, i) => {
        const chip = document.createElement('span');
        chip.className = 'research-own-chip';
        chip.textContent = f.name;
        const x = document.createElement('button');
        x.type = 'button';
        x.className = 'research-own-x';
        x.setAttribute('aria-label', `Remove ${f.name}`);
        x.textContent = '×';
        x.addEventListener('click', () => { ownFiles.splice(i, 1); drawOwn(); drawStartBox(); });
        chip.append(x);
        $ownFiles.append(chip);
      });
    }
  }
  $ownToggle?.addEventListener('click', () => { if ($ownArea) $ownArea.hidden = !$ownArea.hidden; drawOwn(); if (!$ownArea?.hidden) $ownLinks?.focus(); });
  $ownLinks?.addEventListener('input', drawStartBox);
  $ownPick?.addEventListener('click', () => $ownInput?.click());
  $ownInput?.addEventListener('change', async () => {
    if (!$ownInput.files?.length) return;
    const fd = new FormData();
    for (const f of $ownInput.files) fd.append('file', f, f.name);
    $ownInput.value = '';
    try {
      const res = await fetch('/api/upload', { method: 'POST', body: fd });
      const data = await res.json();
      for (const f of data.files ?? []) if (!ownFiles.some(o => o.path === f.path)) ownFiles.push({ name: f.name, path: f.path });
    } catch {
      /* nothing added; the button stays to try again */
    }
    drawOwn();
    drawStartBox();
  });
  drawOwn();

  /** Start: the question typed here, with the choices above and their own sources; the list shows it at once. */
  async function startHere() {
    const topic = $researchTopic?.value.trim() ?? '';
    if (!topic) { $researchTopic?.focus(); return; }
    if ($researchStart) $researchStart.disabled = true;
    try {
      const own = { links: ownLinks($ownLinks?.value), files: ownFiles.map(f => f.path) };
      const res = await fetch(`/api/research/start?${startQuery({ topic, ...researchChoices(), ...own })}`, { method: 'POST' });
      if (res.ok && $researchTopic) $researchTopic.value = '';
      // Their sources go with that run; the next one starts empty.
      if (res.ok) {
        if ($ownLinks) $ownLinks.value = '';
        ownFiles = [];
        narrow.place = '';
        if ($place) $place.value = '';
        if ($placeBox) $placeBox.hidden = true;
        if ($ownArea) $ownArea.hidden = true;
        drawOwn();
        drawStartBox();
      }
      refreshResearch();
    } catch {
      /* the question stays in the box, to start again */
    } finally {
      if ($researchStart) $researchStart.disabled = false;
    }
  }
  $researchStart?.addEventListener('click', startHere);
  $researchTopic?.addEventListener('keydown', e => {
    if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); startHere(); }
  });

  const RESEARCH_POLL_MS = 4000;
  let researchTimer = null;

  function drawResearch(all) {
    if (!$researchJobs) return;
    lastJobs = all;
    for (const b of $kindFilters) {
      b.classList.toggle('is-on', b.dataset.kindFilter === kindFilter);
      b.setAttribute('aria-pressed', String(b.dataset.kindFilter === kindFilter));
    }
    if ($compare) $compare.hidden = picked.size !== 2;
    // A search shows what it found (older runs too); either way, only the kind picked.
    const jobs = byKind(searchMatches ?? all, kindFilter);
    if (searchMatches && !jobs.length) {
      $researchJobs.innerHTML = '<p class="section-empty">No report has those words.</p>';
      return;
    }
    if (!jobs.length) {
      $researchJobs.innerHTML =
        '<p class="section-empty">No runs yet. A topic above starts one — it '
        + 'keeps going if you switch model, hit stop, or close this tab.</p>';
      return;
    }

    if ($researchClear) $researchClear.hidden = jobs.length === 0;

    $researchJobs.textContent = '';
    for (const job of jobs) {
      if (job.status === 'done' && job.dir === openDir && openMd) {
        const open = document.createElement('div');
        open.className = 'render-card report-open';
        $researchJobs.append(open);
        reportReader.mount(open, job, openMd, () => { openDir = null; openMd = ''; drawResearch(lastJobs); });
        continue;
      }
      const card = document.createElement('div');
      card.className = 'render-card';

      const head = document.createElement('div');
      head.className = 'render-card-head';
      const name = document.createElement('span');
      name.className = 'render-name';
      name.textContent = job.topic || job.id;
      name.title = job.dir;
      const state = document.createElement('span');
      // A paper draft waiting for its outline (board "Paper draft"): said in gold, as it waits for you.
      state.className = `render-state ${job.status}${job.live?.waiting ? ' is-waiting' : ''}`;
      state.textContent = job.status === 'done' ? 'ready'
        : job.status === 'failed' ? 'failed'
        : job.status === 'stopped' ? 'stopped'
          : job.live ? liveStatus(job.live) : 'researching';
      // Two ticked to compare (board "After a research is done").
      if (job.status === 'done' && job.report) {
        const box = document.createElement('input');
        box.type = 'checkbox';
        box.className = 'research-pick';
        box.setAttribute('aria-label', `Compare: ${job.topic || job.id}`);
        box.checked = picked.has(job.dir);
        box.disabled = !box.checked && picked.size >= 2;
        box.addEventListener('change', () => {
          if (box.checked) picked.set(job.dir, job);
          else picked.delete(job.dir);
          drawResearch(lastJobs);
        });
        head.append(box);
      }
      head.append(name, state);
      card.append(head);
      if (deeperLine(job)) {
        const deeper = document.createElement('p');
        deeper.className = 'research-deeper';
        deeper.textContent = deeperLine(job);
        card.append(deeper);
      }
      if (job.snippet) {
        const hit = document.createElement('p');
        hit.className = 'research-hit';
        hit.innerHTML = hitHtml(job.snippet, searchQ);
        card.append(hit);
      }

      // The last stage line the run wrote — "reading 7 of 20" rather than a
      // spinner that says nothing about how far along it is.
      // Its live card (board "Research live card"): what it reads now, each source as it was judged.
      if (job.status === 'running' && job.live) {
        const live = document.createElement('div');
        // Its buttons too (board "Steer a research run"); clicks and typing are heard on the list (below).
        live.innerHTML = liveHtml(job.live, { all: liveOpen.has(job.dir), id: job.id, steer: job.steer });
        live.querySelector('[data-live-more]')?.addEventListener('click', () => { liveOpen.add(job.dir); drawResearch(lastJobs); });
        card.append(live);
      } else if (job.status === 'running' && job.stage) {
        const stage = document.createElement('p');
        stage.className = 'research-stage';
        stage.textContent = job.stage;
        card.append(stage);
      }

      // Buttons share one flex row. As plain siblings in a block they rendered
      // as "Read reportDelete" — no gap, no separation, two different actions
      // reading as one word. A row with a gap is the fix, and `justify-content`
      // keeps Delete away from the primary action rather than beside it.
      const actions = document.createElement('div');
      actions.className = 'card-actions';
      if (job.status === 'done') {
        const open = document.createElement('button');
        open.type = 'button';
        open.className = 'btn ghost';
        open.textContent = 'Read it';
        // In its own card, drawn to be read (board "Report in its card"; sections/report-reader.mjs).
        open.addEventListener('click', async () => {
          open.disabled = true;
          try {
            const res = await fetch(`/api/research/report?dir=${encodeURIComponent(job.dir)}`);
            if (res.ok) {
              openDir = job.dir;
              openMd = await res.text();
              drawResearch(lastJobs);
              $researchJobs.querySelector('.report-open')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
            }
          } catch {
            /* the button stays usable so it can be retried */
          } finally {
            open.disabled = false;
          }
        });
        actions.append(open);
      }

      // Per-run delete. Unlike Studio's "Clear list" — which forgets an index
      // and leaves every video on disk — this removes the report itself, so it
      // says "Delete" and asks first. Research runs have no index to reset:
      // they are found by scanning, so forgetting one means removing it.
      if (job.status !== 'running' && job.dir) {
        const del = document.createElement('button');
        del.type = 'button';
        del.className = 'link-btn danger';
        del.textContent = 'Delete';
        del.title = 'Deletes this run and its report from disk';
        del.addEventListener('click', async () => {
          if (!confirm(`Delete this run and its report?\n\n${job.topic ?? job.id}\n\n`
                       + 'The folder is removed from disk. This cannot be undone.')) return;
          del.disabled = true;
          try {
            await fetch(`/api/research/delete?dir=${encodeURIComponent(job.dir)}`,
                        { method: 'POST' });
            refreshResearch();
          } catch {
            del.disabled = false;
          }
        });
        actions.append(del);
      }

      if (job.status === 'failed' && job.error) {
        const err = document.createElement('pre');
        err.className = 'render-error';
        err.textContent = job.error;
        card.append(err);
      }
      // The row only earns its space if it holds something.
      if (actions.childElementCount) card.append(actions);
      $researchJobs.append(card);
    }
  }

  async function refreshResearch() {
    try {
      const res = await fetch('/api/research');
      const { jobs, runsOn: model } = await res.json();
      runsOn = model ?? null;
      drawStartBox();
      // Every few seconds while a run runs: the "Also look at…" box keeps its words and focus.
      keepSteerFocus($researchJobs, () => drawResearch(jobs ?? []));
      clearTimeout(researchTimer);
      // Poll only while a run is in flight, and only while this section is the
      // one being looked at — a finished list does not change on its own.
      if ((jobs ?? []).some(j => j.status === 'running') && activeSection() === 'reach') {
        researchTimer = setTimeout(refreshResearch, RESEARCH_POLL_MS);
      }
    } catch {
      // Keep the last known list rather than replacing it with an error.
    }
  }

  // ── The library's controls ──
  let searchTimer = null;
  $search?.addEventListener('input', () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(async () => {
      searchQ = $search.value.trim();
      if (!searchQ) {
        searchMatches = null;
        drawResearch(lastJobs);
        return;
      }
      try {
        const answer = await (await fetch(`/api/research/search?q=${encodeURIComponent(searchQ)}`)).json();
        if (searchQ === $search.value.trim()) searchMatches = answer.matches ?? [];
      } catch {
        searchMatches = [];
      }
      drawResearch(lastJobs);
    }, 250);
  });
  for (const b of $kindFilters) b.addEventListener('click', () => { kindFilter = b.dataset.kindFilter; drawResearch(lastJobs); });
  $askTwo?.addEventListener('click', () => {
    const [a, b] = [...picked.values()];
    if (a && b) onAsk(askAboutTwo(a, b));
  });

  // Steering a running run, from its card (board "Steer a research run").
  const steering = {
    redraw: () => keepSteerFocus($researchJobs, () => drawResearch(lastJobs)),
    refresh: () => refreshResearch(),
    error: message => console.warn(message),
    // A paper draft's outline is edited against the run's own (board "Paper draft").
    liveOf: id => lastJobs.find(j => j.id === id)?.live,
  };
  $researchJobs?.addEventListener('click', event => steerClick(event.target, steering));
  $researchJobs?.addEventListener('input', event => steerInput(event, steering));
  $researchJobs?.addEventListener('keydown', event => steerInput(event, steering));

  $researchClear?.addEventListener('click', async () => {
    // Names the count, because "delete all" means nothing without a number —
    // and this one really does remove folders, unlike Studio's list reset.
    const n = $researchJobs?.querySelectorAll('.render-card').length ?? 0;
    if (!confirm(`Delete ${n} research run${n === 1 ? '' : 's'} and their reports?

  `
                 + 'The folders are removed from disk. This cannot be undone.')) return;
    $researchClear.disabled = true;
    try {
      await fetch('/api/research/delete?all=1', { method: 'POST' });
      refreshResearch();
    } catch {
      /* leave the list as it was */
    } finally {
      $researchClear.disabled = false;
    }
  });

  return { refreshResearch, researchChoices };
}
