// Board "Prepare" (3, professors who match): people to write to, from their own papers. Golaam's code finds them
// (OpenAlex: recent papers on the field, their authors at institutions in the country asked), takes their recent
// papers from the database itself, confirms them, and keeps a page only on their institution's own site; the model
// only says what they work on and why they match the person, each reason tied to one of their papers.
// Hermetic: a stand-in OpenAlex, a stand-in web search, a stand-in model.
import { describe, expect, test } from 'bun:test'
import { ASK_MATCH, findPeople, pageOf, parsePeopleAnswer, peopleMarkdown, rankAuthors } from './people.ts'

const work = (id: string, authors: [string, string, string, string, string][]) => ({
  id: `https://openalex.org/W${id}`,
  title: `Paper ${id}`,
  publication_year: 2025,
  doi: `https://doi.org/10.1/${id}`,
  authorships: authors.map(([aid, name, pos, inst, type]) => ({ author_position: pos, author: { id: aid ? `https://openalex.org/${aid}` : null, display_name: name }, institutions: [{ id: `https://openalex.org/${inst}`, display_name: inst === 'I1' ? 'Delft University of Technology' : inst === 'I2' ? 'Deltares' : 'University of Exeter', country_code: inst === 'I3' ? 'GB' : 'NL', type }] })),
})

describe('who works on it now, in the country asked (rankAuthors)', () => {
  test('authors at institutions in that country only; universities first; a senior (last) author ahead; no id, no person', () => {
    const works = [
      work('1', [['A1', 'Ana Student', 'first', 'I1', 'education'], ['A2', 'Zoran Kapelan', 'last', 'I1', 'education']]),
      work('2', [['A3', 'Willem Tromp', 'first', 'I2', 'facility'], ['A2', 'Zoran Kapelan', 'last', 'I1', 'education']]),
      work('3', [['A3', 'Willem Tromp', 'first', 'I2', 'facility'], ['A4', 'Exeter Person', 'last', 'I3', 'education'], ['', 'No Id', 'middle', 'I1', 'education']]),
      work('4', [['A3', 'Willem Tromp', 'first', 'I2', 'facility'], ['A1', 'Ana Student', 'middle', 'I1', 'education']]),
    ]
    const ranked = rankAuthors(works, 'NL', 5)
    expect(ranked.map(r => [r.name, r.institution])).toEqual([
      ['Zoran Kapelan', 'Delft University of Technology'],
      ['Ana Student', 'Delft University of Technology'],
      ['Willem Tromp', 'Deltares'],
    ])
    // The institution of the papers found, in the country asked (not the author's record, which said Exeter first, measured).
    expect(ranked[0]!.institutionId).toBe('I1')
  })
})

describe("the model's part: what they work on, why they match, tied to a paper of theirs (parsePeopleAnswer)", () => {
  const people = [{ name: 'Zoran Kapelan', papers: [{ title: 'Paper 1' }, { title: 'Paper 2' }] }, { name: 'Niko Wanders', papers: [{ title: 'Paper 9' }] }]
  test('kept: a reason with one of their papers; dropped: a number not in the list, a paper not theirs, no reason', () => {
    const answer = JSON.stringify({ people: [
      { n: 1, worksOn: 'Urban flood forecasting', why: 'Your SMS gauge thesis meets his work on sensor data', paper: 2 },
      { n: 2, worksOn: 'Drought', why: 'x', paper: 5 },
      { n: 7, worksOn: 'Made up', why: 'y', paper: 1 },
      { n: 2, worksOn: 'Drought', why: '', paper: 1 },
    ] })
    expect(parsePeopleAnswer(answer, people)).toEqual([{ n: 1, worksOn: 'Urban flood forecasting', why: 'Your SMS gauge thesis meets his work on sensor data', paper: 2 }])
    expect(parsePeopleAnswer('no json here', people)).toEqual([])
  })
})

describe('the whole search (findPeople)', () => {
  const openalex = async (url: string) => {
    const u = new URL(url)
    if (u.pathname === '/works' && u.searchParams.get('search')) {
      return Response.json({ results: [
        work('1', [['A1', 'Ana Student', 'first', 'I1', 'education'], ['A2', 'Zoran Kapelan', 'last', 'I1', 'education']]),
        work('2', [['A2', 'Zoran Kapelan', 'last', 'I1', 'education']]),
      ] })
    }
    if (u.pathname === '/works' && /author\.id:A2/.test(u.searchParams.get('filter') ?? '')) return Response.json({ results: [{ title: 'Sensor fault detection in water networks', publication_year: 2026, doi: 'https://doi.org/10.1/real', primary_location: { landing_page_url: 'https://journal.test/real' } }] })
    if (u.pathname === '/works') return Response.json({ results: [{ title: 'A student paper', publication_year: 2025, doi: null, primary_location: { landing_page_url: 'https://journal.test/s' } }] })
    if (u.pathname === '/authors/A2') return Response.json({ display_name: 'Zoran S. Kapelan', works_count: 120, summary_stats: { h_index: 40 }, topics: [{ display_name: 'Water Systems and Optimization' }] })
    if (u.pathname.startsWith('/authors/')) return Response.json({ display_name: 'Ana Student', topics: [] })
    if (u.pathname === '/institutions/I1') return Response.json({ display_name: 'Delft University of Technology', homepage_url: 'https://www.tudelft.nl/' })
    // CrossRef and OpenAlex by DOI: the real one answers, a made-up one does not.
    if (/10\.1\/real$/.test(decodeURIComponent(u.pathname))) return Response.json({})
    return new Response('no', { status: 404 })
  }
  const search = async (q: string) => (/Kapelan/.test(q)
    ? [{ title: 'Kapelan - a blog', url: 'https://someblog.test/kapelan', snippet: '' }, { title: 'Prof. Zoran Kapelan | TU Delft', url: 'https://www.tudelft.nl/en/staff/z.kapelan', snippet: '' }]
    : [{ title: 'Ana on a site', url: 'https://elsewhere.test/ana', snippet: '' }])
  const asked: string[] = []
  const ask = async (system: string, user: string) => {
    asked.push(user)
    if (/field and the country/i.test(system)) return JSON.stringify({ title: 'PhD supervisors in water engineering, Netherlands', field: 'flood forecasting sensors', country: 'NL' })
    return JSON.stringify({ people: [{ n: 1, worksOn: 'Sensor faults in water networks', why: 'Your thesis cleaned SMS gauge readings: the same problem at network scale', paper: 1 }] })
  }

  test("people from their papers, each paper confirmed, their page only on their institution's own site; the profile given to the model", async () => {
    const found = await findPeople('PhD supervisors in water engineering in the Netherlands', 'citizenship: Bangladesh\nnow: BSc CSE, thesis on SMS gauge readings', { ask, search, fetchImpl: openalex as typeof fetch, signal: new AbortController().signal, today: '2026-10-22' })
    expect(found.country).toBe('NL')
    const kapelan = found.people.find(p => p.name === 'Zoran S. Kapelan')!
    expect(kapelan.institution).toBe('Delft University of Technology')
    expect(kapelan.papers).toEqual([{ title: 'Sensor fault detection in water networks', year: '2026', doi: '10.1/real', url: 'https://journal.test/real', confirmed: true }])
    expect(kapelan.page).toBe('https://www.tudelft.nl/en/staff/z.kapelan')
    expect([kapelan.worksOn, kapelan.why, kapelan.whyPaper]).toEqual(['Sensor faults in water networks', 'Your thesis cleaned SMS gauge readings: the same problem at network scale', 1])
    // Ana had no reason from the model, and no page on her institution's site: kept out of the cards.
    expect(found.people.map(p => p.name)).toEqual(['Zoran S. Kapelan'])
    expect(asked.at(-1)).toContain('SMS gauge readings')
    expect(asked.at(-1)).toContain('papers in all: 120 · h-index 40')
    const md = peopleMarkdown(found, '2026-10-22')
    expect(md).toContain('Zoran S. Kapelan')
    expect(md).toContain('✓ confirmed')
    expect(md).toContain('https://www.tudelft.nl/en/staff/z.kapelan')
  })
})

// Found in a real run (Opus, 21 October): the model kept 2 of 10 good candidates ("leave out anyone not a fit"),
// guessed genders from names ("His paper", "making her"), repeated the database's topic labels as "works on",
// and wrote a "why" that could fit anyone.
describe('what the model is told', () => {
  test('everyone whose work is related, best first; specific; their recent papers in plain words; never a guessed gender', () => {
    expect(ASK_MATCH).toContain('best fit first')
    expect(ASK_MATCH).toContain('only someone whose papers are clearly about something else')
    expect(ASK_MATCH).toContain('not the topic labels')
    expect(ASK_MATCH).toContain('could fit anyone')
    expect(ASK_MATCH).toContain("Never guess anyone's gender")
    // The second real run: "Citizenship and focus…" as a reason; a paper named in why that was not its paper.
    expect(ASK_MATCH).toContain('their studies, work or interests, never their citizenship')
    expect(ASK_MATCH).toContain('no paper title in why')
    // The third real run (Opus): a PhD student among the six. Seniority comes from the databases: their papers in all, their h-index.
    expect(ASK_MATCH).toContain('could supervise a PhD')
    // The fourth real run: the student as "their", and one "his" left. Written to the person; the researcher by name or they.
    expect(ASK_MATCH).toContain('write it to the person, as "you"')
    expect(ASK_MATCH).toContain('only by their name or "they"')
  })

  test("the model's order is kept: best fit first", () => {
    const people = [{ papers: [{}] }, { papers: [{}] }, { papers: [{}] }]
    const answer = JSON.stringify({ people: [{ n: 3, worksOn: 'c', why: 'z', paper: 1 }, { n: 1, worksOn: 'a', why: 'x', paper: 1 }] })
    expect(parsePeopleAnswer(answer, people).map(p => p.n)).toEqual([3, 1])
  })
})

// The fourth real run: an events page on the institution's site came first ("Postponed valedictory address Prof
// Dimitri Solomatine"), over his own. Among pages on the site: a title that starts with the name first, then an
// address with the family name in it; never by language.
describe('their page', () => {
  test("their own page over one that only names them", () => {
    const hits = [
      { title: 'Postponed valedictory address Prof Dimitri Solomatine', url: 'https://www.un-ihe.org/events/postponed-valedictory-address-prof-dimitri-solomatine', snippet: '' },
      { title: 'A news item', url: 'https://www.un-ihe.org/news/x', snippet: '' },
      { title: 'Dimitri Solomatine | IHE Delft', url: 'https://www.un-ihe.org/people/staff/dimitri-solomatine', snippet: '' },
      { title: 'Dimitri Solomatine on a blog', url: 'https://blog.example/ds', snippet: '' },
    ]
    expect(pageOf('DIMITRI P. SOLOMATINE', hits, 'https://www.un-ihe.org/')).toBe('https://www.un-ihe.org/people/staff/dimitri-solomatine')
    expect(pageOf('Ana Müller', [{ title: 'News', url: 'https://www.uni.example/news/1', snippet: '' }, { title: 'x', url: 'https://www.uni.example/staff/mueller-ana', snippet: '' }, { title: 'y', url: 'https://www.uni.example/staff/a.muller', snippet: '' }], 'https://uni.example')).toBe('https://www.uni.example/staff/a.muller')
    expect(pageOf('Ana Müller', [{ title: 'Ana Müller', url: 'https://elsewhere.example/a', snippet: '' }], 'https://uni.example')).toBe('')
  })
})
