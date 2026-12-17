// ─────────────────────────────────────────────────────────────────────────────
// The Delegate and Schedule tools' work, apart from the tools
// ─────────────────────────────────────────────────────────────────────────────
// The old Golaam's tools (its src/tools/DelegateTool and ScheduleTool: their
// descriptions, rules and messages, its own work) on golaam-next: OpenCode
// offers them through golaam/plugins/background.mjs, which calls these with
// the chat's folder, the chat's own provider and model (web-ui/routes/
// last-model.mjs) and the chat's OpenCode session (so the chat is told when
// the work ends, web-ui/routes/reports.mjs).
//
// Neither needs a permission of its own: starting work decides nothing, and
// every run asks, as a review, before anything that would need permission.
// ─────────────────────────────────────────────────────────────────────────────
import { createTask, type RunsOn, type TaskJob } from './tasks.ts'
import { addJob, closeMatter, createSchedule, deleteSchedule, getSchedule, HEARTBEAT_ID, listJobs, listSchedules, removeJob, trackMatter, type Schedule } from './schedules.ts'

export const DELEGATE_DESCRIPTION = `Hand a long task to the background, so this chat stays free. The user sees it in Activity (Golaam-Web's status bar) and is asked there before anything that needs permission. You are told when it ends.

- Use it when the user asks for something with many steps or a long wait (research across many pages, drafting several documents, going through many files) that they do not need to watch. Not for something quick: just do that.
- It runs in this chat's folder, on this model, as a separate conversation: it does not see this one. Write instructions that stand alone: the goal, what to use, where to put results.
- title: a few words the user will recognise in Activity.
- After starting it, tell the user it is running in the background and carry on with them.`

export const SCHEDULE_DESCRIPTION = `Set up work that happens later without the user asking again: a task on a timetable, or a web page watched for a change. The user sees these in Activity, under Scheduled.

- action "schedule": a background task that runs on a timetable (e.g. "every weekday at 8, check new job postings"). cron is 5 fields in this computer's local time ("0 8 * * 1-5"). For one time only ("remind me tomorrow at 9"), the cron of that day and time with once: true. instructions must stand alone: each run is a fresh conversation that does not see this one.
- action "watch": a page checked every few minutes, with no model, for look_for "change" (anything on it changes), "contains" (value appears) or "price_below" (a price under value). Tell the user they will get a notice when it happens.
- action "track": follow a matter until it is closed (board "One Golaam", step 2): anything the user wants kept an eye on or is waiting on, of any kind (a dispute, a flight, a tax return, an application, a form). title: what it is, a few words; kind: what kind, a word or two of your own; waiting_on: who or what the user waits on, if anyone; steps: what is still to happen, in order, each with by (YYYY-MM-DD) only for a date the user gave or a page or message states. Golaam's look then watches the user's mail for it, its dated steps are reminded, and Golaam tells the user in its chat when something moves. To also watch a page for it, add a watch; for a page that needs a real browser, a schedule whose instructions check it there. Track what you start for the user that needs following up, too.
- action "close": stop following a matter, by id, when the user says it is done (offer it when it looks done; closing is theirs). action "reopen": follow it again.
- action "job": a lasting job the user gives Golaam, in one line of their meaning ("Your inbox: tell me about money, legal and university mail, and anyone I am waiting on; nothing else"). Golaam's look goes by its jobs every time. A job can never let anything be sent, paid, submitted, signed or deleted without the user's yes. action "unjob": remove one, by its number from list.
- action "list": what is set up, what is followed, and the jobs. action "remove": stop a schedule or watch for good, by id.
- Only when the user asks for something recurring, for something at a set later time (with once: a reminder, a check on a date), to be told when something happens, to have something followed, or gives a lasting job. A one-off job now is Delegate, not this.`

/** The Schedule tool's actions, for both its schemas (golaam/plugins/background.mjs, providers/claude-plan). */
export const SCHEDULE_ACTIONS = ['schedule', 'watch', 'track', 'close', 'reopen', 'job', 'unjob', 'list', 'remove'] as const

/** Its fields' words, the same in both schemas. */
export const SCHEDULE_FIELDS = {
  title: 'schedule, watch, track: a few words the user will recognise',
  cron: 'schedule: 5-field cron, local time',
  once: 'schedule: true for one time only ("remind me tomorrow at 9", "on Friday at 5 check…"): it runs at the next time its cron gives, then switches itself off. Without it a schedule repeats',
  instructions: 'schedule: what each run does; it does not see this conversation',
  if_missed: 'schedule: when the computer was off at the time, run once when it is back (default) or skip',
  url: "watch: the full page address; track: the matter's own page, if it has one",
  look_for: 'watch: change, contains or price_below',
  value: 'watch: the text for contains, the price for price_below',
  every_minutes: 'watch: how often to look, 15 or more (default 30)',
  kind: 'track: what kind of matter, a word or two of your own ("dispute", "flight", "tax return")',
  waiting_on: 'track: who or what the user is waiting on, if anyone',
  steps: 'track: what is still to happen, in order: { text, by? } with by YYYY-MM-DD only for a date the user gave or a page or message states',
  job: 'job: the job, in one line of the user\'s meaning',
  id: 'remove, close, reopen: the id from list; unjob: the job\'s number from list',
} as const

/**
 * Anywhere but inside a background task: a task handing off another would
 * multiply work nobody asked to watch. A Telegram chat's turn runs as a task
 * too, but it is a chat (tasks.ts, conversation).
 */
export function canDelegate(env: NodeJS.ProcessEnv = process.env): boolean {
  return !env.GOLAAM_TASK_DIR || Boolean(env.GOLAAM_TASK_CONVERSATION)
}

export type Where = {
  cwd: string
  runsOn: RunsOn
  origin: TaskJob['origin']
  /** The runner, which fires schedules and watches (runner.ts ensureRunner). */
  startRunner: () => void
  /** How a task's worker starts (tasks.ts startWorker); a test passes its own. */
  start?: (dir: string) => void
}

export type ToolAnswer = { ok: boolean; message: string; taskId?: string; scheduleId?: string }

export function delegateAction(input: { title?: string; instructions?: string }, where: Where): ToolAnswer {
  if (!input.title?.trim() || !input.instructions?.trim()) return { ok: false, message: 'title and instructions are both required.' }
  const { task, error } = createTask({ title: input.title, prompt: input.instructions, cwd: where.cwd, runsOn: where.runsOn, origin: where.origin }, ...(where.start ? [where.start] : []))
  if (!task) return { ok: false, message: `Could not start it: ${error}` }
  const waiting = task.status === 'queued' ? ' It is waiting for another task to finish first.' : ''
  return {
    ok: true,
    taskId: task.id,
    message: `Started in the background: "${task.title}" (task ${task.id}).${waiting} The user can follow it in Activity, and approves there anything that needs permission. You will be told when it ends. Tell them, and carry on.`,
  }
}

export type ScheduleInput = {
  action: (typeof SCHEDULE_ACTIONS)[number]
  kind?: string
  waiting_on?: string
  steps?: { text?: string; by?: string }[]
  job?: string
  title?: string
  cron?: string
  once?: boolean
  instructions?: string
  if_missed?: 'once' | 'skip'
  url?: string
  look_for?: 'change' | 'contains' | 'price_below'
  value?: string
  every_minutes?: number
  id?: string
}

function whenNext(at: number | undefined): string {
  return at ? new Date(at).toLocaleString(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit' }) : 'not scheduled'
}

export function scheduleAction(input: ScheduleInput, where: Where): ToolAnswer {
  if (input.action === 'list') {
    const all = listSchedules().filter((s: Schedule) => s.id !== HEARTBEAT_ID)
    const followed = all.filter(s => s.road)
    const timed = all.filter(s => !s.road)
    const lines = [
      ...(timed.length ? ['Scheduled and watched:', ...timed.map((s: Schedule) => `- ${s.id} · ${s.kind} · "${s.title}" · ${s.when}${s.enabled ? '' : ' · paused'}${s.url ? ` · ${s.url}` : ''}`)] : ['Nothing is scheduled or watched.']),
      ...(followed.length ? ['Followed:', ...followed.map(s => `- ${s.id} · "${s.road!.card?.name ?? s.road!.title}"${s.road!.card?.kind ? ` · ${s.road!.card.kind}` : ''}${s.road!.closedAt ? ' · closed' : ''}${s.road!.news?.words ? ` · ${s.road!.news.words}` : s.road!.card?.waiting ? ` · waiting on ${s.road!.card.waiting}` : ''}`)] : []),
      ...(listJobs().length ? ['Jobs:', ...listJobs().map(j => `- ${j.n}. ${j.text}`)] : []),
    ]
    return { ok: true, message: lines.join('\n') }
  }
  if (input.action === 'track') {
    const { schedule, error } = trackMatter({ name: input.title, kind: input.kind, waiting: input.waiting_on, steps: input.steps, url: input.url }, { cwd: where.cwd, runsOn: where.runsOn, origin: { ...(where.origin.sessionId ? { sessionId: where.origin.sessionId } : {}) } })
    if (!schedule) return { ok: false, message: `Not followed: ${error}` }
    where.startRunner()
    const dated = schedule.road!.steps.filter(st => st.by)
    // "Id s_…": how the chat's card finds what it set up (sections/activity.mjs bindTaskCard), as for a schedule.
    return { ok: true, scheduleId: schedule.id, message: `Following "${schedule.title}". It is in Activity › Open; Golaam's look watches the user's mail for it${dated.length ? `, and reminds them before ${dated.map(st => st.by).join(', ')}` : ''}. Tell the user, in a sentence. Id ${schedule.id}.` }
  }
  if (input.action === 'close' || input.action === 'reopen') {
    const { schedule, error } = input.id ? closeMatter(input.id, { reopen: input.action === 'reopen' }) : { error: 'Which one? Use action "list" for the ids.' }
    if (!schedule) return { ok: false, message: error ?? 'Not found.' }
    if (input.action === 'reopen') where.startRunner()
    return { ok: true, scheduleId: schedule.id, message: input.action === 'close' ? `Closed "${schedule.title}": no longer watched or reminded. It stays under Closed in Activity › Open for 30 days and can be reopened.` : `Following "${schedule.title}" again.` }
  }
  if (input.action === 'job') {
    const { jobs, error } = addJob(input.job ?? '')
    if (!jobs) return { ok: false, message: `Not kept: ${error}` }
    // All the jobs now, so the model can see where the new one overlaps or contradicts another (seen live 2026-10-23:
    // "only money, legal and university mail" beside the starting list's "replies to me"); the user decides.
    return { ok: true, message: `Kept as a job (number ${jobs.find(j => j.text === String(input.job).replace(/\s+/g, ' ').trim())?.n ?? jobs.length}). Golaam's look goes by it every time; it is in Activity › Open and Settings, Background. It can never let anything be sent, paid, submitted or deleted without the user's yes.\nAll the jobs now:\n${jobs.map(j => `${j.n}. ${j.text}`).join('\n')}\nIf the new job means another no longer fits, tell the user and offer to remove it (action "unjob"); do not remove one on your own.` }
  }
  if (input.action === 'unjob') {
    const n = Number(input.id)
    const { jobs, error } = removeJob(Number.isInteger(n) && n > 0 ? n : String(input.id ?? ''))
    return jobs ? { ok: true, message: 'Removed that job.' } : { ok: false, message: error ?? 'No such job.' }
  }
  if (input.action === 'remove') {
    const s = input.id ? getSchedule(input.id) : null
    // A followed matter is closed, not removed, so it can be reopened (S2a).
    if (s?.road?.card?.source === 'chat') return scheduleAction({ ...input, action: 'close' }, where)
    if (!s || s.id === HEARTBEAT_ID) return { ok: false, message: 'No such schedule or watch. Use action "list" for the ids. (The heartbeat is turned off in Settings.)' }
    deleteSchedule(s.id)
    return { ok: true, message: `Removed "${s.title}". It will not run again.` }
  }
  if (!input.title?.trim()) return { ok: false, message: 'title is required.' }
  const { schedule, error } = createSchedule({
    kind: input.action,
    title: input.title,
    prompt: input.instructions,
    cron: input.cron,
    once: input.once === true,
    onMissed: input.if_missed,
    url: input.url,
    condition: input.look_for,
    value: input.value,
    everyMinutes: input.every_minutes,
    cwd: where.cwd,
    runsOn: where.runsOn,
    origin: { ...(where.origin.sessionId ? { sessionId: where.origin.sessionId } : {}) },
  })
  if (!schedule) return { ok: false, message: `Not set up: ${error}` }
  where.startRunner()
  const message = schedule.kind === 'watch'
    ? `Watching ${schedule.url} (${schedule.when.toLowerCase()}). The user gets a notice in Activity when it ${schedule.condition === 'change' ? 'changes' : schedule.condition === 'contains' ? `shows "${schedule.value}"` : `shows a price under ${schedule.value}`}. Id ${schedule.id}.`
    : `Scheduled "${schedule.title}": ${schedule.when}, first run ${whenNext(schedule.nextRunAt)}. Each run is a background task in Activity; its result appears there as a notice. Id ${schedule.id}.`
  return { ok: true, scheduleId: schedule.id, message: `${message} It runs while Golaam is open, unless the user chose "With the computer" in Settings, Background.` }
}

/**
 * One of the two tools by name, for a caller outside OpenCode (Claude on the
 * plan: web-ui/activity-cli.mjs `tool`, or a task's worker). `root` is
 * golaam-next's golaam/ folder, where the runner starts from.
 */
export async function runTool(
  body: { name?: string; args?: Record<string, unknown>; where?: { cwd?: string; runsOn?: RunsOn; origin?: TaskJob['origin'] } },
  root: string,
): Promise<ToolAnswer> {
  if (!canDelegate()) return { ok: false, message: 'A background task cannot hand off work or set up schedules.' }
  const where: Where = {
    cwd: String(body.where?.cwd ?? ''),
    runsOn: body.where?.runsOn ?? {},
    origin: body.where?.origin ?? {},
    startRunner: () => {
      void import('./runner.ts').then(m => m.ensureRunner(root)).catch(() => {})
    },
  }
  if (!where.cwd) return { ok: false, message: 'No folder to work in.' }
  if (body.name === 'Delegate') return delegateAction(body.args ?? {}, where)
  if (body.name === 'Schedule') return scheduleAction((body.args ?? {}) as ScheduleInput, where)
  return { ok: false, message: `No tool named ${body.name}.` }
}
