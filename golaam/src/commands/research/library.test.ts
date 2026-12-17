import { describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { searchReports } from './library.ts'

// Board "After a research is done" (the library): the Research list searches
// inside every report, not only its title; each word asked for, in any case,
// in any language; the line it was found in.

function reports() {
  const dir = mkdtempSync(join(tmpdir(), 'gn-lib-'))
  const job = (id: string, topic: string, text: string) => {
    writeFileSync(join(dir, `${id}.md`), text)
    return { id, dir: join(dir, id), topic, status: 'done' as const, report: join(dir, `${id}.md`) }
  }
  return {
    dir,
    jobs: [
      job('a', 'How lithium-ion batteries age', '# Ageing\n\nLithium   Plating at low temperature costs capacity. ' + 'More text. '.repeat(20)),
      job('b', 'Fast charging and battery life', '# Charging\n\nAbove 2C, plating starts.'),
      job('c', 'বাংলায় ব্যাটারি', '# ব্যাটারি\n\nলিথিয়াম ব্যাটারির আয়ু।'),
      { id: 'd', dir: join(dir, 'd'), topic: 'plating, still running', status: 'running' as const },
    ],
  }
}

describe('searching the reports', () => {
  test('every word asked for, in the text or the title, any case; the line around it, the words as found', () => {
    const { dir, jobs } = reports()
    try {
      expect(searchReports('PLATING', jobs)).toEqual([
        { dir: join(dir, 'a'), snippet: 'Ageing Lithium Plating at low temperature costs capacity. More text. More text. More text. More text.…' },
        { dir: join(dir, 'b'), snippet: 'Charging Above 2C, plating starts.' },
      ])
      expect(searchReports('plating lithium', jobs).map(m => m.dir)).toEqual([join(dir, 'a')])
      expect(searchReports('charging battery', jobs).map(m => m.dir)).toEqual([join(dir, 'b')])
      // Any script.
      expect(searchReports('লিথিয়াম', jobs).map(m => m.dir)).toEqual([join(dir, 'c')])
      // A run still going has no report to search.
      expect(searchReports('still', jobs)).toEqual([])
      expect(searchReports('   ', jobs)).toEqual([])
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
  test('a title alone matching: the report\'s first line shown', () => {
    const { dir, jobs } = reports()
    try {
      expect(searchReports('fast', jobs)).toEqual([{ dir: join(dir, 'b'), snippet: 'Charging Above 2C, plating starts.' }])
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('the line, in plain words', () => {
  test('no Markdown in it: headings, emphasis, links and list marks read as words', () => {
    const dir = mkdtempSync(join(tmpdir(), 'gn-lib-'))
    try {
      writeFileSync(join(dir, 'r.md'), '_Literature review · 16 papers_\n\n## Themes\n\n- Lithium **plating** at [low](https://x.example) `temperature`, snake_case kept.')
      const [m] = searchReports('plating', [{ dir: join(dir, 'r'), topic: 'Battery ageing', status: 'done', report: join(dir, 'r.md') }])
      expect(m!.snippet).toBe('…· 16 papers Themes Lithium plating at low temperature, snake_case kept.')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
