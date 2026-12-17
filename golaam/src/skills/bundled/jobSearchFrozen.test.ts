// Job search's own files stay as they are while the students' plan is built beside it (board
// "Applications: find, check, track", 3.1, the user's answer 1, 2026-10-20): its commands are
// instructions a model follows exactly and its files are read and written by them, so an edit
// that no test of ours would notice could still break /rank or /outcome. Changing one of these
// on purpose means changing its fingerprint here too, in the same commit, said in its message.
import { describe, expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { JOB_SEARCH_COMMAND_NAMES } from './jobSearchContent.ts'

const GOLAAM = join(import.meta.dir, '..', '..', '..')

// The first 16 hex digits of each file's SHA-256, line endings evened out (a checkout on
// Windows may write CRLF), taken 2026-10-20 from commit f44005bf81.
const FROZEN: Record<string, string> = {
  'skills/add-portal/SKILL.md': 'b5e13f44bb70dfb7',
  'skills/add-template/SKILL.md': '4baf7bd4e8540348',
  'skills/apply/SKILL.md': '84ec44e478b7741d',
  'skills/expand/SKILL.md': 'fd84dfbacacf7670',
  'skills/gmail-sync/SKILL.md': '5c378ffa778ab68c',
  'skills/html-report/SKILL.md': 'a3b16bbaa6940558',
  'skills/interview/SKILL.md': 'b7edb718f0a79a47',
  'skills/notion-sync/SKILL.md': '0907fefa9a7d1841',
  'skills/outcome/SKILL.md': 'd983b75ad9b6b5ed',
  'skills/rank/SKILL.md': '44ca710bc5baad74',
  'skills/reset/SKILL.md': '083843a8e77e3e73',
  // Changed on purpose 2026-11-05 (step 8's U11, the user's OK): it read its queries from the wrong place.
  'skills/scrape/SKILL.md': '953666081b2f33d3',
  'skills/setup/SKILL.md': 'f647072bc725f699',
  'skills/upskill/SKILL.md': 'ff63f5c6990e9c7e',
  'src/skills/bundled/jobSearch/ATTRIBUTION.md': 'cb530bab6c8bfade',
  'src/skills/bundled/jobSearch/portals/freehire-search/SKILL.md': '5f5d096fa8edf0ae',
  'src/skills/bundled/jobSearch/portals/freehire-search/cli/package.json': '24b647699d9e1ec9',
  'src/skills/bundled/jobSearch/portals/freehire-search/cli/src/cli.ts': '41f39e00ab41aabf',
  'src/skills/bundled/jobSearch/portals/freehire-search/cli/src/commands/detail.ts': '88f1eb709471947c',
  'src/skills/bundled/jobSearch/portals/freehire-search/cli/src/commands/search.ts': 'cbd5e062fa435ea1',
  'src/skills/bundled/jobSearch/portals/freehire-search/cli/src/helpers.ts': '3c719dd13055dd41',
  'src/skills/bundled/jobSearch/portals/freehire-search/url-reference.md': '43158db632d489c9',
  'src/skills/bundled/jobSearch/portals/linkedin-search/SKILL.md': 'b941d00dcf4efc5b',
  'src/skills/bundled/jobSearch/portals/linkedin-search/cli/package.json': '758e2cc874d7ea4e',
  'src/skills/bundled/jobSearch/portals/linkedin-search/cli/src/cli.ts': '91cee428ee3c2ec7',
  'src/skills/bundled/jobSearch/portals/linkedin-search/cli/src/commands/detail.ts': '045fa85aefc1412d',
  'src/skills/bundled/jobSearch/portals/linkedin-search/cli/src/commands/search.ts': '183231b5877bd35e',
  'src/skills/bundled/jobSearch/portals/linkedin-search/cli/src/helpers.ts': '485450d1fd4c412b',
  'src/skills/bundled/jobSearch/portals/linkedin-search/url-reference.md': '5aae58f73416110c',
  'src/skills/bundled/jobSearch/profile/01-candidate-profile.md': 'c6ae8e14998610dc',
  'src/skills/bundled/jobSearch/profile/02-behavioral-profile.md': 'e7731231d76ae2ce',
  'src/skills/bundled/jobSearch/profile/03-writing-style.md': '55c989d121ec3c2c',
  'src/skills/bundled/jobSearch/profile/04-job-evaluation.md': '6251e6ad7f82e3c6',
  // Changed on purpose 2026-12-11 (the user's pick, "All four fixes"): ai-job-search's #862 and #875,
  // the addresses printed as text and a text bullet, so hiring software reads them (jobSearchTemplates.test.ts).
  'src/skills/bundled/jobSearch/profile/05-cv-templates.md': '95bc2a483d617cb7',
  'src/skills/bundled/jobSearch/profile/06-cover-letter-templates.md': 'f9c9c13714a1cf60',
  'src/skills/bundled/jobSearch/profile/07-interview-prep.md': '6d371db47d52c4c2',
  'src/skills/bundled/jobSearch/profile/SKILL.md': 'ef1fb75017c78e57',
  'src/skills/bundled/jobSearch/salary_lookup.py': 'aab57d7abc3f3e0f',
}

const fingerprint = (rel: string) =>
  createHash('sha256').update(readFileSync(join(GOLAAM, rel), 'utf8').replace(/\r\n/g, '\n')).digest('hex').slice(0, 16)

const walk = (rel: string): string[] =>
  readdirSync(join(GOLAAM, rel), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(`${rel}/${e.name}`) : [`${rel}/${e.name}`]))

describe("Job search's own files are frozen", () => {
  test('every command and bundled file is exactly as it was', () => {
    const changed = Object.entries(FROZEN).filter(([rel, sum]) => fingerprint(rel) !== sum).map(([rel]) => rel)
    expect(changed).toEqual([])
  })

  // Step 8 (U11): /scrape read "search-queries.md (this directory)" while /setup writes it in the profile;
  // before /setup the page showed "Read search-queries.md · failed". Where one command writes, the next reads.
  test('/scrape reads its queries where /setup and /add-portal write them, and says /setup comes first when there are none', () => {
    const read = (n: string) => readFileSync(join(GOLAAM, 'skills', n, 'SKILL.md'), 'utf8')
    const at = '{{JOBSEARCH_DIR}}/profile/search-queries.md'
    for (const n of ['setup', 'add-portal', 'scrape']) expect({ n, names: read(n).includes(at) }).toEqual({ n, names: true })
    expect(read('scrape')).not.toContain('(this directory)')
    expect(read('scrape')).toMatch(/If it is not there, no profile has been set up yet: stop, tell the user `\/setup` comes first/)
  })

  test('no command and no bundled file was added or taken away', () => {
    const listed = Object.keys(FROZEN).sort()
    const now = [...JOB_SEARCH_COMMAND_NAMES.map((n) => `skills/${n}/SKILL.md`), ...walk('src/skills/bundled/jobSearch')].sort()
    expect(now).toEqual(listed)
  })
})
