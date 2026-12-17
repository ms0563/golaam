// ─────────────────────────────────────────────────────────────────────────────
// Applications: Tracking, one tracker for jobs and studies (board "Applications:
// find, check, track", 3.1, step 4): the page's block
// ─────────────────────────────────────────────────────────────────────────────
// The rows come in words from GET /api/applications/tracking (routes/
// tracking.mjs): roads followed, cards tracked, Job search's open
// applications, read only. The terminal's /applications shows the same rows.
// ─────────────────────────────────────────────────────────────────────────────

/** The page's block: the board's table, Kind · Name · Status · Next date · Golaam is. */
export function createTracking({ host, block, fetcher = fetch }) {
  let refreshNow = () => {};
  if (!host) return { refresh() {} };
  const el = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  };
  function draw(rows) {
    if (block) block.hidden = !rows.length;
    host.textContent = '';
    if (!rows.length) return;
    const wrap = el('div', 'apps-track-wrap');
    const table = el('table', 'apps-track');
    const head = el('tr');
    for (const h of ['Kind', 'Name', 'Status', 'Next date', 'Golaam is']) head.append(el('th', '', h));
    table.append(head);
    for (const r of rows) {
      const tr = el('tr', `is-${r.ref?.type ?? 'row'}`);
      tr.append(el('td', 'apps-track-kind', r.kind), el('td', 'apps-track-name', r.name));
      const status = el('td');
      status.append(el('span', `apps-track-pill is-${r.ref?.type ?? 'row'}`, r.status));
      const doing = el('td', 'apps-track-doing', r.doing);
      // Watch the page (step 4d, A4b): only when asked, on a tracked card's own page, once a day.
      if (r.ref?.type === 'card' && r.ref.url && r.kind !== 'Person') {
        const watch = el('button', 'btn ghost apps-track-watch', r.ref.watching ? 'Stop watching' : 'Watch the page');
        watch.type = 'button';
        watch.title = r.ref.watching ? 'Golaam stops reading this page.' : 'Golaam reads the page once a day and tells you, here and on your phone, when it changes.';
        watch.addEventListener('click', async () => {
          watch.disabled = true;
          try {
            await fetcher(`/api/research/watch?${new URLSearchParams({ dir: r.ref.dir, name: r.ref.name, on: r.ref.watching ? '0' : '1' })}`, { method: 'POST' });
          } catch { /* the next refresh shows how it stands */ }
          refreshNow();
        });
        doing.append(' ', watch);
      }
      tr.append(status, el('td', '', r.next), doing);
      table.append(tr);
    }
    wrap.append(table);
    host.append(wrap);
  }
  async function refresh() {
    try {
      const a = await (await fetcher('/api/applications/tracking')).json();
      if (a.ok) draw(a.rows ?? []);
    } catch { /* keep what is drawn */ }
  }
  refreshNow = () => void refresh();
  return { refresh };
}
