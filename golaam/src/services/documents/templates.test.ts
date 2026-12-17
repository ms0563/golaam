import { describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'
import { fillLatex, ownLooks } from './templates.ts'
import { makeDocx } from './docx.ts'
import { lookOf } from './looks.ts'

// Board "Save as PDF, Word or Markdown" (L1a): your own look, added with
// /add-template as a "Research" template: a Word file, a LaTeX template, or both.

const manifest = (format: string) => `# Template: x\n\n- **Type:** Research\n- **Format:** ${format}\n- **Engine:** lualatex\n`

describe('your own looks', () => {
  test('the research templates /add-template stored: by name, marked as yours, with what each can make; a CV template is not one', () => {
    const dir = mkdtempSync(join(tmpdir(), 'gn-tpl-'))
    try {
      for (const [name, format, files] of [['my-uni', 'LaTeX', ['template.tex']], ['my-word', 'Word', ['template.docx']], ['both', 'Word and LaTeX', ['template.tex', 'template.docx']]] as const) {
        mkdirSync(join(dir, 'research', name), { recursive: true })
        writeFileSync(join(dir, 'research', name, 'TEMPLATE.md'), manifest(format))
        for (const f of files) writeFileSync(join(dir, 'research', name, f), 'x')
      }
      mkdirSync(join(dir, 'cv', 'awesome'), { recursive: true })
      writeFileSync(join(dir, 'cv', 'awesome', 'TEMPLATE.md'), '- **Type:** CV')
      expect(ownLooks(dir).map(l => [l.id, l.name, l.own!.tex ? 'pdf' : '', l.own!.docx ? 'docx' : '', l.own!.engine])).toEqual([
        ['own-both', 'both (yours)', 'pdf', 'docx', 'lualatex'],
        ['own-my-uni', 'my-uni (yours)', 'pdf', '', 'lualatex'],
        ['own-my-word', 'my-word (yours)', '', 'docx', 'lualatex'],
      ])
      expect(ownLooks(join(dir, 'nowhere'))).toEqual([])
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('a LaTeX template, filled', () => {
  test("the title and the text where /add-template marked them; what Golaam's text needs, loaded only if the template has not", () => {
    const template = '\\documentclass{uni}\n\\usepackage{hyperref}\n\\title{%%GOLAAM-TITLE%%}\n\\begin{document}\n\\maketitle\n%%GOLAAM-BODY%%\n\\end{document}\n'
    const tex = fillLatex(template, '# Ageing & heat\n\n## 1 Introduction\n\nText with **bold**.')
    expect(tex).toContain('\\title{Ageing \\& heat}')
    expect(tex).toContain('\\section*{1 Introduction}\n\\addcontentsline{toc}{section}{1 Introduction}\n\nText with \\textbf{bold}.')
    expect(tex).toContain('\\makeatletter\n\\@ifpackageloaded{tabularx}{}{\\usepackage{tabularx}}')
    expect(tex).toContain('\\@ifpackageloaded{hyperref}{}{\\usepackage[hidelinks]{hyperref}}')
    expect(tex.indexOf('\\@ifpackageloaded')).toBeLessThan(tex.indexOf('\\begin{document}'))
    expect(tex).not.toContain('%%GOLAAM')
  })
})

describe('your Word file as the base', () => {
  // A template as Word saves one in another language: its own style ids ("berschrift1"), a header, its page.
  const template = zipSync({
    '[Content_Types].xml': strToU8('<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/word/header1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml"/></Types>'),
    '_rels/.rels': strToU8('<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>'),
    'word/_rels/document.xml.rels': strToU8('<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/><Relationship Id="rId7" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/header" Target="header1.xml"/></Relationships>'),
    'word/styles.xml': strToU8('<?xml version="1.0"?><w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:style w:type="paragraph" w:default="1" w:styleId="Standard"><w:name w:val="Normal"/></w:style><w:style w:type="paragraph" w:styleId="berschrift1"><w:name w:val="heading 1"/><w:rPr><w:color w:val="1F4E79"/></w:rPr></w:style><w:style w:type="paragraph" w:styleId="Titel"><w:name w:val="Title"/></w:style></w:styles>'),
    'word/header1.xml': strToU8('<?xml version="1.0"?><w:hdr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:p><w:r><w:t>My University</w:t></w:r></w:p></w:hdr>'),
    'word/document.xml': strToU8('<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><w:body><w:p><w:r><w:t>Sample text to be replaced</w:t></w:r></w:p><w:sectPr><w:headerReference w:type="default" r:id="rId7"/><w:pgSz w:w="12240" w:h="15840"/></w:sectPr></w:body></w:document>'),
  })
  const files = unzipSync(makeDocx('# Ageing\n\n## Methods\n\n- a [link](https://a.example)\n\n```\ncode\n```', lookOf('academic'), { template }))
  const doc = strFromU8(files['word/document.xml']!)
  test('its styles, by the names Word gives them in any language; its header and its page kept; its sample text gone', () => {
    expect(doc).toContain('<w:pStyle w:val="Titel"/>')
    expect(doc).toContain('<w:pStyle w:val="berschrift1"/>')
    expect(doc).toContain('<w:headerReference w:type="default" r:id="rId7"/><w:pgSz w:w="12240" w:h="15840"/>')
    expect(doc).not.toContain('Sample text to be replaced')
    expect(strFromU8(files['word/header1.xml']!)).toContain('My University')
    expect(strFromU8(files['word/styles.xml']!)).toContain('w:styleId="berschrift1"')
  })
  test("what it lacks, added from Golaam's own: list numbering, a code style, the link", () => {
    const styles = strFromU8(files['word/styles.xml']!)
    expect(styles).toContain('<w:style w:type="paragraph" w:styleId="Code">')
    expect(styles).toContain('<w:style w:type="paragraph" w:styleId="ListBullet">')
    expect(files['word/numbering.xml']).toBeDefined()
    expect(strFromU8(files['[Content_Types].xml']!)).toContain('/word/numbering.xml')
    const rels = strFromU8(files['word/_rels/document.xml.rels']!)
    expect(rels).toContain('Id="rId7"')
    expect(rels).toContain('Target="https://a.example" TargetMode="External"')
    expect(rels).toContain('Target="numbering.xml"')
  })
})
