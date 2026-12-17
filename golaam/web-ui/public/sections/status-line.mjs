// ─────────────────────────────────────────────────────────────────────────────
// Your own status line on the page, and its words for both screens
// (board "Batch 3, drawn", B; B1c: ready-made pieces and/or your own command)
// ─────────────────────────────────────────────────────────────────────────────
// One part at the end of the status bar, made by routes/status-line.mjs for
// this chat's folder; the time is drawn here, so it never lags. Set in
// Settings › Usage (the "Status bar" block); the terminal's /statusline sets
// the same. Read again after each answer and every 30 seconds. The terminal
// uses statusLineText and PIECE_WORDS (golaam/terminal).
// ─────────────────────────────────────────────────────────────────────────────

/** Each piece: its name and an example of what it shows. */
export const PIECE_WORDS = {
  branch: ['Git branch', '⎇ main'],
  folder: ['Folder', 'golaam-next'],
  time: ['Time', '14:32'],
  tokens: ['Tokens today', '1.2M today'],
};

const pad = n => String(n).padStart(2, '0');

/** "09:05": the computer's own time. */
export function clock(now = Date.now()) {
  const d = new Date(now);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** The part as shown: "⎇ main · golaam-next · 09:05". */
export function statusLineText(parts, now = Date.now()) {
  return (parts ?? []).map(p => (p.key === 'time' ? clock(now) : p.text)).filter(Boolean).join(' · ');
}

export function statusLineFormHtml({ settings }, escapeHtml) {
  const ticks = Object.entries(PIECE_WORDS).map(([key, [name, example]]) =>
    `<label class="spend-tick"><input type="checkbox" class="status-piece" value="${key}"${settings.pieces.includes(key) ? ' checked' : ''}> ${name} <span class="status-example">${escapeHtml(example)}</span></label>`).join('');
  return '<h3 class="block-label">Status bar</h3>'
    + '<p class="section-note">Your own part at the end of the status bar, here and in the terminal.</p>'
    + `<div class="spend-ticks">${ticks}</div>`
    + `<div class="spend-row"><span>Your own command</span><input id="status-command" type="text" value="${escapeHtml(settings.command)}" placeholder="for example: git log -1 --format=%s" aria-label="Your own command" spellcheck="false"></div>`
    + '<p class="section-note">Runs in the chat\'s folder after each answer and every 30 seconds; its first line shows. Only what you type here runs; Golaam never writes this.</p>';
}

/** The page's part: refresh() after each answer; the form saves as you change it. */
export function createStatusLine({ $part, $form, query, escapeHtml, fetchImpl = (...a) => fetch(...a) }) {
  let state = null;

  function draw() {
    const text = statusLineText(state?.parts);
    $part.hidden = !text;
    $part.textContent = text;
  }

  async function refresh() {
    try {
      const data = await (await fetchImpl(`/api/status-line?${query()}`)).json();
      if (data.ok) {
        const first = !state;
        state = data;
        if (first || !$form.contains(document.activeElement)) $form.innerHTML = statusLineFormHtml(state, escapeHtml);
      }
    } catch { /* the bar just shows nothing */ }
    draw();
  }

  async function save() {
    const pieces = [...$form.querySelectorAll('.status-piece:checked')].map(i => i.value);
    const command = $form.querySelector('#status-command')?.value ?? '';
    try {
      await fetchImpl('/api/status-line', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pieces, command }) });
    } catch { /* kept as it was */ }
    await refresh();
  }

  $form.addEventListener('change', () => void save());
  setInterval(() => void refresh(), 30_000);
  // The time turns over on the minute, between reads.
  setInterval(draw, 5_000);
  return { refresh };
}
