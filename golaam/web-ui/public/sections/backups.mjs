// ─────────────────────────────────────────────────────────────────────────────
// Settings › Accounts & models › Backup models (board "when a model fails" 2)
// ─────────────────────────────────────────────────────────────────────────────
// The models Golaam tries, in order, when the one you picked fails (Hermes'
// fallback providers, MIT; routes/fallback.mjs). With none, Golaam asks each
// time. Kept by the server (GET/PUT /api/fallback); this draws the list: its
// order, Remove, and "Add a fallback" from the providers that can answer now.
// ─────────────────────────────────────────────────────────────────────────────

import { escapeHtml } from '../chat-format.mjs';

/** A list moved one place: index `i` up (-1) or down (+1). */
export function moved(list, i, by) {
  const j = i + by;
  if (j < 0 || j >= list.length) return list;
  const next = [...list];
  [next[i], next[j]] = [next[j], next[i]];
  return next;
}

export function createBackups({ addError }) {
  const $list = document.getElementById('backup-models');
  let backups = [];
  let options = null; // [{ provider, label, model }]

  async function save(list) {
    try {
      const res = await fetch('/api/fallback', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ backups: list.map(({ provider, model }) => ({ provider, model })) }) });
      backups = (await res.json()).backups ?? [];
    } catch (err) {
      addError(`Backup models could not be saved: ${err.message}`);
    }
    draw();
  }

  async function loadOptions() {
    if (options) return options;
    try {
      const { providers = [] } = await fetch('/api/providers').then(r => r.json());
      const lists = await Promise.all(providers.map(p => fetch(`/api/models?provider=${encodeURIComponent(p.value)}`).then(r => r.json()).then(m => (m.models ?? []).map(model => ({ provider: p.value, label: p.label, model }))).catch(() => [])));
      options = lists.flat();
    } catch {
      options = [];
    }
    return options;
  }

  function draw() {
    if (!$list) return;
    const rows = backups.map((b, i) => `
      <div class="backup-row" data-i="${i}">
        <span class="backup-num">${i + 1}</span>
        <span class="backup-name"><b>${escapeHtml(b.label ?? b.provider)}</b> <span class="bot-dim">· ${escapeHtml(b.model)}</span>${b.benchedUntil ? ` <span class="bot-dim">· skipped until ${escapeHtml(new Date(b.benchedUntil).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }))}</span>` : ''}</span>
        <button type="button" class="btn sm" data-act="up" aria-label="Move up"${i === 0 ? ' disabled' : ''}>↑</button>
        <button type="button" class="btn sm" data-act="down" aria-label="Move down"${i === backups.length - 1 ? ' disabled' : ''}>↓</button>
        <button type="button" class="btn sm" data-act="remove">Remove</button>
      </div>`).join('');
    const choices = (options ?? []).filter(o => !backups.some(b => b.provider === o.provider && b.model === o.model));
    $list.innerHTML = `${rows}
      <div class="backup-add">
        <select class="bot-inp" aria-label="Add a fallback">
          <option value="">${options ? 'Add a fallback: provider · model' : 'Loading the models…'}</option>
          ${choices.map(o => `<option value="${escapeHtml(`${o.provider}::${o.model}`)}">${escapeHtml(`${o.label} · ${o.model}`)}</option>`).join('')}
        </select>
        <button type="button" class="btn sm" data-act="add">Add</button>
      </div>`;
    for (const btn of $list.querySelectorAll('[data-act]')) {
      btn.addEventListener('click', () => {
        const i = Number(btn.closest('.backup-row')?.dataset.i);
        if (btn.dataset.act === 'up') save(moved(backups, i, -1));
        if (btn.dataset.act === 'down') save(moved(backups, i, 1));
        if (btn.dataset.act === 'remove') save(backups.filter((_, j) => j !== i));
        if (btn.dataset.act === 'add') {
          const value = $list.querySelector('select').value;
          const at = value.indexOf('::');
          if (at > 0) save([...backups, { provider: value.slice(0, at), model: value.slice(at + 2) }]);
        }
      });
    }
  }

  async function refresh() {
    try { backups = (await fetch('/api/fallback').then(r => r.json())).backups ?? []; } catch { backups = []; }
    draw();
    await loadOptions();
    draw();
  }

  return { refresh };
}
