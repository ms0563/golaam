// The page is ES modules the browser links before running any of them: one
// import naming something its file does not export, or a file served under a
// path that does not exist, and the whole client stops, not just that part.
// A browser only says so in its console. This reads every import in the
// page's own files and checks each name against what the file really exports.
import { describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const PUBLIC = dirname(fileURLToPath(import.meta.url))
const pageFiles = [
  'chat.js',
  ...readdirSync(join(PUBLIC, 'sections'))
    .filter(name => name.endsWith('.mjs') && !name.endsWith('.test.mjs'))
    .map(name => `sections/${name}`),
]

function importsOf(file) {
  const source = readFileSync(join(PUBLIC, file), 'utf8')
  return [...source.matchAll(/^import\s*\{([^}]*)\}\s*from\s*'([^']+)';?/gm)].map(([, names, from]) => ({
    names: names.split(',').map(n => n.trim().split(/\s+as\s+/)[0]).filter(Boolean),
    from,
  }))
}

describe("the page's imports", () => {
  // No section file sits unused: chat.js reaches every one, itself or through
  // a section it imports (Play v2's screens are reached through sections/play.mjs).
  test('chat.js reaches every section', () => {
    const reached = new Set()
    const visit = file => {
      for (const { from } of importsOf(file)) {
        const target = relative(PUBLIC, join(PUBLIC, dirname(file), from)).replaceAll('\\', '/')
        if (reached.has(target) || !pageFiles.includes(target)) continue
        reached.add(target)
        visit(target)
      }
    }
    visit('chat.js')
    for (const file of pageFiles.slice(1)) expect(`${file}: ${reached.has(file)}`).toBe(`${file}: true`)
  })

  for (const file of pageFiles) {
    test(`${file}: every imported name is exported by its file`, async () => {
      for (const { names, from } of importsOf(file)) {
        // Only the page's own files, by relative path: the browser has nothing else.
        expect(from.startsWith('./') || from.startsWith('../')).toBe(true)
        const target = join(PUBLIC, dirname(file), from)
        expect(relative(PUBLIC, target).startsWith('..')).toBe(false)
        const exported = await import(pathToFileURL(target).href)
        const missing = names.filter(name => !(name in exported))
        expect({ from, missing }).toEqual({ from, missing: [] })
      }
    })
  }
})
