import { describe, expect, test } from "bun:test"
import { contextOf, fitParts, planText, SEPARATOR, shortUrl, whereText, updateText } from "./status"

const tokens = (input: number, output: number) => ({ input, output, reasoning: 0, cache: { read: 0, write: 0 } })
// A 1,000-token window that answers in at most 100: OpenCode tidies it up at 900 (session/overflow.ts).
const providers = [{ id: "acme", models: { m1: { limit: { context: 1000, output: 100 } } } }]

// Board "Batch 1, drawn", A (the user, 2026-10-13: "100% = tidy-up"): the same number the page shows.
describe("contextOf", () => {
  test("the last answer's tokens against where OpenCode tidies the chat up, counted as OpenCode counts them", () => {
    const messages = [
      { role: "user" },
      { role: "assistant", providerID: "acme", modelID: "m1", tokens: tokens(100, 50) },
      { role: "user" },
      { role: "assistant", providerID: "acme", modelID: "m1", tokens: { input: 200, output: 40, reasoning: 10, cache: { read: 30, write: 20 } } },
    ]
    // 290 of 900 (reasoning is not counted, as in isOverflow).
    expect(contextOf(messages, providers)).toMatchObject({ percent: 32, level: "calm", used: 290, tidyAt: 900, window: 1000 })
  })

  test("an answer still being written (no output yet) is skipped", () => {
    const messages = [
      { role: "assistant", providerID: "acme", modelID: "m1", tokens: tokens(100, 50) },
      { role: "assistant", providerID: "acme", modelID: "m1", tokens: tokens(900, 0) },
    ]
    expect(contextOf(messages, providers)?.percent).toBe(17)
  })

  test("amber from 70%, red from 90%", () => {
    const at = (input: number) => contextOf([{ role: "assistant", providerID: "acme", modelID: "m1", tokens: tokens(input, 10) }], providers)
    expect(at(640)?.level).toBe("warm")
    expect(at(800)?.level).toBe("hot")
  })

  test("nothing to say before the first answer, or without the model's window", () => {
    expect(contextOf([], providers)).toBeUndefined()
    expect(contextOf([{ role: "assistant", providerID: "x", modelID: "y", tokens: tokens(1, 1) }], providers)).toBeUndefined()
  })
})

describe("planText", () => {
  test("Claude on the plan: the weekly window", () => {
    const usage = {
      plan: "Claude (your plan)",
      buckets: [
        { label: "5-hour limit", percent: 40 },
        { label: "Weekly · all models", percent: 12 },
      ],
      note: null,
    }
    expect(planText(usage)).toBe("plan: 12% of this week")
  })

  test("another provider's first meter, as the page labels it", () => {
    expect(planText({ plan: "pay as you go", buckets: [{ label: "Credit used", percent: 30 }], note: null })).toBe("Credit used: 30%")
  })

  test("no meters (a note only, or no answer): nothing", () => {
    expect(planText({ plan: null, buckets: [], note: "NVIDIA does not publish usage." })).toBeUndefined()
    expect(planText(undefined)).toBeUndefined()
    expect(planText({ plan: null, buckets: [{ label: "x", percent: null }], note: null })).toBeUndefined()
  })
})

describe("fitParts", () => {
  const parts = ["● Golaam", "Claude Opus 5.5", "context 6%", "plan: 12% of this week", "page at 127.0.0.1:3747"]
  const width = (list: string[]) => list.join(SEPARATOR).length + 2

  test("everything when it fits; empty pieces left out", () => {
    expect(fitParts([...parts.slice(0, 3), undefined, parts[4]], 200)).toEqual([parts[0], parts[1], parts[2], parts[4]])
    expect(fitParts(parts, width(parts))).toEqual(parts)
  })

  test("too narrow: the page's address goes first, then the plan, then the context; ● Golaam stays", () => {
    expect(fitParts(parts, width(parts) - 1)).toEqual(parts.slice(0, 4))
    expect(fitParts(parts, width(parts.slice(0, 3)))).toEqual(parts.slice(0, 3))
    expect(fitParts(parts, 5)).toEqual([parts[0]])
  })
})

test("shortUrl", () => {
  expect(shortUrl("http://127.0.0.1:3747/")).toBe("127.0.0.1:3747")
})

test("modelText: the model, and its effort level when one is set", async () => {
  const { modelText } = await import("./status")
  expect(modelText({ name: "Claude Opus 5.5", variant: "high" })).toBe("Claude Opus 5.5 · high")
  expect(modelText({ name: "Claude Opus 5.5" })).toBe("Claude Opus 5.5")
  expect(modelText(undefined)).toBeUndefined()
})

// Board "Where Golaam is working" v2: one word right after "Golaam".
describe("whereText", () => {
  test("online, on this computer, or offline when it thinks online with no internet", () => {
    expect(whereText({ where: "online", internet: "online" })).toBe("online")
    expect(whereText({ where: "online", internet: "unknown" })).toBe("online")
    expect(whereText({ where: "online", internet: "offline" })).toBe("offline")
    expect(whereText({ where: "local", internet: "offline" })).toBe("on this computer")
    expect(whereText(undefined)).toBeUndefined()
  })
  test("a narrow bar keeps it: parts go from the end", () => {
    expect(fitParts(["● Golaam", "offline", "Nemotron Ultra", "context 12%"], 40)).toEqual(["● Golaam", "offline", "Nemotron Ultra"])
  })
})

describe("a newer Golaam in the bar", () => {
  test("said with the command that gets it; nothing when there is none or the page did not say", () => {
    expect(updateText({ available: true })).toBe("new Golaam: /update-golaam")
    expect(updateText({ available: false })).toBeUndefined()
    expect(updateText(undefined)).toBeUndefined()
  })
})
