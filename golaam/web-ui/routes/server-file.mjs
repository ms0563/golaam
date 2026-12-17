// ─────────────────────────────────────────────────────────────────────────────
// Where a running Golaam is, for the app launcher and the Golaam terminal
// ─────────────────────────────────────────────────────────────────────────────
// The token changes every time Golaam starts, so the Start menu's "Golaam"
// (golaam/open-golaam.ps1) cannot know it. While Golaam runs it keeps
// <home>/web-server.json: its port, its token and its process id, and once its
// engine runs, the engine's address and password, which the Golaam terminal
// attaches with (board "the Golaam terminal"). It removes the file when it
// stops. The file sits in Golaam's own home, written for its owner only, the
// way the keys in <home>/.env are. Tested in server-file.test.mjs.
// ─────────────────────────────────────────────────────────────────────────────

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const SERVER_FILE = 'web-server.json';

function write(home, body) {
  fs.mkdirSync(home, { recursive: true });
  const file = path.join(home, SERVER_FILE);
  const tmp = `${file}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(body, null, 2), { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(tmp, file);
}

export function writeServerFile(home, { port, token, pid = process.pid, now = Date.now() }) {
  write(home, { port, token, pid, url: `http://127.0.0.1:${port}/`, startedAt: now });
}

/** The running Golaam's {port, token, pid, url, startedAt, engine?}, or null. */
export function readServerFile(home) {
  try {
    const data = JSON.parse(fs.readFileSync(path.join(home, SERVER_FILE), 'utf8'));
    if (!Number.isInteger(data?.port) || typeof data.token !== 'string' || !data.token || !Number.isInteger(data.pid)) return null;
    const engine = typeof data.engine?.url === 'string' && typeof data.engine?.password === 'string' ? { url: data.engine.url, password: data.engine.password } : null;
    return { port: data.port, token: data.token, pid: data.pid, url: data.url, startedAt: data.startedAt, ...(engine ? { engine } : {}) };
  } catch {
    return null;
  }
}

/** Once the engine runs (and after each restart): its address and password, in this Golaam's own file only. */
export function noteEngine(home, { url, password }, pid = process.pid) {
  const current = readServerFile(home);
  if (!current || current.pid !== pid) return;
  write(home, { ...current, engine: { url, password } });
}

/** On stopping: removed only when it is this Golaam's own (another may have started since). */
export function removeServerFile(home, pid = process.pid) {
  if (readServerFile(home)?.pid !== pid) return;
  try { fs.rmSync(path.join(home, SERVER_FILE), { force: true }); } catch { /* gone already */ }
}
