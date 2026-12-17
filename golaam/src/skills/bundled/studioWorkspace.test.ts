// Studio's workspace in golaam-next. Hermetic: a throwaway home (test-home.ts)
// and folders made here; nothing runs Python.
import { afterAll, describe, expect, test } from 'bun:test'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { REACH_DIR } from '../../services/reach/reach.ts'
import { ensureStudioWorkspace, getStudioDir, isStudioCommand, renderStudioPaths, STUDIO_OUTPUT_RULES, studioPrompt, venvPython } from './studio.ts'
import { STUDIO_BRAND_TEMPLATES, STUDIO_COMMANDS, STUDIO_HELPERS } from './studioContent.ts'

const made: string[] = []
const fresh = () => {
  const dir = mkdtempSync(join(tmpdir(), 'gn-studio-'))
  made.push(dir)
  return join(dir, 'studio')
}
afterAll(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true })
})

describe("Studio's workspace", () => {
  test("is in golaam-next's home", () => {
    expect(getStudioDir()).toBe(join(process.env.GOLAAM_CONFIG_DIR as string, 'studio'))
  })

  test('is seeded with every helper and brand template', async () => {
    const dir = await ensureStudioWorkspace(fresh())
    for (const name of Object.keys(STUDIO_HELPERS)) expect(readFileSync(join(dir, 'helpers', name), 'utf8')).toBe(STUDIO_HELPERS[name])
    for (const name of Object.keys(STUDIO_BRAND_TEMPLATES)) expect(existsSync(join(dir, 'brand', name))).toBe(true)
    expect(existsSync(join(dir, 'work'))).toBe(true)
  })

  test("a helper upgrades while unmodified; the user's own edit and brand profile are kept", async () => {
    const dir = await ensureStudioWorkspace(fresh())
    // An older shipped copy (its stamp matches): replaced.
    writeFileSync(join(dir, 'helpers', 'size.py'), '# old version\n')
    writeFileSync(join(dir, 'helpers', '.size.py.shipped'), require('node:crypto').createHash('sha256').update('# old version\n').digest('hex'))
    // The user's edit (no matching stamp): kept.
    writeFileSync(join(dir, 'helpers', 'clean.py'), '# mine\n')
    writeFileSync(join(dir, 'brand', '01-shop-profile.md'), 'My shop: hand-thrown mugs.\n')
    await ensureStudioWorkspace(dir)
    expect(readFileSync(join(dir, 'helpers', 'size.py'), 'utf8')).toBe(STUDIO_HELPERS['size.py'])
    expect(readFileSync(join(dir, 'helpers', 'clean.py'), 'utf8')).toBe('# mine\n')
    expect(readFileSync(join(dir, 'brand', '01-shop-profile.md'), 'utf8')).toBe('My shop: hand-thrown mugs.\n')
  })

  test("no helper falls back to the old Golaam's home", () => {
    // Five did (Path.home() / ".golaam" when GOLAAM_CONFIG_DIR was unset).
    for (const [name, text] of Object.entries(STUDIO_HELPERS)) {
      expect(`${name}: ${/["/]\.golaam["/]/.test(text)}`).toBe(`${name}: false`)
    }
    for (const [name, text] of Object.entries(STUDIO_COMMANDS)) expect(`${name}: ${text.includes('~/.golaam/')}`).toBe(`${name}: false`)
  })
})

describe('a Studio command, made ready', () => {
  test('the placeholders become paths with forward slashes; the interpreter is quoted', () => {
    const text = renderStudioPaths('cd {{STUDIO_DIR}} && {{STUDIO_PY}} x.py; {{REACH_DIR}}/helpers/fetch.py', 'C:\\Users\\A B\\.golaam-next\\studio', 'C:\\g\\skills\\reach')
    const py = venvPython('C:\\Users\\A B\\.golaam-next\\studio').split('\\').join('/')
    expect(text).toBe(`cd C:/Users/A B/.golaam-next/studio && "${py}" x.py; C:/g/skills/reach/helpers/fetch.py`)
    expect(renderStudioPaths('{{REACH_DIR}}', 'C:/s')).toBe(REACH_DIR.split('\\').join('/'))
  })

  test('the output rules come first, the workspace is seeded, no placeholder is left', async () => {
    const dir = fresh()
    const text = await studioPrompt(STUDIO_COMMANDS['studio-short'], dir)
    expect(text.startsWith(STUDIO_OUTPUT_RULES)).toBe(true)
    expect(text).not.toContain('{{')
    expect(existsSync(join(dir, 'helpers', 'render.py'))).toBe(true)
  })

  test('the family is studio and studio-*', () => {
    expect(['studio', 'studio-clean', 'studio-short'].every(isStudioCommand)).toBe(true)
    expect(['studios', 'reach', 'setup'].some(isStudioCommand)).toBe(false)
  })
})
