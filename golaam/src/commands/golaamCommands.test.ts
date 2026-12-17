// /setup-golaam and /update-golaam: their reports, with the checks and the
// update engine faked. Nothing touches git, the network or a real home.
import { describe, expect, test } from 'bun:test'
import type { SetupCheck } from '../utils/setupState.ts'
import { detectSetupState } from '../utils/setupState.ts'
import type { UpdateState } from '../utils/updateState.ts'
import { setupText, updateText } from './golaamCommands.ts'

const state = (over: Partial<UpdateState> = {}): UpdateState => ({ behind: 0, ahead: 0, dirtyFiles: [], branch: 'main', upstream: 'origin/main', incoming: [], blockers: [], canFastForward: false, lockChanged: false, fetchSkipped: false, ...over })
const check = (id: string, status: SetupCheck['status'], fix?: string): SetupCheck => ({ id, label: id, status, detail: `${id} detail`, ...(fix ? { fix } : {}) })

describe('/setup-golaam', () => {
  test('all set: nothing to do; an update waiting is still said', () => {
    expect(setupText([check('bun', 'ok')], true)).toContain('Everything is set up. Nothing to do.')
    const waiting = setupText([check('bun', 'ok'), { id: 'update', label: 'Up to date', status: 'optional', detail: '3 updates available', fix: '/update-golaam' }], true)
    expect(waiting).toContain('Everything is set up, and 3 updates available.')
    expect(waiting).toContain('Get it with /update-golaam')
  })

  test("nothing can answer: the page's places, never the old /login", () => {
    const text = setupText([check('provider', 'missing', 'Settings > Accounts & models'), check('python', 'optional', 'winget install python')], false)
    expect(text).toContain('One thing is missing before Golaam can answer:')
    expect(text).toContain('Connect something under Settings > Accounts & models')
    expect(text).toContain('Optional, depending on how you want to use it:')
    expect(text).not.toContain('/login')
    expect(text).toContain('Related: /update-golaam')
  })

  // First-setup board v2 (found reading the report for it): the ChatGPT sign-in takes Plus or Pro (only ChatGPT
  // Web takes Free), and Groq's free tier is too small for one turn; the ways, by what you have, as the setup's.
  test('the ways to connect are true: ChatGPT Plus or Pro, no Groq, grouped by what you have', () => {
    const text = setupText([check('provider', 'missing', 'Settings > Accounts & models')], false)
    expect(text).not.toContain('Free included')
    expect(text).not.toContain('Groq')
    expect(text).toContain('Free                       Google Gemini, NVIDIA, OpenRouter')
    expect(text).toContain('I already pay for an AI    ChatGPT Plus or Pro, Claude Pro or Max, GitHub Copilot, or an API key')
    expect(text).toContain('On this computer           Ollama')
  })
})

describe('/update-golaam', () => {
  test('a copy installed without git (the one line on golaam.com, or a ZIP): run the line again, never "git clone" a private address', async () => {
    const text = await updateText('', { detect: async () => state({ blockers: ['not-a-git-checkout'] }) })
    expect(text).toContain(process.platform === 'win32' ? 'irm golaam.com/install.ps1 | iex' : 'curl -fsSL golaam.com/install.sh | sh')
    expect(text).toContain('your chats and settings stay')
    expect(text).not.toContain('git clone')
    expect(text).not.toContain('ms0563')
  })

  test("Golaam's public address only: no shipped file names the private repo", async () => {
    const { readdirSync, readFileSync, statSync } = await import('node:fs')
    const { join } = await import('node:path')
    const golaam = join(import.meta.dir, '..', '..')
    const hits: string[] = []
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        if (name === 'node_modules' || name.startsWith('.')) continue
        const p = join(dir, name)
        if (statSync(p).isDirectory()) walk(p)
        else if (/\.(ts|tsx|mjs|cjs|js|py|md|json|ps1|sh)$/.test(name) && readFileSync(p, 'utf8').includes(['ms0563', 'golaam-next'].join('/'))) hits.push(p.slice(golaam.length + 1))
      }
    }
    // What release.mjs ships from golaam/ (its builder folders and notes never do).
    for (const part of ['src', 'skills', 'plugins', 'engines', 'providers', 'web-ui', 'terminal', 'app', 'memory', 'keys', 'bots', 'commands']) {
      try { walk(join(golaam, part)) } catch { /* a part this copy does not have */ }
    }
    expect(hits).toEqual([])
  }, 30_000)

  test('up to date, with commits on this computer not on GitHub yet', async () => {
    expect(await updateText('', { detect: async () => state({ ahead: 2 }) })).toBe('Golaam is up to date: main matches origin/main.\n\n2 commits on this computer not on GitHub yet.')
  })

  test('asked without --yes: lists what is new and changes nothing', async () => {
    let applied = 0
    const text = await updateText('', { detect: async () => state({ behind: 2, incoming: ['abc Studio: shadows', 'def Reach: fix'], canFastForward: true }), apply: async () => { applied++; return { ok: true, message: '' } } })
    expect(text).toContain('2 new commits on origin/main:')
    expect(text).toContain('  abc Studio: shadows')
    expect(text).toContain('/update-golaam --yes')
    expect(text).toContain('Nothing has been changed yet.')
    expect(applied).toBe(0)
  })

  test('with --yes: fast-forward, then the packages, then how to restart', async () => {
    const steps: string[] = []
    const text = await updateText('--yes', {
      detect: async () => state({ behind: 1, incoming: ['abc new'], canFastForward: true }),
      apply: async () => { steps.push('apply'); return { ok: true, message: 'Updated abc → def.' } },
      install: async () => { steps.push('install'); return { ok: true, message: 'Packages installed.' } },
    })
    expect(steps).toEqual(['apply', 'install'])
    expect(text).toContain('Updated abc → def.\nPackages installed.')
    expect(text).toContain('Start Golaam again to run the new version: close its window (or press Ctrl+C in it), then run golaam.')
    expect(text).toContain('the update does not touch them')
  })

  test('changed files: says which, and how to keep or drop them; nothing runs', async () => {
    const text = await updateText('--yes', { detect: async () => state({ behind: 1, blockers: ['dirty'], dirtyFiles: ['golaam/notes.md'] }), apply: async () => { throw new Error('must not run') } })
    expect(text).toContain('This checkout has 1 changed file, which updating could overwrite, so nothing was changed.')
    expect(text).toContain('    golaam/notes.md')
    expect(text).toContain('1 update is waiting once that is sorted out.')
  })

  test('packages that fail after the update say how to finish', async () => {
    const text = await updateText('yes', { detect: async () => state({ behind: 1, canFastForward: true }), apply: async () => ({ ok: true, message: 'Updated a → b.' }), install: async () => ({ ok: false, message: "Installing OpenCode's packages failed: offline" }) })
    expect(text).toContain("Installing OpenCode's packages failed: offline")
    // Break-it M15: a Mac was told to run install.cmd. Each system is told its own installer.
    expect(text).toContain(`Run ${process.platform === 'win32' ? 'golaam\\install.cmd' : 'sh golaam/install.sh'} once to finish.`)
  })
})

describe('the setup checks say whether golaam-next is up to date, when asked', () => {
  test('updates waiting, up to date, or silent when it cannot tell; never asked by default', async () => {
    const row = async (s: Partial<UpdateState>) => (await detectSetupState({ updateCheck: true, detectUpdate: async () => state(s), localModels: async () => [] })).checks.find(c => c.id === 'update')
    expect(await row({ behind: 3 })).toEqual({ id: 'update', label: 'Up to date', status: 'optional', detail: '3 updates available', fix: '/update-golaam' })
    expect(await row({})).toEqual({ id: 'update', label: 'Up to date', status: 'ok', detail: 'main matches origin/main' })
    expect(await row({ blockers: ['offline'] })).toBeUndefined()
    let asked = 0
    await detectSetupState({ detectUpdate: async () => { asked++; return state() }, localModels: async () => [] })
    expect(asked).toBe(0)
    // Four full setup checks, each looking for installed programs: past the 5 s default on a busy run.
  }, 30_000)
})
