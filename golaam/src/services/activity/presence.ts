/**
 * Whether Golaam is open: Golaam-Web touches this file every minute while it
 * is up (web-ui/server.js). Small on
 * purpose: Golaam's browser asks it too (browser/browserFiles.ts), and must not
 * import the runner, schedules and Telegram to do it.
 */
import { statSync } from 'fs'
import { join } from 'path'
import { getConfigHomeDir } from '../../../engines/home.ts'

/** Golaam counts as open while something touched presence this recently. */
export const PRESENCE_MS = 3 * 60_000

export const presencePath = () => join(getConfigHomeDir(), 'activity', 'presence')

export function golaamOpen(now = Date.now()): boolean {
  try {
    return now - statSync(presencePath()).mtimeMs < PRESENCE_MS
  } catch {
    return false
  }
}
