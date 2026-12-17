import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { afterTool, beforeTool, filesOf, readTrail, undoAll, undoStep, KEEP_DAYS } from './trail.js'

// Board "What Golaam did while you were away" (5.1; the user's OK: W1a, W2a, W3a). Hermetic: a
// throwaway task folder and work folder; the memory store is a stand-in.

let task: string
let work: string
beforeEach(() => {
  task = mkdtempSync(join(tmpdir(), 'gn-trail-task-'))
  work = mkdtempSync(join(tmpdir(), 'gn-trail-work-'))
})
afterEach(() => {
  rmSync(task, { recursive: true, force: true })
  rmSync(work, { recursive: true, force: true })
})

const memory = () => {
  const calls: unknown[] = []
  return { calls, store: { remember: async (a: unknown) => (calls.push(['remember', a]), { ok: true }), update: async (a: unknown) => (calls.push(['update', a]), { ok: true }), forget: async (a: unknown) => (calls.push(['forget', a]), { ok: true }) } }
}

describe('which files a step changes', () => {
  test('write and edit name one file, relative to the folder it works in; a patch names each of its files', () => {
    expect(filesOf('write', { filePath: 'notes.md' }, work)).toEqual([join(work, 'notes.md')])
    expect(filesOf('edit', { filePath: join(work, 'a.txt') }, work)).toEqual([join(work, 'a.txt')])
    expect(filesOf('apply_patch', { patchText: '*** Begin Patch\n*** Add File: new.md\n+hi\n*** Update File: a.txt\n@@\n-x\n+y\n*** Delete File: old.txt\n*** End Patch' }, work)).toEqual([join(work, 'new.md'), join(work, 'a.txt'), join(work, 'old.txt')])
    expect(filesOf('read', { filePath: 'a.txt' }, work)).toEqual([])
  })
})

describe('what a run nobody watches did', () => {
  test('a new file and a changed one: listed, each with how it is undone; reading is not listed', async () => {
    writeFileSync(join(work, 'budget.txt'), 'before')
    beforeTool(task, 'c1', 'write', { filePath: 'summary.md' }, work)
    writeFileSync(join(work, 'summary.md'), 'made')
    await afterTool(task, 'c1', 'write', { filePath: 'summary.md' }, '', work)
    beforeTool(task, 'c2', 'edit', { filePath: 'budget.txt' }, work)
    writeFileSync(join(work, 'budget.txt'), 'after')
    await afterTool(task, 'c2', 'edit', { filePath: 'budget.txt' }, '', work)
    await afterTool(task, 'c3', 'read', { filePath: 'budget.txt' }, 'after', work)
    const rows = readTrail(task)
    expect(rows.map(r => [r.n, r.kind, r.where, r.undo])).toEqual([
      [1, 'file-new', join(work, 'summary.md'), 'can'],
      [2, 'file-changed', join(work, 'budget.txt'), 'can'],
    ])
  })

  test('a command, a draft, a sent email: listed, none undoable, each saying why', async () => {
    await afterTool(task, 'c1', 'bash', { command: 'python sort.py --dry-run' }, 'ok', work)
    await afterTool(task, 'c2', 'Mail', { action: 'draft', to: ['sarah@x.example'] }, 'Saved in your Drafts (Drafts): to sarah@x.example, "Hi". Nothing was sent.', work)
    await afterTool(task, 'c3', 'Mail', { action: 'send', to: ['sarah@x.example'] }, 'Sent to sarah@x.example: "Hi". It is in your Sent folder.', work)
    await afterTool(task, 'c4', 'Mail', { action: 'search', query: 'x' }, 'Found 2', work)
    expect(readTrail(task).map(r => [r.kind, r.title, r.where, r.undo])).toEqual([
      ['command', 'Ran a command', 'python sort.py --dry-run', 'never'],
      ['draft', 'Drafted an email', 'to sarah@x.example · in your Drafts, not sent', 'kept'],
      ['sent', 'Sent an email, on your yes', 'to sarah@x.example', 'never'],
    ])
  })

  test('memory: remembered, updated or forgotten, each undone by its opposite, in the memory it used', async () => {
    await afterTool(task, 'c1', 'memory', { action: 'remember', about: 'user', text: 'likes tea' }, 'Remembered: Likes tea', work, { memoryHome: '/m' })
    await afterTool(task, 'c2', 'memory', { action: 'remember', text: 'x' }, 'Nothing to remember: the text is empty.', work, { memoryHome: '/m' })
    const rows = readTrail(task)
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ kind: 'memory', title: 'Kept in memory', where: 'Likes tea', undo: 'can' })
    const m = memory()
    expect(await undoStep(task, 1, { memoryStore: () => m.store })).toEqual({ ok: true })
    expect(m.calls).toEqual([['forget', { folder: work, text: 'Likes tea' }]])
  })
})

describe('Undo', () => {
  test('a changed file is put back; a new file is taken away; each only once', async () => {
    writeFileSync(join(work, 'budget.txt'), 'before')
    beforeTool(task, 'c1', 'edit', { filePath: 'budget.txt' }, work)
    writeFileSync(join(work, 'budget.txt'), 'after')
    await afterTool(task, 'c1', 'edit', { filePath: 'budget.txt' }, '', work)
    beforeTool(task, 'c2', 'write', { filePath: 'new.md' }, work)
    writeFileSync(join(work, 'new.md'), 'made')
    await afterTool(task, 'c2', 'write', { filePath: 'new.md' }, '', work)
    expect(await undoStep(task, 1)).toEqual({ ok: true })
    expect(readFileSync(join(work, 'budget.txt'), 'utf8')).toBe('before')
    expect(await undoStep(task, 2)).toEqual({ ok: true })
    expect(existsSync(join(work, 'new.md'))).toBe(false)
    expect(readTrail(task).map(r => r.undo)).toEqual(['done', 'done'])
    expect(await undoStep(task, 1)).toEqual({ ok: false, error: 'Already undone.' })
  })

  test('a file changed again since the run: asked first, then put back only when told to', async () => {
    writeFileSync(join(work, 'budget.txt'), 'before')
    beforeTool(task, 'c1', 'edit', { filePath: 'budget.txt' }, work)
    writeFileSync(join(work, 'budget.txt'), 'after')
    await afterTool(task, 'c1', 'edit', { filePath: 'budget.txt' }, '', work)
    writeFileSync(join(work, 'budget.txt'), 'yours, later')
    expect(await undoStep(task, 1)).toEqual({ ok: false, ask: 'budget.txt changed after this run. Put back how it was before the run anyway?' })
    expect(readFileSync(join(work, 'budget.txt'), 'utf8')).toBe('yours, later')
    expect(await undoStep(task, 1, { force: true })).toEqual({ ok: true })
    expect(readFileSync(join(work, 'budget.txt'), 'utf8')).toBe('before')
  })

  test(`after ${KEEP_DAYS} days: still listed, too old to undo, its copy gone`, async () => {
    writeFileSync(join(work, 'a.txt'), 'before')
    beforeTool(task, 'c1', 'edit', { filePath: 'a.txt' }, work, 1000)
    writeFileSync(join(work, 'a.txt'), 'after')
    await afterTool(task, 'c1', 'edit', { filePath: 'a.txt' }, '', work, { now: 1000 })
    const later = 1000 + KEEP_DAYS * 24 * 60 * 60_000 + 1
    expect(readTrail(task, later)[0]!.undo).toBe('old')
    expect(existsSync(join(task, 'before'))).toBe(false)
    expect(await undoStep(task, 1, { now: later })).toEqual({ ok: false, error: 'Too old to undo: copies are kept for 7 days.' })
  })

  test('Undo all that can be: newest first; what needs asking is left, and counted', async () => {
    for (const [i, name] of ['a.txt', 'b.txt'].entries()) {
      writeFileSync(join(work, name), `before ${i}`)
      beforeTool(task, `c${i}`, 'edit', { filePath: name }, work)
      writeFileSync(join(work, name), `after ${i}`)
      await afterTool(task, `c${i}`, 'edit', { filePath: name }, '', work)
    }
    await afterTool(task, 'c9', 'bash', { command: 'ls' }, '', work)
    writeFileSync(join(work, 'b.txt'), 'yours, later')
    expect(await undoAll(task)).toEqual({ ok: true, undone: 1, asked: 1 })
    expect(readFileSync(join(work, 'a.txt'), 'utf8')).toBe('before 0')
    expect(readFileSync(join(work, 'b.txt'), 'utf8')).toBe('yours, later')
  })
})
