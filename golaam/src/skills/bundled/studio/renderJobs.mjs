// ─────────────────────────────────────────────────────────────────────────────
// Studio's render jobs, read from their folders
// ─────────────────────────────────────────────────────────────────────────────
// Moved verbatim out of web-ui/routes/studio.mjs so Golaam-Web and the CLI
// share one reader: Studio's routes list renders with it, and Activity
// (src/services/activity/activity.ts) shows them beside tasks and Research runs.
// Plain JavaScript on purpose: the dependency-free server imports it as it is,
// and Bun imports it from TypeScript.
// ─────────────────────────────────────────────────────────────────────────────
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
// ---------- render jobs ----------
//
// A render outlives the turn that started it, the worker, and this server. The
// job directory on disk is the only shared state — the CLI writes it, both
// surfaces read it — so this endpoint parses folders rather than tracking
// anything in memory. Nothing here may become a second source of truth about a
// render (the trap list-models.mjs exists to avoid).
//
// Discovery is by registry rather than by walking the disk: renders land beside
// the user's photos, anywhere, and scanning for them would mean crawling the
// filesystem. build_video.py appends each job directory to a line-delimited
// index in the studio workspace.

export function studioDir() {
  // Mirrors getStudioDir() in src/skills/bundled/studio.ts, which honours
  // GOLAAM_CONFIG_DIR. Duplicated because this server cannot import TypeScript
  // — the same reason list-models.mjs is spawned rather than required.
  const home = process.env.GOLAAM_CONFIG_DIR
    || path.join(os.homedir(), '.golaam-next');
  return path.join(home, 'studio');
}

export const RENDER_INDEX = () => path.join(studioDir(), 'renders.index');

/**
 * Is this pid still running?
 *
 * Mirrors pid_alive() in render.py. Windows has no kill(0), so ask the task
 * list; POSIX signal 0 tests existence without delivering anything. Both
 * answer false for a pid that never existed, which is what a truncated `pid`
 * file looks like. Unknown counts as NOT alive: reconciliation then reports
 * failed rather than leaving a dead job spinning forever.
 */
export function pidAlive(pid) {
  if (!pid || pid <= 0) return Promise.resolve(false);
  if (process.platform !== 'win32') {
    try { process.kill(pid, 0); return Promise.resolve(true); }
    catch (err) { return Promise.resolve(err.code === 'EPERM'); }
  }
  return new Promise(resolve => {
    const child = spawn('tasklist', ['/FI', `PID eq ${pid}`, '/NH'],
      { windowsHide: true });
    let out = '';
    child.stdout.on('data', d => { out += d; });
    child.on('error', () => resolve(false));
    child.on('close', () => resolve(out.includes(String(pid))));
  });
}

/** Read one job directory into the shape the browser renders. */
export async function readRenderJob(dir) {
  const read = async name => {
    try {
      return (await fsp.readFile(path.join(dir, name), 'utf8')).trim();
    } catch { return ''; }
  };

  let status = await read('status');
  if (!status) return null;                 // not a job directory

  // `status` is written by render.py, and nothing rewrites it while the render
  // runs — the renderer is a bare ffmpeg, not a wrapper. So a finished job
  // still reads "running" until someone calls `render.py state`, and this
  // server reads the file directly. Reconcile the same way that command does,
  // or a completed render shows a spinner forever.
  const progress = await read('progress.txt');
  if (status === 'running') {
    const ended = progress.includes('progress=end');
    const alive = await pidAlive(Number(await read('pid')) || 0);
    if (ended) status = 'done';
    else if (!alive) status = 'failed';     // gone without finishing
  }

  const job = { id: path.basename(dir), dir, state: status };

  // Only a finished render has a playable file. ffmpeg writes the container as
  // it encodes, so a stopped job leaves an MP4 with no moov atom — offering
  // that to a <video> element yields a broken player, not an error.
  const output = path.join(dir, 'output.mp4');
  try {
    const stat = await fsp.stat(output);
    if (status === 'done') { job.output = output; job.bytes = stat.size; }
    else job.partialBytes = stat.size;
  } catch { /* nothing written yet */ }

  try {
    const meta = JSON.parse(await read('job.json') || '{}');
    if (meta.started) job.started = meta.started;
    // The finished video's length, known before the render begins because the
    // narration decides it. Without it the bar has no denominator and the UI
    // holds at a low value rather than inventing a percentage.
    if (meta.expected_seconds) job.expectedSeconds = meta.expected_seconds;
  } catch { /* a half-written job.json is not fatal */ }

  // out_time_ms is microseconds despite the name — an ffmpeg quirk, not a typo.
  if (progress) {
    const marks = progress.split('\n').filter(l => l.startsWith('out_time_ms='));
    const last = marks[marks.length - 1];
    if (last) {
      const micros = Number(last.split('=')[1]);
      if (Number.isFinite(micros)) job.renderedSeconds = micros / 1_000_000;
    }
  }
  if (status === 'failed') {
    const log = await read('render.log');
    if (log) job.error = log.slice(-400);
  }
  return job;
}

/**
 * Find a render job whose recorded path no longer exists.
 *
 * The index stores ABSOLUTE paths, so moving a batch folder — which a user has
 * every right to do, and one did, to get two videos out of a git checkout —
 * leaves every entry dangling and the render silently disappears from the
 * list. The files are fine; only the pointer is stale.
 *
 * A job id is unique and is the folder's own name, so look for
 * `<work>/*​/renders/<id>` and take it if it is a real job directory. One
 * shallow scan of the work tree, only ever for entries that are already
 * broken — a healthy index never reaches this.
 */
export async function relocateRenderJob(missingDir) {
  const id = path.basename(missingDir);
  if (!id) return null;
  const work = path.join(studioDir(), 'work');
  let batches;
  try {
    batches = await fsp.readdir(work, { withFileTypes: true });
  } catch {
    return null;                       // no work directory: nothing to find
  }
  for (const batch of batches) {
    if (!batch.isDirectory()) continue;
    const candidate = path.join(work, batch.name, 'renders', id);
    try {
      await fsp.access(path.join(candidate, 'status'));
      return candidate;                // a real job directory, by the same id
    } catch { /* not here; keep looking */ }
  }
  return null;
}

/** Rewrite the index so a relocation is remembered, not re-scanned every poll. */
export async function rewriteRenderIndex(moves) {
  if (!moves.size) return;
  try {
    const raw = await fsp.readFile(RENDER_INDEX(), 'utf8');
    const next = raw.split(/\r?\n/).map(line => {
      const t = line.trim();
      return moves.get(t) ?? t;
    });
    await fsp.writeFile(RENDER_INDEX(), next.join('\n'), 'utf8');
  } catch { /* the list already works this session; healing is a bonus */ }
}

export async function listRenders({ limit = 12 } = {}) {
  let lines = [];
  try {
    lines = (await fsp.readFile(RENDER_INDEX(), 'utf8'))
      .split('\n').map(l => l.trim()).filter(Boolean);
  } catch {
    return { jobs: [] };            // no renders yet is not an error
  }

  // Newest first, de-duplicated: a job re-registered by a retry must not appear
  // twice. Read a bounded number — this runs on a poll.
  const seen = new Set();
  const dirs = [];
  for (let i = lines.length - 1; i >= 0 && dirs.length < limit; i--) {
    if (seen.has(lines[i])) continue;
    seen.add(lines[i]);
    dirs.push(lines[i]);
  }

  // A dir that no longer exists is not necessarily a deleted render — it is
  // usually a MOVED one. Try to find it again before dropping it from the list.
  const moves = new Map();
  const resolved = await Promise.all(dirs.map(async d => {
    try {
      await fsp.access(d);
      return d;
    } catch {
      const found = await relocateRenderJob(d);
      if (found) moves.set(d, found);
      return found;                    // null when it really is gone
    }
  }));

  const jobs = (await Promise.all(
    resolved.filter(Boolean).map(d => readRenderJob(d).catch(() => null)),
  )).filter(Boolean);

  await rewriteRenderIndex(moves);
  return { jobs };
}
