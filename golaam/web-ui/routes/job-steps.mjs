// ─────────────────────────────────────────────────────────────────────────────
// Job search's six steps, read from its own files (board "Applications: find,
// check, track", 3.1, step 1)
// ─────────────────────────────────────────────────────────────────────────────
//   GET /api/job-steps  → { ok, facts }
// Job search's commands are instructions a model follows, and they keep their
// work in files in <home>/job-search (src/skills/bundled/jobSearch.ts). This
// only READS those files, never writes one (the user's answer 1: Job search's
// insides stay as they are; jobSearchFrozen.test.ts guards the commands). Where
// each step's state lives, as the commands themselves write it:
//   profile/0N-*.md               /setup fills them; a template still holds
//                                 "[YOUR_NAME]"-style blanks
//   portals/<board>/SKILL.md      the job boards /scrape searches
//   job_scraper/seen_jobs.json    /scrape: status "new"; /rank: "ranked"
//   cv/main_*.tex                 /apply's CV drafts (main_example.tex is the example)
//   job_search_tracker.csv        /outcome: each application's status and notes
//   documents/applications/*/interview_prep_*.md   /interview's notes
// "Quiet" is /outcome's own rule: an open application with no news for 10 days
// (from its date, or its latest dated note) and fewer than two follow-ups.
// The words for both screens: public/sections/job-steps.mjs.
// ─────────────────────────────────────────────────────────────────────────────
import fs from 'node:fs';
import path from 'node:path';

// /outcome's final statuses (skills/outcome/SKILL.md), with "_" written as a space.
const FINAL = new Set(['hired', 'rejected', 'no response', 'withdrawn', 'offer declined']);
const QUIET_DAYS = 10;
const BLANK = /\[[A-Z][A-Z0-9_]{2,}\]/;
const ISO_DAY = /\b(\d{4})-(\d{2})-(\d{2})\b/g;

const readText = file => { try { return fs.readFileSync(file, 'utf8'); } catch { return null; } };
const list = dir => { try { return fs.readdirSync(dir, { withFileTypes: true }); } catch { return []; } };
const dayMs = iso => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso ?? '');
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getTime() : NaN;
};

/** A spreadsheet's CSV: quoted fields may hold commas, quotes ("") and line breaks. */
export function parseCsv(text) {
  const rows = [];
  let row = [], field = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field); rows.push(row); row = []; field = '';
    } else field += c;
  }
  if (field || row.length) { row.push(field); rows.push(row); }
  return rows;
}

function profileFacts(dir) {
  const parts = list(path.join(dir, 'profile')).filter(e => e.isFile() && /^\d{2}-.+\.md$/.test(e.name));
  let filled = 0, updated = null;
  for (const e of parts) {
    const file = path.join(dir, 'profile', e.name);
    const text = readText(file);
    if (text === null || BLANK.test(text)) continue;
    filled++;
    const at = fs.statSync(file).mtimeMs;
    if (updated === null || at > updated) updated = at;
  }
  return { filled, of: parts.length, updated };
}

function seenFacts(dir) {
  let seen = {};
  try { seen = JSON.parse(readText(path.join(dir, 'job_scraper', 'seen_jobs.json')) ?? '{}').seen ?? {}; } catch { seen = {}; }
  let fresh = 0, ranked = 0, lastFound = null;
  for (const job of Object.values(seen)) {
    if (!job || typeof job !== 'object') continue;
    if (job.status === 'new') fresh++;
    if (job.status === 'ranked') ranked++;
    if (typeof job.first_seen === 'string' && !Number.isNaN(dayMs(job.first_seen)) && (!lastFound || job.first_seen > lastFound)) lastFound = job.first_seen;
  }
  return { found: { fresh, lastFound }, ranked };
}

function trackerFacts(dir, now) {
  const rows = parseCsv(readText(path.join(dir, 'job_search_tracker.csv')) ?? '');
  const [head, ...body] = rows;
  const col = name => (head ?? []).findIndex(h => h.trim().toLowerCase() === name);
  const [iDate, iStatus, iNotes] = [col('date'), col('status'), col('notes')];
  let open = 0, quiet = 0, decided = 0, interview = 0;
  for (const row of body) {
    if (row.every(f => !f.trim())) continue;
    const status = (row[iStatus] ?? '').trim().toLowerCase().replace(/_/g, ' ');
    if (FINAL.has(status)) { decided++; continue; }
    open++;
    if (status.includes('interview')) interview++;
    const notes = row[iNotes] ?? '';
    const days = [row[iDate] ?? '', ...[...notes.matchAll(ISO_DAY)].map(m => m[0])].map(d => dayMs(d.trim())).filter(ms => !Number.isNaN(ms));
    const followUps = (notes.match(/followed up \d{4}-\d{2}-\d{2}/gi) ?? []).length;
    if (days.length && now - Math.max(...days) >= QUIET_DAYS * 86_400_000 && followUps < 2) quiet++;
  }
  return { interview, results: { open, quiet, decided } };
}

/** What each of Job search's steps has today, from its files; nothing is written. */
export function readJobSearch(dir, now = Date.now()) {
  const set = list(dir).length > 0;
  const boards = list(path.join(dir, 'portals')).filter(e => e.isDirectory() && fs.existsSync(path.join(dir, 'portals', e.name, 'SKILL.md'))).length;
  const drafts = list(path.join(dir, 'cv')).filter(e => e.isFile() && /^main_.+\.tex$/i.test(e.name) && e.name.toLowerCase() !== 'main_example.tex').length;
  const prepared = list(path.join(dir, 'documents', 'applications')).filter(e => e.isDirectory() && list(path.join(dir, 'documents', 'applications', e.name)).some(f => /^interview_prep_.+\.md$/i.test(f.name))).length;
  const { found, ranked } = seenFacts(dir);
  const { interview, results } = trackerFacts(dir, now);
  return { set, profile: profileFacts(dir), boards, found, ranked, drafts, interview: { now: interview, prepared }, results };
}

export function createJobStepsRoutes({ home, now = () => Date.now() }) {
  const dir = path.join(home, 'job-search');
  return {
    async handle(req, res, url) {
      if (url.pathname !== '/api/job-steps' || req.method !== 'GET') return false;
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify({ ok: true, facts: readJobSearch(dir, now()) }));
      return true;
    },
  };
}
