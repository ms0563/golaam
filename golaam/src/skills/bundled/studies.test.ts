// Board "Prepare" (4, writing): /prepare, the study side's own command, made ready as Job search's are:
// its workspace seeded, its folders filled in. Hermetic: a temp folder for the workspace.
import { describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync, existsSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { isStudiesCommand, studiesPrompt, documentsFolder, documentsOf, DOCUMENT_KINDS } from './studies.ts'
import { mkdirSync, writeFileSync } from 'node:fs'
import { isJobSearchCommand } from './jobSearch.ts'

describe('/prepare, made ready', () => {
  test('it is the study side\'s own command, not one of Job search\'s (whose files stay frozen)', () => {
    expect(isStudiesCommand('prepare')).toBe(true)
    expect(isStudiesCommand('apply')).toBe(false)
    expect(isJobSearchCommand('prepare')).toBe(false)
  })

  test('its text with the folders filled in and the output rules first; the workspace seeded', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'gn-prepare-'))
    try {
      const text = await studiesPrompt('Read {{STUDIES_DIR}}/you.json and {{JOBSEARCH_DIR}}/profile/01-candidate-profile.md.', dir)
      expect(text).toContain('<output-rules>')
      const flat = text.replace(/\\/g, '/')
      expect(flat).toContain(`Read ${join(dir, 'studies').replace(/\\/g, '/')}/you.json and ${dir.replace(/\\/g, '/')}/profile/01-candidate-profile.md.`)
      expect(text).not.toContain('{{STUDIES_DIR}}')
      expect(text).not.toContain('{{JOBSEARCH_DIR}}')
      expect(existsSync(join(dir, 'profile', '01-candidate-profile.md'))).toBe(true)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test("each document's folder: one per option, its name made safe; the kinds and their file names", () => {
    expect(documentsFolder('C:/h/job-search', 'DAAD study scholarship (Germany): 2027/28').replace(/\\/g, '/')).toBe('C:/h/job-search/studies/documents/daad-study-scholarship-germany-2027-28')
    expect(documentsFolder('C:/h/job-search', '東京大学 MEXT').replace(/\\/g, '/')).toBe('C:/h/job-search/studies/documents/東京大学-mext')
    expect(DOCUMENT_KINDS.map(k => k.file)).toEqual(['statement-of-purpose', 'motivation-letter', 'research-proposal', 'academic-cv', 'personal-statement'])
  })

  test("an option's documents: its folder, each kind drafted once its PDF is there (the checklist's \"drafted\")", () => {
    const dir = mkdtempSync(join(tmpdir(), 'gn-prepare-'))
    try {
      const folder = documentsFolder(dir, 'DAAD study scholarship')
      expect(documentsOf(dir, 'DAAD study scholarship').kinds.every(k => !k.drafted)).toBe(true)
      mkdirSync(folder, { recursive: true })
      writeFileSync(join(folder, 'motivation-letter.tex'), 'x')
      expect(documentsOf(dir, 'DAAD study scholarship').kinds.find(k => k.file === 'motivation-letter')!.drafted).toBe(false)
      writeFileSync(join(folder, 'motivation-letter.pdf'), 'x')
      const docs = documentsOf(dir, 'DAAD study scholarship')
      expect(docs.folder).toBe(folder)
      expect(docs.kinds.filter(k => k.drafted).map(k => [k.file, k.words])).toEqual([['motivation-letter', 'motivation letter']])
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  // Board "One look, one road" (D1a): it prints through the one documents road (MakeDocument), never its own LaTeX
  // (measured: its own letter was plain and printed "·" as "00B7"; a second road beside Save as).
  test('it writes words only, and prints through MakeDocument', () => {
    const skill = readFileSync(join(import.meta.dir, '..', '..', '..', 'skills', 'prepare', 'SKILL.md'), 'utf8')
    expect(skill).toContain('MakeDocument')
    for (const kind of ['kind: letter', 'statement', 'proposal', 'cv']) expect(skill).toContain(kind)
    expect(skill).not.toMatch(/lualatex|xelatex|\\documentclass|moderncv/)
  })

  // Found in the real sample (Opus on the plan, a made-up student, 21 October): daad.de called "offline" after its
  // own fetch failed, though Golaam reads pages itself; "the DAAD's two-page limit" where the page set none.
  test("a page that does not open is read with Golaam's own readers; a default limit is never called the option's", () => {
    const skill = readFileSync(join(import.meta.dir, '..', '..', '..', 'skills', 'prepare', 'SKILL.md'), 'utf8')
    for (const reader of ['ReachFetch', 'reach_fetch', 'Browser', 'browser']) expect(skill).toContain(reader)
    expect(skill).toContain('is not "offline"')
    expect(skill).toContain("Never call a default the option's")
  })

  test('the skill itself is there, with each step', () => {
    const skill = readFileSync(join(import.meta.dir, '..', '..', '..', 'skills', 'prepare', 'SKILL.md'), 'utf8')
    for (const step of ['## Step 1', '## Step 2', '## Step 3', '## Step 4', '## Step 5', '## Step 6', '## Step 7']) expect(skill).toContain(step)
    for (const must of ['untrusted', 'never invent', 'official', 'word', 'reviewer', 'confirmed', '{{STUDIES_DIR}}']) expect(skill.toLowerCase()).toContain(must.toLowerCase())
  })
})
