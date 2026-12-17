// The update engine against real git, on two throwaway repositories made
// here (an "origin" and a checkout of it): no network, nothing of the user's.
import { afterAll, describe, expect, test } from 'bun:test'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { applyUpdate, detectUpdateState, installPackages, PACKAGE_STEPS, repoRoot } from './updateState.ts'

const made: string[] = []
afterAll(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true })
})
const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'init.defaultBranch=main', '-c', 'core.autocrlf=false', ...args], { cwd, encoding: 'utf8', windowsHide: true }).trim()

/** An origin with one commit, and a checkout tracking it. */
function pair() {
  const dir = mkdtempSync(join(tmpdir(), 'gn-update-'))
  made.push(dir)
  const origin = join(dir, 'origin')
  const work = join(dir, 'work')
  execFileSync('git', ['-c', 'init.defaultBranch=main', 'init', '-q', origin], { windowsHide: true })
  writeFileSync(join(origin, 'a.txt'), 'one\n')
  git(origin, 'add', '.')
  git(origin, 'commit', '-q', '-m', 'first')
  execFileSync('git', ['clone', '-q', origin, work], { windowsHide: true })
  const commit = (file: string, text: string, message: string) => {
    mkdirSync(dirname(join(origin, file)), { recursive: true })
    writeFileSync(join(origin, file), text)
    git(origin, 'add', '.')
    git(origin, 'commit', '-q', '-m', message)
  }
  return { origin, work, commit }
}

describe('the update engine (git)', () => {
  test("this checkout is the repository holding golaam/", () => {
    expect(repoRoot().replace(/\\/g, '/').endsWith('golaam-next')).toBe(true)
  })

  test('up to date, then two new commits listed, then a fast-forward takes them', async () => {
    const { work, commit } = pair()
    expect(await detectUpdateState(60000, work)).toMatchObject({ behind: 0, ahead: 0, blockers: [], branch: 'main', upstream: 'origin/main' })
    commit('a.txt', 'two\n', 'Studio: better shadows')
    commit('golaam/src/bun.lock', 'x\n', 'packages')
    const state = await detectUpdateState(60000, work)
    expect(state).toMatchObject({ behind: 2, canFastForward: true, lockChanged: true })
    expect(state.incoming.map(l => l.replace(/^\w+ /, ''))).toEqual(['packages', 'Studio: better shadows'])
    const applied = await applyUpdate(work)
    expect(applied.ok).toBe(true)
    expect(applied.message).toMatch(/^Updated \w+ → \w+\.$/)
    expect((await detectUpdateState(60000, work)).behind).toBe(0)
  }, 60_000) // ~7 s of real git on Windows; the default 5 s failed every run

  test('changed files or local commits stop it, and nothing is changed', async () => {
    const { work, commit } = pair()
    commit('a.txt', 'two\n', 'new')
    writeFileSync(join(work, 'a.txt'), 'mine\n')
    expect((await detectUpdateState(60000, work)).blockers).toEqual(['dirty'])
    git(work, 'checkout', '--', 'a.txt')
    writeFileSync(join(work, 'b.txt'), 'local\n')
    git(work, 'add', '.')
    git(work, 'commit', '-q', '-m', 'local')
    const state = await detectUpdateState(60000, work)
    expect(state.blockers).toEqual(['diverged'])
    expect(state.canFastForward).toBe(false)
    expect((await applyUpdate(work)).ok).toBe(false)
  }, 60_000)

  // Break-it H6 (2026-10-30): an update installed 3 of the installer's 5 folders (not golaam/plugins or
  // golaam/engines), so an update that changed their libraries left Golaam unable to start. The update
  // installs where setup checks (INSTALLED_PLACES, held to every folder with libraries by setupState.test.ts).
  test('the packages go into every folder the installer uses, in its order; a failure names which', async () => {
    const ran: string[] = []
    const ok = await installPackages('C:/g', (async (_cmd: string, args: string[], opts: { cwd: string }) => { ran.push(`${opts.cwd.replace(/\\/g, '/')} ${args.join(' ')}`); return { stdout: '', stderr: '' } }) as never)
    expect(ok.ok).toBe(true)
    // Step 9: the app too, and Electron's program fetched after it (Electron 42 fetches it on first start otherwise).
    // Frozen (step 9): a plain install rewrote OpenCode's bun.lock, and the next update refused a changed checkout.
    expect(ran).toEqual(['C:/g install --frozen-lockfile --ignore-scripts', 'C:/g/golaam/src install --frozen-lockfile', 'C:/g/golaam/plugins install --frozen-lockfile', 'C:/g/golaam/engines install --frozen-lockfile', 'C:/g/golaam/providers/claude-plan install --frozen-lockfile', 'C:/g/golaam/providers/ollama install --frozen-lockfile', 'C:/g/golaam/app install --frozen-lockfile', 'C:/g/golaam/app node_modules/electron/install.js', 'C:/g/golaam/app brand.cjs'])
    expect(PACKAGE_STEPS.map(s => s.dir.join('/') || '..')).toEqual(['..', 'golaam/src', 'golaam/plugins', 'golaam/engines', 'golaam/providers/claude-plan', 'golaam/providers/ollama', 'golaam/app', 'golaam/app', 'golaam/app'])
    const failed = await installPackages('C:/g', (async (_c: string, _a: string[], opts: { cwd: string }) => { if (opts.cwd.includes('src')) throw new Error('lockfile is frozen\nmore'); return { stdout: '', stderr: '' } }) as never)
    expect(failed).toEqual({ ok: false, message: "Installing Golaam's own packages failed: lockfile is frozen" })
  })
})
