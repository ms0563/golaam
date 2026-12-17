import { describe, expect, test } from "bun:test"
// The page's own list and agent rule: the terminal must never drift from them (one road).
import { MODES as PAGE_MODES, modeAgent as pageModeAgent } from "../web-ui/routes/opencode-modes.mjs"
import { isMode, LOOK, modeAgent, MODES, nextMode, type Mode } from "./modes"

describe("the terminal's modes are the page's", () => {
  test("the same five modes", () => {
    expect([...MODES].sort() as string[]).toEqual([...PAGE_MODES].sort())
  })

  test("the same agent for each", () => {
    for (const mode of MODES) expect(modeAgent(mode)).toBe(pageModeAgent(mode))
  })

  test("named as the page names them (its Mode picker)", async () => {
    const html = await Bun.file(new URL("../web-ui/public/index.html", import.meta.url)).text()
    for (const mode of MODES) expect(html).toContain(`<option value="${mode}">${LOOK[mode].label}</option>`)
  })
})

describe("shift+tab", () => {
  test("goes round in the old Golaam's order, Never ask last, then back to the start", () => {
    const seen: Mode[] = ["default"]
    for (let i = 0; i < 5; i++) seen.push(nextMode(seen[seen.length - 1]))
    expect(seen).toEqual(["default", "acceptEdits", "plan", "bypassPermissions", "dontAsk", "default"])
  })
})

test("isMode", () => {
  expect(isMode("plan")).toBe(true)
  expect(isMode("auto")).toBe(false)
  expect(isMode(undefined)).toBe(false)
})
