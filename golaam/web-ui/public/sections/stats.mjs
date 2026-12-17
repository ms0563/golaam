// ─────────────────────────────────────────────────────────────────────────────
// /stats on the page: your usage at a glance (board "Batch 1, drawn", D)
// ─────────────────────────────────────────────────────────────────────────────
// The numbers OpenCode's own `stats` command counts (routes/chat-stats.mjs,
// from the one chat index, routes/history.mjs): chats, messages, tokens, active
// days, a strip of the last 12 weeks, models by share and tools by count, for
// the last 30 days or all time. No money (D1a). /stats opens it as a panel
// rising from the status bar, like the usage and context cards.
// ─────────────────────────────────────────────────────────────────────────────
import { escapeHtml, formatTokens } from '../chat-format.mjs';

const PERIODS = [['30', 'last 30 days'], ['all', 'all time']];
const one = (n, word, words) => (n === 1 ? word : words);

/** The four numbers and their words, for both screens (the terminal's /stats uses these too). */
export function statsWords(s) {
  return [
    [String(s.chats), one(s.chats, 'chat', 'chats')],
    [String(s.messages), one(s.messages, 'message', 'messages')],
    [formatTokens(s.tokens), 'tokens'],
    [String(s.activeDays), one(s.activeDays, 'active day', 'active days')],
  ];
}

/** The panel's inside for one period ('30' or 'all'). */
export function statsPanelHtml(stats, period) {
  const chips = PERIODS.map(([key, label]) => `<button type="button" class="stats-period${key === period ? ' is-on' : ''}" data-period="${key}" aria-pressed="${key === period}">${label}</button>`).join('');
  const head = `<div class="stats-head"><h3>Your usage</h3><span class="stats-chips">${chips}</span></div>`;
  if (!stats?.ok) return `<div class="up-inner">${head}<p class="context-empty">${escapeHtml(stats?.error ?? 'Golaam could not read your chats.')}</p></div>`;
  const numbers = `<div class="stats-numbers">${statsWords(stats).map(([n, word]) => `<span><b>${n}</b> ${word}</span>`).join('')}</div>`;
  const strip = `<p class="stats-label">Active days, last 12 weeks</p><div class="stats-strip" aria-hidden="true">${(stats.strip ?? []).map(on => `<i class="stats-day${on ? ' on' : ''}"></i>`).join('')}</div>`;
  const list = (title, rows, value) => `<div class="context-legend stats-list"><b>${title}</b>${rows.map(r => `<div><span>${escapeHtml(r.name)}</span><span class="context-num">${value(r)}</span></div>`).join('')}</div>`;
  const empty = !stats.messages ? '<p class="context-empty">Nothing yet in this period.</p>' : '';
  const lists = stats.messages ? `<div class="stats-lists">${list('Models', stats.models, r => `${r.share}%`)}${list('Tools', stats.tools, r => r.count)}</div>` : '';
  return `<div class="up-inner">${head}${numbers}${strip}${empty}${lists}</div>`;
}

/** The page's part: open (/stats), close, and the period chips. */
export function createStats({ $panel, onBeforeOpen = () => {}, fetchImpl = (...a) => fetch(...a) }) {
  let period = '30';
  let asked = 0;

  async function draw() {
    const mine = ++asked;
    let stats;
    try {
      stats = await (await fetchImpl(`/api/stats${period === '30' ? '?days=30' : ''}`)).json();
    } catch (err) {
      stats = { ok: false, error: `Golaam could not read your chats: ${err?.message ?? err}` };
    }
    if (mine === asked && !$panel.hidden) $panel.innerHTML = statsPanelHtml(stats, period);
  }

  function open() {
    onBeforeOpen();
    $panel.innerHTML = '<div class="up-inner"><h3>Your usage</h3><p class="context-empty">Counting…</p></div>';
    $panel.hidden = false;
    void draw();
  }

  function close() {
    $panel.hidden = true;
  }

  $panel.addEventListener('click', e => {
    const chip = e.target.closest?.('[data-period]');
    if (!chip || chip.dataset.period === period) return;
    period = chip.dataset.period;
    void draw();
  });
  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape' || $panel.hidden) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    close();
  }, true);

  return { open, close };
}
