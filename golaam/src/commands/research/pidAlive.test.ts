import { describe, expect, test } from 'bun:test'
import { pidAlive } from './researchJob.ts'

// Break-it M17 (2026-11-04): schedules.test.ts timed out at 5 s on Windows, 4 runs in 5.
// Measured: its two slowest tests ask "is this task's worker still running?" 15 and 13
// times, and on Windows every ask started the tasklist program ("seconds on a busy
// Windows", ResearchOrchestrator.test.ts). The page, the runner and every tick of the
// schedules asked the same way. The system answers it directly on every platform
// (process.kill(pid, 0), as browserFiles.ts and appBrowser.mjs already ask on Windows).
describe('is a worker still running', () => {
  const asWindows = (run: () => void) => {
    const platform = Object.getOwnPropertyDescriptor(process, 'platform')!
    const path = process.env.PATH
    Object.defineProperty(process, 'platform', { value: 'win32' })
    // No program can be found: an answer that needs tasklist cannot be had.
    process.env.PATH = ''
    try {
      run()
    } finally {
      Object.defineProperty(process, 'platform', platform)
      process.env.PATH = path
    }
  }

  test('on Windows too, the system answers; no program is started for it', async () => {
    const ended = Bun.spawn([process.execPath, '-e', '0'])
    await ended.exited
    asWindows(() => {
      expect(pidAlive(process.pid)).toBe(true)
      expect(pidAlive(ended.pid)).toBe(false)
    })
  })

  test('no pid is never running', () => {
    expect(pidAlive(0)).toBe(false)
    expect(pidAlive(-1)).toBe(false)
  })
})
