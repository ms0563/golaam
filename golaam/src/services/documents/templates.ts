// ─────────────────────────────────────────────────────────────────────────────
// Your own look: a research template added with /add-template (board "Save as PDF, Word or Markdown", L1a)
// ─────────────────────────────────────────────────────────────────────────────
// /add-template (skills/add-template) stores CV and cover-letter templates in
// the job-search workspace's templates/; a research one goes beside them in
// templates/research/<name>/: TEMPLATE.md (Type: Research, Format, Engine),
// template.docx (the Word look: the file itself is the base, docx.ts) and/or
// template.tex (the PDF look: marked once by /add-template where the title
// and the text go, %%GOLAAM-TITLE%% and %%GOLAAM-BODY%%; filled here).
// ─────────────────────────────────────────────────────────────────────────────
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { getJobSearchDir } from '../../skills/bundled/jobSearch.ts'
import { esc, latexParts } from './latex.ts'
import { type Look, lookOf } from './looks.ts'

/** Where /add-template keeps every template (CV, cover letter, research). */
export const templatesDir = () => join(getJobSearchDir(), 'templates')

/** The person's research templates, as looks: "<name> (yours)". */
export function ownLooks(root = templatesDir()): Look[] {
  const dir = join(root, 'research')
  if (!existsSync(dir)) return []
  return readdirSync(dir, { withFileTypes: true })
    .filter(d => d.isDirectory() && /^[a-z0-9-]{1,36}$/.test(d.name) && existsSync(join(dir, d.name, 'TEMPLATE.md')))
    .map(d => {
      const where = join(dir, d.name)
      const manifest = readFileSync(join(where, 'TEMPLATE.md'), 'utf8')
      const engine = manifest.match(/\*\*Engine:\*\*\s*(lualatex|xelatex|pdflatex)/i)?.[1]?.toLowerCase() ?? 'lualatex'
      return { d, where, manifest, engine }
    })
    .filter(t => /\*\*Type:\*\*\s*Research/i.test(t.manifest))
    .sort((a, b) => a.d.name.localeCompare(b.d.name))
    .map(({ d, where, engine }) => ({
      ...lookOf('academic'),
      id: `own-${d.name}`,
      name: `${d.name} (yours)`,
      own: {
        dir: where,
        engine,
        ...(existsSync(join(where, 'template.tex')) ? { tex: join(where, 'template.tex') } : {}),
        ...(existsSync(join(where, 'template.docx')) ? { docx: join(where, 'template.docx') } : {}),
      },
    }))
}

/** A look by its id: a built-in one, or one of the person's own. */
export function findLook(id: string | undefined, root = templatesDir()): Look {
  return ownLooks(root).find(l => l.id === id) ?? lookOf(id)
}

/**
 * Golaam's text in the person's LaTeX template: the title and the text where
 * /add-template marked them; the packages Golaam's text uses, loaded before
 * \begin{document} only where the template has not loaded them itself.
 */
export function fillLatex(template: string, markdown: string): string {
  // The template's own look decides everything: Golaam's text plain, no abstract box, nothing centred.
  const { title, body } = latexParts(markdown, { ...lookOf('clean'), contents: false })
  const needs = [
    '\\makeatletter',
    '\\@ifpackageloaded{tabularx}{}{\\usepackage{tabularx}}',
    '\\@ifpackageloaded{ulem}{}{\\usepackage[normalem]{ulem}}',
    '\\@ifpackageloaded{xurl}{}{\\usepackage{xurl}}',
    '\\@ifpackageloaded{hyperref}{}{\\usepackage[hidelinks]{hyperref}}',
    '\\makeatother',
  ].join('\n')
  return template
    .replace('\\begin{document}', () => `${needs}\n\\begin{document}`)
    .split('%%GOLAAM-TITLE%%')
    .join(esc(title))
    .split('%%GOLAAM-BODY%%')
    .join(body)
}
