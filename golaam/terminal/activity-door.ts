// ─────────────────────────────────────────────────────────────────────────────
// /activity (and /tasks) in the Next terminal (board 6): Golaam's background
// work, from the same Activity the Next page shows (routes/activity.mjs). The
// words are the page's own (public/sections/activity.mjs, scheduled.mjs), so
// both screens say the same thing; this file only lays them out as rows, and
// as the page's "One last look" when a task needs you.
// ─────────────────────────────────────────────────────────────────────────────
// @ts-ignore the page's modules are plain JavaScript for the browser
import { DESK_NOTICES, expiryText, noticeDetail, reviewPreview, taskState, workLine } from "../web-ui/public/sections/activity.mjs"
// @ts-ignore
import { shortWhen } from "../web-ui/public/sections/scheduled.mjs"
// @ts-ignore
import { shortPath } from "../web-ui/public/sections/workspace.mjs"
// @ts-ignore
import { liveHead, liveLines } from "../web-ui/public/sections/research-live.mjs"

/** How a running research is being steered (board "Steer a research run"; researchJob.ts readSteer). */
export type Steering = { more: string[]; skip: string[]; write: boolean; stop: boolean; writeAt?: number; outlineAt?: number }

export type Review = {
  id: string
  taskId?: string
  toolName: string
  input: Record<string, unknown>
  title: string
  kind: string
  where: string
  allowDir: string
  why: string
  expires: number
  detail?: string
  picture?: string
  /** Board 7 (activity/tasks.ts reviewWords): the task's own words, whether they are the person's, the answers' names. */
  asked?: string
  yours?: boolean
  yes?: string
  no?: string
}
export type Item = {
  kind: "task" | "research" | "render" | "chat"
  id: string
  title: string
  status: "queued" | "working" | "needs_you" | "done" | "failed" | "stopped" | "interrupted"
  progress?: { done: number; total: number; current?: string }
  stage?: string
  percent?: number
  started?: number
  ended?: number
  result?: string
  resultFile?: string
  error?: string
  cwd?: string
  reviews: Review[]
  canStop: boolean
  canResume: boolean
  taskId?: string
  /** A running Research run's live card (board "Research live card"; the page's research-live.mjs reads it). */
  live?: unknown
  /** How it is being steered (board "Steer a research run"). */
  steer?: Steering
  /** What a run nobody watched changed (board 5.1; src/services/activity/trail.ts). */
  trail?: TrailRow[]
  chatTurn?: boolean
}
/** One change a run made, as /api/activity gives it (src/services/activity/trail.ts TrailRow). */
export type TrailRow = { n: number; kind: string; title: string; where: string; undo: "can" | "done" | "old" | "kept" | "never" }
export type Coming = { id: string; title: string; nextRunAt?: number; every?: string }
/** What Golaam noticed with no chat open (src/services/activity/notices.ts), as /api/activity gives it. */
export type Notice = { id: string; kind: string; title: string; detail: string; at: number; seen: boolean }
/** One row of what Golaam follows (routes/tracking.mjs trackingRows: the page's Tracking and Activity › Open). */
export type OpenRow = { kind: string; name: string; status: string; next?: string; doing?: string; ref?: { type?: string; schedule?: string } }
export type Today = { items: Item[]; counts: { working: number; needsYou: number }; coming: Coming[]; notices?: Notice[]; open?: OpenRow[] }

export type ActivityRow =
  | { kind: "review"; itemId: string; taskId: string; reviewId: string }
  | { kind: "item"; id: string }
  | { kind: "coming"; id: string }
  | { kind: "notice"; id: string; desk: boolean }
  | { kind: "open"; index: number }
  | { kind: "none" }

export type Option = { title: string; value: ActivityRow; description?: string; category?: string }

const FINISHED = new Set(["done", "failed", "stopped", "interrupted"])

/** "4 min" since it started, as board 6 shows a running row. */
export function elapsed(started: number | undefined, now = Date.now()) {
  if (!started) return ""
  const min = Math.floor((now - started) / 60_000)
  if (min < 1) return "just now"
  if (min < 60) return `${min} min`
  return `${Math.floor(min / 60)} h ${min % 60} min`
}

const dot = (...parts: (string | undefined)[]) => {
  const shown = parts.filter(Boolean)
  return shown.length ? `· ${shown.join(" · ")}` : undefined
}

/**
 * The rows, as board 6: New (board "One Golaam", step 1: it never listed notices), Needs you,
 * Working, Finished today, Coming up; each with the page's words. A notice the desk tells
 * (the look, the briefing, reminders, watches) says where: in Golaam's chat.
 */
export function activityOptions(today: Today, now = Date.now()): Option[] {
  const rows: Option[] = []
  const notices = today.notices ?? []
  for (const n of notices) {
    const desk = DESK_NOTICES.has(n.kind)
    rows.push({
      title: `● ${n.title}`,
      value: { kind: "notice", id: n.id, desk },
      description: dot(desk ? "in Golaam's chat" : noticeDetail(n, now), desk ? shortWhen(n.at, now) : undefined),
      category: `New · ${notices.filter((x) => !x.seen).length || notices.length}`,
    })
  }
  const needs = today.items.flatMap((item) => item.reviews.map((review) => ({ item, review })))
  for (const { item, review } of needs)
    rows.push({
      title: `! ${review.title}`,
      value: { kind: "review", itemId: item.id, taskId: review.taskId ?? item.id, reviewId: review.id },
      description: dot(item.title),
      category: `Needs you · ${today.counts.needsYou}`,
    })
  // What Golaam follows until you close it (board "One Golaam", step 2), in the page's words.
  const open = today.open ?? []
  open.forEach((r, index) =>
    rows.push({
      title: `○ ${r.name}`,
      value: { kind: "open", index },
      description: dot(r.status, r.next || undefined),
      category: `Open · ${open.length}`,
    }),
  )
  const working = today.items.filter((i) => !FINISHED.has(i.status))
  for (const item of working) {
    const w = workLine(item)
    rows.push({
      title: `● ${w.title}`,
      value: { kind: "item", id: item.id },
      description: dot(elapsed(item.started, now), w.meta, w.doing),
      category: `Working · ${today.counts.working}`,
    })
  }
  const finished = today.items.filter((i) => FINISHED.has(i.status))
  for (const item of finished) {
    const state = taskState(item)
    rows.push({
      title: `${item.status === "done" ? "√" : item.status === "interrupted" ? "||" : "×"} ${item.title}`,
      value: { kind: "item", id: item.id },
      description: dot(state === "Done" ? undefined : state, shortWhen(item.ended, now)),
      category: `Finished today · ${finished.length}`,
    })
  }
  for (const c of today.coming)
    rows.push(
      c.nextRunAt
        ? { title: `○ ${shortWhen(c.nextRunAt, now)} · ${c.title}`, value: { kind: "coming", id: c.id }, category: "Coming up" }
        : { title: `○ ${c.title}`, value: { kind: "coming", id: c.id }, description: dot(c.every), category: "Coming up" },
    )
  if (!rows.length)
    rows.push({ title: "Nothing in the background right now", value: { kind: "none" }, description: "· tasks, Research and Studio show here" })
  return rows
}

/** What enter on an Open row shows: its rows, in the page's words (its reader's keys: x close, o on the page). */
export function openDetail(row: OpenRow): LiveLine[] {
  return [
    { kind: "heading", text: `${row.kind} · ${row.status}` },
    ...(row.next ? [{ kind: "you", text: `Next: ${row.next}` }] : []),
    ...(row.doing ? [{ kind: "dim", text: `Golaam ${row.doing}` }] : []),
  ]
}

/** Only what Golaam follows can be closed here; Job search's own rows are only shown (its tracker is its own). */
export const openClosable = (row: OpenRow) => Boolean(row.ref?.schedule) && row.ref?.type !== "job"

/** A line the terminal's reader draws ("src-strong"… gives its dot a colour; note is said after it, quieter). */
export type LiveLine = { kind: string; text: string; note?: string }

/**
 * A running Research run, for enter on its row (board "Research live card"): its
 * state, how long, its round; then its live card in the page's words. None for
 * any other run, or a run from before the live card: itemDetail says those.
 */
export function liveDetail(item: Item, now = Date.now()): LiveLine[] | undefined {
  if (item.kind !== "research" || !item.live || FINISHED.has(item.status)) return undefined
  return [{ kind: "text", text: `${taskState(item)} · ${since(item.started, now)} · ${liveHead(item.live)}` }, ...(liveLines(item.live, item.steer) as LiveLine[])]
}

export type SteerKey = { key: string; label: string; action: "more" | "skip" | "write" | "stop" }

/**
 * The live card's keys in the terminal (board "Steer a research run"): the
 * page's four buttons. Asked to write: only stop is left. Stopping: none.
 */
export function liveKeys(item: Item): SteerKey[] {
  if (item.steer?.stop) return []
  const stop: SteerKey = { key: "ctrl+s", label: "ctrl+s stop", action: "stop" }
  // A paper draft writing its sections (board "Paper draft"): write the rest now, until asked.
  const live = item.live as { kind?: string; waiting?: boolean; sections?: unknown[] } | undefined
  if (live?.kind === "paper" && !live.waiting && live.sections?.length) {
    const asked = (item.steer?.writeAt ?? 0) > (item.steer?.outlineAt ?? 0)
    return asked ? [stop] : [{ key: "w", label: "w write the rest now", action: "write" }, stop]
  }
  if (item.steer?.write) return [stop]
  return [
    { key: "a", label: "a also look at", action: "more" },
    { key: "k", label: "k skip a site", action: "skip" },
    { key: "w", label: "w write it now", action: "write" },
    stop,
  ]
}

// ── A paper draft's outline, waiting in /activity (board "Paper draft") ──

export type OutlineView = { title: string; sections: { title: string; covers: string; papers: number[] }[] }

/** A running paper draft whose outline waits for the person. */
export function outlineWaiting(item: Item): boolean {
  const live = item.live as { kind?: string; waiting?: boolean; outline?: unknown } | undefined
  return item.kind === "research" && !FINISHED.has(item.status) && live?.kind === "paper" && Boolean(live.waiting && live.outline)
}

/** The outline as a list: "→ Write it" first, each section, "+ A section". */
export function outlineOptions(outline: OutlineView): { title: string; value: string; description?: string }[] {
  return [
    { title: "→ Write it", value: "write", description: "· sends this outline; it writes section by section" },
    ...outline.sections.map((s, i) => ({ title: `${i + 1} ${s.title}`, value: `s${i}`, ...(s.covers ? { description: s.covers } : {}) })),
    { title: "+ A section", value: "add" },
  ]
}

/** What enter on a section can do: rename it, what it covers, move it up (not the first), remove it (not the last left). */
export function sectionActions(i: number, count: number): { title: string; value: "rename" | "covers" | "up" | "remove" }[] {
  return [
    { title: "Rename", value: "rename" as const },
    { title: "What it covers", value: "covers" as const },
    ...(i > 0 ? [{ title: "Move up", value: "up" as const }] : []),
    ...(count > 1 ? [{ title: "Remove", value: "remove" as const }] : []),
  ]
}

/** "for 4 min", or "just started" (never "for just now"). */
const since = (started: number | undefined, now: number) => (elapsed(started, now) === "just now" ? "just started" : `for ${elapsed(started, now)}`)

/**
 * What a run changed (board 5.1), for enter on its row: the run's details first, then each change
 * with what enter does. Enter undoes one that can be; ctrl+u undoes all (the list types to search,
 * so the board's u and U would type).
 */
export function trailOptions(item: Item, home: string): { title: string; value: number; description: string }[] {
  const rows = item.trail ?? []
  if (!rows.length) return []
  const ICON: Record<string, string> = { "file-new": "+", "file-changed": "✎", "file-removed": "−", memory: "◆", draft: "✉", sent: "✉", command: "$" }
  const STATE: Record<string, string> = { can: "enter undoes it", done: "undone", old: "too old to undo", kept: "kept in Drafts", never: "can't be undone" }
  const where = (r: TrailRow) => (r.kind.startsWith("file-") ? shortPath(r.where, home) : r.where)
  return [
    { title: "The run's details", value: 0, description: "how it ended, where, what it said" },
    ...rows.map((r) => ({ title: `${ICON[r.kind] ?? "·"} ${r.title}`, value: r.n, description: `${where(r)} · ${STATE[r.undo] ?? ""}` })),
  ]
}

/** One run, for enter on its row: what it is doing or how it ended, where, and what it made. */
export function itemDetail(item: Item, home: string, now = Date.now()) {
  const lines = [taskState(item)]
  if (!FINISHED.has(item.status) && item.started) lines[0] += ` · ${since(item.started, now)}`
  if (FINISHED.has(item.status) && item.ended) lines[0] += ` · ${shortWhen(item.ended, now)}`
  if (item.cwd) lines.push(`Where: ${shortPath(item.cwd, home)}`)
  if (item.error) lines.push(`What went wrong: ${item.error}`)
  if (item.result) {
    const result = item.result.trim().split(/\r?\n/)
    lines.push("", ...result.slice(0, 12), ...(result.length > 12 ? [`… ${result.length - 12} more lines on the page (ctrl+o)`] : []))
  }
  if (item.resultFile) lines.push("", `Saved: ${shortPath(item.resultFile, home)}`)
  if (item.canStop) lines.push("", "ctrl+s in the list stops it.")
  if (item.canResume) lines.push("", "ctrl+r in the list picks it up again.")
  return lines.join("\n")
}

export type Answer = { id: "approve" | "always" | "edit" | "page" | "decline"; label: string }
export type LastLook = {
  title: string
  from: string
  fields: { label: string; text: string }[]
  box?: { label: string; text: string }
  answers: Answer[]
  expiry: string
  editable: "content" | "command" | null
  full?: string
}

/** The page's "One last look" for one review: the same fields and the same answers. */
export function lastLook(item: Item, review: Review, home: string, now = Date.now()): LastLook {
  const preview = reviewPreview(review) as { label: string; text: string; editable: "content" | "command" | null; full?: string }
  const onWeb = review.kind === "web" || review.kind === "browser"
  const where = review.where ? (onWeb ? review.where : shortPath(review.where, home)) : item.cwd ? shortPath(item.cwd, home) : ""
  // Board 7: what it is for, as the person's own words only when they are theirs; the AI's reason as its own.
  const fields = [
    ...(review.asked ? [{ label: review.yours ? "You asked" : "The task", text: review.asked }] : []),
    ...(where ? [{ label: "Where", text: where }] : []),
    ...(review.picture ? [{ label: "Picture", text: "of the page, with what it acts on ringed: on the Next page (ctrl+o)" }] : []),
    ...(review.detail ? [{ label: "What it will do", text: review.detail }] : []),
    ...(review.why ? [{ label: "Golaam says why", text: review.why }] : []),
  ]
  // The yes named by what it does (board 7); its place stays answer 1 (the user's choice for the terminal, 2026-11-04).
  const yes = review.yes ?? "Approve"
  const answers: Answer[] = [{ id: "approve", label: yes }]
  if (review.allowDir && (review.kind === "write" || review.kind === "edit"))
    answers.push({ id: "always", label: `${yes}, and always allow this task to save files in ${shortPath(review.allowDir, home)}` })
  if (preview.editable === "command") answers.push({ id: "edit", label: "Edit what it will run, then approve" })
  if (preview.editable === "content") answers.push({ id: "page", label: "Edit it on the Next page →" })
  answers.push({ id: "decline", label: review.no ?? "Don’t proceed" })
  return {
    title: review.title,
    from: `${review.toolName} · from “${item.title}”`,
    fields,
    box: preview.text ? { label: preview.label, text: preview.text } : undefined,
    answers,
    expiry: expiryText(review.expires, now),
    editable: preview.editable,
    full: preview.full,
  }
}

/** What the page's review route is sent for an answer (the page's decide()). */
export function answerBody(answer: Answer["id"], edited?: string) {
  if (answer === "decline") return { decision: "decline", alwaysAllow: false }
  return { decision: "approve", alwaysAllow: answer === "always", ...(answer === "edit" && edited !== undefined ? { command: edited } : {}) }
}
