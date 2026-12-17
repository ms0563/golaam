// ─────────────────────────────────────────────────────────────────────────────
// Web search for golaam-next: SerperSearch (Google) and ExaSearch (by meaning)
// ─────────────────────────────────────────────────────────────────────────────
// The old Golaam's own two search tools (its src/tools/WebSearchTool/
// SerperSearchTool.ts, ExaSearchTool.ts and searchBackends.ts: the requests,
// the parsing, the result text and what each is for), on golaam-next's keys
// (engines/home.ts homeKey: the environment, else golaam-next's key file,
// read at the moment of the search). OpenCode offers them through
// golaam/plugins/search.mjs, each only when its key is saved: a search tool
// that cannot work is never offered. (Its "WebSearch", Anthropic's own
// server-side search from the Claude Code base, is not ported: Claude on the
// plan has its own.) Research (src/commands/research) searches through the
// same requests: serperHits and exaHits, and with no key freeHits (below).
// ─────────────────────────────────────────────────────────────────────────────
import { homeKey } from '../../../engines/home.ts'

export type SearchHit = { title: string; url: string; snippet: string }
export type SearchBackend = 'serper' | 'exa'

const API_KEY_ENV: Record<SearchBackend, string> = { serper: 'SERPER_API_KEY', exa: 'EXA_API_KEY' }

export function getSearchApiKey(backend: SearchBackend): string {
  return homeKey(API_KEY_ENV[backend])
}

export function isSearchBackendConfigured(backend: SearchBackend): boolean {
  return getSearchApiKey(backend).length > 0
}

export const SERPER_DESCRIPTION = [
  'Search the web by keyword, via Google.',
  '',
  'Prefer SerperSearch when the wording is the target: exact error messages, API and flag names, library or product names, documentation lookups, and current facts like prices or releases.',
  'Prefer ExaSearch for open questions and concepts, where the page that answers you may not contain your words.',
].join('\n')

export const EXA_DESCRIPTION = [
  'Search the web by meaning rather than by keyword.',
  '',
  'Prefer ExaSearch when the query is a question, a concept, or a description of what you want ("how do people handle X", "why does Y happen") — the answering page often shares no words with the question.',
  'Prefer SerperSearch for exact strings, error messages, names, documentation lookups, and anything where the wording is the target.',
  '',
  'Results include an extract of the page text, so a follow-up WebFetch is often unnecessary.',
].join('\n')

/** A vendor's HTTP failure as one sentence (their bodies can be long HTML pages). */
async function requestError(label: string, response: Response): Promise<Error> {
  const body = await response.text().catch(() => '')
  const detail = body.trim().slice(0, 200)
  return new Error(`${label} search failed: ${response.status} ${response.statusText}${detail ? ` - ${detail}` : ''}`)
}

/** What the model reads: Markdown links, so a cited address stays clickable. */
export function formatSearchResults(label: string, query: string, results: SearchHit[]): string {
  if (results.length === 0) return `No search results were returned for query: "${query}".`
  return [`${label} search results for query: "${query}"`, '', ...results.map(r => `- [${r.title}](${r.url})\n  ${r.snippet}`)].join('\n')
}

export function normalizeSerperHits(data: unknown): SearchHit[] {
  const organic = (data as { organic?: unknown } | null)?.organic
  if (!Array.isArray(organic)) return []
  return organic
    .filter(hit => hit && typeof hit === 'object')
    .map(hit => {
      const item = hit as Record<string, unknown>
      return {
        title: typeof item.title === 'string' ? item.title : 'Untitled',
        url: typeof item.link === 'string' ? item.link : typeof item.url === 'string' ? item.url : '',
        snippet: typeof item.snippet === 'string' ? item.snippet : '',
      }
    })
    .filter(r => r.url.length > 0)
}

export function normalizeExaHits(data: unknown): SearchHit[] {
  return exaHitsWithText(data).map(({ title, url, snippet }) => ({ title, url, snippet }))
}

/** Exa's results with the page text it sent (Research reads it as the page). */
function exaHitsWithText(data: unknown): (SearchHit & { text?: string })[] {
  const results = (data as { results?: unknown } | null)?.results
  if (!Array.isArray(results)) return []
  return results
    .filter(hit => hit && typeof hit === 'object')
    .map(hit => {
      const item = hit as { title?: unknown; url?: unknown; text?: unknown }
      const text = typeof item.text === 'string' ? item.text : undefined
      return {
        title: typeof item.title === 'string' ? item.title : 'Untitled',
        url: typeof item.url === 'string' ? item.url : '',
        // Exa returns page text, not a snippet: trimmed so one search does not crowd the context.
        snippet: text ? text.slice(0, 400).trim() : '',
        ...(text ? { text } : {}),
      }
    })
    .filter(r => r.url.length > 0)
}

type Fetch = typeof fetch

/** A search asked for without its key. */
export class MissingSearchKey extends Error {}

/**
 * recent: the past year (Serper); since: published from this day, YYYY-MM-DD (Exa);
 * gl / hl: a country and a language by their two-letter codes (Serper), as the
 * research plan gives them for what the person typed (board "Narrow a research").
 */
type SearchOptions = { signal?: AbortSignal; fetchImpl?: Fetch; num?: number; recent?: boolean; since?: string; gl?: string; hl?: string }
const CODE = /^[a-z]{2}$/

/** Serper's results for a query (`num`: how many; Serper's own default otherwise). Throws on a failure. */
export async function serperHits(query: string, { signal, fetchImpl = fetch, num, recent, gl, hl }: SearchOptions = {}): Promise<SearchHit[]> {
  const key = getSearchApiKey('serper')
  if (!key) throw new MissingSearchKey('No Serper key: save SERPER_API_KEY in Settings > Keys.')
  const response = await fetchImpl('https://google.serper.dev/search', {
    method: 'POST',
    signal,
    headers: { 'content-type': 'application/json', 'X-API-KEY': key },
    body: JSON.stringify({ q: query, ...(num ? { num } : {}), ...(recent ? { tbs: 'qdr:y' } : {}), ...(gl && CODE.test(gl) ? { gl } : {}), ...(hl && CODE.test(hl) ? { hl } : {}) }),
  })
  if (!response.ok) throw await requestError('Serper', response)
  return normalizeSerperHits(await response.json())
}

/** Exa's results for a query, each with the page text Exa sent. Throws on a failure. */
export async function exaHits(query: string, { signal, fetchImpl = fetch, since }: SearchOptions = {}): Promise<(SearchHit & { text?: string })[]> {
  const key = getSearchApiKey('exa')
  if (!key) throw new MissingSearchKey('No Exa key: save EXA_API_KEY in Settings > Keys.')
  const response = await fetchImpl('https://api.exa.ai/search', {
    method: 'POST',
    signal,
    headers: { 'content-type': 'application/json', 'x-api-key': key },
    body: JSON.stringify({ query, numResults: 8, contents: { text: { maxCharacters: 2000 } }, ...(since && /^\d{4}-\d{2}-\d{2}$/.test(since) ? { startPublishedDate: `${since}T00:00:00.000Z` } : {}) }),
  })
  if (!response.ok) throw await requestError('Exa', response)
  return exaHitsWithText(await response.json())
}

// ─── The free web search (no key) ─────────────────────────────────────────────
// The user, 2026-10-15 (board "Research, renovated", R2): with no key saved,
// Research searches the free web search OpenCode's own websearch tool uses
// (packages/opencode/src/tool/mcp-websearch.ts): Exa's hosted search, asked as
// a tool call, and Parallel's when Exa's does not answer. A shared free tier:
// it may be busy, and a saved key is used first when there is one.

const FREE_EXA = 'https://mcp.exa.ai/mcp'
const FREE_PARALLEL = 'https://search.parallel.ai/mcp'

/** The tool call, as OpenCode makes it; the answer's text (the body is JSON, or events with JSON in them). */
async function freeCall(url: string, tool: string, args: Record<string, unknown>, { signal, fetchImpl = fetch }: SearchOptions): Promise<string> {
  const timeout = AbortSignal.timeout(25_000)
  const response = await fetchImpl(url, {
    method: 'POST',
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'user-agent': 'golaam-next' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: tool, arguments: args } }),
  })
  if (!response.ok) throw await requestError(url.includes('exa') ? 'Exa (free)' : 'Parallel (free)', response)
  const body = await response.text()
  for (const chunk of [body, ...body.split('\n').filter(l => l.startsWith('data: ')).map(l => l.slice(6))]) {
    try {
      const text = (JSON.parse(chunk.trim()) as { result?: { content?: { text?: string }[] } }).result?.content?.find(c => c.text)?.text
      if (text) return text
    } catch {
      /* the next chunk */
    }
  }
  return ''
}

/** Exa's answer as text: one "Title: … URL: … Highlights:" block a result. */
function exaFreeHits(text: string): (SearchHit & { text?: string })[] {
  return text
    .split(/\n(?=Title: )/)
    .map(block => {
      const field = (name: string) => block.match(new RegExp(`^${name}: (.*)$`, 'm'))?.[1]?.trim() ?? ''
      const body = block.split(/^(?:Highlights|Text|Summary):[ \t]*\n?/m).slice(1).join('\n').trim()
      return { title: field('Title') || 'Untitled', url: field('URL'), snippet: body.slice(0, 400).trim(), ...(body ? { text: body } : {}) }
    })
    .filter(r => /^https?:\/\//.test(r.url))
}

/** Parallel's answer: JSON, its results with excerpts of each page. */
function parallelFreeHits(text: string): (SearchHit & { text?: string })[] {
  let results: unknown
  try {
    results = (JSON.parse(text) as { results?: unknown }).results
  } catch {
    return []
  }
  if (!Array.isArray(results)) return []
  return results
    .filter(r => r && typeof r === 'object' && typeof (r as { url?: unknown }).url === 'string')
    .map(r => {
      const item = r as { url: string; title?: unknown; excerpts?: unknown }
      const body = Array.isArray(item.excerpts) ? item.excerpts.map(String).join('\n').trim() : ''
      return { title: typeof item.title === 'string' ? item.title : 'Untitled', url: item.url, snippet: body.slice(0, 400).trim(), ...(body ? { text: body } : {}) }
    })
}

/** The free web search's results for a query, each with the text it sent. Throws when neither answers. */
export async function freeHits(query: string, options: SearchOptions = {}): Promise<(SearchHit & { text?: string })[]> {
  const failed: string[] = []
  try {
    const hits = exaFreeHits(await freeCall(FREE_EXA, 'web_search_exa', { query, type: 'auto', numResults: 8, livecrawl: 'fallback' }, options))
    if (hits.length > 0) return hits
    failed.push('Exa: no results')
  } catch (error) {
    if (options.signal?.aborted) throw error
    failed.push(error instanceof Error ? error.message : String(error))
  }
  try {
    const hits = parallelFreeHits(await freeCall(FREE_PARALLEL, 'web_search', { objective: query, search_queries: [query] }, options))
    if (hits.length > 0) return hits
    failed.push('Parallel: no results')
  } catch (error) {
    failed.push(error instanceof Error ? error.message : String(error))
  }
  throw new Error(`The free web search did not answer (${failed.join('; ')}).`)
}

export async function serperSearch(query: string, options: SearchOptions = {}): Promise<string> {
  if (!isSearchBackendConfigured('serper')) return 'SerperSearch needs a Serper key (Settings > Keys).'
  return formatSearchResults('Serper', query, await serperHits(query, options))
}

export async function exaSearch(query: string, options: SearchOptions = {}): Promise<string> {
  if (!isSearchBackendConfigured('exa')) return 'ExaSearch needs an Exa key (Settings > Keys).'
  return formatSearchResults('Exa', query, (await exaHits(query, options)).map(({ title, url, snippet }) => ({ title, url, snippet })))
}
