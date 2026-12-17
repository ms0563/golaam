// ─────────────────────────────────────────────────────────────────────────────
// Claude (your plan): Sign in, with no terminal (board 2026-12-04, choice A)
// ─────────────────────────────────────────────────────────────────────────────
// Golaam runs Anthropic's own sign-in, `claude setup-token`, with the copy of
// Claude Code it already ships for chatting (the Agent SDK's per-platform
// package under golaam/providers/claude-plan), so nothing is installed and the
// person's own `claude` command is never needed. The sign-in completes in
// Anthropic's own flow: the program opens the browser at Claude's page, and
// approving there sends the browser back to a listener the program runs on
// this computer. When that cannot come back, Claude's page shows a code, which
// the person pastes into the one box (the same box takes a token they already
// have). The program prints the token; Golaam reads it off the screen, saves
// it where Settings' Save does (claude-plan.env) and never hands it to a screen.
//
// Measured 2026-12-04: setup-token is a full-screen (Ink) program that refuses
// to run without a terminal, so it runs in a pseudo-terminal, the library
// OpenCode itself ships (bun-pty under Bun, @lydell/node-pty under Node, as
// packages/core's #pty picks). Not OpenCode's /pty routes: their sessions are
// listed and replay their output to any screen, and the token must not sit there.
// ─────────────────────────────────────────────────────────────────────────────

import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { cleanToken } from './routes/claude-plan.mjs';

const SDK = '@anthropic-ai/claude-agent-sdk';
const WAIT_MS = 10 * 60_000;
const SCREEN_MAX = 200_000;
// Measured 2026-12-16 with Golaam's own Claude program: a code and its Enter written together
// arrive as one paste, so the Enter is typed into the box as text and never pressed, and the
// program waits forever. The Enter goes on its own, a moment later (50 ms was enough; 400 for a slow computer).
const ENTER_GAP_MS = 400;
// How long Golaam keeps reading after the program ends, for words still on their way.
const END_GRACE_MS = 2000;

/** A Linux whose C library is musl (Alpine), as the Agent SDK asks it. */
function isMusl() {
  if (process.platform !== 'linux') return false;
  try { return !process.report?.getReport?.()?.header?.glibcVersionRuntime; } catch { return false; }
}

/**
 * Golaam's own copy of Claude's program, found the way the Agent SDK finds it
 * (its package per platform and processor; on Linux the musl one too), or null.
 */
export function claudeProgram({
  repoRoot,
  resolve = createRequire(path.join(repoRoot ?? '.', 'golaam', 'providers', 'claude-plan', 'package.json')).resolve,
  platform = process.platform,
  arch = process.arch,
  musl = isMusl(),
  exists = fs.existsSync,
} = {}) {
  const exe = platform === 'win32' ? '.exe' : '';
  const names = platform === 'android' ? [`${SDK}-linux-${arch}-android`]
    : platform === 'linux' ? (musl ? [`${SDK}-linux-${arch}-musl`, `${SDK}-linux-${arch}`] : [`${SDK}-linux-${arch}`, `${SDK}-linux-${arch}-musl`])
      : [`${SDK}-${platform}-${arch}`];
  for (const name of names) {
    try {
      const file = resolve(`${name}/claude${exe}`);
      if (exists(file)) return file;
    } catch { /* not installed for this computer */ }
  }
  return null;
}

/** OpenCode's pseudo-terminal library for this runtime, as packages/core's #pty picks it. */
export function ptySpawner({ repoRoot }) {
  const load = createRequire(path.join(repoRoot, 'packages', 'core', 'package.json'));
  if (process.versions.bun) {
    const { spawn } = load('bun-pty');
    return (file, args, opts) => spawn(file, args, opts);
  }
  const pty = load('@lydell/node-pty');
  return (file, args, opts) => pty.spawn(file, args, { ...opts, ...(process.platform === 'win32' ? { useConptyDll: true } : {}) });
}

/**
 * The program's screen as text: every escape becomes a space (Ink moves the
 * cursor instead of writing spaces, so words arrive glued together by escapes).
 */
export function screenText(raw) {
  return String(raw ?? '')
    .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, ' ')
    .replace(/\x1b\[[0-9;?<>=]*[ -/]*[@-~]/g, ' ')
    .replace(/\x1b[()][0-9A-Za-z]/g, ' ')
    .replace(/\x1b./g, ' ')
    .replace(/[\x00-\x09\x0b-\x1f\x7f]/g, ' ');
}

/** The token the program printed under "Your OAuth token", or null. */
export function tokenOnScreen(text) {
  const at = text.search(/OAuth\s+token/i);
  if (at < 0) return null;
  const m = /sk-ant-[A-Za-z0-9_-]{20,}/.exec(text.slice(at));
  return m ? m[0] : null;
}

/** The end of the program's screen for Golaam's log: spaces squeezed, anything like a token masked. */
export function lastWords(raw, max = 400) {
  return screenText(raw).replace(/sk-ant-[A-Za-z0-9_-]+/g, '[token]').replace(/\s+/g, ' ').trim().slice(-max);
}

/** The program's own backup link ("Browser didn't open? Use the url below"), or null. */
export function signInLink(text) {
  const m = /https:\/\/[^\s]+\/oauth\/authorize\?[^\s]+/.exec(text);
  return m ? m[0] : null;
}

/** The program asks for the code Claude's page shows. */
export const asksForCode = text => /Paste\s+code\s+here/i.test(text);

/** A token from `claude setup-token`, not the code Claude's page shows (code#state). */
export function looksLikeToken(value) {
  const v = typeof value === 'string' ? value.trim() : '';
  return !v.includes('#') && /^sk-ant-/.test(v) && !!cleanToken(v);
}

/** The sign-in's environment: no keys or old tokens, and Claude's folder Golaam's own. */
export function cleanSignInEnv(env, claudeDir) {
  const out = {};
  for (const [k, v] of Object.entries(env ?? {})) {
    if (v == null) continue;
    if (/(API_KEY|_KEY|_SECRET|_TOKEN|PASSWORD)$/i.test(k) || /^(ANTHROPIC|CLAUDE)_/i.test(k)) continue;
    out[k] = String(v);
  }
  out.CLAUDE_CONFIG_DIR = claudeDir;
  return out;
}

const AGAIN = 'Press Sign in to try again.';

/**
 * One sign-in at a time. `program` gives the program's path (or null),
 * `spawn` a pseudo-terminal, `home` is Golaam's home, `save(token)` keeps the
 * token and turns Claude on. status() never carries the token.
 */
export function createClaudeSignIn({
  program, spawn, home, save, env = process.env, waitMs = WAIT_MS,
  setTimer = setTimeout, clearTimer = clearTimeout, log = () => {}, platform = process.platform,
  enterGapMs = ENTER_GAP_MS, endGraceMs = END_GRACE_MS,
}) {
  let state = { status: 'idle' };
  let run = null;

  function stop() {
    if (!run) return;
    const { proc, timer, ending, dir } = run;
    run = null;
    clearTimer(timer);
    if (ending) clearTimer(ending);
    try { proc.kill(); } catch { /* already gone */ }
    // Claude's program keeps nothing Golaam needs in its folder.
    setTimeout(() => fs.rm(dir, { recursive: true, force: true }, () => {}), 1500);
  }

  async function accept(token) {
    stop();
    state = { status: 'saving' };
    try {
      await save(token);
      state = { status: 'done' };
    } catch (err) {
      log(`[claude-signin] save: ${err.message}`);
      state = { status: 'failed', message: `The token could not be saved: ${err.message}` };
    }
    return state;
  }

  async function start() {
    stop();
    const file = program();
    if (!file) {
      state = { status: 'failed', message: "Golaam's copy of Claude's sign-in is missing from this install. Reinstall Golaam, or run claude setup-token yourself and paste the token in the box." };
      return state;
    }
    const dir = path.join(home, 'claude-signin');
    fs.mkdirSync(dir, { recursive: true });
    let proc;
    try {
      // On a Mac (and Linux) the pseudo-terminal can report the program's end before its last
      // lines are read, and the token is the last thing setup-token writes (launch night,
      // 2026-12-15: the first user's Mac said "stopped before it finished" while the same program
      // run by hand printed the token). A shell around it holds the terminal open two seconds
      // more, so every line is read first. The path goes in as $0, never pasted into the command.
      const [cmd, args] = platform === 'win32'
        ? [file, ['setup-token']]
        : ['/bin/sh', ['-c', '"$0" setup-token; status=$?; sleep 2; exit $status', file]];
      proc = spawn(cmd, args, { name: 'xterm-256color', cols: 400, rows: 40, cwd: dir, env: cleanSignInEnv(env, dir) });
    } catch (err) {
      log(`[claude-signin] start: ${err.message}`);
      state = { status: 'failed', message: `Claude's sign-in did not start: ${err.message}` };
      return state;
    }
    const mine = { proc, dir, raw: '', timer: null, ending: null, afterCode: null };
    run = mine;
    state = { status: 'waiting' };
    mine.timer = setTimer(() => {
      if (run !== mine) return;
      stop();
      state = { status: 'failed', message: `Stopped waiting after 10 minutes. ${AGAIN}` };
    }, waitMs);
    proc.onData(data => {
      if (run !== mine) return;
      mine.raw = (mine.raw + data).slice(-SCREEN_MAX);
      const text = screenText(mine.raw);
      const token = tokenOnScreen(text);
      if (token) { void accept(token); return; }
      // Claude refused the pasted code (a code from another sign-in, or cut short): say so, not wait 10 minutes.
      if (mine.afterCode != null) {
        mine.afterCode = (mine.afterCode + data).slice(-SCREEN_MAX);
        if (/OAuth\s+error/i.test(screenText(mine.afterCode))) {
          stop();
          state = { status: 'failed', message: `Claude did not accept that code. A code works once, only for the sign-in that showed it. ${AGAIN}` };
          return;
        }
      }
      if (!state.url) {
        const url = signInLink(text);
        if (url) state = { ...state, url };
      }
    });
    // The program's end can be reported before its last words are read (the token is the last thing it
    // writes). 2026-12-16, the user's Windows PC: Claude's page said "all set up", Claude's program had the
    // account, and Golaam said "stopped before it finished" 26 s after Sign in, with no token. So, on every
    // computer: keep reading a moment after the end, and only then say it stopped, in the log too.
    proc.onExit(e => {
      if (run !== mine || mine.ending) return;
      mine.ending = setTimer(() => {
        if (run !== mine) return;
        log(`[claude-signin] ended without a token: exit ${e?.exitCode ?? '?'}; last words: ${lastWords(mine.raw)}`);
        stop();
        state = { status: 'failed', message: `Claude's sign-in stopped before it finished. ${AGAIN}` };
      }, endGraceMs);
    });
    return state;
  }

  /** The one box: a code for the waiting program, or a token kept as it is. */
  async function code(value) {
    const v = typeof value === 'string' ? value.trim() : '';
    if (looksLikeToken(v)) return accept(cleanToken(v));
    if (!run) return { status: state.status === 'done' ? 'done' : 'idle', message: `Press Sign in first: a code only works while Claude's sign-in is waiting.` };
    if (!v || /\s/.test(v) || v.length > 2000) {
      return { ...state, error: "That does not look like the code Claude's page shows. Copy it whole and try again." };
    }
    const mine = run;
    mine.afterCode = '';
    mine.proc.write(v);
    setTimer(() => { if (run === mine) mine.proc.write('\r'); }, enterGapMs);
    state = { ...state, status: 'checking' };
    return state;
  }

  return {
    start,
    code,
    status: () => ({ ...state }),
    cancel() { stop(); state = { status: 'idle' }; },
  };
}
