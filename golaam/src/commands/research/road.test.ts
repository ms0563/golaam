// Board "Applications: find, check, track" (3.1, step 2c): a road, worked out for one person
// from the pages read. Hermetic: no model, no network; the sources are made up here.
import { describe, expect, test } from 'bun:test'
import { onThePage, parseRoad, roadMarkdown, ROAD_NOTES, roadPlanNote, ROAD_SHAPE } from './road.ts'

const PAGE1 = 'Admissions. Students do not apply to a specific major. You choose your major at the end of your first year.\nTesting: The SAT or ACT is required for all applicants.'
const PAGE2 = 'Student visas. You must apply for your F-1 visa no earlier than 365 days before your program starts.'
const sources = [
  { title: 'MIT Admissions', url: 'https://mitadmissions.example/apply', fullText: PAGE1 },
  { title: 'US student visas', url: 'https://travel.example/visa', fullText: PAGE2 },
]
const ANSWER = {
  title: 'Your road to MIT',
  summary: 'An undergraduate degree in Computer Science at MIT.',
  steps: [
    {
      title: 'How MIT admits',
      status: 'met',
      facts: [{ text: 'No major is chosen when applying.', quote: 'Students do not apply to a specific major.', source: 1, date: '' }],
      forYou: 'Nothing to do yet.',
      next: null,
    },
    {
      title: 'Tests',
      status: 'todo',
      facts: [
        { text: 'SAT or ACT required.', quote: 'The SAT  or ACT is required for all applicants.', source: 1, date: '' },
        { text: 'A made-up claim.', quote: 'International students are exempt from testing.', source: 1, date: '' },
        { text: 'Out of range.', quote: 'Students do not apply to a specific major.', source: 9, date: '' },
      ],
      forYou: 'You have not taken the SAT.',
      next: { text: 'Register for the 4 Oct SAT', by: '2027-09-05' },
    },
    {
      title: 'The F-1 visa',
      status: 'unknown',
      facts: [{ text: 'Apply up to a year before.', quote: "you must apply for your F‑1 visa no earlier than 365 days before your program starts", source: 2, date: 'not a date' }],
      forYou: '',
      next: { text: 'Book the visa interview', by: '5 Sept' },
    },
  ],
  unknowns: ['When MIT publishes next year\'s deadlines.'],
}

describe('the plan and the notes, for a road', () => {
  test('the planner is told the person and the place, and to list only the steps that apply to them', () => {
    const note = roadPlanNote({ target: 'An undergraduate degree in Computer Science at MIT.', profile: 'citizenship: Bangladesh\nnow: finishing HSC in 2027' })
    expect(note).toContain('An undergraduate degree in Computer Science at MIT.')
    expect(note).toContain('citizenship: Bangladesh')
    expect(note).toContain('only the steps that apply to this person')
    expect(note).toContain('official')
  })
  test('the note-taker keeps the page\'s own words with each fact', () => {
    expect(ROAD_NOTES).toContain('copied exactly')
  })
  test('the writer is told the shape and never to guess', () => {
    for (const w of ['"steps"', '"facts"', '"quote"', '"source"', '"forYou"', '"next"', '"unknowns"', 'only from the sources', 'their own profile']) expect(ROAD_SHAPE).toContain(w)
  })
})

describe('the page\'s own words, checked by Golaam (not the model)', () => {
  test('found: case, spaces, curly quotes and dashes do not matter', () => {
    expect(onThePage('The SAT  or ACT is required for all applicants.', PAGE1)).toBe(true)
    expect(onThePage("you must apply for your F‑1 visa no earlier than 365 days before your program starts", PAGE2)).toBe(true)
  })
  test('not found, or too short to tell', () => {
    expect(onThePage('International students are exempt from testing.', PAGE1)).toBe(false)
    expect(onThePage('SAT', PAGE1)).toBe(false)
    expect(onThePage('', PAGE1)).toBe(false)
    expect(onThePage('Students do not apply to a specific major.', undefined)).toBe(false)
  })
})

describe("reading the writer's answer", () => {
  test('each fact checked against the page it names; dates kept only when real', () => {
    const road = parseRoad(`Here:\n${JSON.stringify(ANSWER)}`, sources)!
    expect(road.title).toBe('Your road to MIT')
    expect(road.steps.map(s => s.status)).toEqual(['met', 'todo', 'unknown'])
    expect(road.steps[0]!.facts[0]).toMatchObject({ source: 1, confirmed: true })
    expect(road.steps[1]!.facts.map(f => [f.source, f.confirmed])).toEqual([[1, true], [1, false], [0, false]])
    // No official page here gives that date (board "Unchecked dates").
    expect(road.steps[1]!.next).toEqual({ text: 'Register for the 4 Oct SAT', by: '2027-09-05', checked: false })
    expect(road.steps[2]!.facts[0]).toMatchObject({ confirmed: true, date: '' })
    expect(road.steps[2]!.next).toEqual({ text: 'Book the visa interview', by: '' })
    expect(road.unknowns).toEqual(["When MIT publishes next year's deadlines."])
  })
  test('off the shape is cut back; no steps is no road', () => {
    const road = parseRoad(JSON.stringify({ ...ANSWER, steps: [{ title: 'x'.repeat(400), status: 'flying', facts: 'none', next: 'soon' }] }), sources)!
    expect(road.steps[0]!.title.length).toBeLessThanOrEqual(160)
    expect(road.steps[0]!.status).toBe('unknown')
    expect(road.steps[0]!.facts).toEqual([])
    expect(road.steps[0]!.next).toBeNull()
    expect(parseRoad(JSON.stringify({ ...ANSWER, steps: [] }), sources)).toBeNull()
    expect(parseRoad('no road here', sources)).toBeNull()
  })
})

// Board "Unchecked dates" (2026-10-21, D1a, D2a): from step 3, Opus's MIT road told a student to
// "register by 23 October", a date from a blog whose quote was not on its page, and the Next line used
// it as a fact. A Next date is checked only by Golaam's code: a fact of the step, found word for word on
// a page the notes judged official, with that same date, whose quote holds that day's number (in any
// script's digits: no language's month names).
describe('a next date, checked against the pages', () => {
  const DEADLINES = 'Deadlines. Early Action applications are due November 1 and decisions come in mid-December. Financial aid: Early Action November 30.'
  const BLOG = 'A guide. The last bookable sitting is the SAT on 7 November 2026, registration by 23 October.'
  const BANGLA = 'ভর্তি। আবেদনের শেষ তারিখ ২৩ অক্টোবর ২০২৬, এর পরে কোনো আবেদন নেওয়া হবে না।'
  const pages = [
    { title: 'MIT deadlines', url: 'https://mitadmissions.example/deadlines', fullText: DEADLINES, notes: { kind: 'official' } },
    { title: 'A blog', url: 'https://blog.example/mit', fullText: BLOG, notes: { kind: 'blog' } },
    { title: 'Admissions (Bangla)', url: 'https://uni.example.bd/admission', fullText: BANGLA, notes: { kind: 'official' } },
  ]
  const step = (facts: unknown[], by: string) => ({ title: 'A step', status: 'todo', facts, forYou: '', next: { text: 'Do it', by } })
  const road = (s: unknown) => parseRoad(JSON.stringify({ title: 'R', summary: '', steps: [s], unknowns: [] }), pages)!.steps[0]!.next
  const fact = (quote: string, source: number, date: string) => ({ text: 'A fact.', quote, source, date })

  test('checked: an official page says it, in its own words, with that day', () => {
    expect(road(step([fact('Financial aid: Early Action November 30.', 1, '2026-11-30')], '2026-11-30'))).toEqual({ text: 'Do it', by: '2026-11-30', checked: true })
    // In any script's digits: a Bangla page's ২৩ is 23.
    expect(road(step([fact('আবেদনের শেষ তারিখ ২৩ অক্টোবর ২০২৬', 3, '2026-10-23')], '2026-10-23'))?.checked).toBe(true)
  })

  test('unchecked: from a blog, not on its page, another date, or no fact gives it', () => {
    expect(road(step([fact('registration by 23 October', 2, '2026-10-23')], '2026-10-23'))?.checked).toBe(false)
    expect(road(step([fact('the last bookable Early Action sitting is the SAT on 7 November 2026, registration by 23 October', 1, '2026-10-23')], '2026-10-23'))?.checked).toBe(false)
    expect(road(step([fact('Early Action applications are due November 1', 1, '2026-11-01')], '2026-10-23'))?.checked).toBe(false)
    // The model's date must be in the words it quotes: November 1 is not the 30th.
    expect(road(step([fact('Early Action applications are due November 1', 1, '2026-11-30')], '2026-11-30'))?.checked).toBe(false)
    expect(road(step([], '2026-10-23'))?.checked).toBe(false)
  })

  test('a next step with no date has nothing to check', () => {
    expect(road(step([], ''))).toEqual({ text: 'Do it', by: '' })
  })

  test('the report says so after the date (D1a: the words of "not found on the page")', () => {
    const r = parseRoad(JSON.stringify({ title: 'R', summary: '', steps: [step([fact('registration by 23 October', 2, '2026-10-23')], '2026-10-23'), step([fact('Financial aid: Early Action November 30.', 1, '2026-11-30')], '2026-11-30')], unknowns: [] }), pages)!
    const md = roadMarkdown(r, pages, '2026-10-21')
    expect(md).toContain('**Next:** Do it, by 2026-10-23 _(date not found on an official page)_')
    expect(md).toContain('**Next:** Do it, by 2026-11-30\n')
  })
})

describe("a step's own numbering", () => {
  // Found live 2026-10-21 (step 3, Oxford on ChatGPT Web): Luna numbered its step titles, and the road
  // numbers them too: "## 1. 1. Establish academic eligibility".
  test('a title the model numbered itself is numbered once', () => {
    const numbered = { ...ANSWER, steps: ANSWER.steps.map((s, i) => ({ ...s, title: [`1. ${s.title}`, `Step 2: ${s.title}`, `3) ${s.title}`][i] })) }
    const road = parseRoad(JSON.stringify(numbered), sources)!
    expect(road.steps.map(s => s.title)).toEqual(ANSWER.steps.map(s => s.title))
    expect(roadMarkdown(road, sources, '2026-10-21')).toContain(`## 1. ${ANSWER.steps[0]!.title}\n`)
    // A title that starts with a number of its own keeps it.
    const own = parseRoad(JSON.stringify({ ...ANSWER, steps: [{ ...ANSWER.steps[0], title: '2,800 hours of work experience' }] }), sources)!
    expect(own.steps[0]!.title).toBe('2,800 hours of work experience')
  })
})

describe('an answer through ChatGPT Web (its page escapes Markdown)', () => {
  // Found live 2026-10-20 (step 3): the page's Markdown escapes inline brackets; the JSON is otherwise whole.
  test('escaped brackets are read as brackets', () => {
    const escaped = JSON.stringify(ANSWER).replaceAll('[', String.raw`\[`).replaceAll(']', String.raw`\]`)
    expect(() => JSON.parse(escaped)).toThrow()
    expect(parseRoad(escaped, sources)?.steps.map(s => s.title)).toEqual(parseRoad(JSON.stringify(ANSWER), sources)!.steps.map(s => s.title))
  })
})

describe('the road as a report (the library, Save as, Ask about this)', () => {
  test('steps, each fact with its words and source, what is not on the page said, the sources last', () => {
    const md = roadMarkdown(parseRoad(JSON.stringify(ANSWER), sources)!, sources, '2026-10-20')
    expect(md.startsWith('# Your road to MIT\n\n_Road · 3 steps · 2 pages read · checked 2026-10-20_\n\nAn undergraduate degree in Computer Science at MIT.')).toBe(true)
    expect(md).toContain('## 1. How MIT admits')
    expect(md).toContain('- No major is chosen when applying. "Students do not apply to a specific major." [1]')
    expect(md).toContain('- A made-up claim. "International students are exempt from testing." [1] _(not found on the page)_')
    expect(md).toContain('- Out of range. "Students do not apply to a specific major." _(no source)_')
    expect(md).toContain('**For you:** You have not taken the SAT.')
    expect(md).toContain('**Next:** Register for the 4 Oct SAT, by 2027-09-05')
    expect(md).toContain("## Still unknown\n\n- When MIT publishes next year's deadlines.")
    expect(md).toContain('## Sources\n\n1. [MIT Admissions](https://mitadmissions.example/apply)\n2. [US student visas](https://travel.example/visa)')
  })

  // Found live 2026-10-20 (step 3, Opus on MIT): a next step written as a sentence read "…in the application., by 2026-11-01".
  test('a next step that ends its sentence still reads cleanly before its date', () => {
    const answer = { ...ANSWER, steps: [{ ...ANSWER.steps[1], next: { text: 'Request the fee waiver in the application.', by: '2026-11-01' } }] }
    const md = roadMarkdown(parseRoad(JSON.stringify(answer), sources)!, sources, '2026-10-20')
    expect(md).toContain('**Next:** Request the fee waiver in the application, by 2026-11-01')
    const undated = { ...ANSWER, steps: [{ ...ANSWER.steps[1], next: { text: 'Ask two teachers.', by: '' } }] }
    expect(roadMarkdown(parseRoad(JSON.stringify(undated), sources)!, sources, '2026-10-20')).toContain('**Next:** Ask two teachers.')
  })
})
