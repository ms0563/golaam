import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)

/**
 * Is there a newer golaam-next, and can this checkout safely take it?
 *
 * golaam-next: the old Golaam's updateState.ts (its own work), for this
 * checkout (the repository holding golaam/), used by /update-golaam, the
 * setup checks' "up to date" row and Settings > About. One change: the old
 * launchers reinstalled packages on the next start; golaam-next's do not, so
 * applyUpdate installs them itself (installPackages). The notes below about
 * src/cli/update.ts and the launchers describe the old program.
 *
 * Golaam is not published to npm, so the inherited updater in `src/cli/update.ts`
 * can never do anything here — it detects that and prints `git pull`. This module
 * is the actual update: a git checkout is the distribution mechanism, so updating
 * is fetch, inspect, fast-forward.
 *
 * The rule this is built around: **only ever fast-forward.** A merge or rebase
 * can conflict, and a conflict inside a slash command leaves someone who does not
 * use git staring at a half-merged tree with no idea what happened. If the update
 * is not a clean fast-forward we stop and explain, rather than attempt to be
 * clever. Everything destructive stays the user's decision.
 *
 * Dependencies and the bundle are deliberately NOT handled here. Both launchers
 * already reinstall when `bun.lock` changes and rebuild `dist/` when sources are
 * newer (run-golaam.sh:88-121, run-golaam.ps1:256-316), so the correct final step
 * is always "restart Golaam" — identical on macOS and Windows, and it cannot
 * drift from what the launchers actually do.
 */

export type UpdateBlocker =
  | 'not-a-git-checkout'
  | 'git-missing'
  | 'no-remote'
  | 'no-upstream'
  | 'offline'
  | 'dirty'
  | 'diverged'
  | 'detached'

export type UpdateState = {
  /** Commits on the remote that this checkout does not have. */
  behind: number
  /** Local commits not pushed. Non-zero means a fast-forward is impossible. */
  ahead: number
  /** Files modified or untracked in the working tree. */
  dirtyFiles: string[]
  /** Current branch, or null when HEAD is detached. */
  branch: string | null
  /** e.g. `origin/main`. */
  upstream: string | null
  /** Short subject lines of the incoming commits, newest first. Capped. */
  incoming: string[]
  /** Why an update cannot proceed. Empty when it can. */
  blockers: UpdateBlocker[]
  /** True when there is something to pull and nothing preventing it. */
  canFastForward: boolean
  /** Set when the incoming commits touch dependencies. */
  lockChanged: boolean
  /**
   * True when the network fetch did not complete, so `behind` reflects the last
   * known remote ref rather than a fresh check. Only possible for callers that
   * pass a short timeout.
   */
  fetchSkipped: boolean
}

/** This checkout: the repository holding golaam/ (this file is golaam/src/utils/). */
export function repoRoot(): string {
  return resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..')
}

/**
 * Run git and return stdout, or null on any failure.
 *
 * Never throws: every caller here treats "could not determine" as a blocker to
 * report, not an exception to propagate. A slash command that crashes on a
 * missing remote is worse than one that says the remote is missing.
 */
async function git(
  root: string,
  args: string[],
  timeout = 15000,
  /**
   * Return stdout exactly as git wrote it. Needed for `status --porcelain`,
   * whose format is a two-character status field then a space — so an unstaged
   * modification begins with a literal space (`" M path"`). Trimming ate that
   * space on the first line only, which silently turned `src/cli/update.ts`
   * into `rc/cli/update.ts` in the report.
   */
  raw = false,
): Promise<string | null> {
  try {
    const { stdout } = await execFileAsync('git', args, {
      cwd: root,
      timeout,
      windowsHide: true,
      // A pull that prompts for credentials would hang the REPL forever with no
      // visible prompt. Fail instead, and let the user run git themselves.
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0' },
    })
    return raw ? stdout : stdout.trim()
  } catch {
    return null
  }
}

/**
 * Inspect the checkout against its remote.
 *
 * Performs a `git fetch` (network, read-only) but never modifies the working
 * tree — inspection and mutation are separate so the report can be shown and
 * confirmed before anything changes.
 */
export async function detectUpdateState(
  /**
   * How long the network fetch may take. Measured against GitHub over ordinary
   * home wifi, a fetch on this repo is ~4.5s — so a caller that is merely
   * mentioning updates in passing (`/setup-golaam`) must bound it, while a
   * caller whose entire purpose is updating (`/update-golaam`) should wait.
   *
   * On timeout the fetch is skipped and comparison falls back to the last known
   * remote ref, which is honest: it reports what this checkout last saw rather
   * than inventing a result or failing.
   */
  fetchTimeoutMs = 60000,
  root = repoRoot(),
): Promise<UpdateState> {
  const blockers: UpdateBlocker[] = []
  const state: UpdateState = {
    behind: 0,
    ahead: 0,
    dirtyFiles: [],
    branch: null,
    upstream: null,
    incoming: [],
    blockers,
    canFastForward: false,
    lockChanged: false,
    fetchSkipped: false,
  }

  if (!existsSync(join(root, '.git'))) {
    blockers.push('not-a-git-checkout')
    return state
  }

  // `git --version` distinguishes "git is not installed" from "this is not a
  // repo" — different problems with different fixes, and a fresh Mac can hit
  // the first one (git arrives with the Xcode command line tools).
  if ((await git(root, ['--version'], 5000)) === null) {
    blockers.push('git-missing')
    return state
  }

  const branch = await git(root, ['rev-parse', '--abbrev-ref', 'HEAD'])
  state.branch = branch && branch !== 'HEAD' ? branch : null
  if (!state.branch) blockers.push('detached')

  const remotes = await git(root, ['remote'])
  if (!remotes) {
    blockers.push('no-remote')
    return state
  }

  // Untracked files count as dirty: `git merge --ff-only` will refuse to
  // overwrite an untracked file that the incoming commits add, and that failure
  // is much clearer reported up front than as raw git output mid-update.
  const status = await git(root, ['status', '--porcelain'], 15000, true)
  state.dirtyFiles = (status ?? '')
    .split('\n')
    .filter(Boolean)
    // "XY path" — two status characters and a space. Renames appear as
    // "R  old -> new"; the new path is what matters, so keep the last part.
    .map(l => l.slice(3).trim())
    .map(l => (l.includes(' -> ') ? l.slice(l.indexOf(' -> ') + 4) : l))
    .filter(Boolean)

  const upstream = await git(root, [
    'rev-parse',
    '--abbrev-ref',
    '--symbolic-full-name',
    '@{upstream}',
  ])
  if (!upstream) {
    blockers.push('no-upstream')
    return state
  }
  state.upstream = upstream

  // The only network call. `--quiet` because its progress output is noise here.
  //
  // A failure here is only fatal when the caller was willing to wait: with a
  // short budget, a timeout means "could not check in time", not "you are
  // offline". In that case fall through and compare against the last known
  // remote ref — stale, but true, and it still catches updates fetched earlier.
  if ((await git(root, ['fetch', '--quiet'], fetchTimeoutMs)) === null) {
    state.fetchSkipped = true
    if (fetchTimeoutMs >= 30000) {
      blockers.push('offline')
      return state
    }
  }

  const counts = await git(root, [
    'rev-list',
    '--left-right',
    '--count',
    `${upstream}...HEAD`,
  ])
  if (counts) {
    const [behind, ahead] = counts.split(/\s+/).map(n => Number(n) || 0)
    state.behind = behind ?? 0
    state.ahead = ahead ?? 0
  }

  if (state.behind > 0) {
    const log = await git(root, [
      'log',
      '--oneline',
      '--no-decorate',
      '--max-count=20',
      `HEAD..${upstream}`,
    ])
    state.incoming = (log ?? '').split('\n').filter(Boolean)

    // Worth surfacing: a lockfile change means the restart will take a minute
    // reinstalling rather than a second, and saying so prevents it looking hung.
    const files = await git(root, [
      'diff',
      '--name-only',
      `HEAD..${upstream}`,
    ])
    state.lockChanged = (files ?? '')
      .split('\n')
      // golaam-next has three package folders: the repository, golaam/src, Claude on the plan.
      .some(f => /(^|\/)(bun\.lock|package\.json)$/.test(f))
  }

  // Local commits and local edits both prevent a fast-forward — but only matter
  // when there is actually something to pull. Reporting "cannot fast-forward" to
  // someone who is merely one unpushed commit ahead of an unchanged remote is
  // alarming and wrong: there is no update, so nothing failed. Blockers describe
  // why a *pending* update cannot be taken, so they are only raised when one
  // exists.
  if (state.behind > 0) {
    if (state.ahead > 0) blockers.push('diverged')
    if (state.dirtyFiles.length > 0) blockers.push('dirty')
  }

  state.canFastForward = state.behind > 0 && blockers.length === 0
  return state
}

/**
 * Apply the update. Only ever a fast-forward.
 *
 * Re-checks rather than trusting the passed-in state: time passes between the
 * report and the confirmation, and `--ff-only` is the real guarantee anyway —
 * git refuses rather than merging if anything changed underneath us.
 */
export async function applyUpdate(root = repoRoot()): Promise<{ ok: boolean; message: string; before?: string | null; after?: string | null }> {
  const before = await git(root, ['rev-parse', '--short', 'HEAD'])

  const out = await git(root, ['merge', '--ff-only', '@{upstream}'], 60000)
  if (out === null) {
    return {
      ok: false,
      message:
        'git refused the fast-forward. Nothing was changed. Run `git status` to see why.',
    }
  }

  const after = await git(root, ['rev-parse', '--short', 'HEAD'])
  if (before === after) {
    return { ok: true, message: 'Already up to date.', before, after }
  }
  return { ok: true, message: `Updated ${before} → ${after}.`, before, after }
}

/**
 * Where the installer puts libraries (golaam/install.ps1, install.sh), relative to golaam/, in its
 * order: every folder whose package.json lists them, and OpenCode's checkout itself
 * (setupState.test.ts holds it). Setup checks these; an update installs into these.
 */
export const INSTALLED_PLACES: { dir: string; what: string; packages: string; optional?: boolean; after?: string[] }[] = [
  { dir: '..', what: 'OpenCode', packages: "OpenCode's packages" },
  { dir: 'src', what: "Golaam's own", packages: "Golaam's own packages" },
  { dir: 'plugins', what: "Golaam's plugins", packages: "Golaam's plugin packages" },
  { dir: 'engines', what: "Golaam's engines", packages: "Golaam's engine packages" },
  { dir: 'providers/claude-plan', what: 'Claude on the plan', packages: "Claude on the plan's packages" },
  { dir: 'providers/ollama', what: 'Local models (Ollama)', packages: "the local models' packages" },
  // Step 9: the app (Electron). Optional: without it Golaam opens in Edge's window. Electron 42 fetches its program
  // on first start, not when installed, so its own install.js runs right after (it checks the download's checksums).
  // Then brand.cjs: on Windows the program starts Golaam by itself, and one Golaam edited before is put back to
  // Electron's own (Smart App Control blocks an edited program).
  { dir: 'app', what: 'The Golaam app', packages: "the app's packages", optional: true, after: ['node_modules/electron/install.js', 'brand.cjs'] },
]

/** The installer to run again, from the checkout, on this system (break-it M15: a Mac was told install.cmd). */
export function installerCommand(os: string = process.platform): string {
  return os === 'win32' ? 'golaam\\install.cmd' : 'sh golaam/install.sh'
}

/** How an update installs each of them (OpenCode's skips its native build, as the installers do). */
export const PACKAGE_STEPS: { dir: string[]; args: string[]; packages: string }[] = INSTALLED_PLACES.flatMap(p =>
  p.dir === '..'
    // --frozen-lockfile (step 9): a plain install rewrote OpenCode's bun.lock (measured 2026-11-05), so the
    // checkout looked changed and the next update refused; an install never changes a file Golaam ships.
    ? [{ dir: [], args: ['install', '--frozen-lockfile', '--ignore-scripts'], packages: p.packages }]
    : [{ dir: ['golaam', ...p.dir.split('/')], args: ['install', '--frozen-lockfile'], packages: p.packages }, ...(p.after ?? []).map(script => ({ dir: ['golaam', ...p.dir.split('/')], args: [script], packages: p.packages }))],
)

/**
 * Install the packages an update may have changed, in every folder the
 * installer does. Never throws: says which folder failed.
 */
export async function installPackages(root = repoRoot(), run = execFileAsync): Promise<{ ok: boolean; message: string }> {
  for (const step of PACKAGE_STEPS) {
    try {
      await run(process.platform === 'win32' ? 'bun.exe' : 'bun', step.args, { cwd: join(root, ...step.dir), timeout: 600_000, windowsHide: true })
    } catch (err) {
      return { ok: false, message: `Installing ${step.packages} failed: ${err instanceof Error ? err.message.split('\n')[0] : String(err)}` }
    }
  }
  return { ok: true, message: 'Packages installed.' }
}
