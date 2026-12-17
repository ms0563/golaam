// ─────────────────────────────────────────────────────────────────────────────
// The library: searching inside every finished report (board "After a research is done")
// ─────────────────────────────────────────────────────────────────────────────
// The Research list on both screens asks this (routes/research.mjs →
// list-research.mjs search). Every word asked for must be in the report or its
// title, in any case and any script (Unicode-normalised, nothing per language);
// the line it was found in comes back to show. Reports are read as they are:
// a few hundred files are read in well under a second, so no index to keep.
// ─────────────────────────────────────────────────────────────────────────────
import { readFileSync } from 'node:fs'

type Searchable = { dir: string; topic: string; status: string; report?: string }
export type ReportMatch = { dir: string; snippet: string }

const norm = (s: string) => s.normalize('NFKC').toLowerCase()

/** A report's words as read: no heading or list marks, emphasis, code ticks or link syntax (snake_case stays a word). */
function plainWords(markdown: string): string {
  return markdown
    .replace(/^\s{0,3}(#{1,6}|>|[-*+]|\d+[.)])\s+/gm, '')
    .replace(/!?\[([^\]\n]*)\]\([^)\n]*\)/g, '$1')
    .replace(/`+/g, '')
    .replace(/(\*\*|__|~~)(?=\S)|(?<=\S)(\*\*|__|~~)/g, '')
    .replace(/(^|[\s(])[*_](?=\S)/g, '$1')
    .replace(/(?<=\S)[*_](?=[\s).,;:!?]|$)/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

/** The text around where it was found: up to ~30 characters before, ~80 after, cut at word edges. */
function around(flat: string, at: number, length: number): string {
  let start = Math.max(0, at - 30)
  if (start > 0) start = flat.indexOf(' ', start) + 1 || at
  let end = Math.min(flat.length, at + length + 80)
  if (end < flat.length) end = flat.lastIndexOf(' ', end) > at + length ? flat.lastIndexOf(' ', end) : end
  return `${start > 0 ? '…' : ''}${flat.slice(start, end).trim()}${end < flat.length ? '…' : ''}`
}

export function searchReports(q: string, jobs: Searchable[]): ReportMatch[] {
  const words = norm(q).split(/\s+/).filter(Boolean)
  if (!words.length) return []
  const out: ReportMatch[] = []
  for (const job of jobs) {
    if (job.status !== 'done' || !job.report) continue
    let text: string
    try {
      text = readFileSync(job.report, 'utf8')
    } catch {
      continue
    }
    const flat = plainWords(text)
    const hay = norm(`${job.topic} ${flat}`)
    if (!words.every(w => hay.includes(w))) continue
    // Where the first word is in the text; a match in the title alone shows the report's start.
    const at = norm(flat).indexOf(words[0]!)
    out.push({ dir: job.dir, snippet: at >= 0 ? around(flat, at, words[0]!.length) : around(flat, 0, 0) })
  }
  return out
}
