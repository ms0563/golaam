// ─────────────────────────────────────────────────────────────────────────────
// Job search's six steps, in plain view (board "Applications: find, check,
// track", 3.1, step 1): the words both screens show, and the page's rows
// ─────────────────────────────────────────────────────────────────────────────
// The facts come from GET /api/job-steps (routes/job-steps.mjs), which only
// reads Job search's own files. Each step's button puts its command in the box,
// as the section's chips always have (sections/rail.mjs): every one of them
// may want words after it. The terminal's /applications uses jobSteps() too
// (golaam/terminal/applications-door.ts), so the two screens say the same.
// ─────────────────────────────────────────────────────────────────────────────

export const JOB_STEPS = [
  { n: 1, name: 'Your profile', cmd: '/setup' },
  { n: 2, name: 'Find postings', cmd: '/scrape' },
  { n: 3, name: 'Shortlist', cmd: '/rank' },
  { n: 4, name: 'Apply', cmd: '/apply' },
  { n: 5, name: 'Interview', cmd: '/interview' },
  { n: 6, name: 'Results', cmd: '/outcome' },
];

/** "18 Oct", as this computer writes a day; from "2026-10-18" or a time in ms. */
export function dayWords(when) {
  let d;
  if (typeof when === 'number') d = new Date(when);
  else {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(when ?? '');
    if (!m) return '';
    d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  }
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
}

const joined = parts => parts.filter(Boolean).join(' · ');

function profileStep({ filled, of, updated }) {
  if (!filled) return { line: 'not set up yet: from your CV, your documents or a few questions', button: 'Set up' };
  if (filled < of) return { line: `${filled} of ${of} parts filled`, button: 'Finish' };
  return { line: joined([`ready · ${of} part${of === 1 ? '' : 's'}`, updated ? `updated ${dayWords(updated)}` : '']), button: 'Update' };
}

function findStep({ boards, found }) {
  if (!found.lastFound) return { line: boards ? `${boards} job board${boards === 1 ? '' : 's'} · not looked yet` : 'not looked yet', button: 'Find now' };
  return { line: joined([boards ? `${boards} job board${boards === 1 ? '' : 's'}` : '', `last looked ${dayWords(found.lastFound)}`, found.fresh ? `${found.fresh} new` : 'nothing new']), button: 'Find now' };
}

function shortlistStep({ ranked, found }) {
  if (ranked) return { line: `${ranked} ranked`, button: 'Rank' };
  if (found.fresh) return { line: `${found.fresh} waiting to be ranked`, button: 'Rank' };
  return { line: 'nothing to rank yet', button: 'Rank' };
}

function resultsStep({ open, quiet, decided }) {
  if (!open && !decided) return { line: 'nothing applied for yet', button: 'Record' };
  return { line: joined([open ? `${open} open` : '', quiet ? `${quiet} quiet for 10+ days` : '', decided ? `${decided} decided` : '']), button: 'Record' };
}

/** The six steps, each with what it has today and its button's words. */
export function jobSteps(facts) {
  const says = [
    profileStep(facts.profile),
    findStep(facts),
    shortlistStep(facts),
    { line: facts.drafts ? `${facts.drafts} drafted` : 'none yet: pick one from your shortlist', button: 'Apply to one' },
    { line: facts.interview.now ? joined([`${facts.interview.now} at the interview stage`, facts.interview.prepared ? `${facts.interview.prepared} prepared` : '']) : 'none yet', button: 'Prepare' },
    resultsStep(facts.results),
  ];
  return JOB_STEPS.map((step, i) => ({ ...step, ...says[i] }));
}

/** The page's rows: number, name, what it has, a button that puts the command in the box. */
export function drawJobSteps(host, facts, putInBox) {
  if (!host) return;
  host.textContent = '';
  for (const step of jobSteps(facts)) {
    const row = document.createElement('div');
    row.className = 'job-step';
    const n = document.createElement('span');
    n.className = 'job-step-n';
    n.textContent = String(step.n);
    const name = document.createElement('span');
    name.className = 'job-step-name';
    name.textContent = step.name;
    const line = document.createElement('span');
    line.className = 'job-step-line';
    line.textContent = step.line;
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'btn ghost job-step-btn';
    button.textContent = step.button;
    button.title = `Puts ${step.cmd} in the box`;
    button.addEventListener('click', () => putInBox(step.cmd));
    row.append(n, name, line, button);
    host.append(row);
  }
}

/** Asks the server for the facts and draws them; a failed answer leaves what was there. */
export async function refreshJobSteps(host, putInBox, fetcher = fetch) {
  try {
    const answer = await (await fetcher('/api/job-steps')).json();
    if (answer?.ok) drawJobSteps(host, answer.facts, putInBox);
  } catch { /* the section still has its commands */ }
}
