import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync, readFileSync } from 'fs'
import { tmpdir } from 'os'
import { Database } from 'bun:sqlite'
import { dirname, join } from 'path'
import { openCodeDatabasePath } from '../../utils/transcriptView.ts'
import { getResearchDir, type ResearchLive } from '../../commands/research/researchJob.js'
import { activityToday, forgetChat, listActivity } from './activity.js'
import { createTask, getTask, taskFiles } from './tasks.js'

let home: string
let saved: string | undefined
beforeAll(() => {
  saved = process.env.GOLAAM_CONFIG_DIR
  home = mkdtempSync(join(tmpdir(), 'golaam-activity-list-'))
  process.env.GOLAAM_CONFIG_DIR = home
  if (!getResearchDir().startsWith(home)) throw new Error('research folder is not inside the test home; refusing to write')
})
beforeEach(() => {
  rmSync(join(home, 'activity'), { recursive: true, force: true })
  rmSync(join(home, 'reach'), { recursive: true, force: true })
})
afterAll(() => {
  if (saved === undefined) delete process.env.GOLAAM_CONFIG_DIR
  else process.env.GOLAAM_CONFIG_DIR = saved
  rmSync(home, { recursive: true, force: true })
})

const start = (dir: string) => {
  writeFileSync(join(dir, 'pid'), String(process.pid))
  taskFiles.status(dir, 'running')
}
function researchRun(id: string, topic: string, status: string, extra: Record<string, string> = {}) {
  const dir = join(getResearchDir(), id)
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'job.json'), JSON.stringify({ id, topic, started: Date.now() }))
  writeFileSync(join(dir, 'status'), status)
  writeFileSync(join(dir, 'pid'), String(process.pid))
  for (const [name, text] of Object.entries(extra)) writeFileSync(join(dir, name), text)
  return dir
}

describe('one list of every run', () => {
  test('a handed-off task and a Research run, in one shape', async () => {
    createTask({ title: 'Draft applications', prompt: 'P', cwd: home, runsOn: {}, origin: {} }, start)
    researchRun('2026-09-23-100000', 'laptops under $1,200', 'running', { 'progress.txt': 'reading 7 of 20' })
    const items = await listActivity()
    expect(items.map(i => [i.kind, i.title, i.status])).toEqual(expect.arrayContaining([
      ['task', 'Draft applications', 'working'],
      ['research', 'Research: laptops under $1,200', 'working'],
    ]))
    expect(items.find(i => i.kind === 'research')!.stage).toBe('reading 7 of 20')
  })

  test("a running Research run brings its live card (board \"Research live card\"); a finished one does not", async () => {
    const live: ResearchLive = { depth: 'quick', round: 1, of: 1, sources: [{ url: 'https://a.example/x', title: 'X', state: 'noted', kind: 'official', trust: 'strong', at: 1 }] }
    researchRun('2026-09-23-100002', 'tea', 'running', { 'live.json': JSON.stringify(live) })
    researchRun('2026-09-23-100003', 'coffee', 'done', { 'live.json': JSON.stringify(live), 'report.md': '## Summary' })
    const items = await listActivity()
    expect(items.find(i => i.title === 'Research: tea')!.live).toEqual(live)
    expect(items.find(i => i.title === 'Research: coffee')!.live).toBeUndefined()
  })

  test("a running Research run brings how it is being steered; Activity's stop stops it (one stop)", async () => {
    const dir = researchRun('2026-09-23-100004', 'tea', 'running', { 'steer.json': JSON.stringify([{ action: 'skip', text: 'b.example', at: 1 }]) })
    const items = await listActivity()
    expect(items.find(i => i.title === 'Research: tea')!.steer).toEqual({ more: [], skip: ['b.example'], write: false, stop: false })
    const { stopRun } = await import('./activity.js')
    expect(stopRun('2026-09-23-100004')).toBe(true)
    expect(JSON.parse(readFileSync(join(dir, 'steer.json'), 'utf8')).at(-1)).toMatchObject({ action: 'stop' })
  })

  test('a task with a review waiting needs you; a task and a running research can be stopped from here', async () => {
    const { task } = createTask({ title: 'T', prompt: 'P', cwd: home, runsOn: {}, origin: {} }, start)
    writeFileSync(join(task!.dir, 'reviews', 'r_x_000000.json'), JSON.stringify({ id: 'r_x_000000', toolName: 'Bash', input: {}, title: 'Run a command', kind: 'command', where: '', allowDir: '', why: '', created: Date.now(), expires: Date.now() + 60_000 }))
    researchRun('2026-09-23-100001', 'x', 'running')
    const items = await listActivity()
    expect(items.find(i => i.kind === 'task')).toMatchObject({ status: 'needs_you', canStop: true })
    // Board "Research live card"/"Steer a research run": a running research can be stopped from Activity too.
    expect(items.find(i => i.kind === 'research')!.canStop).toBe(true)
    // Both are rows under Working, the one waiting on you too: the count matches the rows (board 15).
    expect(activityToday(items).counts).toEqual({ working: 2, needsYou: 1 })
  })

  // Board "What Golaam did while you were away" (5.1): a run's list of what it changed rides with it.
  test('a task brings what it changed, with what Undo can do; one with nothing changed brings none', async () => {
    const { task } = createTask({ title: 'Tidy', prompt: 'P', cwd: home, runsOn: {}, origin: {} }, start)
    const { afterTool } = await import('./trail.js')
    await afterTool(task!.dir, 'c1', 'bash', { command: 'ls' }, '', home)
    const items = await listActivity()
    expect(items.find(i => i.kind === 'task' && i.id === task!.id)?.trail).toEqual([expect.objectContaining({ n: 1, kind: 'command', title: 'Ran a command', where: 'ls', undo: 'never' })])
    const { task: quiet } = createTask({ title: 'Quiet', prompt: 'P', cwd: home, runsOn: {}, origin: {} }, start)
    expect((await listActivity()).find(i => i.id === quiet!.id)?.trail).toBeUndefined()
  })
  test('"today": what is going, and what ended since midnight', async () => {
    const { task } = createTask({ title: 'Old', prompt: 'P', cwd: home, runsOn: {}, origin: {} }, start)
    taskFiles.finish(task!.dir, 'done')
    const yesterday = (Date.now() - 36 * 60 * 60_000) / 1000
    utimesSync(join(task!.dir, 'status'), yesterday, yesterday)
    const dir = researchRun('2026-09-23-100002', 'today', 'done', { 'report.md': '# r' })
    const items = await listActivity()
    expect(items.find(i => i.kind === 'research')!.resultFile).toBe(join(dir, 'report.md'))
    expect(activityToday(items).items.map(i => i.title)).toEqual(['Research: today'])
    expect(getTask(task!.id)!.status).toBe('done')
  })

  test('a phone chat is one row for all its messages; /new starts another; work handed off stays its own', async () => {
    const turn = (thread: string, text: string) => createTask({ title: `Telegram: ${text}`, prompt: text, cwd: home, runsOn: {}, origin: { channel: 'telegram' }, conversation: { channel: 'telegram', thread } }, start).task!
    const hi = turn('c_one', 'Hi')
    taskFiles.finish(hi.dir, 'Hello!')
    const hn = turn('c_one', 'Top 3 on HN?')
    writeFileSync(join(hn.dir, 'reviews', 'r_x_000001.json'), JSON.stringify({ id: 'r_x_000001', toolName: 'Write', input: {}, title: 'Save a new file', kind: 'write', where: join(home, 'a.md'), allowDir: home, why: '', created: Date.now(), expires: Date.now() + 60_000 }))
    const later = turn('c_two', 'A new chat')
    taskFiles.finish(later.dir, 'Sure.')
    const handedOff = createTask({ title: 'Draft five applications', prompt: 'x', cwd: home, runsOn: {}, origin: { channel: 'telegram' } }, start).task!
    taskFiles.finish(handedOff.dir, 'Drafted five.')
    const items = await listActivity()
    expect(items.map(i => i.title).sort()).toEqual(['Draft five applications', 'Telegram · A new chat', 'Telegram · Hi'])
    const one = items.find(i => i.id === 'c_one')!
    expect(one).toMatchObject({ kind: 'chat', status: 'needs_you', messages: 2, canStop: true, taskId: hn.id, chatTurn: true })
    // A review in a chat carries the turn that answers it.
    expect(one.reviews[0]).toMatchObject({ id: 'r_x_000001', taskId: hn.id })
    expect(items.find(i => i.id === 'c_two')).toMatchObject({ status: 'done', messages: 1, canStop: false })
    // The glance: the chat that needs you, and handed-off work; a quiet chat is not "done today".
    expect(activityToday(items).items.map(i => i.title).sort()).toEqual(['Draft five applications', 'Telegram · Hi'])
  })
})

describe("Studio's renders, from their own reader", () => {
  test('a running render with a known length: its batch, where it is, how far', async () => {
    const studio = join(home, 'studio')
    const dir = join(studio, 'work', 'spring-sale', 'renders', 'job-1')
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'status'), 'running')
    writeFileSync(join(dir, 'pid'), String(process.pid))
    writeFileSync(join(dir, 'job.json'), JSON.stringify({ started: Date.now() / 1000, expected_seconds: 30 }))
    writeFileSync(join(dir, 'progress.txt'), 'out_time_ms=12000000')
    writeFileSync(join(studio, 'renders.index'), `${dir}\n`)
    const render = (await listActivity()).find(i => i.kind === 'render')!
    expect(render).toMatchObject({ title: 'Video: spring-sale', status: 'working', stage: 'Rendering, 0:12 of 0:30', percent: 40, canStop: false })
    // Seconds from Python, milliseconds here.
    expect(Math.abs(render.started! - Date.now())).toBeLessThan(60_000)
    rmSync(studio, { recursive: true, force: true })
  })
})

test('the last 30 days: an older finished run is not listed', async () => {
  const dir = researchRun('2026-08-01-100000', 'old', 'done', { 'report.md': '# r' })
  const old = (Date.now() - 40 * 24 * 60 * 60_000) / 1000
  utimesSync(join(dir, 'status'), old, old)
  writeFileSync(join(dir, 'job.json'), JSON.stringify({ id: 'x', topic: 'old', started: Date.now() - 40 * 24 * 60 * 60_000 }))
  expect((await listActivity()).map(i => i.title)).not.toContain('Research: old')
})

describe('a chat deleted in Chats (board 26 B)', () => {
  // golaam-next: a chat is a row in OpenCode's database (utils/transcriptView.ts),
  // here a throwaway one with only what the check reads.
  const database = () => {
    const file = openCodeDatabasePath()
    mkdirSync(dirname(file), { recursive: true })
    const db = new Database(file)
    db.run('CREATE TABLE IF NOT EXISTS session (id TEXT PRIMARY KEY)')
    return db
  }
  beforeAll(() => database().close())
  const chatFile = (id: string) => {
    const db = database()
    db.query('INSERT OR IGNORE INTO session (id) VALUES (?)').run(id)
    db.close()
  }
  const turn = (thread: string, text: string, session: string) => {
    const t = createTask({ title: `Telegram: ${text}`, prompt: text, cwd: home, runsOn: {}, origin: { channel: 'telegram' }, conversation: { channel: 'telegram', thread } }, start).task!
    taskFiles.session(t.dir, session)
    taskFiles.finish(t.dir, 'Hello!')
    return t
  }

  test('its row stays, marked, with nothing to open; a chat still there is not marked', async () => {
    chatFile('sess-kept')
    turn('c_kept', 'Hi', 'sess-kept')
    turn('c_gone', 'Hi', 'sess-gone')
    turn('c_gone', 'Capitalism?', 'sess-gone')
    // Handed off from a web chat that was deleted: kept, marked, never removable from here.
    const handed = createTask({ title: 'Draft five', prompt: 'x', cwd: home, runsOn: {}, origin: { sessionId: 'sess-web-gone' } }, start).task!
    taskFiles.finish(handed.dir, 'Drafted.')
    const items = await listActivity()
    expect(items.find(i => i.id === 'c_gone')).toMatchObject({ kind: 'chat', messages: 2, chatGone: true })
    expect(items.find(i => i.id === 'c_kept')?.chatGone).toBeUndefined()
    expect(items.find(i => i.id === handed.id)?.chatGone).toBe(true)
  })

  test('a phone chat still answering is not marked, whatever its file says', async () => {
    const t = createTask({ title: 'Telegram: Hi', prompt: 'Hi', cwd: home, runsOn: {}, origin: { channel: 'telegram' }, conversation: { channel: 'telegram', thread: 'c_busy' } }, start).task!
    taskFiles.session(t.dir, 'sess-not-written-yet')
    expect((await listActivity()).find(i => i.id === 'c_busy')?.chatGone).toBeUndefined()
  })

  test('Remove from Activity takes every turn, and only once the chat is gone and quiet', async () => {
    chatFile('sess-kept2')
    const kept = turn('c_kept2', 'Hi', 'sess-kept2')
    expect(forgetChat('c_kept2')).toEqual({ error: 'Its chat is still there. Delete it in Chats first.' })
    const a = turn('c_gone2', 'Hi', 'sess-gone2')
    const b = turn('c_gone2', 'More', 'sess-gone2')
    expect(forgetChat('c_gone2')).toEqual({ ok: true })
    expect(getTask(a.id)).toBeNull()
    expect(getTask(b.id)).toBeNull()
    expect(getTask(kept.id)).not.toBeNull()
    expect(forgetChat('c_gone2')).toEqual({ error: 'It is no longer in Activity.' })
  })
})
