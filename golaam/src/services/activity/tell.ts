/**
 * What Golaam tells you, away from the page: ONE road for every channel that delivers it (decision 0003,
 * point 3). The phone (telegram.ts deliver) was the only one; the Golaam app's notifications read the same.
 * Three things, as the phone always sent them:
 *   - a review waiting for your yes (One last look); a phone chat's own always, the rest when wanted;
 *   - what a watch, the heartbeat or a schedule noticed, not yet seen;
 *   - work handed off from a chat that ended (a schedule's already spoke as a notice; a phone chat's
 *     answer is its own message).
 * Each channel keeps its own record of what it told (`told`); only what came after it started (`since`).
 */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'fs'
import { join } from 'path'
import { getConfigHomeDir } from '../../../engines/home.ts'
import { listNotices, type Notice } from './notices.js'
import { listTasks, type Review, type Task } from './tasks.js'

export type Tell =
  | { kind: 'review'; id: string; task: Task; review: Review }
  | { kind: 'notice'; id: string; notice: Notice }
  | { kind: 'finished'; id: string; task: Task }

export type TellKinds = { needsYou: boolean; new: boolean; finished: boolean }
export type Told = { reviews(id: string): boolean; notices(id: string): boolean; tasks(id: string): boolean }

const ENDED = new Set(['done', 'failed', 'stopped', 'interrupted'])

/**
 * What to tell, oldest first within each kind (reviews, then notices, then finished work), and which
 * reviews still wait (a channel that showed one answered elsewhere can say so).
 */
export function whatToTell({
  since,
  told,
  kinds = { needsYou: true, new: true, finished: true },
  now = Date.now(),
  tasks = listTasks(now),
  notices,
}: {
  since: number
  told: Told
  kinds?: TellKinds
  now?: number
  tasks?: Task[]
  notices?: Notice[]
}): { tell: Tell[]; waiting: Set<string> } {
  const tell: Tell[] = []
  const waiting = new Set<string>()
  for (const task of tasks) {
    for (const review of task.reviews) {
      waiting.add(review.id)
      if (told.reviews(review.id) || review.created < since) continue
      if (!kinds.needsYou && !task.conversation) continue
      tell.push({ kind: 'review', id: review.id, task, review })
    }
  }
  if (kinds.new) {
    for (const notice of (notices ?? listNotices({ now, unseenOnly: true })).slice().reverse()) {
      if (notice.at >= since && !told.notices(notice.id)) tell.push({ kind: 'notice', id: notice.id, notice })
    }
  }
  if (kinds.finished) {
    for (const task of tasks) {
      if (!task.ended || task.ended < since || task.conversation || task.origin.scheduleId || told.tasks(task.id)) continue
      if (ENDED.has(task.status)) tell.push({ kind: 'finished', id: task.id, task })
    }
  }
  return { tell, waiting }
}

// ---------- a channel's own record of what it told (the phone keeps its own in telegram/runtime.json) ----------

/** The channels that ask Golaam's server what to tell: the Golaam app's notifications. */
export const CHANNELS = ['app'] as const
export type Channel = (typeof CHANNELS)[number]
type ToldRecord = { since: number; reviews: string[]; notices: string[]; tasks: string[] }
const KEEP = 500

const recordPath = (channel: Channel) => join(getConfigHomeDir(), 'activity', 'told', `${channel}.json`)

function readRecord(channel: Channel): ToldRecord | undefined {
  try {
    const r = JSON.parse(readFileSync(recordPath(channel), 'utf8')) as Partial<ToldRecord>
    if (typeof r.since !== 'number') return undefined
    return { since: r.since, reviews: r.reviews ?? [], notices: r.notices ?? [], tasks: r.tasks ?? [] }
  } catch {
    return undefined
  }
}

function writeRecord(channel: Channel, record: ToldRecord): void {
  const path = recordPath(channel)
  mkdirSync(join(path, '..'), { recursive: true })
  const trim = (ids: string[]) => ids.slice(-KEEP)
  const tmp = `${path}.${process.pid}.tmp`
  writeFileSync(tmp, JSON.stringify({ ...record, reviews: trim(record.reviews), notices: trim(record.notices), tasks: trim(record.tasks) }, null, 2), 'utf8')
  renameSync(tmp, path)
}

/**
 * What this channel has not told yet. The first time it asks, it starts from now: what came before was
 * Golaam's chat's and the page's to show, never a flood of old notifications.
 */
export function untold(channel: Channel, now = Date.now(), lists: { tasks?: Task[]; notices?: Notice[] } = {}): Tell[] {
  let record = readRecord(channel)
  if (!record) {
    record = { since: now, reviews: [], notices: [], tasks: [] }
    writeRecord(channel, record)
  }
  const told = record
  return whatToTell({
    since: told.since,
    now,
    ...lists,
    told: { reviews: id => told.reviews.includes(id), notices: id => told.notices.includes(id), tasks: id => told.tasks.includes(id) },
  }).tell
}

/** The channel told these (or the person saw them already): never again. */
export function markTold(channel: Channel, items: { kind: Tell['kind']; id: string }[], now = Date.now()): void {
  const record = readRecord(channel) ?? { since: now, reviews: [], notices: [], tasks: [] }
  for (const { kind, id } of items) {
    const list = kind === 'review' ? record.reviews : kind === 'notice' ? record.notices : record.tasks
    if (!list.includes(id)) list.push(id)
  }
  writeRecord(channel, record)
}
