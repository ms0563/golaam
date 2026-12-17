// ─────────────────────────────────────────────────────────────────────────────
// What the engines need from golaam-next: its home folder, and its keys
// ─────────────────────────────────────────────────────────────────────────────
// The engine files came from the old Golaam (its src/services/engines/, the
// old Golaam's own work) with two lookups swapped for these:
//   - getConfigHomeDir: golaam-next's home (GOLAAM_CONFIG_DIR, which the
//     server sets; ~/.golaam-next otherwise). Never the old Golaam's.
//   - a key: the environment first, else golaam-next's own key file
//     (golaam/keys), read at the moment it is needed. A key saved in Settings
//     for an engine does not restart OpenCode, where the engines' tools run,
//     so OpenCode's own environment would not have it yet.
// The old "a chat vendor set up through GOLAAM_CLOUD_* counts too" fallback is
// gone: golaam-next has no GOLAAM_CLOUD_* variables.
// ─────────────────────────────────────────────────────────────────────────────

import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { parseDotenv } from '../keys/store.mjs'

export function getConfigHomeDir(): string {
  return process.env.GOLAAM_CONFIG_DIR || join(homedir(), '.golaam-next')
}

/** A key by name: the environment, else golaam-next's key file. Never cached. */
export function homeKey(name: string): string {
  const direct = (process.env[name] ?? '').trim()
  if (direct) return direct
  try {
    return (parseDotenv(readFileSync(join(getConfigHomeDir(), '.env'), 'utf8'))[name] ?? '').trim()
  } catch {
    return ''
  }
}
