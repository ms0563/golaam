// What hiring software reads in the CV and cover letter Golaam writes. An applicant tracking system
// (ATS) reads a PDF's text layer, never a link's target or how a glyph looks. Two fixes from
// ai-job-search (MadsLorentzen, MIT; #862 and #875, 2026-12), taken into Job search's templates.
import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const PROFILE = join(import.meta.dir, 'jobSearch', 'profile')
const cv = readFileSync(join(PROFILE, '05-cv-templates.md'), 'utf8')
const letter = readFileSync(join(PROFILE, '06-cover-letter-templates.md'), 'utf8')

test('the CV and the letter print the LinkedIn and GitHub addresses as text, not as a word with a hidden link', () => {
  for (const [name, text] of [['CV', cv], ['cover letter', letter]] as const) {
    expect(`${name}: ${/\\href\{\[YOUR_(LINKEDIN|GITHUB)_URL\]\}\{(LinkedIn|GitHub)\}/.test(text)}`).toBe(`${name}: false`)
  }
  expect(cv).toContain('\\href{[YOUR_LINKEDIN_URL]}{\\nolinkurl{[YOUR_LINKEDIN_URL]}}')
  expect(cv).toContain('\\href{[YOUR_GITHUB_URL]}{\\nolinkurl{[YOUR_GITHUB_URL]}}')
  expect(letter).toContain('\\href{[YOUR_LINKEDIN_URL]}{\\nolinkurl{[YOUR_LINKEDIN_URL]}}')
})

test("the CV's bullets are a text bullet, not banking's icon (read as an emoji)", () => {
  const preamble = cv.slice(cv.indexOf('\\moderncvstyle{banking}'), cv.indexOf('\\begin{document}'))
  expect(preamble).toContain('\\renewcommand*{\\labelitemi}{\\strut\\textcolor{color1}{\\large\\rmfamily\\textbullet}}')
})
