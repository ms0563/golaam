// ─────────────────────────────────────────────────────────────────────────────
// Slides written for a deck, checked against the report (board "Make slides")
// ─────────────────────────────────────────────────────────────────────────────
// Board https://claude.ai/artifact/PaMF822fnokSUDX4h4sVW5 (the user's OK: S1a,
// S2a, S3a). The model the user picked writes the deck from a finished report
// in one call (no tools): a headline a slide, a few short lines with the
// report's own source numbers, and what to say aloud. Golaam's code then holds
// it to the report, as Found for you and the paper draft do: every number in
// a line, a kicker or the notes must be in the report; every source number
// must be one the report cites in the part the slide comes from (anywhere in
// its body when that part is not named). What fails is left out and named.
// The sources slide is the code's: only the sources the slides use, short.
// The model is the brain; the code only checks. Any language: numbers are
// matched as digits, never words.
// ─────────────────────────────────────────────────────────────────────────────
import type { Slide } from './shapes.ts'

export const DECK_RULE = `You turn a finished research report into a short slide deck. Write only what the report says: no fact, number, name or date that is not in it, and nothing about the reader the report does not say.
Answer with one JSON object and nothing else:
{"title": "the deck's title", "subtitle": "one line under it", "slides": [{"from": "the exact heading of the report part this slide comes from", "kicker": "a 2-4 word label, like Step 3 · funding", "title": "a headline that states the point, at most 9 words", "points": [{"text": "a short line, at most 15 words", "cites": [the report's source numbers for this line]}], "notes": "two or three sentences to say aloud for this slide"}]}
At most 10 slides and 4 points a slide. Give each line the source numbers the report gives that fact ([5] in the report is 5); none when the report gives none. Leave out the report's list of sources: Golaam adds it. Write in the report's own language.`

/** What the model is given: the topic, then the report as it is. */
export function deckInput(md: string, topic: string): string {
  return `Topic: ${topic.trim()}\n\nThe report:\n\n${md}`
}

type Point = { text: string; cites: number[] }
export type Deck = { title: string; subtitle: string; slides: { from: string; kicker: string; title: string; points: Point[]; notes: string }[] }

const str = (v: unknown) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '')

/** The model's answer as a deck: one JSON object, alone, in a fence, or among words; else null. */
export function parseDeck(answer: string): Deck | null {
  const start = answer.indexOf('{')
  const end = answer.lastIndexOf('}')
  if (start < 0 || end <= start) return null
  let raw: unknown
  try {
    raw = JSON.parse(answer.slice(start, end + 1))
  } catch {
    return null
  }
  const o = raw as { title?: unknown; subtitle?: unknown; slides?: unknown }
  if (typeof o?.title !== 'string' || !Array.isArray(o.slides)) return null
  const slides = o.slides
    .filter((s): s is Record<string, unknown> => Boolean(s) && typeof s === 'object')
    .slice(0, 10)
    .map(s => ({
      from: str(s.from),
      kicker: str(s.kicker).slice(0, 40),
      title: str(s.title).slice(0, 100),
      points: (Array.isArray(s.points) ? s.points : [])
        .map(p => (typeof p === 'string' ? { text: p, cites: [] } : (p as { text?: unknown; cites?: unknown })))
        .map(p => ({ text: str(p?.text).slice(0, 160), cites: (Array.isArray(p?.cites) ? p.cites : []).map(Number).filter(n => Number.isInteger(n) && n > 0) }))
        .filter(p => p.text)
        .slice(0, 4),
      notes: str(s.notes).slice(0, 600),
    }))
    .filter(s => s.title)
  return { title: str(o.title).slice(0, 120), subtitle: str(o.subtitle).slice(0, 200), slides }
}

const norm = (s: string) => s.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim()
/** Numbers as digits: 2,800 and 2800 are one; a date's parts each count. */
/** One number however it is written: 2,800 is 2800; 06 (a date's day) is 6. */
const num = (raw: string) => raw.replace(/,/g, '').replace(/^0+(?=\p{N})/u, '')
const numbers = (s: string) => (s.normalize('NFKC').match(/\p{N}+(?:[.,:]\p{N}+)*/gu) ?? []).map(num)
const CITE = /\[(\d+(?:\s*,\s*\d+)*)\]/g
const SOURCES = /^(sources|references|bibliography)\b/i

type Part = { heading: string; text: string }

/** The report as its parts (the opening has no heading) and its numbered sources. */
function readReport(md: string): { parts: Part[]; body: string; sources: Map<number, { title: string; site: string }> } {
  const parts: Part[] = [{ heading: '', text: '' }]
  const sources = new Map<number, { title: string; site: string }>()
  let inSources = false
  for (const line of md.split(/\r?\n/)) {
    const h = /^#{2,6}\s+(.*)$/.exec(line)
    if (h) {
      inSources = SOURCES.test(h[1]!.trim())
      if (!inSources) parts.push({ heading: h[1]!.trim(), text: '' })
      continue
    }
    if (inSources) {
      const s = /^\s*(\d+)\.\s+\[([^\]]*)\]\(([^)]+)\)/.exec(line)
      if (s) {
        let site = ''
        try { site = new URL(s[3]!).hostname.replace(/^www\./, '') } catch { /* no address */ }
        sources.set(Number(s[1]), { title: s[2]!.trim(), site })
      }
      continue
    }
    parts.at(-1)!.text += `${line}\n`
  }
  return { parts, body: parts.map(p => `${p.heading}\n${p.text}`).join('\n'), sources }
}

const citesIn = (text: string) => new Set([...text.matchAll(CITE)].flatMap(m => m[1]!.split(',').map(n => Number(n.trim()))))
/** The report's numbers, without its source marks and addresses. */
const knownNumbers = (body: string) => new Set(numbers(body.replace(CITE, ' ').replace(/https?:\/\/\S+/g, ' ')))

/** The first number in `text` the report does not have, or null. */
function newNumber(text: string, known: Set<string>): string | null {
  for (const raw of text.normalize('NFKC').match(/\p{N}+(?:[.,:]\p{N}+)*/gu) ?? []) if (!known.has(num(raw))) return raw
  return null
}

/**
 * A line's numbers said together somewhere in the report (one of its lines),
 * or the two that are not: "6" from one sentence and "March 2027" from
 * another must not make a new date.
 */
function apart(text: string, lines: Set<string>[]): string | null {
  const raws = [...new Set(text.normalize('NFKC').match(/\p{N}+(?:[.,:]\p{N}+)*/gu) ?? [])]
  if (raws.length < 2) return null
  const wanted = raws.map(num)
  if (lines.some(line => wanted.every(n => line.has(n)))) return null
  return `${raws[0]} and ${raws[1]} are not together in the report`
}

export type CheckedDeck = { slides: Slide[]; dropped: string[] }

/** The deck held to the report: what is not in it left out and named, the title slide first, the sources last. */
export function checkDeck(deck: Deck, md: string, topic: string): CheckedDeck {
  const { parts, body, sources } = readReport(md)
  const known = knownNumbers(body)
  const lines = body.split(/\r?\n/).map(knownNumbers).filter(l => l.size)
  const dropped: string[] = []
  const used = new Set<number>()
  const slides: Slide[] = []

  const subtitle = deck.subtitle && !newNumber(deck.subtitle, known) ? deck.subtitle : ''
  if (deck.subtitle && !subtitle) dropped.push(`the line under the title: ${newNumber(deck.subtitle, known)} is not in the report`)
  // The title slide's label: the report's own line under its title ("Road · 10 steps · 14 pages read · checked …").
  const meta = /^_([^_\n]+)_\s*$/m.exec(md)?.[1]?.trim() ?? ''
  slides.push({ title: deck.title || topic.trim(), kicker: meta || topic.trim(), points: subtitle ? [subtitle] : [] })

  for (const s of deck.slides) {
    const part = parts.find(p => p.heading && norm(p.heading) === norm(s.from))
    const allowed = citesIn(part ? part.text : body)
    const points: string[] = []
    for (const p of s.points) {
      const number = newNumber(p.text, known)
      if (number) { dropped.push(`“${p.text}”: ${number} is not in the report`); continue }
      const joined = apart(p.text, lines)
      if (joined) { dropped.push(`“${p.text}”: ${joined}`); continue }
      const stray = p.cites.find(n => !allowed.has(n) || !sources.has(n))
      if (stray !== undefined) { dropped.push(`“${p.text}”: [${stray}] is not cited in ${part ? `“${part.heading}”` : 'the report'}`); continue }
      p.cites.forEach(n => used.add(n))
      points.push(p.cites.length ? `${p.text} [${p.cites.join(', ')}]` : p.text)
    }
    if (!points.length) { dropped.push(`“${s.title}”: nothing on it was in the report`); continue }
    const titleNumber = newNumber(s.title, known)
    if (titleNumber) { dropped.push(`“${s.title}”: ${titleNumber} is not in the report`); continue }
    const notesNumber = s.notes ? newNumber(s.notes, known) : null
    if (notesNumber) dropped.push(`the notes on “${s.title}”: ${notesNumber} is not in the report`)
    slides.push({ title: s.title, kicker: newNumber(s.kicker, known) ? '' : s.kicker, points, notes: notesNumber ? '' : s.notes })
  }

  const list = [...used].sort((a, b) => a - b).map(n => {
    const src = sources.get(n)!
    return `[${n}] ${src.title}${src.site ? ` · ${src.site}` : ''}`
  })
  if (list.length) slides.push({ title: 'Sources', kicker: '', points: list })
  return { slides, dropped }
}
