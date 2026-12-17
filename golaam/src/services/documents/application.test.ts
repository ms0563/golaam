// Board "One look, one road" (D1a): a letter, a statement, a proposal and a CV, each laid out as its kind is,
// on the one documents road (compileTex, every script's fonts). Measured before: a letter through a report's
// look came out centred line by line, a CV got a contents list. Hermetic: no LaTeX run, a stand-in compile.
import { describe, expect, test } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { applicationLatex, bodyCount, makeApplication, parseApplication } from './application.ts'
import { fontsFor } from './looks.ts'

const fonts = fontsFor('win32')
const letter = `---
kind: letter
name: Nadia Karim
contact: Khulna, Bangladesh · nadia@example.org
date: 21 October 2026
to: DAAD Selection Committee
  Kennedyallee 50, 53175 Bonn
subject: Application for a DAAD Study Scholarship
salutation: Dear Members of the Selection Committee,
---
I am applying for R&D work at 100% of my time.
`

describe('the head: what the document is, and who it is from', () => {
  test('key: value lines; a line starting with two spaces continues the one above; the rest is the body', () => {
    const a = parseApplication(letter)!
    expect(a.kind).toBe('letter')
    expect(a.fields.to).toBe('DAAD Selection Committee\nKennedyallee 50, 53175 Bonn')
    expect(a.fields.name).toBe('Nadia Karim')
    expect(a.body.trim()).toBe('I am applying for R&D work at 100% of my time.')
  })

  test('no head, or a kind it does not know: not an application document', () => {
    expect(parseApplication('# A report\n\nWords.')).toBeNull()
    expect(parseApplication('---\nkind: poem\n---\nRoses.')).toBeNull()
  })
})

describe('each kind, laid out as its kind is', () => {
  test('a letter: the name as a letterhead, the addressee a line each, the subject in bold; never centred', () => {
    const tex = applicationLatex(parseApplication(letter)!, fonts)
    expect(tex).toContain('Nadia Karim')
    expect(tex).toContain('DAAD Selection Committee\\\\\nKennedyallee 50, 53175 Bonn')
    expect(tex).toMatch(/\\bfseries\\color\{ink\} Application for a DAAD Study Scholarship/)
    expect(tex).toContain('R\\&D work at 100\\% of my time')
    expect(tex).not.toContain('\\begin{center}')
    expect(tex).not.toContain('\\tableofcontents')
    expect(tex).toContain('Yours sincerely,')
  })

  test("every script: the same fonts and fallbacks as Save as (never by language)", () => {
    const tex = applicationLatex(parseApplication(letter)!, fonts)
    for (const f of fonts.fallback) expect(tex).toContain(f)
  })

  test('a proposal: numbered sections, the Abstract and the References without a number; a short title in the footer', () => {
    const tex = applicationLatex(parseApplication(`---\nkind: proposal\nname: N\ntitle: Knowing when the data is blind: detecting silent sensor failure in low-cost river monitoring networks\n---\n## Abstract\n\nA.\n\n## Background\n\nB.\n\n### A question\n\n## References\n\nExample (2024).\n`)!, fonts)
    expect(tex).toContain('1\\quad Background')
    expect(tex).toContain('1.1\\quad A question')
    expect(tex).not.toMatch(/\d\\quad Abstract/)
    expect(tex).not.toMatch(/\d\\quad References/)
    expect(tex).toContain('\\,·\\, Knowing when the data is blind}')
  })

  test('a CV: an entry\'s dates in the left column, what and where beside them; labelled rows; no contents list', () => {
    const tex = applicationLatex(parseApplication(`---\nkind: cv\nname: Nadia Karim\n---\n## Education\n\n### BSc in Computer Science\n2019 – 2023 | Northbay University, Khulna\nCGPA 3.71 / 4.00.\n\n## Skills\n\n- **Languages:** বাংলা, 日本語\n`)!, fonts)
    expect(tex).toContain('\\textcolor{muted}{2019 – 2023} & {\\bfseries BSc in Computer Science\\par}')
    expect(tex).toContain('Northbay University, Khulna')
    expect(tex).toContain('\\textcolor{muted}{Languages} & বাংলা, 日本語')
    // A cell's lines never end the table's row (seen in the samples: the rest fell into the date column).
    expect(tex).not.toMatch(/\\bfseries BSc in Computer Science\}\\\\/)
    expect(tex).not.toContain('\\tableofcontents')
  })
})

describe('made beside its Markdown, and checked', () => {
  // As limits are given: words as a word processor counts them (between spaces: "R&D" is one), and characters
  // without spaces (how a limit is given where words have no spaces between them). Both, always: never by language.
  test('the body counted as limits are given: its words, and its characters without spaces', () => {
    expect(bodyCount('Three plain words.')).toEqual({ words: 3, characters: 16 })
    expect(bodyCount('I am applying for R&D work at 100% of my time.')).toEqual({ words: 11, characters: 36 })
    expect(bodyCount('東京大学で学びたい')).toEqual({ words: 1, characters: 9 })
    expect(bodyCount('**Bold** and [a link](https://x.test). — ok').words).toBe(5)
  })

  test('the PDF and the Word file next to the .md, named as it is; pages, words and missing characters said', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'gn-app-'))
    try {
      const md = join(dir, 'motivation-letter.md')
      writeFileSync(md, letter)
      const seen: string[] = []
      const r = await makeApplication(md, {
        as: ['pdf', 'docx'],
        compile: async (tex: string, build: string) => {
          seen.push(tex)
          writeFileSync(join(build, 'document.pdf'), '%PDF-1.4 stand-in')
          return { ok: true, file: join(build, 'document.pdf'), pages: 1, missingHeadings: [], missingChars: ['Ω'] }
        },
      })
      expect(r.ok).toBe(true)
      if ('error' in r) return
      expect(r.files.map(f => f.replace(dir, '<dir>').replace(/\\/g, '/'))).toEqual(['<dir>/motivation-letter.pdf', '<dir>/motivation-letter.docx'])
      expect(readFileSync(join(dir, 'motivation-letter.pdf'), 'utf8')).toContain('%PDF')
      expect(readFileSync(join(dir, 'motivation-letter.docx')).subarray(0, 2).toString()).toBe('PK')
      expect([r.pages, r.words, r.characters, r.missingChars]).toEqual([1, 11, 36, ['Ω']])
      expect(seen[0]).toContain('Nadia Karim')
      // The build folder is tidied away.
      expect(existsSync(join(dir, '.golaam-build'))).toBe(false)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('a file that is not an application document says what its head needs', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'gn-app-'))
    try {
      writeFileSync(join(dir, 'x.md'), '# Just words')
      const r = await makeApplication(join(dir, 'x.md'), {})
      expect(r.ok).toBe(false)
      if ('error' in r) expect(r.error).toContain('kind: letter, statement, proposal or cv')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
