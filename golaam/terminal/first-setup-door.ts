// ─────────────────────────────────────────────────────────────────────────────
// The first setup in the Next terminal (board "First setup, today vs new" v2, page 3):
// the page's three steps as terminal dialogs. Set up Golaam opens by itself while
// nothing can answer (in place of Accounts & models, 7ba4250c45), and /setup-golaam
// (and /doctor, /settings › Set up Golaam again) open it after that. The groups,
// the free ways and the paid ones are the page's own lists
// (web-ui/public/sections/first-setup.mjs), so both screens say the same. Every key
// and sign-in goes through Accounts & models' own dialogs (golaam-terminal.tsx).
// ─────────────────────────────────────────────────────────────────────────────
// @ts-ignore the page's module is plain JavaScript for the browser
import { FIRST_SETUP_ON, FREE_WAYS, PAY_WAYS, SAVING_KEY_WORDS, localWords, moreTitle, aboutLines } from "../web-ui/public/sections/first-setup.mjs"
import type { Account, AccountsRow, KeyRow, Option } from "./accounts-door"

export { FIRST_SETUP_ON, SAVING_KEY_WORDS, aboutLines }

export type SetupGroup = { kind: "continue" } | { kind: "free" } | { kind: "pay" } | { kind: "local" } | { kind: "more" }
export type SetupWay = { kind: "key"; id: string } | { kind: "account"; id: string } | { kind: "claude" } | { kind: "add" }

type Way = { id: string; name: string; recommended?: boolean; desc: string; who?: string }

export const SETUP_TITLE = (step: number) => `Set up Golaam · step ${step} of 3`
export const SETUP_LEAD = ["What do you have? Golaam works with any of them."]
export const SETUP_PLACEHOLDER = "enter picks · esc skip for now"

/** What can answer now, by name: the page's "Connected now" line. */
export function connectedNow(claude: boolean, accounts: Account[], keys: KeyRow[]): string[] {
  const names = accounts.filter((a) => a.connected && a.id !== "chatgpt").map((a) => a.label)
  if (claude) names.unshift("Claude (your plan)")
  for (const k of keys) if (k.group === "Chat models" && k.connected && !k.refused) names.push(k.label)
  return names
}

/** Step 1: the four groups (with a Continue first when something can answer already). */
export function groupOptions(claude: boolean, accounts: Account[], keys: KeyRow[], catalogCount?: number): Option<SetupGroup>[] {
  const now = connectedNow(claude, accounts, keys)
  const local = accounts.find((a) => a.id === "local")
  return [
    ...(now.length ? [{ title: "Continue", value: { kind: "continue" } as SetupGroup, description: `· connected now: ${now.join(", ")}` }] : []),
    { title: "Free (recommended)", value: { kind: "free" }, description: `· ${(FREE_WAYS as Way[]).map((w) => w.name).join(" · ")}` },
    { title: "I already pay for an AI", value: { kind: "pay" }, description: "· ChatGPT · Claude · GitHub Copilot · an API key" },
    { title: "On this computer", value: { kind: "local" }, description: `· ${localWords(local ?? null)}` },
    { title: moreTitle(catalogCount), value: { kind: "more" }, description: "· search the whole list" },
  ]
}

/**
 * Board "Setup on one road" (2026-12-16, C1 A): Accounts & models opens with the setup's four ways, as the
 * page's Settings › Accounts & models opens with its four cards. The same rows as step 1, without Continue;
 * each opens the setup's own list and comes back to Accounts & models.
 */
export function accountsGroupRows(claude: boolean, accounts: Account[], keys: KeyRow[], catalogCount?: number): Option<AccountsRow>[] {
  const now = connectedNow(claude, accounts, keys)
  const category = now.length ? `Connect an AI · connected now: ${now.join(", ")}` : "Connect an AI"
  return groupOptions(claude, accounts, keys, catalogCount).flatMap((o) =>
    o.value.kind === "continue" ? [] : [{ title: o.title, value: { kind: "group" as const, group: o.value.kind }, description: o.description, category }],
  )
}

/** Step 1 › Free: Google first (C2, A), each its own key. */
export function freeOptions(keys: KeyRow[]): Option<SetupWay>[] {
  return (FREE_WAYS as Way[]).map((w) => ({
    title: `${keys.some((k) => k.id === w.id && k.connected) ? "● " : ""}${w.name}${w.recommended ? " (recommended)" : ""}`,
    value: { kind: "key", id: w.id },
    description: `· ${w.desc}`,
  }))
}

/** Step 1 › I already pay: the plans' own sign-ins, and an API key through Add a provider. */
export function payOptions(claude: boolean, accounts: Account[]): Option<SetupWay>[] {
  return (PAY_WAYS as Way[]).map((w) => {
    const on = w.id === "claude" ? claude : accounts.some((a) => a.id === w.id && a.connected)
    const value: SetupWay = w.id === "claude" ? { kind: "claude" } : w.id === "api-key" ? { kind: "add" } : { kind: "account", id: w.id }
    return { title: `${on ? "● " : ""}${w.name}`, value, description: `· ${w.desc}` }
  })
}

/** Where browsing and installing happen (board "models for this computer", D4 A: the page; the terminal points there). */
export const LOCAL_MODELS_PLACE = "the page, Settings › Accounts & models › Models for this computer"

type LocalFit = { fit?: string; words?: string }
const lower = (words: string) => words.charAt(0).toLowerCase() + words.slice(1)

/**
 * Step 1 › On this computer (C3, A; board "models for this computer", Terminal): this computer, the best
 * model here and how the others run, each a line; or plain words on what it needs. `fits`: the page's
 * model list's words for each (routes/lists.mjs); `computer`: this computer in a line.
 */
export function localLines(local: Account | undefined, models: string[], { computer = "", fits = {} }: { computer?: string; fits?: Record<string, LocalFit> } = {}): string[] {
  if (local?.connected && models.length) {
    const known = models.filter((m) => fits[m]?.words)
    if (!computer && !known.length) return [`Ollama found, with ${models.length} model${models.length === 1 ? "" : "s"}: ${models.join(", ")}. Pick one with /models to use it.`]
    const best = known.find((m) => fits[m]!.words!.endsWith("best here"))
    const others = known.filter((m) => m !== best)
    const unknown = models.filter((m) => !fits[m]?.words)
    return [
      `Ollama found.${computer ? ` This computer: ${computer}.` : ""}`,
      ...(best ? [`Best here: ${best} (${lower(fits[best]!.words!.replace(" · best here", ""))}).`] : []),
      ...others.map((m) => `${m} ${lower(fits[m]!.words!)}.`),
      ...(unknown.length ? [`Also: ${unknown.join(", ")}.`] : []),
      `Pick one with /models. To browse and install more: ${LOCAL_MODELS_PLACE}.`,
    ]
  }
  if (local?.connected) return [`Ollama: ${local.detail}.`, `To install a model that fits this computer: ${LOCAL_MODELS_PLACE}.`]
  return ["Ollama is not running on this computer, or has no models yet. It is free, but a download of a few GB, and on most laptops slower than the free online ways. Its page: https://ollama.com/download"]
}

/** The same, as one paragraph. */
export function localText(local: Account | undefined, models: string[], more?: { computer?: string; fits?: Record<string, LocalFit> }): string {
  return localLines(local, models, more).join(" ")
}

/** A saved key's one check, in the page's words ("✓ Gemini answered in 1.4 s. It works."). */
export function checkWords(who: string, check: { ok?: boolean; ms?: number; words?: string } | null | undefined): string {
  if (!check) return `${who}: saved. It was not checked.`
  if (check.ok) return `✓ ${who} answered${Number.isFinite(check.ms) ? ` in ${((check.ms as number) / 1000).toFixed(1)} s` : ""}. It works.`
  return `${who} did not answer: ${check.words ?? "the key was not taken"}. Copy the key again, the whole line, and paste it again.`
}

/** The free way a key row belongs to, for its words (who answered). */
export function freeWay(id: string): Way | undefined {
  return (FREE_WAYS as Way[]).find((w) => w.id === id)
}
