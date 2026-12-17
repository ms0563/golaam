import { describe, expect, test } from "bun:test"
import { ago, changeResult, memoryChange, memoryOptions } from "./memory-door"
import { workspaceFor } from "./page"

describe("workspaceFor: this folder as one of Golaam's workspaces", () => {
  const list = [
    { id: "golaam", name: "Golaam", path: "C:\\Users\\me\\Golaam", isDefault: true },
    { id: "w1", name: "golaam-next", path: "C:\\Softwares\\golaam-next" },
  ]
  test("the same folder, whatever the case or a trailing slash on Windows", () => {
    expect(workspaceFor("c:\\softwares\\Golaam-Next\\", list, "win32")?.id).toBe("w1")
  })
  test("another folder is none (not a parent, not a child)", () => {
    expect(workspaceFor("C:\\Softwares", list, "win32")).toBeUndefined()
    expect(workspaceFor("C:\\Softwares\\golaam-next\\src", list, "win32")).toBeUndefined()
  })
})

describe("ago: a fact's day as board 6 shows it", () => {
  const now = new Date(2026, 9, 7, 23, 30)
  test("today, yesterday, days, weeks, months", () => {
    expect(["2026-10-07", "2026-10-06", "2026-10-05", "2026-09-16", "2026-07-01"].map((d) => ago(d, now))).toEqual([
      "today",
      "yesterday",
      "2 days ago",
      "3 weeks ago",
      "3 months ago",
    ])
  })
  test("no day, or not a day: nothing", () => {
    expect(ago(undefined, now)).toBe("")
    expect(ago("soon", now)).toBe("")
  })
})

describe("memoryOptions: the /memory list", () => {
  const now = new Date(2026, 9, 7)
  const list = {
    about: { facts: [{ text: "Prefers short answers", from: "chat", on: "2026-10-05" }] },
    work: { notes: [{ text: "Tests: bun test in golaam/web-ui", line: "- Tests: bun test in golaam/web-ui", on: "2026-10-07" }] },
  }
  test("about you, then this project, each with a way to add", () => {
    const rows = memoryOptions(list, { id: "w1", name: "golaam-next", path: "C:\\x" }, "golaam-next", now)
    expect(rows.map((r) => [r.category, r.title, r.description])).toEqual([
      ["About you", "Prefers short answers", "· 2 days ago"],
      ["About you", "+ Remember something about you…", undefined],
      ["This project · golaam-next", "Tests: bun test in golaam/web-ui", "· today"],
      ["This project · golaam-next", "+ A note for this project…", undefined],
    ])
    expect(rows[2].value).toEqual({ kind: "note", text: "Tests: bun test in golaam/web-ui", line: "- Tests: bun test in golaam/web-ui" })
  })
  test("a folder Golaam does not know: no notes, a way to make it a project", () => {
    const rows = memoryOptions(list, undefined, "elsewhere", now)
    expect(rows.filter((r) => r.category === "This project · elsewhere").map((r) => r.value.kind)).toEqual(["addWorkspace"])
  })
})

describe("memoryOptions: how you like things done (board 5.4)", () => {
  test("after about you: each skill, when it is used and when it was learned; nothing to add here (they come from chats)", () => {
    const now = new Date(2026, 9, 7)
    const list = {
      about: { facts: [] },
      ways: { skills: [{ name: "cover-letters", title: "Cover letters", when: "when writing a cover letter", text: "Short.", from: "chat", on: "2026-10-05" }] },
      work: { notes: [] },
    }
    const rows = memoryOptions(list, undefined, "x", now)
    expect(rows.map((r) => [r.category, r.title, r.description])).toEqual([
      ["About you", "+ Remember something about you…", undefined],
      ["How you like things done", "Cover letters", "when writing a cover letter · 2 days ago"],
      ["This project · x", "+ Make this folder a project, to keep notes for it", undefined],
    ])
    expect(rows[1].value).toEqual({ kind: "skill", name: "cover-letters", text: "Cover letters" })
    expect(memoryChange(rows[1].value, "forget")).toEqual({ op: "forgetSkill", name: "cover-letters" })
    expect(memoryChange(rows[1].value, "change", "x")).toBeUndefined()
  })
})

describe("memoryChange: what the page's memory route is sent", () => {
  const fact = { kind: "fact", text: "Prefers short answers" } as const
  const note = { kind: "note", text: "Tests", line: "- Tests" } as const
  test("a fact is changed or forgotten by its whole text; a note forgotten by its line", () => {
    expect(memoryChange(fact, "change", " Prefers very short answers ")).toEqual({ op: "edit", fact: "Prefers short answers", text: "Prefers very short answers" })
    expect(memoryChange(fact, "forget")).toEqual({ op: "forget", fact: "Prefers short answers" })
    expect(memoryChange(note, "forget")).toEqual({ op: "forgetNote", line: "- Tests" })
  })
  test("new: about you, or for this project", () => {
    expect(memoryChange({ kind: "newFact" }, "new", "Lives in UTC+6")).toEqual({ op: "remember", text: "Lives in UTC+6" })
    expect(memoryChange({ kind: "newNote" }, "new", "Uses bun")).toEqual({ op: "rememberNote", text: "Uses bun" })
  })
  test("nothing to send: empty, unchanged, a note changed, an add row forgotten", () => {
    expect(memoryChange(fact, "change", "  ")).toBeUndefined()
    expect(memoryChange(fact, "change", "Prefers short answers")).toBeUndefined()
    expect(memoryChange(note, "change", "x")).toBeUndefined()
    expect(memoryChange({ kind: "newFact" }, "forget")).toBeUndefined()
  })
})

describe("changeResult: the store's own words", () => {
  test("refused, done, or no word", () => {
    expect(changeResult({ change: { ok: false, message: "Not saved: it looks like a key." } })).toEqual({ ok: false, message: "Not saved: it looks like a key." })
    expect(changeResult({ change: { ok: true, message: "Remembered." } })).toEqual({ ok: true, message: "Remembered." })
    expect(changeResult({})).toEqual({ ok: true, message: "Saved." })
  })
})
