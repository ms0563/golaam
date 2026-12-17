import { describe, expect, test } from "bun:test"
import { contextQuery, dotRows, legendRows, NOTICE_ONCE } from "./context-door"

// Board "Batch 1, drawn", A: /context in the Next terminal, drawn with ● and ○ (the two symbols proven in the user's console).
const parts = [
  { key: "instructions", label: "Instructions (Golaam's and the engine's)", tokens: 4_200, about: true },
  { key: "tools", label: "Tools it can use (16)", tokens: 8_200, about: true },
  { key: "memory", label: "Your memory", tokens: 600, about: true },
  { key: "conversation", label: "This conversation", tokens: 77_000, about: true },
  { key: "free", label: "Free", tokens: 9_072, about: true },
  { key: "kept", label: "Kept free so the tidy-up has room", tokens: 32_000, about: false },
]

describe("/context in the terminal", () => {
  test("asks the server for this chat, in its folder", () => {
    expect(contextQuery("ses_abc123", "C:\\Users\\me\\desk")).toBe("/api/context?session=ses_abc123&directory=C%3A%5CUsers%5Cme%5Cdesk")
    expect(contextQuery("ses_abc123")).toBe("/api/context?session=ses_abc123")
  })

  test("80 dots in 4 rows of 20: ● for what is used, ○ for what is still free", () => {
    const rows = dotRows(parts)
    expect(rows).toHaveLength(4)
    expect(rows.every((r) => r.length === 20)).toBe(true)
    const flat = rows.flat()
    expect(flat[0]).toEqual({ key: "instructions", dot: "●" })
    expect(flat.at(-1)).toEqual({ key: "kept", dot: "○" })
    expect(flat.filter((d) => d.key === "free").every((d) => d.dot === "○")).toBe(true)
  })

  test("the legend: a dot, the part, and its number (about, where Golaam estimates)", () => {
    expect(legendRows(parts).map((r) => [r.dot, r.label, r.value])).toEqual([
      ["●", "Instructions (Golaam's and the engine's)", "about 4,200"],
      ["●", "Tools it can use (16)", "about 8,200"],
      ["●", "Your memory", "about 600"],
      ["●", "This conversation", "about 77,000"],
      ["○", "Free", "about 9,072"],
      ["○", "Kept free so the tidy-up has room", "32,000"],
    ])
  })

  test("the notice is once per chat", () => {
    const once = NOTICE_ONCE()
    expect(once.shouldShow("ses_a", 86)).toBe(true)
    expect(once.shouldShow("ses_a", 88)).toBe(true)
    once.sent("ses_a")
    expect(once.shouldShow("ses_a", 95)).toBe(false)
    expect(once.shouldShow("ses_b", 84)).toBe(false)
    // A message sent before it ever showed does not use it up.
    once.sent("ses_b")
    expect(once.shouldShow("ses_b", 86)).toBe(true)
  })
})
