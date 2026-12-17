// ─────────────────────────────────────────────────────────────────────────────
// /stats in the Next terminal: your usage at a glance (board "Batch 1, drawn", D)
// ─────────────────────────────────────────────────────────────────────────────
// The page's numbers (routes/chat-stats.mjs, from the one chat index): chats,
// messages, tokens, active days, the last 12 weeks, models by share and tools
// by count, for the last 30 days or all time (Tab). No money (D1a). Only the
// words live here, with no UI, so they can be tested; golaam-terminal.tsx draws them.
// ─────────────────────────────────────────────────────────────────────────────
import { statsWords } from "../web-ui/public/sections/stats.mjs"

export type Period = "30" | "all"
export type StatsAnswer = {
  ok: boolean
  error?: string
  chats: number
  messages: number
  tokens: number
  activeDays: number
  models: { name: string; share: number }[]
  tools: { name: string; count: number }[]
  strip: boolean[]
}

export function statsQuery(period: Period): string {
  return period === "30" ? "/api/stats?days=30" : "/api/stats"
}

/** The four numbers with their words: the page's own (sections/stats.mjs statsWords). */
export function numberParts(s: Pick<StatsAnswer, "chats" | "messages" | "tokens" | "activeDays">): [string, string][] {
  return statsWords(s) as [string, string][]
}

/** The last 12 weeks: rows of 28 days, ● used, · not. */
export function stripRows(strip: readonly boolean[], perRow = 28): string[][] {
  const rows: string[][] = []
  for (let i = 0; i < strip.length; i += perRow) rows.push(strip.slice(i, i + perRow).map((on) => (on ? "●" : "·")))
  return rows
}

/** Models and tools side by side. */
export function pairRows(models: StatsAnswer["models"], tools: StatsAnswer["tools"]) {
  return Array.from({ length: Math.max(models.length, tools.length) }, (_, i) => ({
    model: models[i]?.name ?? "",
    share: models[i] ? `${models[i].share}%` : "",
    tool: tools[i]?.name ?? "",
    count: tools[i] ? String(tools[i].count) : "",
  }))
}
