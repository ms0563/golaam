import { describe, expect, test } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { strFromU8, unzipSync } from 'fflate'
import { makeDocx } from './docx.ts'
import { lookOf } from './looks.ts'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { saveAs } from './save.ts'

// Board "Save as PDF, Word or Markdown" (F3a): made when asked, kept in the
// run's folder, made again only when the report changed.

function job() {
  const dir = mkdtempSync(join(tmpdir(), 'gn-save-'))
  writeFileSync(join(dir, 'report.md'), '# Battery ageing\n\n## Summary\n\nText.')
  return { dir, topic: 'Battery ageing: why?', report: join(dir, 'report.md'), started: Date.UTC(2026, 9, 15, 12) }
}

describe('save as', () => {
  test('Markdown: the report itself, named after the topic', async () => {
    const j = job()
    try {
      expect(await saveAs(j, 'md', 'academic')).toEqual({ ok: true, file: j.report, name: 'Battery ageing why.md' })
    } finally {
      rmSync(j.dir, { recursive: true, force: true })
    }
  })
  test('Word: written into the run\'s folder, in the look picked', async () => {
    const j = job()
    try {
      const saved = await saveAs(j, 'docx', 'thesis')
      expect(saved).toEqual({ ok: true, file: join(j.dir, 'documents', 'thesis', 'Battery ageing why.docx'), name: 'Battery ageing why.docx' })
      expect(existsSync(join(j.dir, 'documents', 'thesis', 'Battery ageing why.docx'))).toBe(true)
    } finally {
      rmSync(j.dir, { recursive: true, force: true })
    }
  })
  test('PDF: made once and kept with its check; made again when the report changed; the run\'s date on a title page', async () => {
    const j = job()
    try {
      const calls: { dir: string; date?: string }[] = []
      const makePdf = async (_md: string, _look: unknown, dir: string, o: { date?: string }) => {
        calls.push({ dir, date: o.date })
        writeFileSync(join(dir, 'document.pdf'), '%PDF')
        return { ok: true as const, file: join(dir, 'document.pdf'), pages: 3, missingHeadings: [], missingChars: ['ঌ'] }
      }
      const first = await saveAs(j, 'pdf', 'thesis', { makePdf })
      expect(first).toEqual({ ok: true, file: join(j.dir, 'documents', 'thesis', 'Battery ageing why.pdf'), name: 'Battery ageing why.pdf', pages: 3, missingHeadings: [], missingChars: ['ঌ'] })
      expect(calls).toEqual([{ dir: join(j.dir, 'documents', 'thesis'), date: '2026-10-15' }])
      expect(await saveAs(j, 'pdf', 'thesis', { makePdf })).toEqual(first)
      expect(calls.length).toBe(1)
      // The report written again (a later time): the PDF too.
      const later = new Date(Date.now() + 60_000)
      utimesSync(j.report, later, later)
      await saveAs(j, 'pdf', 'thesis', { makePdf })
      expect(calls.length).toBe(2)
      expect(JSON.parse(readFileSync(join(j.dir, 'documents', 'thesis', 'check.json'), 'utf8'))).toEqual({ pages: 3, missingHeadings: [], missingChars: ['ঌ'] })
    } finally {
      rmSync(j.dir, { recursive: true, force: true })
    }
  })
  test('PDF without LaTeX: said, nothing kept', async () => {
    const j = job()
    try {
      const makePdf = async () => ({ ok: false as const, needsLatex: true as const, error: 'PDF needs LaTeX…' })
      expect(await saveAs(j, 'pdf', 'academic', { makePdf })).toEqual({ ok: false, needsLatex: true, error: 'PDF needs LaTeX…' })
      expect(existsSync(join(j.dir, 'documents', 'academic', 'check.json'))).toBe(false)
    } finally {
      rmSync(j.dir, { recursive: true, force: true })
    }
  })
})

// Board "Save as PDF, Word or Markdown" (L1a): your own look, from /add-template's research templates.
describe('save as, in your own look', () => {
  function templates() {
    const root = mkdtempSync(join(tmpdir(), 'gn-tpls-'))
    const word = join(root, 'research', 'my-word')
    const uni = join(root, 'research', 'my-uni')
    mkdirSync(word, { recursive: true })
    mkdirSync(uni, { recursive: true })
    writeFileSync(join(word, 'TEMPLATE.md'), '- **Type:** Research\n- **Format:** Word')
    writeFileSync(join(word, 'template.docx'), makeDocx('# Sample', lookOf('clean')))
    writeFileSync(join(uni, 'TEMPLATE.md'), '- **Type:** Research\n- **Format:** LaTeX\n- **Engine:** xelatex')
    writeFileSync(join(uni, 'template.tex'), '\documentclass{uni}\n\begin{document}\n%%GOLAAM-BODY%%\n\end{document}\n')
    writeFileSync(join(uni, 'uni.cls'), '% the university class')
    return root
  }
  test('Word in your Word file\'s look; a PDF in a look with no LaTeX template, said', async () => {
    const j = job()
    const root = templates()
    try {
      const word = await saveAs(j, 'docx', 'own-my-word', { root })
      expect(word.ok).toBe(true)
      expect(strFromU8(unzipSync(new Uint8Array(readFileSync(word.ok ? word.file : '')))['word/styles.xml']!)).toContain('w:ascii="Arial"')
      expect(await saveAs(j, 'pdf', 'own-my-word', { root })).toEqual({ ok: false, error: 'Your look "my-word" has no LaTeX template, so no PDF: /add-template adds one, or pick another look.' })
      expect(await saveAs(j, 'docx', 'own-my-uni', { root })).toEqual({ ok: false, error: 'Your look "my-uni" has no Word template, so no Word file: /add-template adds one, or pick another look.' })
    } finally {
      rmSync(j.dir, { recursive: true, force: true })
      rmSync(root, { recursive: true, force: true })
    }
  })
  test('a PDF in your LaTeX template: its own files beside it, its own engine', async () => {
    const j = job()
    const root = templates()
    try {
      const runs: string[] = []
      const { makePdf } = await import('./pdf.ts')
      const run = async (cmd: string, _a: string[], cwd: string) => {
        runs.push(cmd)
        expect(existsSync(join(cwd, 'uni.cls'))).toBe(true)
        expect(readFileSync(join(cwd, 'document.tex'), 'utf8')).toContain('\documentclass{uni}')
        writeFileSync(join(cwd, 'document.pdf'), '%PDF')
        return { code: 0, out: '' }
      }
      const saved = await saveAs(j, 'pdf', 'own-my-uni', { root, makePdf: (md, look, dir, o) => makePdf(md, look, dir, { ...o, run, readPdf: async () => ({ text: 'Battery ageing Summary', pages: 1 }) }) })
      expect(saved).toMatchObject({ ok: true, pages: 1, missingHeadings: [] })
      expect(runs).toEqual(['xelatex', 'xelatex'])
    } finally {
      rmSync(j.dir, { recursive: true, force: true })
      rmSync(root, { recursive: true, force: true })
    }
  })
})
