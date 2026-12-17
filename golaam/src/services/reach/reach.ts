// ─────────────────────────────────────────────────────────────────────────────
// Reach for golaam-next: the ReachFetch tool, and a page watch's fallback
// ─────────────────────────────────────────────────────────────────────────────
// The old Golaam's reach skill (its src/skills/bundled/reach.ts and
// src/tools/WebSearchTool/ReachFetchTool.ts: the Python probe, the tool's
// words, how fetch.py is run and read). Its design is agent-reach's (MIT,
// golaam/skills/reach/ATTRIBUTION.md).
//
// One change of place: the old Golaam copied the helpers into a folder in its
// home so a user could edit them. golaam-next's helpers stay in the skill's
// own folder (golaam/skills/reach/helpers), where OpenCode shows the /reach
// skill and the model finds them; there is no second copy to keep current.
// ─────────────────────────────────────────────────────────────────────────────
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'

/** The reach skill's folder (its SKILL.md and helpers/). */
export const REACH_DIR = fileURLToPath(new URL('../../../skills/reach', import.meta.url))

export const REACH_FETCH_SCRIPT = join(REACH_DIR, 'helpers', 'fetch.py')

/** Interpreters to try, newest-supported first. Mirrors reach's own probe. */
const PYTHONS = ['python3.13', 'python3.12', 'python3.11', 'python3', 'python', 'py']

let cachedPython: string | null | undefined

/**
 * The first interpreter that RUNS, asked afresh (`path`: a PATH to look in, for tests).
 *
 * Probed by running it rather than by name: on Windows `python3` resolves to a
 * Microsoft Store stub that prints an advert and exits non-zero, and on a Mac
 * without the developer tools /usr/bin/python3 only offers to install them
 * (break-it M15). Golaam's setup check asks this too (setupState.ts).
 */
export async function probePython(path?: string): Promise<string | null> {
  for (const candidate of PYTHONS) {
    const ok = await new Promise<boolean>(resolve => {
      try {
        const child = spawn(candidate, ['-c', 'print(1)'], { stdio: 'ignore', windowsHide: true, ...(path !== undefined ? { env: { ...process.env, PATH: path } } : {}) })
        child.on('error', () => resolve(false))
        child.on('close', code => resolve(code === 0))
      } catch {
        resolve(false)
      }
    })
    if (ok) return candidate
  }
  return null
}

/** Locate a usable interpreter, once. */
export async function findPython(): Promise<string | null> {
  if (cachedPython !== undefined) return cachedPython
  cachedPython = await probePython()
  return cachedPython
}

export const REACH_BACKENDS = ['auto', 'jina', 'ghapi', 'hnapi', 'redditjson', 'rsslib', 'ytdlp'] as const
export type ReachBackend = (typeof REACH_BACKENDS)[number]

export const REACH_FETCH_DESCRIPTION = [
  'Read a web page, feed, repository or video that a plain fetch cannot reach.',
  '',
  'Try WebFetch FIRST. It is cheaper and handles most pages.',
  '',
  'Use ReachFetch when WebFetch fails in a way that is about access rather than the address: a 403, a login wall, "unable to fetch", or a page that returns a bot-check or cookie banner instead of its content. A bot-check often arrives with HTTP 200, so judge the BODY, not the status.',
  '',
  'It routes by URL through an ordered list of backends and falls through when one is blocked — a reader service that executes JavaScript, the GitHub and Hacker News APIs, Reddit JSON, RSS parsing, yt-dlp for video subtitles. `backend: "jina"` forces the reader, which is the one to reach for against a bot-check.',
  '',
  'Needs no API key. For a site that needs the user signed in, use the Browser tool.',
  '',
  'This reads pages; it does not search. To FIND a page use a web search: SerperSearch (exact names, error strings, figures) or ExaSearch (questions, concepts), when they are offered.',
].join('\n')

// Every field on both sides: this tsconfig is not strict, where `ok` alone does not narrow.
export type ReachResult = { ok: true; backend: string; content: string; error?: undefined } | { ok: false; error: string; backend?: undefined; content?: undefined }

type Run = (python: string, args: string[], signal?: AbortSignal) => Promise<{ out: string; err: string; code: number | null }>

/** fetch.py, run without a shell (a path with a space survives), stopped on abort. */
const runScript: Run = (python, args, signal) =>
  new Promise((resolve, reject) => {
    const child = spawn(python, args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
    let out = ''
    let err = ''
    child.stdout.on('data', d => (out += d))
    child.stderr.on('data', d => (err += d))
    child.on('error', reject)
    const onAbort = () => child.kill()
    signal?.addEventListener('abort', onAbort, { once: true })
    const timer = setTimeout(() => child.kill(), 120_000)
    child.on('close', code => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
      resolve({ out, err, code })
    })
  })

/**
 * Read one address through Reach. A failure is a sentence, never a throw:
 * fetch.py names the block it hit, which is what lets the model tell "this
 * page is login-walled" from "this URL is wrong".
 */
export async function reachRead(
  url: string,
  { backend, signal, python, run = runScript }: { backend?: ReachBackend; signal?: AbortSignal; python?: string | null; run?: Run } = {},
): Promise<ReachResult> {
  const interpreter = python === undefined ? await findPython() : python
  if (!interpreter) {
    return {
      ok: false,
      error: 'ReachFetch needs Python 3.11+ on PATH. Install it, or use WebFetch. (macOS: brew install python@3.12 · Windows: winget install --id Python.Python.3.12 -e · Linux: sudo apt install python3)',
    }
  }
  const args = [REACH_FETCH_SCRIPT, '--url', url]
  if (backend && backend !== 'auto') args.push('--backend', backend)
  let result: Awaited<ReturnType<Run>>
  try {
    result = await run(interpreter, args, signal)
  } catch (error) {
    return { ok: false, error: `Reach could not start: ${error instanceof Error ? error.message : String(error)}` }
  }
  // fetch.py reports a failure as JSON on stdout and still exits 1: that JSON
  // is the only sentence saying what went wrong.
  if (!result.out.trim()) return { ok: false, error: result.err.trim().slice(-400) || `fetch.py exited ${result.code}` }
  let parsed: { ok?: boolean; backend?: string; content?: unknown; error?: string; [k: string]: unknown }
  try {
    parsed = JSON.parse(result.out)
  } catch {
    return { ok: false, error: `ReachFetch returned unparseable output: ${result.out.slice(0, 200)}` }
  }
  if (!parsed.ok) return { ok: false, error: parsed.error || 'ReachFetch could not read that page' }
  // jina gives `content`; the API backends give fields (items, a repo's facts): those are the content.
  const { ok: _ok, backend: used, ...rest } = parsed
  const content = typeof parsed.content === 'string' ? parsed.content : JSON.stringify(rest, null, 2)
  if (!content.trim()) return { ok: false, error: 'ReachFetch could not read that page' }
  return { ok: true, backend: used ?? 'auto', content }
}

/** What the model reads: the backend named, so it knows the page was rendered rather than fetched plainly. */
export async function reachFetch(args: { url: string; backend?: ReachBackend }, options: { signal?: AbortSignal; python?: string | null; run?: Run } = {}): Promise<string> {
  const result = await reachRead(args.url, { ...options, backend: args.backend })
  return result.ok ? `Read via ${result.backend}:\n\n${result.content}` : result.error
}

export type ReachRoute = { channel: string | null; backends: string[] }
const routes = new Map<string, Promise<ReachRoute>>()

/**
 * Which channel a URL belongs to and the backends Reach lists for it, in order
 * (fetch.py --route, channels.py: the one place that list lives). Asked once
 * per site. "webfetch" and "browser" are Golaam's own (its fetch, its browser);
 * the rest run through fetch.py. No Python: an ordinary page's order.
 */
export function reachRoute(url: string, { python, run = runScript }: { python?: string | null; run?: Run } = {}): Promise<ReachRoute> {
  let site = url
  try {
    site = new URL(url).hostname.toLowerCase()
  } catch {
    /* not a URL: ask with it as it is */
  }
  const known = routes.get(site)
  if (known) return known
  const asked = (async (): Promise<ReachRoute> => {
    const fallback = { channel: 'web', backends: ['webfetch', 'jina'] }
    const interpreter = python === undefined ? await findPython() : python
    if (!interpreter) return { channel: 'web', backends: ['webfetch'] }
    try {
      const result = await run(interpreter, [REACH_FETCH_SCRIPT, '--route', url])
      const parsed = JSON.parse(result.out) as { ok?: boolean; channel?: string | null; backends?: unknown }
      if (!parsed.ok || !Array.isArray(parsed.backends) || !parsed.backends.length) return fallback
      return { channel: parsed.channel ?? null, backends: parsed.backends.map(String) }
    } catch {
      return fallback
    }
  })()
  routes.set(site, asked)
  return asked
}
