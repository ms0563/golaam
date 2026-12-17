// The first setup in the Next terminal (board "First setup" v2, page 3): the page's groups and ways, as rows.
import { describe, expect, test } from "bun:test"
import { accountsLead } from "./accounts-door"
import { checkWords, connectedNow, freeOptions, groupOptions, localLines, localText, payOptions, SETUP_TITLE } from "./first-setup-door"
import type { Account, KeyRow } from "./accounts-door"

const account = (id: string, label: string, connected = false, extra: Partial<Account> = {}): Account => ({ id, label, connected, detail: "", provider: id, ...extra })
const key = (id: string, label: string, connected = false): KeyRow => ({ id, label, group: "Chat models", purpose: "", keys: [], connected })

describe("the Next terminal's Set up Golaam", () => {
  test("step 1: the page's four groups, by what you have; nothing connected, no Continue", () => {
    const rows = groupOptions(false, [account("local", "Ollama")], [], 328)
    expect(SETUP_TITLE(1)).toBe("Set up Golaam · step 1 of 3")
    expect(rows.map((r) => r.title)).toEqual(["Free (recommended)", "I already pay for an AI", "On this computer", "More: 328 providers"])
    expect(rows[0].description).toBe("· Google Gemini · NVIDIA · OpenRouter")
    expect(rows[2].description).toBe("· Ollama is not running on this computer")
  })

  test("something can answer: Continue first, naming it (ChatGPT Web never counts)", () => {
    const accounts = [account("copilot", "GitHub Copilot", true), account("chatgpt", "ChatGPT Web", true)]
    expect(connectedNow(true, accounts, [key("nvidia", "NVIDIA NIM", true)])).toEqual(["Claude (your plan)", "GitHub Copilot", "NVIDIA NIM"])
    expect(groupOptions(false, accounts, [])[0]).toMatchObject({ title: "Continue", value: { kind: "continue" }, description: "· connected now: GitHub Copilot" })
  })

  test("the free ways are key rows; the paid ones sign-ins, Claude's own, and Add a provider", () => {
    expect(freeOptions([key("gemini", "Gemini", true)]).map((r) => r.title)).toEqual(["● Google Gemini (recommended)", "NVIDIA", "OpenRouter"])
    expect(payOptions(false, [account("chatgpt-plan", "ChatGPT", false)]).map((r) => r.value)).toEqual([
      { kind: "account", id: "chatgpt-plan" },
      { kind: "claude" },
      { kind: "account", id: "copilot" },
      { kind: "add" },
    ])
  })

  test("On this computer: Ollama's models, or plain words and its page (Golaam does not install it)", () => {
    expect(localText(account("local", "Ollama", true, { detail: "2 models" }), ["llama3.2", "qwen3"])).toBe("Ollama found, with 2 models: llama3.2, qwen3. Pick one with /models to use it.")
    expect(localText(undefined, [])).toContain("https://ollama.com/download")
  })

  // Board "models for this computer", Terminal (D4, A): words only; browsing and installing are on the page.
  test("On this computer: this computer, the best model here first, how the others run, where to get more", () => {
    const fits = {
      "qwen2.5:7b": { fit: "fits", words: "Fits this computer · best here" },
      "gpt-oss:20b": { fit: "runs", words: "Runs slowly here: too big for the 6 GB card" },
    }
    expect(localLines(account("local", "Ollama", true), ["gpt-oss:20b", "qwen2.5:7b", "mine:latest"], { computer: "GeForce GTX 1060 · 6 GB, 16 GB memory", fits })).toEqual([
      "Ollama found. This computer: GeForce GTX 1060 · 6 GB, 16 GB memory.",
      "Best here: qwen2.5:7b (fits this computer).",
      "gpt-oss:20b runs slowly here: too big for the 6 GB card.",
      "Also: mine:latest.",
      "Pick one with /models. To browse and install more: the page, Settings › Accounts & models › Models for this computer.",
    ])
    expect(localLines(account("local", "Ollama", true, { detail: "no models yet" }), [])).toEqual([
      "Ollama: no models yet.",
      "To install a model that fits this computer: the page, Settings › Accounts & models › Models for this computer.",
    ])
  })

  test("a saved key's one check, in the page's words", () => {
    expect(checkWords("Gemini", { ok: true, ms: 1400 })).toBe("✓ Gemini answered in 1.4 s. It works.")
    expect(checkWords("Gemini", { ok: false, words: "the key was refused" })).toBe("Gemini did not answer: the key was refused. Copy the key again, the whole line, and paste it again.")
    expect(checkWords("Gemini", null)).toBe("Gemini: saved. It was not checked.")
  })
})

// Found live (2026-12-14): after enter on a key, ~8 s with no sign of anything (the engine reloads its keys before
// "Saved"); the page says "Saving the key…" at once. The terminal says the page's words before it sends the key.
test("a key: the page's Saving words at once, before the key is sent", async () => {
  const { SAVING_KEY_WORDS } = await import("../web-ui/public/sections/first-setup.mjs")
  expect(SAVING_KEY_WORDS).toBe("Saving the key… This can take half a minute the first time.")
  const src = (await import("node:fs")).readFileSync(new URL("./golaam-terminal.tsx", import.meta.url), "utf8")
  const addKey = src.slice(src.indexOf("const addKey = "), src.indexOf("const removeKey = "))
  const saying = addKey.indexOf("toast(true, SAVING_KEY_WORDS)")
  expect(saying).toBeGreaterThan(-1)
  expect(saying).toBeLessThan(addKey.indexOf('pageApi("POST", "/api/connections/key"'))
})

// Found live (2026-12-14): a key Google refused counted as "connected now": Continue was offered and the setup no
// longer opened by itself. A refused key (the server's refused, from the last check) cannot answer.
test("a refused key is not connected: no Continue, and the setup still opens by itself", () => {
  const refused: KeyRow[] = [{ id: "gemini", provider: "google", label: "Google Gemini", group: "Chat models", purpose: "Chat", keys: [{ name: "GEMINI_API_KEY", set: true }], connected: true, refused: true }]
  expect(connectedNow(false, [], refused)).toEqual([])
  expect(groupOptions(false, [], refused)[0].title).not.toBe("Continue")
  expect(accountsLead(false, [], refused).length).toBeGreaterThan(0)
  const fine = [{ ...refused[0], refused: false }]
  expect(connectedNow(false, [], fine)).toEqual(["Google Gemini"])
  expect(accountsLead(false, [], fine)).toEqual([])
})

// Found live (2026-12-14): esc from the Free list back to step 1 left ~2 s of blank screen (step 1 read every list
// again: the plan, the keys, the catalogue). Back by esc nothing has changed: step 1 comes at once from what it read.
test("esc back to step 1 draws at once from what it read last; after a key or a sign-in it reads again", () => {
  const src = require("node:fs").readFileSync(new URL("./golaam-terminal.tsx", import.meta.url), "utf8") as string
  const door = src.slice(src.indexOf("function setupFirstSetupDoor("), src.indexOf("function setupSettingsDoor("))
  expect(door).toContain("now = !fresh && last ? last : await lists()")
  // Board "Setup on one road": the way back is up(), which goes to Accounts & models when opened from there.
  expect(door).toContain('(home ? home() : void step1({ kind: group } as SetupGroup, fresh))')
  expect(door).toContain('back: () => up("free"),')
  expect(door).toContain('back: () => up("pay"),')
  // A failed key check reads again (the key may now be refused).
  expect(door).toContain('if (result?.ok) return onward()\n    up("free", true)\n  }')
})
