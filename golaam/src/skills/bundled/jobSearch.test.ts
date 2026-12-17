// Job search in golaam-next. Hermetic: a throwaway home (test-home.ts) and
// folders made here; nothing is fetched, nothing runs.
import { afterAll, describe, expect, test } from 'bun:test'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ensureJobSearchWorkspace, getJobSearchDir, isJobSearchCommand, JOB_SEARCH_OUTPUT_RULES, jobSearchPrompt, renderJobSearchPaths } from './jobSearch.ts'
import { JOB_SEARCH_COMMAND_NAMES, JOB_SEARCH_COMMANDS, JOB_SEARCH_PORTALS, JOB_SEARCH_PROFILE_TEMPLATES } from './jobSearchContent.ts'
import { STUDIO_COMMANDS } from './studioContent.ts'

const made: string[] = []
const fresh = () => {
  const dir = mkdtempSync(join(tmpdir(), 'gn-jobs-'))
  made.push(dir)
  return join(dir, 'job-search')
}
afterAll(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true })
})

describe('Job search, the commands', () => {
  test('all fourteen ship as skills, none colliding with Studio', () => {
    expect(Object.keys(JOB_SEARCH_COMMANDS).sort()).toEqual([...JOB_SEARCH_COMMAND_NAMES].sort())
    expect(JOB_SEARCH_COMMAND_NAMES).toHaveLength(14)
    for (const name of JOB_SEARCH_COMMAND_NAMES) expect(STUDIO_COMMANDS[name]).toBeUndefined()
    expect(isJobSearchCommand('apply') && isJobSearchCommand('setup')).toBe(true)
    expect(isJobSearchCommand('studio') || isJobSearchCommand('review')).toBe(false)
  })

  test('the workspace is a placeholder, never a hardcoded path or the old home', () => {
    for (const [name, text] of Object.entries(JOB_SEARCH_COMMANDS)) {
      expect(`${name}: ${/~\/\.golaam\/|C:[\\/]Users/.test(text)}`).toBe(`${name}: false`)
    }
    expect(JOB_SEARCH_COMMANDS.rank).toContain('{{JOBSEARCH_DIR}}')
  })

  test("no command writes another product's name into the user's documents", () => {
    for (const [name, text] of Object.entries(JOB_SEARCH_COMMANDS)) expect(`${name}: ${text.includes('Claude Code')}`).toBe(`${name}: false`)
  })
})

describe("Job search's workspace", () => {
  test("is in golaam-next's home", () => {
    expect(getJobSearchDir()).toBe(join(process.env.GOLAAM_CONFIG_DIR as string, 'job-search'))
  })

  test('is seeded: folders, profile templates with their paths, the salary helper, the portals', async () => {
    const dir = await ensureJobSearchWorkspace(fresh())
    for (const sub of ['documents/cv', 'cover_letters', 'job_scraper', 'profile']) expect(existsSync(join(dir, sub))).toBe(true)
    for (const name of Object.keys(JOB_SEARCH_PROFILE_TEMPLATES)) {
      expect(readFileSync(join(dir, 'profile', name), 'utf8')).toBe(renderJobSearchPaths(JOB_SEARCH_PROFILE_TEMPLATES[name], dir))
    }
    expect(existsSync(join(dir, 'salary_lookup.py'))).toBe(true)
    for (const [portal, files] of Object.entries(JOB_SEARCH_PORTALS)) {
      for (const rel of Object.keys(files)) expect(existsSync(join(dir, 'portals', portal, rel))).toBe(true)
    }
    expect(readFileSync(join(dir, 'portals', 'linkedin-search', 'SKILL.md'), 'utf8')).not.toContain('{{JOBSEARCH_DIR}}')
  })

  test("the user's profile, edited helper and removed portal are never put back", async () => {
    const dir = await ensureJobSearchWorkspace(fresh())
    writeFileSync(join(dir, 'profile', '01-candidate-profile.md'), 'Sam, data engineer.\n')
    writeFileSync(join(dir, 'salary_lookup.py'), '# mine\n')
    rmSync(join(dir, 'portals', 'freehire-search', 'cli'), { recursive: true })
    await ensureJobSearchWorkspace(dir)
    expect(readFileSync(join(dir, 'profile', '01-candidate-profile.md'), 'utf8')).toBe('Sam, data engineer.\n')
    expect(readFileSync(join(dir, 'salary_lookup.py'), 'utf8')).toBe('# mine\n')
    expect(existsSync(join(dir, 'portals', 'freehire-search', 'cli'))).toBe(false)
  })
})

describe('a Job search command, made ready', () => {
  test('the output rules come first, the path is filled with forward slashes, the workspace is seeded', async () => {
    const dir = fresh()
    const text = await jobSearchPrompt(JOB_SEARCH_COMMANDS.rank, dir)
    expect(text.startsWith(JOB_SEARCH_OUTPUT_RULES)).toBe(true)
    expect(text).not.toContain('{{')
    expect(text).toContain(dir.split('\\').join('/'))
    expect(existsSync(join(dir, 'profile', '04-job-evaluation.md'))).toBe(true)
  })
})
