// ─────────────────────────────────────────────────────────────────────────────
// /settings (and /config) in the Next terminal (board 6): what is changed here
// (fallbacks, Telegram's sends, the setup check, an update) and, for the big
// forms, the Next page at that place. Through the page's routes (GET/PUT
// /api/fallback, /api/activity/telegram, POST /api/golaam-command), in its
// words (public/sections/telegram.mjs SEND_ROWS, backups.mjs moved).
// Looked first (one door): OpenCode's /status (the engine's health) and /mcps
// (plugins on or off for now) do other jobs and stay; adding plugins is the
// page's.
// ─────────────────────────────────────────────────────────────────────────────
// @ts-ignore the page's modules are plain JavaScript for the browser
import { money } from "../web-ui/public/sections/spend.mjs"
import { SEND_ROWS } from "../web-ui/public/sections/telegram.mjs"
// @ts-ignore
import { moved } from "../web-ui/public/sections/backups.mjs"
// @ts-ignore
import { shortWhen } from "../web-ui/public/sections/scheduled.mjs"
// @ts-ignore the page's module is plain JavaScript for the browser
import { FIRST_SETUP_ON } from "../web-ui/public/sections/first-setup.mjs"

export type Fallback = { provider: string; model: string; label?: string; benchedUntil?: number | null }
export type Telegram = { connected: boolean; bot?: { username: string; name: string }; owner?: { name: string }; sends: Record<string, boolean>; error?: string }
export type SettingsRow =
  | { kind: "fallbacks" }
  | { kind: "telegram" }
  | { kind: "setup" }
  | { kind: "update" }
  | { kind: "page"; where: string }
export type Option<V> = { title: string; value: V; description?: string; category?: string }

const dot = (text: string) => `· ${text}`

/** "ChatGPT, then Gemini" (board 6), or what happens with none. */
export function fallbackText(list: Fallback[]) {
  return list.length ? list.map((f) => f.label || f.provider).join(", then ") : "none: Golaam asks each time"
}

/** "connected · paired with Sam · sends: needs you, work it finished" (board 6, the page's words). */
export function telegramText(t: Telegram | undefined) {
  if (!t) return "could not be read"
  if (!t.connected) return "not connected"
  const sends = (SEND_ROWS as [string, string, string][]).filter(([key]) => t.sends?.[key]).map(([, title]) => title.toLowerCase())
  return ["connected", t.owner ? `paired with ${t.owner.name}` : "not paired yet", sends.length ? `sends: ${sends.join(", ")}` : "sends nothing"].join(" · ")
}

export type SpendState = { settings: { amount: number; period: string; providers: string[] }; providers: { id: string; name: string }[] }

/** The spend warning in a line (board "Batch 2", C): "$5 a day · OpenRouter", or "off". */
export function spendSummary(spend: SpendState | undefined): string {
  if (!spend) return "could not be read"
  const { amount, period, providers } = spend.settings
  if (!providers.length) return "off"
  const names = providers.map((id) => spend.providers.find((p) => p.id === id)?.name ?? id)
  return `${money(amount)} ${period === "month" ? "a month" : "a day"} · ${names.join(", ")}`
}

/** The list, as board 6 draws it: here, then the page's places. */
/** Your mail as the page's server gives it (GET /api/activity/mail). */
export type MailState = { account: { address: string } | null; passwordSet: boolean }

/** Board "Mail at the desk" (M2a): the mailbox set on the page, and what Golaam may do with it. */
export function mailText(mail: MailState | undefined): string {
  if (!mail) return "could not be read"
  return mail.account && mail.passwordSet ? `${mail.account.address} · reads, drafts, sends on your yes` : "not set"
}

export function settingsOptions(fallbacks: Fallback[], telegram: Telegram | undefined, spend?: SpendState, mail?: MailState): Option<SettingsRow>[] {
  const here = "Here"
  const page = "On the page (opens it there)"
  return [
    { title: "Fallbacks", value: { kind: "fallbacks" }, description: dot(fallbackText(fallbacks)), category: here },
    { title: "Telegram", value: { kind: "telegram" }, description: dot(telegramText(telegram)), category: here },
    // One door (board "First setup" v2): with the setup on, this row opens it again; its last step is the check.
    { title: FIRST_SETUP_ON ? "Set up Golaam again" : "Setup check", value: { kind: "setup" }, description: dot("/setup-golaam"), category: here },
    { title: "Update Golaam", value: { kind: "update" }, description: dot("/update-golaam"), category: here },
    { title: "Your mail →", value: { kind: "page", where: "settings:mail" }, description: dot(mailText(mail)), category: page },
    { title: "Plugins →", value: { kind: "page", where: "settings:plugins" }, category: page },
    { title: "Pictures, videos and voices →", value: { kind: "page", where: "settings:pictures" }, category: page },
    { title: "Workspaces →", value: { kind: "page", where: "chat" }, description: dot("the folder chip by the chat box"), category: page },
    { title: "Telegram pairing →", value: { kind: "page", where: "settings:phone" }, category: page },
    // Board "Batch 2", C: the amount and the providers you pay for, in Settings › Usage.
    { title: "Spend warning →", value: { kind: "page", where: "settings:usage" }, description: dot(spendSummary(spend)), category: page },
  ]
}

export type FallbackRow = { kind: "fallback"; index: number } | { kind: "add" }

/** The fallbacks in their order (tried first to last), resting ones say until when, then add one. */
export function fallbackOptions(list: Fallback[], now = Date.now()): Option<FallbackRow>[] {
  return [
    ...list.map((f, index) => ({
      title: `${index + 1}. ${f.label || f.provider}`,
      value: { kind: "fallback" as const, index },
      description: dot([f.model, f.benchedUntil && f.benchedUntil > now ? `resting until ${shortWhen(f.benchedUntil, now)}` : ""].filter(Boolean).join(" · ")),
      category: "Tried in this order when the model you picked fails",
    })),
    { title: "+ Add a fallback…", value: { kind: "add" }, category: list.length ? "Tried in this order when the model you picked fails" : "None yet: Golaam asks each time" },
  ]
}

/** One place up (-1) or down (+1): the page's own move (backups.mjs). */
export function moveFallback(list: Fallback[], index: number, by: -1 | 1): Fallback[] {
  return moved(list, index, by)
}

/** What can be added: every model of every provider that can answer now, minus those already in the list. */
export function addFallbackOptions(models: { provider: string; label: string; model: string }[], list: Fallback[]): Option<{ provider: string; model: string }>[] {
  const taken = new Set(list.map((f) => `${f.provider}/${f.model}`))
  return models
    .filter((m) => !taken.has(`${m.provider}/${m.model}`))
    .map((m) => ({ title: m.model, value: { provider: m.provider, model: m.model }, category: m.label }))
}

/** Telegram's sends as toggles, in the page's words. */
export function sendOptions(t: Telegram): Option<string>[] {
  return (SEND_ROWS as [string, string, string][]).map(([key, title, sub]) => ({ title: `${t.sends?.[key] ? "●" : "○"} ${title}`, value: key, description: dot(sub), category: "What it sends you (enter turns one on or off)" }))
}
