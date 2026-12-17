// ─────────────────────────────────────────────────────────────────────────────
// How full a chat is, and what fills it: the page's context chip, its notice
// and its panel (/context), and the words and numbers the terminal uses too
// ─────────────────────────────────────────────────────────────────────────────
// Board "Batch 1, drawn", A (the user, 2026-10-13: every recommendation, and
// "100% = tidy-up"). A model holds only so much of a chat; near that point
// OpenCode tidies the chat up by itself (older parts become a summary). 100%
// here is that point, worked out as OpenCode works it out (session/overflow.ts
// usable, with its defaults: Golaam sets no compaction options), so the number
// and the tidy-up never disagree. Colours from 70% and 90%; one notice per chat
// from 85%.
//
// /context breaks the chat down: the provider counts the whole (the last
// answer's tokens); Golaam estimates the parts (routes/context.mjs): the
// instructions and the memory as the engine sent them (plugins/context-meter.mjs),
// the tools from the engine's own list, the conversation what is left.
//
// The pure helpers are exported for the terminal (golaam/terminal) and for
// context.test.mjs; createContextMeter draws the page's part.
// ─────────────────────────────────────────────────────────────────────────────

/** OpenCode's OUTPUT_TOKEN_MAX (provider/transform.ts) and COMPACTION_BUFFER (session/overflow.ts). */
export const OUTPUT_TOKEN_MAX = 32_000;
export const COMPACTION_BUFFER = 20_000;
/** Amber from here, red from here, and the notice from here (board A1a). */
export const WARM_AT = 70;
export const HOT_AT = 90;
export const NOTICE_AT = 85;

/** Where OpenCode tidies a chat up, in tokens (overflow.ts usable); 0 when the model's window is unknown. */
export function tidyUpAt(limit) {
  const context = Number(limit?.context) || 0;
  if (!context) return 0;
  const maxOutput = Math.min(Number(limit.output) || 0, OUTPUT_TOKEN_MAX) || OUTPUT_TOKEN_MAX;
  const input = Number(limit.input) || 0;
  return input ? Math.max(0, input - Math.min(COMPACTION_BUFFER, maxOutput)) : Math.max(0, context - maxOutput);
}

/** The tokens OpenCode compares with that point (overflow.ts isOverflow): the total, else input, output and cache. */
export function tokensUsed(tokens) {
  if (!tokens) return 0;
  return tokens.total || (tokens.input ?? 0) + (tokens.output ?? 0) + (tokens.cache?.read ?? 0) + (tokens.cache?.write ?? 0);
}

/** "calm" under 70%, "warm" from 70%, "hot" from 90%. */
export function contextLevel(percent) {
  if (percent >= HOT_AT) return 'hot';
  if (percent >= WARM_AT) return 'warm';
  return 'calm';
}

/** How full, from the last answer's tokens and the model's limits; undefined before an answer or without a window. */
export function contextState(tokens, limit) {
  const used = tokensUsed(tokens);
  const tidyAt = tidyUpAt(limit);
  if (!used || !tidyAt) return undefined;
  const percent = Math.min(100, Math.round((used / tidyAt) * 100));
  return { used, tidyAt, window: Number(limit.context), percent, level: contextLevel(percent) };
}

/** The notice from 85%: the board's sentence, then (for the terminal) where to go. */
export function noticeLines(percent) {
  if (!(percent >= NOTICE_AT)) return undefined;
  return [
    `This chat is ${percent}% full. Near the limit Golaam tidies it up by itself: older parts become a summary.`,
    '/compact does it now · /context shows what fills it',
  ];
}

/**
 * The line in the chat once Golaam has tidied it up by itself (the notice's own words, in the past). The
 * summary itself is the engine's note and is never drawn (routes/opencode.mjs createTurnTranslator): the
 * user, 2026-11-10, got it as an answer, "a report about our chat".
 */
export const TIDIED = 'Golaam tidied up this chat to make room: older parts became a summary.';

const n = value => Math.round(value).toLocaleString('en-US');

/** "nemotron-3-super · 85,200 of 99,072 tokens before a tidy-up (86%) · window 131,072" */
export function contextHeader({ model, used, tidyAt, window, percent }) {
  return [model, `${n(used)} of ${n(tidyAt)} tokens before a tidy-up (${percent}%)`, `window ${n(window)}`].filter(Boolean).join(' · ');
}

/**
 * The parts of the window, in the board's order. "about": Golaam's estimate;
 * the conversation is what the provider's count leaves; the space between the
 * tidy-up and the window's end is OpenCode's, kept for the answer and the summary.
 */
export function contextParts({ window, tidyAt, used, instructions = 0, memory = 0, tools = 0, toolCount = 0 }) {
  const parts = [
    { key: 'instructions', label: "Instructions (Golaam's and the engine's)", tokens: instructions, about: true },
    { key: 'tools', label: `Tools it can use (${toolCount})`, tokens: tools, about: true },
    ...(memory > 0 ? [{ key: 'memory', label: 'Your memory', tokens: memory, about: true }] : []),
    { key: 'conversation', label: 'This conversation', tokens: Math.max(0, used - instructions - tools - memory), about: true },
    { key: 'free', label: 'Free', tokens: Math.max(0, tidyAt - used), about: true },
    { key: 'kept', label: 'Kept free so the tidy-up has room', tokens: Math.max(0, window - Math.max(tidyAt, used)), about: false },
  ];
  return parts.map(p => ({ ...p, tokens: Math.round(p.tokens) }));
}

/** The grid: `cells` dots for the whole window, each part its share in order; a part with any tokens shows at least one. */
export function gridCells(parts, cells = 80) {
  const total = parts.reduce((sum, p) => sum + p.tokens, 0);
  if (!total) return Array(cells).fill('free');
  const shares = parts.map(p => (p.tokens / total) * cells);
  const counts = shares.map(Math.floor);
  const order = shares.map((s, i) => [s - Math.floor(s), i]).sort((a, b) => b[0] - a[0]);
  for (let k = 0; counts.reduce((a, b) => a + b, 0) < cells; k++) counts[order[k % order.length][1]]++;
  parts.forEach((p, i) => {
    if (p.tokens > 0 && counts[i] === 0) {
      const biggest = counts.indexOf(Math.max(...counts));
      counts[biggest]--;
      counts[i] = 1;
    }
  });
  return parts.flatMap((p, i) => Array(counts[i]).fill(p.key));
}

/** "about 4,200" / "20,000": the number as the legend shows it. */
export function partTokens(part) {
  return `${part.about ? 'about ' : ''}${n(part.tokens)}`;
}

// ── the page ────────────────────────────────────────────────────────────────

const NOTICED_KEY = 'golaamContextNoticed';

function readNoticed() {
  try {
    const list = JSON.parse(localStorage.getItem(NOTICED_KEY) ?? '[]');
    return new Set(Array.isArray(list) ? list : []);
  } catch {
    return new Set();
  }
}

function saveNoticed(set) {
  try {
    localStorage.setItem(NOTICED_KEY, JSON.stringify([...set].slice(-200)));
  } catch { /* a private window: it may show again next time, no harm */ }
}

/**
 * The page's part. `getSessionId`: the page's chat id. `escapeHtml`: chat-format's.
 * Returns refresh (after each answer, and when the chat changes), hideNotice
 * (a message was sent), open (/context) and toggle (the chip).
 */
export function createContextMeter({ $chip, $panel, $notice, getSessionId, escapeHtml, onBeforeOpen = () => {}, fetchImpl = (...a) => fetch(...a) }) {
  let state = null;
  let noticed = readNoticed();

  const query = () => `chat=${encodeURIComponent(getSessionId())}`;

  function drawChip() {
    if (!state) { $chip.hidden = true; return; }
    $chip.hidden = false;
    $chip.className = `context-chip ${state.level}`;
    $chip.innerHTML = `context ${state.percent}% <span class="context-bar" aria-hidden="true"><i style="width:${state.percent}%"></i></span>`;
    $chip.setAttribute('aria-label', `This chat is ${state.percent}% full. Show what fills it.`);
  }

  function drawNotice() {
    const lines = state ? noticeLines(state.percent) : undefined;
    const chat = getSessionId();
    if (!lines || noticed.has(chat)) return;
    noticed.add(chat);
    saveNoticed(noticed);
    $notice.innerHTML = `<span class="context-notice-mark" aria-hidden="true">▲</span><span class="context-notice-text">${escapeHtml(lines[0])}</span>`
      + '<button type="button" class="context-notice-btn btn primary" data-act="tidy">Tidy up now</button>'
      + '<button type="button" class="context-notice-btn" data-act="what">What fills it</button>';
    $notice.hidden = false;
  }

  function hideNotice() {
    $notice.hidden = true;
    $notice.innerHTML = '';
  }

  async function refresh() {
    const chat = getSessionId();
    try {
      const res = await fetchImpl(`/api/context?${query()}`);
      const data = res.ok ? await res.json() : null;
      if (chat !== getSessionId()) return;
      state = data?.ok && data.percent != null ? data : null;
    } catch {
      state = null;
    }
    drawChip();
    drawNotice();
    if (!$panel.hidden) drawPanel();
  }

  function drawPanel() {
    if (!state) {
      $panel.innerHTML = '<div class="up-inner"><h3>Context</h3><p class="context-empty">Nothing yet: it shows after the first answer in this chat.</p></div>';
      return;
    }
    const parts = state.parts ?? [];
    const cells = gridCells(parts, 80);
    $panel.innerHTML = '<div class="up-inner">'
      + `<div class="context-head"><h3>Context</h3><span>${escapeHtml(contextHeader(state))}</span></div>`
      + `<div class="context-grid" aria-hidden="true">${cells.map(key => `<i class="cg-${key}"></i>`).join('')}</div>`
      + `<div class="context-legend">${parts.map(p => `<div><i class="cg-${p.key}"></i><span>${escapeHtml(p.label)}</span><span class="context-num">${partTokens(p)}</span></div>`).join('')}</div>`
      + '<div class="context-foot"><button type="button" class="context-notice-btn btn primary" data-act="tidy">Tidy up now</button>'
      + '<span>"about": the provider counts the whole; Golaam estimates the parts.</span></div>'
      + '</div>';
  }

  function open() {
    onBeforeOpen();
    drawPanel();
    $panel.hidden = false;
    $chip.setAttribute('aria-expanded', 'true');
    void refresh();
  }

  function close() {
    $panel.hidden = true;
    $chip.setAttribute('aria-expanded', 'false');
  }

  function toggle(force) {
    const show = force ?? $panel.hidden;
    if (show) open(); else close();
  }

  async function tidyUp() {
    hideNotice();
    close();
    try {
      await fetchImpl(`/api/context/compact?${query()}`, { method: 'POST' });
    } catch { /* the chat's own error shows if it fails */ }
    setTimeout(() => void refresh(), 1500);
  }

  for (const $el of [$notice, $panel]) {
    $el.addEventListener('click', e => {
      const act = e.target.closest?.('[data-act]')?.dataset.act;
      if (act === 'tidy') void tidyUp();
      if (act === 'what') { hideNotice(); open(); }
    });
  }
  $chip.addEventListener('click', () => toggle());

  return { refresh, hideNotice, open, close, toggle, current: () => state };
}
