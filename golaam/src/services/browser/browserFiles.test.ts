import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PRESENCE_MS, presencePath } from '../activity/presence.js'
import { controlPath, getBrowserDir, golaamUsingBrowser, IDLE_CLOSE_MS, noteBackgroundUse, usedPath } from './browserFiles.js'

/**
 * When Golaam's side counts as using its browser, which the watchdog asks
 * before closing it. Golaam closed, a recent step no longer keeps it: the
 * browser used to stay open, hidden, after Golaam-Web was stopped with Ctrl+C,
 * with nothing left to close it.
 */
let home: string
let saved: string | undefined
beforeAll(() => {
  saved = process.env.GOLAAM_CONFIG_DIR
  home = mkdtempSync(join(tmpdir(), 'golaam-browser-files-'))
  process.env.GOLAAM_CONFIG_DIR = home
  if (!getBrowserDir().startsWith(home) || !presencePath().startsWith(home)) {
    throw new Error('browser files are not inside the test home; refusing to write')
  }
})
beforeEach(() => {
  rmSync(join(home, 'browser'), { recursive: true, force: true })
  rmSync(join(home, 'activity'), { recursive: true, force: true })
})
afterAll(() => {
  if (saved === undefined) delete process.env.GOLAAM_CONFIG_DIR
  else process.env.GOLAAM_CONFIG_DIR = saved
  rmSync(home, { recursive: true, force: true })
})

const now = Date.now()
const minutes = (n: number) => n * 60_000

function stepAt(at: number): void {
  mkdirSync(getBrowserDir(), { recursive: true })
  writeFileSync(usedPath(), String(at))
}

function golaamOpenAt(at: number): void {
  mkdirSync(join(home, 'activity'), { recursive: true })
  writeFileSync(presencePath(), String(at))
  utimesSync(presencePath(), at / 1000, at / 1000)
}

describe('while Golaam is open: as before', () => {
  test('a step in the last thirty minutes keeps the browser', () => {
    golaamOpenAt(now)
    stepAt(now - minutes(5))
    expect(golaamUsingBrowser(now)).toBe(true)
  })

  test('thirty minutes unused, it may close', () => {
    golaamOpenAt(now)
    stepAt(now - IDLE_CLOSE_MS - 1000)
    expect(golaamUsingBrowser(now)).toBe(false)
  })
})

describe('Golaam closed', () => {
  test('a recent step no longer keeps a hidden browser', () => {
    golaamOpenAt(now - PRESENCE_MS - 1000)
    stepAt(now - minutes(2))
    expect(golaamUsingBrowser(now)).toBe(false)
  })

  test('never opened at all (no presence), the same', () => {
    stepAt(now - minutes(2))
    expect(golaamUsingBrowser(now)).toBe(false)
  })

  test('a background task still at work keeps it; once it has ended, it does not', () => {
    stepAt(now - minutes(2))
    noteBackgroundUse(now - minutes(2), process.pid)
    expect(golaamUsingBrowser(now)).toBe(true)
    rmSync(join(getBrowserDir(), 'background'), { recursive: true, force: true })
    noteBackgroundUse(now - minutes(2), 999999)
    expect(golaamUsingBrowser(now)).toBe(false)
    // An ended task's file is taken away on the way.
    expect(existsSync(join(getBrowserDir(), 'background', '999999'))).toBe(false)
  })

  test('a task that has not used it for thirty minutes does not keep it', () => {
    stepAt(now - minutes(2))
    noteBackgroundUse(now - IDLE_CLOSE_MS - 1000, process.pid)
    expect(golaamUsingBrowser(now)).toBe(false)
  })

  test('the user has it: kept, whatever else', () => {
    mkdirSync(getBrowserDir(), { recursive: true })
    writeFileSync(controlPath(), '{}')
    expect(golaamUsingBrowser(now)).toBe(true)
  })
})
