import { describe, expect, test } from 'bun:test'
import { academicHits, confirmPaper } from './academic.ts'

// Board "Narrow a research" (N1a, N2a): "Academic sources only" searches the
// free academic databases instead of the web. Hermetic: every database faked.

const OPENALEX = {
  results: [
    {
      id: 'https://openalex.org/W1',
      doi: 'https://doi.org/10.3390/en18020342',
      title: 'Lithium Battery Degradation and Failure Mechanisms',
      publication_date: '2025-01-14',
      abstract_inverted_index: { Batteries: [0], age: [1], 'faster when hot.': [2] },
      open_access: { is_oa: true, oa_url: 'https://www.mdpi.com/1996-1073/18/2/342/pdf' },
      primary_location: { landing_page_url: 'https://www.mdpi.com/1996-1073/18/2/342', source: { display_name: 'Energies' } },
      publication_year: 2025,
      authorships: [{ author: { display_name: 'Joselyn Stephane Menye' } }, { author: { display_name: 'Brayima Dakyo' } }],
    },
    { id: 'https://openalex.org/W2', doi: null, title: 'Closed paper', publication_date: '2024-11-02', abstract_inverted_index: null, open_access: { is_oa: false }, primary_location: { landing_page_url: 'https://publisher.example/closed' } },
  ],
}
const ARXIV = `<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom">
<entry><id>http://arxiv.org/abs/2501.01234v1</id><published>2025-01-02T10:00:00Z</published><author><name>Ada Lovelace</name></author><title>Plating at
 low temperature</title><summary>  We study plating in the cold.  </summary><link title="pdf" href="http://arxiv.org/pdf/2501.01234v1" rel="related"/></entry>
<entry><id>http://arxiv.org/abs/2501.09999v1</id><published>2025-02-02T10:00:00Z</published><title>Lithium Battery Degradation and Failure Mechanisms</title><summary>Same paper, posted.</summary></entry>
</feed>`
const PUBMED_IDS = { esearchresult: { idlist: ['42874187'] } }
const PUBMED_SUMMARY = { result: { uids: ['42874187'], '42874187': { title: 'Battery fires and health.', pubdate: '2025 Mar 3', fulljournalname: 'Waste management', authors: [{ name: 'Capkova D' }, { name: 'Bana J' }], articleids: [{ idtype: 'pubmed', value: '42874187' }, { idtype: 'doi', value: '10.1016/j.wasman.2026.115921' }] } } }

function fake(fail: string[] = []) {
  const asked: string[] = []
  const fetchImpl = (async (url: string) => {
    asked.push(url)
    const host = new URL(url).host
    if (fail.some(f => host.includes(f))) return new Response('down', { status: 503 })
    if (host === 'api.openalex.org') return new Response(JSON.stringify(OPENALEX))
    if (host === 'export.arxiv.org') return new Response(ARXIV)
    if (url.includes('esearch')) return new Response(JSON.stringify(PUBMED_IDS))
    if (url.includes('esummary')) return new Response(JSON.stringify(PUBMED_SUMMARY))
    return new Response('?', { status: 404 })
  }) as unknown as typeof fetch
  return { asked, fetchImpl }
}

describe('the academic databases', () => {
  test('OpenAlex, arXiv and PubMed together: a paper by its free full text where there is one, its abstract kept; one paper once', async () => {
    const { fetchImpl } = fake()
    const hits = await academicHits('lithium battery degradation', { fetchImpl })
    expect(hits[0]).toEqual({ title: 'Lithium Battery Degradation and Failure Mechanisms', url: 'https://www.mdpi.com/1996-1073/18/2/342/pdf', snippet: 'Batteries age faster when hot.', text: 'Batteries age faster when hot.', date: '2025-01-14', doi: '10.3390/en18020342', paper: { doi: '10.3390/en18020342', authors: [{ family: 'Menye', given: 'Joselyn Stephane' }, { family: 'Dakyo', given: 'Brayima' }], year: '2025', venue: 'Energies' } })
    expect(hits.find(h => h.title === 'Closed paper')).toMatchObject({ url: 'https://publisher.example/closed', date: '2024-11-02' })
    expect(hits.find(h => h.title === 'Plating at low temperature')).toMatchObject({ url: 'http://arxiv.org/pdf/2501.01234v1', text: 'We study plating in the cold.', date: '2025-01-02' })
    expect(hits.find(h => h.title === 'Battery fires and health.')).toMatchObject({ url: 'https://pubmed.ncbi.nlm.nih.gov/42874187/', date: '2025 Mar 3' })
    // The same paper from two databases: once.
    expect(hits.filter(h => /^Lithium Battery Degradation/.test(h.title))).toHaveLength(1)
  })

  test('only the last year: each asked for it in its own way', async () => {
    const { asked, fetchImpl } = fake()
    await academicHits('battery', { fetchImpl, since: '2025-10-15' })
    expect(asked.find(u => u.includes('openalex'))).toContain('from_publication_date%3A2025-10-15')
    expect(asked.find(u => u.includes('esearch'))).toContain('mindate=2025%2F10%2F15')
    expect(asked.find(u => u.includes('arxiv'))).toContain('submittedDate%3A%5B202510150000+TO+')
  })

  test('one database down: the others still answer; all down: one sentence', async () => {
    const one = fake(['openalex'])
    expect((await academicHits('battery', { fetchImpl: one.fetchImpl })).length).toBeGreaterThan(0)
    await expect(academicHits('battery', { fetchImpl: fake(['openalex', 'arxiv', 'ncbi']).fetchImpl })).rejects.toThrow('No academic database answered')
  })
})

// Seen live 2026-10-15: arXiv answered 2020-2024 papers to a "last year" search,
// and OpenAlex's eight came first, so a Quick run (8 pages) never reached arXiv or PubMed.
describe('measured on the real databases, then fixed', () => {
  test('the last year holds whatever a database sent back; the three take turns', async () => {
    const { fetchImpl } = fake()
    const hits = await academicHits('lithium battery degradation', { fetchImpl, since: '2025-01-10' })
    // arXiv's 2025-01-02 paper is older than the day asked for: not kept.
    expect(hits.find(h => h.title === 'Plating at low temperature')).toBeUndefined()
    const all = await academicHits('lithium battery degradation', { fetchImpl })
    expect(all.slice(0, 3).map(h => new URL(h.url).host)).toEqual(['www.mdpi.com', 'arxiv.org', 'pubmed.ncbi.nlm.nih.gov'])
  })
  test("arXiv is asked for every word of the search, as its own query form wants", async () => {
    const { asked, fetchImpl } = fake()
    await academicHits('lithium battery', { fetchImpl })
    expect(decodeURIComponent(asked.find(u => u.includes('arxiv'))!).replace(/\+/g, ' ')).toContain('search_query=all:lithium AND all:battery')
  })
})

// Board "Literature review" (P1a, P2a): what a reference needs, and whether two databases know the paper.
describe('a paper, for a literature review', () => {
  test("each database's details: authors (family and given names), year, journal, its DOI or arXiv number", async () => {
    const { fetchImpl } = fake()
    const hits = await academicHits('battery', { fetchImpl })
    expect(hits.find(h => h.title === 'Plating at low temperature')!.paper).toEqual({ arxiv: '2501.01234', authors: [{ family: 'Lovelace', given: 'Ada' }], year: '2025', venue: 'arXiv' })
    expect(hits.find(h => h.title === 'Battery fires and health.')!.paper).toEqual({ doi: '10.1016/j.wasman.2026.115921', pmid: '42874187', authors: [{ family: 'Capkova', given: 'D' }, { family: 'Bana', given: 'J' }], year: '2025', venue: 'Waste management' })
  })

  test('confirmed when two databases know it: CrossRef and OpenAlex by its DOI; a preprint by OpenAlex finding its title; a made-up one never', async () => {
    const asked: string[] = []
    const answer = (known: Record<string, number | object>) => (async (url: string) => {
      asked.push(url)
      for (const [part, reply] of Object.entries(known)) if (url.includes(part)) return typeof reply === 'number' ? new Response('', { status: reply }) : new Response(JSON.stringify(reply))
      return new Response('', { status: 404 })
    }) as unknown as typeof fetch
    expect(await confirmPaper({ doi: '10.3390/en18020342' }, 'x', { fetchImpl: answer({ 'api.crossref.org/works/10.3390': 200, 'api.openalex.org/works/doi:10.3390': 200 }) })).toBe(true)
    expect(await confirmPaper({ doi: '10.9999/made-up' }, 'x', { fetchImpl: answer({ 'api.openalex.org/works/doi:10.9999': 200 }) })).toBe(false)
    expect(await confirmPaper({ arxiv: '2501.01234' }, 'Plating at low temperature', { fetchImpl: answer({ 'export.arxiv.org': '<feed><entry><id>http://arxiv.org/abs/2501.01234v1</id></entry></feed>' as unknown as object, 'api.openalex.org/works?': { results: [{ title: 'Plating at Low Temperature' }] } }) })).toBe(true)
    expect(await confirmPaper({}, 'No ids at all', { fetchImpl: answer({}) })).toBe(false)
  })
})
