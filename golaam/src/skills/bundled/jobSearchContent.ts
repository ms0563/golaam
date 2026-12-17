// ─────────────────────────────────────────────────────────────────────────────
// Job search's shipped files, read from disk
// ─────────────────────────────────────────────────────────────────────────────
// The old Golaam generated this module as string literals (a `.md` import under
// `bun run` arrives as HTML); golaam-next reads the files, as studioContent.ts.
//   JOB_SEARCH_COMMAND_NAMES      the skills (golaam/skills/<name>)
//   JOB_SEARCH_COMMANDS           their text, without the frontmatter
//   JOB_SEARCH_PROFILE_TEMPLATES  jobSearch/profile/*, seeded once
//   JOB_SEARCH_EXTRA_FILES        salary_lookup.py, seeded once
//   JOB_SEARCH_PORTALS            jobSearch/portals/<portal>/**, seeded once
// ─────────────────────────────────────────────────────────────────────────────
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { SKILLS_DIR, skillBody } from './studioContent.ts'

const HERE = fileURLToPath(new URL('./jobSearch', import.meta.url))
const read = (path: string) => readFileSync(path, 'utf8').split('\r\n').join('\n')

export const JOB_SEARCH_COMMAND_NAMES = [
  'add-portal', 'add-template', 'apply', 'expand', 'gmail-sync', 'html-report', 'interview',
  'notion-sync', 'outcome', 'rank', 'reset', 'scrape', 'setup', 'upskill',
]

export const JOB_SEARCH_COMMANDS: Record<string, string> = Object.fromEntries(
  JOB_SEARCH_COMMAND_NAMES.map(name => [name, skillBody(read(join(SKILLS_DIR, name, 'SKILL.md')))]),
)

export const JOB_SEARCH_PROFILE_TEMPLATES: Record<string, string> = Object.fromEntries(
  readdirSync(join(HERE, 'profile')).sort().map(name => [name, read(join(HERE, 'profile', name))]),
)

export const JOB_SEARCH_EXTRA_FILES: Record<string, string> = { 'salary_lookup.py': read(join(HERE, 'salary_lookup.py')) }

function tree(dir: string): Record<string, string> {
  const out: Record<string, string> = {}
  const walk = (at: string) => {
    for (const entry of readdirSync(at, { withFileTypes: true })) {
      const path = join(at, entry.name)
      if (entry.isDirectory()) walk(path)
      else out[relative(dir, path).split('\\').join('/')] = read(path)
    }
  }
  walk(dir)
  return out
}

export const JOB_SEARCH_PORTALS: Record<string, Record<string, string>> = Object.fromEntries(
  readdirSync(join(HERE, 'portals')).sort().map(portal => [portal, tree(join(HERE, 'portals', portal))]),
)
