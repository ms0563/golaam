// ─────────────────────────────────────────────────────────────────────────────
// A research result in other shapes (board "After a research is done": Make ▾)
// ─────────────────────────────────────────────────────────────────────────────
// Made from the report itself, never rewritten by a model: what the phone gets,
// what is spoken and what the slides show say only what the report says, at
// once and for nothing. Read with the page's own Markdown reading.
// ─────────────────────────────────────────────────────────────────────────────
// @ts-ignore the page's own Markdown reading, plain JavaScript
import { documentBlocks, inlineSpans } from '../../../web-ui/public/markdown-blocks.mjs'
import { REFERENCE_HEADINGS } from './looks.ts'

type Block = { type: string; level?: number; text?: string; lines?: string[]; items?: string[] }
type Section = { title: string; paragraphs: string[]; items: string[] }
export type Slide = { title: string; points: string[]; kicker?: string; notes?: string }

const plain = (text: string) => (inlineSpans(text) as { text: string }[]).map(s => s.text).join('').replace(/\s+/g, ' ').trim()

/** The report as its opening (before any section) and its sections, each in plain words. */
function read(md: string): { intro: string[]; sections: Section[] } {
  const intro: string[] = []
  const sections: Section[] = []
  for (const b of documentBlocks(md) as Block[]) {
    if (b.type === 'heading') {
      if (b.level! >= 2) sections.push({ title: plain(b.text!), paragraphs: [], items: [] })
      continue
    }
    const where = sections.at(-1)
    if (b.type === 'para') (where ? where.paragraphs : intro).push(plain(b.lines!.join(' ')))
    else if (b.type === 'list' && where) where.items.push(...b.items!.map(plain))
    else if (b.type === 'quote') (where ? where.paragraphs : intro).push(plain(b.text!))
  }
  return { intro, sections }
}

/** Its summary: the first section (a Summary, an Abstract, or what is new), in plain words. */
export function reportSummary(md: string): string {
  const first = read(md).sections.find(s => s.paragraphs.length || s.items.length)
  return first ? [...first.paragraphs, ...first.items].join(' ') : ''
}

/** For a voice: the title, then the summary, without the marks a voice would read out; about three minutes at most. */
export function spokenText(md: string, topic: string): string {
  const said = reportSummary(md)
    .replace(/\s*\[(\d+(\s*[,–-]\s*\d+)*|not confirmed|citation not found)\]/g, '')
    .replace(/\s*\([^()]*\b(\d{4}[a-z]?|n\.d\.)\)/g, '')
    .replace(/\s+([.,;:!?])/g, '$1')
    .trim()
  const words = `${topic.trim()}. ${said}`.split(/\s+/)
  return words.length > 450 ? `${words.slice(0, 450).join(' ')}…` : words.join(' ')
}

const clip = (s: string) => (s.length > 200 ? `${s.slice(0, 199).trimEnd()}…` : s)
/** Sentences, not split at "et al.," or "e.g. x": a full stop, a space, then a capital or a number. */
const sentences = (text: string) => text.split(/(?<=[.!?])\s+(?=[\p{Lu}\p{N}"'(\[])/u).filter(Boolean)

/** Slides: a title slide, one a section with at most five points (its list, else its sentences), the sources last. */
export function slideOutline(md: string, topic: string): Slide[] {
  const { intro, sections } = read(md)
  const slides: Slide[] = [{ title: topic.trim(), points: intro.slice(0, 3).map(clip) }]
  for (const s of sections.slice(0, 18)) {
    const sources = REFERENCE_HEADINGS.test(s.title)
    const points = s.items.length ? s.items : sources ? s.paragraphs : s.paragraphs.flatMap(sentences)
    if (!points.length) continue
    slides.push({ title: s.title, points: points.slice(0, sources ? 6 : 5).map(clip) })
  }
  return slides
}
