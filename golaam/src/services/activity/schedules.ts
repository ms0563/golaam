/**
 * Work on a timetable, pages watched, and Golaam checking in: step 3 of the
 * buddy upgrade (boards 5–7).
 *
 *   schedule    a task on a timetable ("every weekday at 8:00, check new
 *               postings"). Each run is an ordinary Activity task: a folder,
 *               reviews, a result, Stop and Resume.
 *   watch       a page checked every so often for a change, a phrase, or a
 *               price below a figure. No model: the page's text is fetched,
 *               fingerprinted and compared, and it speaks up only when the
 *               condition BECOMES true (OpenMuse's monitor, service.ts observe()).
 *   heartbeat   Golaam checking in against the user's own list, silent unless
 *               something needs them (OpenClaw's heartbeat: its NO_REPLY
 *               contract, its "do not infer or repeat old tasks", active hours,
 *               deferring while other work runs).
 *
 * Each is a folder in ~/.golaam/activity/schedules/<id>/: what the user set up
 * (schedule.json) apart from what the runner did (state.json), as OpenClaw
 * keeps job definitions apart from run state. The runner (web-ui/runner.mjs)
 * calls tick(); any surface reads and changes the folders.
 *
 * Missed runs, after OpenClaw's restart catch-up rules: a schedule that missed
 * slots while the computer was off runs ONCE, for the latest slot, never once
 * per missed day; a slot that already ran never runs again; one start per tick,
 * so a morning's backlog is paced; a schedule set to skip missed runs just
 * moves on. A run still going when its next slot comes is not doubled.
 *
 * Timing is Golaam's own cron code (utils/cron.ts), which is ungated: the
 * inherited scheduler that fires prompts into an open session stays off.
 */
import { createHash, randomBytes } from 'crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'fs'
import { join } from 'path'
import { computeNextCronRun, cronToHuman, parseCronExpression } from '../../utils/cron.js'
import { getConfigHomeDir } from '../../../engines/home.ts'
import { readPage } from '../web/readPage.ts'
import { addNotice, getNotice, listNotices, markLookUndone, type LookUndo } from './notices.js'
import { readLookResult, STARTING_LIST, TOLD_DAYS, type LookCard, type LookStage } from './look.ts'
import { createTask, getTask, listTasks, type RunsOn } from './tasks.js'
import { readJob, startResearchJob, updateOptions } from '../../commands/research/researchJob.ts'

export type ScheduleKind = 'schedule' | 'watch' | 'heartbeat'
export type WatchCondition = 'change' | 'contains' | 'price_below'

export type ScheduleDef = {
  id: string
  kind: ScheduleKind
  title: string
  enabled: boolean
  created: number
  /** schedule and heartbeat: what the run is asked to do. */
  prompt?: string
  /** schedule: when, as a 5-field cron in local time. */
  cron?: string
  /** schedule: one time only ("remind me tomorrow at 9"): its cron's next slot, then it switches itself off (step 7's U7). */
  once?: boolean
  /** schedule: a research kept up to date instead of a task (board "After a research is done"): the original run. */
  research?: { dir: string; topic: string }
  /** schedule: a road followed (board "Applications", 3.1, step 2d): reminders before its dated steps, no timetable. */
  road?: RoadFollow
  /** watch: the page and what to look for. */
  url?: string
  condition?: WatchCondition
  value?: string
  /** watch and heartbeat: how often, in minutes. */
  everyMinutes?: number
  /** heartbeat: the hours it may speak, local time ("08:00"–"22:00"). */
  activeHours?: { start: string; end: string }
  /** heartbeat: the daily briefing at Golaam's desk (desk.ts), at this local time. */
  briefing?: { enabled: boolean; at: string }
  /** What to do about slots missed while nothing was running. */
  onMissed: 'once' | 'skip'
  cwd: string
  runsOn: RunsOn
  /** "On its own it may": folders its runs save in without asking. */
  allow: string[]
  origin: { sessionId?: string; webSession?: string }
}

export type ScheduleRun = { at: number; taskId?: string; summary: string; quiet?: boolean }

export type ScheduleState = {
  lastSlot?: number
  lastRunAt?: number
  lastTaskId?: string
  /** A research schedule: the update run going now, and the last report the next compares with. */
  lastResearchDir?: string
  chainDir?: string
  runs: ScheduleRun[]
  watch?: { lastHash?: string; matched?: boolean; lastValue?: string; lastCheckedAt?: number; error?: string }
  quiet?: { day: string; count: number }
  /** A road's reminders already sent, "step:days" (30, 7, 1); and "remind me later" times by step. */
  reminded?: string[]
  snoozed?: Record<string, number>
  /** The look's last failure, said once: the same one again is not said every few hours. */
  lookError?: string
  /** heartbeat: the day (YYYY-M-D) the daily briefing was last considered, so it comes once a day. */
  briefedDay?: string
}

/** A road followed: its run, its name, its steps (each dated one reminded until ticked done). */
export type RoadFollow = {
  dir: string
  title: string
  /** remind: a step's own reminder days before its date (a follow-up: [0], on the day); else REMIND_DAYS. */
  steps: { n: number; title: string; text: string; by: string; done?: boolean; unchecked?: boolean; remind?: number[]; /** Added by the look (an interview's date). */ look?: true }[]
  /** A found card tracked (board "Applications", 3.1, step 4): one step, its deadline; the card kept for Tracking. */
  card?: {
    name: string
    kind: string
    url: string
    /** A matter followed from a chat (step 2 of board "One Golaam"): who or what you are waiting on, in the model's words. */
    waiting?: string
    /** 'chat': followed from a chat (the Schedule tool's track), not found in Applications. */
    source?: 'chat'
  }
  /** Closed (by you, or on your yes): no longer watched or reminded; kept in Activity › Open for CLOSED_DAYS, then removed. */
  closedAt?: number
  /** The look's last news about it (look.ts): what a message said, with its proof. */
  news?: RoadNews
}

/** when: what the date is for ("written exam"), in the message's sense. */
/** words: the model's own; stage: for the machine (look.ts LOOK_STAGES). status: a look from before 2026-10-23 wrote a fixed word. */
export type RoadNews = { words?: string; stage?: LookStage; status?: string; date?: string; when?: string; quote: string; from: string; at: number }

/**
 * A road's steps as following it keeps them: each by its place on the road, a dated next step being what
 * is reminded; one already met is done; a date no official page gives is marked (board "Unchecked
 * dates", D2a: its reminders say to check it).
 */
export function roadFollowSteps(road: { title?: string; steps: { title: string; status?: string; next?: { text?: string; by?: string; checked?: boolean } | null }[] }): RoadFollow['steps'] {
  return road.steps.map((s, i) => ({
    n: i + 1,
    title: s.title,
    text: s.next?.text ?? '',
    by: s.next?.by ?? '',
    ...(s.status === 'met' ? { done: true } : {}),
    ...(s.next?.by && s.next.checked === false ? { unchecked: true } : {}),
  }))
}
/** A found card tracked (step 4): its checklist (what its page asks you to send), then applying by its deadline, reminded as a road's dated step is. */
export function cardFollowSteps(card: { name: string; deadline?: { by?: string; checked?: boolean } | null; asks?: { text: string }[] }): RoadFollow['steps'] {
  const by = card.deadline?.by ?? ''
  // Board "Prepare": what its page asks you to send first, ticked as you go (undated, so not reminded); applying last.
  const asks = (card.asks ?? []).filter(a => a.text).slice(0, 10).map((a, i) => ({ n: i + 1, title: a.text.slice(0, 160), text: '', by: '' }))
  return [...asks, { n: asks.length + 1, title: card.name, text: `Apply: ${card.name}`, by, ...(by && card.deadline?.checked === false ? { unchecked: true } : {}) }]
}

/**
 * Written to a person (board "Prepare", 3): one step, a reply from them, its follow-up on the tenth day,
 * reminded on that day itself (a deadline is reminded a month, a week and a day before; a follow-up is not).
 */
export function personFollowSteps(name: string, today: string, days = 10): RoadFollow['steps'] {
  const [y, m, d] = today.split('-').map(Number)
  const by = new Date(Date.UTC(y!, m! - 1, d! + days)).toISOString().slice(0, 10)
  return [{ n: 1, title: `A reply from ${name}`, text: `No reply from ${name} yet? Send one short, polite follow-up`, by, remind: [0] }]
}

/** A step's own reminder days, kept only as days: whole numbers 0 to 60, three at most. */
const remindOf = (v: unknown) => {
  const days = Array.isArray(v) ? v.filter(d => Number.isInteger(d) && d >= 0 && d <= 60).slice(0, 3) : []
  return days.length ? { remind: days as number[] } : {}
}

/** A reminder's words for a date no official page gives (D2a), the same on the phone. */
const UNCHECKED_NOTE = ' · date unchecked: check it on the official page'
/** Before each dated step: a month, a week, a day (A3a), at 09:00 local. */
export const REMIND_DAYS = [30, 7, 1]
const REMIND_HOUR = 9

/** A step's reminder times, after the road was followed; none for a step done or with no day. */
function stepMoments(step: RoadFollow['steps'][number], since: number): { days: number; at: number }[] {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(step.by ?? '')
  if (step.done || !m) return []
  return (step.remind ?? REMIND_DAYS).map(days => ({ days, at: new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]) - days, REMIND_HOUR, 0).getTime() })).filter(x => x.at > since)
}

/** The next reminder a road owes: the earliest not sent yet, or a "remind me later". */
function roadNext(def: ScheduleDef, state: ScheduleState): number | undefined {
  const times: number[] = []
  for (const step of def.road?.steps ?? []) {
    if (step.done) continue
    const later = state.snoozed?.[String(step.n)]
    if (later) times.push(later)
    for (const m of stepMoments(step, def.created)) if (!state.reminded?.includes(`${step.n}:${m.days}`)) times.push(m.at)
  }
  return times.length ? Math.min(...times) : undefined
}

/** A road's reminders due now, as notices: the latest missed per step only, each once. */
function remindRoad(s: Schedule, now: number): ScheduleState {
  const state: ScheduleState = { ...s.state, reminded: [...(s.state.reminded ?? [])], snoozed: { ...(s.state.snoozed ?? {}) } }
  for (const step of s.road?.steps ?? []) {
    // A mark that passes while the step is ticked done is spent quietly: ticked back, the next one comes.
    if (step.done) {
      for (const m of stepMoments({ ...step, done: false }, s.created)) if (m.at <= now && !state.reminded!.includes(`${step.n}:${m.days}`)) state.reminded!.push(`${step.n}:${m.days}`)
      continue
    }
    const what = step.text || step.title
    const due = stepMoments(step, s.created).filter(m => m.at <= now && !state.reminded!.includes(`${step.n}:${m.days}`))
    const later = state.snoozed![String(step.n)]
    if (due.length) {
      const days = Math.min(...due.map(m => m.days))
      for (const m of due) state.reminded!.push(`${step.n}:${m.days}`)
      addNotice({ kind: 'road', title: days === 0 ? `Today: ${what}` : days === 1 ? `Tomorrow: ${what}` : `${days} days left: ${what}`, detail: `${s.road!.title} · by ${step.by}${step.unchecked ? UNCHECKED_NOTE : ''}`, scheduleId: s.id, step: step.n })
      if (later && later <= now) delete state.snoozed![String(step.n)]
    } else if (later && later <= now) {
      delete state.snoozed![String(step.n)]
      addNotice({ kind: 'road', title: `Reminder: ${what}`, detail: `${s.road!.title}${step.by ? ` · by ${step.by}${step.unchecked ? UNCHECKED_NOTE : ''}` : ''}`, scheduleId: s.id, step: step.n })
    }
  }
  return state
}

export type Schedule = ScheduleDef & { state: ScheduleState; when: string; nextRunAt?: number; running: boolean }

/** A watch is checked no more often than this. */
export const MIN_WATCH_MINUTES = 15
/** A slot this late is "missed", not merely due. */
const GRACE_MS = 2 * 60_000
const KEEP_RUNS = 20
export const HEARTBEAT_ID = 's_heartbeat'

export function getSchedulesDir(): string {
  return join(getConfigHomeDir(), 'activity', 'schedules')
}
const scheduleDir = (id: string) => join(getSchedulesDir(), id)
export const isScheduleId = (id: string) => id === HEARTBEAT_ID || /^s_[a-z0-9]+_[0-9a-f]{6}$/.test(id)

function writeAtomic(path: string, text: string): void {
  const tmp = `${path}.${process.pid}.tmp`
  writeFileSync(tmp, text, 'utf8')
  renameSync(tmp, path)
}
function readJson<T>(path: string): T | undefined {
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as T
  } catch {
    return undefined
  }
}

// ---------- when ----------

/** "Every weekday at 8:00", "Every 30 min", "Every hour, 8:00 to 22:00". */
export function describeWhen(def: Pick<ScheduleDef, 'kind' | 'cron' | 'everyMinutes' | 'activeHours'> & { road?: { steps?: { by?: string; remind?: number[] }[] } }): string {
  const dated = def.road?.steps?.filter(s => s.by) ?? []
  if (def.road && dated.length && dated.every(s => s.remind?.length === 1 && s.remind[0] === 0)) return 'Reminds you on the day of each dated step'
  if (def.road) return 'Reminds you 30, 7 and 1 day before each dated step'
  if (def.kind === 'schedule' && def.cron) return cronToHuman(def.cron)
  const m = def.everyMinutes ?? 60
  const every = m % 60 === 0 ? (m === 60 ? 'Every hour' : `Every ${m / 60} hours`) : `Every ${m} min`
  return def.activeHours ? `${every}, ${def.activeHours.start} to ${def.activeHours.end}` : every
}

/** A one-time schedule in words: when it will run, or that it has (never the cron line). */
export function onceWhen(def: Pick<ScheduleDef, 'enabled'>, state: Pick<ScheduleState, 'lastRunAt'>, nextRunAt: number | undefined): string {
  const day = (t: number) => new Date(t).toLocaleString('en-US', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
  if (def.enabled && nextRunAt) return `Once · ${day(nextRunAt)}`
  return state.lastRunAt ? `Once · ran ${day(state.lastRunAt)}` : 'Once'
}

function minutesOf(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number)
  return (h ?? 0) * 60 + (m ?? 0)
}

/** Inside the hours it may speak, local time; an end of 24:00 means midnight. */
export function withinActiveHours(hours: ScheduleDef['activeHours'], now: number): boolean {
  if (!hours) return true
  const d = new Date(now)
  const at = d.getHours() * 60 + d.getMinutes()
  const start = minutesOf(hours.start)
  const end = minutesOf(hours.end)
  return start <= end ? at >= start && at < end : at >= start || at < end
}

/**
 * For a cron schedule: the next slot after the last one run, and the latest
 * slot that is already due. Undefined `latestDue` means nothing is due.
 */
export function cronSlots(cron: string, lastSlot: number, now: number): { next?: number; latestDue?: number } {
  const fields = parseCronExpression(cron)
  if (!fields) return {}
  let next = computeNextCronRun(fields, new Date(lastSlot))?.getTime()
  if (next === undefined || next > now) return { next }
  let latestDue = next
  for (let i = 0; i < 1000; i++) {
    const after = computeNextCronRun(fields, new Date(latestDue))?.getTime()
    if (after === undefined || after > now) {
      next = after
      break
    }
    latestDue = after
  }
  return { next, latestDue }
}

// ---------- reading and changing ----------

function readState(id: string): ScheduleState {
  return readJson<ScheduleState>(join(scheduleDir(id), 'state.json')) ?? { runs: [] }
}
function writeState(id: string, state: ScheduleState): void {
  writeAtomic(join(scheduleDir(id), 'state.json'), JSON.stringify(state, null, 2))
}

function taskGoing(taskId: string | undefined): boolean {
  if (!taskId) return false
  const status = getTask(taskId)?.status
  return status === 'running' || status === 'queued'
}

function researchGoing(dir: string | undefined): boolean {
  return Boolean(dir) && readJob(dir!)?.status === 'running'
}

function view(def: ScheduleDef, state: ScheduleState, now = Date.now()): Schedule {
  let nextRunAt: number | undefined
  if (def.enabled) {
    if (def.road) nextRunAt = roadNext(def, state)
    else if (def.kind === 'schedule' && def.cron) nextRunAt = cronSlots(def.cron, state.lastSlot ?? def.created, now).next
    else {
      const last = def.kind === 'watch' ? state.watch?.lastCheckedAt : state.lastRunAt
      nextRunAt = (last ?? now) + (def.everyMinutes ?? 60) * 60_000
    }
  }
  return { ...def, state, when: def.once ? onceWhen(def, state, nextRunAt) : describeWhen(def), nextRunAt, running: taskGoing(state.lastTaskId) || researchGoing(state.lastResearchDir) }
}

export function listSchedules(now = Date.now()): Schedule[] {
  let names: string[] = []
  try {
    names = readdirSync(getSchedulesDir())
  } catch {
    return []
  }
  return names
    .filter(isScheduleId)
    .map(id => {
      const def = readJson<ScheduleDef>(join(scheduleDir(id), 'schedule.json'))
      return def ? view(def, readState(id), now) : undefined
    })
    .filter((s): s is Schedule => !!s)
    .sort((a, b) => a.created - b.created)
}

export function getSchedule(id: string): Schedule | null {
  if (!isScheduleId(id)) return null
  const def = readJson<ScheduleDef>(join(scheduleDir(id), 'schedule.json'))
  return def ? view(def, readState(id)) : null
}

export type NewSchedule = {
  kind: 'schedule' | 'watch'
  title: string
  prompt?: string
  cron?: string
  once?: boolean
  research?: { dir: string; topic: string }
  road?: RoadFollow
  url?: string
  condition?: WatchCondition
  value?: string
  everyMinutes?: number
  onMissed?: 'once' | 'skip'
  cwd: string
  runsOn: RunsOn
  allow?: string[]
  origin?: ScheduleDef['origin']
}

/** Checked like a task is: a title, and what it needs to run. */
export function createSchedule(input: NewSchedule, now = Date.now()): { schedule?: Schedule; error?: string } {
  const title = input.title.replace(/\s+/g, ' ').trim().slice(0, 120)
  if (!title) return { error: 'It needs a title.' }
  const def: ScheduleDef = {
    id: `s_${now.toString(36)}_${randomBytes(3).toString('hex')}`,
    kind: input.kind,
    title,
    enabled: true,
    created: now,
    onMissed: input.onMissed ?? 'once',
    cwd: input.cwd,
    runsOn: input.runsOn,
    allow: input.allow ?? [],
    origin: input.origin ?? {},
  }
  if (input.kind === 'schedule' && input.road) {
    // A road followed (board "Applications", 3.1, step 2d): reminders, no timetable and no prompt.
    const steps = (input.road.steps ?? [])
      .filter(st => Number.isInteger(st.n) && st.n > 0)
      .slice(0, 20)
      .map(st => ({ n: st.n, title: String(st.title ?? '').slice(0, 160), text: String(st.text ?? '').slice(0, 200), by: /^\d{4}-\d{2}-\d{2}$/.test(st.by ?? '') ? st.by : '', ...(st.done ? { done: true } : {}), ...(st.unchecked ? { unchecked: true } : {}), ...remindOf(st.remind) }))
    if (!steps.length) return { error: 'A road to follow needs its steps.' }
    const c = input.road.card
    // The card a tracked option keeps (step 4): its name, kind and page; a page must be a web address.
    const card = c && typeof c.name === 'string' && c.name.trim()
      ? {
          name: c.name.slice(0, 200),
          kind: String(c.kind ?? '').slice(0, 40),
          url: /^https?:\/\/[^\s"'<>]+$/.test(String(c.url ?? '')) ? String(c.url).slice(0, 500) : '',
          ...(typeof c.waiting === 'string' && c.waiting.trim() ? { waiting: c.waiting.replace(/\s+/g, ' ').trim().slice(0, 120) } : {}),
          ...(c.source === 'chat' ? { source: 'chat' as const } : {}),
        }
      : null
    def.road = { dir: input.road.dir, title: String(input.road.title ?? '').slice(0, 160), steps, ...(card ? { card } : {}) }
  } else if (input.kind === 'schedule') {
    if (!input.cron || !parseCronExpression(input.cron)) return { error: 'When it runs must be a 5-field cron in local time, like "0 8 * * 1-5" for weekdays at 8:00.' }
    // A research schedule runs the research; any other says what to do each time.
    if (input.research) def.research = { dir: input.research.dir, topic: input.research.topic.slice(0, 300) }
    else if (!input.prompt?.trim()) return { error: 'It needs to say what to do each time.' }
    def.cron = input.cron.trim()
    if (input.once) def.once = true
    if (input.prompt?.trim()) def.prompt = input.prompt.trim().slice(0, 20_000)
  } else {
    let url: URL
    try {
      url = new URL(String(input.url))
    } catch {
      return { error: 'A watch needs the full address of the page.' }
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return { error: 'A watch reads web pages: an http or https address.' }
    const condition = input.condition ?? 'change'
    const value = (input.value ?? '').trim()
    if (condition !== 'change' && !value) return { error: 'Say what to look for.' }
    if (condition === 'price_below' && !(Number(value.replace(/[^\d.]/g, '')) > 0)) return { error: 'Give the price as a number, like 1000.' }
    def.url = url.href
    def.condition = condition
    def.value = condition === 'price_below' ? value.replace(/[^\d.]/g, '') : value
    def.everyMinutes = Math.max(MIN_WATCH_MINUTES, Math.round(input.everyMinutes ?? 30))
  }
  mkdirSync(scheduleDir(def.id), { recursive: true })
  writeAtomic(join(scheduleDir(def.id), 'schedule.json'), JSON.stringify(def, null, 2))
  // A new schedule counts from now: it does not "catch up" on slots before it existed.
  writeState(def.id, { runs: [], lastSlot: now })
  return { schedule: view(def, readState(def.id), now) }
}

export function updateSchedule(id: string, patch: Partial<Pick<ScheduleDef, 'enabled' | 'title' | 'prompt' | 'cron' | 'everyMinutes' | 'onMissed' | 'value' | 'allow'>>): { schedule?: Schedule; error?: string } {
  const current = getSchedule(id)
  if (!current) return { error: 'No such schedule.' }
  if (patch.cron !== undefined && !parseCronExpression(patch.cron)) return { error: 'That is not a 5-field cron.' }
  const { state: _s, when: _w, nextRunAt: _n, running: _r, ...def } = current
  const next: ScheduleDef = { ...def, ...patch }
  if (next.kind === 'watch' && next.everyMinutes !== undefined) next.everyMinutes = Math.max(MIN_WATCH_MINUTES, next.everyMinutes)
  writeAtomic(join(scheduleDir(id), 'schedule.json'), JSON.stringify(next, null, 2))
  // Turned back on, or its timing changed: count from now, so a pause is not "caught up".
  if ((patch.enabled && !current.enabled) || patch.cron !== undefined) writeState(id, { ...readState(id), lastSlot: Date.now() })
  return { schedule: getSchedule(id)! }
}

/** A road's step ticked done (no more reminders) or back (board "Applications", 3.1, step 2d). */
export function markRoadStep(id: string, n: number, done: boolean): { schedule?: Schedule; error?: string } {
  const current = getSchedule(id)
  if (!current?.road) return { error: 'No such road being followed.' }
  if (!current.road.steps.some(st => st.n === n)) return { error: 'No such step on this road.' }
  const { state: _s, when: _w, nextRunAt: _n, running: _r, ...def } = current
  const steps = def.road!.steps.map(st => (st.n === n ? { ...st, done } : st))
  writeAtomic(join(scheduleDir(id), 'schedule.json'), JSON.stringify({ ...def, road: { ...def.road!, steps } }, null, 2))
  return { schedule: getSchedule(id)! }
}

/** "Remind me in 3 days": once more at that time, as well as the reminders still to come. */
export function snoozeRoadStep(id: string, n: number, until: number): { schedule?: Schedule; error?: string } {
  const current = getSchedule(id)
  if (!current?.road) return { error: 'No such road being followed.' }
  if (!current.road.steps.some(st => st.n === n)) return { error: 'No such step on this road.' }
  writeState(id, { ...current.state, snoozed: { ...(current.state.snoozed ?? {}), [String(n)]: until } })
  return { schedule: getSchedule(id)! }
}

// ---------- matters: anything Golaam follows, from a chat (board "One Golaam", step 2) ----------

/** A closed matter is kept this long in Activity › Open (S2a), then removed. */
export const CLOSED_DAYS = 30

const realDay = (iso: unknown): string => {
  if (typeof iso !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return ''
  const d = new Date(`${iso}T12:00:00Z`)
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === iso ? iso : ''
}

/**
 * Follow a matter (the model's judgment: what it is, its kind in its own
 * words, who you wait on, what is still to happen): the same road with its
 * card as Applications' "Track it", so the look watches it, its dated steps
 * are reminded, the desk tells you about it, and Undo works. A date is kept
 * only when it is a real day; no steps given: the matter itself is its step.
 */
export function trackMatter(
  input: { name?: string; kind?: string; waiting?: string; steps?: { text?: string; by?: string }[]; url?: string },
  where: { cwd: string; runsOn: RunsOn; origin?: ScheduleDef['origin'] },
): { schedule?: Schedule; error?: string } {
  const name = String(input.name ?? '').replace(/\s+/g, ' ').trim().slice(0, 160)
  if (!name) return { error: 'A matter to follow needs a name.' }
  const given = (Array.isArray(input.steps) ? input.steps : []).map(s => ({ text: String(s?.text ?? '').replace(/\s+/g, ' ').trim().slice(0, 160), by: realDay(s?.by) })).filter(s => s.text).slice(0, 12)
  const steps = (given.length ? given : [{ text: name, by: '' }]).map((s, i) => ({ n: i + 1, title: s.text, text: s.text, by: s.by }))
  return createSchedule({
    kind: 'schedule',
    title: name,
    road: { dir: '', title: name, steps, card: { name, kind: String(input.kind ?? '').trim().slice(0, 40), url: String(input.url ?? ''), waiting: input.waiting, source: 'chat' } as RoadFollow['card'] },
    cwd: where.cwd,
    runsOn: where.runsOn,
    origin: where.origin ?? {},
  })
}

/** Close a followed matter or a tracked card (no more watching or reminders), or open it again. */
export function closeMatter(id: string, { reopen = false, now = Date.now() }: { reopen?: boolean; now?: number } = {}): { schedule?: Schedule; error?: string } {
  const current = getSchedule(id)
  if (!current?.road) return { error: 'Nothing followed with that id.' }
  const { state: _s, when: _w, nextRunAt: _n, running: _r, ...def } = current
  const { closedAt: _c, ...road } = def.road!
  const next: ScheduleDef = reopen ? { ...def, enabled: true, road } : { ...def, enabled: false, road: { ...road, closedAt: now } }
  writeAtomic(join(scheduleDir(id), 'schedule.json'), JSON.stringify(next, null, 2))
  return { schedule: getSchedule(id)! }
}

// ---------- jobs: the look's own list, one job a line (board "One Golaam", step 2; OpenClaw's standing orders) ----------

/** Your jobs, numbered as they stand: each line of the look's list (heartbeatChecklist), its "- " taken off. */
export function listJobs(): { n: number; text: string }[] {
  return heartbeatChecklist()
    .split(/\r?\n/)
    .map(l => l.replace(/^\s*[-*•]\s*/, '').trim())
    .filter(Boolean)
    .map((text, i) => ({ n: i + 1, text }))
}

function writeJobs(jobs: string[]): void {
  writeAtomic(getHeartbeatChecklistPath(), jobs.length ? `${jobs.map(j => `- ${j}`).join('\n')}\n` : '')
}

/** A job given by talking, in the model's words of it; one line. The starting list stays until you change it. */
export function addJob(text: string): { jobs?: { n: number; text: string }[]; error?: string } {
  const job = String(text ?? '').replace(/\s+/g, ' ').trim().slice(0, 600)
  if (!job) return { error: 'A job needs its words.' }
  const jobs = listJobs().map(j => j.text)
  if (!jobs.includes(job)) writeJobs([...jobs, job])
  return { jobs: listJobs() }
}

/** Change a job's words, by its number in listJobs (Activity › Open's Change). */
export function changeJob(n: number, text: string): { jobs?: { n: number; text: string }[]; error?: string } {
  const job = String(text ?? '').replace(/\s+/g, ' ').trim().slice(0, 600)
  if (!job) return { error: 'A job needs its words.' }
  const jobs = listJobs()
  if (!jobs.some(j => j.n === n)) return { error: 'No such job.' }
  writeJobs(jobs.map(j => (j.n === n ? job : j.text)))
  return { jobs: listJobs() }
}

/** Remove a job by its number in listJobs, or by its exact words. */
export function removeJob(which: number | string): { jobs?: { n: number; text: string }[]; error?: string } {
  const jobs = listJobs()
  const gone = typeof which === 'number' ? jobs.find(j => j.n === which) : jobs.find(j => j.text === String(which).trim())
  if (!gone) return { error: 'No such job. Use action "list" for their numbers.' }
  writeJobs(jobs.filter(j => j.n !== gone.n).map(j => j.text))
  return { jobs: listJobs() }
}

export function deleteSchedule(id: string): boolean {
  if (!getSchedule(id)) return false
  rmSync(scheduleDir(id), { recursive: true, force: true })
  return true
}

/** "Run now": the runner takes it on its next tick, whatever the timetable says. */
export function runScheduleNow(id: string): boolean {
  if (!getSchedule(id)) return false
  writeAtomic(join(scheduleDir(id), 'run-now'), String(Date.now()))
  return true
}

// ---------- the heartbeat ----------

export type HeartbeatSettings = { enabled: boolean; everyMinutes: number; activeHours: { start: string; end: string }; briefing: { enabled: boolean; at: string } }
// Every 3 hours (board "Apply and after", M2a): an invitation can be time-sensitive.
export const HEARTBEAT_DEFAULTS: HeartbeatSettings = { enabled: false, everyMinutes: 180, activeHours: { start: '08:00', end: '22:00' }, briefing: { enabled: true, at: '08:00' } }

export function getHeartbeatChecklistPath(): string {
  return join(getConfigHomeDir(), 'HEARTBEAT.md')
}

/**
 * Your list of what to keep an eye on: HEARTBEAT.md once you have saved one
 * (an empty one too: your choice), else Golaam's starting list (look.ts), so
 * Settings shows exactly what the look judges against.
 */
export function heartbeatChecklist(): string {
  try {
    return readFileSync(getHeartbeatChecklistPath(), 'utf8')
  } catch {
    return STARTING_LIST
  }
}

/** NO_REPLY at the start or end, with at most 300 characters around it, is silence (OpenClaw's rule). */
export function isQuietReply(text: string): boolean {
  const t = text.trim()
  if (t === 'NO_REPLY') return true
  if (!t.startsWith('NO_REPLY') && !t.endsWith('NO_REPLY')) return false
  return t.replace('NO_REPLY', '').trim().length <= 300
}

export function setHeartbeat(settings: Partial<HeartbeatSettings> & { runsOn?: RunsOn; cwd?: string; checklist?: string }): Schedule {
  const current = getSchedule(HEARTBEAT_ID)
  if (settings.checklist !== undefined) writeAtomic(getHeartbeatChecklistPath(), settings.checklist.trim() ? `${settings.checklist.trim()}\n` : '')
  const def: ScheduleDef = {
    id: HEARTBEAT_ID,
    kind: 'heartbeat',
    // Its runs' name in Activity (board "One Golaam", step 1: the heartbeat grown up).
    title: 'Keeping an eye out',
    enabled: settings.enabled ?? current?.enabled ?? HEARTBEAT_DEFAULTS.enabled,
    created: current?.created ?? Date.now(),
    everyMinutes: Math.max(15, settings.everyMinutes ?? current?.everyMinutes ?? HEARTBEAT_DEFAULTS.everyMinutes),
    activeHours: settings.activeHours ?? current?.activeHours ?? HEARTBEAT_DEFAULTS.activeHours,
    briefing: settings.briefing ?? current?.briefing ?? HEARTBEAT_DEFAULTS.briefing,
    onMissed: 'skip',
    cwd: settings.cwd ?? current?.cwd ?? getConfigHomeDir(),
    runsOn: settings.runsOn ?? current?.runsOn ?? {},
    allow: [],
    origin: {},
  }
  mkdirSync(scheduleDir(HEARTBEAT_ID), { recursive: true })
  writeAtomic(join(scheduleDir(HEARTBEAT_ID), 'schedule.json'), JSON.stringify(def, null, 2))
  if (!current) writeState(HEARTBEAT_ID, { runs: [] })
  return getSchedule(HEARTBEAT_ID)!
}

// ---------- the look's cards (look.ts) ----------

const shortDate = (iso: string) => new Date(`${iso}T12:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })

/** A tracked item's news as Tracking shows it: the model's own words (its date shows as the step it added). */
export function newsWords(news: Pick<RoadNews, 'words' | 'status'>): string {
  return (news.words ?? news.status ?? '').trim()
}

/**
 * A card's change on its tracked item's road (M1a: by itself, with Undo), as
 * the model judged it: its words and stage as the item's news, the steps it
 * said this message settles ticked, a date written in the message as a step
 * of its own (reminded the day before and on the day). Only when your mail
 * provider confirmed the sender: a message that only claims to be from them
 * changes nothing. Returns what Undo needs, or null when nothing changed.
 */
function applyLookChange(card: LookCard, now: number): { changed: string; undo: LookUndo } | null {
  const s = card.change && card.tracked && card.quote && card.mail?.confirmed ? getSchedule(card.tracked.id) : null
  if (!s?.road?.card) return null
  const { state: _s, when: _w, nextRunAt: _n, running: _r, ...def } = s
  const road = def.road!
  const { words, stage, settles, date, when } = card.change!
  const ticked = road.steps.filter(st => !st.done && settles.includes(st.n)).map(st => st.n)
  let steps = road.steps.map(st => (ticked.includes(st.n) ? { ...st, done: true } : st))
  let added: number | undefined
  if (date && !steps.some(st => st.look && st.by === date && !st.done)) {
    const what = when || words
    const title = `${what.charAt(0).toUpperCase()}${what.slice(1)}: ${road.card!.name}`
    added = Math.max(0, ...steps.map(st => st.n)) + 1
    steps = [...steps, { n: added, title, text: title, by: date, remind: [1, 0], look: true as const }]
  }
  const news: RoadNews = { words, stage, ...(date ? { date } : {}), ...(date && when ? { when } : {}), quote: card.quote!, from: card.mail?.from ?? '', at: now }
  writeAtomic(join(scheduleDir(s.id), 'schedule.json'), JSON.stringify({ ...def, road: { ...road, steps, news } }, null, 2))
  return { changed: `${road.card!.name} → ${newsWords(news)}`, undo: { schedule: s.id, news: road.news ?? null, ticked, ...(added ? { added } : {}), at: now } }
}

/** One card of the look as a notice ("Golaam noticed"), its change applied first. */
function addLookNotice(card: LookCard, taskId: string, now: number): void {
  const applied = applyLookChange(card, now)
  const source = card.mail ? `${card.mail.name || card.mail.from}, ${card.mail.date.slice(0, 10)}` : ''
  const unconfirmed = card.change && !applied && card.mail && !card.mail.confirmed
  const detail = [card.quote ? `“${card.quote}”${source ? ` · ${source}` : ''}` : '', applied ? `Tracking: ${applied.changed}` : unconfirmed ? 'Not confirmed by your mail provider: Tracking not changed' : ''].filter(Boolean).join('\n')
  addNotice({
    kind: 'heartbeat',
    title: card.title,
    detail: detail || card.title,
    scheduleId: HEARTBEAT_ID,
    taskId,
    look: {
      ...(card.quote ? { quote: card.quote } : {}),
      ...(card.mail ? { mail: { from: card.mail.from, name: card.mail.name, subject: card.mail.subject, date: card.mail.date, ...(card.mail.link ? { link: card.mail.link } : {}) } } : {}),
      ...(card.next ? { next: card.next, button: card.button } : {}),
      ...(applied ? { changed: applied.changed, undo: applied.undo } : {}),
      // A change the model saw, not made: the sender was not confirmed by your mail provider.
      ...(card.change && !applied && card.mail && !card.mail.confirmed ? { unconfirmed: true } : {}),
      ...(card.mail ? { confirmed: card.mail.confirmed } : {}),
    },
  })
}

/** Titles the look told lately, so it never tells them twice (look.ts). */
export function lookTold(now = Date.now()): string[] {
  return listNotices({ now }).filter(n => n.kind === 'heartbeat' && n.look && now - n.at < TOLD_DAYS * 86_400_000).map(n => n.title)
}

/**
 * Undo a look card's change: its tracked card's news as it was, the steps it ticked unticked,
 * the step it added removed. Not when a later message changed the same card since.
 */
export function undoLook(noticeId: string): { ok: true } | { error: string } {
  const n = getNotice(noticeId)
  const undo = n?.look?.undo
  if (!n || !undo) return { error: 'There is nothing to undo.' }
  if (n.look!.undone) return { ok: true }
  const s = getSchedule(undo.schedule)
  if (s?.road) {
    if (s.road.news && s.road.news.at !== undo.at) return { error: 'A later message changed it since. Change it in Tracking.' }
    const { state: _s, when: _w, nextRunAt: _n, running: _r, ...def } = s
    const steps = def.road!.steps.filter(st => st.n !== undo.added).map(st => (undo.ticked.includes(st.n) ? { ...st, done: false } : st))
    const { news: _news, ...road } = def.road!
    const before = undo.news as RoadNews | null
    writeAtomic(join(scheduleDir(s.id), 'schedule.json'), JSON.stringify({ ...def, road: { ...road, steps, ...(before ? { news: before } : {}) } }, null, 2))
  }
  markLookUndone(noticeId)
  return { ok: true }
}

// ---------- watching a page ----------

export type PageText = { text: string } | { error: string }
export type Fetcher = (url: string) => Promise<PageText>

/**
 * A page's text, every word of it: a plain request first (quick, free), Reach's
 * outside reader when the page refuses it; a page that is simply short is what
 * the plain request saw. The shared page reader's watch way (../web/readPage.ts,
 * keepAll), the same steps this file once held itself.
 */
export const fetchPageText: Fetcher = async url => {
  const page = await readPage(url, { keepAll: true, signal: AbortSignal.timeout(80_000) })
  return 'text' in page ? { text: page.text.replace(/\s+/g, ' ').trim() } : { error: page.error }
}

/** Prices in the text, as numbers: $1,089.99, USD 949, 1.089,00 €. */
export function pricesIn(text: string): number[] {
  const found: number[] = []
  const re = /(?:[$€£]|USD|CAD|EUR|GBP|BDT|৳|Tk)\s?(\d{1,3}(?:[,.]\d{3})+(?:[.,]\d{2})?|\d+(?:[.,]\d{2})?)|(\d{1,3}(?:[,.]\d{3})+(?:[.,]\d{2})?|\d+(?:[.,]\d{2})?)\s?(?:[$€£]|USD|CAD|EUR|GBP|BDT|৳|Tk)/g
  for (const m of text.matchAll(re)) {
    let raw = (m[1] ?? m[2] ?? '').replace(/\s/g, '')
    // "1.089,00" (comma decimals) vs "1,089.00": the last separator with two digits after it is the decimal point.
    const dec = /[.,](\d{2})$/.exec(raw)
    raw = dec ? `${raw.slice(0, -3).replace(/[.,]/g, '')}.${dec[1]}` : raw.replace(/[.,]/g, '')
    const n = Number(raw)
    if (Number.isFinite(n) && n > 0) found.push(n)
  }
  return found
}

/** One look at a watched page. Returns what to tell the user, if anything. */
export async function checkWatch(def: ScheduleDef, state: ScheduleState, fetcher: Fetcher = fetchPageText, now = Date.now()): Promise<{ state: ScheduleState; notice?: { title: string; detail: string } }> {
  const page = await fetcher(def.url!)
  const before = state.watch ?? {}
  if ('error' in page) {
    return { state: { ...state, watch: { ...before, lastCheckedAt: now, error: page.error } } }
  }
  const text = page.text
  const hash = createHash('sha256').update(text).digest('hex')
  let matched = false
  let found = ''
  if (def.condition === 'change') {
    matched = Boolean(before.lastHash && before.lastHash !== hash)
  } else if (def.condition === 'contains') {
    matched = text.toLowerCase().includes((def.value ?? '').toLowerCase())
  } else {
    const limit = Number(def.value)
    const below = pricesIn(text).filter(p => p < limit)
    matched = below.length > 0
    if (matched) found = String(Math.min(...below))
  }
  // Speak when it becomes true, not on every look while it stays true (a change always speaks).
  const speak = matched && (def.condition === 'change' || !before.matched)
  const next: ScheduleState = { ...state, watch: { lastHash: hash, matched, lastValue: text.slice(0, 1000), lastCheckedAt: now } }
  if (!speak) return { state: next }
  const host = new URL(def.url!).hostname.replace(/^www\./, '')
  const title = def.condition === 'change' ? `${def.title}: the page changed`
    : def.condition === 'contains' ? `${def.title}: "${def.value}" is on the page`
      : `${def.title}: ${found} (under ${def.value})`
  return { state: next, notice: { title, detail: `${host} · ${def.url}` } }
}

// ---------- the tick ----------

function schedulePrompt(def: ScheduleDef): string {
  return `${def.prompt}\n\n(This runs on a schedule, ${describeWhen(def).toLowerCase()}; nobody asked for it in a chat just now. Start your closing summary with one line saying what you found or did.)`
}

function firstLine(text: string | undefined): string {
  return (text ?? '').trim().split(/\r?\n/).find(l => l.trim())?.replace(/^[#*\s]+/, '').slice(0, 200) ?? ''
}

function remember(state: ScheduleState, run: ScheduleRun): ScheduleState {
  return { ...state, runs: [{ ...run, at: Math.round(run.at) }, ...state.runs].slice(0, KEEP_RUNS) }
}

function today(now: number): string {
  const d = new Date(now)
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`
}

const minutesOfDay = (now: number) => { const d = new Date(now); return d.getHours() * 60 + d.getMinutes() }
const isoDay = (now: number) => { const d = new Date(now); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` }

/**
 * The facts a daily briefing is written from (the words are Golaam's, at its
 * desk): dated steps still to do in the next two weeks, the people you are
 * waiting on, what came in since yesterday. None: no briefing that day.
 */
export function briefingItems(schedules: Schedule[], now = Date.now()): string[] {
  const todayIso = isoDay(now)
  const soon = isoDay(now + 14 * 86_400_000)
  const days = (iso: string) => Math.round((new Date(`${iso}T12:00:00`).getTime() - new Date(`${todayIso}T12:00:00`).getTime()) / 86_400_000)
  const items: string[] = []
  for (const s of schedules) {
    const r = s.road
    if (!r || !s.enabled) continue
    const name = r.card?.name ?? r.title
    for (const st of r.steps) {
      if (st.done || !st.by || st.by < todayIso || st.by > soon) continue
      const d = days(st.by)
      items.push(`${name}: ${st.text || st.title}, ${st.by} (${d === 0 ? 'today' : d === 1 ? 'tomorrow' : `in ${d} days`})`)
    }
    if (r.card?.kind === 'person' && r.steps.some(st => !st.done)) items.push(`Waiting on ${name} since ${isoDay(s.created)}`)
  }
  for (const n of listNotices({ now })) if (n.kind !== 'briefing' && now - n.at < 86_400_000) items.push(`New since yesterday: ${n.title}`)
  return [...new Set(items)].slice(0, 20)
}

export type TickResult = { started: string[]; checked: string[]; noted: string[]; skipped: string[] }

/** An update run of a research schedule: the original's question, against the last report in the chain. */
export type StartResearch = (r: { topic: string; original: string; previous: string }) => { dir?: string; error?: string }
const startUpdate: StartResearch = ({ original, previous }) => {
  const o = readJob(original)
  if (!o?.report) return { error: 'The research it keeps up to date is gone.' }
  const { topic, options } = updateOptions(o, readJob(previous) ?? o)
  return { dir: startResearchJob(topic, options).dir }
}

/**
 * One pass of the runner: take in what finished, then start what is due —
 * at most one task per pass, so a backlog after a wake is paced — and look at
 * the watches whose turn it is.
 */
export async function tick({ now = Date.now(), fetcher = fetchPageText, start, startResearch = startUpdate }: { now?: number; fetcher?: Fetcher; start?: (dir: string) => void; startResearch?: StartResearch } = {}): Promise<TickResult> {
  const result: TickResult = { started: [], checked: [], noted: [], skipped: [] }
  const schedules = listSchedules(now)

  // A research schedule's update that finished (board "After a research is done", A2a):
  // nothing new is quiet, remembered but not told; anything new is a notice, and the
  // next update compares with it.
  for (const s of schedules) {
    const dir = s.state.lastResearchDir
    if (!s.research || !dir) continue
    const job = readJob(dir)
    if (job && job.status === 'running') continue
    let state: ScheduleState = { ...s.state, lastResearchDir: undefined }
    const outcome = readJson<{ nothingNew?: boolean; line?: string }>(join(dir, 'update.json'))
    if (job?.status === 'done' && outcome?.nothingNew) {
      state = remember(state, { at: now, summary: 'Nothing new.', quiet: true })
    } else if (job?.status === 'done') {
      const summary = outcome?.line || 'Updated.'
      state = remember({ ...state, chainDir: dir }, { at: now, summary })
      addNotice({ kind: 'schedule', title: s.title, detail: summary, scheduleId: s.id })
    } else {
      const summary = `${job?.status === 'stopped' ? 'Stopped' : 'Did not finish'}: ${firstLine(job?.error) || 'the update run ended early.'}`
      state = remember(state, { at: now, summary })
      addNotice({ kind: 'schedule', title: s.title, detail: summary, scheduleId: s.id })
    }
    writeState(s.id, state)
    result.noted.push(s.id)
  }

  // What finished since the last pass: into its history, and "New" when it matters.
  for (const s of schedules) {
    const id = s.state.lastTaskId
    if (!id) continue
    const task = getTask(id)
    if (!task || task.status === 'running' || task.status === 'queued') continue
    let state: ScheduleState = { ...s.state, lastTaskId: undefined }
    // "Always allow" answered in one of its runs holds for the runs after it.
    const granted = (readJson<{ dir: string }[]>(join(task.dir, 'allow.json')) ?? []).map(a => a.dir).filter(d => !s.allow.includes(d))
    if (granted.length) {
      const { state: _s, when: _w, nextRunAt: _n, running: _r, ...def } = s
      writeAtomic(join(scheduleDir(s.id), 'schedule.json'), JSON.stringify({ ...def, allow: [...s.allow, ...granted] }, null, 2))
    }
    const looked = s.kind === 'heartbeat' && task.status === 'done' ? readLookResult(task.dir) : null
    if (looked) {
      state.lookError = undefined
      // The look (look.ts): its checked cards, each a notice; a change to Tracking applied, with Undo.
      for (const card of looked.cards) addLookNotice(card, id, now)
      if (looked.mailError) addNotice({ kind: 'heartbeat', title: 'Golaam could not read your mail', detail: `${looked.mailError} Settings › Background › Your mail.`, scheduleId: s.id })
      const told = looked.cards.length + (looked.mailError ? 1 : 0)
      if (!told) {
        const day = today(now)
        state.quiet = { day, count: state.quiet?.day === day ? state.quiet.count + 1 : 1 }
        state = remember(state, { at: task.ended ?? now, summary: 'Nothing needed you.', quiet: true })
        rmSync(task.dir, { recursive: true, force: true })
      } else {
        state = remember(state, { at: task.ended ?? now, taskId: id, summary: looked.cards[0]?.title ?? 'Golaam could not read your mail' })
      }
    } else if (s.kind === 'heartbeat') {
      const quiet = task.status === 'done' && isQuietReply(task.result ?? '')
      if (quiet) {
        const day = today(now)
        state.quiet = { day, count: state.quiet?.day === day ? state.quiet.count + 1 : 1 }
        state = remember(state, { at: task.ended ?? now, summary: 'Nothing needed you.', quiet: true })
        // A quiet check leaves no run behind in Activity: it is counted, not listed.
        rmSync(task.dir, { recursive: true, force: true })
      } else {
        const said = task.status === 'done' ? (task.result ?? '').replace('NO_REPLY', '').trim() : task.error ?? 'The check did not finish.'
        state = remember(state, { at: task.ended ?? now, taskId: id, summary: firstLine(said) })
        // A look that fails as it did last time (a model down, a limit reached) is not said again.
        const again = task.look && task.status !== 'done' && state.lookError === said
        if (task.look && task.status !== 'done') state.lookError = said
        if (!again) addNotice({ kind: 'heartbeat', title: 'Golaam noticed', detail: said, scheduleId: s.id, taskId: id })
      }
    } else {
      const summary = task.status === 'done' ? firstLine(task.result) || 'Done.' : `${task.status === 'stopped' ? 'Stopped' : 'Did not finish'}: ${firstLine(task.error)}`
      state = remember(state, { at: task.ended ?? now, taskId: id, summary })
      addNotice({ kind: 'schedule', title: s.title, detail: summary, scheduleId: s.id, taskId: id })
    }
    writeState(s.id, state)
    result.noted.push(s.id)
  }

  // A closed matter is kept CLOSED_DAYS in Activity › Open, then removed (S2a).
  for (const s of schedules) if (s.road?.closedAt && now - s.road.closedAt > CLOSED_DAYS * 86_400_000) deleteSchedule(s.id)
  const fresh = listSchedules(now)
  // The daily briefing (desk.ts tells it in Golaam's chat): once a day from its time, while the look is on.
  const hb = fresh.find(s => s.id === HEARTBEAT_ID)
  if (hb?.enabled) {
    const brief = hb.briefing ?? HEARTBEAT_DEFAULTS.briefing
    if (brief.enabled && hb.state.briefedDay !== today(now) && minutesOfDay(now) >= minutesOf(brief.at)) {
      const items = briefingItems(fresh, now)
      if (items.length) addNotice({ kind: 'briefing', title: 'Daily briefing', detail: items.join('\n'), scheduleId: HEARTBEAT_ID })
      writeState(HEARTBEAT_ID, { ...readState(HEARTBEAT_ID), briefedDay: today(now) })
      if (items.length) result.noted.push(HEARTBEAT_ID)
    }
  }
  const anyTaskGoing = listTasks(now).some(t => t.status === 'running' || t.status === 'queued')
  let startedOne = false
  const startRun = (s: Schedule, prompt: string, extra: Partial<ScheduleState>, look = false) => {
    const { task, error } = createTask({
      title: s.title,
      prompt,
      ...(look ? { look: true } : {}),
      cwd: s.cwd,
      runsOn: s.runsOn,
      // Its outcome is a notice, not a message dropped into whatever chat set it up days ago.
      // golaam-next: except a bot's routine (runsOn names the bot), whose runs
      // also land in that bot's one chat, as Hermes' Routines do (board 2).
      origin: s.runsOn?.GOLAAM_TASK_BOT && s.origin?.sessionId ? { scheduleId: s.id, sessionId: s.origin.sessionId } : { scheduleId: s.id },
      allow: s.allow,
    }, start)
    if (!task) {
      writeState(s.id, remember({ ...readState(s.id), ...extra }, { at: now, summary: `Could not start: ${error}` }))
      return
    }
    writeState(s.id, { ...readState(s.id), ...extra, lastRunAt: now, lastTaskId: task.id })
    // One time only: it switches itself off once it has run (step 7's U7: a reminder became yearly).
    if (s.once) updateSchedule(s.id, { enabled: false })
    result.started.push(s.id)
    startedOne = true
  }
  // A research schedule's slot: an update run in place of a task.
  const startOne = (s: Schedule, extra: Partial<ScheduleState>) => {
    if (!s.research) return startRun(s, schedulePrompt(s), extra)
    const { dir, error } = startResearch({ topic: s.research.topic, original: s.research.dir, previous: s.state.chainDir ?? s.research.dir })
    if (!dir) {
      writeState(s.id, remember({ ...readState(s.id), ...extra }, { at: now, summary: `Could not start: ${error}` }))
      return
    }
    writeState(s.id, { ...readState(s.id), ...extra, lastRunAt: now, lastResearchDir: dir })
    if (s.once) updateSchedule(s.id, { enabled: false })
    result.started.push(s.id)
    startedOne = true
  }

  // The heartbeat last: it defers to anything else due.
  for (const s of [...fresh].sort((a, b) => Number(a.kind === 'heartbeat') - Number(b.kind === 'heartbeat'))) {
    const runNow = existsSync(join(scheduleDir(s.id), 'run-now'))
    // A road followed: its reminders, no run (board "Applications", 3.1, step 2d).
    if (s.road) {
      if (runNow) rmSync(join(scheduleDir(s.id), 'run-now'), { force: true })
      if (s.enabled) {
        const before = listNotices().length
        const state = remindRoad(s, now)
        writeState(s.id, state)
        if (listNotices().length > before) result.noted.push(s.id)
      }
      continue
    }
    if (!s.enabled && !runNow) continue
    if (s.kind === 'watch') {
      const due = runNow || !s.state.watch?.lastCheckedAt || now - s.state.watch.lastCheckedAt >= (s.everyMinutes ?? 30) * 60_000
      if (!due) continue
      if (runNow) rmSync(join(scheduleDir(s.id), 'run-now'), { force: true })
      const looked = await checkWatch(s, readState(s.id), fetcher, now)
      writeState(s.id, looked.state)
      if (looked.notice) addNotice({ kind: 'watch', ...looked.notice, scheduleId: s.id })
      result.checked.push(s.id)
      continue
    }
    if (startedOne) continue
    if (s.running) {
      // Its last run is still going: this slot is not doubled.
      if (s.kind === 'schedule' && s.cron) {
        const { latestDue } = cronSlots(s.cron, s.state.lastSlot ?? s.created, now)
        if (latestDue) {
          writeState(s.id, remember({ ...readState(s.id), lastSlot: latestDue }, { at: now, summary: 'Skipped: the last run was still going.' }))
          result.skipped.push(s.id)
        }
      }
      continue
    }
    if (s.kind === 'heartbeat') {
      const due = runNow || now - (s.state.lastRunAt ?? 0) >= (s.everyMinutes ?? 60) * 60_000
      // Never outside its hours, and never on top of other work (OpenClaw defers while busy).
      if (!due || !withinActiveHours(s.activeHours, now) || (anyTaskGoing && !runNow)) continue
      if (runNow) rmSync(join(scheduleDir(s.id), 'run-now'), { force: true })
      // The look (look.ts): its worker reads your list, your mail and what you track itself.
      startRun(s, 'Golaam keeps an eye out: what is new in your mail, what you track and your own list.', {}, true)
      continue
    }
    // A schedule.
    if (runNow) {
      rmSync(join(scheduleDir(s.id), 'run-now'), { force: true })
      startOne(s, {})
      continue
    }
    const { latestDue } = cronSlots(s.cron!, s.state.lastSlot ?? s.created, now)
    if (!latestDue) continue
    if (now - latestDue > GRACE_MS && s.onMissed === 'skip') {
      writeState(s.id, remember({ ...readState(s.id), lastSlot: latestDue }, { at: now, summary: 'Missed while the computer was off; skipped.' }))
      result.skipped.push(s.id)
      continue
    }
    // Once, for the latest slot, however many were missed.
    startOne(s, { lastSlot: latestDue })
  }
  return result
}
