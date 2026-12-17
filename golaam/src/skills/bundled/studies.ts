// ─────────────────────────────────────────────────────────────────────────────
// The study side's own command, /prepare (board "Prepare", 4: writing)
// ─────────────────────────────────────────────────────────────────────────────
// An application document for studies (a statement of purpose, a motivation
// letter, a research proposal, an academic CV, a personal statement), written
// the way Job search's /apply writes a CV and cover letter: requirements from
// the option's own pages, a drafter, an independent reviewer, the PDF compiled
// and looked at, every fact checked against the person's own profile
// (golaam/skills/prepare/SKILL.md). It works in Job search's workspace, read
// only for Job search's files (its profile, master CV and LaTeX templates are
// sources and templates here; nothing of Job search's is written), and writes
// in the study side's own folder: <workspace>/studies/documents/<option>/.
// ─────────────────────────────────────────────────────────────────────────────
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { ensureJobSearchWorkspace, getJobSearchDir, JOB_SEARCH_OUTPUT_RULES, renderJobSearchPaths } from './jobSearch.ts'

export const STUDIES_COMMAND_NAMES = ['prepare']

/** The documents /prepare writes, by the file name each gets in its option's folder. */
export const DOCUMENT_KINDS = [
  { file: 'statement-of-purpose', words: 'statement of purpose' },
  { file: 'motivation-letter', words: 'motivation letter' },
  { file: 'research-proposal', words: 'research proposal' },
  { file: 'academic-cv', words: 'academic CV' },
  { file: 'personal-statement', words: 'personal statement' },
] as const
export type DocumentKind = (typeof DOCUMENT_KINDS)[number]['file']

export function isStudiesCommand(name: string): boolean {
  return STUDIES_COMMAND_NAMES.includes(name)
}

/** One option's documents folder: its name in any script, made safe for a folder (letters and digits kept). */
export function documentsFolder(jobSearchDir: string, option: string): string {
  const slug = option.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 80) || 'option'
  return join(jobSearchDir, 'studies', 'documents', slug)
}

/** One option's documents, for its checklist: its folder, and each kind drafted once /prepare's PDF is there (SKILL.md Step 5). */
export function documentsOf(jobSearchDir: string, option: string): { folder: string; kinds: { file: DocumentKind; words: string; drafted: boolean }[] } {
  const folder = documentsFolder(jobSearchDir, option)
  return { folder, kinds: DOCUMENT_KINDS.map(k => ({ file: k.file, words: k.words, drafted: existsSync(join(folder, `${k.file}.pdf`)) })) }
}

/** /prepare's text as the model reads it: the workspace seeded, its folders filled in, the output rules first. */
export async function studiesPrompt(text: string, dir = getJobSearchDir()): Promise<string> {
  try {
    await ensureJobSearchWorkspace(dir)
  } catch (error) {
    return `Could not prepare the workspace at ${dir}.\n${error instanceof Error ? error.message : String(error)}`
  }
  return `${JOB_SEARCH_OUTPUT_RULES}\n\n${renderJobSearchPaths(text.split('{{STUDIES_DIR}}').join(join(dir, 'studies')), dir)}`
}
