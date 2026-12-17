import { describe, expect, test } from "bun:test"
import { fileRows, filesQuery, filesTitle, openBody, type ChatFile } from "./files-door"

// Board "Batch 2, drawn", E (E1a): /files in the Next terminal.
const files: ChatFile[] = [
  { path: "C:/p/src/app.ts", shown: "src/app.ts", how: "changed", additions: 12, deletions: 3, old: false, at: 3, canOpen: true },
  { path: "C:/p/notes/plan.md", shown: "notes/plan.md", how: "read", additions: 0, deletions: 0, old: false, at: 2, canOpen: true },
  { path: "C:/p/old/draft.md", shown: "old/draft.md", how: "read", additions: 0, deletions: 0, old: true, at: 1, canOpen: true },
  { path: "C:/p/run.ps1", shown: "run.ps1", how: "changed", additions: 1, deletions: 0, old: false, at: 1, canOpen: false },
]

describe("/files in the terminal", () => {
  test("the title with the count; a row per file: its tag, its name, the +/- or that only a summary is left", () => {
    expect(filesTitle(4)).toBe("Files in this chat · 4")
    const rows = fileRows(files)
    expect(rows[0]).toMatchObject({ tag: "changed", title: "src/app.ts", footer: "+12 −3", old: false })
    expect(rows[1]).toMatchObject({ tag: "read", title: "notes/plan.md", footer: "" })
    expect(rows[2]).toMatchObject({ tag: "read", title: "old/draft.md", footer: "before the tidy-up: summary only", old: true })
  })
  test("enter opens a document in its own program; a program is shown in its folder", () => {
    expect(openBody(files[0], { sessionID: "ses_abcdefgh", directory: "C:/p" })).toEqual({ session: "ses_abcdefgh", directory: "C:/p", path: "C:/p/src/app.ts", action: "open" })
    expect(openBody(files[3], { sessionID: "ses_abcdefgh" })).toEqual({ session: "ses_abcdefgh", path: "C:/p/run.ps1", action: "reveal" })
  })
  test("asks the page's server for this chat, in its folder", () => {
    expect(filesQuery({ sessionID: "ses_abcdefgh", directory: "C:/p" })).toBe("session=ses_abcdefgh&directory=C%3A%2Fp")
  })
})
