import { describe, expect, test } from "bun:test"
import { numberParts, pairRows, stripRows, statsQuery } from "./stats-door"

// Board "Batch 1, drawn", D (D1a: no money): /stats in the Next terminal.
describe("/stats in the terminal", () => {
  test("asks the page's server for a period", () => {
    expect(statsQuery("30")).toBe("/api/stats?days=30")
    expect(statsQuery("all")).toBe("/api/stats")
  })

  test("the four numbers, the page's words", () => {
    expect(numberParts({ chats: 38, messages: 412, tokens: 2_900_000, activeDays: 19 })).toEqual([
      ["38", "chats"],
      ["412", "messages"],
      ["2.90M", "tokens"],
      ["19", "active days"],
    ])
    // One is one (seen live: "1 active days").
    expect(numberParts({ chats: 1, messages: 1, tokens: 5, activeDays: 1 })).toEqual([["1", "chat"], ["1", "message"], ["5", "tokens"], ["1", "active day"]])
  })

  test("84 days in 3 rows of 28: ● a day you used it, · a day you did not", () => {
    const rows = stripRows(Array.from({ length: 84 }, (_, i) => i === 83))
    expect(rows).toHaveLength(3)
    expect(rows[2].at(-1)).toBe("●")
    expect(rows.flat().filter((d) => d === "●")).toHaveLength(1)
  })

  test("models and tools side by side, as long as the longer list", () => {
    expect(pairRows([{ name: "nemotron", share: 61 }], [{ name: "webfetch", count: 88 }, { name: "read", count: 54 }])).toEqual([
      { model: "nemotron", share: "61%", tool: "webfetch", count: "88" },
      { model: "", share: "", tool: "read", count: "54" },
    ])
  })
})
