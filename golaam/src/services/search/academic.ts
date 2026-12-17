// ─────────────────────────────────────────────────────────────────────────────
// The free academic databases (board "Narrow a research": academic sources only)
// ─────────────────────────────────────────────────────────────────────────────
// OpenAlex (about 250 million works, abstracts and open-access links), arXiv
// and PubMed, asked together, no key. Semantic Scholar is not here: without a
// key it answered "too many requests" to every request (measured 2026-10-15).
// A paper is read by its free full text where there is one, else its abstract
// (kept as the text a search sent, as Exa's is). One paper found twice is kept
// once. Measured keyless, 2026-10-15: OpenAlex, arXiv, PubMed and CrossRef 200.
// ─────────────────────────────────────────────────────────────────────────────
import type { SearchHit } from './search.ts'

/** A paper's details, for a reference and for checking it is real (board "Literature review"). */
export type Author = { family: string; given: string }
export type Paper = { doi?: string; arxiv?: string; pmid?: string; authors: Author[]; year?: string; venue?: string }
export type AcademicHit = SearchHit & { text?: string; date?: string; doi?: string; paper?: Paper }

/** "Joselyn Stephane Menye": the family name last. */
const nameFirst = (n: string): Author => {
  const parts = tidy(n).split(' ')
  return { family: parts.pop() ?? '', given: parts.join(' ') }
}
/** PubMed's "Capkova D": the family name first, initials last. */
const familyFirst = (n: string): Author => {
  const parts = tidy(n).split(' ')
  const given = parts.length > 1 ? parts.pop()! : ''
  return { family: parts.join(' '), given }
}
type Options = { signal?: AbortSignal; fetchImpl?: typeof fetch; since?: string; num?: number }

const UA = { 'user-agent': 'golaam-next (research; https://github.com/ms0563/golaam)' }
const tidy = (s: string) => s.replace(/\s+/g, ' ').trim()
const decode = (s: string) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&amp;/g, '&')

/** OpenAlex keeps an abstract as each word's places: put back in order. */
function abstractOf(index: Record<string, number[]> | null | undefined): string {
  if (!index) return ''
  const words: string[] = []
  for (const [word, places] of Object.entries(index)) for (const at of places) words[at] = word
  return tidy(words.filter(Boolean).join(' '))
}

async function openAlex(query: string, { signal, fetchImpl = fetch, since, num = 8 }: Options): Promise<AcademicHit[]> {
  const params = new URLSearchParams({ search: query, 'per-page': String(num), ...(since ? { filter: `from_publication_date:${since}` } : {}) })
  const res = await fetchImpl(`https://api.openalex.org/works?${params}`, { signal, headers: UA })
  if (!res.ok) throw new Error(`OpenAlex ${res.status}`)
  const data = (await res.json()) as { results?: Record<string, any>[] }
  return (data.results ?? []).map(w => {
    const text = abstractOf(w.abstract_inverted_index)
    const doi = typeof w.doi === 'string' ? w.doi.replace(/^https?:\/\/doi\.org\//, '') : undefined
    const url = (w.open_access?.is_oa && w.open_access?.oa_url) || w.primary_location?.landing_page_url || w.doi || w.id
    const paper: Paper = { ...(doi ? { doi } : {}), authors: (w.authorships ?? []).map((a: any) => nameFirst(String(a?.author?.display_name ?? ''))).filter((a: Author) => a.family), ...(w.publication_year ? { year: String(w.publication_year) } : {}), ...(w.primary_location?.source?.display_name ? { venue: String(w.primary_location.source.display_name) } : {}) }
    return { title: tidy(String(w.title ?? w.display_name ?? 'Untitled')), url: String(url), snippet: text.slice(0, 400), ...(text ? { text } : {}), ...(w.publication_date ? { date: String(w.publication_date) } : {}), ...(doi ? { doi } : {}), paper }
  })
}

async function arXiv(query: string, { signal, fetchImpl = fetch, since, num = 8 }: Options): Promise<AcademicHit[]> {
  // arXiv's own query form: every word asked for (a bare phrase let its date range be ignored, seen live).
  const words = query.split(/\s+/).filter(Boolean).map(w => `all:${w.replace(/[():"]/g, '')}`).join(' AND ')
  const when = since ? ` AND submittedDate:[${since.replace(/-/g, '')}0000 TO 299912312359]` : ''
  const params = new URLSearchParams({ search_query: `${words}${when}`, max_results: String(num), sortBy: 'relevance' })
  const res = await fetchImpl(`https://export.arxiv.org/api/query?${params}`, { signal, headers: UA })
  if (!res.ok) throw new Error(`arXiv ${res.status}`)
  const xml = await res.text()
  return [...xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)].map(([, e]) => {
    const tag = (name: string) => decode(tidy(e!.match(new RegExp(`<${name}[^>]*>([\\s\\S]*?)</${name}>`))?.[1] ?? ''))
    const pdf = e!.match(/<link[^>]*title="pdf"[^>]*href="([^"]+)"/)?.[1] ?? e!.match(/<link[^>]*href="([^"]+)"[^>]*title="pdf"/)?.[1]
    const text = tag('summary')
    const arxiv = tag('id').match(/abs\/([^v\s]+)(v\d+)?$/)?.[1]
    const authors = [...e!.matchAll(/<author>\s*<name>([\s\S]*?)<\/name>/g)].map(m => nameFirst(decode(m[1]!)))
    const paper: Paper = { ...(arxiv ? { arxiv } : {}), authors, year: tag('published').slice(0, 4), venue: 'arXiv' }
    return { title: tag('title'), url: pdf ?? tag('id'), snippet: text.slice(0, 400), ...(text ? { text } : {}), date: tag('published').slice(0, 10), paper }
  })
}

async function pubMed(query: string, { signal, fetchImpl = fetch, since, num = 8 }: Options): Promise<AcademicHit[]> {
  const base = 'https://eutils.ncbi.nlm.nih.gov/entrez/eutils'
  const search = new URLSearchParams({ db: 'pubmed', term: query, retmax: String(num), retmode: 'json', ...(since ? { datetype: 'pdat', mindate: since.replace(/-/g, '/'), maxdate: '3000' } : {}) })
  const found = await fetchImpl(`${base}/esearch.fcgi?${search}`, { signal, headers: UA })
  if (!found.ok) throw new Error(`PubMed ${found.status}`)
  const ids: string[] = ((await found.json()) as { esearchresult?: { idlist?: string[] } }).esearchresult?.idlist ?? []
  if (!ids.length) return []
  const summary = await fetchImpl(`${base}/esummary.fcgi?${new URLSearchParams({ db: 'pubmed', id: ids.join(','), retmode: 'json' })}`, { signal, headers: UA })
  if (!summary.ok) throw new Error(`PubMed ${summary.status}`)
  const result = ((await summary.json()) as { result?: Record<string, any> }).result ?? {}
  // Its page carries the abstract: read like any page.
  return ids.filter(id => result[id]).map(id => {
    const d = result[id]
    const doi = (d.articleids ?? []).find((a: any) => a?.idtype === 'doi')?.value
    const paper: Paper = { ...(doi ? { doi: String(doi) } : {}), pmid: id, authors: (d.authors ?? []).map((a: any) => familyFirst(String(a?.name ?? ''))).filter((a: Author) => a.family), ...(/^\d{4}/.test(String(d.pubdate ?? '')) ? { year: String(d.pubdate).slice(0, 4) } : {}), ...(d.fulljournalname ? { venue: String(d.fulljournalname) } : {}) }
    return { title: tidy(String(d.title ?? 'Untitled')), url: `https://pubmed.ncbi.nlm.nih.gov/${id}/`, snippet: tidy(String(d.fulljournalname ?? '')), date: String(d.pubdate ?? ''), paper }
  })
}

/** Papers for a query from the three together; one down is no matter, all down is one sentence. */
export async function academicHits(query: string, options: Options = {}): Promise<AcademicHit[]> {
  const asked = await Promise.allSettled([openAlex(query, options), arXiv(query, options), pubMed(query, options)])
  if (asked.every(a => a.status === 'rejected')) throw new Error(`No academic database answered (${asked.map(a => (a as PromiseRejectedResult).reason?.message ?? 'failed').join('; ')}).`)
  // The last year holds whatever a database sent back (arXiv answered 2020-2024 papers to one, seen live).
  const recentEnough = (hit: AcademicHit) => !options.since || !hit.date || !/^\d{4}-\d{2}-\d{2}/.test(hit.date) || hit.date.slice(0, 10) >= options.since
  const lists = asked.map(a => (a.status === 'fulfilled' ? a.value.filter(recentEnough) : []))
  // The three take turns, so even a Quick run's eight reads come from all of them.
  const seen = new Set<string>()
  const out: AcademicHit[] = []
  for (let i = 0; lists.some(list => i < list.length); i++) {
    for (const list of lists) {
      const hit = list[i]
      if (!hit) continue
      const keys = [hit.doi?.toLowerCase(), hit.title.toLowerCase().replace(/\W+/g, ' ').trim()].filter(Boolean) as string[]
      if (keys.some(k => seen.has(k))) continue
      for (const k of keys) seen.add(k)
      out.push(hit)
    }
  }
  return out
}

const sameTitle = (a: string, b: string) => {
  const norm = (t: string) => t.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
  const x = norm(a)
  const y = norm(b)
  return x === y || (x.length >= 20 && y.length >= 20 && (x.includes(y) || y.includes(x)))
}
const answers = async (fetchImpl: typeof fetch, url: string, signal?: AbortSignal) => {
  try {
    const res = await fetchImpl(url, { signal, headers: UA })
    return res.ok ? res : null
  } catch {
    return null
  }
}

/**
 * Whether two databases know the paper (board "Literature review", P1a): CrossRef
 * and OpenAlex by its DOI; a preprint or a PubMed paper without one by its own
 * database and OpenAlex finding its title. A made-up paper has no DOI that answers.
 */
export async function confirmPaper(paper: Partial<Paper>, title: string, { signal, fetchImpl = fetch }: { signal?: AbortSignal; fetchImpl?: typeof fetch } = {}): Promise<boolean> {
  if (paper.doi) {
    const doi = encodeURIComponent(paper.doi).replace(/%2F/gi, '/')
    const [crossref, openalex] = await Promise.all([answers(fetchImpl, `https://api.crossref.org/works/${doi}`, signal), answers(fetchImpl, `https://api.openalex.org/works/doi:${doi}`, signal)])
    return Boolean(crossref && openalex)
  }
  const own = paper.arxiv
    ? await answers(fetchImpl, `https://export.arxiv.org/api/query?id_list=${encodeURIComponent(paper.arxiv)}`, signal).then(async r => Boolean(r && /<entry>/.test(await r.text())))
    : paper.pmid
      ? Boolean(await answers(fetchImpl, `https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esummary.fcgi?db=pubmed&id=${encodeURIComponent(paper.pmid)}&retmode=json`, signal))
      : false
  if (!own) return false
  const found = await answers(fetchImpl, `https://api.openalex.org/works?${new URLSearchParams({ search: title, 'per-page': '3' })}`, signal)
  const results = found ? (((await found.json().catch(() => ({}))) as { results?: { title?: string }[] }).results ?? []) : []
  return results.some(r => sameTitle(String(r.title ?? ''), title))
}
