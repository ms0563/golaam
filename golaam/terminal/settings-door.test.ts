import { describe, expect, test } from "bun:test"
import { addFallbackOptions, fallbackOptions, fallbackText, moveFallback, sendOptions, settingsOptions, spendSummary, telegramText, type Telegram } from "./settings-door"

const fallbacks = [
  { provider: "openai", model: "gpt-5.1", label: "ChatGPT" },
  { provider: "google", model: "gemini-3.1-flash-lite", label: "Gemini", benchedUntil: 0 },
]
const telegram: Telegram = { connected: true, bot: { username: "golaam_bot", name: "Golaam" }, owner: { name: "Sam" }, sends: { new: false, needsYou: true, finished: true, chat: false } }

describe("the /settings list, as board 6", () => {
  test("here, then the page's places", () => {
    const spend = { settings: { amount: 5, period: "day", providers: ["openrouter"] }, providers: [{ id: "openrouter", name: "OpenRouter" }] }
    expect(settingsOptions(fallbacks, telegram, spend).map((o) => [o.category, o.title, o.description])).toEqual([
      ["Here", "Fallbacks", "· ChatGPT, then Gemini"],
      ["Here", "Telegram", "· connected · paired with Sam · sends: needs you, work it finished"],
      ["Here", "Set up Golaam again", "· /setup-golaam"],
      ["Here", "Update Golaam", "· /update-golaam"],
      ["On the page (opens it there)", "Your mail →", "· could not be read"],
      ["On the page (opens it there)", "Plugins →", undefined],
      ["On the page (opens it there)", "Pictures, videos and voices →", undefined],
      ["On the page (opens it there)", "Workspaces →", "· the folder chip by the chat box"],
      ["On the page (opens it there)", "Telegram pairing →", undefined],
      // Board "Batch 2, drawn", C: the spend warning's form is Settings › Usage on the page.
      ["On the page (opens it there)", "Spend warning →", "· $5 a day · OpenRouter"],
    ])
  })
  // Board "Mail at the desk" (M2a): Your mail, set on the page (Settings › Your mail), says what it may do.
  test("Your mail: the first of the page's places, the mailbox and what Golaam may do with it", () => {
    const rows = settingsOptions(fallbacks, telegram, undefined, { account: { address: "ana@uni.example" }, passwordSet: true })
    const mail = rows.find((o) => o.title === "Your mail →")
    expect(mail).toMatchObject({ category: "On the page (opens it there)", description: "· ana@uni.example · reads, drafts, sends on your yes", value: { kind: "page", where: "settings:mail" } })
    expect(rows.indexOf(mail!)).toBe(rows.findIndex((o) => o.category === "On the page (opens it there)"))
    expect(settingsOptions(fallbacks, telegram, undefined, { account: null, passwordSet: false }).find((o) => o.title === "Your mail →")?.description).toBe("· not set")
  })
  test("the spend warning, in a line: off until a provider is ticked", () => {
    expect(spendSummary(undefined)).toBe("could not be read")
    expect(spendSummary({ settings: { amount: 5, period: "day", providers: [] }, providers: [] })).toBe("off")
    expect(spendSummary({ settings: { amount: 50, period: "month", providers: ["a", "b"] }, providers: [{ id: "a", name: "A" }, { id: "b", name: "B" }] })).toBe("$50 a month · A, B")
  })
  test("no fallbacks, no Telegram", () => {
    expect(fallbackText([])).toBe("none: Golaam asks each time")
    expect(telegramText({ connected: false, sends: {} })).toBe("not connected")
    expect(telegramText(undefined)).toBe("could not be read")
  })
})

describe("fallbacks", () => {
  const now = new Date(2026, 9, 8, 15, 0).getTime()
  test("in their order, a resting one says until when, then add one", () => {
    const rows = fallbackOptions([fallbacks[0], { ...fallbacks[1], benchedUntil: now + 3600_000 }], now)
    expect(rows.map((r) => r.title)).toEqual(["1. ChatGPT", "2. Gemini", "+ Add a fallback…"])
    expect(rows[1].description).toContain("gemini-3.1-flash-lite · resting until ")
  })
  test("moved with the page's own move; adding offers only what is not in the list", () => {
    expect(moveFallback(fallbacks, 1, -1).map((f) => f.provider)).toEqual(["google", "openai"])
    expect(moveFallback(fallbacks, 0, -1)).toEqual(fallbacks)
    const models = [
      { provider: "openai", label: "ChatGPT", model: "gpt-5.1" },
      { provider: "openai", label: "ChatGPT", model: "gpt-5.1-mini" },
    ]
    expect(addFallbackOptions(models, fallbacks).map((o) => [o.category, o.title])).toEqual([["ChatGPT", "gpt-5.1-mini"]])
  })
})

describe("Telegram's sends", () => {
  test("the page's four, each on or off", () => {
    expect(sendOptions(telegram).map((o) => o.title)).toEqual(["○ New", "● Needs you", "● Work it finished", "○ Chat with Golaam"])
  })
})
