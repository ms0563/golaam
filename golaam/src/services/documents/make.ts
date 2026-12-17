// ─────────────────────────────────────────────────────────────────────────────
// Make ▾: a research result in other shapes (board "After a research is done", A1a)
// ─────────────────────────────────────────────────────────────────────────────
// Slides (a PDF on the documents road, and PowerPoint), a spoken summary
// (Studio's own narration, narrate.py, in the voice picked in Studio), and the
// summary sent to the phone (Telegram, with the PDF). Each from the report
// itself (shapes.ts), kept in the run's folder (documents/<shape>/), named after
// the topic. A paper draft from a report is a run of its own (researchJob.ts).
// ─────────────────────────────────────────────────────────────────────────────
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
// @ts-ignore the page's own file name for a saved report, plain JavaScript
import { saveName } from '../../../web-ui/public/sections/report-reader.mjs'
import { getStudioDir, venvPython } from '../../skills/bundled/studio.ts'
import { readConfig, readToken, telegramClient, telegramUpload } from '../telegram/telegram.ts'
import { checkDeck, parseDeck } from './deck.ts'
import { makePdf, type ReadPdf, type Run } from './pdf.ts'
import { saveAs } from './save.ts'
import { reportSummary, slideOutline, spokenText } from './shapes.ts'
import { makePptx, makeSlidesPdf } from './slides.ts'

export type Shape = 'slides' | 'spoken' | 'phone'

/** The model's deck for the next Slides, in the run's slides folder (routes/research.mjs writes it; used once). */
export const DECK_ASKED = 'deck-asked.txt'
export type Made = { ok: true; files?: string[]; line: string } | { ok: false; error: string }
type Job = { dir: string; id?: string; topic: string; report: string; started?: number }
export type Narrate = (text: string, outDir: string) => Promise<{ ok: true; seconds?: number } | { ok: false; error: string }>
export type Phone = { chatId: number; say: (html: string) => Promise<void>; file: (path: string, name: string) => Promise<void> } | null

/** Studio's narration (its own helper and Python), in the voice picked in Studio. */
const studioNarrate: Narrate = (text, outDir) =>
  new Promise(resolve => {
    const dir = getStudioDir()
    const helper = join(dir, 'helpers', 'narrate.py')
    if (!existsSync(helper) || !existsSync(venvPython(dir))) return resolve({ ok: false, error: 'no-studio' })
    const child = spawn(venvPython(dir), [helper, '--text', text, '--out-dir', outDir], { windowsHide: true, timeout: 180_000 })
    let out = ''
    child.stdout.on('data', d => (out += d))
    child.on('error', e => resolve({ ok: false, error: e.message }))
    child.on('close', () => {
      try {
        const said = JSON.parse(out.trim().split('\n').at(-1) ?? '{}')
        resolve(said.ok ? { ok: true, seconds: Math.round(Number(said.duration) || 0) } : { ok: false, error: String(said.state ?? said.error ?? 'failed') })
      } catch {
        resolve({ ok: false, error: out.trim().slice(-200) || 'Studio said nothing.' })
      }
    })
  })

/** The phone, when Telegram is connected and paired: the summary as a message, a file after it. */
function telegramPhone(): Phone {
  const token = readToken()
  const chatId = readConfig().owner?.chatId
  if (!token || !chatId) return null
  const call = telegramClient(token)
  const upload = telegramUpload(token)
  return {
    chatId,
    say: async html => void (await call('sendMessage', { chat_id: chatId, text: html, parse_mode: 'HTML' })),
    file: async (path, name) => void (await upload('sendDocument', { chat_id: chatId }, { field: 'document', path, name })),
  }
}

const html = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const howLong = (s: number) => (s < 90 ? `${s} seconds` : `about ${Math.round(s / 60)} minutes`)

export async function makeShape(
  job: Job,
  shape: Shape,
  { run, readPdf, narrate = studioNarrate, telegram }: { run?: Run; readPdf?: ReadPdf; narrate?: Narrate; telegram?: Phone } = {},
): Promise<Made> {
  const base = String(saveName(job.topic)).replace(/\.md$/, '')
  const md = readFileSync(job.report, 'utf8')

  if (shape === 'slides') {
    const dir = join(job.dir, 'documents', 'slides')
    mkdirSync(dir, { recursive: true })
    // Board "Make slides" (S1a): the deck your model wrote (routes/research.mjs asked it, just
    // before), held to the report; without one, the report's own sentences, in the same look.
    const asked = join(dir, DECK_ASKED)
    const wasAsked = existsSync(asked)
    const deck = wasAsked ? parseDeck(readFileSync(asked, 'utf8')) : null
    rmSync(asked, { force: true })
    const checked = deck ? checkDeck(deck, md, job.topic) : null
    const written = checked && checked.slides.length > 1 ? checked : null
    const slides = written ? written.slides : slideOutline(md, job.topic)
    const leftOut = written?.dropped.length ? ` · left out, not in the report: ${written.dropped.slice(0, 2).join('; ')}${written.dropped.length > 2 ? `; and ${written.dropped.length - 2} more` : ''}` : ''
    const how = written ? `, written by your model and checked against the report${leftOut}` : wasAsked ? ' · from the report’s own sentences: no model wrote them' : ''
    const pptx = join(dir, `${base}.pptx`)
    writeFileSync(pptx, makePptx(slides))
    const pdf = await makeSlidesPdf(slides, dir, { ...(run ? { run } : {}), ...(readPdf ? { readPdf } : {}) })
    if (pdf.ok === false) {
      const why = pdf.needsLatex ? 'LaTeX is not installed (/setup-golaam installs it)' : pdf.error
      return { ok: true, files: [pptx], line: `✓ ${base}.pptx · no PDF: ${why}` }
    }
    const file = join(dir, `${base}.pdf`)
    renameSync(pdf.file, file)
    const missing = pdf.missingHeadings.length ? `: ${pdf.missingHeadings.length} slide title${pdf.missingHeadings.length === 1 ? '' : 's'} not found in it` : written ? '' : ': checked'
    // The deck's slides (the PDF may add a page of speaker notes).
    return { ok: true, files: [file, pptx], line: `✓ ${base}.pdf, ${slides.length} slides${missing}${how} · ${base}.pptx` }
  }

  if (shape === 'spoken') {
    const dir = join(job.dir, 'documents', 'spoken')
    const said = await narrate(spokenText(md, job.topic), dir)
    if (said.ok === false) {
      return { ok: false, error: /no-studio|no-edge-tts/.test(said.error) ? "A spoken summary needs Studio's voices: /setup-golaam sets them up." : `It could not be spoken: ${said.error}` }
    }
    const file = join(dir, `${base}.mp3`)
    renameSync(join(dir, 'voice.mp3'), file)
    return { ok: true, files: [file], line: `✓ ${base}.mp3${said.seconds ? ` · ${howLong(said.seconds)}` : ''}` }
  }

  // To the phone: the summary, then the PDF (the report itself where no PDF can be made).
  const phone = telegram === undefined ? telegramPhone() : telegram
  if (!phone) return { ok: false, error: 'Telegram is not connected: Settings › Telegram connects your phone.' }
  const summary = reportSummary(md).slice(0, 3500)
  await phone.say(`<b>${html(job.topic)}</b>${summary ? `\n${html(summary)}` : ''}`)
  const pdf = await saveAs(job, 'pdf', 'academic', { makePdf: (m, l, d, o) => makePdf(m, l, d, { ...o, ...(run ? { run } : {}), ...(readPdf ? { readPdf } : {}) }) })
  if (pdf.ok) {
    await phone.file(pdf.file, pdf.name)
    return { ok: true, line: `✓ Sent to your phone: the summary and ${pdf.name}` }
  }
  await phone.file(job.report, `${base}.md`)
  return { ok: true, line: `✓ Sent to your phone: the summary and ${base}.md (no PDF: ${(pdf as { error: string }).error})` }
}
