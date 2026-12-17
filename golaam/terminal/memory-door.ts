// ─────────────────────────────────────────────────────────────────────────────
// /memory in the Next terminal (board 6): what Golaam remembers, from the same
// store as the Next page's Settings › Memory (routes/memory.mjs). The list's
// rows only; golaam-terminal.tsx shows them and does what they say.
// As on the page: a fact can be changed or forgotten, a project note or a skill forgotten;
// the instructions (many lines) are written on the page (ctrl+o).
// ─────────────────────────────────────────────────────────────────────────────
import type { Workspace } from "./page"

export type Fact = { text: string; from?: string; on?: string }
export type Note = Fact & { line: string }
/** A way of doing a kind of task, kept from a chat (board 5.4). */
export type Skill = { name: string; title: string; when: string; text: string; from?: string; on?: string }
export type MemoryList = { about: { facts: Fact[] }; ways?: { skills: Skill[] }; work: { notes: Note[] } }

export type MemoryRow =
  | { kind: "fact"; text: string }
  | { kind: "note"; text: string; line: string }
  | { kind: "skill"; name: string; text: string }
  | { kind: "newFact" }
  | { kind: "newNote" }
  | { kind: "addWorkspace" }

export type Option = { title: string; value: MemoryRow; description?: string; category?: string }

/** "2026-10-05" seen on 2026-10-07: "2 days ago" (then weeks, then months), as board 6 shows a fact's day. */
export function ago(day: string | undefined, now = new Date()) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day ?? "")
  if (!m) return ""
  const then = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]))
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  const days = Math.round((today.getTime() - then.getTime()) / 86_400_000)
  if (days <= 0) return "today"
  if (days === 1) return "yesterday"
  if (days < 14) return `${days} days ago`
  if (days < 60) return `${Math.floor(days / 7)} weeks ago`
  return `${Math.floor(days / 30)} months ago`
}

/** A row's day after a dot, as board 6 shows it ("· 2 days ago"), so it never reads as part of the fact. */
const when = (day: string | undefined, now: Date) => (ago(day, now) ? `· ${ago(day, now)}` : undefined)

/** The rows: about you, how you like things done (board 5.4), then this project (or a way to make this folder one). */
export function memoryOptions(list: MemoryList, workspace: Workspace | undefined, folderName: string, now = new Date()): Option[] {
  const about = "About you"
  const here = `This project · ${workspace?.name ?? folderName}`
  const rows: Option[] = [
    ...list.about.facts.map((f) => ({ title: f.text, value: { kind: "fact" as const, text: f.text }, description: when(f.on, now), category: about })),
    { title: "+ Remember something about you…", value: { kind: "newFact" }, category: about },
    // Kept from chats only, on the user's yes; changed on the page (its words are several lines), forgotten here.
    ...(list.ways?.skills ?? []).map((s) => ({ title: s.title, value: { kind: "skill" as const, name: s.name, text: s.title }, description: [s.when, ago(s.on, now)].filter(Boolean).join(" · "), category: "How you like things done" })),
  ]
  if (workspace) {
    rows.push(
      ...list.work.notes.map((f) => ({ title: f.text, value: { kind: "note" as const, text: f.text, line: f.line }, description: when(f.on, now), category: here })),
      { title: "+ A note for this project…", value: { kind: "newNote" }, category: here },
    )
  } else {
    rows.push({ title: "+ Make this folder a project, to keep notes for it", value: { kind: "addWorkspace" }, category: here })
  }
  return rows
}

/** What the page's memory route is sent for a change; undefined when the row has nothing to change. */
export function memoryChange(row: MemoryRow, action: "change" | "forget" | "new", text = ""): Record<string, string> | undefined {
  if (action === "forget") {
    if (row.kind === "fact") return { op: "forget", fact: row.text }
    if (row.kind === "note") return { op: "forgetNote", line: row.line }
    if (row.kind === "skill") return { op: "forgetSkill", name: row.name }
    return undefined
  }
  if (!text.trim()) return undefined
  if (action === "change" && row.kind === "fact") return text.trim() === row.text ? undefined : { op: "edit", fact: row.text, text: text.trim() }
  if (action === "new" && row.kind === "newFact") return { op: "remember", text: text.trim() }
  if (action === "new" && row.kind === "newNote") return { op: "rememberNote", text: text.trim() }
  return undefined
}

/** The store's own words after a change: refused ("Not saved: …") or done. */
export function changeResult(answer: { change?: { ok?: boolean; message?: string } | null }) {
  const c = answer.change
  return { ok: c?.ok !== false, message: c?.message || (c?.ok === false ? "Not saved." : "Saved.") }
}
