import { describe, expect, test } from "bun:test"
import { cardChoices, cardNotes, oneCardPerChat } from "./fallback-card"
// @ts-ignore the page's own words for a time
import { shortWhen } from "../web-ui/public/sections/scheduled.mjs"

describe('the fallback card in the Next terminal (board "Fallback, compared")', () => {
  const now = new Date(2026, 9, 8, 15, 0).getTime()
  const card = {
    failedLabel: "NVIDIA NIM · nemotron",
    cause: "NVIDIA NIM is limiting requests (429). It tried 5 times over a minute.",
    currentProviderName: "NVIDIA NIM",
    models: Array.from({ length: 43 }, (_, i) => `m${i}`),
    providers: [
      { provider: "openrouter", label: "OpenRouter", model: "nemotron-3-super-120b:free" },
      { provider: "google", label: "Gemini (Google)", model: "gemini-3.1-flash-lite" },
    ],
    claude: { provider: "claude-plan", label: "Claude (your plan)", model: null, disabled: "needs sign-in" },
    local: { provider: "ollama", label: "On this computer (Ollama)", model: "qwen2.5:7b" },
    retryAt: now + 100 * 60_000,
  }
  test("the rows as drawn, in order; Claude greyed with why", () => {
    expect(cardChoices(card, now).map((r) => [r.label, r.note ?? "", r.greyed ?? false])).toEqual([
      ["OpenRouter · nemotron-3-super-120b:free", "", false],
      ["Gemini (Google) · gemini-3.1-flash-lite", "", false],
      ["Claude (your plan)", "needs sign-in: /accounts", true],
      ["On this computer (Ollama) · qwen2.5:7b", "", false],
      ["Use a different model on NVIDIA NIM…", "43 available, or type one", false],
      ["Add a provider or key…", "your message waits", false],
      ["Retry on NVIDIA NIM", `ready at ${shortWhen(now + 100 * 60_000, now)}`, false],
      ["Cancel", "answer nothing", false],
    ])
  })
  test("the old warning and your pick sticking, as drawn", () => {
    const notes = cardNotes()
    expect(notes[0]).toContain("hands the new model a conversation it didn't write")
    expect(notes[1]).toContain("Your pick becomes your model from now on")
    expect(notes).toHaveLength(2)
  })
  test("one card per chat: the engine's second report of the same failure asks nothing (live: a model it doesn't know is reported twice)", () => {
    const cards = oneCardPerChat()
    expect([cards.claim("ses_a"), cards.claim("ses_a"), cards.claim("ses_b")]).toEqual([true, false, true])
    cards.release("ses_a")
    expect(cards.claim("ses_a")).toBe(true)
  })
  test("Ollama not running: greyed with why; nothing else offered: another model, add, retry, cancel", () => {
    const rows = cardChoices({ failedLabel: "x", cause: "y", currentProviderName: "Groq", local: { provider: "ollama", label: "On this computer (Ollama)", model: null, disabled: "Ollama is not running" } }, now)
    expect(rows.map((r) => [r.kind, r.note])).toEqual([
      ["greyed", "Ollama is not running"],
      ["model", "type one"],
      ["add", "your message waits"],
      ["retry", "same model"],
      ["cancel", "answer nothing"],
    ])
  })
})
