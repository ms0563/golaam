import { describe, expect, test } from 'bun:test'
import { DECK_RULE, checkDeck, deckInput, parseDeck } from './deck.ts'

// A report as the research engine writes it: a title, an opening, numbered steps citing [n], the sources last.
const REPORT = `# Chevening Scholarship: Data Science Master's in the UK

_Road · 10 steps · 14 pages read · checked 2026-10-20_

Applications for the 2027–2028 Pakistan award are closed. The published closing date was 2026-10-06.

## 1. Establish whether you applied before the deadline

- The official page says applications are closed. "Applications for 2027-2028 Chevening Scholarships are now closed." [2]
- A notice gives the closing date as 6 October 2026 at 11:00 UTC. [5]

## 5. Verify the required post-degree work experience

- Applicants must have at least 2,800 hours of qualifying work experience. [11]
- Voluntary work and internships can count. [6]

## Sources

1. [Choosing a UK university course](https://www.chevening.org/resource-hub/guidance/courses/)
2. [Pakistan (Chevening Scholarship) | Chevening](https://www.chevening.org/scholarship/pakistan/)
3. [What does a Chevening Scholarship cover?](https://www.chevening.org/faqs/what-does-a-chevening-scholarship-cover/)
4. [Applying for a Student visa](https://www.chevening.org/visa.pdf)
5. [Cranfield University Chevening Scholarship 2027](https://www.facebook.com/eteapoint2018/posts/1)
6. [Chevening Scholarship Eligibility 2027/2028](https://cheveningprep.com/chevening-scholarship-eligibility)
7. [a](https://a.example)
8. [b](https://b.example)
9. [c](https://c.example)
10. [d](https://d.example)
11. [Who can apply](https://www.chevening.org/apply/who-can-apply/)
`

const DECK = {
  title: 'Chevening for a data science master’s in the UK',
  subtitle: 'The 2027–2028 round closed on 6 October 2026.',
  slides: [
    {
      from: '1. Establish whether you applied before the deadline',
      kicker: 'Step 1 · the deadline',
      title: 'This year’s round has closed',
      points: [
        { text: 'Closed 6 October 2026, 11:00 UTC', cites: [5] },
        { text: 'The official page says it is closed', cites: [2] },
        { text: 'Closed on 9 October 2026', cites: [5] },
        { text: 'The visa guide says so', cites: [4] },
      ],
      notes: 'Start with the closing date, 6 October.',
    },
    {
      from: '5. Verify the required post-degree work experience',
      kicker: 'Step 5 · experience',
      title: 'Two years of work, after your degree',
      points: [{ text: 'At least 2,800 hours', cites: [11] }, { text: 'Internships can count', cites: [6] }],
      notes: 'It is 3,000 hours in total.',
    },
    { from: 'Nowhere', kicker: 'x', title: 'Made up', points: [{ text: 'Costs £99 a month', cites: [] }], notes: '' },
  ],
}

describe('the model writes the deck from the report (board "Make slides", S1a)', () => {
  test('the rule asks for short slides, the report’s own source numbers, notes, the report’s language, and JSON only', () => {
    expect(DECK_RULE).toMatch(/only what the report says/i)
    expect(DECK_RULE).toMatch(/source numbers/i)
    expect(DECK_RULE).toMatch(/notes/i)
    expect(DECK_RULE).toMatch(/language/i)
    expect(DECK_RULE).toMatch(/JSON/)
    expect(deckInput(REPORT, 'Chevening')).toContain('## 5. Verify the required post-degree work experience')
  })

  test('its answer read: JSON alone, in a fence, or with words around it; anything else is no deck', () => {
    expect(parseDeck(JSON.stringify(DECK))?.slides).toHaveLength(3)
    expect(parseDeck('Here it is:\n```json\n' + JSON.stringify(DECK) + '\n```')?.title).toBe(DECK.title)
    expect(parseDeck('no deck today')).toBeNull()
    expect(parseDeck('{"title": 3}')).toBeNull()
  })
})

describe('checked against the report: nothing new is invented', () => {
  const checked = checkDeck(DECK, REPORT, 'Chevening')

  test('a line whose number or source is not in that part of the report is left out, and named', () => {
    const first = checked.slides[1]!
    expect(first.points).toEqual(['Closed 6 October 2026, 11:00 UTC [5]', 'The official page says it is closed [2]'])
    expect(checked.dropped).toContain('“Closed on 9 October 2026”: 9 is not in the report')
    expect(checked.dropped).toContain('“The visa guide says so”: [4] is not cited in “1. Establish whether you applied before the deadline”')
  })

  test('numbers from different lines of the report are not joined into a new fact', () => {
    const joined = checkDeck({
      title: 'T', subtitle: '',
      slides: [{ from: '', kicker: '', title: 'Dates', points: [{ text: '2,800 hours by 6 October', cites: [] }, { text: 'Closed 6 October 2026, 11:00 UTC', cites: [] }], notes: '' }],
    }, REPORT, 'Chevening')
    expect(joined.slides[1]!.points).toEqual(['Closed 6 October 2026, 11:00 UTC'])
    expect(joined.dropped).toContain('“2,800 hours by 6 October”: 2,800 and 6 are not together in the report')
  })

  test('numbers match however they are written (2,800 and 2800); notes with a number not in the report are left out', () => {
    expect(checked.slides[2]!.points).toEqual(['At least 2,800 hours [11]', 'Internships can count [6]'])
    expect(checked.slides[2]!.notes).toBe('')
    expect(checked.dropped).toContain('the notes on “Two years of work, after your degree”: 3,000 is not in the report')
    expect(checked.slides[1]!.notes).toBe('Start with the closing date, 6 October.')
  })

  test('a slide left with nothing goes; the title slide first; the sources last, only those used, short', () => {
    expect(checked.slides.map(s => s.title)).toEqual(['Chevening for a data science master’s in the UK', 'This year’s round has closed', 'Two years of work, after your degree', 'Sources'])
    expect(checked.slides[0]).toMatchObject({ points: ['The 2027–2028 round closed on 6 October 2026.'] })
    expect(checked.slides.at(-1)!.points).toEqual([
      '[2] Pakistan (Chevening Scholarship) | Chevening · chevening.org',
      '[5] Cranfield University Chevening Scholarship 2027 · facebook.com',
      '[6] Chevening Scholarship Eligibility 2027/2028 · cheveningprep.com',
      '[11] Who can apply · chevening.org',
    ])
    expect(checked.dropped).toContain('“Made up”: nothing on it was in the report')
  })

  test('each slide keeps its label; the title slide’s is the report’s own line under its title', () => {
    expect(checked.slides[1]!.kicker).toBe('Step 1 · the deadline')
    expect(checked.slides[0]!.kicker).toBe('Road · 10 steps · 14 pages read · checked 2026-10-20')
    expect(checked.slides.at(-1)!.kicker).toBe('')
  })
})

test('a date written 2026-10-06 in the report backs “6 October” on a slide', () => {
  const report = '# T\n\n## A\n\nThe published closing date was 2026-10-06. [1]\n\n## Sources\n\n1. [x](https://x.example)\n'
  const c = checkDeck({ title: 'T', subtitle: '', slides: [{ from: 'A', kicker: '', title: 'Closed', points: [{ text: 'Closed 6 October 2026', cites: [1] }], notes: '' }] }, report, 'T')
  expect(c.dropped).toEqual([])
})
