// golaam-next's setup checks. Hermetic: throwaway homes made here; only the
// rows that do not depend on what this machine has installed are asserted.
import { afterAll, describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { detectSetupState } from './setupState.ts'
import { installerCommand } from './updateState.ts'
import { probePython } from '../services/reach/reach.ts'
import { chmodSync } from 'node:fs'

const made: string[] = []
const fresh = () => {
  const dir = mkdtempSync(join(tmpdir(), 'gn-setup-'))
  made.push(dir)
  return dir
}
afterAll(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true })
})
/** Hermetic: never this machine's Ollama. */
const noLocal = async () => [] as string[]
const row = (state: Awaited<ReturnType<typeof detectSetupState>>, id: string) => state.checks.find(c => c.id === id)

describe('setup checks', () => {
  test('a new home: nothing can answer yet, and it says where to fix that', async () => {
    const state = await detectSetupState({ home: fresh(), localModels: noLocal })
    expect(row(state, 'provider')).toMatchObject({ status: 'missing', detail: 'no sign-in, no API key and no local models yet', fix: 'Settings > Accounts & models (or an API key in Settings > Keys)' })
    expect(row(state, 'keys')?.status).toBe('optional')
    expect(row(state, 'selected')?.status).toBe('missing')
    // Never the engine's own name on a screen (first-setup board v2: it showed on the setup's last step).
    expect(row(state, 'selected')?.detail).toBe('none yet: connect an AI first')
    expect(JSON.stringify(state.checks)).not.toContain('OpenCode')
    expect(state.ready).toBe(false)
    // Every row the page's sector headers read is there.
    for (const id of ['python', 'pictures', 'studio', 'studio-video', 'jobsearch', 'reach']) expect(row(state, id)).toBeDefined()
    // LaTeX serves research PDFs too (board "Save as PDF, Word or Markdown"), whether or not it is here.
    expect(row(state, 'jobsearch')?.detail).toContain('research')
  })

  test('sign-ins and keys count, by name only: never a value', async () => {
    const home = fresh()
    writeFileSync(join(home, '.env'), 'NVIDIA_API_KEY=nv-secret-1\nSERPER_API_KEY=serper-secret-2\n')
    writeFileSync(join(home, 'claude-plan.env'), 'CLAUDE_CODE_OAUTH_TOKEN=plan-secret-3\n')
    mkdirSync(join(home, 'opencode', 'data', 'opencode'), { recursive: true })
    writeFileSync(join(home, 'opencode', 'data', 'opencode', 'auth.json'), JSON.stringify({ openai: { type: 'oauth', access: 'oa-secret-4' }, 'github-copilot': { type: 'oauth', access: 'gh-secret-5' } }))
    const state = await detectSetupState({ home, localModels: noLocal })
    // A search key is a tool's, not a way to answer. Board E: there, but not asked yet, is not "ok".
    expect(row(state, 'provider')).toMatchObject({ status: 'optional', detail: 'signed in: Claude (your plan), ChatGPT Plus/Pro, GitHub Copilot · 1 API key · not checked yet', fix: 'Check now on the Connections card, or /setup-golaam' })
    expect(row(state, 'keys')).toMatchObject({ status: 'ok', detail: '2 saved' })
    expect(JSON.stringify(state)).not.toMatch(/secret/)
  })

  // Board E "Ready means it answers": what the last check found (web-ui/routes/connection-check.mjs).
  test('after a check: ok only for what answered, and what did not, said; the model picked, if it did not answer', async () => {
    const home = fresh()
    writeFileSync(join(home, '.env'), 'NVIDIA_API_KEY=x\nOPENROUTER_API_KEY=y\n')
    const at = new Date(2026, 9, 28, 9, 41).getTime()
    writeFileSync(join(home, 'connection-checks.json'), JSON.stringify({ at, results: {
      nvidia: { name: 'NVIDIA', ok: true, at },
      openrouter: { name: 'OpenRouter', ok: false, at, words: 'key refused' },
    } }))
    const state = await detectSetupState({ home, provider: 'openrouter', model: 'x/free', localModels: noLocal })
    expect(row(state, 'provider')).toMatchObject({ status: 'ok', detail: 'answered at 09:41: NVIDIA · not answering: OpenRouter (key refused)' })
    expect(row(state, 'selected')).toMatchObject({ status: 'missing', detail: 'openrouter — x/free · key refused at 09:41', fix: 'Settings > Accounts & models' })
    // Nothing answered: missing, with why.
    writeFileSync(join(home, 'connection-checks.json'), JSON.stringify({ at, results: { openrouter: { name: 'OpenRouter', ok: false, at, words: 'no credit' } } }))
    expect(row(await detectSetupState({ home, localModels: noLocal }), 'provider')).toMatchObject({ status: 'missing', detail: 'none answered at 09:41 · not answering: OpenRouter (no credit)', fix: 'Settings > Accounts & models' })
  })

  test("the model that will answer: the page's pickers, else the last one used", async () => {
    const home = fresh()
    writeFileSync(join(home, '.env'), 'NVIDIA_API_KEY=x\n')
    expect(row(await detectSetupState({ home, provider: 'nvidia', model: 'm1', localModels: noLocal }), 'selected')).toMatchObject({ status: 'ok', detail: 'nvidia — m1' })
    mkdirSync(join(home, 'activity'), { recursive: true })
    writeFileSync(join(home, 'activity', 'last-model.json'), JSON.stringify({ provider: 'claude-plan', model: 'haiku' }))
    expect(row(await detectSetupState({ home, localModels: noLocal }), 'selected')?.detail).toBe('claude-plan — haiku (the last one used)')
  })

  test('Studio: not set up, partly set up, tools without a shop profile', async () => {
    const home = fresh()
    expect(row(await detectSetupState({ home, localModels: noLocal }), 'studio')?.detail).toBe('not set up — imaging tools not installed')
    mkdirSync(join(home, 'studio', 'helpers'), { recursive: true })
    expect(row(await detectSetupState({ home, localModels: noLocal }), 'studio')?.detail).toBe('partly set up — files are in place, but the imaging venv is missing')
    const venv = join(home, 'studio', 'venv', process.platform === 'win32' ? 'Scripts' : 'bin')
    mkdirSync(venv, { recursive: true })
    writeFileSync(join(venv, process.platform === 'win32' ? 'python.exe' : 'python'), '')
    mkdirSync(join(home, 'studio', 'brand'), { recursive: true })
    writeFileSync(join(home, 'studio', 'brand', '01-shop-profile.md'), '# [SHOP_NAME]\n')
    expect(row(await detectSetupState({ home, localModels: noLocal }), 'studio')).toMatchObject({ status: 'optional', detail: 'tools installed, but the shop profile is empty', fix: '/studio-setup' })
    writeFileSync(join(home, 'studio', 'brand', '01-shop-profile.md'), '# Clay & Co\n')
    expect(row(await detectSetupState({ home, localModels: noLocal }), 'studio')).toMatchObject({ status: 'ok', detail: 'ready, shop profile filled in' })
    // Four full setup checks, each looking for installed programs: past the 5 s default on a busy run.
  }, 30_000)
})

// Found by the fresh-install test (launch, step 3): a fresh install without golaam/plugins' and
// golaam/engines' libraries did not start, yet this row would have said "Installed packages ✓".
// Step 9: the installer installs the app; without it Golaam still works, in a browser's window.
describe('the Golaam app', () => {
  test('its own line: ready when its program is there; optional, with the installer to run, when not', async () => {
    const there = await detectSetupState({ home: fresh(), localModels: noLocal, app: () => true })
    expect(row(there, 'app')).toMatchObject({ label: 'The Golaam app', status: 'ok', detail: 'Golaam opens in its own window' })
    const not = await detectSetupState({ home: fresh(), localModels: noLocal, app: () => false })
    expect(row(not, 'app')).toMatchObject({ status: 'optional', detail: 'not installed: Golaam opens in a browser window instead', fix: `run the installer again (${installerCommand()}); it downloads the app once (about 110 MB)` })
    // Optional: a missing app never makes the packages row say something is missing.
    expect(row(not, 'deps')?.detail).not.toContain('The Golaam app')
  })
  test("its program is found where Electron writes it (path.txt), on every system", async () => {
    const { appInstalled } = await import('./setupState.ts')
    const golaam = fresh()
    const electron = join(golaam, 'app', 'node_modules', 'electron')
    expect(appInstalled(golaam)).toBe(false)
    mkdirSync(join(electron, 'dist', 'Electron.app', 'Contents', 'MacOS'), { recursive: true })
    writeFileSync(join(electron, 'path.txt'), 'Electron.app/Contents/MacOS/Electron')
    expect(appInstalled(golaam)).toBe(false)
    writeFileSync(join(electron, 'dist', 'Electron.app', 'Contents', 'MacOS', 'Electron'), '')
    expect(appInstalled(golaam)).toBe(true)
  })
})

describe('installed packages', () => {
  test('every Golaam folder whose package.json lists libraries is checked, with OpenCode itself', async () => {
    const { INSTALLED_PLACES } = await import('./setupState.ts')
    const { readdirSync, readFileSync, statSync } = await import('node:fs')
    const { dirname, relative, sep } = await import('node:path')
    const golaam = join(import.meta.dir, '..', '..')
    const folders: string[] = []
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        if (name === 'node_modules' || name.startsWith('.')) continue
        const p = join(dir, name)
        if (statSync(p).isDirectory()) walk(p)
        else if (name === 'package.json' && Object.keys(JSON.parse(readFileSync(p, 'utf8')).dependencies ?? {}).length) folders.push(relative(golaam, dirname(p)).split(sep).join('/'))
      }
    }
    walk(golaam)
    expect(INSTALLED_PLACES.map(p => p.dir).sort()).toEqual(['..', ...folders].sort())
  })
})

// Found by the fresh-install test: on a computer with Ollama and nothing else, "A way to answer prompts" said
// "no sign-in and no API key yet" while Ollama was answering. Local models are a way to answer.
describe('a way to answer prompts', () => {
  test('local models (Ollama) count; none at all: missing, with the one door', async () => {
    const home = fresh()
    const local = await detectSetupState({ home, localModels: async () => ['qwen2.5:7b'] })
    const row = local.checks.find(c => c.id === 'provider')!
    expect(row.status).not.toBe('missing')
    expect(row.detail).toContain('local models: qwen2.5:7b')
    const none = await detectSetupState({ home, localModels: async () => [] })
    expect(none.checks.find(c => c.id === 'provider')).toMatchObject({ status: 'missing', detail: 'no sign-in, no API key and no local models yet' })
  })
})

// Break-it M15 (2026-10-30, the Mac review): a Mac was told to run install.cmd, and Apple's python3 (a stub
// that only offers to install the developer tools) counted as Python ready: the row asked only whether the
// name was on PATH. Windows has the same trap (the Store's python3). Now: a Python that really runs, found
// the way Reach finds its own (reach.ts probePython).
describe('a Mac is told what a Mac has', () => {
  test("each system's own installer", () => {
    expect(installerCommand('win32')).toBe('golaam\\install.cmd')
    expect(installerCommand('darwin')).toBe('sh golaam/install.sh')
    expect(installerCommand('linux')).toBe('sh golaam/install.sh')
  })

  test('a python3 that only offers to install is not Python', async () => {
    const none = await detectSetupState({ home: fresh(), localModels: noLocal, python: async () => null })
    expect(row(none, 'python')).toMatchObject({ status: 'optional', detail: 'not installed — needed for /studio and /reach' })
    const one = await detectSetupState({ home: fresh(), localModels: noLocal, python: async () => 'python3' })
    expect(row(one, 'python')).toMatchObject({ status: 'ok', detail: 'available' })
  })

  test.skipIf(process.platform === 'win32')('the probe runs it: a stub that fails is not one; one that runs is', async () => {
    const dir = fresh()
    const stub = join(dir, 'python3')
    writeFileSync(stub, '#!/bin/sh\necho "xcode-select: note: No developer tools were found, requesting install." >&2\nexit 1\n')
    chmodSync(stub, 0o755)
    expect(await probePython(dir)).toBeNull()
    const real = join(dir, 'python3.12')
    writeFileSync(real, '#!/bin/sh\nexit 0\n')
    chmodSync(real, 0o755)
    expect(await probePython(dir)).toBe('python3.12')
  })
})
