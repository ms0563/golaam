// ─────────────────────────────────────────────────────────────────────────────
// Application documents: a letter, a statement, a proposal, a CV (board "One
// look, one road", D1a)
// ─────────────────────────────────────────────────────────────────────────────
// The same road as Save as (pdf.ts compileTex, every script's fonts from
// looks.ts fontsFor), with a layout of its own for each kind of document, made
// to look like a professional made it (the bar: Job search's moderncv CV).
// Measured before (21 October): a letter printed through a report's look came
// out centred line by line; a CV got a contents list.
//
// What the writer gives: Markdown, after a short head of "key: value" lines
// between --- lines (a line starting with two spaces continues the one above):
//   kind: letter | statement | proposal | cv
//   name, contact (one line, parts split by " · "), date
//   letter     to (the addressee, a line each), subject, salutation, closing, signature
//   statement  title (e.g. "Statement of Purpose"), programme
//   proposal   title, programme, supervisor
//   cv         headline
// A CV's entries: "### What" then a line "when | where", then what to say.
// Nothing is decided by language: the words are the writer's, in any script.
// ─────────────────────────────────────────────────────────────────────────────
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
// @ts-ignore the page's own Markdown reading, plain JavaScript
import { documentBlocks, inlineSpans } from '../../../web-ui/public/markdown-blocks.mjs'
import { makeDocx } from './docx.ts'
import { esc, inline } from './latex.ts'
import { type Fonts, fontsFor, lookOf, REFERENCE_HEADINGS } from './looks.ts'
import { compileTex, type PdfMade } from './pdf.ts'

export const APPLICATION_KINDS = ['letter', 'statement', 'proposal', 'cv'] as const
export type ApplicationKind = (typeof APPLICATION_KINDS)[number]
export type Application = { kind: ApplicationKind; fields: Record<string, string>; body: string }

type Block =
  | { type: 'heading'; level: number; text: string }
  | { type: 'para'; lines: string[] }
  | { type: 'list'; ordered: boolean; items: string[] }
  | { type: 'quote'; text: string }
  | { type: 'hr' }
  | { type: 'table'; align: string[]; head: string[]; rows: string[][] }
  | { type: 'code'; lang: string; text: string }

/** The head and the body; null when the head names no kind of application document. */
export function parseApplication(markdown: string): Application | null {
  const m = /^﻿?---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(markdown)
  if (!m) return null
  const fields: Record<string, string> = {}
  let last = ''
  for (const line of m[1]!.split(/\r?\n/)) {
    const kv = /^([A-Za-z][\w-]*)\s*:\s?(.*)$/.exec(line)
    if (kv && !/^\s/.test(line)) {
      last = kv[1]!.toLowerCase()
      fields[last] = kv[2]!.trim()
    } else if (last && /^\s+\S/.test(line)) fields[last] = fields[last] ? `${fields[last]}\n${line.trim()}` : line.trim()
  }
  const kind = APPLICATION_KINDS.find(k => k === fields.kind?.toLowerCase())
  return kind ? { kind, fields, body: markdown.slice(m[0].length) } : null
}

/** A field's lines as LaTeX lines (styled words, one per line). */
const lines = (v: string | undefined) => (v ?? '').split('\n').map(s => s.trim()).filter(Boolean).map(inline)
/** A contact line: its parts, a quiet separator between them, each kept whole. */
const contact = (v: string | undefined) => (v ?? '').split(/\s+·\s+|\s*\|\s*/).map(s => s.trim()).filter(Boolean).map(p => `\\mbox{${inline(p)}}`).join('\\quad{\\color{rule}|}\\quad ')

function preamble(fonts: Fonts, { size = 11, margins = '2.3cm' }: { size?: number; margins?: string } = {}): string {
  const fallback = fonts.fallback.length ? `\\directlua{luaotfload.add_fallback("golaam", {${fonts.fallback.map(f => `"${f}:mode=harf;"`).join(', ')}})}\n` : ''
  const feature = fonts.fallback.length ? '[RawFeature={fallback=golaam}]' : ''
  return [
    `\\documentclass[${size}pt,a4paper]{article}`,
    '\\usepackage{fontspec}',
    `\\usepackage[a4paper,margin=${margins}]{geometry}`,
    '\\usepackage{xcolor}',
    '\\usepackage{tabularx}',
    '\\usepackage{array}',
    '\\usepackage{enumitem}',
    '\\usepackage[normalem]{ulem}',
    '\\usepackage{xurl}',
    '\\usepackage[hidelinks]{hyperref}',
    '\\usepackage{fancyhdr}',
    '\\usepackage{needspace}',
    `${fallback}\\setmainfont{${fonts.main}}${feature}`,
    `\\setsansfont{${fonts.sans}}${feature}`,
    `\\setmonofont{${fonts.mono}}${feature}`,
    // One quiet ink for headings and rules, a grey for what is said about them.
    '\\definecolor{ink}{HTML}{1F3A5F}',
    '\\definecolor{muted}{HTML}{5B6472}',
    '\\definecolor{rule}{HTML}{B8C0CC}',
    '\\setlength{\\parindent}{0pt}',
    '\\setlength{\\parskip}{0.55em}',
    '\\setlist{leftmargin=1.2em,itemsep=0.15em,topsep=0.25em,parsep=0pt}',
    '\\renewcommand{\\familydefault}{\\sfdefault}',
    '\\raggedright',
    '\\linespread{1.08}',
  ].join('\n')
}

/** Paragraphs, lists and quotes as they come; headings by the kind's own rule. */
function bodyLatex(blocks: Block[], heading: (b: Extract<Block, { type: 'heading' }>) => string): string {
  const out: string[] = []
  let references = false
  for (const b of blocks) {
    if (b.type === 'heading') {
      references = REFERENCE_HEADINGS.test(b.text.trim())
      out.push(heading(b))
    } else if (b.type === 'para') {
      const text = b.lines.map(inline).join(' ')
      out.push(references ? `{\\hangindent=1.5em\\hangafter=1 ${text}\\par}` : `${text}\\par`)
    } else if (b.type === 'list') {
      const env = b.ordered ? 'enumerate' : 'itemize'
      out.push(`\\begin{${env}}\n${b.items.map(i => `\\item ${inline(i)}`).join('\n')}\n\\end{${env}}`)
    } else if (b.type === 'quote') out.push(`\\begin{quote}\n${inline(b.text)}\n\\end{quote}`)
    else if (b.type === 'hr') out.push('{\\color{rule}\\rule{\\linewidth}{0.4pt}}\\par')
    else if (b.type === 'table') {
      const row = (cells: string[], head = false) => `${cells.map(c => (head ? `\\textbf{${inline(c)}}` : inline(c))).join(' & ')} \\\\`
      out.push([`\\begin{tabularx}{\\linewidth}{${b.head.map(() => 'X').join('')}}`, row(b.head, true), '\\hline', ...b.rows.map(r => row(r)), '\\end{tabularx}\\par'].join('\n'))
    } else if (b.type === 'code') out.push(`\\begin{verbatim}\n${b.text.replace(/\\end\{verbatim\}/g, '\\end {verbatim}')}\n\\end{verbatim}`)
  }
  return out.join('\n\n')
}

/** The name as a letterhead: large, in the ink; the contact line under it; a rule. */
function letterhead(f: Record<string, string>, { sub = '' }: { sub?: string } = {}): string {
  return [
    `{\\fontsize{24}{28}\\selectfont\\bfseries\\color{ink} ${esc(f.name ?? '')}\\par}`,
    sub ? `\\vspace{1pt}{\\large\\color{muted} ${inline(sub)}\\par}` : '',
    f.contact ? `\\vspace{3pt}{\\small\\color{muted} ${contact(f.contact)}\\par}` : '',
    '\\vspace{6pt}{\\color{ink}\\rule{\\linewidth}{1.1pt}}\\par',
  ].filter(Boolean).join('\n')
}

/** A footer's title: before its colon, at most 60 characters (a long one ran into the page number). */
const shortTitle = (s: string) => {
  const head = s.split(':')[0]!.trim()
  return head.length <= 60 ? head : `${head.slice(0, 57).replace(/\s+\S*$/, '')}…`
}

/** A quiet footer: the name, what this is, the page. */
function footer(f: Record<string, string>, what: string): string {
  what = shortTitle(what)
  return [
    '\\pagestyle{fancy}\\fancyhf{}\\renewcommand{\\headrulewidth}{0pt}',
    `\\fancyfoot[L]{\\footnotesize\\color{muted} ${esc(f.name ?? '')}${what ? ` \\,·\\, ${inline(what)}` : ''}}`,
    '\\fancyfoot[R]{\\footnotesize\\color{muted} \\thepage}',
  ].join('\n')
}

function letter(a: Application, fonts: Fonts): string {
  const f = a.fields
  const blocks = documentBlocks(a.body) as Block[]
  const salutation = f.salutation ? `${inline(f.salutation)}\\par\n` : ''
  return `${preamble(fonts, { margins: '2.4cm' })}
\\pagestyle{empty}
\\begin{document}
${letterhead(f)}
\\vspace{14pt}
${f.date ? `{\\color{muted} ${inline(f.date)}}\\par\\vspace{8pt}` : ''}
${f.to ? `${lines(f.to).join('\\\\\n')}\\par\\vspace{10pt}` : ''}
${f.subject ? `{\\bfseries\\color{ink} ${inline(f.subject)}}\\par\\vspace{6pt}` : ''}
${salutation}${bodyLatex(blocks, b => `{\\bfseries ${inline(b.text)}}\\par`)}
\\vspace{8pt}
${inline(f.closing || 'Yours sincerely,')}\\par
\\vspace{22pt}
{\\bfseries ${esc(f.signature || f.name || '')}}\\par
\\end{document}
`
}

function statement(a: Application, fonts: Fonts): string {
  const f = a.fields
  const blocks = documentBlocks(a.body) as Block[]
  return `${preamble(fonts, { margins: '2.5cm' })}
\\setlength{\\parskip}{0.7em}
\\linespread{1.15}
${footer(f, f.title || '')}
\\begin{document}
\\thispagestyle{fancy}
{\\small\\color{muted}\\MakeUppercase{${esc(f.title || '')}}\\par}
\\vspace{4pt}
${f.programme ? `{\\fontsize{17}{21}\\selectfont\\bfseries\\color{ink} ${inline(f.programme)}\\par}\\vspace{4pt}` : ''}
{\\normalsize\\bfseries ${esc(f.name ?? '')}}${f.contact ? ` \\quad{\\small\\color{muted} ${contact(f.contact)}}` : ''}\\par
\\vspace{4pt}{\\color{rule}\\rule{\\linewidth}{0.6pt}}\\par
\\vspace{6pt}
${bodyLatex(blocks, b => `\\vspace{4pt}{\\bfseries\\color{ink} ${inline(b.text)}}\\par`)}
\\end{document}
`
}

function proposal(a: Application, fonts: Fonts): string {
  const f = a.fields
  const blocks = documentBlocks(a.body) as Block[]
  let n = 0
  let sub = 0
  return `${preamble(fonts, { margins: '2.5cm' })}
\\linespread{1.15}
\\setlength{\\parskip}{0.6em}
${footer(f, f.title || '')}
\\begin{document}
\\thispagestyle{fancy}
{\\small\\color{muted} RESEARCH PROPOSAL${f.programme ? ` \\,·\\, ${inline(f.programme)}` : ''}\\par}
\\vspace{6pt}
{\\fontsize{19}{24}\\selectfont\\bfseries\\color{ink} ${inline(f.title || '')}\\par}
\\vspace{8pt}
{\\bfseries ${esc(f.name ?? '')}}${f.supervisor ? `\\par{\\color{muted} ${inline(f.supervisor)}}` : ''}${f.contact ? `\\par{\\small\\color{muted} ${contact(f.contact)}}` : ''}${f.date ? `\\par{\\small\\color{muted} ${inline(f.date)}}` : ''}\\par
\\vspace{6pt}{\\color{ink}\\rule{\\linewidth}{1pt}}\\par
\\vspace{4pt}
${bodyLatex(blocks, b => {
  if (b.level <= 2) {
    const unnumbered = REFERENCE_HEADINGS.test(b.text.trim()) || /^abstract$/i.test(b.text.trim())
    if (!unnumbered) n++
    sub = 0
    return `\\needspace{5\\baselineskip}\\vspace{8pt}{\\large\\bfseries\\color{ink} ${unnumbered ? '' : `${n}\\quad `}${inline(b.text)}\\par}\\nopagebreak\\vspace{2pt}`
  }
  sub++
  return `\\needspace{3\\baselineskip}\\vspace{4pt}{\\bfseries ${n}.${sub}\\quad ${inline(b.text)}\\par}\\nopagebreak`
})}
\\end{document}
`
}

/** A CV entry's "when | where" line, then what is said: dates in the left column, the rest beside them. */
function cv(a: Application, fonts: Fonts): string {
  const f = a.fields
  const blocks = documentBlocks(a.body) as Block[]
  const out: string[] = []
  const LEFT = '2.9cm'
  // The left column's grey on its words (\textcolor), not on the cell: a colour set first in a cell
  // dropped its line below the right column's first (seen in the samples).
  const row = (left: string, right: string) => `\\noindent\\begin{tabularx}{\\linewidth}{@{}>{\\raggedleft\\arraybackslash\\small}p{${LEFT}}@{\\hspace{10pt}}>{\\raggedright\\arraybackslash}X@{}}\n${left ? `\\textcolor{muted}{${left}}` : ''} & ${right}\\\\\n\\end{tabularx}\\par\\vspace{3pt}`
  let i = 0
  while (i < blocks.length) {
    const b = blocks[i]!
    if (b.type === 'heading' && b.level <= 2) {
      out.push(`\\needspace{6\\baselineskip}\\vspace{10pt}{\\large\\bfseries\\color{ink} ${inline(b.text)}\\par}\\nopagebreak\\vspace{1pt}{\\color{rule}\\rule{\\linewidth}{0.5pt}}\\par\\nopagebreak\\vspace{4pt}`)
      i++
      continue
    }
    if (b.type === 'heading') {
      // An entry: its title; then "when | where"; then its words and points.
      const title = inline(b.text)
      let when = ''
      let where = ''
      const said: string[] = []
      i++
      const meta = blocks[i]
      if (meta?.type === 'para') {
        const [first, ...rest] = meta.lines
        const parts = (first ?? '').split(/\s*\|\s*/)
        if (parts.length >= 2) {
          when = inline(parts[0]!)
          where = inline(parts.slice(1).join(' | '))
          if (rest.length) said.push(`${rest.map(inline).join(' ')}\\par`)
          i++
        }
      }
      while (i < blocks.length && !(blocks[i]!.type === 'heading')) {
        const x = blocks[i]!
        if (x.type === 'para') said.push(`${x.lines.map(inline).join(' ')}\\par`)
        else if (x.type === 'list') said.push(`\\begin{itemize}[leftmargin=1em]\n${x.items.map(t => `\\item ${inline(t)}`).join('\n')}\n\\end{itemize}`)
        i++
      }
      out.push(row(when, `{\\bfseries ${title}\\par}${where ? `\\vspace{1pt}{\\itshape\\color{muted} ${where}\\par}` : ''}${said.length ? `\\vspace{2pt}{\\small ${said.join('\n')}}` : ''}`))
      continue
    }
    if (b.type === 'list') {
      // "**Label:** what": the label in the left column (skills, languages); else a plain list.
      const labelled = b.items.map(t => /^\*\*([^*]+?):?\*\*:?\s*(.+)$/.exec(t))
      if (labelled.every(Boolean)) for (const m of labelled) out.push(row(esc(m![1]!.replace(/:$/, '')), inline(m![2]!)))
      else out.push(`\\begin{itemize}\n${b.items.map(t => `\\item ${inline(t)}`).join('\n')}\n\\end{itemize}`)
      i++
      continue
    }
    out.push(bodyLatex([b], h => inline(h.text)))
    i++
  }
  return `${preamble(fonts, { size: 10, margins: '1.9cm' })}
\\setlength{\\parskip}{0.2em}
${footer(f, '')}
\\fancyfoot[L]{}
\\begin{document}
\\thispagestyle{empty}
${letterhead(f, { sub: f.headline || '' })}
${out.join('\n')}
\\end{document}
`
}

/** The whole document as LaTeX, laid out as its kind is. */
export function applicationLatex(a: Application, fonts: Fonts): string {
  return { letter, statement, proposal, cv }[a.kind](a, fonts)
}

/**
 * The body counted as limits are given: words as a word processor counts them (between spaces, each with a
 * letter or a digit: "R&D" is one), and characters without spaces (how a limit is given where words have no
 * spaces between them). Both, always: never by language.
 */
export function bodyCount(markdown: string): { words: number; characters: number } {
  const text = (documentBlocks(markdown) as Block[])
    .flatMap(b => (b.type === 'para' ? b.lines : b.type === 'list' ? b.items : b.type === 'heading' || b.type === 'quote' ? [b.text] : []))
    .map(line => (inlineSpans(line) as { text: string }[]).map(s => s.text).join(''))
    .join('\n')
  return { words: text.split(/\s+/).filter(w => /[\p{L}\p{N}]/u.test(w)).length, characters: text.replace(/\s+/g, '').length }
}

/** The same document as Markdown for the Word writer (docx.ts): its head as the opening lines, then the body. */
function wordMarkdown(a: Application): string {
  const f = a.fields
  const head: string[] = []
  if (a.kind === 'letter' || a.kind === 'cv') {
    head.push(`# ${f.name ?? ''}`)
    if (f.headline) head.push(f.headline)
    if (f.contact) head.push(f.contact)
    if (a.kind === 'letter') {
      if (f.date) head.push(f.date)
      if (f.to) head.push(f.to.split('\n').join('  \n'))
      if (f.subject) head.push(`**${f.subject}**`)
      if (f.salutation) head.push(f.salutation)
    }
  } else {
    head.push(`# ${a.kind === 'statement' ? f.programme || f.title || '' : f.title || ''}`)
    head.push([a.kind === 'statement' ? f.title : f.programme, f.name, f.supervisor, f.contact, f.date].filter(Boolean).join(' · '))
  }
  const tail = a.kind === 'letter' ? [f.closing || 'Yours sincerely,', `**${f.signature || f.name || ''}**`] : []
  return [...head, a.body.trim(), ...tail].filter(Boolean).join('\n\n')
}

export type ApplicationMade =
  | { ok: true; files: string[]; pages?: number; words: number; characters: number; missingChars: string[] }
  | { ok: false; error: string; needsLatex?: true }

/**
 * A document's Markdown made into <name>.pdf (and <name>.docx), beside it, as its kind is laid out: compiled
 * and read back as Save as does (pdf.ts), its pages, its words and any character no font had, said.
 */
export async function makeApplication(
  file: string,
  { as = ['pdf'] as ('pdf' | 'docx')[], compile = (tex: string, dir: string) => compileTex(tex, dir, {}) as Promise<PdfMade>, fonts = fontsFor() }: { as?: ('pdf' | 'docx')[]; compile?: (tex: string, dir: string) => Promise<PdfMade>; fonts?: Fonts } = {},
): Promise<ApplicationMade> {
  if (!existsSync(file)) return { ok: false, error: `There is no file at ${file}.` }
  const a = parseApplication(readFileSync(file, 'utf8'))
  if (!a) return { ok: false, error: 'Not an application document: it starts with a head between --- lines that names it (kind: letter, statement, proposal or cv), then its words.' }
  const dir = dirname(file)
  const name = basename(file).replace(/\.(md|markdown|txt)$/i, '')
  const files: string[] = []
  let pages: number | undefined
  let missingChars: string[] = []
  if (as.includes('pdf')) {
    const build = join(dir, '.golaam-build', name)
    mkdirSync(build, { recursive: true })
    try {
      const made = await compile(applicationLatex(a, fonts), build)
      // Narrowed by its error (this project's TypeScript is not strict, so ok alone does not narrow).
      if ('error' in made) return { ok: false, error: made.error, ...(made.needsLatex ? { needsLatex: true as const } : {}) }
      copyFileSync(made.file, join(dir, `${name}.pdf`))
      files.push(join(dir, `${name}.pdf`))
      pages = made.pages
      missingChars = made.missingChars
    } finally {
      rmSync(join(dir, '.golaam-build'), { recursive: true, force: true })
    }
  }
  if (as.includes('docx')) {
    writeFileSync(join(dir, `${name}.docx`), makeDocx(wordMarkdown(a), lookOf('clean')))
    files.push(join(dir, `${name}.docx`))
  }
  return { ok: true, files, ...(pages === undefined ? {} : { pages }), ...bodyCount(a.body), missingChars }
}
