/**
 * What Golaam found with no chat open: a watch that matched, a heartbeat that
 * had something to say, a scheduled run that finished. The Activity card shows
 * the unseen ones under "New" (board 6); the terminal's /activity lists them;
 * a phone channel (Telegram, later) will deliver them.
 *
 * One small file each in ~/.golaam/activity/notices/, like everything else in
 * Activity: any surface reads them and marks them seen.
 */
import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'fs'
import { join } from 'path'
import { randomBytes } from 'crypto'
import { getConfigHomeDir } from '../../../engines/home.ts'

export type NoticeKind = 'watch' | 'heartbeat' | 'schedule' | 'road' | 'briefing'

export type Notice = {
  id: string
  kind: NoticeKind
  title: string
  detail: string
  at: number
  scheduleId?: string
  taskId?: string
  /** A road's reminder (board "Applications", 3.1, step 2d): which step, for its Done. */
  step?: number
  /** A card from the look (look.ts): its proof, the next step's words for the box, what it changed and how to undo it. */
  look?: LookNotice
  seen: boolean
  /** When it was made, finer than a millisecond: breaks a tie on `at` (oldestFirst). */
  made?: number
}

export type LookNotice = {
  quote?: string
  mail?: { from: string; name: string; subject: string; date: string; link?: string }
  /** The next step, as words put in the box (one look: every chat button does), and its button. */
  next?: string
  button?: string
  /** What changed in Tracking by itself, in words ("DAAD study scholarship → interview · 20 Jan"). */
  changed?: string
  undo?: LookUndo
  undone?: boolean
  /** The sender as your mail provider judged it (imap.ts senderConfirmed); unconfirmed: a change the model saw but Golaam did not make. */
  confirmed?: boolean
  unconfirmed?: boolean
}

/** What Undo puts back on a tracked card's road: its news before, steps the change ticked, the step it added. */
export type LookUndo = { schedule: string; news: unknown; ticked: number[]; added?: number; /** When the change was made: the news it set carries the same time. */ at: number }

/** Seen notices are kept a week, then removed. */
const KEEP_MS = 7 * 24 * 60 * 60_000

export function getNoticesDir(): string {
  return join(getConfigHomeDir(), 'activity', 'notices')
}

const isNoticeId = (id: string) => /^n_[a-z0-9]+_[0-9a-f]{6}$/.test(id)

function write(n: Notice): void {
  mkdirSync(getNoticesDir(), { recursive: true })
  const path = join(getNoticesDir(), `${n.id}.json`)
  const tmp = `${path}.${process.pid}.tmp`
  writeFileSync(tmp, JSON.stringify(n, null, 2), 'utf8')
  renameSync(tmp, path)
}

// L1 (2026-10-31): two notices in the same millisecond tied on `at`, and their order then came from the
// folder listing (a hash order on Linux; ids end in random hex), so the desk could tell them out of order.
// `made` only ever goes up in this process (performance.now is monotonic; equal readings are nudged).
let lastMade = 0
function madeNow(): number {
  const t = performance.timeOrigin + performance.now()
  lastMade = t > lastMade ? t : lastMade + 0.001
  return lastMade
}

/** Oldest first: by `at`, a tie by when each was made, then by id (notices from before `made` existed). */
export function oldestFirst(a: Notice, b: Notice): number {
  return a.at - b.at || (a.made ?? 0) - (b.made ?? 0) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
}

export function addNotice(input: Omit<Notice, 'id' | 'at' | 'seen' | 'made'> & { at?: number }): Notice {
  const notice: Notice = {
    ...input,
    title: input.title.replace(/\s+/g, ' ').trim().slice(0, 160),
    detail: input.detail.trim().slice(0, 2000),
    id: `n_${Date.now().toString(36)}_${randomBytes(3).toString('hex')}`,
    at: input.at ?? Date.now(),
    seen: false,
    made: madeNow(),
  }
  write(notice)
  return notice
}

/** Newest first; seen ones older than a week are removed on the way. */
export function listNotices({ now = Date.now(), unseenOnly = false } = {}): Notice[] {
  let names: string[] = []
  try {
    names = readdirSync(getNoticesDir())
  } catch {
    return []
  }
  const out: Notice[] = []
  for (const name of names) {
    if (!name.endsWith('.json') || !isNoticeId(name.slice(0, -5))) continue
    let n: Notice
    try {
      n = JSON.parse(readFileSync(join(getNoticesDir(), name), 'utf8')) as Notice
    } catch {
      continue
    }
    if (n.seen && now - n.at > KEEP_MS) {
      rmSync(join(getNoticesDir(), name), { force: true })
      continue
    }
    if (unseenOnly && n.seen) continue
    out.push(n)
  }
  return out.sort((a, b) => oldestFirst(b, a))
}

export function getNotice(id: string): Notice | null {
  if (!isNoticeId(id)) return null
  try {
    return JSON.parse(readFileSync(join(getNoticesDir(), `${id}.json`), 'utf8')) as Notice
  } catch {
    return null
  }
}

/** A look card marked undone (Undo), kept so the change it made can be seen to be gone. */
export function markLookUndone(id: string): Notice | null {
  const n = getNotice(id)
  if (!n?.look) return null
  const next = { ...n, look: { ...n.look, undone: true } }
  write(next)
  return next
}

/** Seen: from the card, the page or /activity. All of them when no id is given. */
export function markNoticesSeen(ids?: string[]): number {
  let marked = 0
  for (const n of listNotices({ unseenOnly: true })) {
    if (ids && !ids.includes(n.id)) continue
    write({ ...n, seen: true })
    marked++
  }
  return marked
}
