// ─────────────────────────────────────────────────────────────────────────────
// A report as a PDF: made, read back, checked (board "Save as PDF, Word or Markdown")
// ─────────────────────────────────────────────────────────────────────────────
// The way the Job Search's CVs are made (skills/apply: lualatex, then the PDF
// read back): the LaTeX from latex.ts, compiled with lualatex (twice where
// there is a contents list), then read back with Golaam's own PDF reader
// (plugins/documents.mjs pdfText) and checked: every heading in it; any
// character no font could show, named, never left blank without a word.
// The shared piece /apply can move onto as its own step (decided 2026-10-15).
// ─────────────────────────────────────────────────────────────────────────────
import { spawn } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
// @ts-ignore the page's own Markdown reading, plain JavaScript
import { documentBlocks, inlineSpans } from '../../../web-ui/public/markdown-blocks.mjs'
import { type Fonts, fontsFor, type Look } from './looks.ts'
import { toLatex } from './latex.ts'
import { fillLatex } from './templates.ts'

export type Run = (cmd: string, args: string[], cwd: string) => Promise<{ code: number; out: string }>
export type ReadPdf = (bytes: Uint8Array) => Promise<{ text: string; pages: number }>
export type PdfMade =
  | { ok: true; file: string; pages: number; missingHeadings: string[]; missingChars: string[] }
  | { ok: false; error: string; needsLatex?: true }

/** A program run to its end, its output kept; three minutes at most. */
const runProgram: Run = (cmd, args, cwd) =>
  new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { cwd, windowsHide: true, timeout: 180_000 })
    let out = ''
    child.stdout.on('data', d => (out += d))
    child.stderr.on('data', d => (out += d))
    child.on('error', reject)
    child.on('close', code => resolve({ code: code ?? 1, out }))
  })

const readWithGolaam: ReadPdf = async bytes => {
  // @ts-ignore Golaam's own PDF reader, plain JavaScript
  const { pdfText } = await import('../../../plugins/documents.mjs')
  return pdfText(bytes)
}

/** Text as compared: LaTeX prints ' and " curly, so quote marks count as one (found live, board "Make slides"). */
const norm = (s: string) => s.toLowerCase().replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[­\s]+/g, ' ').trim()

export async function makePdf(
  markdown: string,
  look: Look,
  dir: string,
  { fonts = fontsFor(), run = runProgram, readPdf = readWithGolaam, date = '' }: { fonts?: Fonts; run?: Run; readPdf?: ReadPdf; date?: string } = {},
): Promise<PdfMade> {
  mkdirSync(dir, { recursive: true })
  // One of the person's own LaTeX templates (templates.ts): its files beside it (a class, fonts), its own engine.
  const own = look.own?.tex ? look.own : undefined
  if (own) for (const f of readdirSync(own.dir)) if (!/^(TEMPLATE\.md|template\.(tex|docx))$/.test(f)) cpSync(join(own.dir, f), join(dir, f), { recursive: true })
  const tex = own ? fillLatex(readFileSync(own.tex!, 'utf8'), markdown) : toLatex(markdown, look, { fonts, date })
  const headings = (documentBlocks(markdown) as { type: string; text?: string }[])
    .filter(b => b.type === 'heading')
    .map(b => (inlineSpans(b.text) as { text: string }[]).map(s => s.text).join('').trim())
  // Twice where there is a contents list: the first run learns the pages, the second writes them.
  // A template of their own may have a contents list or references: twice, to be sure.
  return compileTex(tex, dir, { engine: own?.engine ?? 'lualatex', runs: look.contents || own ? 2 : 1, run, readPdf, expect: headings })
}

/**
 * A LaTeX document compiled into document.pdf in `dir`, read back and checked:
 * every line in `expect` (the headings, or the slides' titles) found in it, and
 * any character no font had, named. Shared by documents and slides.
 */
export async function compileTex(
  tex: string,
  dir: string,
  { engine = 'lualatex', runs = 1, run = runProgram, readPdf = readWithGolaam, expect = [] as string[] }: { engine?: string; runs?: number; run?: Run; readPdf?: ReadPdf; expect?: string[] } = {},
): Promise<PdfMade> {
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'document.tex'), tex)
  const log = () => (existsSync(join(dir, 'document.log')) ? readFileSync(join(dir, 'document.log'), 'utf8') : '')
  for (let i = 0; i < runs; i++) {
    let result: { code: number; out: string }
    try {
      result = await run(engine, ['-interaction=nonstopmode', '-halt-on-error', 'document.tex'], dir)
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return { ok: false, needsLatex: true, error: 'PDF needs LaTeX, which is not installed. /setup-golaam installs it (MiKTeX, free). Word and Markdown work now.' }
      return { ok: false, error: `The PDF could not be made: ${(e as Error).message}` }
    }
    if (result.code !== 0 || !existsSync(join(dir, 'document.pdf'))) {
      const first = log().split('\n').find(l => l.startsWith('! '))?.slice(2).trim()
      return { ok: false, error: `The PDF could not be made: ${first || `lualatex stopped (${result.code}).`}` }
    }
  }
  const file = join(dir, 'document.pdf')
  const missingChars = [...new Set([...log().matchAll(/Missing character: There is no (.+?) \(U\+/g)].map(m => m[1]!))]
  const read = await readPdf(new Uint8Array(readFileSync(file)))
  const text = norm(read.text)
  return { ok: true, file, pages: read.pages, missingHeadings: expect.filter(h => !text.includes(norm(h))), missingChars }
}
