// ─────────────────────────────────────────────────────────────────────────────
// A report as a Word file, written by Golaam (board "Save as PDF, Word or Markdown", F2a)
// ─────────────────────────────────────────────────────────────────────────────
// A .docx is a zip of a few XML files; Golaam already carries the zip library
// it reads Word files with (fflate). Read with the page's own Markdown reading,
// so the Word file says what the page shows. Word's own style names (Title,
// Heading 1-3, List Bullet, Quote, Bibliography), so its contents list and its
// navigation pane work, and a template's styles can take their place.
// Nothing to install: pandoc is not needed for what a research result holds.
// ─────────────────────────────────────────────────────────────────────────────
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'
// @ts-ignore the page's own Markdown reading, plain JavaScript
import { documentBlocks, inlineSpans } from '../../../web-ui/public/markdown-blocks.mjs'
import { type Look, REFERENCE_HEADINGS } from './looks.ts'

type Span = { text: string; bold?: boolean; italic?: boolean; strike?: boolean; code?: boolean; href?: string }
type Block =
  | { type: 'heading'; level: number; text: string }
  | { type: 'para'; lines: string[] }
  | { type: 'list'; ordered: boolean; items: string[] }
  | { type: 'quote'; text: string }
  | { type: 'hr' }
  | { type: 'table'; align: string[]; head: string[]; rows: string[][] }
  | { type: 'code'; lang: string; text: string }

const xml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"'
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'

/** One run of text with its style. */
const run = (text: string, props = '') => `<w:r>${props ? `<w:rPr>${props}</w:rPr>` : ''}<w:t xml:space="preserve">${xml(text)}</w:t></w:r>`

/** The parts of a document as it is being written: its links (relationships) and its numbered lists. */
type Parts = { links: string[]; orderedLists: number; base: number }

function runs(text: string, parts: Parts): string {
  return (inlineSpans(text) as Span[])
    .map(s => {
      const props = [s.code ? '<w:rStyle w:val="CodeChar"/>' : s.href ? '<w:rStyle w:val="Hyperlink"/>' : '', s.bold ? '<w:b/>' : '', s.italic ? '<w:i/>' : '', s.strike ? '<w:strike/>' : ''].join('')
      const r = run(s.text, props)
      if (!s.href) return r
      parts.links.push(s.href)
      return `<w:hyperlink r:id="rIdLink${parts.links.length}">${r}</w:hyperlink>`
    })
    .join('')
}
const para = (style: string, body: string, extra = '') => `<w:p>${style || extra ? `<w:pPr>${style ? `<w:pStyle w:val="${style}"/>` : ''}${extra}</w:pPr>` : ''}${body}</w:p>`
const PAGE_BREAK = '<w:p><w:r><w:br w:type="page"/></w:r></w:p>'
const TOC = `<w:p><w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve">${xml('TOC \\o "1-3" \\h \\z \\u')}</w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r>${run('The contents list: Word fills it in when the file is opened.')}<w:r><w:fldChar w:fldCharType="end"/></w:r></w:p>`

function table(b: Extract<Block, { type: 'table' }>, parts: Parts): string {
  const cell = (text: string, head: boolean) => `<w:tc><w:tcPr><w:tcW w:w="0" w:type="auto"/></w:tcPr>${para('', head ? run((inlineSpans(text) as Span[]).map(s => s.text).join(''), '<w:b/>') : runs(text, parts))}</w:tc>`
  const row = (cells: string[], head = false) => `<w:tr>${cells.map(c => cell(c, head)).join('')}</w:tr>`
  return `<w:tbl><w:tblPr><w:tblStyle w:val="TableGrid"/><w:tblW w:w="5000" w:type="pct"/></w:tblPr><w:tblGrid>${b.head.map(() => '<w:gridCol/>').join('')}</w:tblGrid>${row(b.head, true)}${b.rows.map(r => row(r)).join('')}</w:tbl>${para('', '')}`
}

function body(markdown: string, look: Look, date: string, parts: Parts): { xml: string; title: string } {
  const blocks = documentBlocks(markdown) as Block[]
  const first = blocks[0]
  const title = first?.type === 'heading' && first.level === 1 ? first.text : ''
  const out: string[] = []
  if (title) out.push(para('Title', run(title)))
  if (look.titlePage) {
    if (date) out.push(para('Subtitle', run(date)))
    out.push(PAGE_BREAK)
  }
  if (look.contents) out.push(TOC, ...(look.titlePage ? [PAGE_BREAK] : []))
  let references = false
  for (const b of title ? blocks.slice(1) : blocks) {
    if (b.type === 'heading') {
      references = REFERENCE_HEADINGS.test(b.text.trim())
      out.push(para(`Heading${Math.min(Math.max(b.level - 1, 1), 3)}`, runs(b.text, parts)))
    } else if (b.type === 'para') {
      out.push(para(references ? 'Bibliography' : '', b.lines.map(l => runs(l, parts)).join('<w:r><w:br/></w:r>')))
    } else if (b.type === 'list') {
      // Bullets share one list; each numbered list starts again from 1.
      const numId = b.ordered ? parts.base + 2 + parts.orderedLists++ : parts.base + 1
      for (const item of b.items) out.push(para(b.ordered ? 'ListNumber' : 'ListBullet', runs(item, parts), `<w:numPr><w:ilvl w:val="0"/><w:numId w:val="${numId}"/></w:numPr>`))
    } else if (b.type === 'quote') out.push(para('Quote', runs(b.text, parts)))
    else if (b.type === 'hr') out.push(para('', '', '<w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="auto"/></w:pBdr>'))
    else if (b.type === 'table') out.push(table(b, parts))
    else if (b.type === 'code') out.push(para('Code', b.text.split('\n').map(l => run(l)).join('<w:r><w:br/></w:r>')))
  }
  return { xml: out.join(''), title }
}

/** Word's styles in the look: its type, size and spacing; Word's own style names. */
function styles(look: Look): string {
  const font = look.family === 'sans' ? 'Arial' : 'Times New Roman'
  const fonts = (f: string) => `<w:rFonts w:ascii="${f}" w:hAnsi="${f}" w:eastAsia="${f}" w:cs="${f}"/>`
  const half = look.size * 2
  const line = look.spacing === 1.5 ? 360 : 264
  const p = (id: string, name: string, pPr: string, rPr: string, extra = '') => `<w:style w:type="paragraph" w:styleId="${id}"><w:name w:val="${name}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/>${extra}<w:qFormat/><w:pPr>${pPr}</w:pPr><w:rPr>${rPr}</w:rPr></w:style>`
  const heading = (n: number, size: number) => p(`Heading${n}`, `heading ${n}`, `<w:keepNext/>${n === 1 && look.newPageEachSection ? '<w:pageBreakBefore/>' : ''}<w:spacing w:before="${n === 1 ? 360 : 240}" w:after="120"/><w:outlineLvl w:val="${n - 1}"/>`, `<w:b/><w:sz w:val="${size}"/><w:szCs w:val="${size}"/>`)
  return `${HEAD}<w:styles ${W}>
<w:docDefaults><w:rPrDefault><w:rPr>${fonts(font)}<w:sz w:val="${half}"/><w:szCs w:val="${half}"/><w:lang w:val="en-GB"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="120" w:line="${line}" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>
<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>
${p('Title', 'Title', `<w:jc w:val="${look.family === 'serif' ? 'center' : 'left'}"/><w:spacing w:before="${look.titlePage ? 2400 : 0}" w:after="240"/>`, `<w:b/><w:sz w:val="${half + 18}"/><w:szCs w:val="${half + 18}"/>`)}
${p('Subtitle', 'Subtitle', '<w:jc w:val="center"/>', '<w:i/>')}
${heading(1, half + 6)}
${heading(2, half + 2)}
${heading(3, half)}
${p('ListBullet', 'List Bullet', '<w:ind w:left="720" w:hanging="360"/><w:spacing w:after="60"/>', '')}
${p('ListNumber', 'List Number', '<w:ind w:left="720" w:hanging="360"/><w:spacing w:after="60"/>', '')}
${p('Quote', 'Quote', '<w:ind w:left="720" w:right="720"/>', '<w:i/>')}
${p('Code', 'Code', '<w:spacing w:after="120" w:line="240" w:lineRule="auto"/>', `${fonts('Consolas')}<w:sz w:val="${half - 3}"/>`)}
${p('Bibliography', 'Bibliography', '<w:ind w:left="720" w:hanging="720"/>', '')}
<w:style w:type="character" w:styleId="CodeChar"><w:name w:val="Code Char"/><w:rPr>${fonts('Consolas')}</w:rPr></w:style>
<w:style w:type="character" w:styleId="Hyperlink"><w:name w:val="Hyperlink"/><w:rPr><w:color w:val="0563C1"/><w:u w:val="single"/></w:rPr></w:style>
<w:style w:type="table" w:styleId="TableGrid"><w:name w:val="Table Grid"/><w:tblPr><w:tblBorders><w:top w:val="single" w:sz="4" w:space="0" w:color="auto"/><w:left w:val="single" w:sz="4" w:space="0" w:color="auto"/><w:bottom w:val="single" w:sz="4" w:space="0" w:color="auto"/><w:right w:val="single" w:sz="4" w:space="0" w:color="auto"/><w:insideH w:val="single" w:sz="4" w:space="0" w:color="auto"/><w:insideV w:val="single" w:sz="4" w:space="0" w:color="auto"/></w:tblBorders></w:tblPr></w:style>
</w:styles>`
}

/** Bullets, and numbers that start again for each list; from `base` (a template keeps its own below it). */
function numberingParts(orderedLists: number, base: number): { abstracts: string; nums: string } {
  const level = (fmt: string, text: string) => `<w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="${fmt}"/><w:lvlText w:val="${text}"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="720" w:hanging="360"/></w:pPr></w:lvl>`
  const ordered = Array.from({ length: orderedLists }, (_, k) => `<w:num w:numId="${base + k + 2}"><w:abstractNumId w:val="${base + 1}"/><w:lvlOverride w:ilvl="0"><w:startOverride w:val="1"/></w:lvlOverride></w:num>`).join('')
  return {
    abstracts: `<w:abstractNum w:abstractNumId="${base}">${level('bullet', '•')}</w:abstractNum><w:abstractNum w:abstractNumId="${base + 1}">${level('decimal', '%1.')}</w:abstractNum>`,
    nums: `<w:num w:numId="${base + 1}"><w:abstractNumId w:val="${base}"/></w:num>${ordered}`,
  }
}
function numbering(orderedLists: number, base = 0): string {
  const { abstracts, nums } = numberingParts(orderedLists, base)
  return `${HEAD}<w:numbering ${W}>${abstracts}${nums}</w:numbering>`
}

/** Word's own names for Golaam's styles: a template's styles are found by these, in any language. */
const STYLE_NAMES: Record<string, string> = {
  Title: 'title', Subtitle: 'subtitle', Heading1: 'heading 1', Heading2: 'heading 2', Heading3: 'heading 3', ListBullet: 'list bullet', ListNumber: 'list number',
  Quote: 'quote', Code: 'code', Bibliography: 'bibliography', CodeChar: 'code char', Hyperlink: 'hyperlink', TableGrid: 'table grid',
}
const rel = (id: string, type: string, target: string, external = false) => `<Relationship Id="${id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/${type}" Target="${xml(target)}"${external ? ' TargetMode="External"' : ''}/>`

/**
 * The person's own Word file as the base (board "Save as PDF, Word or Markdown", L1a):
 * its styles, fonts, colours, page, header and footer kept; its body replaced by the
 * report, each paragraph in the template's own style of that name; what it lacks
 * (a code style, list numbering, the links) added from Golaam's own.
 */
function onTemplate(template: Uint8Array, markdown: string, look: Look, date: string): Uint8Array {
  const files = unzipSync(template)
  const text = (p: string) => (files[p] ? strFromU8(files[p]!) : '')
  const put = (p: string, s: string) => (files[p] = strToU8(s))
  const theirStyles = text('word/styles.xml')
  const idByName = new Map<string, string>()
  for (const m of theirStyles.matchAll(/<w:style\b[^>]*\bw:styleId="([^"]+)"[^>]*>\s*<w:name w:val="([^"]+)"/g)) idByName.set(m[2]!.toLowerCase(), m[1]!)
  const normal = idByName.get('normal') ?? 'Normal'
  const idOf = (ours: string) => (STYLE_NAMES[ours] ? idByName.get(STYLE_NAMES[ours]!) : undefined) ?? ours

  const parts: Parts = { links: [], orderedLists: 0, base: 900 }
  const doc = body(markdown, { ...look, contents: false, titlePage: false }, date, parts)
  const bodyXml = doc.xml.replace(/(<w:(?:pStyle|rStyle|tblStyle) w:val=")([^"]+)(")/g, (_, a, id, c) => `${a}${idOf(id)}${c}`)
  // Golaam's styles the template has none of, added; based on the template's own Normal.
  const lacking = [...styles(look).matchAll(/<w:style [^>]*w:styleId="([^"]+)"[\s\S]*?<\/w:style>/g)]
    .filter(m => STYLE_NAMES[m[1]!] && !idByName.has(STYLE_NAMES[m[1]!]!))
    .map(m => m[0].replace(/(<w:(?:basedOn|next) w:val=")Normal(")/g, `$1${normal}$2`))
    .join('')
  put('word/styles.xml', theirStyles ? theirStyles.replace('</w:styles>', () => `${lacking}</w:styles>`) : styles(look))

  // The body replaced; the template's page (its last section's settings: size, margins, header, footer) kept.
  const theirDoc = text('word/document.xml')
  let open = theirDoc.match(/<w:document\b[^>]*>/)?.[0] ?? `<w:document ${W}>`
  if (!/xmlns:r=/.test(open)) open = open.replace('<w:document', '<w:document xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"')
  const sect = [...theirDoc.matchAll(/<w:sectPr\b[\s\S]*?<\/w:sectPr>/g)].at(-1)?.[0] ?? ''
  put('word/document.xml', `${HEAD}${open}<w:body>${bodyXml}${sect}</w:body></w:document>`)

  // List numbering: Golaam's beside the template's own, from 900 so the two never meet.
  let rels = text('word/_rels/document.xml.rels') || `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>`
  const { abstracts, nums } = numberingParts(parts.orderedLists, parts.base)
  if (files['word/numbering.xml']) {
    const n = text('word/numbering.xml')
    const at = n.indexOf('<w:num ') >= 0 ? n.indexOf('<w:num ') : n.indexOf('</w:numbering>')
    put('word/numbering.xml', `${n.slice(0, at)}${abstracts}${n.slice(at).replace('</w:numbering>', () => `${nums}</w:numbering>`)}`)
  } else {
    put('word/numbering.xml', numbering(parts.orderedLists, parts.base))
    rels = rels.replace('</Relationships>', () => `${rel('rIdGolaamNumbering', 'numbering', 'numbering.xml')}</Relationships>`)
    const types = text('[Content_Types].xml')
    put('[Content_Types].xml', types.replace('</Types>', () => '<Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/></Types>'))
  }
  put('word/_rels/document.xml.rels', rels.replace('</Relationships>', () => `${parts.links.map((href, k) => rel(`rIdLink${k + 1}`, 'hyperlink', href, true)).join('')}</Relationships>`))
  return zipSync(files)
}

/** The whole report as a .docx, in the look given. */
export function makeDocx(markdown: string, look: Look, { date = '', template }: { date?: string; template?: Uint8Array } = {}): Uint8Array {
  if (template) return onTemplate(template, markdown, look, date)
  const parts: Parts = { links: [], orderedLists: 0, base: 0 }
  const doc = body(markdown, look, date, parts)
  const document = `${HEAD}<w:document ${W}><w:body>${doc.xml}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr></w:body></w:document>`
  const files: Record<string, string> = {
    '[Content_Types].xml': `${HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/><Override PartName="/word/settings.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.settings+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>`,
    '_rels/.rels': `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>`,
    'docProps/core.xml': `${HEAD}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>${xml(doc.title)}</dc:title><dc:creator>Golaam</dc:creator></cp:coreProperties>`,
    'word/_rels/document.xml.rels': `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${rel('rIdStyles', 'styles', 'styles.xml')}${rel('rIdNumbering', 'numbering', 'numbering.xml')}${rel('rIdSettings', 'settings', 'settings.xml')}${parts.links.map((href, k) => rel(`rIdLink${k + 1}`, 'hyperlink', href, true)).join('')}</Relationships>`,
    'word/document.xml': document,
    'word/styles.xml': styles(look),
    'word/numbering.xml': numbering(parts.orderedLists),
    // A contents list is a field Word fills in when the file opens.
    'word/settings.xml': `${HEAD}<w:settings ${W}>${look.contents ? '<w:updateFields w:val="true"/>' : ''}</w:settings>`,
  }
  return zipSync(Object.fromEntries(Object.entries(files).map(([k, v]) => [k, strToU8(v)])))
}
