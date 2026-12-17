/**
 * What fires schedules, watches and the heartbeat (board 7, "Golaam runs"):
 * one small detached process, web-ui/runner.mjs, calling schedules.tick()
 * every half minute. Like a task's worker, nothing owns it: it is found by the
 * pid in its folder, and whoever needs it and finds it gone starts it again.
 *
 *   While Golaam is open   (the default) Golaam-Web and the terminal touch a
 *                          presence file while they are open; the runner stops
 *                          a few minutes after the last one closes. Anything
 *                          missed meanwhile is caught up once, when Golaam next
 *                          opens (schedules.ts).
 *   With the computer      the runner is also started at sign-in (a Startup
 *                          entry on Windows, a LaunchAgent on macOS, an
 *                          autostart entry on Linux) and does not wait for
 *                          Golaam to be open.
 *
 * Either way it only lives while there is something to run: with no schedule
 * turned on it stops, and setting one up starts it.
 */
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, writeFileSync } from 'fs'
import { homedir } from 'os'
import { join, posix, win32 } from 'path'
import { pidAlive } from '../../commands/research/researchJob.js'
import { getConfigHomeDir } from '../../../engines/home.ts'
import { telegramActive } from '../telegram/telegram.js'
import { golaamOpen, PRESENCE_MS, presencePath } from './presence.js'
import { getSchedulesDir, listSchedules } from './schedules.js'
import { bunCommand, startDetached } from '../../utils/bunCommand.js'

export { golaamOpen, PRESENCE_MS }

export type RunMode = 'open' | 'computer'
export type ActivitySettings = { runMode: RunMode }

export const TICK_MS = 30_000
/** How often an open Golaam touches it. */
export const PRESENCE_TOUCH_MS = 60_000

const activityDir = () => join(getConfigHomeDir(), 'activity')
const settingsPath = () => join(activityDir(), 'settings.json')
export const runnerPidPath = () => join(activityDir(), 'runner.pid')

function writeAtomic(path: string, text: string): void {
  mkdirSync(activityDir(), { recursive: true })
  const tmp = `${path}.${process.pid}.tmp`
  writeFileSync(tmp, text, 'utf8')
  renameSync(tmp, path)
}

export function getActivitySettings(): ActivitySettings {
  try {
    const saved = JSON.parse(readFileSync(settingsPath(), 'utf8')) as Partial<ActivitySettings>
    return { runMode: saved.runMode === 'computer' ? 'computer' : 'open' }
  } catch {
    return { runMode: 'open' }
  }
}

// ---------- presence ----------

export function touchPresence(): void {
  try {
    writeAtomic(presencePath(), String(Date.now()))
  } catch {
    /* a read-only home: the runner simply stops sooner */
  }
}

/**
 * For an open Golaam (the terminal, Golaam-Web): say so now and every minute,
 * and make sure the runner is going. A task's own worker is not "Golaam open".
 */
export function keepPresence(root: string): () => void {
  if (process.env.GOLAAM_TASK_DIR) return () => {}
  touchPresence()
  // Only a Golaam that has its web-ui folder beside it can start the runner.
  if (existsSync(join(root, 'web-ui', 'runner.mjs'))) ensureRunner(root)
  const timer = setInterval(touchPresence, PRESENCE_TOUCH_MS)
  timer.unref?.()
  return () => clearInterval(timer)
}

// ---------- is there anything to run ----------

/** Something turned on, a Run now waiting, a run whose end is not yet taken in, or Telegram to listen to. */
export function anythingToRun(): boolean {
  return telegramActive() || listSchedules().some(s => s.enabled || s.state.lastTaskId || existsSync(join(getSchedulesDir(), s.id, 'run-now')))
}

/** The runner's reason to keep going, checked every pass. */
export function shouldKeepRunning(now = Date.now()): boolean {
  if (!anythingToRun()) return false
  return getActivitySettings().runMode === 'computer' || golaamOpen(now)
}

// ---------- one runner ----------

function runnerPid(): number {
  try {
    return Number(readFileSync(runnerPidPath(), 'utf8').trim()) || 0
  } catch {
    return 0
  }
}

export function runnerAlive(): boolean {
  const pid = runnerPid()
  return pid > 0 && pidAlive(pid)
}

/** The runner takes the lock; false when another one already holds it. */
export function claimRunner(pid = process.pid): boolean {
  mkdirSync(activityDir(), { recursive: true })
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const fd = openSync(runnerPidPath(), 'wx')
      writeFileSync(fd, String(pid))
      closeSync(fd)
      return true
    } catch {
      const held = runnerPid()
      if (held === pid) return true
      if (held > 0 && pidAlive(held)) return false
      // Left by a runner that died: take it.
      rmSync(runnerPidPath(), { force: true })
    }
  }
  return false
}

export function releaseRunner(pid = process.pid): void {
  if (runnerPid() === pid) rmSync(runnerPidPath(), { force: true })
}

// ---------- which Golaam it runs ----------
//
// The runner outlives the Golaam that started it (it stops minutes after the
// last one closes), so restarting Golaam-Web, or updating Golaam, left the
// phone answered by the code it started with. It notes the checkout's commit
// as it starts; a Golaam finding it on an older one replaces it.

const runnerCodePath = () => join(activityDir(), 'runner.code')

/** The checkout's commit, read from .git without running git; '' when it cannot be told. */
export function codeStamp(root: string): string {
  try {
    const git = join(root, '.git')
    const head = readFileSync(join(git, 'HEAD'), 'utf8').trim()
    if (!head.startsWith('ref: ')) return head
    const ref = head.slice(5)
    if (existsSync(join(git, ref))) return readFileSync(join(git, ref), 'utf8').trim()
    const packed = readFileSync(join(git, 'packed-refs'), 'utf8').split(/\r?\n/).find(l => l.endsWith(` ${ref}`))
    return packed?.split(' ')[0] ?? ''
  } catch {
    return ''
  }
}

/** Said by the runner as it starts: the Golaam it runs. */
export function recordRunnerCode(root: string): void {
  writeAtomic(runnerCodePath(), codeStamp(root))
}

function runnerCode(): string {
  try {
    return readFileSync(runnerCodePath(), 'utf8').trim()
  } catch {
    return ''
  }
}

/** Ends a runner and waits (up to 5 s) until it has; true once it is gone. */
export function stopRunner(pid: number): boolean {
  try {
    process.kill(pid)
  } catch { /* already gone */ }
  const until = Date.now() + 5_000
  while (pidAlive(pid) && Date.now() < until) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100)
  if (pidAlive(pid)) return false
  if (runnerPid() === pid) rmSync(runnerPidPath(), { force: true })
  return true
}

/**
 * Start the runner, detached, unless it is already going or has nothing to do.
 * One going on an older Golaam than this checkout is replaced, so a restart or
 * an update reaches the phone too.
 */
export function ensureRunner(root: string, start: (root: string) => void = startRunner, stop: (pid: number) => boolean = stopRunner): boolean {
  try {
    if (!anythingToRun()) return false
    if (runnerAlive()) {
      const now = codeStamp(root)
      if (!now || runnerCode() === now) return false
      if (!stop(runnerPid())) return false
    }
    start(root)
    return true
  } catch {
    return false
  }
}

export function startRunner(root: string): void {
  startDetached(['run', join(root, 'web-ui', 'runner.mjs')], { cwd: root, env: { ...process.env, GOLAAM_PROJECT_ROOT: root } })
}

// ---------- "With the computer" ----------

/** Where the sign-in entry lives, per system. */
// golaam-next: its own entry, never the old Golaam's ("Golaam background.vbs" and the
// others): both apps on one machine would otherwise replace each other's at sign-in.
export function signInEntryPath(platform = process.platform, home = homedir()): string {
  if (platform === 'win32') {
    const appData = process.env.APPDATA ?? join(home, 'AppData', 'Roaming')
    return win32.join(appData, 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup', 'golaam-next background.vbs')
  }
  if (platform === 'darwin') return posix.join(home, 'Library', 'LaunchAgents', 'com.golaam-next.runner.plist')
  return posix.join(home, '.config', 'autostart', 'golaam-next-runner.desktop')
}

/** The entry's text: start runner.mjs with Bun, hidden, from Golaam's folder. */
export function signInEntry(root: string, bun: string, platform: NodeJS.Platform, configDir: string | undefined, path = process.env.PATH ?? ''): string {
  const runner = (platform === 'win32' ? win32 : posix).join(root, 'web-ui', 'runner.mjs')
  if (platform === 'win32') {
    const q = (s: string) => s.replace(/"/g, '""')
    return [
      "' Starts Golaam's background runner at sign-in (Settings, Background: With the computer).",
      'Set shell = CreateObject("WScript.Shell")',
      `shell.CurrentDirectory = "${q(root)}"`,
      ...(configDir ? [`shell.Environment("PROCESS")("GOLAAM_CONFIG_DIR") = "${q(configDir)}"`] : []),
      `shell.Environment("PROCESS")("GOLAAM_PROJECT_ROOT") = "${q(root)}"`,
      `shell.Run """${q(bun)}"" run ""${q(runner)}""", 0, False`,
      '',
    ].join('\r\n')
  }
  const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;')
  if (platform === 'darwin') {
    // launchd gives no PATH of the user's (only /usr/bin:/bin:/usr/sbin:/sbin): the one Golaam had when
    // this was turned on, bun's own folder first, so what the runner starts by name is found (break-it H6).
    const dirs = [posix.dirname(bun), ...(path || '/usr/bin:/bin:/usr/sbin:/sbin').split(':')].filter(d => d && d !== '.')
    const env = { GOLAAM_PROJECT_ROOT: root, ...(configDir ? { GOLAAM_CONFIG_DIR: configDir } : {}), PATH: [...new Set(dirs)].join(':') }
    return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>com.golaam-next.runner</string>
  <key>ProgramArguments</key>
  <array><string>${esc(bun)}</string><string>run</string><string>${esc(runner)}</string></array>
  <key>WorkingDirectory</key><string>${esc(root)}</string>
  <key>EnvironmentVariables</key>
  <dict>${Object.entries(env).map(([k, v]) => `<key>${k}</key><string>${esc(v)}</string>`).join('')}</dict>
  <key>RunAtLoad</key><true/>
</dict>
</plist>
`
  }
  const envPrefix = `env GOLAAM_PROJECT_ROOT="${root}"${configDir ? ` GOLAAM_CONFIG_DIR="${configDir}"` : ''}`
  return `[Desktop Entry]
Type=Application
Name=golaam-next background
Comment=Runs Golaam's schedules and watches (Settings, Background)
Exec=${envPrefix} "${bun}" run "${runner}"
Path=${root}
NoDisplay=true
X-GNOME-Autostart-enabled=true
`
}

/** Choose how Golaam runs in the background; "With the computer" adds the sign-in entry. */
export function setRunMode(mode: RunMode, root: string): { ok: true } | { error: string } {
  const entry = signInEntryPath()
  try {
    if (mode === 'computer') {
      mkdirSync(join(entry, '..'), { recursive: true })
      writeFileSync(entry, signInEntry(root, bunCommand(), process.platform, process.env.GOLAAM_CONFIG_DIR), 'utf8')
    } else {
      rmSync(entry, { force: true })
    }
  } catch (e) {
    return { error: `Could not ${mode === 'computer' ? 'add' : 'remove'} the sign-in entry: ${(e as Error).message}` }
  }
  writeAtomic(settingsPath(), JSON.stringify({ ...getActivitySettings(), runMode: mode }, null, 2))
  ensureRunner(root)
  return { ok: true }
}
