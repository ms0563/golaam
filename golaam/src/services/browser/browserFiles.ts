/**
 * Golaam's browser, as files: where it keeps its things, how it shows, and
 * whether the user has it. Small on purpose: the browser's host
 * (chatgptWeb/browserHost.ts) reads these too, and must not import the
 * Browser tool's whole module to do it.
 *
 *     ~/.golaam-next/browser/profile/       the browser's profile
 *     ~/.golaam-next/browser/settings.json  how it shows: inside Golaam or its own window
 *     ~/.golaam-next/browser/control.json   the user has taken control; Golaam waits
 *
 * golaam-next: ported from the old Golaam (its src/services/browser); its home
 * is golaam-next's own (engines/home.ts), never the old Golaam's ~/.golaam.
 */
import { mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { getConfigHomeDir } from '../../../engines/home.ts'
import { golaamOpen } from '../activity/presence.js'
import { controlLapsed } from './browserRules.mjs'

export const getBrowserDir = () => join(getConfigHomeDir(), 'browser')
export const browserProfileDir = () => join(getBrowserDir(), 'profile')
export const controlPath = () => join(getBrowserDir(), 'control.json')
export const settingsPath = () => join(getBrowserDir(), 'settings.json')

// "inside": the browser shows inside Golaam-Web, live beside the chat
// (web-ui/routes/browser-live.mjs streams it), and nowhere else: a real window
// kept off-screen, its taskbar button hidden on Windows (sites still see a
// normal browser). "window": the way it was first built (boards 16–17), a
// window of its own.
export type BrowserMode = 'inside' | 'window'

export function browserMode(): BrowserMode {
  try {
    return (JSON.parse(readFileSync(settingsPath(), 'utf8')) as { mode?: string }).mode === 'window' ? 'window' : 'inside'
  } catch {
    return 'inside'
  }
}

/**
 * A clean browser (board 19): no extensions, nothing synced, no browser
 * account, the way OpenClaw runs its own. On unless the user chose their
 * browser's own extensions and account in Settings → Browser.
 */
export function browserClean(): boolean {
  try {
    return (JSON.parse(readFileSync(settingsPath(), 'utf8')) as { clean?: unknown }).clean !== false
  } catch {
    return true
  }
}

/** settings.json with the given values changed and the rest kept. */
export function writeBrowserSettings(change: { mode?: BrowserMode; clean?: boolean }): void {
  let settings: Record<string, unknown> = {}
  try {
    settings = JSON.parse(readFileSync(settingsPath(), 'utf8')) as Record<string, unknown>
  } catch { /* a first choice */ }
  mkdirSync(getBrowserDir(), { recursive: true })
  writeFileSync(settingsPath(), JSON.stringify({ ...settings, ...change }, null, 2))
}

/**
 * What a Chromium profile carries, from its own files: whether a browser
 * account is signed in to it (Edge signs a new profile in to the Windows
 * account by itself; Chrome and Brave do when asked), and how many extensions
 * are installed in it. Read without starting it.
 */
export function profileState(profileDir = browserProfileDir()): { signedIn: boolean; extensions: number } {
  const read = (name: string): Record<string, unknown> => {
    try {
      return JSON.parse(readFileSync(join(profileDir, 'Default', name), 'utf8')) as Record<string, unknown>
    } catch {
      return {}
    }
  }
  const prefs = read('Preferences') as { account_info?: unknown[]; extensions?: { settings?: Record<string, { location?: number; manifest?: unknown }> } }
  const secure = read('Secure Preferences') as typeof prefs
  // Location 1: installed from a store or brought in by sync, as the user's own are.
  const installed = Object.values(secure.extensions?.settings ?? prefs.extensions?.settings ?? {}).filter(e => e.location === 1 && e.manifest)
  return { signedIn: Array.isArray(prefs.account_info) && prefs.account_info.length > 0, extensions: installed.length }
}

/**
 * Whether the user has the browser. Inside Golaam it lapses once no panel has
 * shown it for CONTROL_LAPSE_MS (browserRules.mjs): the file goes, as if given
 * back. Its own window keeps it until given back there.
 */
export function inControl(now = Date.now()): boolean {
  let touched: number
  try {
    touched = statSync(controlPath()).mtimeMs
  } catch {
    return false
  }
  if (browserMode() === 'inside' && controlLapsed(touched, now)) {
    rmSync(controlPath(), { force: true })
    return false
  }
  return true
}

/** When a step last used it (browser/used). */
export const usedPath = () => join(getBrowserDir(), 'used')
/** The browser closes after this long unused (board 19). */
export const IDLE_CLOSE_MS = 30 * 60_000

/** A background task's last step, one file per task (browser/background/<pid>). */
const backgroundDir = () => join(getBrowserDir(), 'background')

/** A step taken by a background task: it keeps the browser while it works, Golaam open or not. */
export function noteBackgroundUse(now = Date.now(), pid = process.pid): void {
  mkdirSync(backgroundDir(), { recursive: true })
  writeFileSync(join(backgroundDir(), String(pid)), String(now))
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM'
  }
}

/** A background task still at work that used the browser within IDLE_CLOSE_MS. An ended task's file goes. */
function backgroundUsing(now: number): boolean {
  let names: string[]
  try {
    names = readdirSync(backgroundDir())
  } catch {
    return false
  }
  let using = false
  for (const name of names) {
    const path = join(backgroundDir(), name)
    const pid = Number(name)
    if (!pid || !alive(pid)) {
      rmSync(path, { force: true })
      continue
    }
    try {
      if (now - (Number(readFileSync(path, 'utf8')) || 0) < IDLE_CLOSE_MS) using = true
    } catch { /* being written */ }
  }
  return using
}

/**
 * Whether Golaam's side is using the browser: the user has it, or a step used
 * it within IDLE_CLOSE_MS while Golaam is still open (activity/presence.ts) or
 * by a background task still at work. Golaam closed, a recent step keeps
 * nothing: a hidden browser never outlives Golaam. ChatGPT Web asks this
 * before closing the browser they share; Golaam asks ChatGPT Web's leases the
 * same (golaamBrowser.ts).
 */
export function golaamUsingBrowser(now = Date.now()): boolean {
  if (inControl()) return true
  let used: number
  try {
    used = Number(readFileSync(usedPath(), 'utf8')) || 0
  } catch {
    return false
  }
  if (now - used >= IDLE_CLOSE_MS) return false
  return golaamOpen(now) || backgroundUsing(now)
}
