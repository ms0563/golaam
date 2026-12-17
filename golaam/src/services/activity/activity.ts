/**
 * Activity: everything Golaam is doing, or did, away from the chat, in one list.
 *
 * Not a new kind of work. Golaam already runs long work as a folder that
 * nothing owns: Studio's renders (render.py, read by renderJobs.mjs), Research
 * (researchJob.ts), and
 * now tasks a chat hands off (tasks.ts). Each keeps its own folder and its own
 * page; this reads them into one shape, so the terminal (/activity) and
 * Golaam-Web (the status-bar pill, its card, the Activity page) show every run
 * the same way, and neither keeps a copy of what a run is.
 *
 * Only tasks can need you: a Research run and a render ask nothing once started.
 *
 * A chat from the phone (Telegram) is one row, not one per message: its turns
 * run as tasks (tasks.ts, `conversation`) and are grouped by chat here. /new on
 * the phone starts a new chat, so a new row.
 */
import { statSync } from 'fs'
import { basename, dirname, join } from 'path'
import { listRenders } from '../../skills/bundled/studio/renderJobs.mjs'
import { listResearchJobs, steerJob, type ResearchJob, type ResearchLive } from '../../commands/research/researchJob.js'
import type { Steering } from '../../commands/research/ResearchOrchestrator.js'
import { findTranscript } from '../../utils/transcriptView.js'
import { forgetTasks, listTasks, reviewWords, stopTask, taskFiles, type Decision, type Review, type Task, type TaskProgress } from './tasks.js'
import { readTrail, type TrailRow } from './trail.js'

export type ActivityKind = 'task' | 'research' | 'render' | 'chat'
export type ActivityStatus = 'queued' | 'working' | 'needs_you' | 'done' | 'failed' | 'stopped' | 'interrupted'

export type ActivityItem = {
  kind: ActivityKind
  id: string
  title: string
  status: ActivityStatus
  /** "step 3 of 5" from a task's to-do list; a Research run's stage in words. */
  progress?: TaskProgress
  stage?: string
  /** How far a render is, when its length is known. */
  percent?: number
  started?: number
  ended?: number
  /** A task's closing summary; where a Research run's report is. */
  result?: string
  resultFile?: string
  error?: string
  /** Where a task works. */
  cwd?: string
  /** A task's chat, so the page can put its card back where it came from. */
  origin?: Task['origin']
  /**
   * For a chat, each carries the turn (task) it belongs to: that is what answers it. Each carries the
   * task's own words and its answers' names (board 7, tasks.ts reviewWords).
   */
  reviews: (Review & { taskId?: string } & ReturnType<typeof reviewWords>)[]
  /** What was decided on its reviews, and what an "always allow" let through. */
  decisions: (Decision & { taskId?: string })[]
  /** What a run nobody watched changed, and what Undo can do (board 5.1; trail.ts). */
  trail?: TrailRow[]
  canStop: boolean
  /** An interrupted task with a conversation to go back to. */
  canResume: boolean
  /** A chat from the phone (Telegram): one row for all its messages. */
  chatTurn?: boolean
  /** A chat: its turn to stop (the one answering), how many messages, and its conversation. */
  taskId?: string
  messages?: number
  sessionId?: string
  /** The chat it came from was deleted (board 26 B): there is nothing to open, and it can be removed from Activity. */
  chatGone?: boolean
  /** A running Research run's live card (researchJob.ts ResearchLive). */
  live?: ResearchLive
  /** How a running Research run is being steered (researchJob.ts readSteer). */
  steer?: Steering
}

/** A chat from the phone, as one row: all its turns, the one answering now, what it made. */
function fromChat(key: string, turns: Task[]): ActivityItem {
  const sorted = [...turns].sort((a, b) => a.created - b.created)
  const first = sorted[0]!
  const last = sorted.at(-1)!
  const going = sorted.find(t => t.status === 'running' || t.status === 'queued')
  const reviews = sorted.flatMap(t => t.reviews.map(r => ({ ...r, taskId: t.id, ...reviewWords(t, r) })))
  const sessionId = [...sorted].reverse().map(t => taskFiles.sessionOf(t.dir)).find(Boolean)
  return {
    kind: 'chat',
    id: key,
    title: `Telegram · ${first.title.replace(/^Telegram:\s*/, '')}`,
    status: going ? (reviews.length ? 'needs_you' : 'working') : last.status === 'failed' ? 'failed' : 'done',
    progress: going?.progress,
    stage: going?.doing,
    started: first.started ?? first.created,
    ended: going ? undefined : last.ended,
    result: last.result,
    error: last.status === 'failed' ? last.error : undefined,
    cwd: last.cwd,
    origin: { channel: 'telegram', sessionId },
    reviews,
    decisions: sorted.flatMap(t => t.decisions.map(d => ({ ...d, taskId: t.id }))),
    canStop: Boolean(going),
    canResume: false,
    chatTurn: true,
    taskId: going?.id ?? last.id,
    messages: sorted.length,
    sessionId,
  }
}

/** Which phone chat a turn belongs to: its id when it has one, else the conversation it continued. */
const chatKey = (t: Task): string => t.conversation?.thread ?? `c_${(taskFiles.sessionOf(t.dir) ?? t.conversation?.resumeSession ?? t.id).replace(/[^a-z0-9]/gi, '').slice(0, 24)}`

/** The phone's turns, by chat. */
function groupChats(turns: Task[]): ActivityItem[] {
  const chats = new Map<string, Task[]>()
  for (const t of turns) {
    const key = chatKey(t)
    chats.set(key, [...(chats.get(key) ?? []), t])
  }
  return [...chats].map(([key, list]) => fromChat(key, list))
}

function fromTask(task: Task): ActivityItem {
  const status: ActivityStatus = task.status === 'running' ? (task.reviews.length ? 'needs_you' : 'working') : task.status
  return {
    kind: 'task',
    id: task.id,
    title: task.title,
    status,
    progress: task.progress,
    // What it is doing now, in words: the card's live line (board 15).
    stage: task.doing,
    started: task.started ?? task.created,
    ended: task.ended,
    result: task.result,
    error: task.error,
    cwd: task.cwd,
    origin: task.origin,
    reviews: task.reviews.map(r => ({ ...r, ...reviewWords(task, r) })),
    decisions: task.decisions,
    canStop: task.status === 'running' || task.status === 'queued',
    canResume: task.status === 'interrupted',
    ...(task.conversation ? { chatTurn: true } : {}),
    ...trailOf(task),
  }
}

function trailOf(task: Task): { trail?: TrailRow[] } {
  const trail = readTrail(task.dir)
  return trail.length ? { trail } : {}
}

function fromResearch(job: ResearchJob, ended?: number): ActivityItem {
  return {
    kind: 'research',
    id: job.id,
    title: `Research: ${job.topic}`,
    status: job.status === 'running' ? 'working' : job.status,
    stage: job.stage,
    started: job.started,
    ended,
    resultFile: job.report,
    error: job.error,
    // While it runs: its live card (board "Research live card"), the same the Research section shows,
    // and how it is being steered (board "Steer a research run").
    ...(job.live ? { live: job.live } : {}),
    ...(job.steer ? { steer: job.steer } : {}),
    reviews: [],
    decisions: [],
    // Stopped from Activity as a task is (board "Steer a research run"): a note in its folder.
    canStop: job.status === 'running',
    canResume: false,
  }
}

/** One of Studio's render jobs, as renderJobs.mjs reads it. */
type RenderJob = { id: string; dir: string; state: string; output?: string; started?: number; expectedSeconds?: number; renderedSeconds?: number; error?: string }

function fromRender(job: RenderJob): ActivityItem {
  // <work>/<batch>/renders/<id>: the batch is what the user named the video.
  const batch = basename(dirname(dirname(job.dir)))
  const seconds = (n: number) => `${Math.floor(n / 60)}:${String(Math.round(n % 60)).padStart(2, '0')}`
  const status: ActivityStatus = job.state === 'running' || job.state === 'queued' ? 'working' : job.state === 'done' ? 'done' : 'failed'
  const known = status === 'working' && job.expectedSeconds && job.renderedSeconds !== undefined
  return {
    kind: 'render',
    id: job.id,
    title: `Video: ${batch}`,
    status,
    stage: known ? `Rendering, ${seconds(job.renderedSeconds!)} of ${seconds(job.expectedSeconds!)}` : status === 'working' ? 'Rendering' : undefined,
    percent: known ? Math.min(99, Math.round((job.renderedSeconds! / job.expectedSeconds!) * 100)) : undefined,
    // render.py writes seconds (Python's time.time()).
    started: job.started ? (job.started < 1e12 ? job.started * 1000 : job.started) : undefined,
    ended: status === 'working' ? undefined : endedAt(job.dir),
    resultFile: job.output,
    error: job.error,
    reviews: [],
    decisions: [],
    // A render is stopped from Studio, as it always has been.
    canStop: false,
    canResume: false,
  }
}

/** When a finished run last wrote its status: the moment it ended. */
function endedAt(dir: string): number | undefined {
  try {
    return statSync(join(dir, 'status')).mtimeMs
  } catch {
    return undefined
  }
}

/** Every run, newest first. */
export async function listActivity({ now = Date.now(), researchLimit = 20, renderLimit = 20 } = {}): Promise<ActivityItem[]> {
  const renders = await listRenders({ limit: renderLimit }).catch(() => ({ jobs: [] as RenderJob[] }))
  const items = [
    ...(renders.jobs as RenderJob[]).map(fromRender),
    ...listTasks(now).filter(t => !t.conversation).map(fromTask),
    ...groupChats(listTasks(now).filter(t => t.conversation)),
    ...listResearchJobs(researchLimit).map(job => fromResearch(job, job.status === 'done' || job.status === 'failed' ? endedAt(job.dir) : undefined)),
  ]
  // A chat deleted in Chats: its rows stay, marked, with nothing to open (board 26 B).
  // A phone chat only once it has stopped answering: a turn's chat file can lag its first words.
  const gone = new Map<string, boolean>()
  const isGone = (id: string) => {
    if (!gone.has(id)) gone.set(id, !findTranscript(id))
    return gone.get(id)!
  }
  for (const item of items) {
    const id = item.origin?.sessionId
    if (id && (item.kind === 'task' || FINISHED.has(item.status)) && isGone(id)) item.chatGone = true
  }
  // The last 30 days, as the page says; anything still going, however old.
  // Tasks keep this window themselves; Research runs and renders do not.
  const since = now - 30 * 24 * 60 * 60_000
  return items
    .filter(i => !FINISHED.has(i.status) || (i.ended ?? i.started ?? now) >= since)
    .sort((a, b) => (b.started ?? 0) - (a.started ?? 0))
}

const FINISHED = new Set<ActivityStatus>(['done', 'failed', 'stopped', 'interrupted'])

/** Remove from Activity (board 26 B): a phone chat whose chat was deleted, every turn of it. */
export function forgetChat(key: string): { ok: true } | { error: string } {
  const turns = listTasks().filter(t => t.conversation && chatKey(t) === key)
  if (!turns.length) return { error: 'It is no longer in Activity.' }
  const item = fromChat(key, turns)
  if (!FINISHED.has(item.status)) return { error: 'It is still answering.' }
  if (!item.sessionId || findTranscript(item.sessionId)) return { error: 'Its chat is still there. Delete it in Chats first.' }
  forgetTasks(turns.map(t => t.id))
  return { ok: true }
}

/** What the pill and the card show: everything going, and what ended since midnight. */
export function activityToday(items: ActivityItem[], now = Date.now()) {
  const midnight = new Date(now).setHours(0, 0, 0, 0)
  // A quiet chat is not something that finished today: the glance shows it only
  // while it answers or needs you. The page lists it with the rest.
  const shown = items.filter(i => (!FINISHED.has(i.status) || (i.ended ?? i.started ?? 0) >= midnight) && !(i.kind === 'chat' && FINISHED.has(i.status)))
  return {
    items: shown,
    counts: {
      // Every row under Working, one waiting on you included: the count matches the rows (board 15).
      working: shown.filter(i => !FINISHED.has(i.status)).length,
      needsYou: shown.reduce((n, i) => n + i.reviews.length, 0),
    },
  }
}

/**
 * Activity's Stop, for any run it lists (board "Steer a research run"): a
 * task's stop file, or a research run's stop note. One stop for both.
 */
export function stopRun(id: string): boolean {
  return stopTask(id) || steerJob(id, { action: 'stop' }).ok
}
