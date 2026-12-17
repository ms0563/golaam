// ─────────────────────────────────────────────────────────────────────────────
// golaam-next's keys: one .env file in its own home
// ─────────────────────────────────────────────────────────────────────────────
// <golaam-next home>/.env, written by Settings (Accounts & models > Keys for
// chat models, and Keys), read when the server starts. golaam-next never reads
// the old Golaam's .env (golaam/DEVELOPING.md, 2026-10-01).
//
// Parsing follows the old Golaam's rules exactly (its src/utils/dotenv.ts,
// matched line for line against its launchers): strip a trailing CR; skip
// blank lines, `#` lines and lines with no `=`; split on the FIRST `=`; trim
// key and value; strip one matched pair of surrounding quotes. THE INVARIANT:
// at start, a variable already set in the environment always wins over the
// file (an empty one does not). A key saved in Settings is the user's explicit
// choice, so it is applied at once (routes/keys.mjs).
//
// A value is one line, never empty, at most 4,096 characters: the writer can
// be reached from the page.
// ─────────────────────────────────────────────────────────────────────────────

import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';

/**
 * Kept in the file, never put into an environment (applySync): a mailbox's
 * app password opens the whole mailbox, so only the code that reads mail
 * reads it, by name (src/services/mail). An environment reaches every program
 * Golaam starts, and a model with a shell can print it.
 */
export const PRIVATE_KEYS = new Set(['GOLAAM_MAIL_PASSWORD']);

export function parseDotenv(contents) {
  const out = {};
  for (const raw of String(contents ?? '').split('\n')) {
    const line = raw.replace(/\r$/, '');
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const at = line.indexOf('=');
    if (at < 0) continue;
    const key = line.slice(0, at).trim();
    let value = line.slice(at + 1).trim();
    if (value.length >= 2 && ((value[0] === '"' && value.endsWith('"')) || (value[0] === "'" && value.endsWith("'")))) value = value.slice(1, -1);
    if (key) out[key] = value;
  }
  return out;
}

/** Why a key value cannot be saved, or null when it can (the old rules). */
export function checkKeyValue(value) {
  const v = String(value ?? '');
  if (!v.trim()) return 'The value is empty.';
  if (/[\r\n]/.test(v)) return 'A key is a single line.';
  if (v.length > 4096) return 'That is too long to be a key.';
  return null;
}

export function createKeyStore({ home }) {
  const file = path.join(home, '.env');

  async function readText() {
    return fsp.readFile(file, 'utf8').catch(() => '');
  }

  async function write(text) {
    await fsp.mkdir(home, { recursive: true });
    const tmp = `${file}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
    await fsp.writeFile(tmp, text, { encoding: 'utf8', mode: 0o600 });
    await fsp.rename(tmp, file);
  }

  let queue = Promise.resolve();
  const serial = fn => {
    const run = queue.then(fn, fn);
    queue = run.catch(() => {});
    return run;
  };

  /** The file's lines without `name`'s own line(s); everything else kept as it is. */
  function without(text, name) {
    return text.replace(/\r\n/g, '\n').split('\n').filter(line => {
      const at = line.indexOf('=');
      return !(at > 0 && !line.trim().startsWith('#') && line.slice(0, at).trim() === name);
    });
  }

  return {
    file,
    /** Every key in the file (names and values: for this process only). */
    async all() {
      return parseDotenv(await readText());
    },
    /** Set one key; other lines and comments stay as they are. */
    set(name, value) {
      return serial(async () => {
        const problem = checkKeyValue(value);
        if (problem) throw new Error(problem);
        const lines = without(await readText(), name);
        while (lines.length && lines[lines.length - 1] === '') lines.pop();
        lines.push(`${name}=${String(value).trim()}`, '');
        await write(lines.join('\n'));
      });
    },
    /** Remove one key. Removing one that is not there is fine. */
    remove(name) {
      return serial(async () => {
        const text = await readText();
        if (!text) return;
        await write(without(text, name).join('\n'));
      });
    },
    /**
     * At start: put the file's keys into `env`, never over one already set
     * (an empty one does not count). Returns the names it set.
     */
    applySync(env = process.env) {
      let text = '';
      try { text = fs.readFileSync(file, 'utf8'); } catch { return []; }
      const applied = [];
      for (const [k, v] of Object.entries(parseDotenv(text))) {
        if (env[k] || PRIVATE_KEYS.has(k)) continue;
        env[k] = v;
        applied.push(k);
      }
      return applied;
    },
  };
}
