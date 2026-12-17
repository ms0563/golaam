import { describe, expect, test } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { strFromU8, unzipSync } from 'fflate'
import { LOOKS, lookOf } from './looks.ts'
import { toLatex } from './latex.ts'
import { makeDocx } from './docx.ts'
import { compileTex, makePdf } from './pdf.ts'

// Board "Save as PDF, Word or Markdown" (F1a, F2a, F3a, L1a): a research result
// as a PDF (LaTeX, read back and checked) or a Word file (written by Golaam),
// in a built-in look. Hermetic: LaTeX itself is stood in for here; the live
// check runs the real one.

const REPORT = `# Ageing in lithium-ion batteries

_Paper draft · 2 sections · APA_

## Abstract

Cells lose capacity.

## 1 Introduction

SEI growth & plating cost 5% a year_ish, said **Menye** *et al.* (\`v2\`), see [the paper](https://doi.org/10.1/a). বাংলা

- one
- two

| A | B |
|---|---|
| 1 | 2 |

> a quote

\`\`\`
x_1 = $5
\`\`\`

## References

Menye, J. (2025). Paper A. Journal. https://doi.org/10.1/a_b`

describe('the looks', () => {
  test('three built in: Academic paper, Clean report, Thesis with a title page; an unknown one is the first', () => {
    expect(LOOKS.map(l => [l.id, l.name])).toEqual([['academic', 'Academic paper'], ['clean', 'Clean report'], ['thesis', 'Thesis, with a title page']])
    expect(lookOf('nope').id).toBe('academic')
  })
})

describe('a PDF: the report as LaTeX', () => {
  const tex = toLatex(REPORT, lookOf('academic'), { fonts: { main: 'Times New Roman', sans: 'Arial', mono: 'Consolas', fallback: ['Nirmala UI', 'Microsoft YaHei'] } })
  test('its title, its sections as written (their own numbers kept), the abstract as an abstract', () => {
    expect(tex).toContain('\\title{Ageing in lithium-ion batteries}')
    expect(tex).toContain('\\maketitle')
    expect(tex).toContain('\\section*{1 Introduction}')
    expect(tex).toContain('\\begin{abstract}\nCells lose capacity.\n\\end{abstract}')
    expect(tex).not.toContain('\\section*{Abstract}')
    // The lines that say what it is, centred under the title as the board draws them; no date on a paper's first page.
    expect(tex).toContain('\\begin{center}\n\\small \\emph{Paper draft · 2 sections · APA}\n\\end{center}')
    expect(tex).toContain('\\date{}')
  })
  test('every character LaTeX treats as a command, written as itself; bold, italic, code, links', () => {
    expect(tex).toContain('SEI growth \\& plating cost 5\\% a year\\_ish, said \\textbf{Menye} \\emph{et al.} (\\texttt{v2}), see \\href{https://doi.org/10.1/a}{the paper}.')
  })
  test('lists, a table, a quote, code as it is', () => {
    expect(tex).toContain('\\begin{itemize}\n\\item one\n\\item two\n\\end{itemize}')
    expect(tex).toContain('\\begin{tabularx}{\\linewidth}{XX}')
    expect(tex).toContain('\\textbf{A} & \\textbf{B} \\\\')
    expect(tex).toContain('\\begin{quote}\na quote\n\\end{quote}')
    expect(tex).toContain('\\begin{verbatim}\nx_1 = $5\n\\end{verbatim}')
  })
  test('the References with a hanging indent; an address breakable at any character', () => {
    expect(tex).toContain('\\noindent\\hangindent=1.5em\\hangafter=1 Menye, J. (2025). Paper A. Journal. \\url{https://doi.org/10.1/a_b}\\par')
  })
  test('any script: each finds a font that has it (none decided by language)', () => {
    expect(tex).toContain('luaotfload.add_fallback("golaam", {"Nirmala UI:mode=harf;", "Microsoft YaHei:mode=harf;"})')
    expect(tex).toContain('\\setmainfont{Times New Roman}[RawFeature={fallback=golaam}]')
    expect(tex).toContain('বাংলা')
  })
  test('Clean report: sans-serif, a contents list; Thesis: a title page, contents, 1.5 spacing, each main section on a new page', () => {
    const fonts = { main: 'Times New Roman', sans: 'Arial', mono: 'Consolas', fallback: [] }
    const clean = toLatex(REPORT, lookOf('clean'), { fonts })
    expect(clean).toContain('\\renewcommand{\\familydefault}{\\sfdefault}')
    expect(clean).toContain('\\tableofcontents')
    const thesis = toLatex(REPORT, lookOf('thesis'), { fonts })
    expect(thesis).toContain('\\begin{titlepage}')
    expect(thesis).toContain('\\onehalfspacing')
    expect(thesis).toContain('\\clearpage\n\\section*{1 Introduction}\n\\addcontentsline{toc}{section}{1 Introduction}')
  })
})

describe('a PDF: made, read back and checked', () => {
  const fonts = { main: 'Times New Roman', sans: 'Arial', mono: 'Consolas', fallback: [] }
  // Found live (board "Make slides"): LaTeX prints a straight apostrophe curly, so "Master's" was "not found".
  test('a heading is found whatever quote marks LaTeX printed', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'gn-doc-'))
    try {
      const run = async (_c: string, _a: string[], cwd: string) => { writeFileSync(join(cwd, 'document.pdf'), '%PDF'); return { code: 0, out: '' } }
      const readPdf = async () => ({ text: 'A Master’s in the UK\n“Quoted” title', pages: 1 })
      const made = await compileTex('x', dir, { run, readPdf, expect: ["A Master's in the UK", '"Quoted" title'] })
      expect(made).toMatchObject({ ok: true, missingHeadings: [] })
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
  test('built with lualatex (twice where there is a contents list), read back: every heading in it; characters no font has, named', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'gn-doc-'))
    try {
      const runs: string[][] = []
      const run = async (cmd: string, args: string[], cwd: string) => {
        runs.push([cmd, ...args])
        writeFileSync(join(cwd, 'document.pdf'), '%PDF')
        writeFileSync(join(cwd, 'document.log'), 'Missing character: There is no ঌ (U+098C) in font Times New Roman!\nMissing character: There is no ঌ (U+098C) in font Times New Roman!\n')
        return { code: 0, out: '' }
      }
      const readPdf = async () => ({ text: 'Ageing in lithium-ion batteries\nAbstract\nCells lose capacity.\n1 Introduction\nSEI growth', pages: 3 })
      const made = await makePdf(REPORT, lookOf('clean'), dir, { fonts, run, readPdf })
      expect(runs.map(r => r[0])).toEqual(['lualatex', 'lualatex'])
      expect(runs[0]).toContain('-interaction=nonstopmode')
      expect(made).toMatchObject({ ok: true, pages: 3, missingHeadings: ['References'], missingChars: ['ঌ'] })
      expect(readFileSync(made.ok ? made.file : '', 'utf8')).toBe('%PDF')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
  test('no LaTeX on this computer: said so, with where to get it', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'gn-doc-'))
    try {
      const run = async () => {
        throw Object.assign(new Error('spawn lualatex ENOENT'), { code: 'ENOENT' })
      }
      expect(await makePdf(REPORT, lookOf('academic'), dir, { fonts, run, readPdf: async () => ({ text: '', pages: 0 }) })).toEqual({ ok: false, needsLatex: true, error: 'PDF needs LaTeX, which is not installed. /setup-golaam installs it (MiKTeX, free). Word and Markdown work now.' })
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
  test('LaTeX failed: its own first error line, said', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'gn-doc-'))
    try {
      const run = async (_c: string, _a: string[], cwd: string) => {
        writeFileSync(join(cwd, 'document.log'), 'This is LuaHBTeX\n! Undefined control sequence.\nl.12 \\foo\n')
        return { code: 1, out: '' }
      }
      expect(await makePdf(REPORT, lookOf('academic'), dir, { fonts, run, readPdf: async () => ({ text: '', pages: 0 }) })).toEqual({ ok: false, error: 'The PDF could not be made: Undefined control sequence.' })
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('a Word file, written by Golaam (F2a)', () => {
  const files = unzipSync(makeDocx(REPORT, lookOf('academic')))
  const doc = strFromU8(files['word/document.xml']!)
  test('a real .docx: its parts all there', () => {
    expect(Object.keys(files).sort()).toEqual(['[Content_Types].xml', '_rels/.rels', 'docProps/core.xml', 'word/_rels/document.xml.rels', 'word/document.xml', 'word/numbering.xml', 'word/settings.xml', 'word/styles.xml'])
    expect(strFromU8(files['docProps/core.xml']!)).toContain('<dc:title>Ageing in lithium-ion batteries</dc:title>')
  })
  test("Word's own styles: the title, headings (so its contents list works), lists numbered by Word, a table, a quote", () => {
    expect(doc).toContain('<w:pStyle w:val="Title"/></w:pPr><w:r><w:t xml:space="preserve">Ageing in lithium-ion batteries</w:t></w:r>')
    expect(doc).toContain('<w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t xml:space="preserve">1 Introduction</w:t></w:r>')
    expect(doc).toContain('<w:pStyle w:val="ListBullet"/><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr>')
    expect(doc).toContain('<w:tbl>')
    expect(doc).toContain('<w:pStyle w:val="Quote"/>')
  })
  test('the words: escaped for XML, bold and italic, code, a link Word can follow', () => {
    expect(doc).toContain('<w:t xml:space="preserve">SEI growth &amp; plating cost 5% a year_ish, said </w:t></w:r><w:r><w:rPr><w:b/></w:rPr><w:t xml:space="preserve">Menye</w:t>')
    expect(doc).toContain('<w:rPr><w:i/></w:rPr><w:t xml:space="preserve">et al.</w:t>')
    expect(doc).toContain('<w:hyperlink r:id="rIdLink1">')
    expect(strFromU8(files['word/_rels/document.xml.rels']!)).toContain('Target="https://doi.org/10.1/a" TargetMode="External"')
    expect(doc).toContain('বাংলা')
  })
  test('the References with a hanging indent', () => {
    expect(doc).toContain('<w:pStyle w:val="Bibliography"/></w:pPr><w:r><w:t xml:space="preserve">Menye, J. (2025). Paper A. Journal. https://doi.org/10.1/a_b</w:t>')
    expect(strFromU8(files['word/styles.xml']!)).toContain('<w:style w:type="paragraph" w:styleId="Bibliography">')
  })
  test("each look's own type; Thesis: a title page, a contents list Word fills in, each main section on a new page", () => {
    expect(strFromU8(files['word/styles.xml']!)).toContain('w:ascii="Times New Roman"')
    expect(strFromU8(unzipSync(makeDocx(REPORT, lookOf('clean')))['word/styles.xml']!)).toContain('w:ascii="Arial"')
    const thesis = unzipSync(makeDocx(REPORT, lookOf('thesis')))
    const t = strFromU8(thesis['word/document.xml']!)
    expect(t).toContain('<w:br w:type="page"/>')
    expect(t).toContain('TOC \\o &quot;1-3&quot; \\h \\z \\u')
    expect(strFromU8(thesis['word/settings.xml']!)).toContain('<w:updateFields w:val="true"/>')
    expect(strFromU8(thesis['word/styles.xml']!)).toContain('<w:pageBreakBefore/>')
  })
})
