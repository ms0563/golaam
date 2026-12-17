// ─────────────────────────────────────────────────────────────────────────────
// A report as LaTeX (board "Save as PDF, Word or Markdown")
// ─────────────────────────────────────────────────────────────────────────────
// Read with the page's own Markdown reading (markdown-blocks.mjs), so the PDF
// says what the page shows. Headings as written (a paper's own numbers kept),
// every LaTeX special character written as itself, compiled with lualatex
// (pdf.ts), the typesetter the Job Search's CVs use.
// ─────────────────────────────────────────────────────────────────────────────
// @ts-ignore the page's own Markdown reading, plain JavaScript
import { documentBlocks, inlineSpans } from '../../../web-ui/public/markdown-blocks.mjs'
import { type Fonts, type Look, REFERENCE_HEADINGS } from './looks.ts'

type Span = { text: string; bold?: boolean; italic?: boolean; strike?: boolean; code?: boolean; href?: string }
type Block =
  | { type: 'heading'; level: number; text: string }
  | { type: 'para'; lines: string[] }
  | { type: 'list'; ordered: boolean; items: string[] }
  | { type: 'quote'; text: string }
  | { type: 'hr' }
  | { type: 'table'; align: string[]; head: string[]; rows: string[][] }
  | { type: 'code'; lang: string; text: string }

const SPECIAL: Record<string, string> = { '\\': '\\textbackslash{}', '{': '\\{', '}': '\\}', $: '\\$', '&': '\\&', '#': '\\#', '^': '\\textasciicircum{}', _: '\\_', '%': '\\%', '~': '\\textasciitilde{}' }
/** Text as itself: every character LaTeX would take as a command, escaped. */
export const esc = (s: string) => s.replace(/[\\{}$&#^_%~]/g, c => SPECIAL[c]!)
/** An address inside \url or \href: only what those commands still read. */
const escUrl = (s: string) => s.replace(/[%#\\{}]/g, c => `\\${c === '\\' ? '/' : c}`)
const URL = /(https?:\/\/[^\s<>()]+[^\s<>().,;:!?'"\]])/

/** Plain words, with any bare web address breakable at any character (xurl). */
export function words(text: string): string {
  return text.split(URL).map((part, k) => (k % 2 ? `\\url{${escUrl(part)}}` : esc(part))).join('')
}

/** One line's words, styled. */
export function inline(text: string): string {
  return (inlineSpans(text) as Span[])
    .map(s => {
      let out = s.code ? `\\texttt{${esc(s.text)}}` : s.href ? esc(s.text) : words(s.text)
      if (s.bold) out = `\\textbf{${out}}`
      if (s.italic) out = `\\emph{${out}}`
      if (s.strike) out = `\\sout{${out}}`
      if (s.href) out = `\\href{${escUrl(s.href)}}{${out}}`
      return out
    })
    .join('')
}
/** A heading's words for the contents list: plain, nothing fragile. */
const plain = (text: string) => esc((inlineSpans(text) as Span[]).map(s => s.text).join(''))

function preamble(look: Look, fonts: Fonts, title: string, date: string): string {
  const fallback = fonts.fallback.length ? `\\directlua{luaotfload.add_fallback("golaam", {${fonts.fallback.map(f => `"${f}:mode=harf;"`).join(', ')}})}\n` : ''
  const feature = fonts.fallback.length ? '[RawFeature={fallback=golaam}]' : ''
  return [
    `\\documentclass[${look.size}pt,a4paper]{article}`,
    '\\usepackage{fontspec}',
    '\\usepackage[margin=2.5cm]{geometry}',
    '\\usepackage{tabularx}',
    '\\usepackage[normalem]{ulem}',
    '\\usepackage{setspace}',
    '\\usepackage{xurl}',
    '\\usepackage[hidelinks]{hyperref}',
    `${fallback}\\setmainfont{${fonts.main}}${feature}`,
    `\\setsansfont{${fonts.sans}}${feature}`,
    `\\setmonofont{${fonts.mono}}${feature}`,
    ...(look.family === 'sans' ? ['\\renewcommand{\\familydefault}{\\sfdefault}', '\\setlength{\\parskip}{0.6em}', '\\setlength{\\parindent}{0pt}'] : []),
    ...(look.spacing === 1.5 ? ['\\onehalfspacing'] : []),
    `\\title{${esc(title)}}`,
    '\\author{}',
    // A date only on a thesis's title page (as the board draws them).
    `\\date{${look.titlePage ? esc(date) : ''}}`,
  ].join('\n')
}

/** The opening: a title page (a thesis), or the title at the top; then the contents list where the look has one. */
function opening(look: Look, title: string, date: string): string {
  const parts: string[] = []
  if (look.titlePage) parts.push(`\\begin{titlepage}\n\\centering\n\\vspace*{5cm}\n{\\Huge ${esc(title)}\\par}\n\\vspace{1.5cm}\n{\\large ${esc(date)}\\par}\n\\end{titlepage}`)
  else if (title) parts.push('\\maketitle')
  if (look.contents) parts.push(`\\tableofcontents${look.titlePage ? '\n\\clearpage' : '\n\\bigskip'}`)
  return parts.join('\n')
}

function table(b: Extract<Block, { type: 'table' }>): string {
  const row = (cells: string[], head = false) => `${cells.map(c => (head ? `\\textbf{${inline(c)}}` : inline(c))).join(' & ')} \\\\`
  return [`\\noindent\\begin{tabularx}{\\linewidth}{${b.head.map(() => 'X').join('')}}`, '\\hline', row(b.head, true), '\\hline', ...b.rows.map(r => row(r)), '\\hline', '\\end{tabularx}'].join('\n')
}

/** The whole report as a LaTeX document, in the look given. */
export function toLatex(markdown: string, look: Look, { fonts, date = '' }: { fonts: Fonts; date?: string }): string {
  const { title, body } = latexParts(markdown, look)
  return `${preamble(look, fonts, title, date)}\n\\begin{document}\n${opening(look, title, date)}\n\n${body}\n\\end{document}\n`
}

/** The title, and everything after it as LaTeX (a template of the person's own takes these: templates.ts). */
export function latexParts(markdown: string, look: Look): { title: string; body: string } {
  const blocks = documentBlocks(markdown) as Block[]
  const first = blocks[0]
  const title = first?.type === 'heading' && first.level === 1 ? first.text : ''
  const body: string[] = []
  let references = false
  let seenHeading = false
  // A paper's abstract, its paragraphs gathered and set as one.
  let abstract: string[] | null = null
  const close = () => {
    if (abstract) body.push(`\\begin{abstract}\n${abstract.join('\n\n')}\n\\end{abstract}`)
    abstract = null
  }
  for (const b of title ? blocks.slice(1) : blocks) {
    if (b.type === 'heading') {
      close()
      seenHeading = true
      references = REFERENCE_HEADINGS.test(b.text.trim())
      // A paper's Abstract (its own heading) as an abstract, where the look is a paper's.
      if (b.level === 2 && b.text.trim() === 'Abstract' && look.family === 'serif') {
        abstract = []
        continue
      }
      const kind = b.level <= 2 ? 'section' : b.level === 3 ? 'subsection' : 'subsubsection'
      body.push(`${kind === 'section' && look.newPageEachSection ? '\\clearpage\n' : ''}\\${kind}*{${inline(b.text)}}\n\\addcontentsline{toc}{${kind}}{${plain(b.text)}}`)
      continue
    }
    if (b.type === 'para') {
      const text = b.lines.map(inline).join(' \\\\\n')
      // Before the first section: the lines that say what it is, centred under the title in a paper's look.
      if (!seenHeading && title && look.family === 'serif') body.push(`\\begin{center}\n\\small ${text}\n\\end{center}`)
      else if (abstract) abstract.push(text)
      else body.push(references ? `\\noindent\\hangindent=1.5em\\hangafter=1 ${text}\\par` : `${text}\n`)
      continue
    }
    close()
    if (b.type === 'list') {
      const env = b.ordered ? 'enumerate' : 'itemize'
      body.push(`\\begin{${env}}\n${b.items.map(i => `\\item ${inline(i)}`).join('\n')}\n\\end{${env}}`)
    } else if (b.type === 'quote') body.push(`\\begin{quote}\n${inline(b.text)}\n\\end{quote}`)
    else if (b.type === 'hr') body.push('\\noindent\\rule{\\linewidth}{0.4pt}')
    else if (b.type === 'table') body.push(table(b))
    else if (b.type === 'code') body.push(`\\begin{verbatim}\n${b.text.replace(/\\end\{verbatim\}/g, '\\end {verbatim}')}\n\\end{verbatim}`)
  }
  close()
  return { title, body: body.join('\n\n') }
}
