// ─────────────────────────────────────────────────────────────────────────────
// Activity's routes: the pill, its card and the Activity page read here
// ─────────────────────────────────────────────────────────────────────────────
// Holds no copy of what a run is. Every answer comes from the CLI's own code
// (src/services/activity/) through activity-cli.mjs, the way Research's routes
// go through list-research.mjs: the terminal's /activity and this page read
// and answer the same folders. A review answered here is answered everywhere.
//
// The work itself never runs here. A task is a folder worked by its own
// detached Golaam (web-ui/task-run.mjs), so closing Golaam-Web stops nothing.
// ─────────────────────────────────────────────────────────────────────────────
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Runs activity-cli.mjs with a request.
 * @param {{ script: string, cwd: string, env?: NodeJS.ProcessEnv, timeoutMs?: number }} options
 */
export function createActivityRunner({ script, cwd, env = process.env, timeoutMs = 20_000 }) {
  // NOT `shell: true`, and the .exe named on Windows: see listProviderModels
  // in routes/lists.mjs. This repo lives under a path with a space.
  const bunCmd = process.platform === 'win32' ? 'bun.exe' : 'bun';
  return function runActivity(args, stdin) {
    return new Promise(resolve => {
      const child = spawn(bunCmd, ['run', script, ...args], { cwd, env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
      let out = '';
      child.stdout.on('data', d => (out += d));
      child.stderr.on('data', () => {});
      child.on('error', () => resolve({ ok: false, error: 'Activity could not be read: Bun did not start.' }));
      const timer = setTimeout(() => child.kill(), timeoutMs);
      child.on('close', () => {
        clearTimeout(timer);
        const last = out.trim().split('\n').pop() ?? '';
        try { resolve(JSON.parse(last)); } catch { resolve({ ok: false, error: 'Activity could not be read.' }); }
      });
      child.stdin.end(stdin === undefined ? '' : JSON.stringify(stdin));
    });
  };
}

const TASK_ID = /^t_[a-z0-9]+_[0-9a-f]{6}$/;
// A research run's id (researchJob.ts): Activity's Stop stops one too (board "Steer a research run").
const RUN_ID = /^\d{4}-\d{2}-\d{2}-\d{6}(-\d+)?$/;
/** A phone chat's row in Activity (activity.ts chatKey). */
const CHAT_KEY = /^c_[A-Za-z0-9]{1,40}$/;
const REVIEW_ID = /^r_[a-z0-9]+_[0-9a-f]{6}$/;
const SCHEDULE_ID = /^(s_heartbeat|s_[a-z0-9]+_[0-9a-f]{6})$/;
const SCHEDULE_ACTIONS = new Set(['run', 'pause', 'resume', 'remove', 'change']);

/**
 * @param {{ runActivity: (args: string[], stdin?: object) => Promise<object>,
 *           readJson: (req: import('node:http').IncomingMessage) => Promise<any> }} deps
 */
/**
 * Tells pages the moment Golaam's activity folder changes (a task starts,
 * says what it is doing, needs the user, ends; a notice arrives), so the pill
 * and the card look again at once. Without it they looked every 30 seconds
 * when nothing seemed busy, and a phone reply that took 12 seconds started
 * and ended unseen: no "replying on Telegram" (seen by the user).
 *
 * One folder watch, shared by every page, only while a page listens.
 */
export function createActivityWatch(dir, { debounceMs = 250 } = {}) {
  const listeners = new Set();
  let watcher = null;
  let timer = null;
  const fire = () => {
    clearTimeout(timer);
    timer = setTimeout(() => { for (const f of listeners) f(); }, debounceMs);
  };
  const start = () => {
    if (watcher) return;
    try {
      fs.mkdirSync(dir, { recursive: true });
      watcher = fs.watch(dir, { recursive: true }, fire);
      watcher.on('error', () => { watcher?.close(); watcher = null; });
    } catch { watcher = null; /* the pages keep looking on their own */ }
  };
  return {
    listen(f) {
      listeners.add(f);
      start();
      return () => {
        listeners.delete(f);
        if (!listeners.size && watcher) { watcher.close(); watcher = null; clearTimeout(timer); }
      };
    },
    get watching() { return Boolean(watcher); },
  };
}

// runLong: the same CLI with a longer wait, for what talks to a mail server (Save signs in first).
export function createActivityRoutes({ runActivity, readJson, configHome, runLong = runActivity, onMailChange = () => {} }) {
  const json = (res, status, body) => {
    res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(body));
  };
  const changes = configHome ? createActivityWatch(path.join(configHome, 'activity')) : null;

  async function handle(req, res, url) {
    if (!url.pathname.startsWith('/api/activity')) return false;
    // "Something changed": Server-Sent Events, one line per change, for the page to look again.
    if (req.method === 'GET' && url.pathname === '/api/activity/changes') {
      if (!changes) { json(res, 404, { ok: false, error: 'Not watched.' }); return true; }
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
      res.write(': watching\n\n');
      const stop = changes.listen(() => res.write('event: changed\ndata: {}\n\n'));
      const ping = setInterval(() => res.write(': ping\n\n'), 20_000);
      req.on('close', () => { clearInterval(ping); stop(); });
      return true;
    }
    // A browser review's picture (board 18): the page as it looked, the element ringed.
    if (req.method === 'GET' && url.pathname === '/api/activity/review-picture') {
      const task = url.searchParams.get('task') ?? '';
      const review = url.searchParams.get('review') ?? '';
      if (!configHome || !TASK_ID.test(task) || !REVIEW_ID.test(review)) { json(res, 400, { ok: false, error: 'No such review.' }); return true; }
      fs.readFile(path.join(configHome, 'activity', 'tasks', task, 'reviews', `${review}.jpg`), (error, bytes) => {
        if (error) { json(res, 404, { ok: false, error: 'No picture for that review.' }); return; }
        res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'no-store' });
        res.end(bytes);
      });
      return true;
    }
    if (req.method === 'GET' && (url.pathname === '/api/activity' || url.pathname === '/api/activity/all')) {
      const answer = await runActivity([url.pathname.endsWith('/all') ? 'all' : 'today']);
      json(res, answer.ok ? 200 : 500, answer);
      return true;
    }
    const stop = /^\/api\/activity\/tasks\/([^/]+)\/stop$/.exec(url.pathname);
    if (req.method === 'POST' && stop) {
      if (!TASK_ID.test(stop[1]) && !RUN_ID.test(stop[1])) { json(res, 404, { ok: false, error: 'No such task.' }); return true; }
      const answer = await runActivity(['stop', stop[1]]);
      json(res, answer.ok ? 200 : 409, answer);
      return true;
    }
    // Remove from Activity: a phone chat whose chat was deleted in Chats (board 26 B).
    const forget = /^\/api\/activity\/chats\/([^/]+)\/forget$/.exec(url.pathname);
    if (req.method === 'POST' && forget) {
      if (!CHAT_KEY.test(forget[1])) { json(res, 404, { ok: false, error: 'No such chat.' }); return true; }
      const answer = await runActivity(['forget-chat', forget[1]]);
      json(res, answer.ok ? 200 : 409, answer);
      return true;
    }
    const resume = /^\/api\/activity\/tasks\/([^/]+)\/resume$/.exec(url.pathname);
    if (req.method === 'POST' && resume) {
      if (!TASK_ID.test(resume[1])) { json(res, 404, { ok: false, error: 'No such task.' }); return true; }
      const answer = await runActivity(['resume', resume[1]]);
      json(res, answer.ok ? 200 : 409, answer);
      return true;
    }
    // Schedules, watches, the heartbeat, notices ("New") and how Golaam runs them.
    if (req.method === 'GET' && (url.pathname === '/api/activity/scheduled' || url.pathname === '/api/activity/notices')) {
      const answer = await runActivity([url.pathname.endsWith('/notices') ? 'notices' : 'scheduled']);
      json(res, answer.ok ? 200 : 500, answer);
      return true;
    }
    const body = async () => { try { return await readJson(req); } catch { return undefined; } };
    if (req.method === 'POST' && url.pathname === '/api/activity/notices/seen') {
      const b = await body();
      const answer = await runActivity(['seen'], { ids: Array.isArray(b?.ids) ? b.ids.filter(i => typeof i === 'string') : undefined });
      json(res, answer.ok ? 200 : 500, answer);
      return true;
    }
    // What Golaam tells you away from the page, for a channel other than the phone (the Golaam app's
    // notifications; activity/tell.ts): what it has not told yet, then what it told.
    if (req.method === 'GET' && url.pathname === '/api/activity/tell') {
      const channel = url.searchParams.get('channel') ?? '';
      if (!/^[a-z]{1,20}$/.test(channel)) { json(res, 400, { ok: false, error: 'No such channel.' }); return true; }
      const answer = await runActivity(['tell', channel]);
      json(res, answer.ok ? 200 : 400, answer);
      return true;
    }
    if (req.method === 'POST' && url.pathname === '/api/activity/told') {
      const b = await body();
      const channel = typeof b?.channel === 'string' && /^[a-z]{1,20}$/.test(b.channel) ? b.channel : '';
      if (!channel) { json(res, 400, { ok: false, error: 'No such channel.' }); return true; }
      const answer = await runActivity(['told', channel], { items: Array.isArray(b?.items) ? b.items.slice(0, 200) : [] });
      json(res, answer.ok ? 200 : 400, answer);
      return true;
    }
    const schedule = /^\/api\/activity\/schedules\/([^/]+)\/([a-z]+)$/.exec(url.pathname);
    if (req.method === 'POST' && schedule) {
      if (!SCHEDULE_ID.test(schedule[1]) || !SCHEDULE_ACTIONS.has(schedule[2])) { json(res, 404, { ok: false, error: 'Nothing scheduled with that id.' }); return true; }
      const b = schedule[2] === 'change' ? await body() : undefined;
      const answer = await runActivity(['schedule'], { id: schedule[1], action: schedule[2], patch: b?.patch });
      json(res, answer.ok ? 200 : 409, answer);
      return true;
    }
    if (req.method === 'POST' && url.pathname === '/api/activity/heartbeat') {
      const b = await body();
      if (!b) { json(res, 400, { ok: false, error: 'Bad JSON' }); return true; }
      const answer = await runActivity(['heartbeat'], { enabled: b.enabled, everyMinutes: b.everyMinutes, activeHours: b.activeHours, checklist: b.checklist, briefing: b.briefing });
      json(res, answer.ok ? 200 : 400, answer);
      return true;
    }
    // The jobs you gave Golaam (board "One Golaam", step 2): the look's own list.
    if (url.pathname === '/api/activity/jobs' && (req.method === 'GET' || req.method === 'POST')) {
      const b = req.method === 'POST' ? await body() : {};
      if (!b) { json(res, 400, { ok: false, error: 'Bad JSON' }); return true; }
      const action = req.method === 'GET' ? 'list' : ['add', 'change', 'remove'].includes(b.action) ? b.action : null;
      if (!action) { json(res, 400, { ok: false, error: 'add, change or remove' }); return true; }
      const answer = await runActivity(['jobs'], { action, ...(typeof b.text === 'string' ? { text: b.text.slice(0, 2000) } : {}), ...(Number.isInteger(b.n) ? { n: b.n } : {}) });
      json(res, answer.ok ? 200 : 409, answer);
      return true;
    }
    // A followed matter closed or opened again.
    const follow = /^\/api\/activity\/follow\/(s_[a-z0-9]+_[0-9a-f]{6})\/(close|reopen)$/.exec(url.pathname);
    if (req.method === 'POST' && follow) {
      const answer = await runActivity(['follow'], { id: follow[1], action: follow[2] });
      json(res, answer.ok ? 200 : 409, answer);
      return true;
    }
    // A run's change undone (board "What Golaam did while you were away", 5.1; src/services/activity/trail.ts):
    // one (n), the same "anyway" after its question (force), or all that can be.
    const trailUndo = /^\/api\/activity\/tasks\/([^/]+)\/undo$/.exec(url.pathname);
    if (req.method === 'POST' && trailUndo) {
      if (!TASK_ID.test(trailUndo[1])) { json(res, 404, { ok: false, error: 'No such task.' }); return true; }
      const all = url.searchParams.get('all') === '1';
      const answer = await runActivity(['trail-undo'], { taskId: trailUndo[1], n: all ? 0 : Number(url.searchParams.get('n')) || 0, force: url.searchParams.get('force') === '1', all });
      json(res, answer.ok || answer.ask ? 200 : 409, answer);
      return true;
    }
    // A look card's change to Tracking undone (src/services/activity/schedules.ts undoLook).
    const undo = /^\/api\/activity\/notices\/(n_[a-z0-9]+_[0-9a-f]{6})\/undo$/.exec(url.pathname);
    if (req.method === 'POST' && undo) {
      const answer = await runActivity(['undo'], { id: undo[1] });
      json(res, answer.ok ? 200 : 409, answer);
      return true;
    }
    // The mailbox the look reads (board "Dots, Bots and Muse", piece 1): its address and server, never its password back.
    if (url.pathname === '/api/activity/mail' && (req.method === 'GET' || req.method === 'POST' || req.method === 'DELETE')) {
      const b = req.method === 'POST' ? await body() : {};
      if (!b) { json(res, 400, { ok: false, error: 'Bad JSON' }); return true; }
      const pick = { address: typeof b.address === 'string' ? b.address : undefined, host: typeof b.host === 'string' ? b.host : undefined, port: typeof b.port === 'number' ? b.port : undefined, smtpHost: typeof b.smtpHost === 'string' ? b.smtpHost : undefined, smtpPort: typeof b.smtpPort === 'number' ? b.smtpPort : undefined, password: typeof b.password === 'string' ? b.password : undefined };
      // GET ?preset=<address>: the usual server for it, before anything is saved.
      const preset = req.method === 'GET' ? url.searchParams.get('preset') : null;
      if (preset !== null) { const answer = await runActivity(['mail'], { action: 'preset', address: preset.slice(0, 254) }); json(res, answer.ok ? 200 : 500, answer); return true; }
      const action = req.method === 'POST' ? 'save' : req.method === 'DELETE' ? 'remove' : 'state';
      const answer = await (action === 'save' ? runLong : runActivity)(['mail'], { action, ...(action === 'save' ? pick : {}) });
      // Board "Mail at the desk": the Mail tool is offered only with a mailbox set, read when the engine starts.
      if (answer.ok && action !== 'state') { try { onMailChange(); } catch { /* the mailbox is saved either way */ } }
      json(res, answer.ok ? 200 : action === 'save' ? 400 : 500, answer);
      return true;
    }
    if (req.method === 'POST' && url.pathname === '/api/activity/runmode') {
      const b = await body();
      const mode = b?.runMode === 'computer' ? 'computer' : b?.runMode === 'open' ? 'open' : '';
      if (!mode) { json(res, 400, { ok: false, error: 'runMode is open or computer.' }); return true; }
      const answer = await runActivity(['runmode', mode]);
      json(res, answer.ok ? 200 : 500, answer);
      return true;
    }
    // A file a task made (board 13): what it is, its bytes for a picture or PDF,
    // Show in folder and Open. activity-cli checks the task made it, every time.
    const fileQuery = () => ({ taskId: url.searchParams.get('task') ?? '', path: url.searchParams.get('path') ?? '' });
    if (req.method === 'GET' && url.pathname === '/api/activity/file') {
      const answer = await runActivity(['file'], { ...fileQuery(), action: 'info' });
      json(res, answer.ok ? 200 : 404, answer);
      return true;
    }
    if (req.method === 'GET' && url.pathname === '/api/activity/file/raw') {
      const answer = await runActivity(['file'], { ...fileQuery(), action: 'info' });
      if (!answer.ok) { json(res, 404, answer); return true; }
      const types = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.pdf': 'application/pdf' };
      const type = types[path.extname(answer.path).toLowerCase()];
      if (!type) { json(res, 415, { ok: false, error: 'No preview for this kind of file.' }); return true; }
      res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-store', 'Content-Security-Policy': "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'", 'X-Content-Type-Options': 'nosniff' });
      fs.createReadStream(answer.path).pipe(res);
      return true;
    }
    const fileAction = /^\/api\/activity\/file\/(reveal|open)$/.exec(url.pathname);
    if (req.method === 'POST' && fileAction) {
      const b = await body();
      const answer = await runActivity(['file'], { taskId: String(b?.taskId ?? ''), path: String(b?.path ?? ''), action: fileAction[1] });
      json(res, answer.ok ? 200 : 400, answer);
      return true;
    }
    // Telegram (board 8): the page reads its state and sends one action at a time.
    if (url.pathname === '/api/activity/telegram' && (req.method === 'GET' || req.method === 'POST')) {
      const b = req.method === 'POST' ? await body() : { action: 'status' };
      if (!b) { json(res, 400, { ok: false, error: 'Bad JSON' }); return true; }
      const action = ['status', 'connect', 'pair', 'forget', 'disconnect', 'sends', 'send'].includes(b.action) ? b.action : '';
      if (!action) { json(res, 400, { ok: false, error: 'Unknown Telegram action.' }); return true; }
      const request = { action };
      if (action === 'connect') request.token = typeof b.token === 'string' ? b.token : '';
      // Studio's Send to my phone: a file of Golaam's (checked again on the other side) and its words.
      if (action === 'send') { request.path = typeof b.path === 'string' ? b.path : ''; request.caption = typeof b.caption === 'string' ? b.caption.slice(0, 1024) : ''; }
      if (action === 'sends' && b.sends && typeof b.sends === 'object') request.sends = Object.fromEntries(['new', 'needsYou', 'finished', 'chat'].filter(k => typeof b.sends[k] === 'boolean').map(k => [k, b.sends[k]]));
      const answer = await runActivity(['telegram'], request);
      json(res, answer.ok ? 200 : 400, answer);
      return true;
    }
    const review = /^\/api\/activity\/tasks\/([^/]+)\/reviews\/([^/]+)$/.exec(url.pathname);
    if (req.method === 'POST' && review) {
      if (!TASK_ID.test(review[1]) || !REVIEW_ID.test(review[2])) { json(res, 404, { ok: false, error: 'No such review.' }); return true; }
      let body;
      try { body = await readJson(req); } catch { json(res, 400, { ok: false, error: 'Bad JSON' }); return true; }
      const answer = await runActivity(['answer'], {
        taskId: review[1],
        reviewId: review[2],
        decision: body?.decision === 'approve' ? 'approve' : 'decline',
        content: typeof body?.content === 'string' ? body.content : undefined,
        command: typeof body?.command === 'string' ? body.command : undefined,
        alwaysAllow: body?.alwaysAllow === true,
      });
      json(res, answer.ok ? 200 : 409, answer);
      return true;
    }
    return false;
  }
  return { handle };
}

/** Where the script sits, for server.js. */
export const activityScript = dirname => path.join(dirname, 'activity-cli.mjs');
