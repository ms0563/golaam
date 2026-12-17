import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import {
  claimRunner,
  codeStamp,
  ensureRunner,
  getActivitySettings,
  golaamOpen,
  recordRunnerCode,
  PRESENCE_MS,
  releaseRunner,
  runnerPidPath,
  setRunMode,
  shouldKeepRunning,
  signInEntry,
  signInEntryPath,
  touchPresence,
} from './runner.js'
import { createSchedule, getSchedulesDir, runScheduleNow, updateSchedule } from './schedules.js'

let home: string
const saved: Record<string, string | undefined> = {}
beforeAll(() => {
  for (const k of ['GOLAAM_CONFIG_DIR', 'APPDATA']) saved[k] = process.env[k]
  home = mkdtempSync(join(tmpdir(), 'golaam-runner-'))
  process.env.GOLAAM_CONFIG_DIR = home
  // The sign-in entry must land in the test home, never the real Startup folder.
  process.env.APPDATA = join(home, 'AppData')
  if (!getSchedulesDir().startsWith(home) || (process.platform === 'win32' && !signInEntryPath().startsWith(home))) {
    throw new Error('runner files are not inside the test home; refusing to write')
  }
})
beforeEach(() => rmSync(join(home, 'activity'), { recursive: true, force: true }))
afterAll(() => {
  for (const [k, v] of Object.entries(saved)) {
    if (v === undefined) delete process.env[k]
    else process.env[k] = v
  }
  rmSync(home, { recursive: true, force: true })
})

const cwd = join(tmpdir(), 'Golaam')
const aSchedule = () => createSchedule({ kind: 'schedule', title: 'Morning', prompt: 'Check.', cron: '0 8 * * *', cwd, runsOn: {} }).schedule!

describe('one runner at a time', () => {
  test('the first takes the lock; another live one is refused; a dead one\'s is taken', () => {
    expect(claimRunner(process.pid)).toBe(true)
    expect(claimRunner(process.pid)).toBe(true)
    // A different, living process (this test's parent) holds it: refused.
    releaseRunner(process.pid)
    writeFileSync(runnerPidPath(), String(process.ppid))
    expect(claimRunner(process.pid)).toBe(false)
    // Left by a process that is gone.
    writeFileSync(runnerPidPath(), '999999')
    expect(claimRunner(process.pid)).toBe(true)
    releaseRunner(process.pid)
    expect(existsSync(runnerPidPath())).toBe(false)
  })
})

describe('when it runs', () => {
  test('only while there is something to run', () => {
    touchPresence()
    expect(shouldKeepRunning()).toBe(false)
    const s = aSchedule()
    expect(shouldKeepRunning()).toBe(true)
    updateSchedule(s.id, { enabled: false })
    expect(shouldKeepRunning()).toBe(false)
    runScheduleNow(s.id)
    expect(shouldKeepRunning()).toBe(true)
  })

  test('"While Golaam is open": stops a few minutes after the last Golaam closed', () => {
    aSchedule()
    touchPresence()
    expect(golaamOpen()).toBe(true)
    const presence = join(home, 'activity', 'presence')
    const old = (Date.now() - PRESENCE_MS - 1000) / 1000
    utimesSync(presence, old, old)
    expect(golaamOpen()).toBe(false)
    expect(shouldKeepRunning()).toBe(false)
  })

  test('"With the computer": does not wait for Golaam', () => {
    aSchedule()
    mkdirSync(join(home, 'activity'), { recursive: true })
    writeFileSync(join(home, 'activity', 'settings.json'), JSON.stringify({ runMode: 'computer' }))
    expect(golaamOpen()).toBe(false)
    expect(shouldKeepRunning()).toBe(true)
  })

  test('is started when needed and not otherwise', () => {
    const started: string[] = []
    expect(ensureRunner('/golaam', r => started.push(r))).toBe(false)
    aSchedule()
    expect(ensureRunner('/golaam', r => started.push(r))).toBe(true)
    writeFileSync(runnerPidPath(), String(process.pid))
    expect(ensureRunner('/golaam', r => started.push(r))).toBe(false)
    expect(started).toEqual(['/golaam'])
  })
})

describe('a runner on an older Golaam is replaced', () => {
  // A checkout: .git with its branch at a commit.
  const checkout = (commit: string, how: 'ref' | 'packed' | 'detached' = 'ref') => {
    const root = join(home, `co-${how}`)
    rmSync(root, { recursive: true, force: true })
    mkdirSync(join(root, '.git', 'refs', 'heads'), { recursive: true })
    if (how === 'detached') writeFileSync(join(root, '.git', 'HEAD'), `${commit}\n`)
    else writeFileSync(join(root, '.git', 'HEAD'), 'ref: refs/heads/main\n')
    if (how === 'ref') writeFileSync(join(root, '.git', 'refs', 'heads', 'main'), `${commit}\n`)
    if (how === 'packed') writeFileSync(join(root, '.git', 'packed-refs'), `# pack-refs\n${commit} refs/heads/main\n`)
    return root
  }

  test("the checkout's commit, however git keeps it; nothing when there is no .git", () => {
    expect(codeStamp(checkout('aaa111', 'ref'))).toBe('aaa111')
    expect(codeStamp(checkout('bbb222', 'packed'))).toBe('bbb222')
    expect(codeStamp(checkout('ccc333', 'detached'))).toBe('ccc333')
    expect(codeStamp(join(home, 'no-such-checkout'))).toBe('')
  })

  test('restarting Golaam after an update replaces the old runner; the same one is left alone', () => {
    aSchedule()
    const root = checkout('old000')
    writeFileSync(runnerPidPath(), String(process.pid))
    recordRunnerCode(root)
    const started: string[] = []
    const stopped: number[] = []
    const stop = (pid: number) => (stopped.push(pid), true)
    expect(ensureRunner(root, r => started.push(r), stop)).toBe(false)
    checkout('new111')
    expect(ensureRunner(root, r => started.push(r), stop)).toBe(true)
    expect(stopped).toEqual([process.pid])
    expect(started).toEqual([root])
  })

  test('a runner from before this rule (it said nothing) is replaced too', () => {
    aSchedule()
    const root = checkout('abc123')
    writeFileSync(runnerPidPath(), String(process.pid))
    const started: string[] = []
    expect(ensureRunner(root, r => started.push(r), () => true)).toBe(true)
    expect(started).toEqual([root])
  })

  test('one that will not stop is left, and no second one is started', () => {
    aSchedule()
    const root = checkout('abc123')
    writeFileSync(runnerPidPath(), String(process.pid))
    const started: string[] = []
    expect(ensureRunner(root, r => started.push(r), () => false)).toBe(false)
    expect(started).toEqual([])
  })

  test('no way to tell which Golaam this is: the running one is kept', () => {
    aSchedule()
    writeFileSync(runnerPidPath(), String(process.pid))
    const stopped: number[] = []
    expect(ensureRunner(join(home, 'not-a-checkout'), () => {}, pid => (stopped.push(pid), true))).toBe(false)
    expect(stopped).toEqual([])
  })
})

describe('"With the computer": started at sign-in', () => {
  test('Windows: a hidden script in the Startup folder', () => {
    expect(signInEntryPath('win32', 'C:\\Users\\a')).toMatch(/Startup[\\/]golaam-next background\.vbs$/)
    const vbs = signInEntry('C:\\Golaam Code', 'C:\\bun\\bun.exe', 'win32', undefined)
    expect(vbs).toContain('shell.CurrentDirectory = "C:\\Golaam Code"')
    expect(vbs).toContain('shell.Run """C:\\bun\\bun.exe"" run ""C:\\Golaam Code\\web-ui\\runner.mjs""", 0, False')
    expect(vbs).not.toContain('GOLAAM_CONFIG_DIR')
    expect(signInEntry('C:\\g', 'bun.exe', 'win32', 'D:\\home')).toContain('("GOLAAM_CONFIG_DIR") = "D:\\home"')
  })

  test('macOS: a LaunchAgent that runs at load', () => {
    expect(signInEntryPath('darwin', '/Users/a')).toBe('/Users/a/Library/LaunchAgents/com.golaam-next.runner.plist')
    const plist = signInEntry('/opt/golaam', '/usr/local/bin/bun', 'darwin', undefined)
    expect(plist).toContain('<key>RunAtLoad</key><true/>')
    expect(plist).toContain('<string>/usr/local/bin/bun</string><string>run</string>')
  })

  // Break-it H6: launchd gives a LaunchAgent no PATH of yours, so nothing started by name (bun, git,
  // Homebrew's tools) was found. The entry carries the PATH Golaam had when it was turned on, bun's folder first.
  test("macOS: the LaunchAgent carries a PATH, bun's folder first", () => {
    const plist = signInEntry('/opt/golaam', '/Users/a/.bun/bin/bun', 'darwin', undefined, '/usr/bin:/bin')
    expect(plist).toContain('<key>PATH</key><string>/Users/a/.bun/bin:/usr/bin:/bin</string>')
    expect(signInEntry('/opt/golaam', '/Users/a/.bun/bin/bun', 'darwin', undefined, '')).toContain('<key>PATH</key><string>/Users/a/.bun/bin:/usr/bin:/bin:/usr/sbin:/sbin</string>')
  })

  test('Linux: an autostart entry', () => {
    expect(signInEntryPath('linux', '/home/a')).toBe('/home/a/.config/autostart/golaam-next-runner.desktop')
    expect(signInEntry('/opt/golaam', '/usr/bin/bun', 'linux', undefined)).toContain('Exec=env GOLAAM_PROJECT_ROOT="/opt/golaam" "/usr/bin/bun" run')
  })

  test.if(process.platform === 'win32')('choosing it adds the entry; choosing "open" removes it', () => {
    expect(getActivitySettings().runMode).toBe('open')
    expect(setRunMode('computer', cwd)).toEqual({ ok: true })
    expect(getActivitySettings().runMode).toBe('computer')
    expect(readFileSync(signInEntryPath(), 'utf8')).toContain('runner.mjs')
    expect(setRunMode('open', cwd)).toEqual({ ok: true })
    expect(existsSync(signInEntryPath())).toBe(false)
    expect(getActivitySettings().runMode).toBe('open')
  })
})
