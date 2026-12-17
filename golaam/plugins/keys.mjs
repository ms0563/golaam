// ─────────────────────────────────────────────────────────────────────────────
// A chat's key, handed to each request (board "Several keys, compared")
// ─────────────────────────────────────────────────────────────────────────────
// OpenCode starts with one key per provider (key 1, from the environment).
// Before each request to a model this asks golaam-next's server which key the
// chat goes with (web-ui/routes/key-pool.mjs: fill first, a resting key
// skipped) and sets it in the header that model's library reads
// (golaam/keys/key-headers.mjs); OpenCode passes these headers last, so they
// win. No answer, or the server says "the engine's own": nothing is set, and
// key 1 answers as before.
// Loaded with the server's address and a secret made at each start, given to
// this plugin only (routes/opencode.mjs golaamPlugins): the page's token does
// not open the route that hands out keys.
//
// And the other way round (security review M2, 2026-11-05): a command the AI
// runs gets none of them. OpenCode gives every command its whole environment
// (tool/shell.ts shellEnv, the terminal's ! and its pane: all through the
// shell.env hook), and Golaam's environment holds every saved key, the
// engine's password and its config (which carries the page's token and the
// key secret). So for commands those names are set empty: one innocent-looking
// command, or a planted script it runs, cannot read them from the environment.
// (A command still runs as you, so this is a second wall, not the only one.)
// ─────────────────────────────────────────────────────────────────────────────

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CHAT_KEYS } from '../keys/rows.mjs';
import { parseDotenv } from '../keys/store.mjs';

/** What Golaam puts in the engine's environment beyond the key file: its own secrets, and keys under a second name. */
const ENGINE_SECRETS = ['OPENCODE_SERVER_PASSWORD', 'OPENCODE_CONFIG_CONTENT', 'GOLAAM_WEB_TOKEN', 'CLAUDE_CODE_OAUTH_TOKEN'];

/** The names a command must not see: every key in Golaam's key file (read now), and the engine's own. */
export function secretNames(home) {
  let saved = {};
  try { saved = parseDotenv(readFileSync(join(home, '.env'), 'utf8')); } catch { /* no key file yet */ }
  return new Set([...Object.keys(saved), ...CHAT_KEYS.map(row => row.readAs).filter(Boolean), ...ENGINE_SECRETS]);
}

/** For a command: each secret name present in `env`, set empty (OpenCode lays these over its own environment). */
export function commandEnv(home, env = process.env) {
  const out = {};
  for (const name of secretNames(home)) if (env[name] !== undefined) out[name] = '';
  return out;
}

/** {name, value} for this request, or null. Never throws: a slow or absent server leaves key 1. */
export async function askKey({ url, secret, provider, model, npm, sessionID, messageID, fetchImpl = fetch }) {
  try {
    const res = await fetchImpl(`${url}/api/keys/pick`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-golaam-engine-key': secret },
      body: JSON.stringify({ provider, model, npm, sessionID, messageID }),
      signal: AbortSignal.timeout(3000),
    });
    if (!res.ok) return null;
    const answer = await res.json();
    const h = answer?.header;
    return h && typeof h.name === 'string' && typeof h.value === 'string' && h.value ? { name: h.name, value: h.value } : null;
  } catch {
    return null;
  }
}

export default {
  id: 'golaam-keys',
  async server(_input, options = {}) {
    const { url, secret } = options;
    const home = options.home || process.env.GOLAAM_CONFIG_DIR;
    const hooks = home ? { 'shell.env': async (_input, output) => { Object.assign(output.env, commandEnv(home)); } } : {};
    if (!url || !secret) return hooks;
    return {
      ...hooks,
      'chat.headers': async (input, output) => {
        const header = await askKey({ url, secret, provider: input.model?.providerID, model: input.model?.id, npm: input.model?.api?.npm, sessionID: input.sessionID, messageID: input.message?.id });
        if (header) output.headers[header.name] = header.value;
      },
    };
  },
};
