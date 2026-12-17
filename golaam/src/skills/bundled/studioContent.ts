// ─────────────────────────────────────────────────────────────────────────────
// Studio's shipped files, read from disk
// ─────────────────────────────────────────────────────────────────────────────
// The old Golaam generated this module (string literals) because a `.md`
// import under `bun run` arrives as HTML. golaam-next reads the files instead,
// so there is nothing to regenerate:
//   STUDIO_COMMANDS         the skills' text (golaam/skills/studio*/SKILL.md,
//                           without the frontmatter OpenCode reads)
//   STUDIO_HELPERS          studio/helpers/*.py, seeded into the workspace
//   STUDIO_BRAND_TEMPLATES  studio/brand/*.md, seeded once, never overwritten
// ─────────────────────────────────────────────────────────────────────────────
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = fileURLToPath(new URL('./studio', import.meta.url))
export const SKILLS_DIR = fileURLToPath(new URL('../../../skills', import.meta.url))

const lf = (text: string) => text.split('\r\n').join('\n')

function filesIn(dir: string, ext: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const name of readdirSync(dir).sort()) if (name.endsWith(ext)) out[name] = lf(readFileSync(join(dir, name), 'utf8'))
  return out
}

/** A SKILL.md without its frontmatter. */
export function skillBody(text: string): string {
  return lf(text).replace(/^---\n[\s\S]*?\n---\n+/, '')
}

function studioCommands(): Record<string, string> {
  const out: Record<string, string> = {}
  for (const name of readdirSync(SKILLS_DIR).sort()) {
    if (name !== 'studio' && !name.startsWith('studio-')) continue
    out[name] = skillBody(readFileSync(join(SKILLS_DIR, name, 'SKILL.md'), 'utf8'))
  }
  return out
}

export const STUDIO_COMMANDS: Record<string, string> = studioCommands()
export const STUDIO_HELPERS: Record<string, string> = filesIn(join(HERE, 'helpers'), '.py')
export const STUDIO_BRAND_TEMPLATES: Record<string, string> = filesIn(join(HERE, 'brand'), '.md')
