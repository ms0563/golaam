// ─────────────────────────────────────────────────────────────────────────────
// /research in the Next terminal (board 6, the user's choice (b), 2026-10-08):
// start a background research run and read the finished reports, through the
// Next page's research routes (routes/research.mjs), in its words
// (public/sections/research.mjs). Runs in progress are watched in /activity
// only, so there is one place for work going on and one for reports.
// ─────────────────────────────────────────────────────────────────────────────
// @ts-ignore the page's module is plain JavaScript for the browser
import { shortWhen } from "../web-ui/public/sections/scheduled.mjs"

export type ResearchJob = { id: string; dir: string; topic: string; status: "running" | "done" | "failed" | "stopped"; started?: number; stage?: string; report?: string; error?: string; live?: { waiting?: boolean }; kind?: "review" | "paper"; snippet?: string }

/** Make (board "After a research is done", A1a): the page's shapes; send to my phone only with Telegram connected. */
export function makeOptions(phone: boolean): { title: string; value: string; description?: string }[] {
  return (MAKE_SHAPES as { shape: string; name: string; note: string }[])
    .filter((m) => phone || m.shape !== "phone")
    .map((m) => ({ title: m.name, value: m.shape, description: m.note }))
}

/** Keep me updated (board "After a research is done", A2a): every week, every month, off; the one set said. */
export function updatesOptions(current: string | undefined): { title: string; value: string; description?: string }[] {
  const now = current === "week" || current === "month" ? current : "off"
  return (UPDATE_EVERY as { every: string; name: string; when: string }[]).map((u) => {
    const said = [u.when, u.every === now ? "now" : ""].filter(Boolean).join(" · ")
    return { title: u.name, value: u.every, ...(said ? { description: said } : {}) }
  })
}

/** Save as (board "Save as PDF, Word or Markdown"): the kinds as the page has them. */
export function saveKindOptions(): { title: string; value: "pdf" | "docx" | "md"; description?: string }[] {
  return [
    { title: "PDF", value: "pdf", description: "about 20 s the first time" },
    { title: "Word (.docx)", value: "docx" },
    { title: "Markdown (.md)", value: "md" },
  ]
}
/** The looks, the one used last first and said so. */
export function lookOptions(looks: { id: string; name: string }[], last: string): { title: string; value: string; description?: string }[] {
  const ordered = [...looks.filter((l) => l.id === last), ...looks.filter((l) => l.id !== last)]
  return ordered.map((l) => ({ title: l.name, value: l.id, ...(l.id === last ? { description: "last used" } : {}) }))
}

/** A paper draft started here whose outline waits for the person (board "Paper draft"): said once. */
export function outlineNote(job: ResearchJob, told: Set<string>): string {
  if (job.status !== "running" || !job.live?.waiting || told.has(job.dir)) return ""
  told.add(job.dir)
  return `Outline ready for your OK: ${job.topic}. /activity to read it.`
}
export type ResearchRow = { kind: "new" } | { kind: "job"; dir: string }
export type Option = { title: string; value: ResearchRow; description?: string; category?: string }

/** The rows: start one, then the reports, newest first (the page's "ready" and "failed"). */
// @ts-ignore the page's own words and request (web-ui/public/sections/research.mjs)
import { DEPTHS, STYLE_NAMES, startQuery } from "../web-ui/public/sections/research.mjs"
// @ts-ignore the page's own words for keeping a research up to date
import { MAKE_SHAPES, UPDATE_EVERY } from "../web-ui/public/sections/report-reader.mjs"

/** What it makes (board "Literature review"): a report, or a literature review. */
export type Kind = "report" | "review" | "paper"
export function kindOptions(): { title: string; value: Kind; description: string }[] {
  return [
    { title: "Report", value: "report", description: "web, read through Reach; Quick or Proper" },
    { title: "Literature review", value: "review", description: "academic papers, each checked as real; always Proper" },
    // Board "Paper draft".
    { title: "Paper draft", value: "paper", description: "an outline for your OK, then section by section" },
  ]
}

/** A literature review's references: the five styles, APA first (the page's own names). */
export function styleOptions(): { title: string; value: string }[] {
  return Object.entries(STYLE_NAMES as Record<string, string>).map(([value, title]) => ({ title, value }))
}

/** How deep (board "Research start box"): Quick first, each with its cost. */
export function depthOptions(): { title: string; value: "quick" | "proper"; description: string }[] {
  return [
    { title: DEPTHS.quick.name, value: "quick", description: DEPTHS.quick.cost },
    // What Proper does, in the words that fit the dialog's row (it is opened "large": medium cut it at "reads 16–2").
    { title: DEPTHS.proper.name, value: "proper", description: `${DEPTHS.proper.cost} · 16–24 sources judged · 1,500+ words` },
  ]
}

/** How a run is narrowed (board "Narrow a research"). */
export type Narrow = { lastYear?: boolean; academic?: boolean; place?: string }

/** The page's start request: the depth, their own links and files handed over, how it is narrowed, and a review's kind and style. */
export function startPath(topic: string, depth: "quick" | "proper", more: { links?: string[]; files?: string[]; kind?: Kind; style?: string } & Narrow = {}) {
  return `/api/research/start?${startQuery({ topic, depth, ...more })}`
}

/** "Narrow it?": "Go on" first (enter alone skips the step), then each filter to turn on or off; a literature review's academic stays on. */
export function narrowOptions(n: Narrow, review = false): { title: string; value: "go" | "lastYear" | "academic" | "place"; description?: string }[] {
  const academic = review || n.academic
  const on = [n.lastYear ? "last year" : "", academic ? "academic" : "", n.place ?? ""].filter(Boolean)
  const box = (yes: boolean | undefined) => (yes ? "[✓]" : "[ ]")
  return [
    { title: "→ Go on", value: "go", ...(on.length ? { description: `· ${on.join(", ")}` } : {}) },
    { title: `${box(n.lastYear)} Only the last year`, value: "lastYear" },
    { title: `${box(academic)} Academic sources only`, value: "academic", ...(review ? { description: "· always, for a review" } : {}) },
    { title: `${box(Boolean(n.place))} A language or country`, value: "place", ...(n.place ? { description: `· ${n.place}` } : {}) },
  ]
}

/**
 * What was typed for their own sources (O3a): links and file paths, a space
 * between them; a path with spaces in quotes, as Windows' "Copy as path" gives it.
 */
export function ownTokens(text: string): { links: string[]; paths: string[] } {
  const links: string[] = []
  const paths: string[] = []
  for (const m of String(text).matchAll(/"([^"]+)"|(\S+)/g)) {
    const token = (m[1] ?? m[2] ?? "").trim()
    if (!token) continue
    if (/^https?:\/\//i.test(token)) links.push(token)
    else paths.push(token)
  }
  return { links, paths }
}

/** What a run made, in the list's words (board "After a research is done"). */
const KIND_WORDS: Record<string, string> = { review: "literature review", paper: "paper draft" }

/** The rows; with a search, what it found (any run, older ones too), each with the line it was found in. */
/** A found line from the first word asked for, so it fits a terminal row. */
function fromWord(snippet: string, q: string): string {
  const word = q.trim().split(/\s+/)[0]?.toLowerCase() ?? ""
  const at = word ? snippet.toLowerCase().indexOf(word) : -1
  return at > 0 ? `…${snippet.slice(at)}` : snippet
}

export function researchOptions(jobs: ResearchJob[], now = Date.now(), found?: ResearchJob[], q = ""): Option[] {
  const finished = (found ?? jobs).filter((j) => j.status !== "running").sort((a, b) => (b.started ?? 0) - (a.started ?? 0) || b.id.localeCompare(a.id))
  return [
    { title: "+ Research a topic…", value: { kind: "new" }, description: "· it runs in the background; /activity shows it", category: "New" },
    ...finished.map((j) => ({
      title: `${j.status === "done" ? "√" : "×"} ${j.topic || j.id}`,
      value: { kind: "job" as const, dir: j.dir },
      description: `· ${[j.kind ? KIND_WORDS[j.kind] : "", j.status === "done" ? "ready" : j.status === "stopped" ? "stopped" : "failed", j.started ? shortWhen(j.started, now) : "", j.snippet ? fromWord(j.snippet, q) : ""].filter(Boolean).join(" · ")}`,
      category: "Reports",
    })),
  ]
}

/** The search line: what enter does, and how many are researching now (watched in /activity). */
export function researchHint(jobs: ResearchJob[]) {
  const running = jobs.filter((j) => j.status === "running").length
  return `enter read · type to search inside${running ? ` · ${running} researching now: /activity shows ${running === 1 ? "it" : "them"}` : ""}`
}

/** The page's question before a run goes. */
export function deleteQuestion(job: ResearchJob) {
  return { title: "Delete this run and its report?", message: `${job.topic || job.id}\n\nThe folder is removed from disk. This cannot be undone.` }
}
