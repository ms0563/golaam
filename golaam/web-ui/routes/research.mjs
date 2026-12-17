// ─────────────────────────────────────────────────────────────────────────────
// Golaam-Web's Research routes: listing, starting, deleting and reading runs
// ─────────────────────────────────────────────────────────────────────────────
// Moved out of server.js (One Road, step 4). Runs are the CLI's own jobs,
// read and started through list-research.mjs, so this holds no copy of what
// a run is; the listing is also the allow-list for deleting and reading one.
// Covered by research.test.mjs.
//
// The factory takes the folder list-research.mjs sits in and the project
// root it runs from, under the names the moved code already used.
// ─────────────────────────────────────────────────────────────────────────────

import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { runsOnFor } from './last-model.mjs';
import { saveName } from '../public/sections/report-reader.mjs';
import { openOnComputer } from './open-on-computer.mjs';

/** Board "After a research is done" (Make ▾): what slides and a spoken summary are served as. */
const MADE_KINDS = {
  pdf: 'application/pdf',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  mp3: 'audio/mpeg',
};

/** Board "Save as PDF, Word or Markdown": the kinds a report is saved as, and how each is served. */
const SAVE_KINDS = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  md: 'text/markdown; charset=utf-8',
};

/** What routes() returns for a path that is not one of Research's. */
const NOT_RESEARCH = Symbol('not a Research route');

/**
 * /research typed in a chat off the record (board "Off the record" v3, T6a): a
 * research keeps its report, and that chat promises nothing that lasts.
 */
export const RESEARCH_OFF_RECORD = "Research keeps its report, so it can't start off the record. Start it in a normal chat.";

/**
 * @param {{ dirname: string, projectRoot: string }} deps
 * `isOffRecord({ chat, session })`: the chat a /research was typed in (the page's
 * chat id, or the Next terminal's session) is off the record.
 */
export function createResearchRoutes({ dirname: __dirname, projectRoot: PROJECT_ROOT, attachDir = '', open = openOnComputer, isOffRecord = async () => false, talk = null, runsOn = () => ({}) }) {
  // Research jobs, spawned from the CLI's own job reader. Not cached: a run in
  // flight changes every few seconds, and this is polled only while the Reach
  // section is open.
  function runResearchHelper(args, ms = 30_000) {
    let late = false;
    return new Promise(resolve => {
      const script = path.join(__dirname, 'list-research.mjs');
      const bunCmd = process.platform === 'win32' ? 'bun.exe' : 'bun';
      const child = spawn(bunCmd, ['run', script, ...args], {
        cwd: PROJECT_ROOT,
        env: process.env,
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
      });
      let out = '';
      child.stdout.on('data', d => (out += d));
      child.on('error', () => resolve({ ok: false, jobs: [] }));
      const timer = setTimeout(() => {
        late = true;
        child.kill();
      }, ms);
      child.on('close', () => {
        clearTimeout(timer);
        try {
          resolve(JSON.parse(out));
        } catch {
          resolve(late ? { ok: false, jobs: [], error: 'It took too long and was stopped. Try again: a first PDF on a computer is the slowest.' } : { ok: false, jobs: [] });
        }
      });
    });
  }

  async function routes(req, res, url) {
    if (req.method === 'GET' && url.pathname === '/api/research') {
      const payload = await runResearchHelper([]);
      // The model a new run will use, for the start box's cost line (board "Research start box").
      const home = process.env.GOLAAM_CONFIG_DIR || path.join(os.homedir(), '.golaam-next');
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ...payload, runsOn: runsOnFor(home, null) }));
      return;
    }
    if (req.method === 'POST' && url.pathname === '/api/research/start') {
      const topic = (url.searchParams.get('topic') ?? '').trim();
      if (!topic) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'a topic is required' }));
        return;
      }
      const chat = url.searchParams.get('chat');
      const session = url.searchParams.get('session');
      // offRecord=1: the page's fresh chat switched off the record, listed only from its first message.
      const fresh = url.searchParams.get('offRecord') === '1';
      if (fresh || ((chat || session) && await isOffRecord({ chat: chat || null, session: session || null }).catch(() => false))) {
        res.writeHead(409, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, offRecord: true, error: RESEARCH_OFF_RECORD }));
        return;
      }
      // Validated here rather than trusted: these come from selects in a
      // browser, and the helper spawns a process with them.
      const args = ['start', topic];
      const rounds = Number(url.searchParams.get('rounds'));
      if (Number.isFinite(rounds) && rounds >= 1 && rounds <= 8) {
        args.push('--rounds', String(Math.round(rounds)));
      }
      const engine = url.searchParams.get('engine');
      if (engine === 'serper' || engine === 'exa') args.push('--engine', engine);
      const depth = url.searchParams.get('depth');
      if (depth === 'quick' || depth === 'proper') args.push('--depth', depth);
      // The model picked on the page, as plain ids and only as a pair: the run uses it when no
      // model has been chatted with yet (routes/last-model.mjs runsOnFor; found live 2026-11-13).
      const pickedProvider = url.searchParams.get('provider') ?? '';
      const pickedModel = url.searchParams.get('model') ?? '';
      const id = /^[A-Za-z0-9][\w.:@/-]{0,159}$/;
      if (id.test(pickedProvider) && id.test(pickedModel)) args.push('--provider', pickedProvider, '--model', pickedModel);
      // How it is narrowed (board "Narrow a research"): two flags, and a place or
      // language as typed, in any script, words only (nothing that reads as a command).
      if (url.searchParams.get('lastYear') === '1') args.push('--last-year');
      if (url.searchParams.get('academic') === '1') args.push('--academic');
      const place = (url.searchParams.get('place') ?? '').trim();
      if (place && /^[\p{L}\p{M}\p{N}][\p{L}\p{M}\p{N} ,.'’()-]{0,79}$/u.test(place)) args.push('--place', place);
      // A literature review or a paper draft, in one of the five reference styles (boards "Literature review", "Paper draft").
      const kind = url.searchParams.get('kind');
      if (kind === 'review' || kind === 'paper') {
        args.push('--kind', kind);
        const style = url.searchParams.get('style');
        if (['apa', 'mla', 'chicago', 'harvard', 'ieee'].includes(style)) args.push('--style', style);
      }
      // A road (board "Applications", 3.1, step 2c): what the box understood. The person's
      // profile is read by the helper from its own file, never sent in the address.
      // Options (step 4): the same, what the box understood. People to write to (board "Prepare", 3) too.
      if (kind === 'road' || kind === 'options' || kind === 'people') {
        args.push('--kind', kind);
        const target = (url.searchParams.get('target') ?? '').replace(/\s+/g, ' ').trim();
        if (target && target.length <= 600) args.push('--road-target', target);
      }
      // Their own sources (board "Research with your own sources"): http(s) links,
      // and files only from Golaam-Next's own attachments (what the page and the
      // terminal uploaded), never a path anywhere else on the computer.
      for (const link of url.searchParams.getAll('link').slice(0, 20)) {
        if (/^https?:\/\/\S+$/i.test(link) && link.length <= 2000) args.push('--link', link);
      }
      const attachRoot = attachDir ? path.resolve(attachDir) + path.sep : '';
      for (const file of url.searchParams.getAll('file').slice(0, 20)) {
        const full = path.resolve(file);
        if (attachRoot && full.startsWith(attachRoot) && fs.existsSync(full)) args.push('--file', full);
      }
      const payload = await runResearchHelper(args);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(payload));
      return;
    }
    // Steering a running run (board "Steer a research run"): a note in its
    // folder, left by the helper (researchJob.ts steerJob), which checks the
    // run and the words again. Only a run id and one of its ways get there; a
    // paper draft's outline (board "Paper draft") whole, the helper checks it too.
    if (req.method === 'POST' && url.pathname === '/api/research/steer') {
      const id = url.searchParams.get('id') ?? '';
      const action = url.searchParams.get('action') ?? '';
      const text = (url.searchParams.get('text') ?? '').slice(0, action === 'outline' ? 12_000 : 300);
      if (!/^\d{4}-\d{2}-\d{2}-\d{6}(-\d+)?$/.test(id) || !['more', 'skip', 'write', 'stop', 'outline'].includes(action)) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'No such run, or no such way to steer it.' }));
        return;
      }
      const payload = await runResearchHelper(['steer', id, action, ...(text ? [text] : [])]);
      res.writeHead(payload.ok ? 200 : 409, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(payload));
      return;
    }
    // Unlike /api/renders/clear — which forgets an INDEX and leaves every file
    // alone — this DELETES. Research runs are found by scanning their folder,
    // so there is no index to reset: forgetting one means removing it. The UI
    // confirms before calling this, and says "delete" rather than "clear",
    // because a button that destroys data must not borrow the word used by a
    // button that does not.
    if (req.method === 'POST' && url.pathname === '/api/research/delete') {
      const dir = url.searchParams.get('dir') ?? '';
      const all = url.searchParams.get('all') === '1';
      const { jobs } = await runResearchHelper([]);
      const known = jobs ?? [];

      // The listing is the allow-list, exactly as it is for reading a report:
      // a `dir` this server never enumerated is not deletable, so a crafted
      // query parameter cannot reach an arbitrary folder. Belt and braces, the
      // resolved path must also sit INSIDE the research root — a job whose own
      // record pointed elsewhere still could not escape it.
      const home = process.env.GOLAAM_CONFIG_DIR
        || path.join(os.homedir(), '.golaam-next');
      const root = path.resolve(path.join(home, 'reach', 'research'));
      const inRoot = p => {
        const abs = path.resolve(p);
        return abs !== root && abs.startsWith(root + path.sep);
      };

      // Compare RESOLVED paths, never the raw strings. The listing reports
      // Windows backslashes and a URL-encoded parameter arrives with forward
      // slashes — measured, `j.dir === dir` matched nothing and every
      // single-run delete failed while "delete all" worked.
      const same = (a, b) => {
        try {
          const x = path.resolve(a), y = path.resolve(b);
          return process.platform === 'win32'
            ? x.toLowerCase() === y.toLowerCase()
            : x === y;
        } catch { return false; }
      };
      const targets = all
        ? known.map(j => j.dir).filter(inRoot)
        : known.filter(j => same(j.dir, dir)).map(j => j.dir).filter(inRoot);

      if (!targets.length) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'no matching run' }));
        return;
      }
      const removed = [];
      for (const target of targets) {
        try {
          await fsp.rm(target, { recursive: true, force: true });
          removed.push(target);
        } catch { /* report what actually went, not what was attempted */ }
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, removed: removed.length }));
      return;
    }
    // Save as PDF, Word or Markdown (board "Save as PDF, Word or Markdown"):
    // POST makes it (the helper: src/services/documents/save.ts), GET saves
    // it. Only a finished run this server listed; a known kind; a look's name
    // of letters, digits and dashes (the helper picks the look itself).
    if (url.pathname === '/api/research/document' && (req.method === 'POST' || req.method === 'GET')) {
      const dir = url.searchParams.get('dir') ?? '';
      const as = url.searchParams.get('as') ?? '';
      const look = url.searchParams.get('look') ?? 'academic';
      if (!Object.hasOwn(SAVE_KINDS, as) || !/^[a-z0-9-]{1,40}$/.test(look)) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'No such kind of document, or no such look.' }));
        return;
      }
      const { jobs } = await runResearchHelper([]);
      const job = (jobs ?? []).find(j => j.dir === dir && j.report);
      if (!job) {
        res.writeHead(403).end('not a known finished run');
        return;
      }
      if (req.method === 'POST') {
        // A PDF is typeset twice where it has a contents list; the first on a
        // computer also caches its fonts (measured 45 s): seven minutes at most.
        const payload = await runResearchHelper(['document', job.dir, as, look], 7 * 60_000);
        // From the terminal: opened in the computer's own program, the one way every place opens a file.
        if (url.searchParams.get('open') === '1' && payload?.ok && payload.file) await open(payload.file);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(payload));
        return;
      }
      // Kept under the topic's own name (src/services/documents/save.ts).
      const name = saveName(job.topic).replace(/\.md$/, `.${as}`);
      const file = as === 'md' ? job.report : path.join(job.dir, 'documents', look, name);
      try {
        const bytes = await fsp.readFile(file);
        res.writeHead(200, { 'Content-Type': SAVE_KINDS[as], 'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(name)}` });
        res.end(bytes);
      } catch {
        res.writeHead(404).end('not made yet');
      }
      return;
    }
    // Dig deeper (board "After a research is done", A3a): a new run on one section
    // of a finished run this server listed; the helper builds its question and settings.
    if (req.method === 'POST' && url.pathname === '/api/research/deeper') {
      const from = url.searchParams.get('from') ?? '';
      const section = (url.searchParams.get('section') ?? '').replace(/\s+/g, ' ').trim();
      if (!section || section.length > 120 || /[\u0000-\u001f]/.test(section)) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'Say which section (120 characters at most).' }));
        return;
      }
      const { jobs } = await runResearchHelper([]);
      if (!(jobs ?? []).some(j => j.dir === from && j.report)) {
        res.writeHead(403).end('not a known finished run');
        return;
      }
      const payload = await runResearchHelper(['deeper', from, section]);
      res.writeHead(payload.ok ? 200 : 409, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(payload));
      return;
    }
    // Keep me updated (board "After a research is done", A2a): a finished run this
    // server listed, kept up to date every week or month (a schedule in Activity), or not.
    // Follow a road (board "Applications", 3.1, step 2d): reminders before its dated steps; a step ticked done.
    if (req.method === 'POST' && (url.pathname === '/api/research/follow' || url.pathname === '/api/research/step')) {
      const dir = url.searchParams.get('dir') ?? '';
      const following = url.pathname === '/api/research/follow';
      const n = url.searchParams.get('n') ?? '';
      // Board "Prepare": a tracked card's checklist, the card named.
      const card = (url.searchParams.get('name') ?? '').trim();
      if (card.length > 200) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'Which card?' }));
        return;
      }
      if (!following && !/^\d{1,3}$/.test(n)) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'Which step?' }));
        return;
      }
      const { jobs } = await runResearchHelper([]);
      if (!(jobs ?? []).some(j => j.dir === dir && j.report)) {
        res.writeHead(403).end('not a known finished run');
        return;
      }
      const args = following
        ? ['follow', dir, url.searchParams.get('on') === '1' ? 'on' : 'off']
        : ['step', dir, n, url.searchParams.get('done') === '1' ? 'done' : 'undone', ...(card ? [card] : [])];
      const payload = await runResearchHelper(args);
      res.writeHead(payload.ok ? 200 : 409, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(payload));
      return;
    }
    // "Not for me" and "Track it" (board "Applications", 3.1, step 4): one found card, by its name, of a finished run of this server's own.
    if (req.method === 'POST' && (url.pathname === '/api/research/dismiss' || url.pathname === '/api/research/track' || url.pathname === '/api/research/watch')) {
      const dir = url.searchParams.get('dir') ?? '';
      const name = (url.searchParams.get('name') ?? '').trim();
      if (!name || name.length > 200) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'Which card?' }));
        return;
      }
      const { jobs } = await runResearchHelper([]);
      if (!(jobs ?? []).some(j => j.dir === dir && j.report)) {
        res.writeHead(403).end('not a known finished run');
        return;
      }
      const payload = await runResearchHelper([url.pathname.split('/').pop(), dir, name, url.searchParams.get('on') === '1' ? 'on' : 'off']);
      res.writeHead(payload.ok ? 200 : 409, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(payload));
      return;
    }
    if (req.method === 'POST' && url.pathname === '/api/research/updates') {
      const dir = url.searchParams.get('dir') ?? '';
      const every = url.searchParams.get('every') ?? '';
      if (!['week', 'month', 'off'].includes(every)) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'Every week, every month, or off.' }));
        return;
      }
      const { jobs } = await runResearchHelper([]);
      if (!(jobs ?? []).some(j => j.dir === dir && j.report)) {
        res.writeHead(403).end('not a known finished run');
        return;
      }
      const payload = await runResearchHelper(['updates', dir, every]);
      res.writeHead(payload.ok ? 200 : 409, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(payload));
      return;
    }
    // Make ▾ (board "After a research is done"): slides, a spoken summary, sent to the
    // phone, a paper draft from it; for a finished run this server listed. From the
    // terminal (open=1), what was made is opened in its own program, the one opener.
    if (req.method === 'POST' && url.pathname === '/api/research/make') {
      const dir = url.searchParams.get('dir') ?? '';
      const shape = url.searchParams.get('shape') ?? '';
      if (!['slides', 'spoken', 'phone', 'paper'].includes(shape)) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'Slides, spoken, phone or paper.' }));
        return;
      }
      const { jobs } = await runResearchHelper([]);
      const job = (jobs ?? []).find(j => j.dir === dir && j.report);
      if (!job) {
        res.writeHead(403).end('not a known finished run');
        return;
      }
      // Slides (board "Make slides", S1a): the model you last chatted with writes the deck from the
      // report, one call with no tools; the helper holds it to the report (src/services/documents/deck.ts).
      // A failed call leaves an empty answer, so Make says the slides are the report's own sentences.
      const model = shape === 'slides' && talk ? runsOn() : null;
      if (model?.provider && model?.model) {
        let answer = '';
        try {
          const { DECK_RULE, deckInput } = await import('../../src/services/documents/deck.ts');
          answer = String(await talk({ provider: model.provider, model: model.model, system: DECK_RULE, message: deckInput(fs.readFileSync(job.report, 'utf8'), job.topic ?? '') }) ?? '');
        } catch { /* the report's own sentences, said so */ }
        const slides = path.join(dir, 'documents', 'slides');
        fs.mkdirSync(slides, { recursive: true });
        fs.writeFileSync(path.join(slides, 'deck-asked.txt'), answer);
      }
      // Slides are typeset (a first deck on a computer measured 51 s); a voice takes its time too.
      const payload = await runResearchHelper(['make', dir, shape], 7 * 60_000);
      if (url.searchParams.get('open') === '1' && payload?.ok && payload.files?.[0]) await open(payload.files[0]);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(payload));
      return;
    }
    if (req.method === 'GET' && url.pathname === '/api/research/made') {
      const dir = url.searchParams.get('dir') ?? '';
      const shape = url.searchParams.get('shape') ?? '';
      const ext = url.searchParams.get('ext') ?? '';
      const kinds = { slides: ['pdf', 'pptx'], spoken: ['mp3'] };
      if (!kinds[shape]?.includes(ext)) {
        res.writeHead(400).end('no such shape');
        return;
      }
      const { jobs } = await runResearchHelper([]);
      const job = (jobs ?? []).find(j => j.dir === dir && j.report);
      if (!job) {
        res.writeHead(403).end('not a known finished run');
        return;
      }
      const name = saveName(job.topic).replace(/\.md$/, `.${ext}`);
      try {
        const bytes = await fsp.readFile(path.join(job.dir, 'documents', shape, name));
        res.writeHead(200, { 'Content-Type': MADE_KINDS[ext], 'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(name)}` });
        res.end(bytes);
      } catch {
        res.writeHead(404).end('not made yet');
      }
      return;
    }
    // The library (board "After a research is done"): inside every finished report.
    if (req.method === 'GET' && url.pathname === '/api/research/search') {
      const q = (url.searchParams.get('q') ?? '').trim();
      if (!q || q.length > 200) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'Say what to search for (200 characters at most).' }));
        return;
      }
      const payload = await runResearchHelper(['search', q]);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(payload));
      return;
    }
    if (req.method === 'GET' && url.pathname === '/api/research/looks') {
      const payload = await runResearchHelper(['looks']);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(payload));
      return;
    }
    if (req.method === 'GET' && url.pathname === '/api/research/report') {
      // The report is markdown the run wrote; serve it as text and let the
      // client render it with the same parser the transcript uses.
      const dir = url.searchParams.get('dir') ?? '';
      const { jobs } = await runResearchHelper([]);
      // The listing is the allow-list: a `dir` this server never recorded is
      // not readable, so a query parameter cannot become a file read.
      const job = (jobs ?? []).find(j => j.dir === dir && j.report);
      if (!job) {
        res.writeHead(403).end('not a known finished run');
        return;
      }
      try {
        const text = await fsp.readFile(job.report, 'utf8');
        res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end(text);
      } catch {
        res.writeHead(404).end('report missing');
      }
      return;
    }
    return NOT_RESEARCH;
  }

  /** Answers an /api/research request and returns true; returns false for anything else. */
  async function handle(req, res, url) {
    if (!/^\/api\/research(\/|$)/.test(url.pathname)) return false;
    return (await routes(req, res, url)) !== NOT_RESEARCH;
  }

  return { handle };
}
