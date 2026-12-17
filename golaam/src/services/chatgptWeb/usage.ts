// ─────────────────────────────────────────────────────────────────────────────
// Who is using Golaam's ChatGPT browser
// ─────────────────────────────────────────────────────────────────────────────
// The hidden browser is shared by the terminal and every Golaam-Web chat, and
// outlives the Golaam that started it. It must not outlive their use of it:
// seen, it ran on hidden — the tunnel beside it — after the terminal and the
// Golaam-Web server had both been closed.
//
// Each Golaam process that uses ChatGPT keeps a lease, users/<pid>.json, with
// when it last did. It counts as a user while it is alive and either mid-answer
// or used ChatGPT within CHATGPT_IDLE_MS. Once none counts, the browser and the
// tunnel close:
//   - the watchdog started beside the browser checks (watchdog.ts), which also
//     covers a Golaam killed outright — a terminal window closed, a server
//     stopped — that never runs its own cleanup;
//   - a Golaam exiting normally checks on its way out, so that is immediate.
// Closing the browser signs nothing out: the sign-in lives in its profile on
// disk, and the next ChatGPT message starts it again.
// ─────────────────────────────────────────────────────────────────────────────

import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { getConfigDir } from './upstream/config.js'

/** How long after its last ChatGPT message a Golaam stops counting as a user. */
export const CHATGPT_IDLE_MS = 10 * 60_000

export type ChatGptLease = { pid: number; lastUsedAt: number; busy: boolean }

const usersDir = (home: string) => join(home, 'users')

export function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM'
  }
}

export function writeLease(lease: ChatGptLease, home = getConfigDir()): void {
  mkdirSync(usersDir(home), { recursive: true })
  writeFileSync(join(usersDir(home), `${lease.pid}.json`), JSON.stringify(lease))
}

export function removeLease(pid = process.pid, home = getConfigDir()): void {
  rmSync(join(usersDir(home), `${pid}.json`), { force: true })
}

/**
 * The Golaam processes that still count as users, other than `except`. The
 * lease of a process that is gone is removed on the way rather than counted.
 */
export function liveUsers(
  home = getConfigDir(),
  except?: number,
  now = Date.now(),
  alive: (pid: number) => boolean = isAlive,
): number[] {
  const dir = usersDir(home)
  if (!existsSync(dir)) return []
  const users: number[] = []
  for (const name of readdirSync(dir)) {
    if (!name.endsWith('.json')) continue
    const path = join(dir, name)
    let lease: Partial<ChatGptLease>
    try {
      lease = JSON.parse(readFileSync(path, 'utf8')) as Partial<ChatGptLease>
    } catch {
      continue
    }
    if (typeof lease.pid !== 'number' || lease.pid === except) continue
    if (!alive(lease.pid)) {
      rmSync(path, { force: true })
      continue
    }
    if (lease.busy === true || now - (lease.lastUsedAt ?? 0) < CHATGPT_IDLE_MS) users.push(lease.pid)
  }
  return users
}
