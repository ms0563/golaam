import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { listNotices, markNoticesSeen } from './notices.js'
import { STARTING_LIST, writeLookResult, type LookCard } from './look.ts'
import {
  checkWatch,
  createSchedule,
  roadFollowSteps,
  cardFollowSteps,
  personFollowSteps,
  cronSlots,
  deleteSchedule,
  describeWhen,
  getSchedule,
  getSchedulesDir,
  HEARTBEAT_ID,
  isQuietReply,
  listSchedules,
  pricesIn,
  runScheduleNow,
  setHeartbeat,
  tick,
  undoLook,
  heartbeatChecklist,
  briefingItems,
  closeMatter,
  addJob,
  changeJob,
  listJobs,
  trackMatter,
  newsWords,
  updateSchedule,
  withinActiveHours,
  type Fetcher,
} from './schedules.js'
import { getTask, listTasks, taskFiles } from './tasks.js'

let home: string
let saved: string | undefined
beforeAll(() => {
  saved = process.env.GOLAAM_CONFIG_DIR
  home = mkdtempSync(join(tmpdir(), 'golaam-schedules-'))
  process.env.GOLAAM_CONFIG_DIR = home
  if (!getSchedulesDir().startsWith(home)) throw new Error('schedules folder is not inside the test home; refusing to write')
})
beforeEach(() => rmSync(join(home, 'activity'), { recursive: true, force: true }))
afterAll(() => {
  if (saved === undefined) delete process.env.GOLAAM_CONFIG_DIR
  else process.env.GOLAAM_CONFIG_DIR = saved
  rmSync(home, { recursive: true, force: true })
})

function fakeStart(dir: string) {
  writeFileSync(join(dir, 'pid'), String(process.pid))
  taskFiles.status(dir, 'running')
}
function finish(taskId: string, result: string) {
  const dir = getTask(taskId)!.dir
  writeFileSync(join(dir, 'result.md'), result)
  taskFiles.status(dir, 'done')
}
const at = (s: string) => new Date(s).getTime()
const cwd = join(tmpdir(), 'Golaam')
const weekdays8 = (created: number, extra = {}) =>
  createSchedule({ kind: 'schedule', title: 'Morning postings', prompt: 'Check new postings.', cron: '0 8 * * 1-5', cwd, runsOn: {}, allow: [join(cwd, 'out')], ...extra }, created).schedule!
const noFetch: Fetcher = async () => ({ error: 'not used' })

describe('when', () => {
  test('the latest due slot, however many were missed', () => {
    // Created Monday 07:00; now Thursday 09:00: Mon, Tue, Wed, Thu 08:00 all passed.
    const slots = cronSlots('0 8 * * 1-5', at('2026-09-21T07:00'), at('2026-09-24T09:00'))
    expect(slots.latestDue).toBe(at('2026-09-24T08:00'))
    expect(slots.next).toBe(at('2026-09-25T08:00'))
  })

  test('nothing due before the first slot', () => {
    expect(cronSlots('0 8 * * 1-5', at('2026-09-21T07:00'), at('2026-09-21T07:59')).latestDue).toBeUndefined()
  })

  test('in words', () => {
    expect(describeWhen({ kind: 'watch', everyMinutes: 30 })).toBe('Every 30 min')
    expect(describeWhen({ kind: 'heartbeat', everyMinutes: 60, activeHours: { start: '08:00', end: '22:00' } })).toBe('Every hour, 08:00 to 22:00')
    expect(describeWhen({ kind: 'schedule', cron: '0 8 * * 1-5' })).toMatch(/weekday/i)
  })

  test('active hours, including ones that cross midnight', () => {
    const day = { start: '08:00', end: '22:00' }
    expect(withinActiveHours(day, at('2026-09-23T07:59'))).toBe(false)
    expect(withinActiveHours(day, at('2026-09-23T08:00'))).toBe(true)
    expect(withinActiveHours(day, at('2026-09-23T22:00'))).toBe(false)
    const night = { start: '22:00', end: '06:00' }
    expect(withinActiveHours(night, at('2026-09-23T23:30'))).toBe(true)
    expect(withinActiveHours(night, at('2026-09-23T12:00'))).toBe(false)
  })
})

describe('setting one up', () => {
  test('is a folder: what was set up apart from what happened', () => {
    const s = weekdays8(at('2026-09-21T07:00'))
    expect(existsSync(join(getSchedulesDir(), s.id, 'schedule.json'))).toBe(true)
    expect(existsSync(join(getSchedulesDir(), s.id, 'state.json'))).toBe(true)
    expect(listSchedules().map(x => x.id)).toEqual([s.id])
  })

  test('is checked', () => {
    const base = { cwd, runsOn: {} }
    expect(createSchedule({ ...base, kind: 'schedule', title: 'x', prompt: 'y', cron: 'daily' }).error).toMatch(/cron/)
    expect(createSchedule({ ...base, kind: 'schedule', title: 'x', cron: '0 8 * * *' }).error).toBeTruthy()
    expect(createSchedule({ ...base, kind: 'watch', title: 'x', url: 'not a url' }).error).toBeTruthy()
    expect(createSchedule({ ...base, kind: 'watch', title: 'x', url: 'file:///c:/x' }).error).toBeTruthy()
    expect(createSchedule({ ...base, kind: 'watch', title: 'x', url: 'https://a.test', condition: 'contains' }).error).toBeTruthy()
    expect(createSchedule({ ...base, kind: 'watch', title: 'x', url: 'https://a.test', condition: 'price_below', value: 'cheap' }).error).toBeTruthy()
  })

  test('a watch is never checked more often than every 15 minutes', () => {
    const w = createSchedule({ kind: 'watch', title: 'Flat', url: 'https://a.test', everyMinutes: 1, cwd, runsOn: {} }).schedule!
    expect(w.everyMinutes).toBe(15)
  })

  test('pause, change, delete', () => {
    const s = weekdays8(Date.now())
    expect(updateSchedule(s.id, { enabled: false }).schedule!.enabled).toBe(false)
    expect(updateSchedule(s.id, { cron: 'soon' }).error).toBeTruthy()
    expect(deleteSchedule(s.id)).toBe(true)
    expect(getSchedule(s.id)).toBeNull()
  })
})

describe('running on time (OpenClaw catch-up)', () => {
  test('a due slot starts one task, with its folders, from the schedule', async () => {
    const s = weekdays8(at('2026-09-21T07:00'))
    const r = await tick({ now: at('2026-09-21T08:00:30'), fetcher: noFetch, start: fakeStart })
    expect(r.started).toEqual([s.id])
    const task = getTask(getSchedule(s.id)!.state.lastTaskId!)!
    expect(task.origin).toEqual({ scheduleId: s.id })
    expect(task.prompt).toContain('Check new postings.')
    expect(JSON.parse(readFileSync(join(task.dir, 'allow.json'), 'utf8'))).toEqual([{ dir: join(cwd, 'out') }])
  })

  test("golaam-next: a bot's routine also reports into the bot's chat; any other schedule only as a notice", async () => {
    const plain = weekdays8(at('2026-09-21T07:00'), { origin: { sessionId: 'ses_chat' } })
    const routine = weekdays8(at('2026-09-21T07:00'), { title: 'Digest', origin: { sessionId: 'ses_reya' }, runsOn: { GOLAAM_TASK_BOT: 'reya' } })
    await tick({ now: at('2026-09-21T08:00:30'), fetcher: noFetch, start: fakeStart })
    await tick({ now: at('2026-09-21T08:00:40'), fetcher: noFetch, start: fakeStart })
    expect(getTask(getSchedule(plain.id)!.state.lastTaskId!)!.origin).toEqual({ scheduleId: plain.id })
    expect(getTask(getSchedule(routine.id)!.state.lastTaskId!)!.origin).toEqual({ scheduleId: routine.id, sessionId: 'ses_reya' })
  })

  test('missed days run once, for the latest slot, never once per day', async () => {
    const s = weekdays8(at('2026-09-21T07:00'))
    const r = await tick({ now: at('2026-09-24T09:00'), fetcher: noFetch, start: fakeStart })
    expect(r.started).toEqual([s.id])
    expect(listTasks().length).toBe(1)
    expect(getSchedule(s.id)!.state.lastSlot).toBe(at('2026-09-24T08:00'))
    finish(getSchedule(s.id)!.state.lastTaskId!, 'Two new postings.')
    // The same morning again: the slot already ran.
    const again = await tick({ now: at('2026-09-24T09:05'), fetcher: noFetch, start: fakeStart })
    expect(again.started).toEqual([])
  })

  test('a schedule set to skip missed runs just moves on', async () => {
    const s = weekdays8(at('2026-09-21T07:00'), { onMissed: 'skip' })
    const r = await tick({ now: at('2026-09-24T09:00'), fetcher: noFetch, start: fakeStart })
    expect(r.started).toEqual([])
    expect(r.skipped).toEqual([s.id])
    expect(getSchedule(s.id)!.state.runs[0]!.summary).toMatch(/skipped/i)
    // On time is not "missed".
    const onTime = await tick({ now: at('2026-09-25T08:00:20'), fetcher: noFetch, start: fakeStart })
    expect(onTime.started).toEqual([s.id])
  })

  test('a run still going is not doubled', async () => {
    const s = weekdays8(at('2026-09-21T07:00'))
    await tick({ now: at('2026-09-21T08:00:10'), fetcher: noFetch, start: fakeStart })
    const r = await tick({ now: at('2026-09-22T08:00:10'), fetcher: noFetch, start: fakeStart })
    expect(r.started).toEqual([])
    expect(r.skipped).toEqual([s.id])
    expect(listTasks().length).toBe(1)
  })

  test('one start per pass, so a backlog is paced', async () => {
    weekdays8(at('2026-09-21T07:00'))
    weekdays8(at('2026-09-21T07:00'), { title: 'Second' })
    const first = await tick({ now: at('2026-09-21T09:00'), fetcher: noFetch, start: fakeStart })
    expect(first.started.length).toBe(1)
    const second = await tick({ now: at('2026-09-21T09:00:30'), fetcher: noFetch, start: fakeStart })
    expect(second.started.length).toBe(1)
    expect(second.started).not.toEqual(first.started)
  })

  test('paused ones wait; turned back on, a pause is not caught up', async () => {
    const s = weekdays8(at('2026-09-21T07:00'))
    updateSchedule(s.id, { enabled: false })
    expect((await tick({ now: at('2026-09-21T08:01'), fetcher: noFetch, start: fakeStart })).started).toEqual([])
    updateSchedule(s.id, { enabled: true })
    // lastSlot is now "now" (the real clock), well after these slots.
    expect((await tick({ now: at('2026-09-22T09:00'), fetcher: noFetch, start: fakeStart })).started).toEqual([])
  })

  test('Run now, whatever the timetable says, even when paused', async () => {
    const s = weekdays8(at('2026-09-21T07:00'))
    updateSchedule(s.id, { enabled: false })
    runScheduleNow(s.id)
    const r = await tick({ now: at('2026-09-21T12:00'), fetcher: noFetch, start: fakeStart })
    expect(r.started).toEqual([s.id])
    expect(existsSync(join(getSchedulesDir(), s.id, 'run-now'))).toBe(false)
  })

  test('a finished run goes into its history and under "New"', async () => {
    const s = weekdays8(at('2026-09-21T07:00'))
    await tick({ now: at('2026-09-21T08:00:10'), fetcher: noFetch, start: fakeStart })
    const taskId = getSchedule(s.id)!.state.lastTaskId!
    finish(taskId, '## Two new postings\n\nDetails…')
    const r = await tick({ now: at('2026-09-21T08:10'), fetcher: noFetch, start: fakeStart })
    expect(r.noted).toEqual([s.id])
    const after = getSchedule(s.id)!
    expect(after.state.lastTaskId).toBeUndefined()
    expect(after.state.runs[0]).toMatchObject({ taskId, summary: 'Two new postings' })
    expect(listNotices({ unseenOnly: true })).toMatchObject([{ kind: 'schedule', title: 'Morning postings', detail: 'Two new postings', taskId }])
    expect(markNoticesSeen()).toBe(1)
    expect(listNotices({ unseenOnly: true })).toEqual([])
  })

  test('"always allow" in one run holds for the runs after it', async () => {
    const s = weekdays8(at('2026-09-21T07:00'))
    await tick({ now: at('2026-09-21T08:00:10'), fetcher: noFetch, start: fakeStart })
    const task = getTask(getSchedule(s.id)!.state.lastTaskId!)!
    const granted = join(cwd, 'reports')
    writeFileSync(join(task.dir, 'allow.json'), JSON.stringify([{ dir: join(cwd, 'out') }, { dir: granted }]))
    finish(task.id, 'Done.')
    await tick({ now: at('2026-09-21T08:10'), fetcher: noFetch, start: fakeStart })
    expect(getSchedule(s.id)!.allow).toEqual([join(cwd, 'out'), granted])
    await tick({ now: at('2026-09-22T08:00:10'), fetcher: noFetch, start: fakeStart })
    const next = getTask(getSchedule(s.id)!.state.lastTaskId!)!
    expect(JSON.parse(readFileSync(join(next.dir, 'allow.json'), 'utf8'))).toEqual([{ dir: join(cwd, 'out') }, { dir: granted }])
  })
})

describe('the heartbeat (OpenClaw)', () => {
  test('is off until turned on', async () => {
    const hb = setHeartbeat({})
    expect(hb.enabled).toBe(false)
    expect((await tick({ now: at('2026-09-23T10:00'), fetcher: noFetch, start: fakeStart })).started).toEqual([])
  })

  test('a run from before the look still says NO_REPLY when nothing needed the user', () => {
    expect(isQuietReply('NO_REPLY')).toBe(true)
    expect(isQuietReply('Checked everything. NO_REPLY')).toBe(true)
    expect(isQuietReply('Your flat was taken off the market.')).toBe(false)
  })

  test('only within its hours, and not on top of other work', async () => {
    setHeartbeat({ enabled: true, checklist: '- Anything urgent?' })
    expect((await tick({ now: at('2026-09-23T06:00'), fetcher: noFetch, start: fakeStart })).started).toEqual([])
    weekdays8(at('2026-09-23T07:00'))
    // The schedule starts first (it is due); the heartbeat defers to it.
    const r = await tick({ now: at('2026-09-23T08:00:10'), fetcher: noFetch, start: fakeStart })
    expect(r.started.length).toBe(1)
    const next = await tick({ now: at('2026-09-23T08:01'), fetcher: noFetch, start: fakeStart })
    expect(next.started).not.toContain(HEARTBEAT_ID)
  })

  test('a quiet check is counted, not listed; one with news becomes a notice', async () => {
    setHeartbeat({ enabled: true, everyMinutes: 60 })
    await tick({ now: at('2026-09-23T10:00'), fetcher: noFetch, start: fakeStart })
    finish(getSchedule(HEARTBEAT_ID)!.state.lastTaskId!, 'NO_REPLY')
    await tick({ now: at('2026-09-23T10:05'), fetcher: noFetch, start: fakeStart })
    expect(listTasks()).toEqual([])
    expect(getSchedule(HEARTBEAT_ID)!.state.quiet).toEqual({ day: '2026-9-23', count: 1 })
    expect(listNotices()).toEqual([])

    await tick({ now: at('2026-09-23T11:01'), fetcher: noFetch, start: fakeStart })
    finish(getSchedule(HEARTBEAT_ID)!.state.lastTaskId!, 'The flat is gone from the listing.')
    await tick({ now: at('2026-09-23T11:05'), fetcher: noFetch, start: fakeStart })
    expect(listNotices()).toMatchObject([{ kind: 'heartbeat', detail: 'The flat is gone from the listing.' }])
  })
})

describe('the look: the heartbeat grown up (board "Dots, Bots and Muse", piece 1; step 1 of "One Golaam")', () => {
  const tracked = (kind = 'scholarship', name = 'DAAD study scholarship') =>
    createSchedule({ kind: 'schedule', title: name, cwd, runsOn: {}, road: { dir: join(cwd, 'r'), title: name, steps: kind === 'person' ? personFollowSteps(name, '2026-10-21') : cardFollowSteps({ name, deadline: { by: '2026-11-30' }, asks: [{ text: 'Motivation letter' }] }), card: { name, kind, url: 'https://www.daad.de/x' } } }).schedule!
  const lookTask = async (now: string) => {
    setHeartbeat({ enabled: true })
    await tick({ now: at(now), fetcher: noFetch, start: fakeStart })
    return getTask(getSchedule(HEARTBEAT_ID)!.state.lastTaskId!)!
  }
  const finishLook = (task: { dir: string }, cards: LookCard[], mailError?: string) => {
    writeLookResult(task.dir, { cards, ...(mailError ? { mailError } : {}) })
    writeFileSync(join(task.dir, 'result.md'), cards.length ? cards[0].title : 'NO_REPLY')
    taskFiles.status(task.dir, 'done')
  }
  const mail = { uid: 4, from: 'office@daad.de', name: 'DAAD', subject: 'x', date: '2026-10-22T09:00:00.000Z', confirmed: true }

  test('every 3 hours by default; its run is a look (no tools, no turn), not a prompt; your list or the starting one', async () => {
    expect(setHeartbeat({}).everyMinutes).toBe(180)
    const task = await lookTask('2026-10-22T10:00')
    expect(JSON.parse(readFileSync(join(task.dir, 'job.json'), 'utf8')).look).toBe(true)
    // An earlier test saved a list in this home: none of your own yet.
    rmSync(join(home, 'HEARTBEAT.md'), { force: true })
    expect(heartbeatChecklist()).toBe(STARTING_LIST)
    setHeartbeat({ checklist: '- Anything from my landlord' })
    expect(heartbeatChecklist()).toBe('- Anything from my landlord\n')
  })

  test('a quiet look leaves no run behind; a card becomes a notice with its proof and next step', async () => {
    let task = await lookTask('2026-10-22T10:00')
    finishLook(task, [])
    await tick({ now: at('2026-10-22T10:05'), fetcher: noFetch, start: fakeStart })
    expect(listNotices()).toEqual([])
    expect(existsSync(task.dir)).toBe(false)
    task = await lookTask('2026-10-22T13:01')
    finishLook(task, [{ title: 'A form to fill from DAAD', quote: 'Please complete the attached form', mail: { ...mail, uid: 3, link: 'https://mail.google.com/x' }, next: 'Help me fill in the DAAD form', button: 'Fill it' }])
    await tick({ now: at('2026-10-22T13:05'), fetcher: noFetch, start: fakeStart })
    const [n] = listNotices()
    expect(n).toMatchObject({ kind: 'heartbeat', title: 'A form to fill from DAAD', look: { quote: 'Please complete the attached form', next: 'Help me fill in the DAAD form', button: 'Fill it', confirmed: true, mail: { from: 'office@daad.de', link: 'https://mail.google.com/x' } } })
    expect(n.detail).toBe('“Please complete the attached form” · DAAD, 2026-10-22')
    expect(n.look!.undo).toBeUndefined()
  })

  test('the model\'s judgment changes Tracking by itself (M1a): its words, the steps it settled, a date as a step; Undo puts it back', async () => {
    const s = tracked()
    const task = await lookTask('2026-10-22T10:00')
    finishLook(task, [{ title: 'DAAD invited you to an interview', quote: 'an interview on 20 January 2027', mail, tracked: { id: s.id, name: 'DAAD study scholarship' }, change: { words: 'invited to an interview', stage: 'needs-you', settles: [2], date: '2027-01-20', when: 'interview' } }])
    await tick({ now: at('2026-10-22T10:05'), fetcher: noFetch, start: fakeStart })
    let road = getSchedule(s.id)!.road!
    expect(road.news).toMatchObject({ words: 'invited to an interview', stage: 'needs-you', date: '2027-01-20', quote: 'an interview on 20 January 2027', from: 'office@daad.de' })
    // Only the step the model said this settles; the interview is a step of its own, reminded the day before and on the day.
    expect(road.steps.map(st => [st.title, !!st.done, st.by])).toEqual([['Motivation letter', false, ''], ['DAAD study scholarship', true, '2026-11-30'], ['Interview: DAAD study scholarship', false, '2027-01-20']])
    expect(road.steps[2].remind).toEqual([1, 0])
    const [n] = listNotices()
    expect(n.look!.changed).toBe('DAAD study scholarship → invited to an interview')
    expect(n.detail).toContain('Tracking: DAAD study scholarship → invited to an interview')
    expect(undoLook(n.id)).toEqual({ ok: true })
    road = getSchedule(s.id)!.road!
    expect(road.news).toBeUndefined()
    expect(road.steps.map(st => [st.title, !!st.done])).toEqual([['Motivation letter', false], ['DAAD study scholarship', false]])
    expect(listNotices()[0].look!.undone).toBe(true)
    expect(undoLook(n.id)).toEqual({ ok: true })
  })

  test('nothing settled when the model says nothing is (asked for more keeps its deadline); the date still a step, saying what it is for', async () => {
    const s = tracked()
    const task = await lookTask('2026-10-22T10:00')
    finishLook(task, [{ title: 'DAAD needs a form', quote: 'upload it in the DAAD portal by 1 November 2026', mail, tracked: { id: s.id, name: 'x' }, change: { words: 'asked for a missing form', stage: 'needs-you', settles: [], date: '2026-11-01', when: 'upload the form' } }])
    await tick({ now: at('2026-10-22T10:05'), fetcher: noFetch, start: fakeStart })
    const road = getSchedule(s.id)!.road!
    expect(road.steps.map(st => [st.title, !!st.done, st.by])).toEqual([['Motivation letter', false, ''], ['DAAD study scholarship', false, '2026-11-30'], ['Upload the form: DAAD study scholarship', false, '2026-11-01']])
  })

  test('a message your mail provider did not confirm changes nothing, and says so', async () => {
    const s = tracked()
    const task = await lookTask('2026-10-22T10:00')
    finishLook(task, [{ title: 'DAAD says your scholarship is approved', quote: 'your scholarship is approved', mail: { ...mail, from: 'awards@daad-scholarship.example', confirmed: false }, tracked: { id: s.id, name: 'x' }, change: { words: 'approved', stage: 'done', settles: [1, 2] } }])
    await tick({ now: at('2026-10-22T10:05'), fetcher: noFetch, start: fakeStart })
    const road = getSchedule(s.id)!.road!
    expect(road.news).toBeUndefined()
    expect(road.steps.every(st => !st.done)).toBe(true)
    const [n] = listNotices()
    expect(n.look).toMatchObject({ unconfirmed: true, confirmed: false })
    expect(n.look!.undo).toBeUndefined()
    expect(n.detail).toContain('Not confirmed by your mail provider: Tracking not changed')
  })

  test('a person\'s reply settles the follow-up the model names', async () => {
    const p = tracked('person', 'Remko Uijlenhoet')
    const task = await lookTask('2026-10-22T10:00')
    finishLook(task, [{ title: 'Remko Uijlenhoet replied', quote: 'I would be happy to discuss a PhD', mail: { ...mail, uid: 5, from: 'r.u@tudelft.nl' }, tracked: { id: p.id, name: 'Remko Uijlenhoet' }, change: { words: 'replied: happy to discuss a PhD', stage: 'needs-you', settles: [1] } }])
    await tick({ now: at('2026-10-22T10:05'), fetcher: noFetch, start: fakeStart })
    expect(getSchedule(p.id)!.road!.steps.every(st => st.done)).toBe(true)
    expect(listNotices()[0].look!.changed).toBe('Remko Uijlenhoet → replied: happy to discuss a PhD')
  })

  test('Undo refuses when a later message changed the same card since', async () => {
    const s = tracked()
    let task = await lookTask('2026-10-22T10:00')
    finishLook(task, [{ title: 'DAAD received it', quote: 'we have received your application', mail, tracked: { id: s.id, name: 'x' }, change: { words: 'application received', stage: 'waiting', settles: [2] } }])
    await tick({ now: at('2026-10-22T10:05'), fetcher: noFetch, start: fakeStart })
    task = await lookTask('2026-10-22T13:01')
    finishLook(task, [{ title: 'DAAD offers it', quote: 'we are pleased to offer you', mail: { ...mail, uid: 9 }, tracked: { id: s.id, name: 'x' }, change: { words: 'offered the scholarship', stage: 'needs-you', settles: [] } }])
    await tick({ now: at('2026-10-22T13:05'), fetcher: noFetch, start: fakeStart })
    const older = listNotices().find(n => n.title === 'DAAD received it')!
    expect(undoLook(older.id)).toEqual({ error: 'A later message changed it since. Change it in Tracking.' })
    expect(getSchedule(s.id)!.road!.news!.words).toBe('offered the scholarship')
  })

  test('Tracking reads a look from before today\'s change too (its fixed word)', () => {
    expect(newsWords({ status: 'interview' })).toBe('interview')
    expect(newsWords({ words: 'invited to an interview' })).toBe('invited to an interview')
  })

  test('a mailbox that stopped working is a notice pointing to Settings', async () => {
    const task = await lookTask('2026-10-22T10:00')
    finishLook(task, [], 'The mail server refused the sign-in.')
    await tick({ now: at('2026-10-22T10:05'), fetcher: noFetch, start: fakeStart })
    expect(listNotices()).toMatchObject([{ title: 'Golaam could not read your mail', detail: 'The mail server refused the sign-in. Settings › Background › Your mail.' }])
  })

  test('a look that fails the same way again is said once, not every few hours', async () => {
    const fail = async (now: string, error: string) => {
      const task = await lookTask(now)
      writeFileSync(join(task.dir, 'error.txt'), error)
      taskFiles.status(task.dir, 'failed')
      await tick({ now: at(now) + 60_000, fetcher: noFetch, start: fakeStart })
    }
    await fail('2026-10-22T08:00', 'The model failed.')
    await fail('2026-10-22T11:01', 'The model failed.')
    expect(listNotices().map(n => n.detail)).toEqual(['The model failed.'])
    await fail('2026-10-22T14:02', 'Your plan limit is reached.')
    expect(listNotices().map(n => n.detail)).toEqual(['Your plan limit is reached.', 'The model failed.'])
    // A look that works forgets the last failure: the next one is said again.
    const ok = await lookTask('2026-10-22T17:03')
    finishLook(ok, [])
    await tick({ now: at('2026-10-22T17:04'), fetcher: noFetch, start: fakeStart })
    await fail('2026-10-22T20:04', 'Your plan limit is reached.')
    expect(listNotices()).toHaveLength(3)
  })
})

describe('the daily briefing (board "One Golaam", step 1; O2a: on at 08:00, only on days with something to say)', () => {
  const daad = () => createSchedule({ kind: 'schedule', title: 'DAAD', cwd, runsOn: {}, road: { dir: join(cwd, 'r'), title: 'DAAD', steps: cardFollowSteps({ name: 'DAAD study scholarship', deadline: { by: '2026-10-30' } }), card: { name: 'DAAD study scholarship', kind: 'scholarship', url: 'https://www.daad.de/x' } } }).schedule!
  const briefings = () => listNotices().filter(n => n.kind === 'briefing')

  test('from its time, once a day, written from the facts (Golaam\'s words come at its desk)', async () => {
    daad()
    setHeartbeat({ enabled: true, briefing: { enabled: true, at: '08:00' } })
    await tick({ now: at('2026-10-22T07:30'), fetcher: noFetch, start: fakeStart })
    expect(briefings()).toEqual([])
    await tick({ now: at('2026-10-22T08:01'), fetcher: noFetch, start: fakeStart })
    expect(briefings()).toHaveLength(1)
    expect(briefings()[0].detail).toContain('DAAD study scholarship: Apply: DAAD study scholarship, 2026-10-30 (in 8 days)')
    await tick({ now: at('2026-10-22T12:00'), fetcher: noFetch, start: fakeStart })
    expect(briefings()).toHaveLength(1)
    await tick({ now: at('2026-10-23T08:05'), fetcher: noFetch, start: fakeStart })
    expect(briefings()).toHaveLength(2)
  })

  test('a day with nothing to say has none; nor while the look is off, or the briefing is', async () => {
    setHeartbeat({ enabled: true })
    await tick({ now: at('2026-10-22T09:00'), fetcher: noFetch, start: fakeStart })
    expect(briefings()).toEqual([])
    daad()
    setHeartbeat({ enabled: false })
    await tick({ now: at('2026-10-23T09:00'), fetcher: noFetch, start: fakeStart })
    expect(briefings()).toEqual([])
    setHeartbeat({ enabled: true, briefing: { enabled: false, at: '08:00' } })
    await tick({ now: at('2026-10-24T09:00'), fetcher: noFetch, start: fakeStart })
    expect(briefings()).toEqual([])
  })

  test('the facts: dated steps in the next two weeks, the people you wait on, what came in since yesterday', () => {
    daad()
    createSchedule({ kind: 'schedule', title: 'Remko', cwd, runsOn: {}, road: { dir: join(cwd, 'p'), title: 'Remko', steps: personFollowSteps('Remko Uijlenhoet', '2026-10-21'), card: { name: 'Remko Uijlenhoet', kind: 'person', url: 'https://www.tudelft.nl/r' } } }, at('2026-10-21T10:00'))
    const items = briefingItems(listSchedules(), at('2026-10-22T08:00'))
    expect(items).toContain('DAAD study scholarship: Apply: DAAD study scholarship, 2026-10-30 (in 8 days)')
    expect(items).toContain('Waiting on Remko Uijlenhoet since 2026-10-21')
    expect(items.some(i => i.startsWith('Remko Uijlenhoet: No reply from Remko Uijlenhoet yet?'))).toBe(true)
  })
})

describe('watching a page (OpenMuse), with no model', () => {
  const page = (text: string): Fetcher => async () => ({ text })
  const watch = (extra = {}) => createSchedule({ kind: 'watch', title: 'Flat on Rue X', url: 'https://www.flats.test/x', cwd, runsOn: {}, ...extra }).schedule!

  test('a change: quiet on the first look, speaks when it changes', async () => {
    const w = watch()
    let r = await checkWatch(w, w.state, page('Listed. 3 rooms.'))
    expect(r.notice).toBeUndefined()
    r = await checkWatch(w, r.state, page('Listed. 3 rooms.'))
    expect(r.notice).toBeUndefined()
    r = await checkWatch(w, r.state, page('Taken.'))
    expect(r.notice!.title).toBe('Flat on Rue X: the page changed')
    expect(r.notice!.detail).toContain('flats.test')
  })

  test('a phrase: speaks when it appears, not on every look while it stays', async () => {
    const w = watch({ condition: 'contains', value: 'In stock' })
    let r = await checkWatch(w, w.state, page('Sold out'))
    expect(r.notice).toBeUndefined()
    r = await checkWatch(w, r.state, page('Now IN STOCK!'))
    expect(r.notice!.title).toContain('"In stock" is on the page')
    r = await checkWatch(w, r.state, page('Now IN STOCK!'))
    expect(r.notice).toBeUndefined()
    r = await checkWatch(w, r.state, page('Sold out'))
    r = await checkWatch(w, r.state, page('In stock'))
    expect(r.notice).toBeTruthy()
  })

  test('a price under a figure', async () => {
    const w = watch({ condition: 'price_below', value: '$1,000' })
    expect(w.value).toBe('1000')
    let r = await checkWatch(w, w.state, page('Now $1,089.99'))
    expect(r.notice).toBeUndefined()
    r = await checkWatch(w, r.state, page('Now $949.00, was $1,089.99'))
    expect(r.notice!.title).toBe('Flat on Rue X: 949 (under 1000)')
  })

  test('prices in the ways pages write them', () => {
    expect(pricesIn('$1,089.99 and USD 949 and 1.089,00 € and ৳ 1200')).toEqual([1089.99, 949, 1089, 1200])
  })

  test('a page that cannot be read says so and keeps what it knew', async () => {
    const w = watch()
    const first = await checkWatch(w, w.state, page('A'))
    const r = await checkWatch(w, first.state, async () => ({ error: 'Timed out.' }))
    expect(r.notice).toBeUndefined()
    expect(r.state.watch).toMatchObject({ error: 'Timed out.', lastHash: first.state.watch!.lastHash })
  })

  test('the tick looks when it is its turn, and a match becomes a notice', async () => {
    const w = watch({ condition: 'contains', value: 'price drop', everyMinutes: 30 })
    let r = await tick({ now: at('2026-09-23T10:00'), fetcher: page('nothing'), start: fakeStart })
    expect(r.checked).toEqual([w.id])
    r = await tick({ now: at('2026-09-23T10:10'), fetcher: page('Price drop!'), start: fakeStart })
    expect(r.checked).toEqual([])
    r = await tick({ now: at('2026-09-23T10:31'), fetcher: page('Price drop!'), start: fakeStart })
    expect(r.checked).toEqual([w.id])
    expect(listNotices()).toMatchObject([{ kind: 'watch', scheduleId: w.id }])
    // Watches start no task.
    expect(listTasks()).toEqual([])
  })
})

// Board "After a research is done": keep me updated (A2a), a schedule that runs a research.
// Board "Applications: find, check, track" (3.1, step 2d): a road you follow reminds you 30, 7 and
// 1 day before each dated step (A3a), at 09:00, on the phone too; a step ticked done is quiet.
describe('following a road', () => {
  const road = (created: number, steps = [{ n: 1, title: 'Tests', text: 'Register for the SAT', by: '2026-09-05' }, { n: 2, title: 'How MIT admits', text: 'Read how it admits', by: '' }]) =>
    createSchedule({ kind: 'schedule', title: 'Road: Your road to MIT', road: { dir: join(cwd, 'road-run'), title: 'Your road to MIT', steps }, cwd, runsOn: {} }, created).schedule!
  const roadNotices = () => listNotices().filter(n => n.kind === 'road')

  test('set up with no timetable and no prompt; its next reminder is 30 days before the step, at 09:00', () => {
    const s = road(at('2026-08-01T10:00'))
    expect(s.road!.steps).toHaveLength(2)
    expect(s.when).toBe('Reminds you 30, 7 and 1 day before each dated step')
    expect(s.nextRunAt).toBe(at('2026-08-06T09:00'))
  })

  test('each reminder once, then the next one', async () => {
    const s = road(at('2026-08-01T10:00'))
    await tick({ now: at('2026-08-06T09:30'), fetcher: noFetch })
    await tick({ now: at('2026-08-06T09:40'), fetcher: noFetch })
    expect(roadNotices().map(n => [n.title, n.detail, n.step, n.scheduleId])).toEqual([['30 days left: Register for the SAT', 'Your road to MIT · by 2026-09-05', 1, s.id]])
    expect(getSchedule(s.id)!.nextRunAt).toBe(at('2026-08-29T09:00'))
  })

  // Board "Unchecked dates" (D2a): a reminder for a date no official page gives says so, on the phone too.
  test('a reminder for an unchecked date says to check it', async () => {
    const steps = roadFollowSteps({ title: 'Your road to MIT', steps: [
      { title: 'Tests', status: 'todo', next: { text: 'Register for the SAT', by: '2026-09-05', checked: false } },
      { title: 'How MIT admits', status: 'met', next: null },
      { title: 'Aid', status: 'todo', next: { text: 'Submit the CSS Profile', by: '2026-12-20', checked: true } },
    ] })
    expect(steps).toEqual([
      { n: 1, title: 'Tests', text: 'Register for the SAT', by: '2026-09-05', unchecked: true },
      { n: 2, title: 'How MIT admits', text: '', by: '', done: true },
      { n: 3, title: 'Aid', text: 'Submit the CSS Profile', by: '2026-12-20' },
    ])
    road(at('2026-08-01T10:00'), steps)
    await tick({ now: at('2026-09-04T10:00'), fetcher: noFetch })
    expect(roadNotices().map(n => [n.title, n.detail])).toEqual([['Tomorrow: Register for the SAT', 'Your road to MIT · by 2026-09-05 · date unchecked: check it on the official page']])
  })

  // Step 4 (board 3.1): "Track it" on a found card: a followed one-step road holding the card, so it is
  // reminded as a road's dated step is (30, 7 and 1 day before, on the phone too), unchecked dates said.
  test('a tracked card: one step, its deadline reminded, the card kept with it', async () => {
    const steps = cardFollowSteps({ name: 'DAAD study scholarship', deadline: { by: '2026-09-05', checked: false } })
    expect(steps).toEqual([{ n: 1, title: 'DAAD study scholarship', text: 'Apply: DAAD study scholarship', by: '2026-09-05', unchecked: true }])
    expect(cardFollowSteps({ name: 'No date', deadline: null })).toEqual([{ n: 1, title: 'No date', text: 'Apply: No date', by: '' }])
    // Board "Prepare": what its page asks you to send comes first, ticked as you go; applying last, by its deadline.
    expect(cardFollowSteps({ name: 'DAAD', deadline: { by: '2026-11-15', checked: true }, asks: [{ text: 'Your CV, in Europass form' }, { text: 'A letter of motivation' }] })).toEqual([
      { n: 1, title: 'Your CV, in Europass form', text: '', by: '' },
      { n: 2, title: 'A letter of motivation', text: '', by: '' },
      { n: 3, title: 'DAAD', text: 'Apply: DAAD', by: '2026-11-15' },
    ])
    const s = createSchedule({ kind: 'schedule', title: 'Track: DAAD study scholarship', road: { dir: join(cwd, 'found-run'), title: 'DAAD study scholarship', steps, card: { name: 'DAAD study scholarship', kind: 'scholarship', url: 'https://daad.example/s' } }, cwd, runsOn: {} }, at('2026-08-01T10:00')).schedule!
    expect(s.road!.card).toEqual({ name: 'DAAD study scholarship', kind: 'scholarship', url: 'https://daad.example/s' })
    await tick({ now: at('2026-09-04T10:00'), fetcher: noFetch })
    expect(roadNotices().map(n => [n.title, n.detail])).toEqual([['Tomorrow: Apply: DAAD study scholarship', 'DAAD study scholarship · by 2026-09-05 · date unchecked: check it on the official page']])
    // A card's page must be a web address; anything else is left out.
    const odd = createSchedule({ kind: 'schedule', title: 'Track: X', road: { dir: join(cwd, 'found-run'), title: 'X', steps, card: { name: 'X', kind: 'k', url: 'file:///c:/x' } }, cwd, runsOn: {} }, at('2026-08-01T10:00')).schedule!
    expect(odd.road!.card).toEqual({ name: 'X', kind: 'k', url: '' })
  })

  // Board "Prepare" (3): written to a professor, a follow-up in 10 days. A step can carry its own reminder days:
  // the follow-up is reminded ON the day (0), never 7 and 1 day before as a deadline is.
  test('a person written to: one step, a reply from them, reminded on the tenth day itself, "Today:"', async () => {
    const steps = personFollowSteps('Dr. Zoran Kapelan', '2026-08-01')
    expect(steps).toEqual([{ n: 1, title: 'A reply from Dr. Zoran Kapelan', text: 'No reply from Dr. Zoran Kapelan yet? Send one short, polite follow-up', by: '2026-08-11', remind: [0] }])
    const s = createSchedule({ kind: 'schedule', title: 'Track: Dr. Zoran Kapelan', road: { dir: join(cwd, 'people-run'), title: 'Dr. Zoran Kapelan', steps, card: { name: 'Dr. Zoran Kapelan', kind: 'person', url: 'https://www.tudelft.nl/x' } }, cwd, runsOn: {} }, at('2026-08-01T10:00')).schedule!
    expect(s.road!.steps[0]!.remind).toEqual([0])
    expect(s.when).toBe('Reminds you on the day of each dated step')
    expect(s.nextRunAt).toBe(at('2026-08-11T09:00'))
    await tick({ now: at('2026-08-10T10:00'), fetcher: noFetch })
    expect(roadNotices()).toEqual([])
    await tick({ now: at('2026-08-11T09:30'), fetcher: noFetch })
    expect(roadNotices().map(n => [n.title, n.detail])).toEqual([['Today: No reply from Dr. Zoran Kapelan yet? Send one short, polite follow-up', 'Dr. Zoran Kapelan · by 2026-08-11']])
    // Days of its own are kept only as days: 0 to 60, three at most.
    const odd = createSchedule({ kind: 'schedule', title: 'Track: Y', road: { dir: join(cwd, 'people-run'), title: 'Y', steps: [{ n: 1, title: 'Y', text: '', by: '2026-08-11', remind: [0, -3, 99, 1, 2, 3] as number[] }] }, cwd, runsOn: {} }, at('2026-08-01T10:00')).schedule!
    expect(odd.road!.steps[0]!.remind).toEqual([0, 1, 2])
  })

  test('the computer was off: only the latest one missed, not all three', async () => {
    road(at('2026-08-01T10:00'))
    await tick({ now: at('2026-09-04T10:00'), fetcher: noFetch })
    expect(roadNotices().map(n => n.title)).toEqual(['Tomorrow: Register for the SAT'])
  })

  test('followed late: a mark already past when it was followed is never sent', async () => {
    const s = road(at('2026-08-20T10:00'))
    await tick({ now: at('2026-08-20T10:05'), fetcher: noFetch })
    expect(roadNotices()).toEqual([])
    expect(s.nextRunAt).toBe(at('2026-08-29T09:00'))
  })

  test('ticked done: quiet; ticked back: reminding again', async () => {
    const { markRoadStep } = await import('./schedules.js')
    const s = road(at('2026-08-01T10:00'))
    expect(markRoadStep(s.id, 1, true).schedule!.road!.steps[0]!.done).toBe(true)
    expect(getSchedule(s.id)!.nextRunAt).toBeUndefined()
    await tick({ now: at('2026-08-06T09:30'), fetcher: noFetch })
    expect(roadNotices()).toEqual([])
    markRoadStep(s.id, 1, false)
    expect(getSchedule(s.id)!.nextRunAt).toBe(at('2026-08-29T09:00'))
    expect(markRoadStep(s.id, 9, true).error).toBe('No such step on this road.')
  })

  test('remind me in 3 days: once more then, as well as the marks still to come', async () => {
    const { snoozeRoadStep } = await import('./schedules.js')
    const s = road(at('2026-08-01T10:00'))
    snoozeRoadStep(s.id, 1, at('2026-08-04T09:00'))
    expect(getSchedule(s.id)!.nextRunAt).toBe(at('2026-08-04T09:00'))
    await tick({ now: at('2026-08-04T09:10'), fetcher: noFetch })
    expect(roadNotices().map(n => n.title)).toEqual(['Reminder: Register for the SAT'])
    expect(getSchedule(s.id)!.nextRunAt).toBe(at('2026-08-06T09:00'))
  })

  test('a step whose day has passed, or with no day, reminds nothing; a road needs a step', () => {
    const s = road(at('2026-10-01T10:00'))
    expect(s.nextRunAt).toBeUndefined()
    expect(createSchedule({ kind: 'schedule', title: 'Road: x', road: { dir: cwd, title: 'x', steps: [] }, cwd, runsOn: {} }).error).toBe('A road to follow needs its steps.')
  })
})

describe('keeping a research up to date', () => {
  async function original(topic: string) {
    const { createLocalResearchJob, finishJob } = await import('../../commands/research/researchJob.ts')
    const job = createLocalResearchJob(topic)
    finishJob(job.dir, '## Summary\n\nBatteries age.')
    return job
  }
  const mondays = (dir: string, topic: string, created: number) =>
    createSchedule({ kind: 'schedule', title: `Research: ${topic}`, cron: '0 8 * * 1', research: { dir, topic }, cwd: dir, runsOn: {} }, created).schedule!

  test('set up with no prompt: the research is what it runs', async () => {
    const o = await original('Battery ageing')
    const s = mondays(o.dir, 'Battery ageing', at('2026-10-15T09:00'))
    expect(s).toMatchObject({ kind: 'schedule', title: 'Research: Battery ageing', research: { dir: o.dir, topic: 'Battery ageing' } })
  })

  test('its slot starts the research, against the last report in the chain; a run still going is not doubled', async () => {
    const o = await original('Battery ageing')
    const s = mondays(o.dir, 'Battery ageing', at('2026-10-15T09:00'))
    const asked: unknown[] = []
    const { createLocalResearchJob } = await import('../../commands/research/researchJob.ts')
    let update: { dir: string } | undefined
    const startResearch = (r: unknown) => {
      asked.push(r)
      update = createLocalResearchJob('Battery ageing (update)')
      return { dir: update.dir }
    }
    const first = await tick({ now: at('2026-10-19T08:00:20'), fetcher: noFetch, start: fakeStart, startResearch })
    expect(first.started).toEqual([s.id])
    expect(asked).toEqual([{ topic: 'Battery ageing', original: o.dir, previous: o.dir }])
    expect(getSchedule(s.id)!.state.lastResearchDir).toBe(update!.dir)
    expect(getSchedule(s.id)!.running).toBe(true)
    // The next Monday while it still runs: skipped, not doubled.
    expect((await tick({ now: at('2026-10-26T08:00:20'), fetcher: noFetch, start: fakeStart, startResearch })).started).toEqual([])
  })

  test('done with nothing new: quiet (no notice), remembered; done with something new: a notice; the next compares with the newest', async () => {
    const { createLocalResearchJob, finishJob } = await import('../../commands/research/researchJob.ts')
    const o = await original('Battery ageing')
    const s = mondays(o.dir, 'Battery ageing', at('2026-10-15T09:00'))
    const runs: string[] = []
    const startResearch = () => {
      const j = createLocalResearchJob('Battery ageing (update)')
      runs.push(j.dir)
      return { dir: j.dir }
    }
    markNoticesSeen()
    await tick({ now: at('2026-10-19T08:00:20'), fetcher: noFetch, start: fakeStart, startResearch })
    finishJob(runs[0]!, '## What is new since 2026-10-15\n\nNothing new since 2026-10-15.')
    writeFileSync(join(runs[0]!, 'update.json'), JSON.stringify({ nothingNew: true, line: 'Nothing new since 2026-10-15.' }))
    await tick({ now: at('2026-10-19T09:00'), fetcher: noFetch, start: fakeStart, startResearch })
    expect(getSchedule(s.id)!.state.runs[0]).toMatchObject({ summary: 'Nothing new.', quiet: true })
    expect(listNotices().filter(n => !n.seen)).toEqual([])
    // A quiet run is no newer report to compare with: the chain stays on the original.
    const seen: unknown[] = []
    await tick({ now: at('2026-10-26T08:00:20'), fetcher: noFetch, start: fakeStart, startResearch: (r: unknown) => (seen.push(r), startResearch()) })
    expect(seen).toEqual([{ topic: 'Battery ageing', original: o.dir, previous: o.dir }])
    finishJob(runs[1]!, '## What is new since 2026-10-15\n\nA 2026 field study.')
    writeFileSync(join(runs[1]!, 'update.json'), JSON.stringify({ nothingNew: false, line: 'A 2026 field study.' }))
    await tick({ now: at('2026-10-26T09:00'), fetcher: noFetch, start: fakeStart, startResearch })
    expect(listNotices().filter(n => !n.seen)).toMatchObject([{ kind: 'schedule', title: 'Research: Battery ageing', detail: 'A 2026 field study.' }])
    // The next compares with that newest report.
    const third: unknown[] = []
    await tick({ now: at('2026-11-02T08:00:20'), fetcher: noFetch, start: fakeStart, startResearch: (r: unknown) => (third.push(r), startResearch()) })
    expect(third).toEqual([{ topic: 'Battery ageing', original: o.dir, previous: runs[1] }])
  })
})

describe('a closed matter (board "One Golaam", step 2; S2a)', () => {
  test('no longer watched or reminded; kept 30 days, then removed by the runner', async () => {
    const { schedule } = trackMatter({ name: 'Deposit dispute', kind: 'dispute', steps: [{ text: 'Answer by Friday', by: '2026-10-24' }] }, { cwd, runsOn: {} })
    closeMatter(schedule!.id, { now: at('2026-10-22T10:00') })
    expect(getSchedule(schedule!.id)!.enabled).toBe(false)
    await tick({ now: at('2026-11-10T10:00'), fetcher: noFetch, start: fakeStart })
    expect(getSchedule(schedule!.id)).not.toBeNull()
    await tick({ now: at('2026-11-22T10:01'), fetcher: noFetch, start: fakeStart })
    expect(getSchedule(schedule!.id)).toBeNull()
  })
})

describe('jobs: the look\'s own list, one a line (board "One Golaam", step 2)', () => {
  test('change one in place: its words kept as written (a broken pattern once ate every "s")', () => {
    rmSync(join(home, 'HEARTBEAT.md'), { force: true })
    addJob('Taxes: start a month before; gather the slips')
    const n = listJobs().find(j => j.text.startsWith('Taxes'))!.n
    expect(changeJob(n, '  Taxes:   start six weeks before;\n gather the slips  ').jobs!.find(j => j.n === n)!.text).toBe('Taxes: start six weeks before; gather the slips')
    expect(changeJob(99, 'x').error).toBe('No such job.')
    expect(changeJob(n, '   ').error).toBe('A job needs its words.')
    expect(readFileSync(join(home, 'HEARTBEAT.md'), 'utf8')).toContain('- Taxes: start six weeks before; gather the slips\n')
  })
})

// Step 7's fake user Lina (U7): "remind me tomorrow at 9am" became a schedule for every 6 November.
describe('one time only', () => {
  test('a "once" schedule runs at its time, then switches itself off, and says so in words (never the cron line)', async () => {
    const created = at('2026-09-21T07:00')
    const s = createSchedule({ kind: 'schedule', title: 'Submit the essay', prompt: 'Remind the user to submit the essay.', cron: '0 9 22 9 *', once: true, cwd, runsOn: {} }, created).schedule!
    expect(s.once).toBe(true)
    expect(s.when).toMatch(/^Once · .*Sep 22.*9:00/)
    expect(s.when).not.toMatch(/\*/)
    const r = await tick({ now: at('2026-09-22T09:00:30'), fetcher: noFetch, start: fakeStart })
    expect(r.started).toEqual([s.id])
    const after = getSchedule(s.id)!
    expect(after.enabled).toBe(false)
    expect(after.when).toMatch(/^Once · ran .*Sep 22/)
    // A year later the same day and time: nothing (it was one time only).
    const later = await tick({ now: at('2027-09-22T09:00:30'), fetcher: noFetch, start: fakeStart })
    expect(later.started).not.toContain(s.id)
  })
  test('without once, the same cron repeats, as before', () => {
    const s = createSchedule({ kind: 'schedule', title: 'Yearly check', prompt: 'x', cron: '0 9 22 9 *', cwd, runsOn: {} }, at('2026-09-21T07:00')).schedule!
    expect(s.once).toBeUndefined()
    expect(s.when).not.toMatch(/^Once/)
  })
})
