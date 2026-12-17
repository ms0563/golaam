// Break-it H6 (2026-10-30): "With the computer" on Mac and Linux. At sign-in launchd starts the runner with
// no PATH; it started each task's worker as bare `bun`, which was not found, and nobody heard the failed
// start: the 'error' was thrown and the runner itself went down. Here PATH is empty: the worker still
// starts (this bun, by its own path), and a start that fails is heard, never thrown.
import { afterEach, describe, expect, test } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { startColdWorker } from './tasks.js'
import * as bunCommand from '../../utils/bunCommand.js'

const path0 = process.env.PATH
const temps: string[] = []
afterEach(() => {
  process.env.PATH = path0
  for (const t of temps.splice(0)) rmSync(t, { recursive: true, force: true })
})
const temp = () => {
  const t = mkdtempSync(join(tmpdir(), 'gn-worker-'))
  temps.push(t)
  return t
}
const until = async (ok: () => boolean) => {
  for (let i = 0; i < 100 && !ok(); i++) await new Promise(r => setTimeout(r, 50))
}
const uncaught = async (run: () => void | Promise<void>) => {
  const seen: unknown[] = []
  const keep = (e: unknown) => seen.push(e)
  process.on('uncaughtException', keep)
  try {
    await run()
    await new Promise(r => setTimeout(r, 300))
  } finally {
    process.off('uncaughtException', keep)
  }
  return seen
}

describe("a task's worker starts with no PATH, as at sign-in", () => {
  test('startColdWorker: the worker runs, the runner stays up', async () => {
    const root = temp()
    const dir = join(root, 'task')
    mkdirSync(join(root, 'web-ui'), { recursive: true })
    mkdirSync(dir)
    // A stand-in for web-ui/task-run.mjs: says it ran, for which task.
    writeFileSync(join(root, 'web-ui', 'task-run.mjs'), "require('fs').writeFileSync(process.argv[2] + '/ran', 'yes')\n")
    const seen = await uncaught(async () => {
      process.env.PATH = ''
      startColdWorker(dir, root)
      await until(() => existsSync(join(dir, 'ran')))
    })
    expect(seen).toEqual([])
    expect(readFileSync(join(dir, 'ran'), 'utf8')).toBe('yes')
    expect(readFileSync(join(dir, 'status'), 'utf8')).toBe('running')
    expect(Number(readFileSync(join(dir, 'pid'), 'utf8'))).toBeGreaterThan(0)
  })
})

describe('startDetached: one way to start a Golaam worker under bun', () => {
  test('a bun that cannot start is heard, never thrown', async () => {
    const heard: string[] = []
    const seen = await uncaught(() => {
      bunCommand.startDetached!(['run', 'x.mjs'], { cwd: temp(), env: process.env }, err => heard.push((err as NodeJS.ErrnoException).code ?? 'error'), '/no/such/bun')
    })
    expect(seen).toEqual([])
    expect(heard).toEqual(['ENOENT'])
  })

  test('under bun, this bun by its own path', () => {
    expect(bunCommand.bunCommand!()).toBe(process.execPath)
  })
})
