import { afterEach, describe, expect, test } from 'bun:test'
import { exaSearch, formatSearchResults, freeHits, isSearchBackendConfigured, normalizeExaHits, normalizeSerperHits, serperSearch } from './search.ts'

// Hermetic: fetch is faked; the keys are set and removed here only.
const saved = { SERPER_API_KEY: process.env.SERPER_API_KEY, EXA_API_KEY: process.env.EXA_API_KEY }
afterEach(() => { for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v } })

const reply = (body: unknown, status = 200) => async (url: string, init?: RequestInit) => {
  calls.push({ url, init })
  return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, statusText: status === 200 ? 'OK' : 'Unauthorized' })
}
let calls: { url: string; init?: RequestInit }[] = []

describe('each search is there only with its key', () => {
  test('no key, not configured; a key, configured', () => {
    delete process.env.SERPER_API_KEY
    delete process.env.EXA_API_KEY
    expect(isSearchBackendConfigured('serper')).toBe(false)
    process.env.SERPER_API_KEY = 'serper-test'
    expect(isSearchBackendConfigured('serper')).toBe(true)
    expect(isSearchBackendConfigured('exa')).toBe(false)
  })
})

describe('Serper (Google, by keyword)', () => {
  test('the request, and Google results as clickable links', async () => {
    calls = []
    process.env.SERPER_API_KEY = 'serper-test'
    const text = await serperSearch('bun sqlite wal', { fetchImpl: reply({ organic: [{ title: 'Bun SQLite', link: 'https://bun.sh/docs/sqlite', snippet: 'WAL mode' }, { title: 'no link' }] }) as typeof fetch })
    expect(calls[0].url).toBe('https://google.serper.dev/search')
    expect((calls[0].init!.headers as Record<string, string>)['X-API-KEY']).toBe('serper-test')
    expect(JSON.parse(String(calls[0].init!.body))).toEqual({ q: 'bun sqlite wal' })
    expect(text).toBe('Serper search results for query: "bun sqlite wal"\n\n- [Bun SQLite](https://bun.sh/docs/sqlite)\n  WAL mode')
  })
  test('a refusal is one sentence', async () => {
    process.env.SERPER_API_KEY = 'bad'
    await expect(serperSearch('x', { fetchImpl: reply('<html>nope</html>', 401) as typeof fetch })).rejects.toThrow('Serper search failed: 401 Unauthorized - <html>nope</html>')
  })
})

describe('Exa (by meaning)', () => {
  test('eight results with page text, trimmed to 400 characters', async () => {
    calls = []
    process.env.EXA_API_KEY = 'exa-test'
    const long = 'x'.repeat(1000)
    await exaSearch('why is wal faster', { fetchImpl: reply({ results: [{ title: 'WAL', url: 'https://sqlite.org/wal.html', text: long }] }) as typeof fetch })
    expect(JSON.parse(String(calls[0].init!.body))).toEqual({ query: 'why is wal faster', numResults: 8, contents: { text: { maxCharacters: 2000 } } })
    expect(normalizeExaHits({ results: [{ title: 'WAL', url: 'https://sqlite.org/wal.html', text: long }] })[0].snippet).toHaveLength(400)
  })
  test('odd answers read as nothing found', () => {
    expect(normalizeExaHits(null)).toEqual([])
    expect(normalizeSerperHits({ organic: 'no' })).toEqual([])
    expect(formatSearchResults('Exa', 'q', [])).toBe('No search results were returned for query: "q".')
  })
})

// The user, 2026-10-15 (board "Research, renovated", R2): with no key, the free
// web search OpenCode's own websearch tool uses (packages/opencode/src/tool/
// mcp-websearch.ts): Exa's hosted search, Parallel's when Exa's does not answer.
describe('the free web search (no key)', () => {
  const exaText = [
    'Title: Spilling the Beans | FDA\nURL: https://www.fda.gov/caffeine\nPublished: N/A\nAuthor: FDA\nHighlights:\nGreen tea has 37 milligrams in 12 ounces.\n...\nUp to 400 milligrams a day.',
    'Title: Caffeine in tea\nURL: https://example.org/tea\nPublished: 2024-05-01T00:00:00.000Z\nAuthor: N/A\nText:\nTea varies a lot.',
  ].join('\n\n')
  const sse = (text: string) => `event: message\ndata: ${JSON.stringify({ result: { content: [{ type: 'text', text }] }, jsonrpc: '2.0', id: 1 })}\n\n`
  const parallel = { jsonrpc: '2.0', id: 1, result: { content: [{ type: 'text', text: JSON.stringify({ search_id: 's', results: [{ url: 'https://pubmed.example/1', title: 'Caffeine of green tea supplements', publish_date: '2006-03-08', excerpts: ['Caffeine ranged widely.', 'Catechins too.'] }] }) }] } }

  test("Exa's hosted search, asked as OpenCode asks it, read as results with their text", async () => {
    calls = []
    const hits = await freeHits('green tea caffeine', { fetchImpl: reply(sse(exaText)) as typeof fetch })
    expect(calls[0].url).toBe('https://mcp.exa.ai/mcp')
    expect(JSON.parse(String(calls[0].init?.body))).toMatchObject({ jsonrpc: '2.0', method: 'tools/call', params: { name: 'web_search_exa', arguments: { query: 'green tea caffeine', numResults: 8 } } })
    expect(hits.map(h => [h.title, h.url])).toEqual([['Spilling the Beans | FDA', 'https://www.fda.gov/caffeine'], ['Caffeine in tea', 'https://example.org/tea']])
    expect(hits[0].text).toBe('Green tea has 37 milligrams in 12 ounces.\n...\nUp to 400 milligrams a day.')
    expect(hits[1].snippet).toBe('Tea varies a lot.')
  })

  test("Exa's does not answer: Parallel's; neither: one sentence saying so", async () => {
    calls = []
    const two = async (url: string, init?: RequestInit) => {
      calls.push({ url, init })
      return url.includes('exa') ? new Response('busy', { status: 429, statusText: 'Too Many Requests' }) : new Response(JSON.stringify(parallel))
    }
    const hits = await freeHits('green tea caffeine', { fetchImpl: two as typeof fetch })
    expect(calls.map(c => c.url)).toEqual(['https://mcp.exa.ai/mcp', 'https://search.parallel.ai/mcp'])
    expect(JSON.parse(String(calls[1].init?.body)).params).toMatchObject({ name: 'web_search', arguments: { objective: 'green tea caffeine', search_queries: ['green tea caffeine'] } })
    expect(hits).toEqual([{ title: 'Caffeine of green tea supplements', url: 'https://pubmed.example/1', snippet: 'Caffeine ranged widely.\nCatechins too.', text: 'Caffeine ranged widely.\nCatechins too.' }])
    await expect(freeHits('x', { fetchImpl: reply('down', 503) as typeof fetch })).rejects.toThrow('The free web search did not answer')
  })
})

// Board "Narrow a research": the last year and a country, where a search can be told them.
describe('narrowing a search', () => {
  test('Serper: the past year, and a country and language when given; Exa: published since a date', async () => {
    calls = []
    process.env.SERPER_API_KEY = 'serper-test'
    process.env.EXA_API_KEY = 'exa-test'
    const { serperHits, exaHits } = await import('./search.ts')
    await serperHits('tea', { fetchImpl: reply({ organic: [] }) as typeof fetch, num: 8, recent: true, gl: 'bd', hl: 'bn' })
    expect(JSON.parse(String(calls[0].init?.body))).toEqual({ q: 'tea', num: 8, tbs: 'qdr:y', gl: 'bd', hl: 'bn' })
    await serperHits('tea', { fetchImpl: reply({ organic: [] }) as typeof fetch, gl: 'not a code' })
    expect(JSON.parse(String(calls[1].init?.body))).toEqual({ q: 'tea' })
    await exaHits('tea', { fetchImpl: reply({ results: [] }) as typeof fetch, since: '2025-10-15' })
    expect(JSON.parse(String(calls[2].init?.body))).toMatchObject({ query: 'tea', startPublishedDate: '2025-10-15T00:00:00.000Z' })
  })
})
