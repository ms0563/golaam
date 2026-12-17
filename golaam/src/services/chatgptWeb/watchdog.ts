// ─────────────────────────────────────────────────────────────────────────────
// The browser's watchdog
// ─────────────────────────────────────────────────────────────────────────────
// Started beside Golaam's hidden browser as `bun watchdog-main.ts --home <dir>`
// (golaam-next: its own entry beside this file), one per browser, by whatever connects to it first: a ChatGPT
// Web turn, the Browser tool, Golaam-Web's panel. It lives as long as the
// browser and closes it once nothing uses it, so a hidden browser never
// outlives Golaam:
// - ChatGPT Web: no Golaam counts as a ChatGPT user (usage.ts): none used
//   ChatGPT in the last ten minutes, or every one that did is gone — including
//   a Golaam killed outright, which never runs its own exit cleanup. It then
//   stops the tunnel, once, and only if ChatGPT was used in this browser.
// - Golaam's side (boards 23–24): not using it either (browserFiles.ts
//   golaamUsingBrowser): thirty minutes unused, or Golaam closed and no
//   background task at work.
// A window on screen is left alone, as someone may be signing in.
// ─────────────────────────────────────────────────────────────────────────────

import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { golaamUsingBrowser } from '../browser/browserFiles.js'
import { getSharedBrowser } from './browserHost.js'
import { stopTunnelInBackground } from './tunnel.js'
import { getConfigDir } from './upstream/config.js'
import { isAlive, liveUsers } from './usage.js'

const WATCH_INTERVAL_MS = 20_000

const pidFile = (home: string) => join(home, 'watchdog.json')

function watchdogAlive(home: string): boolean {
  try {
    const { pid } = JSON.parse(readFileSync(pidFile(home), 'utf8')) as { pid?: unknown }
    return typeof pid === 'number' && pid !== process.pid && isAlive(pid)
  } catch {
    return false
  }
}

export type WatchdogLook = { browserRunning: boolean; users: number; shown: boolean; golaamUsing: boolean }

/**
 * What to do after one look. It acts only on the second empty look in a row,
 * so a Golaam that is about to start a turn is not caught between two writes:
 * 'close' the browser and stop the tunnel, or, while Golaam's side still uses
 * the browser, 'leave' it, stop only the tunnel, and keep watching.
 */
export function watchdogStep(look: WatchdogLook, emptyBefore: boolean): 'exit' | 'close' | 'leave' | 'wait' | 'wait-empty' {
  if (!look.browserRunning) return 'exit'
  if (look.users > 0 || look.shown) return 'wait'
  if (!emptyBefore) return 'wait-empty'
  return look.golaamUsing ? 'leave' : 'close'
}

/** This process is the watchdog: connecting to the browser must not start another. */
let watching = false

/**
 * The watchdog's entry, beside this file (golaam-next has no Golaam build to
 * run with a flag). Only under Bun, and never in tests.
 */
function watchdogEntry(execPath: string): string | undefined {
  if (process.env.NODE_ENV === 'test' || !/bun(\.exe)?$/i.test(execPath)) return undefined
  const entry = join(dirname(fileURLToPath(import.meta.url)), 'watchdog-main.ts')
  return existsSync(entry) ? entry : undefined
}

/** Start the watchdog for this browser, unless one is already watching it. */
export function ensureChatGptWebWatchdog(
  home = getConfigDir(),
  entry = process.argv[1] ?? '',
  execPath = process.execPath,
): void {
  if (watching || watchdogAlive(home)) return
  void entry
  const main = watchdogEntry(execPath)
  if (!main) return
  try {
    spawn(execPath, [main, '--home', home], {
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
    }).unref()
  } catch {
    // Without it, a Golaam exiting normally still closes the browser.
  }
}

export async function runChatGptWebWatchdog(argv: readonly string[]): Promise<void> {
  const at = argv.indexOf('--home')
  const home = at >= 0 && argv[at + 1] ? argv[at + 1]! : getConfigDir()
  if (watchdogAlive(home)) return
  watching = true
  mkdirSync(home, { recursive: true })
  writeFileSync(pidFile(home), JSON.stringify({ pid: process.pid }))
  const host = getSharedBrowser()
  // The tunnel is ChatGPT Web's: stopped only when ChatGPT was used here, and once.
  let chatgptUsed = liveUsers(home).length > 0
  let tunnelStopped = false
  const stopTunnel = () => {
    if (chatgptUsed && !tunnelStopped) stopTunnelInBackground(home)
    tunnelStopped = true
  }
  let emptyBefore = false
  for (;;) {
    await new Promise(resolve => setTimeout(resolve, WATCH_INTERVAL_MS))
    const browserRunning = await host.isRunning()
    const users = browserRunning ? liveUsers(home).length : 0
    if (users > 0) {
      chatgptUsed = true
      tunnelStopped = false
    }
    const shown = browserRunning && users === 0 ? await host.isShown().catch(() => false) : false
    const step = watchdogStep({ browserRunning, users, shown, golaamUsing: golaamUsingBrowser() }, emptyBefore)
    if (step === 'exit') {
      if (liveUsers(home).length === 0) stopTunnel()
      return
    }
    if (step === 'close') {
      await host.shutdown().catch(() => {})
      stopTunnel()
      return
    }
    if (step === 'leave') {
      // Golaam's side still has it: watched on, and closed once that ends too.
      stopTunnel()
      continue
    }
    emptyBefore = step === 'wait-empty'
  }
}
