// ─────────────────────────────────────────────────────────────────────────────
// The Edit room: a recording, edited by its words (decisions/0004, slice 4d)
// ─────────────────────────────────────────────────────────────────────────────
// Board 3's "NEW · The Edit room" (approved 2026-11-19; the user, 2026-11-20:
// build it as drawn). A page of Studio's: the player on the left with its
// captions, THE CUT strip, what is done, and the shorts Golaam found; the words
// on the right, searched, struck, picked. The chat's own box sits in the
// words' column ("Or tell Golaam…"): sending from here keeps you here, and
// Golaam's answer shows as a line above the box (chat.js onTurn).
//
// One road, nothing new underneath:
// - the words are Listen's (GET /api/studio/projects/<id>/words);
// - what an edit keeps is the engine's own sum (POST …/plan, wordEdit.ts
//   editSummary), asked as you strike;
// - Export and "Make a short from here" are the chat tool's own work
//   (POST …/cut, …/clips): a new file each time, the original untouched;
// - an edit opens with the words it cut struck, a clip with its words picked
//   (the project's detail: cuts, range, why, fromRel);
// - a short opens Made's own dialog; asking Golaam puts words in the box.
// Not here until they work (board 3, the user's OK): moving a part, reframing
// that follows the subject, translate and dub, DaVinci, finding by what is shown.
// ─────────────────────────────────────────────────────────────────────────────

import { escapeHtml } from '../chat-format.mjs';
import { clockOf } from './gallery.mjs';

const MAX_PAUSE = 0.7;          // the engine's DEFAULT_PAUSES.maxPause: longer silences are shortened
const CAPTIONS = ['file', 'burn', 'none'];
const CAPTION_WORDS = { file: 'captions, as a file', burn: 'captions, in the video', none: 'no captions' };
const SHAPES = [['tall', 'Tall 9:16'], ['portrait', 'Portrait 4:5'], ['square', 'Square'], ['wide', 'Wide 16:9']];
const ENGINE_WORDS = { local: 'Whisper, on this computer · nothing uploaded', cloudflare: "Cloudflare's Whisper", groq: "Groq's Whisper" };

// ---------- pure parts (tested in edit-room.test.mjs) ----------

/** Word numbers cut, as a set (an edit's cuts, written either way round). */
export function struckFromCuts(cuts, count) {
  const struck = new Set();
  for (const cut of cuts ?? []) {
    const a = Math.max(0, Math.min(cut.from, cut.to));
    const b = Math.min(count - 1, Math.max(cut.from, cut.to));
    for (let i = a; i <= b; i++) struck.add(i);
  }
  return struck;
}

/** The struck words as the engine wants them: runs of word numbers, in order. */
export function cutsFromStruck(struck) {
  const sorted = [...struck].sort((a, b) => a - b);
  const cuts = [];
  for (const i of sorted) {
    const last = cuts.at(-1);
    if (last && i === last.to + 1) last.to = i;
    else cuts.push({ from: i, to: i });
  }
  return cuts;
}

/**
 * The words in lines, as board 3 shows them: a line per sentence (Listen's
 * segments; a word marked `last` ends one too), its time first; a silence
 * longer than the engine keeps sits between lines, "[ 4.2 s of silence ]".
 */
export function transcriptLines(words, segments = [], { maxPause = MAX_PAUSE, longest = 40 } = {}) {
  const ends = (segments ?? []).map(s => s.end);
  const lines = [];
  let line = null;
  words.forEach((word, i) => {
    const before = i > 0 ? word.start - words[i - 1].end : word.start;
    if (before > maxPause) { line = null; lines.push({ kind: 'pause', seconds: Math.round((before + 1e-9) * 10) / 10, at: word.start }); }
    if (!line) { line = { kind: 'line', time: word.start, words: [] }; lines.push(line); }
    line.words.push(i);
    const sentenceEnds = word.last || ends.some(end => Math.abs(end - word.end) < 0.02);
    if (sentenceEnds || line.words.length >= longest) line = null;
  });
  return lines;
}

/** "4.2 s", "2 m 14 s", "1 h 3 m": a length said plainly. */
export function lengthWords(seconds) {
  const s = Math.max(0, Number(seconds) || 0);
  if (s < 10) return `${Math.round(s * 10) / 10} s`;
  if (s < 60) return `${Math.round(s)} s`;
  const whole = Math.round(s);
  if (whole < 3600) return `${Math.floor(whole / 60)} m${whole % 60 ? ` ${whole % 60} s` : ''}`;
  const m = Math.round((whole % 3600) / 60);
  return `${Math.floor(whole / 3600)} h${m ? ` ${m} m` : ''}`;
}

/**
 * Where a phrase is said: every place the words, read as spoken, contain it.
 * Language-free: a word's own text carries its spacing (Listen keeps it), so a
 * sentence in Japanese reads unspaced and one in English spaced, as said.
 */
export function findMoments(words, query) {
  const fold = s => String(s ?? '').toLocaleLowerCase().replace(/\s+/g, ' ');
  const q = fold(query).trim();
  if (!q) return [];
  let text = '';
  const startOf = [];
  words.forEach((w, i) => { startOf.push(text.length); text += fold(w.text); });
  const found = [];
  let from = 0;
  for (;;) {
    const at = text.indexOf(q, from);
    if (at < 0) break;
    let first = startOf.findIndex((start, i) => start <= at && (startOf[i + 1] ?? Infinity) > at);
    let last = first;
    while (last + 1 < words.length && startOf[last + 1] < at + q.length) last++;
    // A leading space belongs to the word it starts.
    if (first < 0) first = 0;
    found.push({ from: first, to: last, at: words[first].start });
    from = at + q.length;
  }
  return found;
}

/** The word being said at a moment (or the last one before it). */
export function wordAt(words, t) {
  let lo = 0, hi = words.length - 1, best = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (words[mid].start <= t) { best = mid; lo = mid + 1; } else hi = mid - 1;
  }
  return best;
}

/** Playing as edited: inside a kept stretch, go on (null); in a cut, jump to the next kept start (or the end). */
export function nextKept(t, keeps) {
  for (const [a, b] of keeps ?? []) {
    if (t >= a && t < b) return null;
    if (a > t) return a;
  }
  return Infinity;
}

/** The caption on the picture: the sentence being said, without its struck words. */
export function captionAt(words, lines, t, struck) {
  const at = wordAt(words, t);
  if (at < 0) return '';
  const line = lines.find(l => l.kind === 'line' && l.words.includes(at));
  if (!line) return '';
  const last = words[line.words.at(-1)];
  if (t > last.end + 1) return '';
  return line.words.filter(i => !struck.has(i)).map(i => words[i].text).join('').trim();
}

/** THE CUT strip: the recording from end to end, kept stretches and cut ones, in order. */
export function stripParts(duration, keeps) {
  const parts = [];
  let t = 0;
  for (const [a, b] of keeps ?? []) {
    if (a > t + 0.01) parts.push({ kept: false, from: t, to: a });
    parts.push({ kept: true, from: a, to: b });
    t = b;
  }
  if (duration > t + 0.01) parts.push({ kept: false, from: t, to: duration });
  return parts.map(p => ({ ...p, share: duration > 0 ? (p.to - p.from) / duration : 0 }));
}

/** What is done, board 3's chips: only what is true now. */
export function doneChips(plan, { clean = false, captions = 'file' } = {}) {
  const chips = [];
  if (plan?.cutWords) chips.push({ done: true, text: `${plan.cutWords} word${plan.cutWords === 1 ? '' : 's'} cut` });
  if (plan?.silenceSeconds >= 0.5) chips.push({ done: true, text: `${lengthWords(plan.silenceSeconds)} of silence cut` });
  chips.push({ done: captions !== 'none', text: CAPTION_WORDS[captions], act: 'captions' });
  chips.push({ done: clean, text: clean ? 'the sound cleaned' : 'Clean the sound', act: 'clean' });
  return chips;
}

/** The next captions choice when its chip is pressed. */
export const nextCaptions = now => CAPTIONS[(CAPTIONS.indexOf(now) + 1) % CAPTIONS.length];

/** This recording's edits and clips, from the project's detail (newest first). */
export function madeFrom(media, rel) {
  const of = kind => (media ?? []).filter(m => m.kind === kind && m.fromRel === rel).sort((a, b) => (b.mtime ?? 0) - (a.mtime ?? 0));
  return { edits: of('edit'), clips: of('clip') };
}

/** A short's title when you make it yourself: its first words. */
export function shortTitle(words, from, to) {
  const said = words.slice(from, Math.min(to, from + 7) + 1).map(w => w.text).join('').trim().replace(/[\s,.;:!?、。]+$/u, '');
  return to - from > 7 ? `${said}…` : said;
}

/**
 * The note a message sent from the room starts with, so Golaam knows which
 * recording "it" is (found live: asked from the room, the model did not know).
 * Shown in the chat as sent: nothing is hidden from the person.
 */
export function roomNote({ rel, startedFrom, struck }) {
  return `[Edit room · ${[
    rel,
    startedFrom ? `from ${startedFrom}` : '',
    struck ? `${struck} word${struck === 1 ? '' : 's'} struck, not exported` : '',
  ].filter(Boolean).join(' · ')}]`;
}

// ---------- the room ----------

/**
 * @param {{ token: string, gallery: any, putInBox: (t: string) => void,
 *   openFolderChat: (folder: string, name?: string, how?: { stay?: boolean }) => Promise<void>,
 *   showChat: () => void, onClose: () => void, changed?: () => void,
 *   onTurn: (fn: (kind: string, data?: any) => void) => void, addError?: (m: string) => void }} options
 */
export function createEditRoom({ token: TOKEN, gallery, putInBox, openFolderChat, showChat, onClose, changed = () => {}, onTurn, addError }) {
  const $room = document.getElementById('studio-edit');
  if (!$room) return { open: async () => {}, close() {}, isOpen: () => false, shown() {} };
  const src = path => `/api/video?path=${encodeURIComponent(path)}&token=${encodeURIComponent(TOKEN)}`;
  const getJson = url => fetch(url).then(r => r.json());
  const post = (url, body) => fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then(r => r.json());

  const s = {
    open: false, project: null, rel: '', path: '', transcript: null, lines: [], struck: new Set(), history: [],
    pick: null, anchor: null, plan: null, clean: false, captions: 'file', media: [], made: [], query: '', found: [],
    startedFrom: '', asEdited: true, now: -1, turnStart: 0, busy: false, shapes: false,
  };
  let spans = [];
  let planTimer = 0;

  $room.innerHTML = `
    <div class="edit-head">
      <div class="edit-head-left"><button type="button" class="link-btn" data-er="back"></button><strong class="edit-title">Edit</strong><span class="chip edit-pill" data-er="pill"></span></div>
      <div class="edit-head-acts"><button type="button" class="btn ghost" data-er="undo">Undo</button><button type="button" class="btn primary" data-er="export">Export</button></div>
    </div>
    <div class="edit-body">
      <div class="edit-left">
        <div class="edit-player"><video preload="metadata" controls playsinline></video><p class="edit-caption" data-er="caption" hidden></p></div>
        <div class="edit-cut">
          <div class="edit-row"><span class="studio-kind">The cut</span><span class="studio-dim studio-small">grey: cut · orange: where you are · <label class="edit-as-edited"><input type="checkbox" data-er="as-edited" checked> play it as edited</label></span></div>
          <div class="edit-strip" data-er="strip" role="slider" aria-label="The recording, kept and cut" tabindex="0"></div>
        </div>
        <div class="chip-row edit-chips" data-er="chips"></div>
        <div class="edit-made" data-er="made-line" hidden></div>
        <div class="edit-shorts-head edit-row"><span class="studio-kind">Shorts Golaam found</span><span class="studio-dim studio-small">Picked by what holds people; you decide</span></div>
        <div class="edit-shorts" data-er="shorts"></div>
      </div>
      <div class="edit-right">
        <label class="edit-find"><svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="11" cy="11" r="6"/><path d="M16 16l4 4"/></svg><input type="search" data-er="find" placeholder="Find a moment by what is said" aria-label="Find a moment by what is said" autocomplete="off"></label>
        <p class="studio-dim studio-small edit-found" data-er="found" hidden></p>
        <div class="edit-row"><span class="studio-kind">What you said · edit the words to edit the video</span></div>
        <div class="edit-words" data-er="words" tabindex="0" aria-label="The words; strike a word to cut it"></div>
        <p class="studio-dim studio-small edit-heard" data-er="heard"></p>
        <div class="edit-pick" data-er="pick" hidden></div>
        <div class="edit-reply" data-er="reply" hidden></div>
      </div>
    </div>`;
  const el = name => $room.querySelector(`[data-er="${name}"]`);
  const $video = $room.querySelector('video');
  const $words = el('words');

  // ---------- opening ----------

  /**
   * Open a recording of a project. `itemPath`: an edit (its cuts struck) or a
   * clip (its words picked) of that recording.
   */
  async function open({ project, projectId, rel, itemPath }) {
    if (!project && projectId) {
      const list = await getJson('/api/studio/projects').catch(() => null);
      project = (list?.projects ?? []).find(p => p.id === projectId) ?? null;
    }
    if (!project) { addError?.('That project is not in Studio any more.'); return; }
    // The box below works in the project's chat, so asking Golaam edits here.
    await openFolderChat(project.path, project.name, { stay: true });
    const detail = await getJson(`/api/studio/projects/${encodeURIComponent(project.id)}`).catch(() => null);
    const media = detail?.project?.media ?? [];
    const item = itemPath ? media.find(m => m.path === itemPath) : null;
    const recording = item?.fromRel ?? rel;
    Object.assign(s, { open: true, project, rel: recording, media, struck: new Set(), history: [], pick: null, anchor: null, plan: null, query: '', found: [], startedFrom: '', clean: false, captions: 'file', now: -1 });
    s.path = media.find(m => m.rel === recording)?.path ?? '';
    el('find').value = '';
    const words = await getJson(`/api/studio/projects/${encodeURIComponent(project.id)}/words?file=${encodeURIComponent(recording)}`).catch(() => null);
    s.transcript = words?.ok ? words : null;
    if (s.transcript && item?.kind === 'edit') {
      s.struck = struckFromCuts(item.cuts, s.transcript.words.length);
      s.startedFrom = item.name.replace(/\.[^.]+$/, '');
      if (item.sound === 'cleaned') s.clean = true;
    }
    if (s.transcript && item?.kind === 'clip' && item.range) s.pick = { a: item.range.from, b: item.range.to };
    $video.src = s.path ? src(s.path) : '';
    await refreshMade();
    drawAll(words?.error);
    shown(true);
    if (s.pick) spans[s.pick.a]?.scrollIntoView({ block: 'center' });
    askPlan();
  }

  function close() {
    s.open = false;
    $video.pause();
    shown(false);
    onClose();
  }

  /** The room on screen or not (Studio shows it; chat.js moves the box into the words' column). */
  function shown(on) {
    $room.hidden = !(on && s.open);
    changed();
  }

  async function refreshMade() {
    const [detail, made] = await Promise.all([
      getJson(`/api/studio/projects/${encodeURIComponent(s.project.id)}`).catch(() => null),
      getJson('/api/gallery?limit=500').catch(() => null),
    ]);
    if (detail?.project) s.media = detail.project.media;
    s.made = made?.items ?? [];
  }

  // ---------- drawing ----------

  function drawAll(error) {
    el('back').textContent = `‹ ${s.project.name}`;
    drawPill();
    if (!s.transcript) {
      $words.innerHTML = `<p class="section-empty">${escapeHtml(error || 'Golaam has not heard this recording yet.')} <button type="button" class="link-btn inline" data-er="listen">Ask Golaam to listen</button></p>`;
      spans = [];
      s.lines = [];
      el('heard').textContent = '';
    } else {
      s.lines = transcriptLines(s.transcript.words, s.transcript.segments);
      $words.innerHTML = s.lines.map(line => line.kind === 'pause'
        ? `<p class="edit-line"><span class="edit-silence">[ ${escapeHtml(lengthWords(line.seconds))} of silence ]</span></p>`
        : `<p class="edit-line"><span class="edit-time">${clockOf(line.time)}</span> ${line.words.map(i => `<span class="ew" data-i="${i}">${escapeHtml(s.transcript.words[i].text.trim())}</span>`).join(' ')}</p>`).join('');
      spans = [];
      for (const span of $words.querySelectorAll('.ew')) spans[Number(span.dataset.i)] = span;
      const by = ENGINE_WORDS[s.transcript.engine] ?? s.transcript.engine ?? '';
      el('heard').textContent = by ? `Listening: ${by}` : '';
    }
    drawWords();
    drawStrip();
    drawChips();
    drawShorts();
    drawPick();
    drawFound();
  }

  function drawPill() {
    const { clips } = madeFrom(s.media, s.rel);
    const length = s.transcript ? clockOf(s.transcript.duration) : '';
    const after = s.plan && s.struck.size ? ` → ${clockOf(s.plan.after)}` : '';
    el('pill').textContent = [s.rel, `${length}${after}`, `${clips.length} clip${clips.length === 1 ? '' : 's'}`].filter(Boolean).join(' · ');
    el('pill').title = s.startedFrom ? `Started from ${s.startedFrom}` : '';
    el('undo').disabled = !s.history.length;
    el('export').disabled = !s.transcript || s.busy;
  }

  function drawWords() {
    const lo = s.pick ? Math.min(s.pick.a, s.pick.b) : -1;
    const hi = s.pick ? Math.max(s.pick.a, s.pick.b) : -2;
    const found = new Set(s.found.flatMap(f => Array.from({ length: f.to - f.from + 1 }, (_, k) => f.from + k)));
    spans.forEach((span, i) => {
      if (!span) return;
      span.classList.toggle('is-cut', s.struck.has(i));
      span.classList.toggle('is-picked', i >= lo && i <= hi);
      span.classList.toggle('is-found', found.has(i));
    });
  }

  function drawStrip() {
    const $strip = el('strip');
    if (!s.transcript) { $strip.innerHTML = ''; return; }
    const keeps = s.plan?.keeps ?? [[0, s.transcript.duration]];
    const parts = stripParts(s.transcript.duration, keeps);
    $strip.innerHTML = parts.map((p, k) => `<span class="${p.kept ? `edit-kept edit-kept-${k % 3}` : 'edit-gone'}" style="flex: ${p.share.toFixed(5)}"></span>`).join('')
      + '<i class="edit-head-mark" data-er="mark"></i>';
    moveMark();
  }

  function moveMark() {
    const mark = el('mark');
    if (!mark || !s.transcript?.duration) return;
    mark.style.left = `${Math.min(100, ($video.currentTime / s.transcript.duration) * 100)}%`;
  }

  function drawChips() {
    el('chips').innerHTML = doneChips(s.plan, s).map(chip => chip.act
      ? `<button type="button" class="chip${chip.done ? ' is-ok' : ''}" data-chip="${chip.act}" aria-pressed="${chip.done}">${chip.done ? '✓ ' : ''}${escapeHtml(chip.text)}</button>`
      : `<span class="chip is-ok">✓ ${escapeHtml(chip.text)}</span>`).join('');
  }

  function drawShorts() {
    const { clips } = madeFrom(s.media, s.rel);
    el('shorts').innerHTML = clips.length
      ? clips.map((c, k) => `<button type="button" class="edit-short" data-short="${k}">`
        + `<span class="edit-short-thumb"><video src="${escapeHtml(src(c.path))}#t=0.5" preload="metadata" muted playsinline tabindex="-1"></video></span>`
        + `<span class="edit-short-text"><b>${escapeHtml(c.title || c.name.replace(/\.[^.]+$/, ''))}</b>`
        + `<span class="studio-dim studio-small">${escapeHtml([c.seconds ? clockOf(c.seconds) : '', c.why || (c.shape ? `${c.shape}` : '')].filter(Boolean).join(' · '))}</span></span></button>`).join('')
      : `<p class="studio-dim edit-no-shorts">No shorts from this recording yet. <button type="button" class="link-btn inline" data-er="ask-shorts">Ask Golaam to find them</button></p>`;
  }

  function drawPick() {
    const $pick = el('pick');
    if (!s.pick || !s.transcript) { $pick.hidden = true; s.shapes = false; return; }
    const lo = Math.min(s.pick.a, s.pick.b), hi = Math.max(s.pick.a, s.pick.b);
    const w = s.transcript.words;
    const seconds = w[hi].end - w[lo].start;
    let allCut = true;
    for (let i = lo; i <= hi; i++) if (!s.struck.has(i)) { allCut = false; break; }
    $pick.hidden = false;
    $pick.innerHTML = `<span class="studio-dim">Selected ${escapeHtml(lengthWords(seconds))}:</span>`
      + (allCut ? '<button type="button" class="btn" data-pick="back">Bring it back</button>' : '<button type="button" class="btn" data-pick="cut">Cut it</button>')
      + '<button type="button" class="btn" data-pick="play">Play it</button>'
      + (s.shapes
        ? SHAPES.map(([shape, label]) => `<button type="button" class="btn" data-shape="${shape}">${escapeHtml(label)}</button>`).join('')
        : '<button type="button" class="btn" data-pick="short">Make a short from here</button>');
  }

  function drawFound() {
    const $found = el('found');
    if (!s.query.trim()) { $found.hidden = true; return; }
    $found.hidden = false;
    $found.innerHTML = s.found.length
      ? `Found by what is said: ${s.found.length} moment${s.found.length === 1 ? '' : 's'}, ${s.found.slice(0, 6).map((f, k) => `<button type="button" class="link-btn inline" data-found="${k}">${clockOf(f.at)}</button>`).join(', ')}${s.found.length > 6 ? '…' : ''}.`
      : 'Not said anywhere in it.';
  }

  // ---------- the engine's sum, asked as you strike ----------

  function askPlan() {
    clearTimeout(planTimer);
    if (!s.transcript) return;
    planTimer = setTimeout(async () => {
      const plan = await post(`/api/studio/projects/${encodeURIComponent(s.project.id)}/plan`, { file: s.rel, cuts: cutsFromStruck(s.struck) }).catch(() => null);
      if (!plan?.ok || !s.open) return;
      s.plan = plan;
      drawStrip();
      drawChips();
      drawPill();
    }, 200);
  }

  function strike(lo, hi, on) {
    s.history.push(new Set(s.struck));
    if (s.history.length > 200) s.history.shift();
    for (let i = lo; i <= hi; i++) { if (on) s.struck.add(i); else s.struck.delete(i); }
    drawWords();
    drawPick();
    drawPill();
    askPlan();
  }

  function undo() {
    const last = s.history.pop();
    if (!last) return;
    s.struck = last;
    drawWords();
    drawPick();
    drawPill();
    askPlan();
  }

  // ---------- playing ----------

  let rafId = 0;
  function tick() {
    rafId = 0;
    if (!s.open || !s.transcript) return;
    const t = $video.currentTime;
    if (s.asEdited && !$video.paused && s.plan?.keeps && s.struck.size) {
      const next = nextKept(t, s.plan.keeps);
      if (next === Infinity) { $video.pause(); }
      else if (next !== null) $video.currentTime = next;
    }
    const at = wordAt(s.transcript.words, t);
    if (at !== s.now) {
      spans[s.now]?.classList.remove('is-now');
      s.now = at;
      const span = spans[at];
      if (span) {
        span.classList.add('is-now');
        if (!$video.paused) {
          const box = $words.getBoundingClientRect(), r = span.getBoundingClientRect();
          if (r.top < box.top || r.bottom > box.bottom) span.scrollIntoView({ block: 'center', behavior: 'smooth' });
        }
      }
    }
    const caption = captionAt(s.transcript.words, s.lines, t, s.asEdited ? s.struck : new Set());
    const $caption = el('caption');
    $caption.hidden = !caption || s.captions === 'none';
    $caption.textContent = caption;
    moveMark();
    if (!$video.paused) rafId = requestAnimationFrame(tick);
  }
  const kick = () => { if (!rafId) rafId = requestAnimationFrame(tick); };
  $video.addEventListener('play', kick);
  $video.addEventListener('seeked', kick);
  $video.addEventListener('timeupdate', kick);

  function playFrom(t) {
    $video.currentTime = Math.max(0, t);
    kick();
  }

  let stopAt = Infinity;
  $video.addEventListener('timeupdate', () => { if ($video.currentTime >= stopAt) { $video.pause(); stopAt = Infinity; } });

  // ---------- the words: click, drag, shift-click ----------

  let dragging = false;
  $words.addEventListener('mousedown', event => {
    const span = event.target.closest?.('.ew');
    if (!span || event.button !== 0) return;
    const i = Number(span.dataset.i);
    event.preventDefault();
    if (event.shiftKey && s.anchor !== null) s.pick = { a: s.anchor, b: i };
    else { s.anchor = i; s.pick = null; dragging = true; s.dragFrom = i; }
    s.shapes = false;
    drawWords();
    drawPick();
  });
  $words.addEventListener('mouseover', event => {
    if (!dragging) return;
    const span = event.target.closest?.('.ew');
    if (!span) return;
    const i = Number(span.dataset.i);
    if (i !== s.dragFrom || s.pick) { s.pick = { a: s.dragFrom, b: i }; drawWords(); drawPick(); }
  });
  document.addEventListener('mouseup', event => {
    if (!dragging) return;
    dragging = false;
    // A plain click, no drag: play from that word.
    if (!s.pick) {
      const span = event.target.closest?.('.ew');
      if (span && s.transcript) playFrom(s.transcript.words[Number(span.dataset.i)].start);
    }
  });

  $words.addEventListener('click', event => {
    if (event.target.closest?.('[data-er="listen"]')) putInBox(`Listen to ${s.rel}`);
  });

  el('pick').addEventListener('click', async event => {
    const button = event.target.closest?.('button');
    if (!button || !s.pick || !s.transcript) return;
    const lo = Math.min(s.pick.a, s.pick.b), hi = Math.max(s.pick.a, s.pick.b);
    const w = s.transcript.words;
    if (button.dataset.pick === 'cut') { strike(lo, hi, true); return; }
    if (button.dataset.pick === 'back') { strike(lo, hi, false); return; }
    if (button.dataset.pick === 'play') { stopAt = w[hi].end; playFrom(w[lo].start); $video.play().catch(() => {}); return; }
    if (button.dataset.pick === 'short') { s.shapes = true; drawPick(); return; }
    if (button.dataset.shape) {
      const shape = button.dataset.shape;
      const inside = cutsFromStruck([...s.struck].filter(i => i >= lo && i <= hi));
      await making(`Making a ${shape} short…`, async () => {
        const made = await post(`/api/studio/projects/${encodeURIComponent(s.project.id)}/clips`, { file: s.rel, clips: [{ from: lo, to: hi, cuts: inside, title: shortTitle(w, lo, hi) }], shape, clean: s.clean });
        if (!made.ok) throw new Error(made.error || 'The short was not made.');
        await refreshMade();
        drawShorts();
        drawPill();
        const file = made.made?.[0]?.file;
        return file ? `Made a ${shape} short: ${file.split(/[\\/]/).pop()}` : 'Made the short.';
      }, made => made);
      s.shapes = false;
      drawPick();
    }
  });

  // ---------- the strip, the chips, the shorts ----------

  el('strip').addEventListener('click', event => {
    if (!s.transcript) return;
    const box = el('strip').getBoundingClientRect();
    playFrom(((event.clientX - box.left) / box.width) * s.transcript.duration);
  });

  el('as-edited').addEventListener('change', event => { s.asEdited = event.target.checked; kick(); });

  el('chips').addEventListener('click', event => {
    const chip = event.target.closest?.('[data-chip]');
    if (!chip) return;
    if (chip.dataset.chip === 'clean') s.clean = !s.clean;
    if (chip.dataset.chip === 'captions') s.captions = nextCaptions(s.captions);
    drawChips();
    kick();
  });

  el('shorts').addEventListener('click', event => {
    if (event.target.closest?.('[data-er="ask-shorts"]')) {
      putInBox(`Find the best shorts in ${s.rel}: the moments that hold people, each with why`);
      return;
    }
    const button = event.target.closest?.('[data-short]');
    if (!button) return;
    const clip = madeFrom(s.media, s.rel).clips[Number(button.dataset.short)];
    const item = clip && s.made.find(m => m.path === clip.path);
    if (item) gallery.openDetail(item, { from: 'library' });
  });

  // ---------- find ----------

  el('find').addEventListener('input', event => {
    s.query = event.target.value;
    s.found = s.transcript ? findMoments(s.transcript.words, s.query) : [];
    drawWords();
    drawFound();
    if (s.found[0]) spans[s.found[0].from]?.scrollIntoView({ block: 'center' });
  });
  el('found').addEventListener('click', event => {
    const button = event.target.closest?.('[data-found]');
    const moment = button && s.found[Number(button.dataset.found)];
    if (!moment) return;
    s.pick = { a: moment.from, b: moment.to };
    s.anchor = moment.from;
    drawWords();
    drawPick();
    spans[moment.from]?.scrollIntoView({ block: 'center' });
    playFrom(moment.at);
  });

  // ---------- Undo, Export, back ----------

  el('undo').addEventListener('click', undo);
  el('back').addEventListener('click', close);

  async function making(working, run) {
    if (s.busy) return;
    s.busy = true;
    drawPill();
    const $line = el('made-line');
    $line.hidden = false;
    $line.textContent = `${working} The original stays as it is.`;
    try {
      $line.textContent = await run();
    } catch (error) {
      $line.textContent = error instanceof Error ? error.message : String(error);
    } finally {
      s.busy = false;
      drawPill();
    }
  }

  el('export').addEventListener('click', () => making('Making the edit…', async () => {
    const made = await post(`/api/studio/projects/${encodeURIComponent(s.project.id)}/cut`, { file: s.rel, cuts: cutsFromStruck(s.struck), captions: s.captions, clean: s.clean });
    if (!made.ok) throw new Error(made.error || 'The edit was not made.');
    await refreshMade();
    const name = String(made.made.file).split(/[\\/]/).pop();
    s.startedFrom = name.replace(/\.[^.]+$/, '');
    s.history = [];
    drawPill();
    return `Saved ${name}, ${clockOf(made.made.after)}, beside the others; it is in Made and the Library too.`;
  }));

  // ---------- keys: Space plays, Delete strikes, Ctrl or Cmd+Z brings back ----------

  document.addEventListener('keydown', event => {
    if (!s.open || $room.hidden) return;
    const typing = event.target.closest?.('input, textarea, select, [contenteditable="true"]');
    if (typing) return;
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z') { event.preventDefault(); undo(); return; }
    if (event.key === ' ') { event.preventDefault(); if ($video.paused) $video.play().catch(() => {}); else $video.pause(); return; }
    if ((event.key === 'Delete' || event.key === 'Backspace') && s.pick) {
      event.preventDefault();
      strike(Math.min(s.pick.a, s.pick.b), Math.max(s.pick.a, s.pick.b), true);
    }
  });

  // ---------- Golaam's answer, above the box ----------

  onTurn((kind, data) => {
    if (!s.open || $room.hidden && kind === 'start') return;
    const $reply = el('reply');
    const openChat = '<button type="button" class="link-btn inline" data-er="chat">Open the chat</button>';
    if (kind === 'start') { s.turnStart = Date.now(); s.turnOn = true; s.turnError = ''; s.answer = ''; $reply.hidden = false; $reply.innerHTML = '<span class="edit-dot"></span> Golaam is working on it…'; return; }
    if (!s.turnOn) return;
    if (kind === 'asking') { $reply.innerHTML = `Golaam is asking you something. ${openChat}`; return; }
    if (kind === 'error') { s.turnError = String(data || 'Golaam could not answer.'); $reply.innerHTML = `${escapeHtml(s.turnError)} ${openChat}`; return; }
    if (kind === 'done' || kind === 'idle') {
      if (kind === 'done') s.answer = String(data ?? '').trim();
      if (kind === 'idle') {
        s.turnOn = false;
        if (s.answer) $reply.innerHTML = `<b>Golaam:</b> ${escapeHtml(s.answer.length > 220 ? `${s.answer.slice(0, 220)}…` : s.answer)} ${openChat}`;
        else if (!s.turnError) $reply.innerHTML = `Stopped before an answer. ${openChat}`;
        s.answer = '';
        void afterTurn();
      }
    }
  });
  el('reply').addEventListener('click', event => { if (event.target.closest?.('[data-er="chat"]')) showChat(); });

  /** After Golaam's turn: what it made from this recording shows; a new edit opens with its cuts. */
  async function afterTurn() {
    if (!s.open) return;
    const before = new Set(s.media.map(m => m.path));
    await refreshMade();
    const { edits } = madeFrom(s.media, s.rel);
    const fresh = edits.find(e => !before.has(e.path));
    if (fresh && s.transcript) {
      s.history.push(new Set(s.struck));
      s.struck = struckFromCuts(fresh.cuts, s.transcript.words.length);
      s.startedFrom = fresh.name.replace(/\.[^.]+$/, '');
      const $line = el('made-line');
      $line.hidden = false;
      $line.textContent = `Opened ${s.startedFrom}, Golaam's edit: what it cut is struck; change it and Export.`;
      drawWords();
      askPlan();
    }
    drawShorts();
    drawPill();
  }

  return {
    open,
    close,
    isOpen: () => s.open,
    /** The box's hint while this room shows. */
    hint: 'Or tell Golaam: "make it one minute"…',
    /** What a message sent from here starts with (roomNote). */
    note: () => roomNote({ rel: s.rel, startedFrom: s.startedFrom, struck: s.struck.size }),
    /** Studio shown or not: the room with it. */
    shown,
  };
}
