import { describe, expect, test } from "bun:test"
import { deleteQuestion, depthOptions, kindOptions, lookOptions, makeOptions, updatesOptions, narrowOptions, outlineNote, saveKindOptions, styleOptions, ownTokens, researchHint, researchOptions, startPath, type ResearchJob } from "./research-door"
// @ts-ignore the page's own words, so the expectations match what the page says
import { shortWhen } from "../web-ui/public/sections/scheduled.mjs"

const now = new Date(2026, 9, 8, 15, 0).getTime()
const jobs: ResearchJob[] = [
  { id: "2026-10-08-090000", dir: "d1", topic: "Rice prices in Dhaka", status: "done", started: now - 6 * 3600_000, report: "r1" },
  { id: "2026-10-08-140000", dir: "d2", topic: "E-bikes under $1500", status: "running", started: now - 4 * 60_000, stage: "reading 12 pages" },
  { id: "2026-10-07-100000", dir: "d3", topic: "Laptops for students", status: "failed", started: now - 29 * 3600_000, error: "no search key" },
  { id: "2026-10-08-120000", dir: "d4", topic: "Best tea in Sylhet", status: "done", started: now - 3 * 3600_000, report: "r4" },
]

describe("researchOptions: the /research list (choice b: no running runs here)", () => {
  test("start one, then the reports newest first, in the page's words", () => {
    expect(researchOptions(jobs, now).map((o) => [o.category, o.title, o.description])).toEqual([
      ["New", "+ Research a topic…", "· it runs in the background; /activity shows it"],
      ["Reports", "√ Best tea in Sylhet", `· ready · ${shortWhen(now - 3 * 3600_000, now)}`],
      ["Reports", "√ Rice prices in Dhaka", `· ready · ${shortWhen(now - 6 * 3600_000, now)}`],
      ["Reports", "× Laptops for students", `· failed · ${shortWhen(now - 29 * 3600_000, now)}`],
    ])
  })
  test("the running one is pointed to, in /activity", () => {
    expect(researchHint(jobs)).toBe("enter read · type to search inside · 1 researching now: /activity shows it")
    expect(researchHint([])).toBe("enter read · type to search inside")
  })
  test("delete asks with the page's words", () => {
    expect(deleteQuestion(jobs[0])).toEqual({ title: "Delete this run and its report?", message: "Rice prices in Dhaka\n\nThe folder is removed from disk. This cannot be undone." })
  })
})

// Board "Research start box": after the topic, how deep, with its cost; the page's words and request.
describe("a run stopped (board \"Steer a research run\")", () => {
  test("its row says stopped, not failed", () => {
    const stopped: ResearchJob = { id: "2026-10-08-150000", dir: "d5", topic: "Tea", status: "stopped", started: now - 60_000 }
    const row = researchOptions([stopped], now).find((o) => o.title.endsWith("Tea"))!
    expect(row.title).toBe("× Tea")
    expect(row.description).toBe(`· stopped · ${shortWhen(now - 60_000, now)}`)
  })
})

// Board "Research with your own sources" (O3a): links and paths after "How deep?".
describe("your own links or files", () => {
  test("a space between them; a path with spaces in quotes, as Windows' Copy as path gives it", () => {
    expect(ownTokens('https://a.example/x "C:\\Users\\me\\My Docs\\notes.pdf" C:\\b.txt')).toEqual({ links: ["https://a.example/x"], paths: ["C:\\Users\\me\\My Docs\\notes.pdf", "C:\\b.txt"] })
    expect(ownTokens("   ")).toEqual({ links: [], paths: [] })
  })
  test("the run starts as the page starts it, with your links and the files handed over", () => {
    expect(startPath("tea", "quick", { links: ["https://a.example/x"], files: ["C:/att/a.pdf"] })).toBe("/api/research/start?topic=tea&depth=quick&link=https%3A%2F%2Fa.example%2Fx&file=C%3A%2Fatt%2Fa.pdf")
  })
})

// Board "Narrow a research": "Narrow it?" after "How deep?"; "Go on" first, so enter alone skips it.
describe("narrow it", () => {
  test("go on first, saying what is on; each filter a row to turn on or off", () => {
    expect(narrowOptions({}).map((o) => [o.title, o.value, o.description ?? ""])).toEqual([
      ["→ Go on", "go", ""],
      ["[ ] Only the last year", "lastYear", ""],
      ["[ ] Academic sources only", "academic", ""],
      ["[ ] A language or country", "place", ""],
    ])
    const on = narrowOptions({ lastYear: true, place: "Bangladesh" })
    expect(on[0]).toMatchObject({ title: "→ Go on", description: "· last year, Bangladesh" })
    expect(on[1]!.title).toBe("[✓] Only the last year")
    expect(on[3]).toMatchObject({ title: "[✓] A language or country", description: "· Bangladesh" })
  })
  test("the run starts with them", () => {
    expect(startPath("tea", "quick", { lastYear: true, place: "Bangladesh" })).toBe("/api/research/start?topic=tea&depth=quick&lastYear=1&place=Bangladesh")
  })
})

describe("how deep", () => {
  test("Quick first, then Proper, each with its cost", () => {
    expect(depthOptions().map((o) => [o.title, o.value, o.description])).toEqual([
      ["Quick", "quick", "about 2–3 min · ~5 AI calls"],
      ["Proper", "proper", "about 5–10 min · ~20–30 AI calls · 16–24 sources judged · 1,500+ words"],
    ])
  })
  test("the run starts as the page starts it, with the depth", () => {
    expect(startPath("green tea", "proper")).toBe("/api/research/start?topic=green+tea&depth=proper")
  })
})

// Board "Literature review": "What kind?" after the topic; for a review "References?" in place of "How deep?".
describe("a literature review", () => {
  test("What kind? Report first, then Literature review, each saying what it is", () => {
    expect(kindOptions().map((o) => [o.title, o.value, o.description])).toEqual([
      ["Report", "report", "web, read through Reach; Quick or Proper"],
      ["Literature review", "review", "academic papers, each checked as real; always Proper"],
      // Board "Paper draft".
      ["Paper draft", "paper", "an outline for your OK, then section by section"],
    ])
  })
  test("References? the five styles, APA first", () => {
    expect(styleOptions().map((o) => [o.title, o.value])).toEqual([["APA", "apa"], ["MLA", "mla"], ["Chicago", "chicago"], ["Harvard", "harvard"], ["IEEE", "ieee"]])
  })
  test("Narrow it? academic already on, and it stays on", () => {
    const rows = narrowOptions({}, true)
    expect(rows.find((o) => o.value === "academic")).toEqual({ title: "[✓] Academic sources only", value: "academic", description: "· always, for a review" })
    expect(rows[0]).toEqual({ title: "→ Go on", value: "go", description: "· academic" })
  })
  test("the run starts as the page starts it: Proper, academic, the kind and its style", () => {
    expect(startPath("tea", "proper", { lastYear: true, kind: "review", style: "ieee" })).toBe("/api/research/start?topic=tea&depth=proper&lastYear=1&academic=1&kind=review&style=ieee")
  })
})

// Board "Paper draft": a run started here whose outline waits says so once.
describe("a paper draft started here", () => {
  test("its outline waiting: a note, once", () => {
    const told = new Set<string>()
    const job = { id: "j1", dir: "C:/r/j1", topic: "battery ageing", status: "running" as const, live: { waiting: true } }
    expect(outlineNote(job, told)).toBe("Outline ready for your OK: battery ageing. /activity to read it.")
    expect(outlineNote(job, told)).toBe("")
    expect(outlineNote({ ...job, id: "j2", dir: "C:/r/j2", live: { waiting: false } }, told)).toBe("")
  })
})

// Board "Save as PDF, Word or Markdown": "s save as" in the reader, then the look.
describe("save as, in the terminal", () => {
  test("the kinds as the page has them; the looks, the one used last first and said so", () => {
    expect(saveKindOptions().map((o) => [o.title, o.value, o.description ?? ""])).toEqual([
      ["PDF", "pdf", "about 20 s the first time"],
      ["Word (.docx)", "docx", ""],
      ["Markdown (.md)", "md", ""],
    ])
    const looks = [{ id: "academic", name: "Academic paper" }, { id: "clean", name: "Clean report" }]
    expect(lookOptions(looks, "clean").map((o) => [o.title, o.value, o.description ?? ""])).toEqual([
      ["Clean report", "clean", "last used"],
      ["Academic paper", "academic", ""],
    ])
  })
})

// Board "After a research is done": the library in /research.
describe("the library in the terminal", () => {
  test("a literature review or a paper draft says so; what a search found, with the line it was found in", () => {
    const review: ResearchJob = { id: "2026-10-09-100000", dir: "d6", topic: "Battery ageing", status: "done", started: now - 3600_000, report: "r6", kind: "review" }
    expect(researchOptions([review], now)[1]!.description).toBe(`· literature review · ready · ${shortWhen(now - 3600_000, now)}`)
    // The line starts at the first word asked for, so it fits the row.
    const found = [{ ...review, snippet: "Literature review · 16 papers Themes Lithium plating at low temperature, SEI growth." }]
    expect(researchOptions(jobs, now, found, "Plating low").map((o) => [o.title, o.description])).toEqual([
      ["+ Research a topic…", "· it runs in the background; /activity shows it"],
      ["√ Battery ageing", `· literature review · ready · ${shortWhen(now - 3600_000, now)} · …plating at low temperature, SEI growth.`],
    ])
  })
})

// Board "After a research is done" (A2a): u in the reader.
describe("keep me updated, in the terminal", () => {
  test("every week, every month, off; the one set said", () => {
    expect(updatesOptions("week").map((o) => [o.title, o.value, o.description ?? ""])).toEqual([
      ["Every week", "week", "Mondays 08:00 · now"],
      ["Every month", "month", "the 1st, 08:00"],
      ["Off", "off", ""],
    ])
    expect(updatesOptions(undefined)[2]).toEqual({ title: "Off", value: "off", description: "now" })
  })
})

// Board "After a research is done" (Make ▾): m in the reader.
describe("make, in the terminal", () => {
  test("the page's shapes; send to my phone only with Telegram connected", () => {
    expect(makeOptions(true).map((o) => [o.title, o.value])).toEqual([["Slides", "slides"], ["Spoken summary", "spoken"], ["Send to my phone", "phone"], ["A paper draft from it", "paper"]])
    expect(makeOptions(false).map((o) => o.value)).toEqual(["slides", "spoken", "paper"])
  })
})
