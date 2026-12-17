import { describe, expect, test } from "bun:test"
import { pieceRows, statusLineQuery, togglePiece } from "./status-line-door"

// Board "Batch 3, drawn", B (B1c): /statusline in the Next terminal.
describe("/statusline in the terminal", () => {
  const settings = { pieces: ["branch"], command: "" }
  test("a row per piece, on or off, with an example; then your own command", () => {
    const rows = pieceRows(settings)
    expect(rows.map((r) => r.title)).toEqual(["● Git branch", "○ Folder", "○ Time", "○ Tokens today", "○ A command…"])
    expect(rows[0].description).toBe("⎇ main")
    expect(rows[4]).toMatchObject({ value: "command", description: "its first line" })
    expect(pieceRows({ pieces: [], command: "git log -1 --format=%s" })[4]).toMatchObject({ title: "● A command…", description: "git log -1 --format=%s" })
  })
  test("enter turns a piece on or off, keeping the others", () => {
    expect(togglePiece(settings, "time")).toEqual({ pieces: ["branch", "time"], command: "" })
    expect(togglePiece(settings, "branch")).toEqual({ pieces: [], command: "" })
  })
  test("asks for this chat's folder, or the folder the terminal opened in", () => {
    expect(statusLineQuery({ sessionID: "ses_abcdefgh", directory: "C:/p" })).toBe("session=ses_abcdefgh&directory=C%3A%2Fp")
    expect(statusLineQuery({ directory: "C:/p" })).toBe("directory=C%3A%2Fp")
  })
})
