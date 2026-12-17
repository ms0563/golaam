// ─────────────────────────────────────────────────────────────────────────────
// /context and the context notice in the Next terminal (board "Batch 1, drawn", A)
// ─────────────────────────────────────────────────────────────────────────────
// The numbers come from the page's server (routes/context.mjs), the same ones
// the page shows; the words and the grid from web-ui/public/sections/context.mjs.
// Drawn with ● and ○, the two symbols proven to show in the user's console
// (board "Terminal look, fixed"). Only the words live here, with no UI, so they
// can be tested; golaam-terminal.tsx draws them.
// ─────────────────────────────────────────────────────────────────────────────
import { gridCells, NOTICE_AT, partTokens } from "../web-ui/public/sections/context.mjs"

export type ContextPart = { key: string; label: string; tokens: number; about: boolean }
export type ContextAnswer = {
  ok: boolean
  percent: number | null
  model?: string
  used?: number
  tidyAt?: number
  window?: number
  parts?: ContextPart[]
  error?: string
}

/** Parts that are still free show hollow. */
const HOLLOW = new Set(["free", "kept"])
const dotOf = (key: string) => (HOLLOW.has(key) ? "○" : "●")

export const FOOTNOTE = '"about": the provider counts the whole; Golaam estimates the parts.'

/** The server's question for this chat, asked in its folder (OpenCode files a session under it). */
export function contextQuery(sessionID: string, directory?: string): string {
  const query = new URLSearchParams({ session: sessionID })
  if (directory) query.set("directory", directory)
  return `/api/context?${query}`
}

/** 80 dots, each 1/80 of the window, in rows of 20. */
export function dotRows(parts: readonly ContextPart[], perRow = 20, cells = 80): { key: string; dot: string }[][] {
  const flat = (gridCells(parts as ContextPart[], cells) as string[]).map((key) => ({ key, dot: dotOf(key) }))
  const rows: { key: string; dot: string }[][] = []
  for (let i = 0; i < flat.length; i += perRow) rows.push(flat.slice(i, i + perRow))
  return rows
}

/** The legend: one line per part. */
export function legendRows(parts: readonly ContextPart[]): { key: string; dot: string; label: string; value: string }[] {
  return parts.map((p) => ({ key: p.key, dot: dotOf(p.key), label: p.label, value: partTokens(p) as string }))
}

/** The notice shows from 85%, once per chat: once it has shown, the next message sent uses it up. */
export function NOTICE_ONCE() {
  const shown = new Set<string>()
  const done = new Set<string>()
  return {
    shouldShow(sessionID: string, percent: number | undefined): boolean {
      if (done.has(sessionID) || !(typeof percent === "number" && percent >= NOTICE_AT)) return false
      shown.add(sessionID)
      return true
    },
    sent(sessionID: string) {
      if (shown.has(sessionID)) done.add(sessionID)
    },
  }
}
