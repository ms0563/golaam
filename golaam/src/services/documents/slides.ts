// ─────────────────────────────────────────────────────────────────────────────
// Slides from a research result (board "After a research is done": Make ▾, A1a)
// ─────────────────────────────────────────────────────────────────────────────
// The deck (deck.ts: written for a deck by the user's model and checked
// against the report; else shapes.ts's outline cut from it), as a PDF through
// LaTeX (beamer, compiled and checked on the documents road: pdf.ts
// compileTex) and as PowerPoint, written by Golaam as Word is (a .pptx is a zip
// of XML; fflate). Board "Make slides" (S2a, S3a): one light look of Golaam's
// own on both (DESIGN.md's copper; a band down the left, the slide's label
// over its headline, slide numbers) and the speaker notes (PowerPoint's
// notes; a handout page at the end of the PDF). Widescreen; text in any script
// (the PDF's fonts fall back as a document's do; PowerPoint finds fonts itself).
// ─────────────────────────────────────────────────────────────────────────────
import { strToU8, zipSync } from 'fflate'
import { esc, words } from './latex.ts'
import { type Fonts, fontsFor } from './looks.ts'
import { compileTex, type PdfMade, type ReadPdf, type Run } from './pdf.ts'
import type { Slide } from './shapes.ts'

/** The look's colours (golaam/DESIGN.md: copper is Golaam's accent; the label is its light-theme accent). */
const COPPER = 'C97A3A'
const INK = '1F1F1F'
const PAPER = 'FBFAF7'
const LABEL = '9A4E12'
const MUTED = '8A857A'

/** The deck as LaTeX: beamer, 16:9, Golaam's look, a title slide, a slide each with its label and points, the notes last. */
export function slidesLatex(slides: Slide[], fonts: Fonts): string {
  const fallback = fonts.fallback.length ? `\\directlua{luaotfload.add_fallback("golaam", {${fonts.fallback.map(f => `"${f}:mode=harf;"`).join(', ')}})}\n` : ''
  const feature = fonts.fallback.length ? '[RawFeature={fallback=golaam}]' : ''
  const [first, ...rest] = slides
  const noted = slides.map((s, i) => ({ n: i + 1, s })).filter(({ s }) => s.notes?.trim())
  const frames = [
    `\\golaamtitle{${esc(first?.kicker ?? first?.title ?? '')}}{${esc(first?.title ?? '')}}{${(first?.points ?? []).map(words).join(' \\\\ ')}}`,
    ...rest.map(s => `\\golaamkicker{${esc(s.kicker ?? '')}}\n\\begin{frame}{${esc(s.title)}}\n\\begin{itemize}\n${s.points.map(p => `\\item ${words(p)}`).join('\n')}\n\\end{itemize}\n\\end{frame}`),
    ...(noted.length
      // A handout: each slide's number and headline, then its notes, close together (found live: a list ran to five pages).
      ? [`\\golaamkicker{}\n\\begin{frame}[allowframebreaks,noframenumbering]{Speaker notes}\n\\small\n${noted.map(({ n, s }) => `{\\color{golaamlabel}\\bfseries ${n}}\\quad\\textbf{${esc(s.title)}}\\par ${words(s.notes!)}\\par\\smallskip`).join('\n')}\n\\end{frame}`]
      : []),
  ]
  return [
    // t: a slide's points start under its headline, not in its middle.
    '\\documentclass[aspectratio=169,t]{beamer}',
    '\\usepackage{fontspec}',
    '\\usepackage{xurl}',
    `${fallback}\\setsansfont{${fonts.sans}}${feature}`,
    `\\setmainfont{${fonts.main}}${feature}`,
    `\\definecolor{golaamcopper}{HTML}{${COPPER}}`,
    `\\definecolor{golaamink}{HTML}{${INK}}`,
    `\\definecolor{golaampaper}{HTML}{${PAPER}}`,
    `\\definecolor{golaamlabel}{HTML}{${LABEL}}`,
    `\\definecolor{golaammuted}{HTML}{${MUTED}}`,
    `\\title{${esc(first?.title ?? '')}}`,
    '\\setbeamertemplate{navigation symbols}{}',
    // A handout running onto a second page is not "Speaker notes II".
    '\\setbeamertemplate{frametitle continuation}{}',
    '\\setbeamersize{text margin left=1.2cm,text margin right=0.9cm}',
    '\\setbeamercolor{background canvas}{bg=golaampaper}',
    '\\setbeamercolor{normal text}{fg=golaamink}',
    '\\setbeamercolor{itemize item}{fg=golaamcopper}',
    '\\setbeamercolor{description item}{fg=golaamlabel}',
    '\\setbeamertemplate{itemize item}{\\raisebox{0.15ex}{\\small$\\bullet$}}',
    '\\setbeamertemplate{itemize/enumerate body begin}{\\large\\setlength{\\itemsep}{0.7em}}',
    // The band down the left, on every slide (a plain rule: drawn in one LaTeX pass).
    '\\setbeamertemplate{background}{{\\color{golaamcopper}\\rule{0.32cm}{\\paperheight}}}',
    // The slide's label (its kicker) over its headline.
    '\\newcommand{\\golaamkickertext}{}',
    '\\newcommand{\\golaamkicker}[1]{\\renewcommand{\\golaamkickertext}{#1}}',
    '\\setbeamertemplate{frametitle}{\\vspace*{0.9em}{\\color{golaamlabel}\\footnotesize\\bfseries\\addfontfeature{LetterSpace=10}\\MakeUppercase{\\golaamkickertext}\\par}\\vspace{0.25em}{\\color{golaamink}\\LARGE\\bfseries\\insertframetitle\\par}\\vspace{0.3em}}',
    // The total is the deck's (the handout page is not counted): one LaTeX pass knows no total.
    `\\setbeamertemplate{footline}{\\hspace*{1.2cm}{\\color{golaammuted}\\scriptsize\\insertshorttitle\\hfill\\insertframenumber\\,/\\,${slides.length}}\\hspace*{0.9cm}\\vspace*{0.5cm}}`,
    '\\newcommand{\\golaamtitle}[3]{\\begin{frame}[plain]\\vspace*{\\fill}{\\color{golaamlabel}\\small\\bfseries\\addfontfeature{LetterSpace=10}\\MakeUppercase{#1}\\par}\\vspace{0.7em}{\\color{golaamink}\\Huge\\bfseries #2\\par}\\vspace{0.9em}{\\large\\color{golaammuted} #3\\par}\\vspace*{\\fill}\\end{frame}}',
    '\\begin{document}',
    frames.join('\n\n'),
    '\\end{document}',
    '',
  ].join('\n')
}

/** The deck as a PDF, made and checked: every slide's title in it. */
export function makeSlidesPdf(slides: Slide[], dir: string, { fonts = fontsFor(), run, readPdf }: { fonts?: Fonts; run?: Run; readPdf?: ReadPdf } = {}): Promise<PdfMade> {
  return compileTex(slidesLatex(slides, fonts), dir, { run, readPdf, expect: slides.map(s => s.title) })
}

// ── PowerPoint ──

const xml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
const NS = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"'
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const rels = (list: [string, string, string][]) =>
  `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${list.map(([id, type, target]) => `<Relationship Id="${id}" Type="${type.startsWith('http') ? type : `${REL}/${type}`}" Target="${target}"/>`).join('')}</Relationships>`
const EMPTY_GROUP = '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>'
/** 16:9, in English Metric Units. */
const W = 12192000
const H = 6858000
const LEFT = 1097280
const fill = (hex: string) => `<a:solidFill><a:srgbClr val="${hex}"/></a:solidFill>`

type TextLook = { size: number; bold?: boolean; bullets?: boolean; colour?: string; caps?: boolean; spacing?: number; right?: boolean; anchor?: 'b' | 'ctr' }

/** A text box: where it is, and its paragraphs (each a run of one size and colour; bulleted, or right-aligned). */
function textBox(id: number, name: string, [x, y, cx, cy]: number[], paragraphs: string[], look: TextLook): string {
  const run = `sz="${look.size}"${look.bold ? ' b="1"' : ''}${look.caps ? ' cap="all"' : ''}${look.spacing ? ` spc="${look.spacing}"` : ''} dirty="0"`
  const ps = paragraphs
    .map(t => {
      const pPr = look.bullets
        ? `<a:pPr marL="342900" indent="-342900"><a:spcBef><a:spcPts val="900"/></a:spcBef><a:buClr><a:srgbClr val="${COPPER}"/></a:buClr><a:buChar char="•"/></a:pPr>`
        : look.right ? '<a:pPr algn="r"/>' : ''
      return `<a:p>${pPr}<a:r><a:rPr ${run}>${fill(look.colour ?? INK)}</a:rPr><a:t>${xml(t)}</a:t></a:r></a:p>`
    })
    .join('')
  return `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${name}"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="${x}" y="${y}"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr><p:txBody><a:bodyPr wrap="square"${look.anchor ? ` anchor="${look.anchor}"` : ''}><a:normAutofit/></a:bodyPr><a:lstStyle/>${ps || '<a:p><a:endParaRPr/></a:p>'}</p:txBody></p:sp>`
}

/** The band down the left (board "Make slides", S2a). */
const band = `<p:sp><p:nvSpPr><p:cNvPr id="10" name="Band"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${Math.round(W * 0.018)}" cy="${H}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom>${fill(COPPER)}<a:ln><a:noFill/></a:ln></p:spPr></p:sp>`

function slideXml(s: Slide, n: number, of: number, topic: string): string {
  const width = W - LEFT - 914400
  const kicker = textBox(2, 'Label', [LEFT, n === 1 ? 1828800 : 457200, width, 457200], [s.kicker ?? ''], { size: 1400, bold: true, colour: LABEL, caps: true, spacing: 300 })
  const boxes = n === 1
    ? kicker +
      textBox(3, 'Title', [LEFT, 2286000, width, 1554480], [s.title], { size: 4400, bold: true, anchor: 'b' }) +
      textBox(4, 'Subtitle', [LEFT, 3931920, width, 1371600], s.points, { size: 2000, colour: MUTED })
    : kicker +
      textBox(3, 'Title', [LEFT, 868680, width, 1005840], [s.title], { size: 3600, bold: true }) +
      textBox(4, 'Points', [LEFT, 2011680, width, H - 2834640], s.points, { size: 2200, bullets: true }) +
      textBox(5, 'Footer', [LEFT, H - 640080, width / 2, 365760], [topic], { size: 1100, colour: MUTED }) +
      textBox(6, 'Number', [LEFT + width / 2, H - 640080, width / 2, 365760], [`${n} / ${of}`], { size: 1100, colour: MUTED, right: true })
  return `${HEAD}<p:sld ${NS}><p:cSld><p:spTree>${EMPTY_GROUP}${band}${boxes}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`
}

/** A slide's speaker notes (board "Make slides", S3a): the notes page's text, on the notes master. */
function notesXml(text: string): string {
  return `${HEAD}<p:notes ${NS}><p:cSld><p:spTree>${EMPTY_GROUP}<p:sp><p:nvSpPr><p:cNvPr id="2" name="Notes"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="body" idx="1"/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr lang="en-US" dirty="0"/><a:t>${xml(text)}</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:notes>`
}

const CLR_MAP = '<p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>'

const THEME = (() => {
  const colour = (name: string, hex: string) => `<a:${name}><a:srgbClr val="${hex}"/></a:${name}>`
  const three = (x: string) => x + x + x
  const phFill = '<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>'
  return `${HEAD}<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="Golaam"><a:themeElements>` +
    `<a:clrScheme name="Golaam">${colour('dk1', INK)}${colour('lt1', PAPER)}${colour('dk2', '2B2B2B')}${colour('lt2', 'F2F0EA')}${colour('accent1', COPPER)}${colour('accent2', LABEL)}${colour('accent3', '3F9E6A')}${colour('accent4', 'C2544A')}${colour('accent5', '7A5EA8')}${colour('accent6', MUTED)}${colour('hlink', LABEL)}${colour('folHlink', '7A5EA8')}</a:clrScheme>` +
    `<a:fontScheme name="Golaam"><a:majorFont><a:latin typeface="Segoe UI"/><a:ea typeface=""/><a:cs typeface=""/></a:majorFont><a:minorFont><a:latin typeface="Segoe UI"/><a:ea typeface=""/><a:cs typeface=""/></a:minorFont></a:fontScheme>` +
    `<a:fmtScheme name="Golaam"><a:fillStyleLst>${three(phFill)}</a:fillStyleLst><a:lnStyleLst>${three(`<a:ln w="9525">${phFill}</a:ln>`)}</a:lnStyleLst><a:effectStyleLst>${three('<a:effectStyle><a:effectLst/></a:effectStyle>')}</a:effectStyleLst><a:bgFillStyleLst>${three(phFill)}</a:bgFillStyleLst></a:fmtScheme>` +
    '</a:themeElements></a:theme>'
})()

/** The deck as a .pptx: a master, a blank layout, a theme, a slide each, and a notes page where a slide has notes. */
export function makePptx(slides: Slide[]): Uint8Array {
  const topic = slides[0]?.title ?? ''
  const noted = slides.map((s, i) => (s.notes?.trim() ? i + 1 : 0)).filter(Boolean)
  const T = 'application/vnd.openxmlformats-officedocument.presentationml'
  const files: Record<string, string> = {
    '[Content_Types].xml': `${HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/ppt/presentation.xml" ContentType="${T}.presentation.main+xml"/><Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="${T}.slideMaster+xml"/><Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="${T}.slideLayout+xml"/><Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>${noted.length ? `<Override PartName="/ppt/notesMasters/notesMaster1.xml" ContentType="${T}.notesMaster+xml"/><Override PartName="/ppt/theme/theme2.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>` : ''}${slides.map((_, i) => `<Override PartName="/ppt/slides/slide${i + 1}.xml" ContentType="${T}.slide+xml"/>`).join('')}${noted.map(n => `<Override PartName="/ppt/notesSlides/notesSlide${n}.xml" ContentType="${T}.notesSlide+xml"/>`).join('')}<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>`,
    '_rels/.rels': rels([['rId1', 'officeDocument', 'ppt/presentation.xml'], ['rId2', 'http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties', 'docProps/core.xml']]),
    'docProps/core.xml': `${HEAD}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>${xml(topic)}</dc:title><dc:creator>Golaam</dc:creator></cp:coreProperties>`,
    'ppt/presentation.xml': `${HEAD}<p:presentation ${NS} saveSubsetFonts="1"><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst>${noted.length ? `<p:notesMasterIdLst><p:notesMasterId r:id="rId${slides.length + 3}"/></p:notesMasterIdLst>` : ''}<p:sldIdLst>${slides.map((_, i) => `<p:sldId id="${256 + i}" r:id="rId${i + 3}"/>`).join('')}</p:sldIdLst><p:sldSz cx="${W}" cy="${H}"/><p:notesSz cx="${H}" cy="9144000"/></p:presentation>`,
    'ppt/_rels/presentation.xml.rels': rels([
      ['rId1', 'slideMaster', 'slideMasters/slideMaster1.xml'],
      ['rId2', 'theme', 'theme/theme1.xml'],
      ...slides.map((_, i) => [`rId${i + 3}`, 'slide', `slides/slide${i + 1}.xml`] as [string, string, string]),
      ...(noted.length ? [[`rId${slides.length + 3}`, 'notesMaster', 'notesMasters/notesMaster1.xml'] as [string, string, string]] : []),
    ]),
    'ppt/slideMasters/slideMaster1.xml': `${HEAD}<p:sldMaster ${NS}><p:cSld><p:bg><p:bgPr>${fill(PAPER)}<a:effectLst/></p:bgPr></p:bg><p:spTree>${EMPTY_GROUP}</p:spTree></p:cSld>${CLR_MAP}<p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst></p:sldMaster>`,
    'ppt/slideMasters/_rels/slideMaster1.xml.rels': rels([['rId1', 'slideLayout', '../slideLayouts/slideLayout1.xml'], ['rId2', 'theme', '../theme/theme1.xml']]),
    'ppt/slideLayouts/slideLayout1.xml': `${HEAD}<p:sldLayout ${NS} type="blank" preserve="1"><p:cSld name="Blank"><p:spTree>${EMPTY_GROUP}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`,
    'ppt/slideLayouts/_rels/slideLayout1.xml.rels': rels([['rId1', 'slideMaster', '../slideMasters/slideMaster1.xml']]),
    'ppt/theme/theme1.xml': THEME,
  }
  if (noted.length) {
    files['ppt/notesMasters/notesMaster1.xml'] = `${HEAD}<p:notesMaster ${NS}><p:cSld><p:spTree>${EMPTY_GROUP}<p:sp><p:nvSpPr><p:cNvPr id="2" name="Notes"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="body" idx="1"/></p:nvPr></p:nvSpPr><p:spPr><a:xfrm><a:off x="685800" y="4343400"/><a:ext cx="5486400" cy="4114800"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr><p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:endParaRPr/></a:p></p:txBody></p:sp></p:spTree></p:cSld>${CLR_MAP}</p:notesMaster>`
    files['ppt/notesMasters/_rels/notesMaster1.xml.rels'] = rels([['rId1', 'theme', '../theme/theme2.xml']])
    files['ppt/theme/theme2.xml'] = THEME
  }
  slides.forEach((s, i) => {
    const n = i + 1
    files[`ppt/slides/slide${n}.xml`] = slideXml(s, n, slides.length, topic)
    files[`ppt/slides/_rels/slide${n}.xml.rels`] = rels([
      ['rId1', 'slideLayout', '../slideLayouts/slideLayout1.xml'],
      ...(s.notes?.trim() ? [['rId2', 'notesSlide', `../notesSlides/notesSlide${n}.xml`] as [string, string, string]] : []),
    ])
    if (s.notes?.trim()) {
      files[`ppt/notesSlides/notesSlide${n}.xml`] = notesXml(s.notes.trim())
      files[`ppt/notesSlides/_rels/notesSlide${n}.xml.rels`] = rels([['rId1', 'notesMaster', '../notesMasters/notesMaster1.xml'], ['rId2', 'slide', `../slides/slide${n}.xml`]])
    }
  })
  return zipSync(Object.fromEntries(Object.entries(files).map(([k, v]) => [k, strToU8(v)])))
}
