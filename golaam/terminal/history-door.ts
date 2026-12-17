// ─────────────────────────────────────────────────────────────────────────────
// Ctrl+R in the Next terminal: search what you sent (board "Batch 1, drawn", B)
// ─────────────────────────────────────────────────────────────────────────────
// The page's search (web-ui/public/sections/sent-search.mjs) over the same
// history (routes/history.mjs): everything sent in Golaam-Next, page and
// terminal, every chat. It opens in place of the typing area; Enter puts the
// chosen message in the box (never sends it), Esc goes back. Rename chat, which
// had Ctrl+R, is Ctrl+X W (tui.json; /rename still works). Only the words live
// here, with no UI, so they can be tested; golaam-terminal.tsx draws them.
// ─────────────────────────────────────────────────────────────────────────────
import { hintLine, metaLine } from "../web-ui/public/sections/sent-search.mjs"

export { hintLine }

export type SentMatch = { text: string; at: number; where: string | null; title: string }
export type SentAnswer = { ok: boolean; total: number; matches: SentMatch[]; error?: string }

export function historyQuery(q: string, limit = 50): string {
  return `/api/history?q=${encodeURIComponent(q)}&limit=${limit}`
}

/** One row: the message on one line, clipped so it and "when · where" fit `width`. */
export function rowParts(m: SentMatch, width: number, now = Date.now()): { text: string; meta: string } {
  const meta = metaLine({ at: m.at, where: m.where, title: "" }, now) as string
  const line = m.text.replace(/\s+/g, " ").trim()
  const room = Math.max(10, width - meta.length - 2)
  const chars = [...line]
  return { text: chars.length > room ? `${chars.slice(0, room - 1).join("")}…` : line, meta }
}

/** The text around the first match, in any case, to draw the match bold. */
export function matchSpan(text: string, q: string): { before: string; match: string; after: string } {
  const needle = q.trim()
  const at = needle ? text.toLowerCase().indexOf(needle.toLowerCase()) : -1
  if (at < 0) return { before: text, match: "", after: "" }
  return { before: text.slice(0, at), match: text.slice(at, at + needle.length), after: text.slice(at + needle.length) }
}
