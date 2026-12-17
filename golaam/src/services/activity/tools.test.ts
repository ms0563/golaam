import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { canDelegate, delegateAction, scheduleAction, type Where } from './tools.ts'
import { getTask } from './tasks.ts'
import { getSchedule } from './schedules.ts'

let home: string
let runnerStarts = 0
const where = (): Where => ({
  cwd: home,
  runsOn: { GOLAAM_ENGINE_PROVIDER: 'claude-plan', GOLAAM_ENGINE_MODEL: 'claude-haiku-4-5' },
  origin: { sessionId: 'ses_chat' },
  startRunner: () => { runnerStarts++ },
  start: () => {},
})

beforeAll(() => {
  home = mkdtempSync(join(tmpdir(), 'gn-tools-'))
  process.env.GOLAAM_CONFIG_DIR = home
})
afterAll(() => rmSync(home, { recursive: true, force: true }))

describe('Delegate', () => {
  test("a task in the chat's folder, on the chat's model, told back to the chat", () => {
    // where().start does nothing: the task is only queued (no worker in a test).
    const answer = delegateAction({ title: 'Read the brief', instructions: 'Summarise brief.md into notes.md.' }, where())
    expect(answer.ok).toBe(true)
    const task = getTask(answer.taskId!)!
    expect(task).toMatchObject({ title: 'Read the brief', prompt: 'Summarise brief.md into notes.md.', cwd: home, origin: { sessionId: 'ses_chat' } })
    expect(task.runsOn).toEqual({ GOLAAM_ENGINE_PROVIDER: 'claude-plan', GOLAAM_ENGINE_MODEL: 'claude-haiku-4-5' })
    expect(answer.message).toContain('You will be told when it ends')
  })
  test('both fields are needed', () => {
    expect(delegateAction({ title: 'x' }, where())).toEqual({ ok: false, message: 'title and instructions are both required.' })
  })
  test('not from inside a background task; a phone chat is a chat', () => {
    expect(canDelegate({})).toBe(true)
    expect(canDelegate({ GOLAAM_TASK_DIR: 'C:/t' })).toBe(false)
    expect(canDelegate({ GOLAAM_TASK_DIR: 'C:/t', GOLAAM_TASK_CONVERSATION: 'telegram' })).toBe(true)
  })
})

describe('Schedule', () => {
  test('a schedule on a timetable, on the chat\'s model; the runner is started', () => {
    const before = runnerStarts
    const answer = scheduleAction({ action: 'schedule', title: 'Job postings', cron: '0 8 * * 1-5', instructions: 'Check new postings.' }, where())
    expect(answer.ok).toBe(true)
    expect(answer.message).toContain('Scheduled "Job postings": Weekdays at 08:00')
    const s = getSchedule(answer.scheduleId!)!
    expect(s.runsOn).toEqual(where().runsOn)
    expect(runnerStarts).toBe(before + 1)
  })
  test('a watch, listed, and removed; the heartbeat is not the tool\'s', () => {
    const watch = scheduleAction({ action: 'watch', title: 'Price', url: 'https://example.com/item', look_for: 'price_below', value: '100' }, where())
    expect(watch.ok).toBe(true)
    expect(watch.message).toContain('shows a price under 100')
    expect(scheduleAction({ action: 'list' }, where()).message).toContain(watch.scheduleId!)
    expect(scheduleAction({ action: 'remove', id: watch.scheduleId }, where()).ok).toBe(true)
    expect(scheduleAction({ action: 'remove', id: 's_heartbeat' }, where()).ok).toBe(false)
  })
  test('a bad cron or no title is refused in words', () => {
    expect(scheduleAction({ action: 'schedule', title: 'x', cron: 'often', instructions: 'y' }, where()).message).toContain('5-field cron')
    expect(scheduleAction({ action: 'schedule', cron: '0 8 * * *', instructions: 'y' }, where()).message).toBe('title is required.')
  })
})

describe('Schedule: follow a matter, give a job (board "One Golaam", step 2)', () => {
  test('track: the model\'s words for what, what kind, who you wait on, what is still to happen; a road with its card', () => {
    const before = runnerStarts
    const a = scheduleAction({ action: 'track', title: 'Deposit dispute with the landlord', kind: 'dispute', waiting_on: 'Sarah Khan, my lawyer', steps: [{ text: 'Answer the landlord by Friday', by: '2026-10-24' }, { text: 'The £750 paid', by: 'soon' }] }, where())
    expect(a.ok).toBe(true)
    expect(a.message).toContain(`Following "Deposit dispute with the landlord"`)
    // How the chat's card finds it, as for a schedule (sections/activity.mjs bindTaskCard).
    expect(a.message).toMatch(/\bId s_[a-z0-9]+_[0-9a-f]{6}\./)
    expect(runnerStarts).toBe(before + 1)
    const s = getSchedule(a.scheduleId!)!
    expect(s.road!.card).toEqual({ name: 'Deposit dispute with the landlord', kind: 'dispute', url: '', waiting: 'Sarah Khan, my lawyer', source: 'chat' })
    // A date only when it is a real day: "soon" is not one.
    expect(s.road!.steps.map(st => [st.n, st.text, st.by])).toEqual([[1, 'Answer the landlord by Friday', '2026-10-24'], [2, 'The £750 paid', '']])
    expect(s.enabled).toBe(true)
  })

  test('no steps given: the matter itself is its step; no name: refused', () => {
    const a = scheduleAction({ action: 'track', title: 'Flight Toronto to Dhaka, 18 Dec, under $1,100', kind: 'flight' }, where())
    expect(getSchedule(a.scheduleId!)!.road!.steps).toEqual([{ n: 1, title: 'Flight Toronto to Dhaka, 18 Dec, under $1,100', text: 'Flight Toronto to Dhaka, 18 Dec, under $1,100', by: '' }])
    expect(scheduleAction({ action: 'track' }, where())).toEqual({ ok: false, message: 'Not followed: A matter to follow needs a name.' })
  })

  test('close and reopen; remove on a followed matter closes it (it can be reopened)', () => {
    const a = scheduleAction({ action: 'track', title: 'Tax return 2026', kind: 'tax return' }, where())
    expect(scheduleAction({ action: 'close', id: a.scheduleId }, where()).message).toContain('Closed "Tax return 2026"')
    let s = getSchedule(a.scheduleId!)!
    expect([s.enabled, typeof s.road!.closedAt]).toEqual([false, 'number'])
    scheduleAction({ action: 'reopen', id: a.scheduleId }, where())
    s = getSchedule(a.scheduleId!)!
    expect([s.enabled, s.road!.closedAt]).toEqual([true, undefined])
    expect(scheduleAction({ action: 'remove', id: a.scheduleId }, where()).message).toContain('Closed')
    expect(getSchedule(a.scheduleId!)).not.toBeNull()
  })

  test('job: a line of the look\'s list (the starting list kept until changed); list shows followed and jobs; unjob by number', () => {
    const j = scheduleAction({ action: 'job', job: 'Your inbox: tell me about money, legal and university mail; nothing else' }, where())
    expect(j.ok).toBe(true)
    expect(j.message).toContain('never let anything be sent, paid, submitted or deleted')
    // Every job shown, so an overlap with another can be offered for removal; never removed on the model's own.
    expect(j.message).toContain('All the jobs now:\n1. Replies to me')
    expect(j.message).toContain('do not remove one on your own')
    const list = scheduleAction({ action: 'list' }, where()).message
    expect(list).toContain('Followed:')
    expect(list).toContain('· dispute · waiting on Sarah Khan, my lawyer')
    expect(list).toMatch(/Jobs:\n- 1\. Replies to me, and anything about what I track/)
    expect(list).toContain('4. Your inbox: tell me about money, legal and university mail; nothing else')
    expect(scheduleAction({ action: 'unjob', id: '4' }, where())).toEqual({ ok: true, message: 'Removed that job.' })
    expect(scheduleAction({ action: 'list' }, where()).message).not.toContain('Your inbox')
    expect(scheduleAction({ action: 'unjob', id: '99' }, where()).ok).toBe(false)
  })
})
