import { describe, expect, test } from "bun:test"
import { colorBody, colorOf, colorRows } from "./color-door"

// Board "Batch 3, drawn", A (A1a): /color in the Next terminal.
describe("/color in the terminal", () => {
  test("the six colours, then none; the chat's own marked", () => {
    const rows = colorRows("blue")
    expect(rows.map((r) => [r.title, r.value, r.hex])).toEqual([
      ["blue", "blue", "#82aaff"],
      ["green", "green", "#7fd88f"],
      ["gold", "gold", "#d4ae58"],
      ["violet", "violet", "#c792ea"],
      ["orange", "orange", "#f0a35e"],
      ["red", "red", "#e06c75"],
      ["none", "none", undefined],
    ])
    expect(rows[0].description).toBe("this chat's now")
    expect(rows[1].description).toBeUndefined()
  })
  test("a chat's colour from its own slot, or none", () => {
    expect(colorOf({ golaamColor: "violet" })).toBe("#c792ea")
    expect(colorOf({ golaamColor: "pink" })).toBeUndefined()
    expect(colorOf(undefined)).toBeUndefined()
  })
  test("what goes to the page's server", () => {
    expect(colorBody("red", { sessionID: "ses_abcdefgh", directory: "C:/p" })).toEqual({ session: "ses_abcdefgh", directory: "C:/p", color: "red" })
  })
})
