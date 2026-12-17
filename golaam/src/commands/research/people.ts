// ─────────────────────────────────────────────────────────────────────────────
// People to write to: supervisors who work on it now (board "Prepare", 3)
// ─────────────────────────────────────────────────────────────────────────────
// From the box ("supervisors for a PhD in water engineering in the
// Netherlands"): a research run of kind "people". Golaam's own code finds them,
// never the model's memory:
//   1. the model turns the words into search words for the field and the
//      country's ISO code (any language in; nothing decided by language);
//   2. OpenAlex: recent papers on the field whose authors are at institutions
//      in that country; each author counted by those papers, universities
//      first, a senior (last) author ahead (the one who usually leads the
//      group); the institution is the papers' own in that country (an
//      author's record can name another first: measured, TU Delft's Kapelan
//      showed Exeter);
//   3. each one's recent papers from OpenAlex itself, confirmed in two
//      databases as a literature review's are (academic.ts confirmPaper);
//   4. their page: a search, kept only on their institution's own site;
//   5. the model: what each works on, and why they match this person's
//      profile, each reason tied to one of their papers by its number; a
//      reason without one, or a person without a reason, is left out.
// ─────────────────────────────────────────────────────────────────────────────
import { confirmPaper } from '../../services/search/academic.ts'
import type { SearchHit } from '../../services/search/search.ts'
import { unmarkdown } from './modelJson.mjs'

export type PersonPaper = { title: string; year: string; doi?: string; url: string; confirmed: boolean }
export type Person = {
  name: string
  openalex: string
  institution: string
  homepage: string
  /** Their own page on their institution's site; '' when none was found there. */
  page: string
  topics: string[]
  /** Their papers in all and their h-index (OpenAlex): how senior they are, for the model to judge who could supervise. */
  works: number
  hIndex: number
  papers: PersonPaper[]
  worksOn: string
  why: string
  /** The paper of theirs the reason rests on (1-based, in papers). */
  whyPaper: number
}
export type People = { title: string; field: string; country: string; people: Person[] }
type Ranked = { id: string; name: string; institution: string; institutionId: string; papers: number; last: number; education: boolean }

const UA = { 'user-agent': 'golaam-next (research; https://github.com/ms0563/golaam)' }
const tidy = (v: unknown, max = 400) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max)
const tail = (id: unknown) => String(id ?? '').split('/').pop() ?? ''
const firstJson = (answer: string): unknown => {
  const s = unmarkdown(answer)
  const from = s.indexOf('{')
  const to = s.lastIndexOf('}')
  if (from < 0 || to <= from) return null
  try {
    return JSON.parse(s.slice(from, to + 1))
  } catch {
    return null
  }
}

/** The authors of these works at institutions in the country asked: universities first, then by papers, a senior author ahead. */
export function rankAuthors(works: Record<string, any>[], country: string, limit: number): Ranked[] {
  const tally = new Map<string, Ranked>()
  for (const w of works) {
    for (const a of w.authorships ?? []) {
      const id = tail(a?.author?.id)
      const inst = (a?.institutions ?? []).find((i: any) => !country || i?.country_code === country)
      if (!id || !inst) continue
      const t = tally.get(id) ?? { id, name: tidy(a.author.display_name, 120), institution: tidy(inst.display_name, 160), institutionId: tail(inst.id), papers: 0, last: 0, education: inst.type === 'education' }
      t.papers++
      if (a.author_position === 'last') t.last++
      tally.set(id, t)
    }
  }
  return [...tally.values()]
    .sort((x, y) => Number(y.education) - Number(x.education) || y.papers + y.last - (x.papers + x.last) || y.last - x.last)
    .slice(0, limit)
}

/** The model's part, strictly: what each works on and why they match, each tied to a paper of theirs. */
export function parsePeopleAnswer(answer: string, people: { papers: unknown[] }[]): { n: number; worksOn: string; why: string; paper: number }[] {
  const raw = firstJson(answer) as { people?: unknown } | null
  const out: { n: number; worksOn: string; why: string; paper: number }[] = []
  const seen = new Set<number>()
  for (const p of Array.isArray(raw?.people) ? raw.people : []) {
    const r = (p && typeof p === 'object' ? p : {}) as Record<string, unknown>
    const n = Number(r.n)
    const paper = Number(r.paper)
    const why = tidy(r.why, 500)
    const person = people[n - 1]
    if (!Number.isInteger(n) || !person || seen.has(n) || !why || !Number.isInteger(paper) || paper < 1 || paper > person.papers.length) continue
    seen.add(n)
    out.push({ n, worksOn: tidy(r.worksOn, 200), why, paper })
  }
  return out
}

const registrable = (url: string) => {
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./, '')
  } catch {
    return ''
  }
}
/** A page on the institution's own site (its domain, or a part of it). */
const onSite = (url: string, homepage: string) => {
  const site = registrable(homepage)
  const host = registrable(url)
  return Boolean(site && host && (host === site || host.endsWith(`.${site}`)))
}

const fold = (s: string) => s.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()

/**
 * Their own page, among the search's hits on their institution's site: a title whose first part (before a "|", a
 * dash or a "·") is short and holds their family name (a staff page: "Dimitri Solomatine | IHE Delft") first; then
 * an address with their family name in it; then the first on the site. None on the site: ''. Never by language.
 * Found in a real run: "Postponed valedictory address Prof Dimitri Solomatine", an events page, came first.
 */
export function pageOf(name: string, hits: SearchHit[], homepage: string): string {
  const family = fold(name.trim().split(/\s+/).pop() ?? '')
  const score = (h: SearchHit) => {
    const head = fold(h.title.split(/\s[|·–—-]\s/)[0] ?? '').trim()
    if (family && head.includes(family) && head.split(/\s+/).length <= 5) return 2
    let path = ''
    try {
      path = fold(decodeURIComponent(new URL(h.url).pathname))
    } catch {
      /* not an address */
    }
    return family && path.includes(family) ? 1 : 0
  }
  const on = hits.filter(h => onSite(h.url, homepage))
  let best: SearchHit | undefined
  for (const h of on) if (!best || score(h) > score(best)) best = h
  return best?.url ?? ''
}

export type FindPeopleDeps = {
  ask: (system: string, user: string, signal: AbortSignal, maxTokens: number) => Promise<string>
  search: (query: string) => Promise<SearchHit[]>
  signal: AbortSignal
  fetchImpl?: typeof fetch
  today?: string
  limit?: number
  onProgress?: (stage: string) => void
}

const ASK_FIELD = `You turn what a person is looking for into the field and the country to search the academic databases in, for people who work on it. Answer with one JSON object only: {"title": "", "field": "", "country": ""}. title: what they are looking for, in a few words, in the language they wrote in. field: the field as search words, the way papers in it are written about (the databases are searched by these words). country: the ISO 3166-1 two-letter code of the country they named, or "" when they named none. Never guess a country they did not name.`

// Found in a real run (Opus, 21 October): it kept 2 of 10 good candidates, guessed genders from names, repeated the
// topic labels as "works on", and wrote a "why" that could fit anyone.
export const ASK_MATCH = `You help one person choose people to write to about a PhD or a research position. You are given their profile and numbered people, each with their recent papers (real, from the databases) and their topics.
Give every person whose work is related to what they are looking for and who could supervise a PhD, best fit first; leave out only someone whose papers are clearly about something else, or who is clearly not senior enough to supervise (judge by their papers in all and their h-index: a PhD student has few).
For each: worksOn: what they work on now, in a few plain words from their recent papers' titles, not the topic labels. why: one or two sentences naming the one fact in the profile (their studies, work or interests, never their citizenship) and the one idea in their paper that meet; never a sentence that could fit anyone; no paper title in why (the card shows it). paper: the number of that paper.
Write why to the person: write it to the person, as "you" ("your thesis…"). Refer to each researcher only by their name or "they". Never guess anyone's gender.
Never invent a fact about the person or the people.
Answer with one JSON object only: {"people": [{"n": 1, "worksOn": "", "why": "", "paper": 1}]}. Write in the language of what they are looking for.`

/** The whole search: who, their papers (confirmed), their page on their institution's site, and why they match. */
export async function findPeople(topic: string, profile: string, deps: FindPeopleDeps): Promise<People> {
  const { ask, search, signal, fetchImpl = fetch, today = new Date().toISOString().slice(0, 10), limit = 10, onProgress = () => {} } = deps
  const oa = async (path: string, params: Record<string, string> = {}) => {
    const res = await fetchImpl(`https://api.openalex.org${path}${Object.keys(params).length ? `?${new URLSearchParams(params)}` : ''}`, { signal, headers: UA })
    if (!res.ok) throw new Error(`OpenAlex ${res.status}`)
    return (await res.json()) as Record<string, any>
  }
  onProgress('planning')
  const asked = (firstJson(await ask(ASK_FIELD, `WHAT THEY ARE LOOKING FOR: ${topic}`, signal, 600)) ?? {}) as Record<string, unknown>
  const field = tidy(asked.field, 200) || topic
  const country = /^[A-Za-z]{2}$/.test(String(asked.country ?? '')) ? String(asked.country).toUpperCase() : ''
  const since = `${Number(today.slice(0, 4)) - 3}-01-01`
  onProgress('searching')
  const works = await oa('/works', { search: field, filter: [`from_publication_date:${since}`, ...(country ? [`authorships.institutions.country_code:${country}`] : [])].join(','), 'per-page': '50', select: 'id,title,publication_year,doi,authorships' })
  const ranked = rankAuthors(works.results ?? [], country, limit)
  onProgress('reading')
  const homepages = new Map<string, string>()
  const people: Person[] = []
  for (const r of ranked) {
    if (signal.aborted) break
    const [author, theirs] = await Promise.all([
      oa(`/authors/${r.id}`).catch(() => ({}) as Record<string, any>),
      oa('/works', { filter: `author.id:${r.id},from_publication_date:${since}`, sort: 'publication_date:desc', 'per-page': '5', select: 'title,publication_year,doi,primary_location' }).catch(() => ({ results: [] }) as Record<string, any>),
    ])
    if (!homepages.has(r.institutionId)) homepages.set(r.institutionId, tidy((await oa(`/institutions/${r.institutionId}`).catch(() => ({}) as Record<string, any>)).homepage_url, 300))
    const homepage = homepages.get(r.institutionId) ?? ''
    const papers: PersonPaper[] = []
    for (const w of (theirs.results ?? []).slice(0, 3)) {
      const title = tidy(w.title, 300)
      if (!title) continue
      const doi = typeof w.doi === 'string' ? w.doi.replace(/^https?:\/\/doi\.org\//, '') : undefined
      const confirmed = await confirmPaper({ ...(doi ? { doi } : {}), authors: [] }, title, { signal, fetchImpl }).catch(() => false)
      papers.push({ title, year: String(w.publication_year ?? ''), ...(doi ? { doi } : {}), url: tidy(w.primary_location?.landing_page_url || (doi ? `https://doi.org/${doi}` : ''), 400), confirmed })
    }
    if (!papers.length) continue
    const name = tidy(author.display_name, 120) || r.name
    // Their page: kept only on their institution's own site.
    const hits = await search(`"${name}" ${r.institution}`).catch(() => [] as SearchHit[])
    const page = homepage ? pageOf(name, hits, homepage) : ''
    people.push({ name, openalex: `https://openalex.org/${r.id}`, institution: r.institution, homepage, page, topics: (author.topics ?? []).slice(0, 3).map((t: any) => tidy(t?.display_name, 80)).filter(Boolean), works: Number(author.works_count) || 0, hIndex: Number(author.summary_stats?.h_index) || 0, papers, worksOn: '', why: '', whyPaper: 0 })
  }
  onProgress('synthesizing')
  const list = people.map((p, i) => `${i + 1}. ${p.name}, ${p.institution}${p.topics.length ? ` (topics: ${p.topics.join('; ')})` : ''}; papers in all: ${p.works} · h-index ${p.hIndex}\n${p.papers.map((x, k) => `   paper ${k + 1}: ${x.title} (${x.year})`).join('\n')}`).join('\n')
  const matches = people.length ? parsePeopleAnswer(await ask(ASK_MATCH, `WHAT THEY ARE LOOKING FOR: ${topic}\n\nTHEIR PROFILE:\n${profile || '(nothing saved yet)'}\n\nPEOPLE:\n${list}`, signal, 4000), people) : []
  const chosen = matches.map(m => ({ ...people[m.n - 1]!, worksOn: m.worksOn, why: m.why, whyPaper: m.paper }))
  return { title: tidy(asked.title, 200) || topic, field, country, people: chosen }
}

/** The run's report: each person, their papers (confirmed or not), why they match, their page. */
export function peopleMarkdown(found: People, day: string): string {
  const head = `# ${found.title}\n\n_People · ${found.people.length} found · from their own papers (OpenAlex) · checked ${day}_\n`
  if (!found.people.length) return `${head}\nNo one who works on "${found.field}"${found.country ? ` in ${found.country}` : ''} was found to match the profile. Try broader words for the field.\n`
  const one = (p: Person, i: number) => [
    `## ${i + 1}. ${p.name}`,
    `${p.institution}${p.topics.length ? ` · ${p.topics.join(', ')}` : ''}`,
    '',
    p.worksOn ? `- **Works on:** ${p.worksOn}` : '',
    `- **Why you:** ${p.why} _(their paper: "${p.papers[p.whyPaper - 1]?.title ?? ''}")_`,
    `- **Recent papers:** ${p.papers.map(x => `${x.title} (${x.year})${x.confirmed ? ' ✓ confirmed' : ' (not confirmed)'}${x.url ? ` ${x.url}` : ''}`).join('; ')}`,
    `- **Their page:** ${p.page || `none found on ${registrable(p.homepage) || 'their institution\'s site'}`}`,
  ].filter(Boolean).join('\n')
  return `${head}\n${found.people.map(one).join('\n\n')}\n`
}
