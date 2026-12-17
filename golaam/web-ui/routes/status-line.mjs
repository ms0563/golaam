// ─────────────────────────────────────────────────────────────────────────────
// Your own status line: one part at the end of the status bar, on both screens
// (board "Batch 3, drawn", B; B1c: ready-made pieces and/or your own command)
// ─────────────────────────────────────────────────────────────────────────────
//   GET /api/status-line?chat=…  (or session=…&directory=…; directory=… alone for
//       the terminal's home screen; workspace=… for the page before its chat)
//       → { ok, settings, parts }
//   PUT /api/status-line { pieces, command }  → <home>/status-line.json
// The pieces: the git branch and the folder of the chat, the time (each screen
// draws it, so it never lags) and every answer's tokens today (the chat index).
// Your command runs in the chat's folder, in the computer's own shell, stopped
// after 2 seconds; its first line shows, cut at 60 characters. Only what you
// saved runs (behind the page's token, like every /api route). Off until you
// pick something. The words: public/sections/status-line.mjs.
// ─────────────────────────────────────────────────────────────────────────────
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { tokensToday } from './chat-stats.mjs';
import { chatSession } from './chat-session.mjs';
import { formatTokens } from '../public/chat-format.mjs';

export const PIECES = ['branch', 'folder', 'time', 'tokens'];
const FILE = 'status-line.json';
const TIMEOUT_MS = 2000;
const KEEP_MS = 5000;
const WIDTH = 60;

/** The computer's own shell for a command line. */
export function shellFor(command, platform = process.platform) {
  return platform === 'win32' ? [process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', `"${command}"`]] : ['/bin/sh', ['-c', command]];
}

/** The first line with something on it, without colours, cut at 60 characters. */
export function firstLine(out) {
  const line = String(out ?? '').replace(/\u001b\[[0-9;?]*[A-Za-z]/g, '').split(/\r?\n/).map(l => l.trim()).find(Boolean) ?? '';
  return line.length > WIDTH ? line.slice(0, WIDTH - 1) + '…' : line;
}

function runFile(command, args, { cwd, timeout }) {
  return new Promise(resolve => {
    const child = execFile(command, args, { cwd, timeout, windowsHide: true, maxBuffer: 64 * 1024, windowsVerbatimArguments: command.toLowerCase().endsWith('cmd.exe') }, (err, out) => resolve({ ok: !err, out: String(out ?? '') }));
    child.on('error', () => resolve({ ok: false, out: '' }));
  });
}

export function createStatusLineRoutes({ home, engine, chats, resolveWorkspace = () => null, readJson, run = runFile, now = () => Date.now() }) {
  const file = path.join(home, FILE);
  const read = () => {
    try {
      const s = JSON.parse(fs.readFileSync(file, 'utf8'));
      return { pieces: PIECES.filter(p => Array.isArray(s.pieces) && s.pieces.includes(p)), command: typeof s.command === 'string' ? s.command.trim() : '' };
    } catch {
      return { pieces: [], command: '' };
    }
  };
  const kept = new Map();

  function folderOf(params) {
    const session = chatSession(engine, params);
    // The chat's folder; the terminal's home screen names its folder alone; the page before its chat, its workspace.
    const dir = session?.directory || params.get('directory') || (params.has('workspace') ? resolveWorkspace(params.get('workspace') ?? '')?.path : undefined);
    return dir && fs.statSync(dir, { throwIfNoEntry: false })?.isDirectory() ? dir : undefined;
  }

  async function partsFor(settings, dir) {
    const key = `${dir}|${JSON.stringify(settings)}`;
    const hit = kept.get(key);
    if (hit && now() - hit.at < KEEP_MS) return hit.parts;
    const parts = [];
    for (const piece of settings.pieces) {
      if (piece === 'branch' && dir) {
        // --show-current answers in a new repository too (no commit yet); nothing when detached.
        const git = await run('git', ['branch', '--show-current'], { cwd: dir, timeout: TIMEOUT_MS });
        const branch = git.ok ? firstLine(git.out) : '';
        if (branch) parts.push({ key: 'branch', text: `⎇ ${branch}` });
      }
      if (piece === 'folder' && dir) parts.push({ key: 'folder', text: path.basename(dir) });
      if (piece === 'time') parts.push({ key: 'time' });
      if (piece === 'tokens') {
        const n = tokensToday(await chats(), now());
        if (n > 0) parts.push({ key: 'tokens', text: `${formatTokens(n)} today` });
      }
    }
    if (settings.command && dir) {
      const [shell, args] = shellFor(settings.command);
      const out = await run(shell, args, { cwd: dir, timeout: TIMEOUT_MS });
      const line = out.ok ? firstLine(out.out) : '';
      if (line) parts.push({ key: 'command', text: line });
    }
    kept.set(key, { at: now(), parts });
    return parts;
  }

  return {
    async handle(req, res, url) {
      if (url.pathname !== '/api/status-line' || !['GET', 'PUT'].includes(req.method)) return false;
      const json = (status, body) => { res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(body)); return true; };
      try {
        if (req.method === 'PUT') {
          const body = await readJson(req).catch(() => ({}));
          const settings = { pieces: PIECES.filter(p => Array.isArray(body?.pieces) && body.pieces.includes(p)), command: typeof body?.command === 'string' ? body.command.trim().slice(0, 500) : '' };
          const tmp = `${file}.${process.pid}.tmp`;
          fs.writeFileSync(tmp, JSON.stringify(settings), 'utf8');
          fs.renameSync(tmp, file);
          kept.clear();
        }
        const settings = read();
        const off = !settings.pieces.length && !settings.command;
        return json(200, { ok: true, settings, parts: off ? [] : await partsFor(settings, folderOf(url.searchParams)) });
      } catch (err) {
        return json(502, { ok: false, error: `Golaam could not make your status line: ${err?.message ?? err}` });
      }
    },
  };
}
