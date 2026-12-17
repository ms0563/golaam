// ─────────────────────────────────────────────────────────────────────────────
// /accounts (and /provider, /login, /logout) in the Next terminal (board 6): the
// sign-ins and keys of the Next page's Settings › Accounts & models, through the
// same routes (routes/connections.mjs, accounts.mjs, claude-plan.mjs). The rows
// and their words; golaam-terminal.tsx shows them and does what they say. What
// needs a browser or a big form (ChatGPT Web, local models, every provider,
// your own providers) opens on the page (ctrl+o).
// ─────────────────────────────────────────────────────────────────────────────
// @ts-ignore the page's module is plain JavaScript for the browser
import { keyAlsoUsedBy } from "../web-ui/public/sections/connections.mjs"
// @ts-ignore
import { howLabel, modelsText } from "../web-ui/public/sections/provider-picker.mjs"
// @ts-ignore the page's own words, plain JavaScript (board "First run, nothing connected")
import { PLACES_WORDS } from "../web-ui/public/sections/chat-places.mjs"

export type Account = {
  id: string
  label: string
  connected: boolean
  detail: string
  provider: string
  signIn?: "code"
  codeFrom?: string
  signOut?: boolean
  kind?: string
}
export type KeyRow = {
  id: string
  provider?: string
  label: string
  group: string
  purpose: string
  keys: { name: string; set: boolean }[]
  connected: boolean
  /** The last check said this key was refused (server: connections.mjs): it cannot answer. */
  refused?: boolean
  keyPage?: string
  signOut?: boolean
  catalog?: boolean
  custom?: boolean
}

export type AccountsRow =
  | { kind: "claude" }
  | { kind: "account"; id: string }
  | { kind: "key"; id: string }
  | { kind: "addKey" }
  /** Board "Setup on one road" (C1 A): one of the setup's four ways, at the top of the list. */
  | { kind: "group"; group: "free" | "pay" | "local" | "more" }

export type Option<V> = { title: string; value: V; description?: string; category?: string }

const dot = (text: string) => `· ${text}`

/** The rows, as board 6: Sign-ins (Claude on your plan first, then the page's accounts), Keys, Add a key. */
/**
 * Why the list is open (board "First run, nothing connected"): with nothing that can answer (no sign-in, no
 * chat-model key), two lines under its title, in the page's words; otherwise none.
 */
export function accountsLead(claude: boolean, accounts: Account[], keys: KeyRow[]): string[] {
  const canAnswer = claude || accounts.some((a) => a.connected) || keys.some((k) => k.group === "Chat models" && k.connected && !k.refused)
  return canAnswer ? [] : [PLACES_WORDS.connectText, PLACES_WORDS.connectWaysHere]
}

export function accountsOptions(claude: boolean, accounts: Account[], keys: KeyRow[]): Option<AccountsRow>[] {
  const rows: Option<AccountsRow>[] = [
    // The page's words (public/sections/claude-plan.mjs).
    { title: `${claude ? "●" : "○"} Claude (your plan)`, value: { kind: "claude" }, description: dot(claude ? "connected · Opus 5.5, Sonnet 5.5 and Haiku 4.5, on your plan" : "not connected · your own Pro or Max plan"), category: "Sign-ins" },
    ...accounts.map((a) => ({ title: `${a.connected ? "●" : "○"} ${a.label}`, value: { kind: "account" as const, id: a.id }, description: dot(a.detail), category: "Sign-ins" })),
  ]
  for (const k of keys) {
    const saved = k.keys.filter((key) => key.set).length
    if (!saved && !k.signOut) continue
    const what = k.signOut ? "connected in Golaam's engine" : saved < k.keys.length ? `${saved} of ${k.keys.length} keys saved` : k.keys.length > 1 ? "keys saved" : "key saved"
    rows.push({ title: `● ${k.label}`, value: { kind: "key", id: k.id }, description: dot(k.group === "Chat models" ? what : `${k.group} · ${what}`), category: "Keys" })
  }
  rows.push({ title: "+ Add a provider or key…", value: { kind: "addKey" }, category: "Keys" })
  return rows
}

/** A provider of the engine's whole catalogue, as the page's Add a provider lists it (GET /api/connections/catalog). */
export type CatalogEntry = {
  id: string
  name: string
  models: number
  how: "key" | "settings" | "account"
  account?: string
  keys: { name: string; set: boolean }[]
  connected: boolean
  popular: boolean
  keyPage?: string
}

export type AddRow = { kind: "provider"; id: string } | { kind: "key"; id: string } | { kind: "own" }

/**
 * "+ Add a provider or key…": every provider the engine knows (the page's Add a
 * provider: popular first, then A to Z, in its words), then Golaam's other keys
 * still to give (pictures, web search, stock footage), then your own provider.
 */
export function addOptions(catalog: CatalogEntry[], keys: KeyRow[]): Option<AddRow>[] {
  return [
    ...catalog.map((e) => ({
      title: `${e.connected ? "● " : ""}${e.name}`,
      value: { kind: "provider" as const, id: e.id },
      description: dot(`${howLabel(e)} · ${modelsText(e.models)}`),
      category: e.popular ? "Popular providers" : "Every provider",
    })),
    ...keys
      .filter((k) => k.group !== "Chat models" && !k.catalog && k.keys.some((key) => !key.set))
      .map((k) => ({ title: k.label, value: { kind: "key" as const, id: k.id }, description: dot(k.purpose), category: k.group })),
    { title: "Your own provider (any OpenAI-compatible API) →", value: { kind: "own" }, description: dot("its form is on the page"), category: "Your own" },
  ]
}

/**
 * One prompt per key still missing, as the page's key form asks for them; every key when the last check refused it
 * or when asked for again (the setup: the person chose this way, found live 2026-12-14).
 */
export function keyPrompts(row: Pick<KeyRow, "label" | "keys" | "keyPage" | "refused">, again = false) {
  return row.keys
    .filter((key) => again || row.refused || !key.set)
    .map((key) => ({
      name: key.name,
      // One key: "your key", not its programmer's name (found live 2026-12-14: "GEMINI_API_KEY"); two: each by name.
      title: row.keys.length > 1 ? `${row.label}: ${key.name}` : `${row.label}: your key`,
      placeholder: "paste it here (it shows as you paste)",
      where: row.keyPage ? `Get it at ${new URL(row.keyPage).host}` : undefined,
    }))
}

/** The page's question before a key goes: everything that stops with it (one key can serve several rows). */
export function removeKeyQuestion(rows: KeyRow[], row: KeyRow) {
  if (row.signOut)
    return { title: `Remove ${row.label}?`, message: "Golaam's engine forgets its sign-in or key, and its models leave the Provider menu." }
  const names = row.keys.filter((key) => key.set).map((key) => key.name)
  const stops = [row.label, ...keyAlsoUsedBy(rows, row, names)].join(", ")
  return { title: `Remove ${names.join(" and ")}?`, message: `From Golaam's .env.\n\n${stops} will stop working until a key is added again.`, names }
}

/** What enter does on a sign-in: sign in with a code, sign out, or open the page (a browser or a form is needed). */
export function accountAction(a: Account): "code" | "signOut" | "page" | "none" {
  if (a.kind === "local" || a.id === "chatgpt") return "page"
  if (a.connected) return a.signOut ? "signOut" : "none"
  return a.signIn === "code" ? "code" : "page"
}

/** How far Claude's sign-in is, as the page's server says (GET /api/claude-plan/sign-in); never the token. */
export type ClaudeSignInState = { status: string; url?: string; message?: string; error?: string }

/** The one box's hint: the code Claude's page shows, or a token (the page's words). */
export const CLAUDE_CODE_PLACEHOLDER = "the code (or a token from claude setup-token)"

/** Claude (your plan)'s Sign in (board 2026-12-04), in the page's words (public/sections/claude-plan.mjs). */
export function claudeSignInText(state: ClaudeSignInState) {
  const link = state.url ? `\nNo tab opened? Open ${state.url}` : ""
  const box = "\nThe page showed a code instead? Paste it below."
  if (state.status === "checking") return `Checking the code with Claude…${link}`
  if (state.status === "saving") return "Signed in. Golaam is restarting its engine to add Claude to the picker: this can take a minute or two…"
  if (state.status === "failed" || state.status === "idle")
    return `${state.message || "The sign-in stopped. Press Sign in to try again."}\nA token from claude setup-token can still be pasted below.`
  return `Sign in to Claude in the browser tab that opened, and allow it. Golaam notices by itself when you are done.${link}${box}`
}

/** "Enter code: …" for the sign-in window, the page's words. */
export function codeText(from: string, uri: string) {
  const expires = from === "GitHub" ? "It expires in about 15 minutes; this window" : "This window"
  return `Open ${uri} and enter this code. ${expires} notices by itself when you are done.`
}

/** A provider's key, as Golaam's key pool lists it (GET /api/keys/pool): never the key, only its last four. */
export type PoolKey = { env: string; n: number; label: string; last4: string; restingUntil?: number; reason?: string }
export type PoolRow = { kind: "key"; env: string } | { kind: "add" }
const REASONS: Record<string, string> = { rate: "busy", credit: "no credit", auth: "key refused", down: "down", network: "unreachable" }

/**
 * /accounts › Keys › a provider (board "Several keys, compared"): each key with
 * its name and last four, and whether it answers next, is ready, or rests (and
 * why); then "+ another key…". `when` words a time as the page does.
 */
export function poolOptions(keys: PoolKey[], when: (at: number) => string) {
  const answering = keys.find((k) => !k.restingUntil)
  const rows = keys.map((k) => ({
    title: `● ${k.label}  ····${k.last4}`,
    value: { kind: "key", env: k.env } as PoolRow,
    status: k.restingUntil
      ? { text: `resting until ${when(k.restingUntil)}${REASONS[k.reason ?? ""] ? ` (${REASONS[k.reason ?? ""]})` : ""}`, tone: "resting" as const }
      : k === answering
        ? { text: "answering", tone: "answering" as const }
        : { text: "ready", tone: "ready" as const },
  }))
  return [...rows, { title: "+ another key…", value: { kind: "add" } as PoolRow, status: null }]
}

/** The question before a key goes: the others stay, and key 1's place is taken by the next. */
export function removePoolKeyQuestion(provider: string, key: PoolKey) {
  return {
    title: `Remove ${provider}'s ${key.label} (····${key.last4})?`,
    message: `It leaves Golaam's .env on this computer. The other keys stay${key.n === 1 ? "; the next one becomes key 1" : ""}.`,
  }
}

/**
 * The line under an answer in the Next terminal when it was not the provider's
 * first key that answered (board "Several keys, compared", B1, as drawn):
 * "nvidia/nemotron · 9s · work key". A key with no name stays "key 2".
 */
export function answerKeyLine(model: string, durationMs: number, key: string) {
  const s = Math.max(0, Math.round(durationMs / 1000))
  const time = durationMs > 0 ? (s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`) : ""
  const named = /\bkey\b/i.test(key) ? key : `${key} key`
  return [model, time, named].filter(Boolean).join(" · ")
}
