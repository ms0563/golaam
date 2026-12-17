import { describe, expect, test } from "bun:test"
import { activity, estimateTokens, formatTokens, orbFrame, ORB_FRAMES, pickWord, shimmer, tail, WORDS } from "./working"

describe("the orb", () => {
  test("fills and empties, round and round", () => {
    expect(Array.from({ length: 9 }, (_, i) => orbFrame(i)).join("")).toBe("·•○●○•·•○")
    expect(orbFrame(-1)).toBe(ORB_FRAMES[ORB_FRAMES.length - 1])
  })
})

describe("the word", () => {
  test("one of Golaam's own, the same for the whole reply", () => {
    expect(WORDS as readonly string[]).toContain(pickWord(1791419764))
    expect(pickWord(42)).toBe(pickWord(42))
    expect(new Set(WORDS).size).toBe(WORDS.length)
  })

  test("the shimmer is a bright spot moving across it", () => {
    expect(shimmer("Brew", 3)).toEqual([2, 1, 0, 0])
    expect(shimmer("Brew", 5)).toEqual([0, 1, 2, 1])
    expect(shimmer("Brew", 0)).toEqual([0, 0, 0, 0])
  })
})

describe("what is really happening", () => {
  test("a running step, in plain words", () => {
    expect(activity([{ type: "tool", tool: "bash", state: { status: "running", input: { command: "npm test -- login\nmore" } } }])).toBe("running npm test -- login")
    expect(activity([{ type: "tool", tool: "read", state: { status: "running", input: { filePath: "C:\\w\\src\\session.ts" } } }])).toBe("reading session.ts")
    expect(activity([{ type: "tool", tool: "grep", state: { status: "pending", input: { pattern: "todo" } } }])).toBe('searching "todo"')
    expect(activity([{ type: "tool", tool: "golaam_memory", state: { status: "running", input: {} } }])).toBe("using golaam_memory")
  })

  test("thinking while a thought is open; writing while the answer comes; nothing between steps", () => {
    expect(activity([{ type: "reasoning", text: "hm", time: { start: 1 } }])).toBe("thinking")
    expect(activity([{ type: "reasoning", text: "hm", time: { start: 1, end: 2 } }])).toBeUndefined()
    expect(activity([{ type: "text", text: "Here" }])).toBe("writing")
    expect(activity([{ type: "tool", tool: "read", state: { status: "completed", input: {} } }])).toBeUndefined()
    expect(activity([])).toBeUndefined()
  })
})

describe("tokens and time", () => {
  test("about four characters a token, text and thinking only", () => {
    expect(estimateTokens([{ type: "text", text: "x".repeat(400) }, { type: "reasoning", text: "y".repeat(200) }, { type: "tool", text: "z".repeat(999) }])).toBe(150)
  })

  test("1.4k, 830, 12k", () => {
    expect(formatTokens(1400)).toBe("1.4k")
    expect(formatTokens(830)).toBe("830")
    expect(formatTokens(12_345)).toBe("12k")
    expect(formatTokens(2000)).toBe("2k")
  })

  test("seconds; tokens after three seconds; how to stop", () => {
    expect(tail({ elapsedMs: 2500, tokens: 900, interrupt: 0 })).toBe("(2s · esc to stop)")
    expect(tail({ elapsedMs: 12_000, tokens: 1400, interrupt: 0 })).toBe("(12s · ↓ 1.4k tokens · esc to stop)")
    expect(tail({ elapsedMs: 12_000, tokens: 1400, interrupt: 1 })).toBe("(12s · ↓ 1.4k tokens · esc again to stop)")
  })
})
