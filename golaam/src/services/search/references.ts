// ─────────────────────────────────────────────────────────────────────────────
// References in a style (board "Literature review", P2a)
// ─────────────────────────────────────────────────────────────────────────────
// A paper with a DOI is formatted by the DOI system itself (doi.org's content
// negotiation, CSL styles): the style rules are long and fussy, and the service
// that holds the paper's record gets them right. Measured 2026-10-15: all five
// styles answered, ~0.3-0.8 s each. Golaam writes one itself only for a paper
// without a DOI (an arXiv preprint), or when doi.org does not answer.
// ─────────────────────────────────────────────────────────────────────────────
import type { Author, Paper } from './academic.ts'

export type StyleId = 'apa' | 'mla' | 'chicago' | 'harvard' | 'ieee'
export const REFERENCE_STYLES: { id: StyleId; name: string; csl: string }[] = [
  { id: 'apa', name: 'APA', csl: 'apa' },
  { id: 'mla', name: 'MLA', csl: 'modern-language-association' },
  { id: 'chicago', name: 'Chicago', csl: 'chicago-author-date' },
  { id: 'harvard', name: 'Harvard', csl: 'harvard-cite-them-right' },
  { id: 'ieee', name: 'IEEE', csl: 'ieee' },
]
export const styleOf = (id: string | undefined): StyleId => (REFERENCE_STYLES.some(s => s.id === id) ? (id as StyleId) : 'apa')

/** "Joselyn Stephane" → "J. S."; "Mamadou-Baïlo" → "M.-B."; "D" → "D." (spaced: false → "J.S.") */
function initials(given: string, spaced = true): string {
  return given
    .split(/\s+/)
    .filter(Boolean)
    .map(word => word.split('-').map(part => `${part[0]!.toUpperCase()}.`).join('-'))
    .join(spaced ? ' ' : '')
}

/** "a", "a and b", "a, b, and c" (with the last joiner a style asks for). */
function joinNames(names: string[], two: string, many: string): string {
  if (names.length <= 1) return names[0] ?? ''
  if (names.length === 2) return `${names[0]}${two}${names[1]}`
  return `${names.slice(0, -1).join(', ')}${many}${names.at(-1)}`
}

/** Golaam's own reference, in the same style, for a paper doi.org cannot format. */
function ownReference(paper: Partial<Paper>, title: string, url: string, style: StyleId): string {
  const a: Author[] = (paper.authors ?? []).slice(0, 20)
  const year = paper.year ?? 'n.d.'
  const venue = paper.venue ?? ''
  const link = paper.doi ? `https://doi.org/${paper.doi}` : url
  if (style === 'ieee') {
    const names = joinNames(a.map(x => `${initials(x.given)} ${x.family}`.trim()), ' and ', ', and ')
    return `${names ? `${names}, ` : ''}“${title},” ${venue ? `${venue}, ` : ''}${year}. [Online]. Available: ${link}`
  }
  if (style === 'harvard') {
    const names = joinNames(a.map(x => `${x.family}, ${initials(x.given, false)}`), ' and ', ' and ')
    return `${names || 'Anonymous'} (${year}) '${title}'${venue ? `, ${venue}` : ''}. Available at: ${link}`
  }
  if (style === 'mla') {
    const first = a[0] ? `${a[0].family}, ${a[0].given}` : ''
    const names = a.length >= 3 ? `${first}, et al` : a.length === 2 ? `${first}, and ${a[1]!.given} ${a[1]!.family}` : first
    return `${names ? `${names}. ` : ''}“${title}.” ${venue ? `${venue}, ` : ''}${year}, ${link}.`
  }
  if (style === 'chicago') {
    const names = joinNames(a.map((x, i) => (i === 0 ? `${x.family}, ${x.given}` : `${x.given} ${x.family}`)), ', and ', ', and ')
    return `${names ? `${names}. ` : ''}${year}. “${title}.” ${venue ? `${venue}. ` : ''}${link}.`
  }
  const names = joinNames(a.map(x => `${x.family}, ${initials(x.given)}`), ', & ', ', & ')
  return `${names ? `${names} ` : ''}(${year}). ${title}. ${venue ? `${venue}. ` : ''}${link}`
}

/** One reference in the style picked: doi.org's where there is a DOI, else Golaam's own. */
export async function formatReference(
  paper: Partial<Paper>,
  title: string,
  url: string,
  style: StyleId,
  { signal, fetchImpl = fetch }: { signal?: AbortSignal; fetchImpl?: typeof fetch } = {},
): Promise<string> {
  if (paper.doi) {
    const csl = REFERENCE_STYLES.find(s => s.id === style)!.csl
    try {
      const timeout = AbortSignal.timeout(15_000)
      const res = await fetchImpl(`https://doi.org/${paper.doi}`, { signal: signal ? AbortSignal.any([signal, timeout]) : timeout, headers: { accept: `text/x-bibliography; style=${csl}` }, redirect: 'follow' })
      const text = res.ok ? (await res.text()).trim() : ''
      // doi.org's MLA and Harvard carry an empty "edited by ,"; IEEE numbers each one itself.
      if (text && !/^</.test(text)) return text.replace(/,?\s*edited by\s*,/gi, ',').replace(/^\[\d+\]\s*/, '').replace(/\s+/g, ' ').trim()
    } catch {
      // Golaam writes it then.
    }
  }
  return ownReference(paper, title, url, style)
}

/** How the text cites it: author and year (APA, Harvard, Chicago), author (MLA), a number (IEEE). */
export function citeAs(paper: Partial<Paper>, style: StyleId, n: number): string {
  if (style === 'ieee') return `[${n}]`
  const a = paper.authors ?? []
  const join = style === 'apa' ? ' & ' : ' and '
  const who = a.length === 0 ? 'Anonymous' : a.length === 1 ? a[0]!.family : a.length === 2 ? `${a[0]!.family}${join}${a[1]!.family}` : `${a[0]!.family} et al.`
  const year = paper.year ?? 'n.d.'
  if (style === 'mla') return `(${who})`
  if (style === 'chicago') return `(${who} ${year})`
  return `(${who}, ${year})`
}
