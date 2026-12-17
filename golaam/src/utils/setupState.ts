// ─────────────────────────────────────────────────────────────────────────────
// What is set up on this machine for golaam-next, and what is not
// ─────────────────────────────────────────────────────────────────────────────
// The old Golaam's setupState.ts (its own work): the same report shape
// ({id, label, status, detail, fix}), the same rules (detect, never change
// anything; "optional" for what only some people need; "missing" only when
// something needed is absent), and its sector rows as they were (python,
// pictures, voices, videos, studio, studio-video, jobsearch, reach). The rows
// about answering prompts are new: the old ones read the old program's
// provider router; golaam-next's answers come from OpenCode and its sign-ins.
// Shown in each sector's header and in full under Settings > About
// (web-ui/list-setup.mjs -> /api/setup). Never prints a key or a token: only
// whether one is there.
// ─────────────────────────────────────────────────────────────────────────────
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { platform } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { getConfigHomeDir } from '../../engines/home.ts'
import { PICTURE_ENGINES, isPictureEngineConnected } from '../../engines/pictureEngines.ts'
import { VIDEO_ENGINES, isVideoEngineConnected } from '../../engines/videoEngines.ts'
import { VOICE_ENGINES, isVoiceEngineConnected } from '../../engines/voiceEngines.ts'
import { parseDotenv } from '../../keys/store.mjs'
import { detectUpdateState, INSTALLED_PLACES, installerCommand, type UpdateState } from './updateState.ts'
import { findPython } from '../services/reach/reach.ts'
// @ts-ignore the page server's route, plain JavaScript: the one way Golaam asks Ollama for its models
import { ollamaModels } from '../../web-ui/routes/ollama.mjs'

export type CheckStatus = 'ok' | 'missing' | 'optional'

export type SetupCheck = {
  id: string
  label: string
  status: CheckStatus
  /** What is true right now — shown whether the check passed or failed. */
  detail: string
  /** How to resolve it. Absent when `status` is `ok`. */
  fix?: string
}

export type SetupState = {
  checks: SetupCheck[]
  /** True when nothing required is missing. Optional gaps do not count. */
  ready: boolean
}

/** This checkout: golaam/ and the repository holding it. */
const GOLAAM_DIR = fileURLToPath(new URL('../..', import.meta.url))

/** Where the installer puts libraries: one list, shared with /update-golaam (updateState.ts). */
export { INSTALLED_PLACES }

/**
 * Whether the app's program is there: Electron writes path.txt (electron.exe, Electron.app/…, electron) once
 * its install.js has fetched it into dist, the same on every system.
 */
export function appInstalled(golaamDir = GOLAAM_DIR): boolean {
  const electron = join(golaamDir, 'app', 'node_modules', 'electron')
  try {
    return existsSync(join(electron, 'dist', readFileSync(join(electron, 'path.txt'), 'utf8').trim()))
  } catch {
    return false
  }
}

/** `which`, without throwing. */
function onPath(bin: string): boolean {
  try {
    execFileSync(platform() === 'win32' ? 'where' : 'which', [bin], { stdio: 'ignore', timeout: 3000, windowsHide: true })
    return true
  } catch {
    return false
  }
}

/** Does this command run and exit 0? Never throws. */
function succeeds(cmd: string, args: string[]): boolean {
  try {
    execFileSync(cmd, args, { stdio: 'ignore', timeout: 3000, windowsHide: true })
    return true
  } catch {
    return false
  }
}

/** The install command for a package, per platform. */
export function installHint(pkg: 'python' | 'chrome' | 'latex' | 'ffmpeg' | 'yt-dlp'): string {
  const p = platform()
  if (pkg === 'chrome') {
    if (p === 'darwin') return 'brew install --cask google-chrome'
    if (p === 'win32') return 'winget install --id Google.Chrome -e'
    return 'install Google Chrome, Microsoft Edge or Brave'
  }
  // lualatex, not pdflatex: the job-search CV templates compile with it.
  if (pkg === 'latex') {
    if (p === 'darwin') return 'brew install --cask mactex-no-gui'
    if (p === 'win32') return 'winget install --id MiKTeX.MiKTeX -e'
    return 'sudo apt install texlive-luatex texlive-latex-extra texlive-fonts-extra'
  }
  if (pkg === 'ffmpeg') {
    if (p === 'darwin') return 'brew install ffmpeg'
    if (p === 'win32') return 'winget install --id Gyan.FFmpeg -e'
    return 'sudo apt install ffmpeg'
  }
  if (pkg === 'yt-dlp') {
    if (p === 'darwin') return 'brew install yt-dlp'
    if (p === 'win32') return 'winget install yt-dlp'
    return 'sudo apt install yt-dlp'
  }
  if (p === 'darwin') return 'brew install python@3.12'
  if (p === 'win32') return 'winget install --id Python.Python.3.12 -e'
  return 'sudo apt install python3.12'
}

/** Names saved in golaam-next's key file (Settings > Keys). Names only. */
function savedKeyNames(home: string): string[] {
  try {
    return Object.keys(parseDotenv(readFileSync(join(home, '.env'), 'utf8')))
  } catch {
    return []
  }
}

/** What OpenCode is signed in to (its own sign-ins: ChatGPT Plus/Pro, Copilot). Provider ids only. */
function openCodeSignIns(home: string): string[] {
  try {
    const auth = JSON.parse(readFileSync(join(home, 'opencode', 'data', 'opencode', 'auth.json'), 'utf8')) as Record<string, unknown>
    return Object.keys(auth)
  } catch {
    return []
  }
}

const SIGN_IN_NAMES: Record<string, string> = { openai: 'ChatGPT Plus/Pro', 'github-copilot': 'GitHub Copilot' }

/** Keys that are for Golaam's own tools and engines, not for answering prompts. */
const TOOL_KEYS = /^(SERPER|EXA|PEXELS|PIXABAY|COVERR|TELEGRAM)_|_BOT_TOKEN$/

export type SetupOptions = {
  /** The provider and model the page's pickers will use, when it says. */
  provider?: string
  model?: string
  home?: string
  /** The local models this computer has (Ollama; web-ui/routes/ollama.mjs). Tests hand in their own. */
  localModels?: () => Promise<string[]>
  /** A Python that runs (services/reach/reach.ts findPython). Tests hand in their own. */
  python?: () => Promise<string | null>
  /** Whether the app's program is there (appInstalled). */
  app?: () => boolean
  /**
   * Also say whether a newer golaam-next is on GitHub (utils/updateState.ts).
   * It needs the network (a git fetch, 3 s at most), so it is asked for:
   * Settings > About and /setup-golaam do; tests do not.
   */
  updateCheck?: boolean
  detectUpdate?: (fetchTimeoutMs: number) => Promise<UpdateState>
}

/**
 * Inspect the machine and report what is set up, ordered as a user would work
 * through it: runtime, then a way to answer a prompt, then the sectors.
 */
/** What the last Check now found (board E; web-ui/routes/connection-check.mjs), per provider. */
type ConnectionCheck = { name: string; ok: boolean; at?: number; words?: string }
function readConnectionChecks(home: string): { at: number; results: Record<string, ConnectionCheck> } {
  try {
    const kept = JSON.parse(readFileSync(join(home, 'connection-checks.json'), 'utf8')) as { at?: number; results?: Record<string, ConnectionCheck> }
    return { at: Number(kept.at) || 0, results: kept.results && typeof kept.results === 'object' ? kept.results : {} }
  } catch {
    return { at: 0, results: {} }
  }
}
/** 09:41, this computer's time. */
const clock = (ms: number) => {
  const d = new Date(ms)
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

export async function detectSetupState({ provider, model, home = getConfigHomeDir(), updateCheck = false, detectUpdate = detectUpdateState, localModels = () => ollamaModels(), python = findPython, app = () => appInstalled() }: SetupOptions = {}): Promise<SetupState> {
  const checks: SetupCheck[] = []
  const win = platform() === 'win32'

  // --- Runtime -------------------------------------------------------------
  checks.push({ id: 'bun', label: 'Bun runtime', status: 'ok', detail: `running on Bun ${process.versions.bun ?? '(unknown version)'}` })

  const missingDeps = INSTALLED_PLACES.filter(p => !p.optional && !existsSync(join(GOLAAM_DIR, p.dir, 'node_modules')))
  checks.push({
    id: 'deps',
    label: 'Installed packages',
    status: missingDeps.length ? 'missing' : 'ok',
    detail: missingDeps.length ? `not installed: ${missingDeps.map(p => p.what).join(', ')}` : 'Golaam, its engine, plugins and engines, and Claude on the plan',
    fix: missingDeps.length ? `run the installer again (${installerCommand()}), or bun install in: ${missingDeps.map(p => p.dir === '..' ? 'the checkout' : `golaam/${p.dir}`).join(', ')}` : undefined,
  })

  // The app (step 9): its own window; without it Golaam opens in Edge's (or a browser's) window instead.
  checks.push(app()
    ? { id: 'app', label: 'The Golaam app', status: 'ok', detail: 'Golaam opens in its own window' }
    : { id: 'app', label: 'The Golaam app', status: 'optional', detail: 'not installed: Golaam opens in a browser window instead', fix: `run the installer again (${installerCommand()}); it downloads the app once (about 110 MB)` })

  // --- Somewhere to send a prompt -----------------------------------------
  const keys = savedKeyNames(home)
  const answerKeys = keys.filter(name => !TOOL_KEYS.test(name))
  // A key by name: this process's environment, else the key file.
  const hasKey = (name: string) => Boolean(process.env[name]?.trim()) || keys.includes(name)
  const signedIn: string[] = []
  if (existsSync(join(home, 'claude-plan.env'))) signedIn.push('Claude (your plan)')
  let chatgptWeb = false
  try {
    const { readChatGptWebAccount } = await import('../services/chatgptWeb/accountState.ts')
    chatgptWeb = Boolean(readChatGptWebAccount())
  } catch {
    /* storage unavailable: reported as not signed in */
  }
  if (chatgptWeb) signedIn.push('ChatGPT Web')
  for (const id of openCodeSignIns(home)) signedIn.push(SIGN_IN_NAMES[id] ?? id)
  // Local models (Ollama) answer too: a computer with only Ollama was told it had no way to answer
  // (found by the fresh-install test, 2026-10-29).
  const local = await localModels().catch(() => [] as string[])
  const canAnswer = signedIn.length > 0 || answerKeys.length > 0 || local.length > 0
  checks.push({
    id: 'keys',
    label: 'Keys',
    status: keys.length ? 'ok' : 'optional',
    detail: keys.length ? `${keys.length} saved` : 'none saved — only needed for API-key providers and some tools',
    fix: keys.length ? undefined : 'Settings > Keys',
  })
  // Board E "Ready means it answers": OK only for what answered when last asked
  // (web-ui/routes/connection-check.mjs: Check now, a key saved, /setup-golaam).
  const checked = readConnectionChecks(home)
  const results = Object.values(checked.results)
  const answered = results.filter(r => r.ok).map(r => r.name)
  const failing = results.filter(r => !r.ok).map(r => `${r.name} (${r.words ?? 'did not answer'})`)
  const there = [signedIn.length ? `signed in: ${signedIn.join(', ')}` : null, answerKeys.length ? `${answerKeys.length} API key${answerKeys.length === 1 ? '' : 's'}` : null, local.length ? `local models: ${local.join(', ')}` : null].filter(Boolean).join(' · ')
  checks.push(
    !canAnswer
      ? { id: 'provider', label: 'A way to answer prompts', status: 'missing', detail: 'no sign-in, no API key and no local models yet', fix: 'Settings > Accounts & models (or an API key in Settings > Keys)' }
      : !checked.at
        ? { id: 'provider', label: 'A way to answer prompts', status: 'optional', detail: `${there} · not checked yet`, fix: 'Check now on the Connections card, or /setup-golaam' }
        : {
            id: 'provider',
            label: 'A way to answer prompts',
            status: answered.length ? 'ok' : 'missing',
            detail: `${answered.length ? `answered at ${clock(checked.at)}: ${answered.join(', ')}` : `none answered at ${clock(checked.at)}`}${failing.length ? ` · not answering: ${failing.join(', ')}` : ''}`,
            fix: answered.length ? undefined : 'Settings > Accounts & models',
          },
  )

  // ChatGPT Web needs a program instead of a key: a Chromium browser it runs
  // in, out of sight. Missing only for someone signed in with no such browser.
  {
    let browser: { name: string } | undefined
    try {
      const { findChatGptWebBrowser } = await import('../services/chatgptWeb/browserHost.ts')
      browser = findChatGptWebBrowser()
    } catch {
      browser = undefined
    }
    checks.push({
      id: 'chatgpt',
      label: 'ChatGPT Web (any plan, Free included)',
      status: browser && chatgptWeb ? 'ok' : !browser && chatgptWeb ? 'missing' : 'optional',
      detail: !browser
        ? 'needs Google Chrome, Microsoft Edge or Brave, and none was found'
        : chatgptWeb
          ? `signed in; it runs in ${browser.name}, out of sight`
          : `not connected; it would run in ${browser.name}, out of sight`,
      fix: !browser ? installHint('chrome') : chatgptWeb ? undefined : 'Settings > Accounts & models > ChatGPT Web',
    })
  }
  if (chatgptWeb) {
    let toolsOn = false
    let turnedOff = false
    try {
      const { readTunnelSetup, tunnelKeyPath } = await import('../services/chatgptWeb/tunnelSetup.ts')
      const tunnel = readTunnelSetup()
      toolsOn = Boolean(tunnel?.toolsEnabled) && existsSync(tunnelKeyPath())
      turnedOff = Boolean(tunnel && !tunnel.toolsEnabled)
    } catch {
      /* not set up */
    }
    checks.push({
      id: 'chatgpt-tools',
      label: "ChatGPT Web's tools",
      status: toolsOn ? 'ok' : 'optional',
      detail: toolsOn ? 'on — ChatGPT can read and edit files through Golaam' : turnedOff ? 'turned off' : 'not set up — ChatGPT answers without touching your files',
      fix: toolsOn ? undefined : "Settings > Accounts & models > ChatGPT Web > Set up ChatGPT's tools",
    })
  }

  // Which model will answer: the page's pickers when it says; otherwise
  // what a background task would use (the model the user last chatted with).
  {
    let chosen = provider && model ? `${provider} — ${model}` : ''
    let chosenProvider = provider && model ? provider : ''
    if (!chosen) {
      try {
        const last = JSON.parse(readFileSync(join(home, 'activity', 'last-model.json'), 'utf8')) as { provider?: string; model?: string }
        if (last.provider && last.model) {
          chosen = `${last.provider} — ${last.model} (the last one used)`
          chosenProvider = last.provider
        }
      } catch {
        /* none yet */
      }
    }
    // Board E: the one picked did not answer when last asked.
    const notAnswering = chosenProvider ? checked.results[chosenProvider] : undefined
    checks.push(
      notAnswering && !notAnswering.ok
        ? { id: 'selected', label: 'Model that will answer', status: 'missing', detail: `${chosen} · ${notAnswering.words ?? 'did not answer'} at ${clock(notAnswering.at ?? checked.at)}`, fix: 'Settings > Accounts & models' }
        : {
            id: 'selected',
            label: 'Model that will answer',
            status: chosen ? 'ok' : canAnswer ? 'optional' : 'missing',
            // Never the engine's own name on a screen ("OpenCode's default", seen on a fresh install's last screen).
            detail: chosen || (canAnswer ? "none picked yet: Golaam's engine picks one" : 'none yet: connect an AI first'),
            fix: chosen ? undefined : canAnswer ? 'pick one in the model menu' : undefined,
          },
    )
  }

  // Being up to date is part of being set up (the old Golaam's row): never
  // "missing" (old is not broken), and silent when it cannot tell.
  if (updateCheck) {
    try {
      const upd = await detectUpdate(3000)
      if (upd.behind > 0) {
        checks.push({ id: 'update', label: 'Up to date', status: 'optional', detail: `${upd.behind} update${upd.behind === 1 ? '' : 's'} available`, fix: '/update-golaam' })
      } else if (upd.blockers.length === 0) {
        checks.push({ id: 'update', label: 'Up to date', status: 'ok', detail: upd.fetchSkipped ? `${upd.branch} matches ${upd.upstream} as of the last check` : `${upd.branch} matches ${upd.upstream}` })
      }
    } catch {
      // Never let the update question break the report.
    }
  }

  // --- Optional extras -----------------------------------------------------
  // Studio's imaging and Reach's fetchers both need Python.
  // One that RUNS (break-it M15): Apple's python3 without the developer tools, and Windows' Store
  // python3, are on PATH but only offer to install; found the way Reach finds its own.
  const hasPython = Boolean(await python().catch(() => null))
  checks.push({
    id: 'python',
    label: 'Python (studio, reach)',
    status: hasPython ? 'ok' : 'optional',
    detail: hasPython ? 'available' : 'not installed — needed for /studio and /reach',
    fix: hasPython ? undefined : installHint('python'),
  })

  // Coding: a C/C++ compiler decides the status; Java is only reported. On a
  // Mac, g++ and javac exist as stubs that offer an install.
  const mac = platform() === 'darwin'
  const cxx = mac ? (succeeds('xcode-select', ['-p']) ? 'clang++' : null) : (['g++', 'clang++', 'cl'].find(bin => onPath(bin)) ?? null)
  const hasJava = mac ? succeeds('/usr/libexec/java_home', []) : onPath('javac')
  const codingReady = [...(cxx ? [`C/C++ (${cxx})`] : []), ...(hasJava ? ['Java'] : []), ...(hasPython ? ['Python'] : [])]
  checks.push({
    id: 'coding',
    label: 'Coding tools',
    status: cxx ? 'ok' : 'optional',
    detail: codingReady.length ? `available: ${codingReady.join(', ')}` : 'no compiler found',
    fix: cxx ? undefined : mac ? 'xcode-select --install' : win ? 'winget install --id BrechtSanders.WinLibs.POSIX.UCRT -e' : 'sudo apt install build-essential',
  })

  // Pictures, voices and video, from the engine tables MakePicture, MakeSpeech
  // and MakeVideo themselves use, so a report and a picker cannot disagree.
  {
    const connected = PICTURE_ENGINES.filter(isPictureEngineConnected)
    const free = PICTURE_ENGINES.find(engine => engine.free)
    checks.push({
      id: 'pictures',
      label: 'Pictures (chat, /studio-generate)',
      status: connected.length ? 'ok' : 'optional',
      detail: connected.length ? connected.map(e => `${e.label}${e.free ? ' (free)' : ''}`).join(', ') : `no picture engine connected${free ? `; ${free.label} is free` : ''}`,
      fix: connected.length ? undefined : 'Settings > Pictures',
    })
  }
  {
    const connected = VOICE_ENGINES.filter(isVoiceEngineConnected)
    const free = VOICE_ENGINES.find(engine => engine.free)
    checks.push({
      id: 'voices',
      label: 'Voices (reading aloud)',
      status: connected.length ? 'ok' : 'optional',
      detail: connected.length ? connected.map(e => `${e.label}${e.free ? ' (free)' : ''}`).join(', ') : `no voice engine connected${free ? `; ${free.label} is free` : ''}`,
      fix: connected.length ? undefined : 'Settings > Voices',
    })
  }
  {
    const connected = VIDEO_ENGINES.filter(isVideoEngineConnected)
    checks.push({
      id: 'videos',
      label: 'Video (chat)',
      // Every video engine is paid, so "connected" means a key exists, never
      // that a video will succeed.
      status: connected.length ? 'ok' : 'optional',
      detail: connected.length ? `${connected.map(e => e.label).join(', ')} — paid, and each video asks first` : 'no video engine connected; every one is paid',
      fix: connected.length ? undefined : 'Settings > Videos',
    })
  }

  // --- Sectors -------------------------------------------------------------
  // Each reports its own readiness; all optional: someone who never edits a
  // photo should not be told their machine is incomplete.
  const studioDir = join(home, 'studio')
  const studioReady = existsSync(join(studioDir, 'venv', win ? 'Scripts/python.exe' : 'bin/python'))
  // Half-installed is a real state: /studio-setup seeds brand/ and helpers/
  // before it builds the venv, so a failed run leaves the files and no tools.
  const studioSeeded = existsSync(join(studioDir, 'helpers'))
  let brandFilled = false
  if (studioReady) {
    try {
      brandFilled = !readFileSync(join(studioDir, 'brand', '01-shop-profile.md'), 'utf8').includes('[SHOP_NAME]')
    } catch {
      /* unreadable or absent — treated as unfilled */
    }
  }
  checks.push({
    id: 'studio',
    label: 'Studio (photos and video)',
    status: studioReady && brandFilled ? 'ok' : 'optional',
    detail: !studioReady
      ? studioSeeded
        ? 'partly set up — files are in place, but the imaging venv is missing'
        : 'not set up — imaging tools not installed'
      : brandFilled
        ? 'ready, shop profile filled in'
        : 'tools installed, but the shop profile is empty',
    fix: studioReady && brandFilled ? undefined : '/studio-setup',
  })

  // Video is a separate question from imaging: ffmpeg is a system program, and
  // edge-tts lands in the same venv.
  const videoExtras: string[] = []
  if (!onPath('ffmpeg')) videoExtras.push(`ffmpeg (${installHint('ffmpeg')})`)
  if (studioReady && !existsSync(join(studioDir, 'venv', win ? 'Lib' : 'lib'))) videoExtras.push('edge-tts for narration')
  const hasFootageKey = ['PEXELS_API_KEY', 'PIXABAY_API_KEY', 'COVERR_API_KEY'].some(k => hasKey(k))
  checks.push({
    id: 'studio-video',
    label: 'Studio video (/studio-video, /studio-short)',
    status: videoExtras.length ? 'optional' : 'ok',
    detail: videoExtras.length
      ? `needs: ${videoExtras.join(', ')}`
      : hasFootageKey
        ? 'ready — ffmpeg present, stock footage configured'
        : 'ready — ffmpeg present; stock footage needs a free key (PEXELS_API_KEY), or bring your own clips',
    fix: videoExtras.length ? '/studio-setup video' : undefined,
  })

  // Job search compiles CVs and letters with lualatex, and research saves its
  // PDFs with it (board "Save as PDF, Word or Markdown"); without it those PDFs
  // do not appear, and everything else (Word, Markdown) still works.
  const hasLatex = onPath('lualatex')
  checks.push({
    id: 'jobsearch',
    label: 'Job search (CV and letter PDFs)',
    status: hasLatex ? 'ok' : 'optional',
    detail: hasLatex ? 'ready — LaTeX (lualatex) present, for CVs, letters and research PDFs' : 'works — but CVs and letters stay .tex, and research saves as Word or Markdown only, until LaTeX is installed',
    fix: hasLatex ? undefined : installHint('latex'),
  })

  // Reach needs nothing installed (standard-library helpers), so this reports
  // what would improve it.
  const reachExtras: string[] = []
  if (!onPath('yt-dlp')) reachExtras.push('yt-dlp for video subtitles')
  if (!hasKey('EXA_API_KEY')) reachExtras.push('EXA_API_KEY for semantic search')
  checks.push({
    id: 'reach',
    label: 'Reach (reading the web)',
    status: reachExtras.length ? 'optional' : 'ok',
    detail: reachExtras.length ? `works now — could also have: ${reachExtras.join(', ')}` : 'ready, all optional extras present',
    fix: reachExtras.length ? '/reach-doctor' : undefined,
  })

  return { checks, ready: !checks.some(c => c.status === 'missing') }
}
