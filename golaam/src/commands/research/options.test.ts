// Board "Applications: find, check, track" (3.1, step 4): found cards. The AI finds and understands;
// Golaam's code checks: each quote on its page, "Can you apply?" kept only when its sentence is there,
// a listed-countries sentence against the person's own words, a passed deadline closed, warning signs
// from the sources' own judgement. Hermetic: no model, no network; the pages are made up here.
import { DOCUMENT_KINDS } from '../../skills/bundled/studies.ts'
import { describe, expect, test } from 'bun:test'
import { markNew, OPTIONS_NOTES, optionsMarkdown, optionsPlanNote, OPTIONS_SHAPE, parseOptions } from './options.ts'

const DAAD = 'DAAD study scholarship. Applicants from all countries may apply. The scholarship pays a monthly stipend, travel and health insurance. Applications close on 15 November 2026. Please send a curriculum vitae in Europass format and a letter of motivation (max. 2 pages).'
const LISTED = 'Eligible countries: Kenya, Ghana, Nigeria and Uganda. Funding covers tuition and a living allowance.'
const AGENT = 'Guaranteed scholarship! Pay a 50 dollar processing fee before you apply. Deadline 30 December 2026.'
const pages = [
  { title: 'DAAD', url: 'https://daad.example/scholarship', fullText: DAAD, notes: { kind: 'official', trust: 'strong' } },
  { title: 'Commonwealth', url: 'https://cw.example/apply', fullText: LISTED, notes: { kind: 'official', trust: 'strong' } },
  { title: 'An agent', url: 'https://agent.example/offer', fullText: AGENT, notes: { kind: 'blog', trust: 'weak' } },
]
const daad = {
  name: 'DAAD study scholarship for graduates of all disciplines', kind: 'scholarship', provider: 'DAAD', level: "master's", where: 'Germany', source: 1,
  canApply: 'yes', why: { text: 'Open to all countries.', quote: 'Applicants from all countries may apply.', source: 1 },
  funding: { text: 'A monthly stipend, travel, health insurance', quote: 'The scholarship pays a monthly stipend, travel and health insurance.', source: 1 },
  deadline: { by: '2026-11-15', quote: 'Applications close on 15 November 2026.', source: 1 },
  fee: null, countries: false,
}
const answer = (cards: unknown[]) => JSON.stringify({ title: "Fully funded master's in AI in Germany", summary: 'S.', cards, unknowns: ['When next year opens.'] })
const read = (cards: unknown[], citizenship = 'Bangladesh', today = '2026-10-21') => parseOptions(answer(cards), pages, { citizenship, today })!

describe('a found card, checked by Golaam', () => {
  test('can you apply: yes, with the page\'s own sentence; funding; a deadline an official page gives', () => {
    const [card] = read([daad]).cards
    expect(card).toMatchObject({
      name: 'DAAD study scholarship for graduates of all disciplines', kind: 'scholarship', provider: 'DAAD', url: 'https://daad.example/scholarship',
      canApply: 'yes', why: { quote: 'Applicants from all countries may apply.', confirmed: true },
      funding: { text: 'A monthly stipend, travel, health insurance', confirmed: true },
      deadline: { by: '2026-11-15', confirmed: true, checked: true }, closed: false, warnings: [],
      // How its own page was judged, for the card's Source line (the board: "official · strong").
      sourceKind: 'official', trust: 'strong',
    })
  })

  test('a "can apply" whose sentence is not on its page is Unclear, whatever the model said', () => {
    const [card] = read([{ ...daad, why: { text: 'Open to all.', quote: 'Everyone in the world is welcome to apply.', source: 1 } }]).cards
    expect(card!.canApply).toBe('unclear')
    expect(card!.why.confirmed).toBe(false)
  })

  test("a page listing countries: the person's own citizenship must be in that sentence (Scholaradar's idea)", () => {
    const listed = { ...daad, name: 'Commonwealth Masters', source: 2, canApply: 'yes', countries: true, why: { text: 'Listed countries.', quote: 'Eligible countries: Kenya, Ghana, Nigeria and Uganda.', source: 2 }, deadline: { by: '', quote: '', source: 2 } }
    expect(read([listed], 'Kenya').cards[0]!.canApply).toBe('yes')
    // Theirs is not in the list: never a Yes. Not a No either, unless the page's sentence says so.
    expect(read([listed], 'Bangladesh').cards[0]!.canApply).toBe('unclear')
    // A No with its sentence on the page stays a No (shown greyed, with the sentence: A6a).
    expect(read([{ ...listed, canApply: 'no' }], 'Bangladesh').cards[0]!.canApply).toBe('no')
  })

  test('a deadline already passed is Closed', () => {
    expect(read([daad], 'Bangladesh', '2026-11-16').cards[0]).toMatchObject({ closed: true })
    expect(read([daad], 'Bangladesh', '2026-11-15').cards[0]).toMatchObject({ closed: false })
  })

  test('warning signs from the sources themselves: a fee before applying, no official page, a weak source', () => {
    const scam = { ...daad, name: 'Guaranteed scholarship', provider: 'An agent', source: 3, canApply: 'yes', why: { text: 'Guaranteed.', quote: 'Guaranteed scholarship!', source: 3 }, funding: null, deadline: { by: '2026-12-30', quote: 'Deadline 30 December 2026.', source: 3 }, fee: { text: 'A processing fee', quote: 'Pay a 50 dollar processing fee before you apply.', source: 3 } }
    const [card] = read([scam]).cards
    expect(card!.warnings).toEqual(['Asks for a fee before you apply: "Pay a 50 dollar processing fee before you apply."', 'No official page', 'A weak source'])
    // Its date is on its page, but not an official one: unchecked.
    expect(card!.deadline).toMatchObject({ confirmed: true, checked: false })
    // A fee the page does not say is no warning (the model alone said it).
    const [said] = read([{ ...daad, fee: { text: 'A fee', quote: 'There is an application fee of 75 euros.', source: 1 } }]).cards
    expect(said!.warnings).toEqual([])
  })

  test('the same option found twice is one card (Dara\'s idea)', () => {
    expect(read([daad, { ...daad, name: 'DAAD Study Scholarship for Graduates of All Disciplines ' }]).cards).toHaveLength(1)
  })

  test('the counts the page shows: open to you, unclear, not open, with warning signs', () => {
    const o = read([daad, { ...daad, name: 'B', why: { text: '', quote: 'Not on the page at all.', source: 1 } }, { ...daad, name: 'C', canApply: 'no', why: { text: 'Germans only.', quote: 'Applicants from all countries may apply.', source: 1 } }])
    expect(o.counts).toEqual({ yes: 1, unclear: 1, no: 1, warnings: 0, closed: 0 })
  })

  test('no cards in the answer is no answer; a card with no name is dropped', () => {
    expect(parseOptions('I found nothing.', pages, { citizenship: '', today: '2026-10-21' })).toBeNull()
    expect(parseOptions(answer([{ ...daad, name: '' }]), pages, { citizenship: '', today: '2026-10-21' })).toBeNull()
  })
})

// Keep looking (step 4e, A5a): weekly or monthly, only new ones. What is new is decided by Golaam's code:
// a card whose name the last search did not have; nothing new is quiet.
describe('keep looking: only new ones', () => {
  test('each card marked new or not against the last search; how many, and their names, for the notice', () => {
    const o = read([daad, { ...daad, name: 'A new one' }])
    const marked = markNew(o, ['DAAD Study Scholarship for graduates of all disciplines'], '2026-10-14')
    expect(marked.cards.map(c => [c.name, c.fresh])).toEqual([['DAAD study scholarship for graduates of all disciplines', false], ['A new one', true]])
    expect(marked.update).toEqual({ since: '2026-10-14', fresh: 1, line: '1 new: A new one' })
    expect(markNew(o, ['DAAD study scholarship for graduates of all disciplines', 'A new one'], '2026-10-14').update).toEqual({ since: '2026-10-14', fresh: 0, line: 'Nothing new since 2026-10-14.' })
  })
})

// Board "Prepare" (P3a, first): what each option asks you to send, each with its page's words, checked.
describe('what to send', () => {
  test("each item with the page's sentence, checked to be on it; empty ones dropped; at most ten", () => {
    const asks = [
      { text: 'Your CV, in Europass form', quote: 'a curriculum vitae in Europass format', source: 1 },
      { text: 'A letter of motivation, at most two pages', quote: 'a letter of motivation (max. 2 pages)', source: 1 },
      { text: 'Two references', quote: 'two references from professors', source: 1 },
      { text: '', quote: '', source: 1 },
    ]
    const [card] = read([{ ...daad, asks }]).cards
    expect(card!.asks.map(a => [a.text, a.confirmed])).toEqual([['Your CV, in Europass form', true], ['A letter of motivation, at most two pages', true], ['Two references', false]])
    expect(read([{ ...daad, asks: Array.from({ length: 14 }, (_, i) => ({ text: `Item ${i}`, quote: '', source: 1 })) }]).cards[0]!.asks).toHaveLength(10)
    expect(read([daad]).cards[0]!.asks).toEqual([])
    expect(OPTIONS_SHAPE).toContain('"asks"')
  })

  // Board "Prepare" (4, writing): which items are a document the person writes, for "Write the …" (/prepare).
  test('an item that is a document says which, from the fixed kinds only (the model picks; no words matched)', () => {
    const asks = [
      { text: 'A letter of motivation', quote: 'a letter of motivation (max. 2 pages)', source: 1, doc: 'motivation-letter' },
      { text: 'Your CV, in Europass form', quote: 'a curriculum vitae in Europass format', source: 1, doc: 'academic-cv' },
      { text: 'Two references', quote: 'two references from professors', source: 1, doc: null },
      { text: 'An essay', quote: '', source: 1, doc: 'essay' },
    ]
    expect(read([{ ...daad, asks }]).cards[0]!.asks.map(a => a.doc ?? null)).toEqual(['motivation-letter', 'academic-cv', null, null])
    expect(OPTIONS_SHAPE).toContain('"doc"')
    for (const k of DOCUMENT_KINDS) expect(OPTIONS_SHAPE).toContain(k.file)
  })
})

describe('as a report (the library, Save as, Ask about this)', () => {
  test('each card with its sentences and sources, what is still unknown, the sources last', () => {
    const md = optionsMarkdown(read([daad]), pages, '2026-10-21')
    expect(md.startsWith("# Fully funded master's in AI in Germany\n\n_Options · 1 found · 3 pages read · checked 2026-10-21_")).toBe(true)
    expect(md).toContain('## 1. DAAD study scholarship for graduates of all disciplines')
    expect(md).toContain('- Can you apply? Yes. "Applicants from all countries may apply." [1]')
    expect(md).toContain('- Deadline: 2026-11-15. "Applications close on 15 November 2026." [1]')
    expect(md).toContain("## Still unknown\n\n- When next year opens.")
    expect(md).toContain('## Sources\n\n1. [DAAD](https://daad.example/scholarship)')
  })
})

describe('what the model is told', () => {
  test('the plan: options for this person, from official pages; the notes keep the page\'s words; the shape', () => {
    const note = optionsPlanNote({ target: "A fully funded master's in AI in Germany", profile: 'citizenship: Bangladesh' })
    expect(note).toContain("A fully funded master's in AI in Germany")
    expect(note).toContain('citizenship: Bangladesh')
    expect(note).toContain('official')
    expect(OPTIONS_NOTES).toContain('copied exactly')
    for (const w of ['"cards"', '"canApply"', '"yes" | "no" | "unclear"', '"deadline"', '"fee"', '"countries"', 'Never guess']) expect(OPTIONS_SHAPE).toContain(w)
  })
})
