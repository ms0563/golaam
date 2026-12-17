// ─────────────────────────────────────────────────────────────────────────────
// Activity → Scheduled: schedules, page watches and the heartbeat
// ─────────────────────────────────────────────────────────────────────────────
// Board 5 ("Scheduled, in Activity"): the Activity page's second tab. The list
// on the left, in two groups ("Every so often", "Golaam checks in"), each row
// with its switch; one of them in full on the right, with Run now, Pause and
// Change, and what it does, what it may do on its own, what happens when the
// computer was off, and its last runs.
//
// Board 6's chat card for a schedule or watch a chat set up is here too
// (scheduleCardHtml), so both draw a schedule in the same words.
//
// Change is not drawn on the board: it turns the same fields into inputs, in
// place, and saves with one button.
//
// Everything is read from and written through /api/activity (routes/activity.mjs
// → activity-cli.mjs → src/services/activity/schedules.ts).
// ─────────────────────────────────────────────────────────────────────────────

import { escapeHtml } from '../chat-format.mjs';
import { shortPath } from './workspace.mjs';
import { popupClosed, popupOpened } from './popup.mjs';

const svg = (d, size = 16) => `<svg viewBox="0 0 24 24" width="${size}" height="${size}" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
export const SCHEDULE_ICONS = {
  schedule: svg('<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>'),
  watch: svg('<path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>'),
  heartbeat: svg('<path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1-1.1a5.5 5.5 0 0 0-7.8 7.8L12 21l8.8-8.6a5.5 5.5 0 0 0 0-7.8z"/>'),
};
const CHECK_ICON = svg('<path d="M20 6L9 17l-5-5"/>', 14);
const SKIP_ICON = svg('<path d="M18 6L6 18M6 6l12 12"/>', 14);
const DOTS_ICON = svg('<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>', 14);

// ---------- words, as the boards write them ----------

/** "8:00 PM" today; "Mon 8:00 AM" on any other day. */
export function shortWhen(ms, now = Date.now()) {
  if (!ms) return '';
  const d = new Date(ms);
  const time = d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  return d.toDateString() === new Date(now).toDateString() ? time : `${d.toLocaleDateString(undefined, { weekday: 'short' })} ${time}`;
}

/** "bestbuy.ca" from its address. */
export function hostOf(url) {
  try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return url || ''; }
}

/** "every 30 min", "every hour", "every 2 hours". */
export function everyText(minutes) {
  const m = minutes || 60;
  if (m % 60) return `every ${m} min`;
  return m === 60 ? 'every hour' : `every ${m / 60} hours`;
}

/** "claude-opus-5-5" → "Claude Opus 5.5"; any other id as it is. */
export function prettyModelId(id) {
  if (!/^claude-/.test(id)) return id;
  return id.replace(/-\d{8}$/, '').split('-').map(p => (/^\d/.test(p) ? p : p[0].toUpperCase() + p.slice(1))).join(' ').replace(/(\d) (\d)/, '$1.$2');
}

/** "claude-opus-5" → "Claude Opus 5": the model a schedule runs on, if it was chosen. */
export function modelName(runsOn = {}) {
  const id = runsOn.ANTHROPIC_MODEL || runsOn.GOLAAM_CLOUD_MODEL_OVERRIDE || runsOn.OLLAMA_MODEL || runsOn.GOLAAM_COPILOT_MODEL || runsOn.GOLAAM_CHATGPTWEB_MODEL || '';
  return id ? prettyModelId(id) : '';
}

/** What a watch looks for, in words. */
export function lookingFor(s) {
  if (s.condition === 'contains') return `“${s.value}” on the page`;
  if (s.condition === 'price_below') return `a price under ${s.value}`;
  return 'any change';
}

/** The heartbeat's name on the page (Settings, Activity › Scheduled). */
export const HEARTBEAT_TITLE = 'Golaam keeps an eye out';

/** The row's second line: when it runs, and when next. */
export function whenLine(s, now = Date.now()) {
  if (s.kind === 'watch') return `Checks ${hostOf(s.url)} ${everyText(s.everyMinutes)} · no model used`;
  if (s.kind === 'heartbeat') {
    if (!s.enabled) return 'Off · checks in only when you turn it on';
    const quiet = s.state?.quiet?.day === dayKey(now) ? s.state.quiet.count : 0;
    return `${s.when}${quiet ? ` · ${quiet} quiet check${quiet === 1 ? '' : 's'} today` : ''}`;
  }
  // One time only (step 7's U7): its words already say when it runs, or that it has; never "paused" after it ran.
  if (s.once) return s.running ? `${s.when} · running now` : s.when;
  if (!s.enabled) return `${s.when} · paused`;
  if (s.running) return `${s.when} · running now`;
  return `${s.when}${s.nextRunAt ? ` · next ${shortWhen(s.nextRunAt, now)}` : ''}`;
}

function dayKey(ms) {
  const d = new Date(ms);
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
}

/** The row's third line: what happened last. */
export function lastLine(s, now = Date.now()) {
  if (s.kind === 'watch') {
    const w = s.state?.watch;
    if (!w?.lastCheckedAt) return 'Not checked yet';
    const found = w.error ? 'could not read the page' : w.matched ? (s.condition === 'change' ? 'it changed' : 'found it') : s.condition === 'change' ? 'no change' : 'not yet';
    return `Last check ${shortWhen(w.lastCheckedAt, now)} · ${found}`;
  }
  const runs = s.state?.runs ?? [];
  if (s.kind === 'heartbeat') {
    const spoke = runs.find(r => !r.quiet);
    return spoke ? `Last spoke up: ${shortWhen(spoke.at, now)} · “${spoke.summary}”` : 'Has not needed you yet';
  }
  return runs[0] ? `Last: ${shortWhen(runs[0].at, now)} · ${runs[0].summary}` : 'Not run yet';
}

/** "On its own it may": what runs without asking. */
export function mayText(s, home) {
  if (s.kind === 'watch') return 'Read the page. It uses no model and changes nothing; it only tells you.';
  // The look (src/services/activity/look.ts): its model has no tools; Golaam's code only reads.
  if (s.kind === 'heartbeat') return "Read your new mail, what you track and your list. It never sends, replies, moves or deletes anything; it changes only Golaam's own Tracking, with Undo, and tells you in Golaam's chat.";
  const folders = (s.allow ?? []).map(d => shortPath(d, home));
  return `Read web pages.${folders.length ? ` Save files in ${folders.join(', ')}.` : ''} Anything else asks you first, in One last look.`;
}

/** "If the computer was off". */
export function missedText(s) {
  if (s.kind === 'watch') return 'Look again when it is back.';
  if (s.kind === 'heartbeat') return 'Skip it, and check in at the next time.';
  return s.onMissed === 'skip' ? 'Skip it, and wait for the next time.' : 'Run once when it is back, not once for every missed day.';
}

/** Board 6's card in the chat: icon, title, when, and "scheduled" or "watching". */
export function scheduleCardHtml(s, now = Date.now()) {
  // A matter followed (board "One Golaam", step 2): who it waits on, where it is; following until closed.
  const followed = Boolean(s.road);
  const sub = followed ? `${s.road.card?.waiting ? `waiting on ${s.road.card.waiting} · ` : ''}in Activity › Open` : s.kind === 'watch' ? `${hostOf(s.url)} · ${everyText(s.everyMinutes)}` : `${s.when}${s.nextRunAt && s.enabled ? ` · next ${shortWhen(s.nextRunAt, now)}` : ''}`;
  const state = s.removed ? 'removed' : followed ? (s.road.closedAt ? 'closed' : 'following') : !s.enabled ? 'paused' : s.kind === 'watch' ? 'watching' : 'scheduled';
  return `<span class="sched-icon">${SCHEDULE_ICONS[s.kind] ?? SCHEDULE_ICONS.schedule}</span><div class="task-card-text"><div class="task-card-title">${escapeHtml(s.title)}</div><div class="task-card-state">${escapeHtml(sub)}</div></div><span class="task-card-where">${state}</span>`;
}

// ---------- Change: repeat as words, never cron ----------

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/** A cron the form can show as words, or null (then it is shown as "custom"). */
export function cronToForm(cron) {
  const m = /^(\d{1,2}) (\d{1,2}|\*) \* \* (\*|1-5|[0-6])$/.exec(String(cron ?? '').trim());
  if (!m) return { repeat: 'custom', time: '08:00', day: '1', cron: cron ?? '' };
  const [, min, hour, dow] = m;
  const time = `${String(hour === '*' ? 8 : hour).padStart(2, '0')}:${min.padStart(2, '0')}`;
  if (hour === '*') return dow === '*' ? { repeat: 'hour', time, day: '1', cron } : { repeat: 'custom', time, day: '1', cron };
  if (dow === '*') return { repeat: 'day', time, day: '1', cron };
  if (dow === '1-5') return { repeat: 'weekday', time, day: '1', cron };
  return { repeat: 'week', time, day: dow, cron };
}

/** The form's choice back to cron. */
export function formToCron({ repeat, time, day, cron }) {
  const [h, m] = String(time || '08:00').split(':').map(Number);
  if (repeat === 'hour') return `${m || 0} * * * *`;
  if (repeat === 'day') return `${m} ${h} * * *`;
  if (repeat === 'weekday') return `${m} ${h} * * 1-5`;
  if (repeat === 'week') return `${m} ${h} * * ${day}`;
  return String(cron ?? '').trim();
}

// ---------- the tab ----------

export function createScheduledView({ getHome, addError, refresh, openRun }) {
  let data = null;
  let selected = null;
  let editing = false;
  let confirmingRemove = false;
  let menuOpen = false;
  let busy = false;
  // The ⋯ menu is the one pop-up (popup.mjs, board "One look, one road", B): a press away or Esc closes it,
  // and opening it closes any other.
  const menuPopup = { contains: n => Boolean(n?.closest?.('.sched-menu-wrap')), close: () => setMenu(false) };
  function setMenu(open) {
    if (menuOpen === open) return;
    menuOpen = open;
    if (open) popupOpened(menuPopup);
    else popupClosed(menuPopup);
    refresh();
  }

  /** Every row the list shows: schedules and watches, then the heartbeat, always there to turn on. */
  const rows = () => {
    if (!data) return [];
    // The heartbeat, grown up: Golaam keeping an eye out (board "One Golaam", step 1).
    const heartbeat = data.heartbeat?.schedule ?? { id: 's_heartbeat', kind: 'heartbeat', title: HEARTBEAT_TITLE, enabled: false, state: { runs: [] }, when: '' };
    // What Golaam follows (a road, a tracked card, a matter) is in Activity › Open, not here: it has no run of its own
    // (board "One Golaam", step 2: here it showed a "Run now" and "Read web pages" that were not true of it).
    return [...data.items.filter(s => !s.road), { ...heartbeat, title: HEARTBEAT_TITLE, checklist: data.heartbeat?.checklist ?? '' }];
  };
  const count = () => rows().length;

  const toggle = s => `<button type="button" class="sched-switch${s.enabled ? ' is-on' : ''}" role="switch" aria-checked="${s.enabled}" aria-label="${s.enabled ? 'Pause' : 'Turn on'} ${escapeHtml(s.title)}" data-sched-toggle="${escapeHtml(s.id)}"><span></span></button>`;
  const iconBox = kind => `<span class="sched-icon">${SCHEDULE_ICONS[kind] ?? SCHEDULE_ICONS.schedule}</span>`;

  function row(s) {
    return `<div class="sched-row${s.id === selected ? ' is-on' : ''}${s.enabled ? '' : ' is-off'}" data-sched-select="${escapeHtml(s.id)}" role="button" tabindex="0">${iconBox(s.kind)}<div class="sched-row-text"><div class="sched-row-title">${escapeHtml(s.title)}</div><div class="sched-row-when">${escapeHtml(whenLine(s))}</div><div class="sched-row-last">${escapeHtml(lastLine(s))}</div></div>${toggle(s)}</div>`;
  }

  function html() {
    if (!data) return '<p class="section-note">Reading what is scheduled…</p>';
    const all = rows();
    if (!selected || !all.some(s => s.id === selected)) selected = all[0]?.id ?? null;
    const regular = all.filter(s => s.kind !== 'heartbeat');
    const checksIn = all.filter(s => s.kind === 'heartbeat');
    const list = (regular.length ? `<div class="activity-head">Every so often</div>${regular.map(row).join('')}` : `<div class="activity-head">Every so often</div><p class="sched-empty">Nothing yet. Ask in a chat: “every weekday at 8, check new job postings”, or “tell me when this page changes”.</p>`) +
      `<div class="activity-head">Golaam checks in</div>${checksIn.map(row).join('')}`;
    const s = all.find(x => x.id === selected);
    return `<div class="activity-page"><div class="activity-page-list sched-list">${list}</div><div class="activity-detail">${s ? (editing ? form(s) : detail(s)) : ''}</div></div>`;
  }

  function detail(s) {
    const field = (label, body) => `<div class="activity-field"><span class="activity-head">${label}</span>${body}</div>`;
    const meta = [
      s.kind === 'watch' ? `${everyText(s.everyMinutes).replace(/^e/, 'E')} · ${hostOf(s.url)}` : s.kind === 'heartbeat' && !s.enabled ? 'Off' : s.when,
      s.kind === 'schedule' && s.cwd ? `in ${shortPath(s.cwd, getHome())}` : '',
      s.kind === 'schedule' ? modelName(s.runsOn) : '',
    ].filter(Boolean).join(' · ');
    const pauseLabel = s.kind === 'heartbeat' ? (s.enabled ? 'Turn off' : 'Turn on') : s.enabled ? 'Pause' : 'Resume';
    const menu = s.kind === 'heartbeat' ? '' : `<div class="sched-menu-wrap"><button type="button" class="activity-ghost sched-dots" data-sched-menu aria-label="More" aria-expanded="${menuOpen}">${DOTS_ICON}</button>${menuOpen ? `<div class="sched-menu" role="menu"><button type="button" role="menuitem" data-sched-remove>Remove</button></div>` : ''}</div>`;
    const what = s.kind === 'watch'
      ? `<div>Looks at <a href="${escapeHtml(s.url)}" target="_blank" rel="noopener" title="${escapeHtml(s.url)}">${escapeHtml(hostOf(s.url))}</a> ${everyText(s.everyMinutes)} for ${escapeHtml(lookingFor(s))}, and tells you when it appears. Uses no model.</div>`
      : s.kind === 'heartbeat'
        ? (s.checklist?.trim() ? `<div class="sched-checklist">${escapeHtml(s.checklist.trim())}</div>` : `<div class="activity-dim">Your list is empty: it checks for anything in Activity that has waited for you over an hour. Add to it in Settings → Background.</div>`)
        : `<div class="sched-prompt">${escapeHtml(s.prompt ?? '')}</div>`;
    const runs = (s.state?.runs ?? []).filter(r => !r.quiet).slice(0, 5);
    const ok = r => !/^(Skipped|Missed|Could not start|Stopped|Did not finish)/.test(r.summary);
    const runRows = runs.map(r => `<${r.taskId ? `button type="button" data-sched-run="${escapeHtml(r.taskId)}"` : 'div'} class="sched-run${ok(r) ? '' : ' is-not'}">${ok(r) ? CHECK_ICON : SKIP_ICON}<span>${escapeHtml(`${shortWhen(r.at)} · ${r.summary}`)}</span></${r.taskId ? 'button' : 'div'}>`).join('');
    const quiet = s.kind === 'heartbeat' && s.state?.quiet?.day === dayKey(Date.now()) ? `<div class="activity-dim">${s.state.quiet.count} quiet check${s.state.quiet.count === 1 ? '' : 's'} today: nothing needed you.</div>` : '';
    const lastLabel = s.kind === 'watch' ? 'Last check' : s.kind === 'heartbeat' ? 'Last time it spoke up' : 'Last runs';
    const lastBody = s.kind === 'watch' ? `<div class="activity-dim">${escapeHtml(lastLine(s).replace(/^Last check /, ''))}${s.state?.watch?.error ? ` — ${escapeHtml(s.state.watch.error)}` : ''}</div>` : runRows + quiet || '<div class="activity-dim">Not yet.</div>';
    return `<div class="activity-detail-top">${iconBox(s.kind)}<div class="activity-detail-text"><div class="activity-detail-title">${escapeHtml(s.title)}</div><div class="activity-dim">${escapeHtml(meta)}</div></div>${menu}</div>` +
      (confirmingRemove ? `<div class="activity-stop-ask"><span>Remove it? It will not run again.</span><button type="button" class="activity-ghost" data-sched-keep>Keep it</button><button type="button" class="activity-ghost is-danger" data-sched-remove-yes>Remove</button></div>` : '') +
      `<div class="activity-actions"><button type="button" class="btn activity-primary" data-sched-now${busy ? ' disabled' : ''}>Run now</button><button type="button" class="activity-ghost" data-sched-toggle="${escapeHtml(s.id)}">${pauseLabel}</button><button type="button" class="activity-ghost" ${s.kind === 'heartbeat' ? 'data-open-settings="background"' : 'data-sched-change'}>Change</button></div>` +
      field('What it does', what) +
      field('On its own it may', `<div class="activity-dim">${escapeHtml(mayText(s, getHome()))}</div>`) +
      field('If the computer was off', `<div class="activity-dim">${escapeHtml(missedText(s))}</div>`) +
      field(lastLabel, lastBody);
  }

  function form(s) {
    const field = (label, body) => `<label class="activity-field sched-form-field"><span class="activity-head">${label}</span>${body}</label>`;
    const title = field('Title', `<input class="memory-input" data-f="title" value="${escapeHtml(s.title)}" maxlength="120">`);
    const save = `<div class="activity-actions"><button type="button" class="btn activity-primary" data-sched-save>Save</button><button type="button" class="activity-ghost" data-sched-cancel>Cancel</button></div>`;
    if (s.kind === 'watch') {
      const every = [15, 30, 60, 120, 240].map(m => `<option value="${m}"${m === s.everyMinutes ? ' selected' : ''}>${everyText(m).replace(/^e/, 'E')}</option>`).join('');
      return `<div class="activity-detail-title">Change</div>` + title +
        (s.condition === 'change' ? '' : field(s.condition === 'contains' ? 'Look for' : 'Under this price', `<input class="memory-input" data-f="value" value="${escapeHtml(s.value ?? '')}">`)) +
        field('How often', `<select class="memory-input" data-f="everyMinutes">${every}</select>`) + save;
    }
    const f = cronToForm(s.cron);
    const repeat = [['day', 'Every day'], ['weekday', 'Every weekday'], ['week', 'Every week'], ['hour', 'Every hour'], ['custom', 'Custom (cron)']]
      .map(([v, t]) => `<option value="${v}"${v === f.repeat ? ' selected' : ''}>${t}</option>`).join('');
    const days = DAYS.map((d, i) => `<option value="${i}"${String(i) === f.day ? ' selected' : ''}>${d}</option>`).join('');
    return `<div class="activity-detail-title">Change</div>` + title +
      `<div class="activity-field sched-form-field"><span class="activity-head">When</span><div class="sched-when">` +
        `<select class="memory-input" data-f="repeat">${repeat}</select>` +
        `<select class="memory-input" data-f="day"${f.repeat === 'week' ? '' : ' hidden'}>${days}</select>` +
        `<input class="memory-input" type="time" data-f="time" value="${f.time}"${f.repeat === 'hour' || f.repeat === 'custom' ? ' hidden' : ''}>` +
        `<input class="memory-input sched-cron" data-f="cron" value="${escapeHtml(f.cron)}" placeholder="0 8 * * 1-5"${f.repeat === 'custom' ? '' : ' hidden'}>` +
      `</div></div>` +
      field('What it does', `<textarea class="memory-textarea" data-f="prompt" rows="5">${escapeHtml(s.prompt ?? '')}</textarea>`) +
      `<div class="activity-field sched-form-field"><span class="activity-head">If the computer was off</span>` +
        `<label class="sched-radio"><input type="radio" name="sched-missed" value="once"${s.onMissed !== 'skip' ? ' checked' : ''}> Run once when it is back</label>` +
        `<label class="sched-radio"><input type="radio" name="sched-missed" value="skip"${s.onMissed === 'skip' ? ' checked' : ''}> Skip it, and wait for the next time</label></div>` +
      save;
  }

  async function post(id, action, patch) {
    busy = true;
    try {
      const res = await fetch(`/api/activity/schedules/${encodeURIComponent(id)}/${action}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(patch ? { patch } : {}),
      }).then(r => r.json());
      if (!res.ok) addError(res.error || 'That could not be changed.');
      return Boolean(res.ok);
    } catch {
      addError('That could not be changed.');
      return false;
    } finally {
      busy = false;
    }
  }

  async function setHeartbeat(enabled) {
    try {
      const res = await fetch('/api/activity/heartbeat', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ enabled }) }).then(r => r.json());
      if (!res.ok) addError(res.error || 'The heartbeat could not be changed.');
    } catch {
      addError('The heartbeat could not be changed.');
    }
  }

  async function load() {
    try {
      const res = await fetch('/api/activity/scheduled').then(r => r.json());
      if (res.ok) data = res;
    } catch { /* keep what is shown */ }
  }

  /** One handler for the tab's clicks; true when it was one of ours. */
  async function onClick(event, $root) {
    const hit = selector => event.target.closest(selector);
    const current = rows().find(s => s.id === selected);
    const toggleBtn = hit('[data-sched-toggle]');
    if (toggleBtn) {
      const s = rows().find(x => x.id === toggleBtn.dataset.schedToggle);
      if (!s) return true;
      if (s.kind === 'heartbeat') await setHeartbeat(!s.enabled);
      else await post(s.id, s.enabled ? 'pause' : 'resume');
      await load();
      refresh();
      return true;
    }
    const pick = hit('[data-sched-select]');
    if (pick && !editing) { selected = pick.dataset.schedSelect; confirmingRemove = false; if (menuOpen) { menuOpen = false; popupClosed(menuPopup); } refresh(); return true; }
    if (!current) return false;
    if (hit('[data-sched-now]')) {
      await post(current.id, 'run');
      await load();
      refresh();
      return true;
    }
    if (hit('[data-sched-change]')) {
      editing = true; if (menuOpen) { menuOpen = false; popupClosed(menuPopup); } refresh();
      return true;
    }
    if (hit('[data-sched-cancel]')) { editing = false; refresh(); return true; }
    if (hit('[data-sched-save]')) {
      const val = f => $root.querySelector(`[data-f="${f}"]`)?.value;
      const patch = { title: val('title') };
      if (current.kind === 'watch') {
        if (current.condition !== 'change') patch.value = val('value');
        patch.everyMinutes = Number(val('everyMinutes'));
      } else {
        patch.cron = formToCron({ repeat: val('repeat'), time: val('time'), day: val('day'), cron: val('cron') });
        patch.prompt = val('prompt');
        patch.onMissed = $root.querySelector('input[name="sched-missed"]:checked')?.value ?? 'once';
      }
      if (await post(current.id, 'change', patch)) editing = false;
      await load();
      refresh();
      return true;
    }
    if (hit('[data-sched-menu]')) { setMenu(!menuOpen); return true; }
    if (hit('[data-sched-remove]')) { confirmingRemove = true; menuOpen = false; popupClosed(menuPopup); refresh(); return true; }
    if (hit('[data-sched-keep]')) { confirmingRemove = false; refresh(); return true; }
    if (hit('[data-sched-remove-yes]')) {
      confirmingRemove = false;
      await post(current.id, 'remove');
      selected = null;
      await load();
      refresh();
      return true;
    }
    const run = hit('[data-sched-run]');
    if (run) { openRun(run.dataset.schedRun); return true; }
    return false;
  }

  /** The form's When row: show the inputs its repeat needs. */
  function onChange(event, $root) {
    if (event.target.dataset?.f !== 'repeat') return;
    const repeat = event.target.value;
    const show = (f, on) => { const el = $root.querySelector(`[data-f="${f}"]`); if (el) el.hidden = !on; };
    show('day', repeat === 'week');
    show('time', repeat !== 'hour' && repeat !== 'custom');
    show('cron', repeat === 'custom');
  }

  return {
    html,
    load,
    count,
    loaded: () => data !== null,
    onClick,
    onChange,
    select: id => { selected = id; editing = false; confirmingRemove = false; },
    isEditing: () => editing,
    find: id => data?.items.find(s => s.id === id) ?? null,
  };
}

// ---------- Settings → Background (board 7) ----------

/** "Windows", "your Mac", or "the computer": where "With the computer" starts. */
function signInPlace() {
  const ua = typeof navigator === 'undefined' ? '' : navigator.userAgent;
  return /Windows/.test(ua) ? 'Windows' : /Mac OS X|Macintosh/.test(ua) ? 'your Mac' : 'the computer';
}

// Every 3 hours is the look's own default (board "Apply and after", M2a); a choice the list did not have showed "Every 30 min".
export const HEARTBEAT_EVERY = [30, 60, 120, 180, 240];

/**
 * Which mailbox the look reads, and where it is set (board "Mail at the desk", M2a):
 * Settings › Your mail (sections/your-mail.mjs) is the one place.
 */
export function readsYourMail(mail) {
  const address = mail?.account && mail.passwordSet ? mail.account.address : '';
  return address
    ? `<div class="bg-mail"><div class="bg-mail-saved"><span>Reads Your mail · ${escapeHtml(address)}</span><button type="button" class="btn sm" data-open-settings="mail">Change in Your mail</button></div></div>`
    : `<div class="bg-mail"><div class="bg-mail-saved"><span>Your mail is not set: the look has nothing to read.</span><button type="button" class="btn sm" data-open-settings="mail">Set it in Your mail</button></div></div>`;
}

export function createBackgroundPanel({ $root, addError }) {
  let data = null;
  let loadError = '';
  let savedNote = '';
  /** The list as typed and not yet saved: kept when anything else redraws the panel. */
  let draft = null;
  /** Which mailbox the look reads: set in Settings › Your mail (board "Mail at the desk"). */
  let mail = null;

  const toggle = (on, attr) => `<button type="button" class="sched-switch${on ? ' is-on' : ''}" role="switch" aria-checked="${on}" ${attr}><span></span></button>`;
  const choice = (value, title, sub, on) => `<label class="bg-choice${on ? ' is-on' : ''}"><input type="radio" name="bg-runmode" value="${value}"${on ? ' checked' : ''}><span class="bg-radio" aria-hidden="true"></span><span><span class="bg-choice-title">${title}</span><span class="bg-choice-sub">${sub}</span></span></label>`;

  function render() {
    if (!$root) return;
    if (!data) {
      $root.innerHTML = loadError ? `<p class="memory-status">${escapeHtml(loadError)} <button type="button" class="link-btn inline" data-bg-retry>Try again</button></p>` : '<p class="memory-status">Reading…</p>';
      return;
    }
    const hb = data.heartbeat;
    const every = HEARTBEAT_EVERY.map(m => `<option value="${m}"${m === hb.everyMinutes ? ' selected' : ''}>${everyText(m).replace(/^e/, 'E')}</option>`).join('');
    const brief = hb.briefing ?? { enabled: true, at: '08:00' };
    $root.innerHTML =
      `<div class="activity-head">Golaam runs</div>` +
      choice('open', 'While Golaam is open', 'Schedules and watches run while the terminal or Golaam-Web is open. Missed ones run once when you open it again.', data.runMode !== 'computer') +
      choice('computer', 'With the computer', `Starts quietly when you sign in to ${signInPlace()}, and keeps going with nothing open. A closed or sleeping laptop runs nothing; missed runs happen once when it wakes.`, data.runMode === 'computer') +
      `<div class="bg-heartbeat-head"><span class="activity-head">${HEARTBEAT_TITLE}</span>${toggle(hb.enabled, `data-bg-heartbeat aria-label="${HEARTBEAT_TITLE}"`)}</div>` +
      `<p class="bg-note">Every few hours Golaam reads what is new in your mail, checks it against what you track and your list, and tells you in its chat when something needs you. It only reads: it never sends, replies, moves or deletes anything by itself.</p>` +
      readsYourMail(mail) +
      `<div class="bg-row"><span>How often</span><select class="memory-input" data-bg-every>${every}</select></div>` +
      `<div class="bg-row"><span>Only between</span><input class="memory-input" type="time" data-bg-start value="${escapeHtml(hb.activeHours.start)}"><span class="bg-and">and</span><input class="memory-input" type="time" data-bg-end value="${escapeHtml(hb.activeHours.end)}"></div>` +
      `<div class="bg-row"><span>Daily briefing</span><input class="memory-input" type="time" data-bg-brief-at value="${escapeHtml(brief.at)}">${toggle(brief.enabled, 'data-bg-brief aria-label="Daily briefing"')}<span class="bg-and">only on days with something to say</span></div>` +
      `<label class="bg-list"><span>Jobs you gave Golaam</span><textarea class="bg-checklist" data-bg-checklist rows="5" spellcheck="false">${escapeHtml(draft ?? data.heartbeat.checklist ?? '')}</textarea></label>` +
      `<p class="bg-note">One job a line: what Golaam looks after, what to tell you, what not to. You can also give one by saying it in any chat; they are all in Activity › Open. Golaam starts with a few of its own, yours to change.</p>` +
      `<div class="memory-actions"><button type="button" class="btn" data-bg-save-list>Save the list</button><span class="memory-status">${escapeHtml(savedNote)}</span></div>`;
  }

  async function load() {
    // "Reading…" while it loads, not an empty panel (found 2026-10-22).
    if (!data) render();
    try {
      const [res, m] = await Promise.all([fetch('/api/activity/scheduled').then(r => r.json()), fetch('/api/activity/mail').then(r => r.json()).catch(() => null)]);
      if (res.ok) { data = res; loadError = ''; } else loadError = res.error || 'Background settings could not be read.';
      if (m?.ok) mail = m;
    } catch {
      loadError = 'Background settings could not be read.';
    }
    render();
  }

  async function post(url, body) {
    try {
      const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then(r => r.json());
      if (!res.ok) { addError(res.error || 'That could not be saved.'); return false; }
      return true;
    } catch {
      addError('That could not be saved.');
      return false;
    }
  }

  const heartbeat = body => post('/api/activity/heartbeat', body);
  $root?.addEventListener('click', async event => {
    if (event.target.closest('[data-bg-retry]')) { void load(); return; }
    if (event.target.closest('[data-bg-heartbeat]')) {
      if (await heartbeat({ enabled: !data.heartbeat.enabled })) savedNote = '';
      await load();
      return;
    }
    if (event.target.closest('[data-bg-brief]')) {
      const brief = data.heartbeat.briefing ?? { enabled: true, at: '08:00' };
      await heartbeat({ briefing: { enabled: !brief.enabled, at: brief.at } });
      await load();
      return;
    }
    if (event.target.closest('[data-bg-save-list]')) {
      const checklist = $root.querySelector('[data-bg-checklist]').value;
      if (await heartbeat({ checklist })) { savedNote = 'Saved.'; draft = null; }
      await load();
    }
  });
  $root?.addEventListener('input', event => {
    if (event.target.matches('[data-bg-checklist]')) { draft = event.target.value; savedNote = ''; }
  });
  $root?.addEventListener('change', async event => {
    const t = event.target;
    if (t.name === 'bg-runmode') {
      await post('/api/activity/runmode', { runMode: t.value });
      await load();
    } else if (t.matches('[data-bg-every]')) {
      await heartbeat({ everyMinutes: Number(t.value) });
      await load();
    } else if (t.matches('[data-bg-start], [data-bg-end]')) {
      const start = $root.querySelector('[data-bg-start]').value;
      const end = $root.querySelector('[data-bg-end]').value;
      if (start && end) await heartbeat({ activeHours: { start, end } });
      await load();
    } else if (t.matches('[data-bg-brief-at]') && t.value) {
      const brief = data.heartbeat.briefing ?? { enabled: true, at: '08:00' };
      await heartbeat({ briefing: { enabled: brief.enabled, at: t.value } });
      await load();
    }
  });

  return { drawBackground: load };
}
