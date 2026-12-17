import { describe, expect, test } from "bun:test"
import { activityOptions, answerBody, elapsed, itemDetail, openClosable, openDetail, lastLook, liveDetail, liveKeys, outlineOptions, outlineWaiting, sectionActions, trailOptions, type Item, type Review } from "./activity-door"
// @ts-ignore the page's own words, so the expectations match what the page says
import { shortWhen } from "../web-ui/public/sections/scheduled.mjs"

const now = new Date(2026, 9, 8, 15, 0).getTime()
const min = 60_000
const home = "C:\\Users\\me"
const review: Review = {
  id: "r1",
  toolName: "Bash",
  input: { command: "git push origin main" },
  title: "Run a command",
  kind: "command",
  where: "",
  allowDir: "",
  why: "To publish the report",
  expires: now + 60 * min,
}
const base = { reviews: [], canStop: false, canResume: false }
const items: Item[] = [
  { ...base, kind: "task", id: "t1", title: "Publish the report", status: "needs_you", started: now - 9 * min, cwd: "C:\\Users\\me\\shop", reviews: [review], canStop: true },
  { ...base, kind: "research", id: "t2", title: "Research: e-bikes", status: "working", started: now - 4 * min, stage: "reading 12 pages", canStop: true },
  { ...base, kind: "render", id: "t3", title: "Studio: Autumn short", status: "working", started: now - 30 * min, percent: 60 },
  { ...base, kind: "task", id: "t4", title: "Job search", status: "done", ended: now - 60 * min, result: "Ranked 12 jobs." },
  { ...base, kind: "task", id: "t5", title: "Tidy downloads", status: "interrupted", ended: now - 90 * min, canResume: true },
]

describe("elapsed", () => {
  test("just now, minutes, hours", () => {
    expect([elapsed(now - 20_000, now), elapsed(now - 4 * min, now), elapsed(now - 75 * min, now), elapsed(undefined, now)]).toEqual(["just now", "4 min", "1 h 15 min", ""])
  })
})

describe("activityOptions: the /activity list, as board 6", () => {
  test("needs you, working, finished today, coming up, in the page's words", () => {
    const rows = activityOptions({ items, counts: { working: 3, needsYou: 1 }, coming: [{ id: "s1", title: "Weekly round-up", nextRunAt: now + 24 * 60 * min }, { id: "w1", title: "Price of the bike", every: "every hour" }] }, now)
    expect(rows.map((r) => [r.category, r.title, r.description])).toEqual([
      ["Needs you · 1", "! Run a command", "· Publish the report"],
      ["Working · 3", "● Publish the report", "· 9 min · Waiting for you"],
      ["Working · 3", "● Research: e-bikes", "· 4 min · Reading 12 pages"],
      ["Working · 3", "● Studio: Autumn short", "· 30 min · 60% · Working"],
      ["Finished today · 2", "√ Job search", `· ${shortWhen(now - 60 * min, now)}`],
      ["Finished today · 2", "|| Tidy downloads", `· Interrupted · ${shortWhen(now - 90 * min, now)}`],
      ["Coming up", `○ ${shortWhen(now + 24 * 60 * min, now)} · Weekly round-up`, undefined],
      ["Coming up", "○ Price of the bike", "· every hour"],
    ])
    expect(rows[0].value).toEqual({ kind: "review", itemId: "t1", taskId: "t1", reviewId: "r1" })
  })
  test("nothing going on: one row that says so", () => {
    const rows = activityOptions({ items: [], counts: { working: 0, needsYou: 0 }, coming: [] }, now)
    expect(rows.map((r) => r.value.kind)).toEqual(["none"])
  })
})

describe("itemDetail: one run, on enter", () => {
  test("how it ended, where, what it made, what can be done", () => {
    expect(itemDetail(items[3], home, now)).toBe(`Done · ${shortWhen(now - 60 * min, now)}\n\nRanked 12 jobs.`)
    expect(itemDetail(items[0], home, now)).toBe("Needs you · for 9 min\nWhere: ~/shop\n\nctrl+s in the list stops it.")
    expect(itemDetail(items[4], home, now)).toContain("ctrl+r in the list picks it up again.")
  })
})

describe("lastLook: the page's One last look", () => {
  test("a command: where (the task's folder), why, what it will run, and the page's answers", () => {
    const look = lastLook(items[0], review, home, now)
    expect(look.title).toBe("Run a command")
    expect(look.from).toBe("Bash · from “Publish the report”")
    expect(look.fields).toEqual([{ label: "Where", text: "~/shop" }, { label: "Golaam says why", text: "To publish the report" }])
    expect(look.box).toEqual({ label: "What it will run", text: "git push origin main" })
    expect(look.answers.map((a) => a.id)).toEqual(["approve", "edit", "decline"])
    expect(look.expiry).toContain("then it is declined")
  })
  test("saving a file: always allow that folder; its content is edited on the page", () => {
    const write = { ...review, toolName: "Write", kind: "write", input: { content: "hello\n" }, where: "C:\\Users\\me\\shop\\a.txt", allowDir: "C:\\Users\\me\\shop" }
    const look = lastLook(items[0], write, home, now)
    expect(look.answers.map((a) => a.label)).toEqual(["Approve", "Approve, and always allow this task to save files in ~/shop", "Edit it on the Next page →", "Don’t proceed"])
  })
  // Board 7: the same words as the page and the phone; answer 1 stays the yes (the user's choice for the terminal).
  test("the task's words (yours only when they are) and the answers named by what they do", () => {
    const look = lastLook(items[0], { ...review, asked: "publish the report to the shop", yours: false, yes: "Run it", no: "Don’t proceed" }, home, now)
    expect(look.fields[0]).toEqual({ label: "The task", text: "publish the report to the shop" })
    expect(look.answers.map((a) => a.label)).toEqual(["Run it", "Edit what it will run, then approve", "Don’t proceed"])
    expect(lastLook(items[0], { ...review, asked: "push it", yours: true }, home, now).fields[0]).toEqual({ label: "You asked", text: "push it" })
    const email = lastLook(items[0], { ...review, toolName: "SendEmail", kind: "email", yes: "Send", no: "Keep as a draft" }, home, now)
    expect([email.answers[0].label, email.answers.at(-1)!.label]).toEqual(["Send", "Keep as a draft"])
  })
  test("answerBody: what the page's decide() sends", () => {
    expect(answerBody("approve")).toEqual({ decision: "approve", alwaysAllow: false })
    expect(answerBody("always")).toEqual({ decision: "approve", alwaysAllow: true })
    expect(answerBody("edit", "git push")).toEqual({ decision: "approve", alwaysAllow: false, command: "git push" })
    expect(answerBody("decline")).toEqual({ decision: "decline", alwaysAllow: false })
  })
})

// Board "Research live card": enter on a running Research run reads its live card, in the page's words.
describe("liveDetail: a running Research run, on enter", () => {
  test("its state, how long, its round; then the page's live lines", () => {
    const live = { depth: "proper", round: 2, of: 8, sources: [{ url: "https://www.nature.com/a", title: "Lithium plating", state: "noted", kind: "primary research", trust: "strong", at: 1 }] }
    const item: Item = { kind: "research", id: "r1", title: "Research: batteries", status: "working", started: now - 4 * min, reviews: [], canStop: false, canResume: false, live }
    const lines = liveDetail(item, now)!
    expect(lines[0]).toEqual({ kind: "text", text: "Researching · for 4 min · round 2 of up to 8" })
    expect(lines).toContainEqual({ kind: "src-strong", text: "nature.com — Lithium plating", note: "· primary research, strong" })
    expect(liveDetail({ ...item, started: now - 10_000 }, now)![0].text).toBe("Researching · just started · round 2 of up to 8")
    expect(liveDetail({ ...item, live: undefined }, now)).toBeUndefined()
    expect(liveDetail({ ...item, status: "done" }, now)).toBeUndefined()
  })
})

// Board "Steer a research run": the live card's keys, and what steering shows.
describe("steering a running research from the terminal", () => {
  const live = { depth: "proper", round: 2, of: 8, asked: [], sources: [{ url: "https://blog.example.com/m", title: "Myths", state: "noted", kind: "blog", trust: "weak", at: 1 }] }
  const item: Item = { kind: "research", id: "2026-10-15-120840", title: "Research: batteries", status: "working", started: now - 4 * min, reviews: [], canStop: true, canResume: false, live }
  test("a also look at · k skip a site · w write it now · ctrl+s stop; writing: only stop; stopping: none", () => {
    expect(liveKeys(item).map((k) => [k.key, k.label])).toEqual([["a", "a also look at"], ["k", "k skip a site"], ["w", "w write it now"], ["ctrl+s", "ctrl+s stop"]])
    expect(liveKeys({ ...item, steer: { more: [], skip: [], write: true, stop: false } }).map((k) => k.key)).toEqual(["ctrl+s"])
    expect(liveKeys({ ...item, steer: { more: [], skip: [], write: false, stop: true } })).toEqual([])
  })
  test("a site skipped and what was asked, in the lines", () => {
    const lines = liveDetail({ ...item, steer: { more: ["battery cold"], skip: ["blog.example.com"], write: false, stop: false } }, now)!
    expect(lines).toContainEqual({ kind: "src-out", text: "blog.example.com — Myths", note: "· skipped by you" })
    expect(lines).toContainEqual({ kind: "you", text: "You asked it to also look at: battery cold" })
  })
})

// Board "Paper draft": a paper's outline waiting in /activity opens as a list to change and approve.
describe("a paper draft's outline in the terminal", () => {
  const outline = { title: "Battery ageing", sections: [{ title: "Introduction", covers: "why it matters", papers: [] }, { title: "Chemical ageing", covers: "", papers: [1] }] }
  const live = { depth: "proper", round: 1, of: 8, kind: "paper", sources: [], outline, waiting: true }
  const item: Item = { kind: "research", id: "2026-10-15-120840", title: "Research: batteries", status: "working", started: now - 4 * min, reviews: [], canStop: true, canResume: false, live }
  test("waiting: enter opens the outline; → Write it first, each section, + A section", () => {
    expect(outlineWaiting(item)).toBe(true)
    expect(outlineWaiting({ ...item, live: { ...live, waiting: false } })).toBe(false)
    expect(outlineOptions(outline).map((o) => [o.title, o.value, o.description ?? ""])).toEqual([
      ["→ Write it", "write", "· sends this outline; it writes section by section"],
      ["1 Introduction", "s0", "why it matters"],
      ["2 Chemical ageing", "s1", ""],
      ["+ A section", "add", ""],
    ])
  })
  test("a section: rename, what it covers, move up (not the first), remove (not the last one left)", () => {
    expect(sectionActions(1, 2).map((o) => o.value)).toEqual(["rename", "covers", "up", "remove"])
    expect(sectionActions(0, 2).map((o) => o.value)).toEqual(["rename", "covers", "remove"])
    expect(sectionActions(0, 1).map((o) => o.value)).toEqual(["rename", "covers"])
  })
  test("while it writes: w write the rest now · ctrl+s stop", () => {
    const writing = { ...item, live: { ...live, waiting: false, sections: [{ n: 1, of: 2, title: "Introduction", state: "writing" }] } }
    expect(liveKeys(writing).map((k) => [k.key, k.label])).toEqual([["w", "w write the rest now"], ["ctrl+s", "ctrl+s stop"]])
    expect(liveKeys({ ...writing, steer: { more: [], skip: [], write: true, writeAt: 9, outlineAt: 2, stop: false } }).map((k) => k.key)).toEqual(["ctrl+s"])
  })
})

describe('activityOptions: New (board "One Golaam", step 1: /activity never listed notices)', () => {
  const now = new Date(2026, 9, 22, 14, 0).getTime()
  const at = new Date(2026, 9, 22, 13, 5).getTime()
  test("first, what Golaam noticed: the desk's in Golaam's chat, the others with their own line", () => {
    const rows = activityOptions({
      items: [], counts: { working: 0, needsYou: 0 }, coming: [],
      notices: [
        { id: "n_a_000001", kind: "heartbeat", title: "TU Delft invited you to an online interview, 4 Nov", detail: "“…”", at, seen: false },
        { id: "n_b_000002", kind: "schedule", title: "Morning postings", detail: "Found 3 new postings", at, seen: true },
      ],
    }, now)
    expect(rows[0]).toEqual({ title: "● TU Delft invited you to an online interview, 4 Nov", value: { kind: "notice", id: "n_a_000001", desk: true }, description: `· in Golaam's chat · ${shortWhen(at, now)}`, category: "New · 1" })
    expect(rows[1].value).toEqual({ kind: "notice", id: "n_b_000002", desk: false })
    expect(rows[1].description).toContain("Found 3 new postings")
    // Something is new: the list is not "Nothing in the background right now".
    expect(rows.some((r) => r.value.kind === "none")).toBe(false)
  })
})

describe('activityOptions: Open (board "One Golaam", step 2)', () => {
  const open = [
    { kind: "Dispute", name: "Deposit dispute", status: "waiting on Sarah Khan", next: "24 Oct · 3 days", doing: "reminds you 23 Oct", ref: { type: "matter", schedule: "s_a_000001" } },
    { kind: "Job", name: "Data analyst, Northwind", status: "interview", next: "", doing: "/interview to prepare", ref: { type: "job" } },
  ]
  test("what Golaam follows, in the page's words; enter reads it; only what Golaam follows can be closed", () => {
    const rows = activityOptions({ items: [], counts: { working: 0, needsYou: 0 }, coming: [], open })
    expect(rows[0]).toEqual({ title: "○ Deposit dispute", value: { kind: "open", index: 0 }, description: "· waiting on Sarah Khan · 24 Oct · 3 days", category: "Open · 2" })
    expect(rows[1].description).toBe("· interview")
    expect(openDetail(open[0])).toEqual([
      { kind: "heading", text: "Dispute · waiting on Sarah Khan" },
      { kind: "you", text: "Next: 24 Oct · 3 days" },
      { kind: "dim", text: "Golaam reminds you 23 Oct" },
    ])
    expect(openClosable(open[0])).toBe(true)
    expect(openClosable(open[1])).toBe(false)
  })
})

// Board "What Golaam did while you were away" (5.1): a run's changes in the terminal, each with what Undo can do.
describe("what a run changed, in /activity", () => {
  const item = {
    kind: "task", id: "t_a", title: "Tidy", status: "done", cwd: "C:/Users/me/Golaam", reviews: [], canStop: false, canResume: false,
    trail: [
      { n: 1, kind: "file-changed", title: "Changed a file", where: "C:/Users/me/Documents/budget.xlsx", undo: "can" },
      { n: 2, kind: "command", title: "Ran a command", where: "ls", undo: "never" },
      { n: 3, kind: "file-new", title: "Saved a new file", where: "C:/Users/me/Golaam/x.md", undo: "done" },
    ],
  } as Item
  test("the run's details first, then each change: what, where, and what enter does", () => {
    expect(trailOptions(item, "C:/Users/me")).toEqual([
      { title: "The run's details", value: 0, description: "how it ended, where, what it said" },
      { title: "✎ Changed a file", value: 1, description: "~/Documents/budget.xlsx · enter undoes it" },
      { title: "$ Ran a command", value: 2, description: "ls · can't be undone" },
      { title: "+ Saved a new file", value: 3, description: "~/Golaam/x.md · undone" },
    ])
  })
  test("a run that changed nothing: no list", () => {
    expect(trailOptions({ ...item, trail: [] }, "C:/Users/me")).toEqual([])
    expect(trailOptions({ ...item, trail: undefined }, "C:/Users/me")).toEqual([])
  })
})
