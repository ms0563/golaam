import { describe, expect, test } from "bun:test"
import { applicationsOptions, applicationsTitle, checklistRows, checklistWords, commandOf, understoodOptions, youFieldOptions } from "./applications-door"

// Board "Applications: find, check, track" (3.1, step 1): /applications in the Next terminal
// shows Job search's six steps in the page's own words, then every Job search command (they
// hide behind /skills in the terminal's "/" list); enter puts the command in the box.
const SOME = { set: true, profile: { filled: 7, of: 7, updated: null }, boards: 2, found: { fresh: 3, lastFound: "2026-10-18" }, ranked: 2, drafts: 2, interview: { now: 1, prepared: 1 }, results: { open: 2, quiet: 1, decided: 2 } }

describe("/applications", () => {
  test("Job search's six steps first, each putting its command in the box", () => {
    const steps = applicationsOptions(SOME).filter((o) => o.category === "Job search · works today")
    expect(steps.map((o) => [o.title, commandOf(o.value)])).toEqual([
      ["1 Your profile", "/setup"],
      ["2 Find postings", "/scrape"],
      ["3 Shortlist", "/rank"],
      ["4 Apply", "/apply"],
      ["5 Interview", "/interview"],
      ["6 Results", "/outcome"],
    ])
    expect(steps[2].description).toBe("2 ranked")
    expect(steps[5].description).toBe("2 open · 1 quiet for 10+ days · 2 decided")
  })

  test("then every Job search command, with the page's own words", () => {
    const commands = applicationsOptions(SOME).filter((o) => o.category === "Commands")
    expect(commands.map((o) => commandOf(o.value))).toEqual(["/setup", "/scrape", "/rank", "/apply", "/interview", "/upskill", "/outcome", "/expand", "/html-report", "/add-portal", "/add-template", "/gmail-sync", "/notion-sync", "/reset"])
    expect(commands[0]).toMatchObject({ title: "/setup", description: "Build your candidate profile" })
  })

  test("before the page answers, the commands still show", () => {
    const options = applicationsOptions(undefined)
    expect(options.some((o) => o.category === "Job search · works today")).toBe(false)
    expect(options.filter((o) => o.category === "Commands")).toHaveLength(14)
  })

  test("every row is its own (a step and its command row are not the same row)", () => {
    // Found live: the list highlights each row whose value matches, so "1 Your profile" and
    // "/setup" lit up together.
    const values = applicationsOptions(SOME).map((o) => JSON.stringify(o.value))
    expect(new Set(values).size).toBe(values.length)
    expect(applicationsOptions(SOME).filter((o) => o.value.from === "step").map((o) => commandOf(o.value)).slice(0, 2)).toEqual(["/setup", "/scrape"])
  })

  test("You first: the study profile in the page's words (step 2a)", () => {
    const you = { citizenship: "Bangladesh", field: "Computer Science" }
    const first = applicationsOptions(SOME, you)[1]
    // Found live: a row titled "You" under the heading "You" said it twice; the row is the line itself.
    expect(first).toMatchObject({ title: "Citizen of Bangladesh · Computer Science", category: "You", value: { from: "you" } })
    expect(first.description).toBeUndefined()
    expect(applicationsOptions(SOME, {})[1].title).toBe("nothing yet: enter to add, or just ask Golaam")
    expect(commandOf(first.value)).toBe("")
  })

  test("its fields to change, each with what is saved or an example", () => {
    const fields = youFieldOptions({ citizenship: "Kenya" })
    expect(fields.map((f) => f.value)).toEqual(["citizenship", "now", "results", "tests", "want", "field", "where", "when", "budget"])
    expect(fields[0]).toEqual({ title: "Citizen of", value: "citizenship", description: "Kenya" })
    expect(fields[1].description).toBe("e.g. finishing HSC (science) in 2027")
  })

  test("the box first, as drawn: what are you after (step 2b)", () => {
    const [ask, you] = applicationsOptions(SOME, {})
    expect(ask).toMatchObject({ title: "› what are you after? a university, a course, a job…", value: { from: "ask" } })
    expect(ask.category).toBeUndefined()
    expect(you.category).toBe("You")
    expect(commandOf(ask.value)).toBe("")
  })

  test("the understood card as rows: what it understood, one question, Start, Change something", () => {
    const u = {
      kind: "road", title: "Your road to MIT", summary: "Undergraduate CS at MIT, autumn 2028.", forYou: "", reads: "MIT's own pages.", alsoCards: false,
      ask: { question: "Start in 2028, or a gap year?", choices: ["2028", "A gap year"], field: "when" }, learned: {}, jobQuery: "", saved: {},
    }
    const rows = understoodOptions(u, "Claude Opus 5.5")
    expect(rows.filter((r) => r.value.act === "none").map((r) => r.title)).toEqual(["Your road to MIT", "Undergraduate CS at MIT, autumn 2028.", "It will read: MIT's own pages."])
    expect(rows.filter((r) => r.category === "One thing first: Start in 2028, or a gap year?").map((r) => [r.title, r.value])).toEqual([
      ["2028", { act: "answer", question: "Start in 2028, or a gap year?", answer: "2028", field: "when" }],
      ["A gap year", { act: "answer", question: "Start in 2028, or a gap year?", answer: "A gap year", field: "when" }],
    ])
    // Found live: the terminal's list leaves out disabled rows altogether, so nothing here is disabled;
    // a Start that cannot run yet is not shown, its note is, with the cost.
    expect(rows.some((r) => r.disabled)).toBe(false)
    // Step 2c: a road starts, named and for what it understood, with its cost.
    expect(rows.find((r) => r.title === "Start")).toMatchObject({
      value: { act: "start", run: { kind: "road", topic: "Your road to MIT", target: "Undergraduate CS at MIT, autumn 2028." } },
      description: "About 10–15 min · ~30 AI calls on Claude Opus 5.5 · reads the official pages properly",
    })
    // Step 4: options start the same way, as a run of kind "options".
    const options = understoodOptions({ ...u, kind: "options", ask: null }, "")
    expect(options.find((r) => r.title === "Start")).toMatchObject({ value: { act: "start", run: { kind: "options", topic: "Your road to MIT", target: "Undergraduate CS at MIT, autumn 2028." } }, description: "About 3–5 min · ~10 AI calls" })
    expect(rows.at(-1)).toMatchObject({ title: "Change something", value: { act: "change" } })
    const job = understoodOptions({ ...u, kind: "job", ask: null, jobQuery: "data analyst Toronto" }, "")
    expect(job.find((r) => r.title === "Start")).toMatchObject({ value: { act: "start", send: "/scrape data analyst Toronto" }, description: "Job search's /scrape, with your words" })
  })

  test("Your roads after You (step 2c): each with where you are, or how it stands", () => {
    const jobs = [
      { dir: "d1", kind: "road", status: "done", topic: "Your road to MIT", started: 2, road: { title: "Your road to MIT", summary: "", unknowns: [], steps: [
        { title: "How MIT admits", status: "met", facts: [], forYou: "", next: null },
        { title: "Tests", status: "todo", facts: [], forYou: "SAT not taken.", next: { text: "Register for the SAT", by: "" } },
      ] } },
      { dir: "d2", kind: "road", status: "running", topic: "Your road to Oxford", started: 3, stage: "reading 4 of 16" },
      { dir: "d3", status: "done", topic: "A report", started: 4 },
    ]
    const rows = applicationsOptions(SOME, {}, jobs).filter((o) => o.category === "Your roads")
    expect(rows.map((r) => [r.title, r.description, r.value])).toEqual([
      ["Your road to Oxford", "Working on it · reading 4 of 16 · Activity shows what it reads", { from: "road", dir: "d2" }],
      ["Your road to MIT", "● Tests · Next: Register for the SAT", { from: "road", dir: "d1" }],
    ])
    // Followed (step 2d): said on its row.
    const followed = applicationsOptions(SOME, {}, [{ ...jobs[0]!, follow: { id: "s_x_000001", nextRunAt: null, done: [] } }]).find((o) => o.category === "Your roads")!
    expect(followed.description).toBe("● Tests · Next: Register for the SAT · following")
    const order = applicationsOptions(SOME, {}, jobs).map((o) => o.category)
    expect(order.indexOf("Your roads")).toBeGreaterThan(order.indexOf("You"))
    expect(order.indexOf("Your roads")).toBeLessThan(order.indexOf("Job search · works today"))
  })

  // Board "Unchecked dates" (D1a): the row carries the mark the page shows, right after the step: found live,
  // the list is narrower than the board drew and cut a row's end ("…test sitting, b"), mark and all.
  test("a road's row says when its next date is unchecked", () => {
    const road = { title: 'Your road to MIT', summary: '', unknowns: [], steps: [
      { title: 'Take the SAT or ACT in time', status: 'todo', facts: [], forYou: '', next: { text: 'Register for an SAT sitting', by: '2026-10-23', checked: false } },
    ] }
    const row = applicationsOptions(SOME, {}, [{ dir: 'd1', kind: 'road', status: 'done', topic: 'x', started: 1, road }]).find((o) => o.category === "Your roads")!
    const day = new Date(2026, 9, 23).toLocaleDateString(undefined, { day: "numeric", month: "short" })
    expect(row.description).toBe(`● Take the SAT or ACT in time · date unchecked · Next: Register for an SAT sitting, by ${day}`)
  })

  // Step 4: "Found for you" under Your roads, as the board drew it: each search's cards (open to you
  // first), its counts, "+ N more"; enter opens it; the page's words (sections/found.mjs).
  test("Found for you: each search's cards, its counts, and how many more", () => {
    const said = (quote: string, confirmed = true) => ({ text: "t", quote, source: 1, confirmed })
    // A deadline that is always ahead (15 Nov of next year): a fixed 2026-11-15 read "Closed" once that day passed.
    const ahead = new Date(new Date().getFullYear() + 1, 10, 15)
    const card = (name: string, over: Record<string, unknown> = {}) => ({ name, kind: "scholarship", provider: "", level: "", where: "", source: 1, url: "https://x.example/" + name.length, sourceKind: "official", trust: "strong", canApply: "yes", why: said("Applicants from all countries may apply."), funding: null, deadline: { ...said("Applications close on 15 November 2026."), by: `${ahead.getFullYear()}-11-15`, checked: true }, closed: false, warnings: [], ...over })
    const cards = [card("DAAD study scholarship"), card("B", { canApply: "unclear", why: said("x", false) }), card("C", { canApply: "no" }), card("D"), card("E")]
    const job = { dir: "f1", kind: "options", status: "done", topic: "master's in AI in Germany", started: new Date(2026, 9, 20).getTime(), options: { title: "", summary: "", cards, unknowns: [] } }
    const all = applicationsOptions(SOME, {}, [job])
    const found = all.filter((o) => String(o.category ?? "").startsWith("Found for you"))
    const day = new Date(2026, 9, 20).toLocaleDateString(undefined, { day: "numeric", month: "short" })
    expect(found[0]!.category).toBe(`Found for you · master's in AI in Germany · ${day}`)
    const nov15 = ahead.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" })
    expect(found.map((o) => o.title)).toEqual(["✓ DAAD study scholarship", "✓ D", "✓ E", "✓ 3 open to you · ? 1 unclear · ✗ 1 not open to you", "+ 2 more"])
    expect(found[0]!.description).toMatch(new RegExp(`^${nov15.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} · in \\d+ days$`))
    expect(found[0]!.value).toEqual({ from: "found", dir: "f1", name: "DAAD study scholarship" })
    expect(found[3]!.value).toEqual({ from: "found", dir: "f1" })
    // Under Your roads, above Job search.
    const order = all.map((o) => String(o.category ?? ""))
    expect(order.findIndex((c) => c.startsWith("Found for you"))).toBeLessThan(order.indexOf("Job search · works today"))
  })

  // Step 4e: a later look (keep looking) lists only its new cards, named as asked, since when.
  test("Found for you: a later look shows only what is new since", () => {
    const said = (quote: string) => ({ text: "t", quote, source: 1, confirmed: true })
    const card = (name: string, fresh: boolean) => ({ name, kind: "scholarship", provider: "", level: "", where: "", source: 1, url: "", sourceKind: "official", trust: "strong", canApply: "yes", why: said("All may apply."), funding: null, deadline: null, closed: false, warnings: [], fresh })
    const later = { dir: "f2", kind: "options", status: "done", topic: "master's in AI in Germany (update)", started: new Date(2026, 9, 21).getTime(), options: { title: "", summary: "", cards: [card("Old", false), card("New one", true)], unknowns: [], update: { since: "2026-10-14", fresh: 1, line: "1 new: New one" } } }
    const rows = applicationsOptions(SOME, {}, [later]).filter((o) => String(o.category ?? "").startsWith("Found for you"))
    const since = new Date(2026, 9, 14, 12).toLocaleDateString(undefined, { day: "numeric", month: "short" })
    expect(rows[0]!.category).toBe(`Found for you · master's in AI in Germany · new since ${since}`)
    expect(rows.map((o) => o.title)).toEqual(["✓ New one", "✓ 1 open to you"])
  })

  // Step 4: Tracking, one tracker, as the board drew it in the terminal; the rows' words come from the page's route.
  test("Tracking: each row with its status and next date; enter opens what it is", () => {
    const tracking = [
      { kind: "Road", name: "Your road to MIT", status: "step 2 of 9", next: "Register for the SAT by Nov 7", doing: "reminding you of 2 dated steps", ref: { type: "road", dir: "r1" } },
      { kind: "Scholarship", name: "DAAD study scholarship", status: "preparing", next: "Nov 15 · 25 days", doing: "reminds you Nov 8, Nov 14", ref: { type: "card", dir: "f1", name: "DAAD study scholarship", url: "https://daad.example/s", schedule: "s2" } },
      { kind: "Job", name: "Data analyst, Northwind", status: "interview", next: "Oct 24", doing: "/interview to prepare", ref: { type: "job" } },
    ]
    const rows = applicationsOptions(SOME, {}, [], tracking).filter((o) => o.category === "Tracking")
    expect(rows.map((o) => [o.title, o.description])).toEqual([
      ["● Your road to MIT", "step 2 of 9 · Register for the SAT by Nov 7"],
      ["● DAAD study scholarship", "preparing · Nov 15 · 25 days"],
      ["● Data analyst, Northwind", "interview · Oct 24"],
    ])
    expect(rows.map((o) => o.value)).toEqual([
      // Each its own row (found live: the list lights every row whose value is the same, so a tracked
      // road, card or job differs from its row under Your roads, Found for you or Job search).
      { from: "road", dir: "r1", tracked: true },
      { from: "found", dir: "f1", name: "DAAD study scholarship", tracked: true, watching: false },
      { from: "step", cmd: "/interview", tracked: true },
    ])
    // Below Found for you, above Job search.
    const order = applicationsOptions(SOME, {}, [], tracking).map((o) => String(o.category ?? ""))
    expect(order.indexOf("Tracking")).toBeLessThan(order.indexOf("Job search · works today"))
  })

  test("its title", () => {
    expect(applicationsTitle()).toBe("Applications")
  })
})

// Board "Prepare": a tracked card's checklist in the Next terminal, the page's own items (found.mjs foundSummary);
// a document still to send says ctrl+w writes it (/prepare), or "drafted" once its PDF is there: short,
// since the list cuts a long row (found live: the hint was lost); the list's foot names ctrl+w too.
describe("a tracked card's checklist", () => {
  test("ticks, notes, drafted; ctrl+w only on a document still to send", () => {
    const write = "/prepare motivation letter · DAAD · page https://www.daad.de/x · save to C:/d"
    const rows = checklistRows([
      { n: 1, text: "A letter of motivation", note: "", done: false, doc: { words: "motivation letter", drafted: true, write } },
      { n: 2, text: "Two references", note: "not found on the page", done: true },
      { n: 3, text: "Your CV, in Europass form", note: "", done: true, doc: { words: "academic CV", drafted: false, write: "/prepare academic CV · DAAD" } },
    ])
    expect(rows).toEqual([
      { title: "○ A letter of motivation", value: 1, description: "drafted", write },
      { title: "✓ Two references", value: 2, description: "not found on the page" },
      { title: "✓ Your CV, in Europass form", value: 3 },
    ])
    expect(checklistRows([{ n: 1, text: "A research proposal", note: "", done: false, doc: { words: "research proposal", drafted: false, write: "/prepare research proposal · X" } }])[0]).toEqual({ title: "○ A research proposal", value: 1, description: "ctrl+w writes it", write: "/prepare research proposal · X" })
  })
})

// Board "Prepare" (3), found live: a person written to opened a checklist titled "what to send", with the keys of an option.
describe("a tracked card's checklist words", () => {
  test("an option: what to send, its search's keys; a person: written to, a person's keys", () => {
    expect(checklistWords("options")).toEqual({ title: "what to send", read: "the cards, the sources; t, w, x, o, k" })
    expect(checklistWords("people")).toEqual({ title: "written to", read: "the people, their papers; e, t, x, o" })
  })
})
