import { describe, expect, test } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DECK_ASKED, makeShape } from './make.ts'

// Board "After a research is done" (Make ▾): slides, a spoken summary, sent to
// the phone, a paper draft from it. Hermetic: LaTeX, Studio's voice and
// Telegram are stood in for.

const REPORT = '## Summary\n\nBatteries age through SEI growth [1].\n\n## Chemical ageing\n\n- SEI eats lithium.\n\n## Sources\n\n1. [Menye 2025](https://doi.org/10.1/a)'
function job() {
  const dir = mkdtempSync(join(tmpdir(), 'gn-make-'))
  writeFileSync(join(dir, 'report.md'), REPORT)
  return { dir, id: '2026-10-15-120000', topic: 'Battery ageing', report: join(dir, 'report.md'), started: Date.UTC(2026, 9, 15) }
}
const fakeLatex = async (_c: string, _a: string[], cwd: string) => {
  writeFileSync(join(cwd, 'document.pdf'), '%PDF')
  return { code: 0, out: '' }
}
const readBack = async () => ({ text: 'Battery ageing Summary Chemical ageing Sources', pages: 4 })

describe('making other shapes', () => {
  test('slides: a PDF and a PowerPoint, named after the topic, kept in the run\'s folder; the PDF checked', async () => {
    const j = job()
    try {
      const made = await makeShape(j, 'slides', { run: fakeLatex, readPdf: readBack })
      expect(made).toEqual({ ok: true, files: [join(j.dir, 'documents', 'slides', 'Battery ageing.pdf'), join(j.dir, 'documents', 'slides', 'Battery ageing.pptx')], line: '✓ Battery ageing.pdf, 4 slides: checked · Battery ageing.pptx' })
      expect(existsSync(made.ok ? made.files![1]! : '')).toBe(true)
    } finally {
      rmSync(j.dir, { recursive: true, force: true })
    }
  })
  // Board "Make slides" (S1a): the model's deck, held to the report; without one, the report's own sentences.
  test('slides written by your model: used once checked, and what was left out is named', async () => {
    const j = job()
    try {
      mkdirSync(join(j.dir, 'documents', 'slides'), { recursive: true })
      writeFileSync(join(j.dir, 'documents', 'slides', DECK_ASKED), JSON.stringify({
        title: 'How batteries age',
        subtitle: '',
        slides: [
          { from: 'Summary', kicker: 'Summary', title: 'SEI growth ages batteries', points: [{ text: 'SEI growth is the main cause', cites: [1] }, { text: 'It doubles every 40 cycles', cites: [1] }], notes: 'Lead with SEI.' },
        ],
      }))
      const made = await makeShape(j, 'slides', { run: fakeLatex, readPdf: async () => ({ text: 'How batteries age SEI growth ages batteries Sources', pages: 4 }) })
      expect(made).toEqual({
        ok: true,
        files: [join(j.dir, 'documents', 'slides', 'Battery ageing.pdf'), join(j.dir, 'documents', 'slides', 'Battery ageing.pptx')],
        line: '✓ Battery ageing.pdf, 3 slides, written by your model and checked against the report · left out, not in the report: “It doubles every 40 cycles”: 40 is not in the report · Battery ageing.pptx',
      })
      // Used once: the next Make asks again.
      expect(existsSync(join(j.dir, 'documents', 'slides', DECK_ASKED))).toBe(false)
    } finally {
      rmSync(j.dir, { recursive: true, force: true })
    }
  })
  test('no deck from the model: the report’s own sentences, in the same look, and said', async () => {
    const j = job()
    try {
      mkdirSync(join(j.dir, 'documents', 'slides'), { recursive: true })
      writeFileSync(join(j.dir, 'documents', 'slides', DECK_ASKED), '')
      const made = await makeShape(j, 'slides', { run: fakeLatex, readPdf: readBack })
      expect(made.ok && made.line).toBe('✓ Battery ageing.pdf, 4 slides: checked · from the report’s own sentences: no model wrote them · Battery ageing.pptx')
    } finally {
      rmSync(j.dir, { recursive: true, force: true })
    }
  })
  test('slides without LaTeX: the PowerPoint still made, and said', async () => {
    const j = job()
    try {
      const noLatex = async () => {
        throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' })
      }
      expect(await makeShape(j, 'slides', { run: noLatex, readPdf: readBack })).toEqual({ ok: true, files: [join(j.dir, 'documents', 'slides', 'Battery ageing.pptx')], line: '✓ Battery ageing.pptx · no PDF: LaTeX is not installed (/setup-golaam installs it)' })
    } finally {
      rmSync(j.dir, { recursive: true, force: true })
    }
  })
  test("a spoken summary: Studio's narration of the title and the summary, without citation marks", async () => {
    const j = job()
    try {
      const asked: string[] = []
      const narrate = async (text: string, outDir: string) => {
        asked.push(text)
        mkdirSync(outDir, { recursive: true })
        writeFileSync(join(outDir, 'voice.mp3'), 'ID3')
        return { ok: true as const, seconds: 9 }
      }
      const made = await makeShape(j, 'spoken', { narrate })
      expect(asked).toEqual(['Battery ageing. Batteries age through SEI growth.'])
      expect(made).toEqual({ ok: true, files: [join(j.dir, 'documents', 'spoken', 'Battery ageing.mp3')], line: '✓ Battery ageing.mp3 · 9 seconds' })
      expect(readFileSync(join(j.dir, 'documents', 'spoken', 'Battery ageing.mp3'), 'utf8')).toBe('ID3')
      const noStudio = async () => ({ ok: false as const, error: 'no-edge-tts' })
      expect(await makeShape(j, 'spoken', { narrate: noStudio })).toEqual({ ok: false, error: "A spoken summary needs Studio's voices: /setup-golaam sets them up." })
    } finally {
      rmSync(j.dir, { recursive: true, force: true })
    }
  })
  test('to the phone: the summary as a message, then the PDF; not connected, said', async () => {
    const j = job()
    try {
      const sent: unknown[] = []
      const telegram = { chatId: 42, say: async (text: string) => void sent.push(['say', text]), file: async (path: string, name: string) => void sent.push(['file', path, name]) }
      const made = await makeShape(j, 'phone', { telegram, run: fakeLatex, readPdf: readBack })
      expect(sent).toEqual([['say', '<b>Battery ageing</b>\nBatteries age through SEI growth [1].'], ['file', join(j.dir, 'documents', 'academic', 'Battery ageing.pdf'), 'Battery ageing.pdf']])
      expect(made).toEqual({ ok: true, line: '✓ Sent to your phone: the summary and Battery ageing.pdf' })
      expect(await makeShape(j, 'phone', { telegram: null })).toEqual({ ok: false, error: 'Telegram is not connected: Settings › Telegram connects your phone.' })
    } finally {
      rmSync(j.dir, { recursive: true, force: true })
    }
  })
})
