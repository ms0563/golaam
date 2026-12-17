// ─────────────────────────────────────────────────────────────────────────────
// Save a research result as a document (board "Save as PDF, Word or Markdown")
// ─────────────────────────────────────────────────────────────────────────────
// Made when asked (F3a), into the run's own folder (documents/<look>/), so
// deleting the run deletes them; a PDF made again only when the report is
// newer than it. The page and the terminal both reach this through the
// research route (routes/research.mjs → list-research.mjs document).
// ─────────────────────────────────────────────────────────────────────────────
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
// @ts-ignore the page's own file name for a saved report, plain JavaScript
import { saveName } from '../../../web-ui/public/sections/report-reader.mjs'
import { makeDocx } from './docx.ts'
import { findLook } from './templates.ts'
import { makePdf as makePdfReal } from './pdf.ts'

export type SaveKind = 'pdf' | 'docx' | 'md'
export type Saved =
  | { ok: true; file: string; name: string; pages?: number; missingHeadings?: string[]; missingChars?: string[] }
  | { ok: false; error: string; needsLatex?: true }

type Job = { dir: string; topic: string; report: string; started?: number }

export async function saveAs(job: Job, as: SaveKind, lookId: string, { makePdf = makePdfReal, root }: { makePdf?: typeof makePdfReal; root?: string } = {}): Promise<Saved> {
  const name = String(saveName(job.topic)).replace(/\.md$/, `.${as}`)
  if (as === 'md') return { ok: true, file: job.report, name }
  const look = findLook(lookId, root)
  // One of the person's own looks makes only what it has a template for.
  const own = look.own
  const yours = look.name.replace(/ \(yours\)$/, '')
  if (own && as === 'pdf' && !own.tex) return { ok: false, error: `Your look "${yours}" has no LaTeX template, so no PDF: /add-template adds one, or pick another look.` }
  if (own && as === 'docx' && !own.docx) return { ok: false, error: `Your look "${yours}" has no Word template, so no Word file: /add-template adds one, or pick another look.` }
  const dir = join(job.dir, 'documents', look.id)
  mkdirSync(dir, { recursive: true })
  const markdown = readFileSync(job.report, 'utf8')
  // The run's own day, for a title page.
  const date = new Date(job.started ?? Date.now()).toISOString().slice(0, 10)
  // Kept under the topic's own name (as the board shows it), in the look's folder.
  const file = join(dir, name)
  if (as === 'docx') {
    writeFileSync(file, makeDocx(markdown, look, { date, ...(own?.docx ? { template: new Uint8Array(readFileSync(own.docx)) } : {}) }))
    return { ok: true, file, name }
  }
  const check = join(dir, 'check.json')
  if (existsSync(file) && existsSync(check) && statSync(file).mtimeMs >= statSync(job.report).mtimeMs) {
    return { ok: true, file, name, ...JSON.parse(readFileSync(check, 'utf8')) }
  }
  const made = await makePdf(markdown, look, dir, { date })
  if (made.ok === false) return { ok: false, error: made.error, ...(made.needsLatex ? { needsLatex: true as const } : {}) }
  renameSync(made.file, file)
  const result = { pages: made.pages, missingHeadings: made.missingHeadings, missingChars: made.missingChars }
  writeFileSync(check, JSON.stringify(result))
  return { ok: true, file, name, ...result }
}
