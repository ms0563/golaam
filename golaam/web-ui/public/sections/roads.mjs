// ─────────────────────────────────────────────────────────────────────────────
// Applications: "Your roads" (board "Applications: find, check, track", 3.1,
// step 2c): the words both screens show, and the page's block
// ─────────────────────────────────────────────────────────────────────────────
// A road is a research run of kind "road" (src/commands/research/road.ts), so
// it comes with Research's own run list (GET /api/research), its steps with it
// (road.json, every quote already checked against its page). While it works,
// Activity has its live card; when done, "Read it" opens the whole road in its
// card through the report reader every research report uses (Ask about this,
// Save as). The terminal's /applications uses roadSummary() too.
// ─────────────────────────────────────────────────────────────────────────────
import { dayWords } from './job-steps.mjs';

const MARK = { met: '✓', here: '●', todo: '○', unknown: '○' };

/** The roads in a run list, newest first. */
export function roadsOf(jobs) {
  return (jobs ?? []).filter(j => j.kind === 'road').sort((a, b) => (b.started ?? 0) - (a.started ?? 0));
}

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** Board "Unchecked dates" (D1a): the mark on a Next date no official page gives, and its hover words (both screens). */
export const UNCHECKED = { words: 'date unchecked', why: 'No official page Golaam read gives this date. Check it before you rely on it.' };

/** A road's card in words: its name, a line about it, each step (✓ met, ● you are here, ○ to come), or how it stands. */
export function roadSummary(job) {
  const road = job.road;
  const title = road?.title || job.topic;
  if (job.status === 'running' || job.status === 'queued') {
    return { title, meta: '', steps: [], working: ['Working on it', job.stage, 'Activity shows what it reads'].filter(Boolean).join(' · '), following: false };
  }
  if (job.status === 'failed') return { title, meta: '', steps: [], working: `It did not finish: ${job.error ?? 'no reason was given.'}`, following: false };
  if (job.status === 'stopped') return { title, meta: '', steps: [], working: 'Stopped, as you asked.', following: false };
  if (!road?.steps?.length) return { title, meta: '', steps: [], working: 'Done, but its steps could not be laid out: read it for what was found.', following: false };
  // Followed (step 2d): the steps ticked done, by their place on the road (n = 1, 2, …).
  const ticked = new Set(job.follow?.done ?? []);
  const isDone = i => ticked.has(i + 1);
  const here = road.steps.findIndex((s, i) => s.status === 'todo' && !isDone(i));
  const notFound = road.steps.reduce((n, s) => n + (s.facts ?? []).filter(f => !f.confirmed).length, 0);
  const steps = road.steps.map((s, i) => {
    const done = isDone(i);
    const state = s.status === 'met' || done ? 'met' : i === here ? 'here' : s.status === 'todo' ? 'todo' : 'unknown';
    const line = done && s.status !== 'met' ? 'done' : s.next?.text ? `Next: ${s.next.text}${s.next.by ? `, by ${dayWords(s.next.by)}` : ''}` : s.forYou ?? '';
    // Marked only when checked and found wanting: a road written before the check has no `checked`.
    const unchecked = Boolean(!done && s.next?.text && s.next.by && s.next.checked === false);
    return { mark: MARK[state], state, title: s.title, line, n: i + 1, by: s.next?.by ?? '', done, unchecked };
  });
  const following = Boolean(job.follow);
  const reminder = following ? (job.follow.nextRunAt ? `Following · next reminder ${dayWords(job.follow.nextRunAt)}` : 'Following · no reminders left') : '';
  return {
    title,
    meta: [`${plural(road.steps.length, 'step')}, worked out for you`, notFound ? `${plural(notFound, 'fact')} not found on their page` : '', reminder].filter(Boolean).join(' · '),
    steps,
    working: '',
    following,
  };
}

/** The page's block. reportReader: the one every research report uses; activeSection(): polls only while open. */
export function createRoads({ host, block, reportReader, activeSection = () => '', fetcher = fetch }) {
  if (!host) return { refresh() {} };
  let timer = null;
  let reading = null;
  const el = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  };

  function draw(roads) {
    if (block) block.hidden = !roads.length;
    if (reading) return; // a road open in its reader stays as it is
    host.textContent = '';
    for (const job of roads.slice(0, 6)) {
      const s = roadSummary(job);
      const card = el('div', 'apps-road');
      const head = el('div', 'apps-road-head');
      head.append(el('span', 'apps-road-title', s.title));
      if (s.meta) head.append(el('span', 'apps-road-meta', s.meta));
      card.append(head);
      if (s.working) card.append(el('div', 'apps-road-working', s.working));
      for (const step of s.steps) {
        const row = el('div', `apps-road-step is-${step.state}`);
        if (s.following) {
          // Followed (step 2d): ticked as you go; a step ticked done is reminded no more.
          const tick = el('input', 'apps-road-tick');
          tick.type = 'checkbox';
          tick.id = `road-${job.id}-${step.n}`;
          tick.checked = step.done;
          tick.setAttribute('aria-label', `${step.title}: done`);
          tick.addEventListener('change', async () => {
            tick.disabled = true;
            try {
              await fetcher(`/api/research/step?${new URLSearchParams({ dir: job.dir, n: String(step.n), done: tick.checked ? '1' : '0' })}`, { method: 'POST' });
            } catch { /* the next refresh shows how it stands */ }
            void refresh();
          });
          row.append(tick);
        } else row.append(el('span', 'apps-road-mark', step.mark));
        const words = el('span', 'apps-road-words');
        words.append(el('span', 'apps-road-step-title', step.title));
        if (step.state === 'here') words.append(el('span', 'apps-road-here', ' · you are here'));
        if (step.line) words.append(el('span', 'apps-road-line', ` · ${step.line}`));
        if (step.unchecked) {
          const mark = el('span', 'apps-road-unc', UNCHECKED.words);
          mark.title = UNCHECKED.why;
          words.append(' ', mark);
        }
        row.append(words);
        card.append(row);
      }
      if (job.status === 'done') {
        const row = el('div', 'apps-road-actions');
        const read = el('button', 'btn ghost', 'Read it');
        read.type = 'button';
        read.addEventListener('click', async () => {
          try {
            const res = await fetcher(`/api/research/report?dir=${encodeURIComponent(job.dir)}`);
            if (!res.ok) return;
            const md = await res.text();
            reading = job.dir;
            host.textContent = '';
            const open = el('div', 'apps-road-open');
            host.append(open);
            reportReader.mount(open, job, md, () => { reading = null; void refresh(); });
          } catch { /* the card stays as it was */ }
        });
        row.append(read);
        // Follow this road (step 2d): its dated steps into Activity → Coming and the phone; or stop.
        if (job.road?.steps?.length) {
          const follow = el('button', s.following ? 'btn ghost' : 'btn primary', s.following ? 'Stop following' : 'Follow this road');
          follow.type = 'button';
          follow.addEventListener('click', async () => {
            follow.disabled = true;
            try {
              await fetcher(`/api/research/follow?${new URLSearchParams({ dir: job.dir, on: s.following ? '0' : '1' })}`, { method: 'POST' });
            } catch { /* the next refresh shows how it stands */ }
            void refresh();
          });
          row.append(follow);
          if (!s.following) row.append(el('span', 'apps-road-note', 'Reminds you 30, 7 and 1 day before each dated step, in Activity and on your phone.'));
        }
        card.append(row);
      }
      host.append(card);
    }
  }

  async function refresh() {
    try {
      const a = await (await fetcher('/api/research')).json();
      const roads = roadsOf(a.jobs);
      draw(roads);
      clearTimeout(timer);
      // While one works and the section is open, look again now and then.
      if (roads.some(j => j.status === 'running' || j.status === 'queued')) timer = setTimeout(() => { if (activeSection() === 'jobs') void refresh(); }, 8000);
    } catch { /* keep what is drawn */ }
  }

  return { refresh };
}
