// ─────────────────────────────────────────────────────────────────────────────
// Studio's workspace, and what its commands are given when they run
// ─────────────────────────────────────────────────────────────────────────────
// The old Golaam's studio.ts (its own work), without its registration (that
// was the old program's skill framework): in golaam-next the commands are
// OpenCode skills (golaam/skills/studio*), and golaam/plugins/skills.mjs calls
// studioPrompt() when one runs, to seed the workspace and fill in its paths.
//
// Studio — product photos and captions for people selling things online.
//
// The model directs; local tools do the pixel work. Background removal is
// rembg (a local ONNX model), resizing is Pillow, and the judgement calls —
// which crop, is this cut-out any good, what should the caption say — are the
// model's. That split is what makes the whole thing free: no image-generation
// API is involved, nothing is uploaded, and the only network cost is a one-time
// ~176MB model download on first use.
//
// Three placeholders are substituted when a command runs:
//
//   {{STUDIO_DIR}}  the user's workspace (golaam-next's home/studio)
//   {{STUDIO_PY}}   the venv python, or system python before provisioning
//   {{REACH_DIR}}   the reach skill's folder, so a topic video can name its
//                   fetcher (a bot-check defeats WebFetch on exactly the
//                   sources worth citing)
// ─────────────────────────────────────────────────────────────────────────────
import { createHash } from 'node:crypto'
import { access, mkdir, readFile, writeFile } from 'node:fs/promises'
import { platform } from 'node:os'
import { join } from 'node:path'
import { getConfigHomeDir } from '../../../engines/home.ts'
import { REACH_DIR } from '../../services/reach/reach.ts'
import { STUDIO_BRAND_TEMPLATES, STUDIO_HELPERS } from './studioContent.ts'

/**
 * Prepended to every studio prompt.
 *
 * Same failure the job-search port hit: weaker models read "print", "show" or
 * "report" as an instruction to create a file, and write the summary into
 * whatever directory the user happens to be in. Stated once here so prompts
 * edited later inherit it.
 */
export const STUDIO_OUTPUT_RULES = `<output-rules>
Anything these steps tell you to print, show, report or list belongs in your
reply as ordinary chat text. Never create a file for it.

Write and Edit are only for artifacts the user asked for — a captions file they
approved, a brand.md they agreed to create. The image helpers write their own
output files; you do not write images yourself.

Never post, upload or publish anything. Golaam produces files and the user
posts them.
</output-rules>

<accuracy-rules>
Do not state facts about a product that the user has not told you and you cannot
see. Material, size, price, origin and care instructions are claims a seller is
answerable for. Ask rather than assume.

If you could not see an image, do not describe what is in it.
</accuracy-rules>`

/** Per-user studio workspace: golaam-next's home (GOLAAM_CONFIG_DIR, else ~/.golaam-next). */
export function getStudioDir(): string {
  return join(getConfigHomeDir(), 'studio')
}

/** The venv interpreter, which setup.py creates and every helper runs under. */
export function venvPython(dir: string): string {
  return platform() === 'win32' ? join(dir, 'venv', 'Scripts', 'python.exe') : join(dir, 'venv', 'bin', 'python')
}

/**
 * Content hash used to tell "unmodified seeded copy" from "user edited this".
 *
 * Line endings are normalised first: git checks out CRLF on Windows while these
 * strings carry LF, so a byte comparison would call every seeded file modified
 * and never upgrade any of them.
 */
function hashContent(text: string): string {
  return createHash('sha256').update(text.split('\r\n').join('\n')).digest('hex')
}

/**
 * Seed the workspace and return its path.
 *
 * Helpers are code, not user data, so they track the shipped version — a bug
 * fixed here must reach anyone who already ran the skill once (that happened:
 * generate.py gained a backend and existing workspaces kept the older file).
 * A user's own edit is respected: a seeded copy is replaced only while it
 * matches a version this repo shipped, tracked by a sidecar hash.
 *
 * Brand templates are the opposite: after /studio-setup they hold the user's
 * real shop profile, so absence is the only condition for writing one.
 */
export async function ensureStudioWorkspace(dir = getStudioDir()): Promise<string> {
  await Promise.all([
    mkdir(join(dir, 'helpers'), { recursive: true }),
    mkdir(join(dir, 'brand'), { recursive: true }),
    mkdir(join(dir, 'work'), { recursive: true }),
  ])

  await Promise.all(
    Object.entries(STUDIO_HELPERS).map(async ([name, content]) => {
      const target = join(dir, 'helpers', name)
      const stampPath = join(dir, 'helpers', `.${name}.shipped`)
      const shipped = hashContent(content)

      let existing: string | undefined
      try {
        existing = await readFile(target, 'utf8')
      } catch {
        // Absent — write it below.
      }

      if (existing === undefined) {
        await writeFile(target, content, 'utf8')
        await writeFile(stampPath, shipped, 'utf8')
        return
      }

      if (hashContent(existing) === shipped) return // already current

      // Differs from what we ship. Replace it only if it is unmodified — that
      // is, still identical to whatever version was last seeded here.
      let stamp: string | undefined
      try {
        stamp = (await readFile(stampPath, 'utf8')).trim()
      } catch {
        // No stamp: seeded before stamps existed; upgrading is safe.
      }

      if (stamp === undefined || stamp === hashContent(existing)) {
        await writeFile(target, content, 'utf8')
        await writeFile(stampPath, shipped, 'utf8')
      }
      // Otherwise the user changed it. Leave it entirely alone.
    }),
  )

  await Promise.all(
    Object.entries(STUDIO_BRAND_TEMPLATES).map(async ([name, content]) => {
      const target = join(dir, 'brand', name)
      try {
        await access(target)
      } catch {
        await writeFile(target, content, 'utf8')
      }
    }),
  )

  return dir
}

/**
 * Substitute the placeholders.
 *
 * Forward slashes throughout: these paths land inside shell commands, where a
 * Windows backslash reads as an escape. The interpreter is quoted for the
 * spaces that `C:/Users/Some Name/` will contain.
 */
export function renderStudioPaths(markdown: string, dir: string, reachDir = REACH_DIR): string {
  const slash = (p: string) => p.split('\\').join('/')
  return markdown
    .split('{{STUDIO_DIR}}')
    .join(slash(dir))
    .split('{{STUDIO_PY}}')
    .join(`"${slash(venvPython(dir))}"`)
    .split('{{REACH_DIR}}')
    .join(slash(reachDir))
}

/** Is this one of Studio's commands? */
export function isStudioCommand(name: string): boolean {
  return name === 'studio' || name.startsWith('studio-')
}

/**
 * A Studio command's text as the model should read it: the workspace seeded,
 * its paths filled in, the output rules first. A workspace that cannot be
 * prepared says so instead.
 */
export async function studioPrompt(text: string, dir = getStudioDir()): Promise<string> {
  try {
    await ensureStudioWorkspace(dir)
  } catch (error) {
    return `Could not prepare the studio workspace at ${dir}.\n${error instanceof Error ? error.message : String(error)}`
  }
  return `${STUDIO_OUTPUT_RULES}\n\n${renderStudioPaths(text, dir)}`
}
