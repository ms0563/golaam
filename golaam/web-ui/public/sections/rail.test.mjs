// The rail's promise: a section's button, panel and content live together and
// cannot drift apart. Checked against index.html as it ships, and against the
// machine check the setup rows come from. How a section opens and fills is
// covered by the page probes.
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { SECTION_DEFS } from './rail.mjs'

const html = readFileSync(new URL('../index.html', import.meta.url), 'latin1')
const ids = new Set([...html.matchAll(/\bid="([^"]+)"/g)].map(m => m[1]))
const railButtons = [...html.matchAll(/data-section="([^"]+)"/g)].map(m => m[1])
const setupSource = readFileSync(new URL('../../../src/utils/setupState.ts', import.meta.url), 'utf8')
const sections = Object.entries(SECTION_DEFS)

describe('the rail and the page agree', () => {
  test('every rail button opens a section that exists', () => {
    expect(railButtons.length).toBeGreaterThan(1)
    for (const name of railButtons) expect(Object.keys(SECTION_DEFS)).toContain(name)
  })

  test('every section has its panel; the chat is the message column', () => {
    expect(ids.has('messages')).toBe(true)
    for (const [name] of sections) if (name !== 'chat') expect(ids.has(`section-${name}`)).toBe(true)
  })

  test("a section's chips, setup rows and note each have a place to be drawn", () => {
    for (const [name, def] of sections) {
      if (!def) continue
      if (def.commands.length) expect(ids.has(`${name}-commands`)).toBe(true)
      if (def.setupIds.length) expect(ids.has(`${name}-setup`)).toBe(true)
      if (def.note) expect(ids.has(`${name}-note`)).toBe(true)
    }
  })
})

describe('what a section lists', () => {
  test('each chip is a slash command, listed once, with words to explain it', () => {
    for (const [, def] of sections) {
      if (!def) continue
      const names = def.commands.map(([cmd]) => cmd)
      expect(new Set(names).size).toBe(names.length)
      for (const [cmd, why] of def.commands) {
        expect(cmd).toMatch(/^\/[a-z][a-z-]*$/)
        expect(why.trim().length).toBeGreaterThan(0)
      }
    }
  })

  test('each setup row a section asks for is one the machine check reports', () => {
    for (const [, def] of sections) {
      for (const id of def?.setupIds ?? []) expect(setupSource).toContain(`id: '${id}'`)
    }
  })
})
