// ─────────────────────────────────────────────────────────────────────────────
// The Golaam terminal's status bar (board "the Golaam terminal look", on every
// screen): ● Golaam │ the model │ context N% │ plan: N% of this week │ page at
// 127.0.0.1:<port>. Only the words live here, with no UI, so they can be
// tested; golaam-terminal.tsx draws the bar.
// ─────────────────────────────────────────────────────────────────────────────
// "context" is how close the chat is to OpenCode tidying it up (100% = the
// tidy-up; board "Batch 1, drawn", A), worked out by the page's own rule
// (web-ui/public/sections/context.mjs), so both screens show the same number.
// "plan" is the page's usage strip (routes/usage.mjs): Claude on the
// plan reports its weekly window; another provider's first meter is shown as
// the page shows it; a provider with none shows nothing.
// ─────────────────────────────────────────────────────────────────────────────

import { contextState } from "../web-ui/public/sections/context.mjs"

type Tokens = { input: number; output: number; reasoning: number; cache: { read: number; write: number }; total?: number }
type Message = { role: string; providerID?: string; modelID?: string; tokens?: Tokens }
type Limit = { context?: number; input?: number; output?: number }
type Provider = { id: string; models: Record<string, { limit?: Limit } | undefined> }
export type ContextState = { used: number; tidyAt: number; window: number; percent: number; level: "calm" | "warm" | "hot" }

/** How close the chat is to its tidy-up (percent, and calm / warm / hot), or undefined before the first answer. */
export function contextOf(messages: readonly Message[], providers: readonly Provider[]): ContextState | undefined {
  const last = messages.findLast((m) => m.role === "assistant" && (m.tokens?.output ?? 0) > 0)
  if (!last?.tokens) return
  const limit = providers.find((p) => p.id === last.providerID)?.models[last.modelID ?? ""]?.limit
  return contextState(last.tokens, limit) as ContextState | undefined
}

/** The page's usage answer (routes/usage.mjs). */
export type Usage = { plan: string | null; buckets: { label: string; percent: number | null }[]; note: string | null }

/** What the bar says about the plan: the weekly window first, else the first meter; nothing without one. */
export function planText(usage: Usage | undefined): string | undefined {
  const buckets = (usage?.buckets ?? []).filter((b) => typeof b.percent === "number")
  const weekly = buckets.find((b) => b.label.startsWith("Weekly · all"))
  if (weekly) return `plan: ${weekly.percent}% of this week`
  const first = buckets[0]
  if (first) return `${first.label}: ${first.percent}%`
  return
}

/** Where Golaam works (the page's /api/connections/reach; board "Where Golaam is working" v2). */
export type Reach = { where: "online" | "local"; internet: "online" | "offline" | "unknown"; retryMs?: number }

/**
 * The bar's word for it, right after "Golaam": online, on this computer, or offline (it thinks online and
 * there is no internet). Nothing before the page has said.
 */
export function whereText(reach: Reach | undefined): string | undefined {
  if (!reach?.where) return
  if (reach.where === "local") return "on this computer"
  return reach.internet === "offline" ? "offline" : "online"
}

/** A newer Golaam (the page's /api/update): the bar says how to get it; /update-golaam asks y. */
export function updateText(update: { available?: boolean } | undefined): string | undefined {
  return update?.available ? "new Golaam: /update-golaam" : undefined
}

export const SEPARATOR = " │ "

/**
 * The bar's pieces that fit in `width` cells. The first (● Golaam) always
 * stays; the others go from the end: the page's address first, the model last.
 */
export function fitParts(parts: readonly (string | undefined)[], width: number): string[] {
  const kept = parts.filter((p): p is string => !!p)
  const size = (list: string[]) => list.reduce((n, p) => n + [...p].length, 0) + SEPARATOR.length * (list.length - 1) + 2
  while (kept.length > 1 && size(kept) > width) kept.pop()
  return kept
}

/** "http://127.0.0.1:3747/" -> "127.0.0.1:3747". */
export function shortUrl(url: string): string {
  return url.replace(/^https?:\/\//, "").replace(/\/$/, "")
}

/** The model as the bar shows it: its name, and its effort level when one is set ("Claude Opus 5.5 · high"). */
export function modelText(model: { name: string; variant?: string } | undefined): string | undefined {
  if (!model) return
  return model.variant ? `${model.name} · ${model.variant}` : model.name
}
