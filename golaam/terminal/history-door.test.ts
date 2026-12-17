import { describe, expect, test } from "bun:test"
import fs from "node:fs"
import path from "node:path"
import { historyQuery, hintLine, matchSpan, rowParts } from "./history-door"

// Board "Batch 1, drawn", B: Ctrl+R in the Next terminal (B1a, B2a).
describe("history search in the terminal", () => {
  test("asks the server for everything sent, page and terminal", () => {
    expect(historyQuery("nvid")).toBe("/api/history?q=nvid&limit=50")
    expect(historyQuery("a & b")).toBe("/api/history?q=a%20%26%20b&limit=50")
  })

  test("a row: the message on one line, clipped to fit, then when and where", () => {
    const now = Date.parse("2026-10-13T20:00:00Z")
    const row = rowParts({ text: "Nvidia talking about\ntheir chips, Meta talking about their models", at: now - 2 * 3_600_000, where: "page", title: "Hello" }, 60, now)
    expect(row.meta).toBe("2h ago · page")
    expect(row.text).toBe("Nvidia talking about their chips, Meta talki…")
    expect([...row.text].length + 2 + row.meta.length).toBeLessThanOrEqual(60)
    expect(rowParts({ text: "short", at: now - 60_000, where: null, title: "" }, 60, now)).toEqual({ text: "short", meta: "1m ago" })
  })

  test("the match is found in any case, for drawing it bold", () => {
    expect(matchSpan("Nvidia chips", "NVID")).toEqual({ before: "", match: "Nvid", after: "ia chips" })
    expect(matchSpan("Nvidia chips", "")).toEqual({ before: "Nvidia chips", match: "", after: "" })
  })

  test("the hint line is the page's", () => {
    expect(hintLine(3, 412)).toBe("↑ ↓ choose · Enter puts it in the box · Esc closes · 3 of 412 messages")
  })

  test("Ctrl+R is search now: rename chat moves to Ctrl+X W (/rename still works)", () => {
    const tui = JSON.parse(fs.readFileSync(path.join(import.meta.dir, "tui.json"), "utf8"))
    expect(tui.keybinds.session_rename).toBe("<leader>w")
  })
})
