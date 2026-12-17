// ─────────────────────────────────────────────────────────────────────────────
// Applications: Tracking, one tracker for jobs and studies (board "Applications:
// find, check, track", 3.1, step 4)
// ─────────────────────────────────────────────────────────────────────────────
//   GET /api/applications/tracking → { ok, rows: [{ kind, name, status, next, doing, ref }] }
// Read only, from what is already kept elsewhere: the roads followed and the
// cards tracked are Activity's schedules (schedules.ts: a followed road; a
// tracked card, a one-step road keeping its card), and Job search's own
// applications are its tracker file (job_search_tracker.csv, /outcome's),
// read here and never written: Job search's insides stay as they are.
// ─────────────────────────────────────────────────────────────────────────────

import fs from 'node:fs';
import path from 'node:path';
import { parseCsv } from './job-steps.mjs';

const DAY = 86_400_000;
const FINAL = new Set(['hired', 'rejected', 'no response', 'withdrawn', 'offer declined']);
const REMIND_DAYS = [30, 7, 1];
const at = iso => new Date(`${iso}T12:00:00`).getTime();
const shortDay = ms => new Date(ms).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const capital = s => (s ? s[0].toUpperCase() + s.slice(1) : s);

/** The rows: roads followed, cards tracked, Job search's open applications, in that order. */
export function trackingRows({ schedules = [], tracker = '', now = Date.now() }) {
  const today = new Date(now);
  const startOfDay = new Date(today.getFullYear(), today.getMonth(), today.getDate(), 12).getTime();
  const roads = [];
  const cards = [];
  // The pages watched (Activity's page watches): a tracked card whose own page is one says so (step 4d).
  const href = u => { try { return new URL(u).href; } catch { return ''; } };
  const watched = new Set(schedules.filter(s => s.kind === 'watch' && s.url).map(s => href(s.url)));
  for (const s of schedules) {
    const r = s.road;
    if (!r) continue;
    // Closed (board "One Golaam", step 2): not a row; closedRows lists it, kept 30 days.
    if (r.closedAt) continue;
    const undone = r.steps.filter(st => !st.done);
    const dated = undone.filter(st => st.by && at(st.by) >= startOfDay).sort((a, b) => at(a.by) - at(b.by));
    // A matter followed from a chat: its next dated step whatever its place, its status the look's words or who you wait on.
    if (r.card?.source === 'chat') {
      const next = dated[0];
      const ahead = next ? (next.remind ?? REMIND_DAYS).map(d => at(next.by) - d * DAY).filter(ms => ms >= startOfDay) : [];
      cards.push({
        kind: capital(r.card.kind) || 'Matter',
        name: r.card.name,
        status: r.newsLabel ? r.newsLabel : !undone.length ? 'done' : r.card.waiting ? `waiting on ${r.card.waiting}` : 'open',
        next: next ? `${shortDay(at(next.by))} · ${Math.max(0, Math.round((at(next.by) - startOfDay) / DAY))} days` : '',
        doing: [ahead.length ? `reminds you ${ahead.map(shortDay).join(', ')}` : '', watched.has(href(r.card.url)) ? 'watching its page' : ''].filter(Boolean).join(' · '),
        ref: { type: 'matter', name: r.card.name, url: r.card.url, schedule: s.id, watching: watched.has(href(r.card.url)) },
      });
      continue;
    }
    if (r.card) {
      // Its deadline is applying's, the last step (board "Prepare": what to send comes first).
      const by = r.steps.at(-1)?.by ?? '';
      // The step's own reminder days when it has them (a follow-up: on the day), else a deadline's.
      const ahead = by ? (r.steps.at(-1)?.remind ?? REMIND_DAYS).map(d => at(by) - d * DAY).filter(ms => ms >= startOfDay) : [];
      // Board "Prepare" (3): a person written to waits for a reply; its follow-up reminded on the day.
      const person = r.card.kind === 'person';
      cards.push({
        kind: capital(r.card.kind) || 'Option',
        name: r.card.name,
        // Board "Prepare": with a checklist, how far along it is.
        // The look's news first (a message said so, with its proof): "interview · 4 Nov" (activity-cli newsLabel).
        status: r.newsLabel ? r.newsLabel : person ? (undone.length ? 'waiting for a reply' : 'replied') : !undone.length ? 'done' : r.steps.length > 1 ? `preparing · ${r.steps.length - undone.length} of ${r.steps.length}` : 'preparing',
        next: by ? `${shortDay(at(by))} · ${Math.max(0, Math.round((at(by) - startOfDay) / DAY))} days` : 'no date given',
        doing: [!undone.length ? '' : ahead.length ? `reminds you ${ahead.map(shortDay).join(', ')}${person ? ' to follow up' : ''}` : by ? 'no reminders left' : 'nothing dated to remind you of', watched.has(href(r.card.url)) ? 'watching its page' : ''].filter(Boolean).join(' · '),
        ref: { type: 'card', dir: r.dir, name: r.card.name, url: r.card.url, schedule: s.id, watching: watched.has(href(r.card.url)) },
      });
      continue;
    }
    const here = undone[0];
    const next = dated[0];
    roads.push({
      kind: 'Road',
      name: r.title,
      status: here ? `step ${here.n} of ${r.steps.length}` : 'every step met',
      next: next ? `${next.text || next.title} by ${shortDay(at(next.by))}` : '',
      doing: dated.length ? `reminding you of ${plural(dated.length, 'dated step')}` : 'nothing dated to remind you of',
      ref: { type: 'road', dir: r.dir },
    });
  }
  // Job search's own file: the applications still open (its final statuses are /outcome's).
  const [head, ...body] = parseCsv(tracker);
  const col = name => (head ?? []).findIndex(h => h.trim().toLowerCase() === name);
  const [iCompany, iRole, iStatus, iNotes] = [col('company'), col('role'), col('status'), col('notes')];
  const jobs = [];
  for (const row of body) {
    if (row.every(f => !f.trim())) continue;
    const status = (row[iStatus] ?? '').trim().replace(/_/g, ' ');
    if (!status || FINAL.has(status.toLowerCase())) continue;
    const coming = [...(row[iNotes] ?? '').matchAll(/\b\d{4}-\d{2}-\d{2}\b/g)].map(m => at(m[0])).filter(ms => !Number.isNaN(ms) && ms >= startOfDay).sort((a, b) => a - b);
    jobs.push({
      kind: 'Job',
      name: [row[iRole], row[iCompany]].map(v => (v ?? '').trim()).filter(Boolean).join(', '),
      status,
      next: coming.length ? shortDay(coming[0]) : '',
      doing: /interview/i.test(status) ? '/interview to prepare' : '/outcome when you hear back',
      ref: { type: 'job' },
    });
  }
  return [...roads, ...cards, ...jobs];
}

/** What was followed and closed (S2a: kept 30 days, the runner removes it then), newest first. */
export function closedRows({ schedules = [] }) {
  return schedules
    .filter(s => s.road?.closedAt)
    .sort((a, b) => b.road.closedAt - a.road.closedAt)
    .map(s => ({ kind: capital(s.road.card?.kind) || 'Road', name: s.road.card?.name ?? s.road.title, status: s.road.newsLabel || 'closed', closedAt: s.road.closedAt, ref: { type: s.road.card?.source === 'chat' ? 'matter' : s.road.card ? 'card' : 'road', schedule: s.id } }));
}

// ─── Add to my calendar (board "Prepare", P1a): the dates as a file any calendar opens ───────────────
// RFC 5545: lines end CRLF; text escapes \ ; , and newlines; a line over 75 octets folds with a space.
const icsText = s => String(s ?? '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
function fold(line) {
  const out = [];
  let rest = line;
  while (Buffer.byteLength(rest) > 75) {
    let cut = 75;
    while (Buffer.byteLength(rest.slice(0, cut)) > (out.length ? 74 : 75)) cut--;
    out.push((out.length ? ' ' : '') + rest.slice(0, cut));
    rest = rest.slice(cut);
  }
  out.push((out.length ? ' ' : '') + rest);
  return out.join('\r\n');
}
const ymd = iso => iso.replace(/-/g, '');
const dayAfter = iso => { const d = new Date(`${iso}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + 1); return d.toISOString().slice(0, 10).replace(/-/g, ''); };

/**
 * Each dated step still to do, from Activity's own schedules (roads followed, cards tracked): a whole-day
 * event with a reminder the day before; a date no official page gives says so. `only`: one schedule's.
 * Activity keeps reminding you as before; this is the same dates, for your own calendar.
 */
export function calendarFile({ schedules = [], now = Date.now(), only = '' }) {
  const stamp = new Date(now).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Golaam-Next//Applications//EN', 'CALSCALE:GREGORIAN', 'X-WR-CALNAME:Golaam'];
  for (const s of schedules) {
    if (!s.road || (only && s.id !== only)) continue;
    for (const st of s.road.steps) {
      if (st.done || !/^\d{4}-\d{2}-\d{2}$/.test(st.by ?? '')) continue;
      const about = `${s.road.title}${st.unchecked ? ' · date unchecked: check it on the official page' : ''}`;
      lines.push(
        'BEGIN:VEVENT',
        `UID:${s.id}-${st.n}@golaam-next`,
        `DTSTAMP:${stamp}`,
        `DTSTART;VALUE=DATE:${ymd(st.by)}`,
        `DTEND;VALUE=DATE:${dayAfter(st.by)}`,
        `SUMMARY:${icsText(st.text || st.title)}`,
        `DESCRIPTION:${icsText(about)}`,
        ...(s.road.card?.url ? [`URL:${s.road.card.url}`] : []),
        'BEGIN:VALARM', 'ACTION:DISPLAY', 'TRIGGER:-P1D', `DESCRIPTION:${icsText(st.text || st.title)}`, 'END:VALARM',
        'END:VEVENT',
      );
    }
  }
  lines.push('END:VCALENDAR');
  return lines.map(fold).join('\r\n') + '\r\n';
}

/** listSchedules(): Activity's schedules (schedules.ts); home: golaam-next's home, Job search's folder in it. */
export function createTrackingRoutes({ home, listSchedules, now = () => Date.now() }) {
  const trackerFile = path.join(home, 'job-search', 'job_search_tracker.csv');
  return {
    async handle(req, res, url) {
      // Add to my calendar (board "Prepare"): every dated step, or one schedule's, as a calendar file.
      if (url.pathname === '/api/applications/calendar.ics' && req.method === 'GET') {
        const only = url.searchParams.get('schedule') ?? '';
        if (only && !/^[A-Za-z0-9_-]{1,64}$/.test(only)) { res.writeHead(400).end('Which schedule?'); return true; }
        const ics = calendarFile({ schedules: await listSchedules(), now: now(), only });
        res.writeHead(200, { 'Content-Type': 'text/calendar; charset=utf-8', 'Content-Disposition': 'attachment; filename="golaam-dates.ics"', 'Cache-Control': 'no-store' });
        res.end(ics);
        return true;
      }
      if (url.pathname !== '/api/applications/tracking' || req.method !== 'GET') return false;
      let tracker = '';
      try { tracker = fs.readFileSync(trackerFile, 'utf8'); } catch { /* Job search not set up: no job rows */ }
      const schedules = await listSchedules();
      const rows = trackingRows({ schedules, tracker, now: now() });
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify({ ok: true, rows, closed: closedRows({ schedules }) }));
      return true;
    },
  };
}
