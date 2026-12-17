// ─────────────────────────────────────────────────────────────────────────────
// /applications in the Next terminal (board "Applications: find, check, track",
// 3.1, step 1): Job search's six steps in the page's words (public/sections/
// job-steps.mjs, from GET /api/job-steps, which only reads Job search's files),
// then every Job search command with the page's descriptions (sections/rail.mjs).
// The terminal's "/" list leaves skills out (packages/tui autocomplete.tsx), so
// the commands were only behind /skills; here enter puts one in the box, as
// /skills and the page's chips do. The box and the study side come in step 2.
// ─────────────────────────────────────────────────────────────────────────────
// @ts-ignore the page's module is plain JavaScript for the browser
import { jobSteps } from "../web-ui/public/sections/job-steps.mjs"
// @ts-ignore the page's module is plain JavaScript for the browser
import { SECTION_DEFS } from "../web-ui/public/sections/rail.mjs"
// @ts-ignore the page's module is plain JavaScript for the browser
import { YOU_FIELDS, youLine } from "../web-ui/public/sections/studies.mjs"
// @ts-ignore the page's module is plain JavaScript for the browser
import { understoodCard } from "../web-ui/public/sections/understand.mjs"
// @ts-ignore the page's module is plain JavaScript for the browser
import { roadsOf, roadSummary, UNCHECKED } from "../web-ui/public/sections/roads.mjs"
// @ts-ignore the page's module is plain JavaScript for the browser
import { foundOf, foundSummary } from "../web-ui/public/sections/found.mjs"

export type JobFacts = Record<string, unknown>
export type You = Record<string, unknown>
/** A row: You, a step, or a command; a step and its command put the same command in the box, but they are different rows. */
/** `tracked`: the same thing's row under Tracking (step 4), its own row. */
export type Row = { from: "step" | "command"; cmd: string; tracked?: true } | { from: "you" } | { from: "ask" } | { from: "road"; dir: string; tracked?: true } | { from: "found"; dir: string; name?: string; tracked?: true; watching?: boolean }
/** A Tracking row, in words, from GET /api/applications/tracking (web-ui/routes/tracking.mjs). */
export type TrackRow = { kind: string; name: string; status: string; next: string; doing: string; ref: { type: string; dir?: string; name?: string; url?: string; schedule?: string; watching?: boolean } }
export type Option = { title: string; value: Row; description?: string; category?: string }

/** What the card's rows do (step 2b): answer its question, start, or change what was typed. */
export type CardAct =
  | { act: "answer"; question: string; answer: string; field: string }
  | { act: "start"; send?: string; run?: { kind: string; topic: string; target: string } }
  | { act: "change" }
  | { act: "none" }
export type CardRow = { title: string; value: CardAct; description?: string; category?: string; disabled?: boolean }

/** "Here is what I understood" as rows, from the page's own card words. */
export function understoodOptions(u: Record<string, unknown>, modelName: string): CardRow[] {
  const card = understoodCard(u, modelName) as {
    heading: string
    title: string
    lines: string[]
    ask: { question: string; choices: string[]; field: string } | null
    cost: string
    start: { label: string; ready: boolean; note: string; send?: string; run?: { kind: string; topic: string; target: string } } | null
  }
  // Found live: the terminal's list leaves disabled rows out altogether (packages/tui
  // ui/dialog-select.tsx), so what it understood are plain rows that do nothing when picked.
  const said = (text: string): CardRow => ({ title: text, value: { act: "none" }, category: card.heading })
  const rows: CardRow[] = [said(card.title), ...card.lines.map(said)]
  if (card.ask) {
    const { question, field } = card.ask
    for (const answer of card.ask.choices) rows.push({ title: answer, value: { act: "answer", question, answer, field }, category: `One thing first: ${question}` })
  }
  // A Start that cannot run yet is not shown; its note is, with the cost.
  if (card.start?.ready) rows.push({ title: card.start.label, value: { act: "start", ...(card.start.send ? { send: card.start.send } : {}), ...(card.start.run ? { run: card.start.run } : {}) }, description: card.cost })
  else if (card.start?.note) rows.push({ title: card.start.note, value: { act: "none" }, description: card.cost })
  rows.push({ title: "Change something", value: { act: "change" } })
  return rows
}

export const applicationsTitle = () => "Applications"
export const commandOf = (row: Row) => ("cmd" in row ? row.cmd : "")

/** You's fields to change (step 2a): what is saved, else the page's example. */
export function youFieldOptions(you: You): { title: string; value: string; description: string }[] {
  return (YOU_FIELDS as { key: string; label: string; example: string }[]).map((f) => ({
    title: f.label,
    value: f.key,
    description: typeof you[f.key] === "string" && (you[f.key] as string).trim() ? (you[f.key] as string) : f.example,
  }))
}

/** You (step 2a), Your roads (2c), the six steps (once the page has answered), then the commands. */
export function applicationsOptions(facts: JobFacts | undefined, you?: You, jobs: Record<string, unknown>[] = [], tracking: TrackRow[] = []): Option[] {
  const mine: Option[] = you
    ? [{ title: youLine(you) || "nothing yet: enter to add, or just ask Golaam", value: { from: "you" }, category: "You" }]
    : []
  // Each road with where you are on it, or how it stands, in the page's words.
  const roads: Option[] = (roadsOf(jobs) as Record<string, unknown>[]).slice(0, 6).map((job) => {
    const s = roadSummary(job) as { title: string; working: string; steps: { mark: string; state: string; title: string; line: string; unchecked?: boolean }[] }
    const here = s.steps.find((x) => x.state === "here")
    // Board "Unchecked dates": the page's mark, right after the step: found live, the list cuts a long row's end.
    const where = s.working || (here ? [`${here.mark} ${here.title}`, here.unchecked ? UNCHECKED.words : "", here.line].filter(Boolean).join(" · ") : "✓ every step met")
    // Followed (step 2d): said on its row.
    const description = job.follow ? `${where} · following` : where
    return { title: s.title, value: { from: "road", dir: String(job.dir) }, description, category: "Your roads" }
  })
  // Found for you (step 4): each search's first cards in the page's order and words, its counts, how many more.
  const found: Option[] = (foundOf(jobs) as Record<string, unknown>[]).slice(0, 2).flatMap((job) => {
    const s = foundSummary(job) as { working: string; counts: string; cards: { name: string; about?: string; apply?: { mark: string }; deadline?: { day: string; left: string } | null }[] }
    const day = new Date(Number(job.started ?? Date.now())).toLocaleDateString(undefined, { day: "numeric", month: "short" })
    // A later look (step 4e: keep looking) is named as asked, and since when it shows what is new.
    const later = (job.options as { update?: { since: string } } | undefined)?.update
    const asked = String(job.topic ?? "").replace(/ \(update\)$/, "")
    const since = later ? new Date(`${later.since}T12:00:00`).toLocaleDateString(undefined, { day: "numeric", month: "short" }) : ""
    const category = later ? `Found for you · ${asked} · new since ${since}` : `Found for you · ${asked} · ${day}`
    const dir = String(job.dir)
    if (s.working) return [{ title: s.working, value: { from: "found" as const, dir }, category }]
    const rows: Option[] = s.cards.slice(0, 3).map((c) => ({
      title: `${c.apply ? c.apply.mark : "●"} ${c.name}`,
      value: { from: "found" as const, dir, name: c.name },
      // A person to write to (board "Prepare", 3): where they are, in place of a deadline.
      ...(c.deadline ? { description: `${c.deadline.day} · ${c.deadline.left}` } : c.about ? { description: c.about } : {}),
      category,
    }))
    if (s.counts) rows.push({ title: s.counts, value: { from: "found", dir }, category })
    if (s.cards.length > 3) rows.push({ title: `+ ${s.cards.length - 3} more`, value: { from: "found", dir, name: "" }, category })
    return rows
  })
  // Found live: the list lights every row whose value is the same, so a step and its command
  // must not share one ("1 Your profile" and "/setup" lit up together).
  const steps: Option[] = facts
    ? (jobSteps(facts) as { n: number; name: string; cmd: string; line: string }[]).map((s) => ({
        title: `${s.n} ${s.name}`,
        value: { from: "step", cmd: s.cmd },
        description: s.line,
        category: "Job search · works today",
      }))
    : []
  const commands: Option[] = (SECTION_DEFS.jobs.commands as [string, string][]).map(([cmd, why]) => ({
    title: cmd,
    value: { from: "command", cmd },
    description: why,
    category: "Commands",
  }))
  // The one box first, as drawn (step 2b): enter types what you are after.
  const ask: Option = { title: "› what are you after? a university, a course, a job…", value: { from: "ask" } }
  // Tracking (step 4): one tracker, as the board drew it; enter opens the road, the card's search, or the job's next command.
  const tracked: Option[] = tracking.map((r) => ({
    title: `● ${r.name}`,
    description: [r.status, r.next].filter(Boolean).join(" · "),
    value:
      r.ref.type === "road" ? { from: "road" as const, dir: r.ref.dir ?? "", tracked: true as const }
      : r.ref.type === "card" ? { from: "found" as const, dir: r.ref.dir ?? "", name: r.ref.name ?? "", tracked: true as const, watching: Boolean(r.ref.watching) }
      : { from: "step" as const, cmd: (/^\/\S+/.exec(r.doing) ?? ["/outcome"])[0], tracked: true as const },
    category: "Tracking",
  }))
  return [ask, ...mine, ...roads, ...found, ...tracked, ...steps, ...commands]
}

export type ChecklistItem = { n: number; text: string; note: string; done: boolean; doc?: { words: string; drafted: boolean; write: string } }

/** A tracked card's checklist (board "Prepare"), its rows: the page's items (found.mjs foundSummary); a document
 *  still to send carries its /prepare line for ctrl+w (board "Prepare", 4), and says "drafted" once its PDF is there. */
export function checklistRows(items: ChecklistItem[]): { title: string; value: number; description?: string; write?: string }[] {
  return items.map((i) => {
    const doc = i.doc && !i.done ? i.doc : undefined
    // Short: the list cuts a long row (found live); its foot names ctrl+w too.
    const description = [i.note, i.doc?.drafted ? "drafted" : doc ? "ctrl+w writes it" : ""].filter(Boolean).join(" · ")
    return { title: `${i.done ? "✓" : "○"} ${i.text}`, value: i.n, ...(description ? { description } : {}), ...(doc ? { write: doc.write } : {}) }
  })
}

/** A tracked card's checklist, in its own words: an option's documents to send; a person written to (board "Prepare", 3). */
export function checklistWords(kind: unknown): { title: string; read: string } {
  return kind === "people" ? { title: "written to", read: "the people, their papers; e, t, x, o" } : { title: "what to send", read: "the cards, the sources; t, w, x, o, k" }
}
