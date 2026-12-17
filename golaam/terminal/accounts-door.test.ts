import { describe, expect, test } from "bun:test"
import { accountAction, accountsLead, accountsOptions, addOptions, CLAUDE_CODE_PLACEHOLDER, claudeSignInText, codeText, keyPrompts, answerKeyLine, poolOptions, removeKeyQuestion, removePoolKeyQuestion, type Account, type CatalogEntry, type KeyRow } from "./accounts-door"

const accounts: Account[] = [
  { id: "chatgpt-plan", label: "ChatGPT", connected: false, detail: "not signed in", provider: "openai", signIn: "code", codeFrom: "OpenAI" },
  { id: "chatgpt", label: "ChatGPT Web", connected: false, detail: "not signed in", provider: "chatgptweb" },
  { id: "copilot", label: "GitHub Copilot", connected: true, detail: "signed in", provider: "github-copilot", signIn: "code", codeFrom: "GitHub" },
  { id: "local", kind: "local", label: "Local models (Ollama)", connected: false, detail: "Ollama is not running, or has no models", provider: "ollama" },
]
const keys: KeyRow[] = [
  { id: "openrouter", provider: "openrouter", label: "OpenRouter", group: "Chat models", purpose: "Chat, default model x", keys: [{ name: "OPENROUTER_API_KEY", set: true }], connected: true, keyPage: "https://openrouter.ai/keys" },
  { id: "gemini", provider: "google", label: "Google Gemini", group: "Chat models", purpose: "Chat, default model y", keys: [{ name: "GEMINI_API_KEY", set: true }], connected: true },
  { id: "gemini-pictures", label: "Gemini pictures", group: "Pictures", purpose: "Pictures", keys: [{ name: "GEMINI_API_KEY", set: true }], connected: true },
  { id: "azure", label: "Azure", group: "Chat models", purpose: "Chat", keys: [{ name: "AZURE_KEY", set: true }, { name: "AZURE_RESOURCE", set: false }], connected: false, keyPage: "https://portal.azure.com/x" },
  { id: "serper", label: "Serper", group: "Web search", purpose: "Web search", keys: [{ name: "SERPER_API_KEY", set: false }], connected: false },
  { id: "catalog:groq", provider: "groq", label: "Groq", group: "Chat models", purpose: "connected in Golaam's engine", keys: [], connected: true, catalog: true, signOut: true },
]

describe("accountsOptions: the /accounts list, as board 6", () => {
  test("sign-ins (Claude on your plan first, the page's accounts and words), then the keys saved, then add one", () => {
    const rows = accountsOptions(true, accounts, keys)
    expect(rows.map((r) => [r.category, r.title, r.description])).toEqual([
      ["Sign-ins", "● Claude (your plan)", "· connected · Opus 5.5, Sonnet 5.5 and Haiku 4.5, on your plan"],
      ["Sign-ins", "○ ChatGPT", "· not signed in"],
      ["Sign-ins", "○ ChatGPT Web", "· not signed in"],
      ["Sign-ins", "● GitHub Copilot", "· signed in"],
      ["Sign-ins", "○ Local models (Ollama)", "· Ollama is not running, or has no models"],
      ["Keys", "● OpenRouter", "· key saved"],
      ["Keys", "● Google Gemini", "· key saved"],
      ["Keys", "● Gemini pictures", "· Pictures · key saved"],
      ["Keys", "● Azure", "· 1 of 2 keys saved"],
      ["Keys", "● Groq", "· connected in Golaam's engine"],
      ["Keys", "+ Add a provider or key…", undefined],
    ])
  })
  test("Claude not set up says how", () => {
    expect(accountsOptions(false, [], [])[0].description).toBe("· not connected · your own Pro or Max plan")
  })
})

// Board 2026-12-04 (choice A): Claude signs in from /accounts with no terminal of the person's own.
describe("Claude (your plan): Sign in, no terminal", () => {
  const url = "https://claude.com/cai/oauth/authorize?code=true&state=s"
  test("waiting: the page's words, the backup link, and the one box", () => {
    expect(claudeSignInText({ status: "waiting", url })).toBe(
      "Sign in to Claude in the browser tab that opened, and allow it. Golaam notices by itself when you are done.\n" +
        `No tab opened? Open ${url}\n` +
        "The page showed a code instead? Paste it below.",
    )
    expect(claudeSignInText({ status: "waiting" })).not.toContain("No tab opened")
    expect(CLAUDE_CODE_PLACEHOLDER).toBe("the code (or a token from claude setup-token)")
  })
  test("checking, and a failure in the server's own words; never a terminal to open", () => {
    expect(claudeSignInText({ status: "checking", url })).toStartWith("Checking the code with Claude…")
    expect(claudeSignInText({ status: "failed", message: "Stopped waiting after 10 minutes. Press Sign in to try again." })).toContain("10 minutes")
    for (const s of ["waiting", "checking", "failed"]) expect(claudeSignInText({ status: s, url })).not.toContain("In a terminal")
  })
  // 2026-12-16, measured on a throwaway copy: after the token is saved Golaam restarts its engine, about
  // two minutes on the user's PC, under words that said "(a few seconds)", so it looked frozen.
  test("after Approve, the engine's restart is said honestly, never as a few seconds", () => {
    const words = claudeSignInText({ status: "saving" })
    expect(words).toContain("a minute or two")
    expect(words).not.toContain("few seconds")
  })
})

describe("adding a provider or key", () => {
  const catalog: CatalogEntry[] = [
    { id: "openrouter", name: "OpenRouter", models: 300, how: "key", keys: [{ name: "OPENROUTER_API_KEY", set: true }], connected: true, popular: true },
    { id: "github-copilot", name: "GitHub Copilot", models: 40, how: "account", account: "copilot", keys: [], connected: false, popular: true },
    { id: "amazon-bedrock", name: "Amazon Bedrock", models: 1, how: "settings", keys: [{ name: "AWS_ACCESS_KEY_ID", set: false }, { name: "AWS_SECRET_ACCESS_KEY", set: false }], connected: false, popular: false },
  ]
  test("the engine's whole catalogue (the page's Add a provider, its words), then Golaam's other keys, then your own", () => {
    expect(addOptions(catalog, keys).map((o) => [o.category, o.title, o.description])).toEqual([
      ["Popular providers", "● OpenRouter", "· Key · 300 models"],
      ["Popular providers", "GitHub Copilot", "· Sign in · 40 models"],
      ["Every provider", "Amazon Bedrock", "· 2 settings · 1 model"],
      ["Web search", "Serper", "· Web search"],
      ["Your own", "Your own provider (any OpenAI-compatible API) →", "· its form is on the page"],
    ])
  })
  test("one prompt per missing key, with where to get it", () => {
    expect(keyPrompts(keys[3])).toEqual([
      { name: "AZURE_RESOURCE", title: "Azure: AZURE_RESOURCE", placeholder: "paste it here (it shows as you paste)", where: "Get it at portal.azure.com" },
    ])
  })
  // Found live (2026-12-14, the first setup's Free > Gemini): the box said "as in OpenCode's /connect" (never OpenCode on
  // a screen) and named the key GEMINI_API_KEY. A row with one key asks for "your key"; with two, each by its name.
  // Found live (2026-12-14): with Google's refused key saved, picking Google Gemini in the setup did nothing (only keys
  // not yet saved were asked for), so the refused key could not be replaced there.
  test("a key the last check refused, or one asked for again (the setup), is asked for even though it is saved", () => {
    const row = { label: "Gemini", keys: [{ name: "GEMINI_API_KEY", set: true }], keyPage: "https://aistudio.google.com/apikey" }
    expect(keyPrompts(row)).toEqual([])
    expect(keyPrompts({ ...row, refused: true }).map((p) => p.name)).toEqual(["GEMINI_API_KEY"])
    expect(keyPrompts(row, true).map((p) => p.name)).toEqual(["GEMINI_API_KEY"])
  })
  test("a row with one key asks for your key, in plain words", () => {
    expect(keyPrompts({ label: "Gemini Flash Lite (Google)", keys: [{ name: "GEMINI_API_KEY", set: false }], keyPage: "https://aistudio.google.com/apikey" })).toEqual([
      { name: "GEMINI_API_KEY", title: "Gemini Flash Lite (Google): your key", placeholder: "paste it here (it shows as you paste)", where: "Get it at aistudio.google.com" },
    ])
  })
})

describe("removeKeyQuestion: the page's question", () => {
  test("names everything that stops with the key", () => {
    expect(removeKeyQuestion(keys, keys[1])).toEqual({
      title: "Remove GEMINI_API_KEY?",
      message: "From Golaam's .env.\n\nGoogle Gemini, Gemini pictures (Pictures) will stop working until a key is added again.",
      names: ["GEMINI_API_KEY"],
    })
  })
  test("one connected in the engine is signed out there", () => {
    expect(removeKeyQuestion(keys, keys[5]).message).toBe("Golaam's engine forgets its sign-in or key, and its models leave the Provider menu.")
  })
})

describe("accountAction: what enter does on a sign-in", () => {
  test("a code to enter, sign out, or the page; nothing the page does not offer", () => {
    expect(accounts.map(accountAction)).toEqual(["code", "page", "none", "page"])
    expect(accountAction({ ...accounts[0], connected: true, signOut: true })).toBe("signOut")
  })
  test("the code window's words", () => {
    expect(codeText("GitHub", "https://github.com/login/device")).toBe("Open https://github.com/login/device and enter this code. It expires in about 15 minutes; this window notices by itself when you are done.")
  })
})

describe('a provider\'s keys in /accounts (board "Several keys, compared")', () => {
  const when = (at: number) => `T${at}`
  test("each key by its name and last four; answering, ready, or resting and why; then + another key", () => {
    const rows = poolOptions(
      [
        { env: "NVIDIA_API_KEY", n: 1, label: "key 1", last4: "a9f2", restingUntil: 5, reason: "rate" },
        { env: "NVIDIA_API_KEY_2", n: 2, label: "work", last4: "71c0" },
        { env: "NVIDIA_API_KEY_3", n: 3, label: "key 3", last4: "0000" },
      ],
      when,
    )
    expect(rows.map((r) => [r.title, r.status?.text ?? null, r.status?.tone ?? null])).toEqual([
      ["● key 1  ····a9f2", "resting until T5 (busy)", "resting"],
      ["● work  ····71c0", "answering", "answering"],
      ["● key 3  ····0000", "ready", "ready"],
      ["+ another key…", null, null],
    ])
  })
  test("removing key 1 says the next one takes its place", () => {
    expect(removePoolKeyQuestion("NVIDIA NIM", { env: "NVIDIA_API_KEY", n: 1, label: "key 1", last4: "a9f2" }).message).toContain("the next one becomes key 1")
    expect(removePoolKeyQuestion("NVIDIA NIM", { env: "NVIDIA_API_KEY_2", n: 2, label: "work", last4: "71c0" }).title).toBe("Remove NVIDIA NIM's work (····71c0)?")
  })
})

describe('the line under an answer in the terminal (board "Several keys, compared", B1)', () => {
  test("model · time · the key, as drawn; a key with no name stays key 2", () => {
    expect(answerKeyLine("nvidia/nemotron", 9_200, "work")).toBe("nvidia/nemotron · 9s · work key")
    expect(answerKeyLine("m1", 75_000, "key 2")).toBe("m1 · 1m 15s · key 2")
    expect(answerKeyLine("m1", 0, "work")).toBe("m1 · work key")
  })
})

// Board "First run, nothing connected": opened with nothing that can answer (no sign-in, no chat-model key), the list
// says why, in the page's own words (public/sections/chat-places.mjs; no ChatGPT Web named: the user, 2026-10-29).
describe("accountsLead: why the list is open", () => {
  const none = accounts.map((a) => ({ ...a, connected: false }))
  test("nothing can answer: the two lines; anything can: none", () => {
    expect(accountsLead(false, none, [])).toEqual([
      "Golaam needs one AI model to answer you.",
      "Sign in to an AI you already use, add a key, or run one free on this computer with Ollama.",
    ])
    expect(accountsLead(true, none, [])).toEqual([])
    expect(accountsLead(false, accounts, [])).toEqual([])
    const groq: KeyRow = { id: "groq", provider: "groq", label: "Groq", group: "Chat models", purpose: "chat", keys: [{ name: "GROQ_API_KEY", set: true }], connected: true }
    expect(accountsLead(false, none, [groq])).toEqual([])
    const pictures: KeyRow = { id: "fal", label: "fal", group: "Pictures", purpose: "pictures", keys: [{ name: "FAL_KEY", set: true }], connected: true }
    expect(accountsLead(false, none, [pictures])).toHaveLength(2)
  })
})
