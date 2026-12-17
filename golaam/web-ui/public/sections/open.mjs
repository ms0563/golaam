// ─────────────────────────────────────────────────────────────────────────────
// Activity › Open (board "One Golaam: the front desk", step 2): the jobs you
// gave Golaam, and what it follows until you close it
// ─────────────────────────────────────────────────────────────────────────────
// Read from the one place each lives: the rows are Tracking's own (GET
// /api/applications/tracking: roads followed, cards tracked, matters followed
// from a chat, Job search's applications; and what was closed, kept 30 days),
// the jobs are the look's own list (GET /api/activity/jobs). Close and Reopen
// go through POST /api/activity/follow/:id/(close|reopen); a job's Change and
// Remove through POST /api/activity/jobs. Job search's own rows are only shown:
// its tracker is its own.
// ─────────────────────────────────────────────────────────────────────────────
import { escapeHtml } from '../chat-format.mjs';

const when = ms => new Date(ms).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });

/** Only what Golaam follows can be closed here: not Job search's own applications. */
export const closable = row => Boolean(row?.ref?.schedule) && row.ref.type !== 'job';

export function jobsHtml(jobs, editing = null) {
  if (!jobs.length) return '<p class="activity-dim">No jobs yet. Give one in any chat: "From now on, you own my inbox: tell me about money, legal and university mail; nothing else."</p>';
  return jobs.map(j => (editing === j.n
    ? `<div class="open-job is-editing" data-job="${j.n}"><textarea class="memory-input open-job-text" rows="2" data-job-text>${escapeHtml(j.text)}</textarea><div class="open-job-actions"><button type="button" class="btn sm primary" data-job-save="${j.n}">Save</button><button type="button" class="btn sm ghost" data-job-cancel>Cancel</button></div></div>`
    : `<div class="open-job" data-job="${j.n}"><span class="open-job-text">${escapeHtml(j.text)}</span><div class="open-job-actions"><button type="button" class="btn sm" data-job-change="${j.n}">Change</button><button type="button" class="btn sm" data-job-remove="${j.n}">Remove</button></div></div>`)).join('');
}

export function rowsHtml(rows) {
  if (!rows.length) return '<p class="activity-dim">Nothing followed yet. Say it in any chat ("keep an eye on…", "track this"), or Track it in Applications.</p>';
  return `<div class="apps-track-wrap"><table class="apps-track open-track"><tr><th>Kind</th><th>Name</th><th>Status</th><th>Next date</th><th>Golaam is</th><th></th></tr>${rows.map(r => `<tr class="is-${escapeHtml(r.ref?.type ?? 'row')}"><td class="apps-track-kind">${escapeHtml(r.kind)}</td><td class="apps-track-name">${escapeHtml(r.name)}</td><td><span class="apps-track-pill is-${escapeHtml(r.ref?.type ?? 'row')}">${escapeHtml(r.status)}</span></td><td>${escapeHtml(r.next ?? '')}</td><td class="apps-track-doing">${escapeHtml(r.doing ?? '')}</td><td>${closable(r) ? `<button type="button" class="activity-ghost" data-follow-close="${escapeHtml(r.ref.schedule)}">Close</button>` : ''}</td></tr>`).join('')}</table></div>`;
}

export function closedHtml(closed) {
  if (!closed.length) return '';
  return `<details class="open-closed"><summary>Closed · ${closed.length} <span class="activity-dim">(kept 30 days)</span></summary>${closed.map(c => `<div class="open-closed-row"><span>${escapeHtml(c.name)}</span><span class="activity-dim">${escapeHtml(c.status)} · ${escapeHtml(when(c.closedAt))}</span><button type="button" class="activity-ghost" data-follow-reopen="${escapeHtml(c.ref.schedule)}">Reopen</button></div>`).join('')}</details>`;
}

/** The tab. `rerender()` draws the Activity page again once something changed. */
export function createOpenView({ fetcher = fetch, addError = () => {}, rerender = () => {} } = {}) {
  let data = null;
  let editing = null;
  async function load() {
    try {
      const [t, j] = await Promise.all([fetcher('/api/applications/tracking').then(r => r.json()), fetcher('/api/activity/jobs').then(r => r.json())]);
      data = { rows: t.ok ? t.rows ?? [] : [], closed: t.ok ? t.closed ?? [] : [], jobs: j.ok ? j.jobs ?? [] : [] };
    } catch {
      if (!data) data = { rows: [], closed: [], jobs: [] };
    }
    rerender();
  }
  const post = async (url, body) => {
    try {
      const res = await fetcher(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) }).then(r => r.json());
      if (!res.ok) addError(res.error || 'That could not be done.');
    } catch {
      addError('That could not be done.');
    }
    await load();
  };
  return {
    load,
    count: () => data?.rows.length ?? 0,
    isEditing: () => editing !== null,
    html() {
      if (!data) return '<p class="activity-dim">Reading…</p>';
      return `<div class="open-view"><div class="activity-head">Jobs you gave Golaam</div>${jobsHtml(data.jobs, editing)}<div class="activity-head">What's open</div>${rowsHtml(data.rows)}${closedHtml(data.closed)}</div>`;
    },
    /** A click inside the page: true when it was one of this tab's. */
    async click(target, $page) {
      const hit = sel => target.closest(sel);
      let b;
      if ((b = hit('[data-follow-close]'))) { await post(`/api/activity/follow/${encodeURIComponent(b.dataset.followClose)}/close`); return true; }
      if ((b = hit('[data-follow-reopen]'))) { await post(`/api/activity/follow/${encodeURIComponent(b.dataset.followReopen)}/reopen`); return true; }
      if ((b = hit('[data-job-remove]'))) { await post('/api/activity/jobs', { action: 'remove', n: Number(b.dataset.jobRemove) }); return true; }
      if ((b = hit('[data-job-change]'))) { editing = Number(b.dataset.jobChange); rerender(); $page.querySelector('[data-job-text]')?.focus(); return true; }
      if (hit('[data-job-cancel]')) { editing = null; rerender(); return true; }
      if ((b = hit('[data-job-save]'))) {
        const text = $page.querySelector('[data-job-text]')?.value ?? '';
        editing = null;
        await post('/api/activity/jobs', { action: 'change', n: Number(b.dataset.jobSave), text });
        return true;
      }
      return false;
    },
  };
}
