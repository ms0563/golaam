// ─────────────────────────────────────────────────────────────────────────────
// The spend warning on the page, and its words for both screens
// (board "Batch 2, drawn", C; C1a: only providers you tick; C2c: a day or a month)
// ─────────────────────────────────────────────────────────────────────────────
// You set an amount and tick the providers you actually pay for (Settings ›
// Usage). Their cost at the catalogue's prices (routes/spend.mjs) shows in the
// status bar once one has spent in the period, and passing the amount brings
// one notice above the box for that day or month. Off until a provider is ticked.
// The terminal uses spendLabel and spendNotice (golaam/terminal).
// ─────────────────────────────────────────────────────────────────────────────

/** "$5", "$5.50", "$5.12". */
export function money(n) {
  const v = Math.round(Number(n) * 100) / 100;
  return Number.isInteger(v) ? `$${v}` : `$${v.toFixed(2)}`;
}

const when = period => (period === 'month' ? 'this month' : 'today');
const per = period => (period === 'month' ? 'a month' : 'a day');

/** "$5.12 of $5 today", or null when nothing you pay for spent in the period. */
export function spendLabel(spend) {
  if (!spend?.on || !(spend.spent > 0)) return null;
  return `${money(spend.spent)} of ${money(spend.amount)} ${when(spend.period)}`;
}

/** The notice once past the amount, or null. */
export function spendNotice(spend, names = {}) {
  if (!spend?.on || !spend.over) return null;
  const who = spend.providers.map(p => names[p] ?? p);
  const list = who.length > 1 ? `${who.slice(0, -1).join(', ')} and ${who.at(-1)}` : who[0];
  return `You have spent about ${money(spend.spent)} ${when(spend.period)} on ${list}, past your ${money(spend.amount)} ${per(spend.period)}.`;
}

/** Settings › Usage: the amount, the period, a tick per provider. */
export function spendFormHtml({ settings, providers }, escapeHtml) {
  const ticks = providers.map(p => `<label class="spend-tick"><input type="checkbox" class="spend-provider" value="${escapeHtml(p.id)}"${settings.providers.includes(p.id) ? ' checked' : ''}> ${escapeHtml(p.name)}</label>`).join('');
  return '<h3 class="block-label">Spend warning</h3>'
    + '<div class="spend-row"><span>Warn me past</span><span class="spend-money">$ <input id="spend-amount" type="number" min="0.01" step="0.01" value="' + settings.amount + '" aria-label="Amount"></span>'
    + `<select id="spend-period" aria-label="Per"><option value="day"${settings.period === 'day' ? ' selected' : ''}>a day</option><option value="month"${settings.period === 'month' ? ' selected' : ''}>a month</option></select></div>`
    + '<p class="section-note">Count these (the ones you pay for):</p>'
    + `<div class="spend-ticks">${ticks || '<span class="section-note">No provider is connected yet.</span>'}</div>`
    + '<p class="section-note">Off until you tick one. The numbers are the catalogue\'s prices; a plan or a sign-in (Copilot, ChatGPT, Claude on your plan) costs nothing per answer here.</p>';
}

/**
 * The page's part. refresh() after each answer and when Settings opens; the
 * notice once per day or month (remembered in this browser).
 */
export function createSpend({ $chip, $notice, $form, escapeHtml, fetchImpl = (...a) => fetch(...a) }) {
  let state = null;
  const NOTICED = 'golaamSpendNoticed';
  const noticed = () => { try { return localStorage.getItem(NOTICED); } catch { return null; } };
  const markNoticed = key => { try { localStorage.setItem(NOTICED, key); } catch { /* shows again next time */ } };

  function draw() {
    const spend = state?.spend;
    const names = Object.fromEntries((state?.providers ?? []).map(p => [p.id, p.name]));
    const label = spendLabel(spend);
    $chip.hidden = !label;
    if (label) {
      $chip.textContent = label;
      $chip.className = `context-chip${spend.over ? ' hot' : ''}`;
    }
    const notice = spendNotice(spend, names);
    const key = spend?.on ? `${spend.period}:${spend.key}` : null;
    if (notice && key && noticed() !== key) {
      markNoticed(key);
      $notice.innerHTML = `<span class="context-notice-mark" aria-hidden="true">▲</span><span class="context-notice-text">${escapeHtml(notice)}</span><button type="button" class="context-notice-btn" data-open-settings="usage">Settings</button>`;
      $notice.hidden = false;
    }
    if (state) $form.innerHTML = spendFormHtml(state, escapeHtml);
  }

  async function refresh() {
    try {
      const data = await (await fetchImpl('/api/spend')).json();
      if (data.ok) state = data;
    } catch { /* the bar just shows nothing */ }
    draw();
  }

  async function save() {
    const providers = [...$form.querySelectorAll('.spend-provider:checked')].map(i => i.value);
    const body = { amount: Number($form.querySelector('#spend-amount')?.value), period: $form.querySelector('#spend-period')?.value, providers };
    try {
      const data = await (await fetchImpl('/api/spend', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).json();
      if (data.ok) state = data;
    } catch { /* kept as it was */ }
    draw();
  }

  $form.addEventListener('change', () => void save());
  $notice.addEventListener('click', e => { if (e.target.closest?.('[data-open-settings]')) { $notice.hidden = true; } });
  return { refresh, hideNotice: () => { $notice.hidden = true; } };
}
