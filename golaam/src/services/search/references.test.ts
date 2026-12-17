import { describe, expect, test } from 'bun:test'
import { citeAs, formatReference, REFERENCE_STYLES } from './references.ts'

// Board "Literature review" (P2a): a reference in the style picked, formatted by
// the DOI system itself (doi.org); Golaam writes one only for a paper without a
// DOI, or when doi.org does not answer. Hermetic: doi.org faked.

const paper = { doi: '10.3390/en18020342', authors: [{ family: 'Menye', given: 'Joselyn Stephane' }, { family: 'Camara', given: 'Mamadou-Baïlo' }, { family: 'Dakyo', given: 'Brayima' }], year: '2025', venue: 'Energies' }
const title = 'Lithium Battery Degradation and Failure Mechanisms: A State-of-the-Art Review'

describe('references', () => {
  test('the five styles, by the names doi.org knows them', () => {
    expect(REFERENCE_STYLES.map(s => s.id)).toEqual(['apa', 'mla', 'chicago', 'harvard', 'ieee'])
  })
  test('doi.org formats one with a DOI, in the style asked; its stray "edited by ," and IEEE\'s own number taken out', async () => {
    const asked: { url: string; accept: string }[] = []
    const doiOrg = (text: string) => (async (url: string, init?: RequestInit) => (asked.push({ url, accept: String((init?.headers as Record<string, string>)?.accept) }), new Response(text))) as unknown as typeof fetch
    expect(await formatReference(paper, title, 'https://x', 'apa', { fetchImpl: doiOrg('Menye, J. S., Camara, M.-B., & Dakyo, B. (2025). Lithium… Energies, 18(2), 342. https://doi.org/10.3390/en18020342\n') })).toBe('Menye, J. S., Camara, M.-B., & Dakyo, B. (2025). Lithium… Energies, 18(2), 342. https://doi.org/10.3390/en18020342')
    expect(asked[0]).toEqual({ url: 'https://doi.org/10.3390/en18020342', accept: 'text/x-bibliography; style=apa' })
    expect(await formatReference(paper, title, 'https://x', 'mla', { fetchImpl: doiOrg('Menye, Joselyn Stephane, et al. “Lithium….” Energies, edited by , vol. 18, no. 2, Jan. 2025, p. 342.') })).toBe('Menye, Joselyn Stephane, et al. “Lithium….” Energies, vol. 18, no. 2, Jan. 2025, p. 342.')
    expect(asked[1]!.accept).toBe('text/x-bibliography; style=modern-language-association')
    expect(await formatReference(paper, title, 'https://x', 'ieee', { fetchImpl: doiOrg('[1]J. S. Menye, M.-B. Camara, and B. Dakyo, “Lithium…,” Energies, 2025.') })).toBe('J. S. Menye, M.-B. Camara, and B. Dakyo, “Lithium…,” Energies, 2025.')
  })
  test('no DOI, or doi.org silent: Golaam writes it in the same style', async () => {
    const silent = (async () => new Response('', { status: 503 })) as unknown as typeof fetch
    const preprint = { arxiv: '2501.01234', authors: [{ family: 'Lovelace', given: 'Ada' }, { family: 'Byron', given: 'George Gordon' }], year: '2025', venue: 'arXiv' }
    expect(await formatReference(preprint, 'Plating at low temperature', 'https://arxiv.org/abs/2501.01234', 'apa', { fetchImpl: silent })).toBe('Lovelace, A., & Byron, G. G. (2025). Plating at low temperature. arXiv. https://arxiv.org/abs/2501.01234')
    expect(await formatReference(preprint, 'Plating at low temperature', 'https://arxiv.org/abs/2501.01234', 'ieee', { fetchImpl: silent })).toBe('A. Lovelace and G. G. Byron, “Plating at low temperature,” arXiv, 2025. [Online]. Available: https://arxiv.org/abs/2501.01234')
    expect(await formatReference(paper, title, 'https://x', 'harvard', { fetchImpl: silent })).toBe(`Menye, J.S., Camara, M.-B. and Dakyo, B. (2025) '${title}', Energies. Available at: https://doi.org/10.3390/en18020342`)
  })
  test('cited in the text as the style does: author and year, or a number in IEEE', () => {
    expect(citeAs(paper, 'apa', 3)).toBe('(Menye et al., 2025)')
    expect(citeAs({ ...paper, authors: paper.authors.slice(0, 2) }, 'apa', 3)).toBe('(Menye & Camara, 2025)')
    expect(citeAs({ ...paper, authors: paper.authors.slice(0, 2) }, 'harvard', 3)).toBe('(Menye and Camara, 2025)')
    expect(citeAs(paper, 'chicago', 3)).toBe('(Menye et al. 2025)')
    expect(citeAs(paper, 'mla', 3)).toBe('(Menye et al.)')
    expect(citeAs(paper, 'ieee', 3)).toBe('[3]')
    expect(citeAs({ authors: [] }, 'apa', 1)).toBe('(Anonymous, n.d.)')
  })
})
