// ─────────────────────────────────────────────────────────────────────────────
// Job search's workspace, and what its commands are given when they run
// ─────────────────────────────────────────────────────────────────────────────
// The old Golaam's jobSearch.ts (its own work), without its registration (the
// old program's skill framework): in golaam-next the commands are OpenCode
// skills (golaam/skills/<name>), and golaam/plugins/skills.mjs calls
// jobSearchPrompt() when one runs.
//
// Job-search workflow, ported from https://github.com/MadsLorentzen/ai-job-search
// (MIT — see jobSearch/ATTRIBUTION.md): /setup, /scrape, /rank, /apply,
// /interview and the rest.
//
// The upstream project is a *workspace* you fork: its prompts reference paths
// like `documents/` relative to the repo root. Every such path was rewritten to
// a {{JOBSEARCH_DIR}} placeholder, substituted with a directory in the user's
// own golaam-next home. User data (CVs, cover letters, the tracker, the
// populated profile) lives there and never in this repo — otherwise
// publishing golaam-next would publish whoever's CV was last generated.
// ─────────────────────────────────────────────────────────────────────────────
import { access, mkdir, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { getConfigHomeDir } from '../../../engines/home.ts'
import { JOB_SEARCH_COMMAND_NAMES, JOB_SEARCH_EXTRA_FILES, JOB_SEARCH_PORTALS, JOB_SEARCH_PROFILE_TEMPLATES } from './jobSearchContent.ts'

const PLACEHOLDER = '{{JOBSEARCH_DIR}}'

/**
 * Prepended to every job-search prompt.
 *
 * The upstream prompts say things like "Print:" followed by a fenced block.
 * Stronger models render that in the reply; weaker ones read "print" as "create
 * a file" and call Write (observed on nemotron-3-super-120b, which wrote the
 * /setup welcome text to setup_message.txt in the user's current directory).
 * Stated once here so prompts edited later inherit it. The carve-out matters:
 * these commands legitimately write CVs, cover letters, the tracker and the
 * profile.
 */
export const JOB_SEARCH_OUTPUT_RULES = `<output-rules>
Anything this command tells you to "print", "show", "present", "output" or
"display" belongs in your reply to the user as ordinary chat text. Never create
a file for it, and never call Write or Edit to show something to the user.
Write and Edit are only for the durable artifacts this command names explicitly
— CV and cover letter .tex files, the profile files under profile/, the
job tracker CSV, scraper state, generated reports. If a file path is not named
in the steps below, do not create one.
</output-rules>

<persistence-rules>
When a step says to save, store or update a file, perform that write with a real
Write or Edit call at that step, before continuing. Then re-read the file and
check the result is actually there.

What you print is not what persists. A run that displays perfect results over
unwritten state has failed, because the next command reads the file, not the
transcript — and the expensive work has to be redone.

Never report a command as complete, and never suggest the next command, on the
strength of output you printed. Confirm the file first. If a write did not
land, say so plainly, write it, and re-check.
</persistence-rules>`

// Created up front so the prompts can Glob/Read them without a "no such
// directory" detour on a first run.
const WORKSPACE_SUBDIRS = [
  'documents/cv',
  'documents/linkedin',
  'documents/diplomas',
  'documents/references',
  'documents/applications',
  'cv',
  'cover_letters',
  'templates',
  'job_scraper',
  'gmail_sync',
  'upskill',
  'portals',
  'profile',
]

/** Per-user job-search workspace: golaam-next's home (GOLAAM_CONFIG_DIR, else ~/.golaam-next). */
export function getJobSearchDir(): string {
  return join(getConfigHomeDir(), 'job-search')
}

/**
 * Forward slashes throughout: the prompts embed these paths in Glob patterns and
 * shell commands, where a Windows backslash would read as an escape character.
 */
export function renderJobSearchPaths(markdown: string, dir: string): string {
  return markdown.split(PLACEHOLDER).join(dir.split('\\').join('/'))
}

const absent = async (path: string) => access(path).then(() => false, () => true)

/**
 * Seed the workspace and return its path. Nothing here is ever overwritten:
 * after /setup the profile files hold the user's real career data, a helper
 * the user edited keeps their version, and a portal (seeded whole, once) keeps
 * the user's edits, an `enabled: false` toggle, or a deliberate deletion.
 */
export async function ensureJobSearchWorkspace(dir = getJobSearchDir()): Promise<string> {
  await Promise.all(WORKSPACE_SUBDIRS.map(sub => mkdir(join(dir, sub), { recursive: true })))

  await Promise.all(
    Object.entries(JOB_SEARCH_PROFILE_TEMPLATES).map(async ([name, content]) => {
      const target = join(dir, 'profile', name)
      if (await absent(target)) await writeFile(target, renderJobSearchPaths(content, dir), 'utf8')
    }),
  )
  await Promise.all(
    Object.entries(JOB_SEARCH_EXTRA_FILES).map(async ([name, content]) => {
      const target = join(dir, name)
      if (await absent(target)) await writeFile(target, renderJobSearchPaths(content, dir), 'utf8')
    }),
  )
  // /scrape finds portals by globbing portals/*/SKILL.md and runs each one's
  // `bun run .../cli/src/cli.ts`: dependency-free sources, no install step.
  await Promise.all(
    Object.entries(JOB_SEARCH_PORTALS).map(async ([portal, files]) => {
      const portalDir = join(dir, 'portals', portal)
      if (!(await absent(portalDir))) return
      for (const [rel, content] of Object.entries(files)) {
        const target = join(portalDir, rel)
        await mkdir(dirname(target), { recursive: true })
        // .ts sources are written verbatim; only the .md docs carry paths.
        await writeFile(target, rel.endsWith('.md') ? renderJobSearchPaths(content, dir) : content, 'utf8')
      }
    }),
  )
  return dir
}

/** Is this one of Job search's commands? */
export function isJobSearchCommand(name: string): boolean {
  return JOB_SEARCH_COMMAND_NAMES.includes(name)
}

/**
 * A Job search command's text as the model should read it: the workspace
 * seeded, its path filled in, the output rules first. A workspace that cannot
 * be prepared says so instead.
 */
export async function jobSearchPrompt(text: string, dir = getJobSearchDir()): Promise<string> {
  try {
    await ensureJobSearchWorkspace(dir)
  } catch (error) {
    return `Could not prepare the job-search workspace at ${dir}.\n${error instanceof Error ? error.message : String(error)}`
  }
  return `${JOB_SEARCH_OUTPUT_RULES}\n\n${renderJobSearchPaths(text, dir)}`
}
