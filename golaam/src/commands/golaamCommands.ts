// ─────────────────────────────────────────────────────────────────────────────
// /setup-golaam and /update-golaam: what this computer still needs, and the
// newest Golaam
// ─────────────────────────────────────────────────────────────────────────────
// The old Golaam's two commands (its src/commands/setup-golaam and
// update-golaam: their reports, their wording, update in two steps and only
// ever a fast-forward), on golaam-next's checks (utils/setupState.ts) and
// update (utils/updateState.ts). They run on this computer, not in a model:
// the page catches them in chat (web-ui/public/chat.js) and the server runs
// web-ui/golaam-cli.mjs. Where the old ones named terminal commands (/login,
// /provider) these name the page's places.
// ─────────────────────────────────────────────────────────────────────────────
import { type SetupCheck, detectSetupState } from '../utils/setupState.ts'
import { applyUpdate, detectUpdateState, installerCommand, installPackages, type UpdateState } from '../utils/updateState.ts'

function line(c: SetupCheck): string {
  const mark = c.status === 'ok' ? '✓' : c.status === 'missing' ? '✗' : '·'
  const head = `  ${mark} ${c.label} — ${c.detail}`
  return c.fix ? `${head}\n      → ${c.fix}` : head
}

/** /setup-golaam: every check, what is missing, what is optional, and where to go. */
export function setupText(checks: SetupCheck[], ready: boolean): string {
  const missing = checks.filter(c => c.status === 'missing')
  const optional = checks.filter(c => c.status === 'optional')
  const out: string[] = ['Golaam setup', '', ...checks.map(line), '']

  // An available update is said even when everything else passes: otherwise a
  // fully set-up computer reports "nothing to do" while running old code.
  const update = checks.find(c => c.id === 'update' && c.status === 'optional')
  const done = ready && (optional.length === 0 || (update && optional.length === 1))
  if (ready && optional.length === 0) out.push('Everything is set up. Nothing to do.')
  else if (ready && update && optional.length === 1) out.push(`Everything is set up, and ${update.detail}.`, '', 'Get it with /update-golaam: it shows what changed before changing anything.')

  if (!done && missing.length > 0) {
    out.push(missing.length === 1 ? 'One thing is missing before Golaam can answer:' : `${missing.length} things are missing before Golaam can answer:`)
    for (const c of missing) out.push(`  • ${c.label}${c.fix ? ` — ${c.fix}` : ''}`)
    out.push('')
  }
  if (!done && optional.length > 0) {
    out.push('Optional, depending on how you want to use it:', ...optional.map(c => `  • ${c.label}${c.fix ? ` — ${c.fix}` : ''}`), '')
  }
  if (missing.some(c => c.id === 'provider')) {
    out.push(
      'Connect something under Settings > Accounts & models; pick whichever you already have:',
      '',
      // By what you have, as the first setup's step 1 (board "First setup" v2). The ChatGPT sign-in takes
      // Plus or Pro (routes/accounts.mjs); Groq's free tier is too small for one turn (golaam/keys/rows.mjs).
      '  Free                       Google Gemini, NVIDIA, OpenRouter (a free key; each row links to its key page)',
      '  I already pay for an AI    ChatGPT Plus or Pro, Claude Pro or Max, GitHub Copilot, or an API key',
      '  On this computer           Ollama, running here: private, no account',
      '',
      'Run /setup-golaam again afterwards: it picks up where you left off.',
    )
  }
  if (checks.some(c => c.fix)) {
    if (out[out.length - 1] !== '') out.push('')
    out.push('Each → says where to fix it: a Settings page, a /command to type, or a command Golaam can run for you if you ask.')
  }
  if (out[out.length - 1] !== '') out.push('')
  out.push('Related: /update-golaam to get the newest Golaam')
  const studio = checks.find(c => c.id === 'studio' && c.status === 'optional')
  if (studio) out.push(`Studio is not finished setting up — ${studio.detail}. Run /studio-setup.`)
  return out.join('\n')
}

function blockerText(state: UpdateState): string[] {
  switch (state.blockers[0]) {
    case 'not-a-git-checkout':
      return ['This copy of Golaam was installed without git (the one line on golaam.com, or a ZIP), so there is nothing to pull.', 'To update, run the same line again in a terminal; your chats and settings stay where they are:', '', process.platform === 'win32' ? '  irm golaam.com/install.ps1 | iex' : '  curl -fsSL golaam.com/install.sh | sh']
    case 'git-missing':
      return ['git is not installed, so Golaam cannot fetch updates.', '', process.platform === 'darwin' ? '  xcode-select --install' : process.platform === 'win32' ? '  winget install --id Git.Git -e' : '  sudo apt install git']
    case 'no-remote':
      return ['This checkout has no remote, so there is nowhere to pull from.', '', '  git remote add origin https://github.com/ms0563/golaam.git']
    case 'no-upstream':
      return ['This branch does not track a remote branch, so Golaam cannot tell what is new. Set it once, in a terminal:', '', '  git branch --set-upstream-to=origin/main']
    case 'offline':
      return ['Could not reach GitHub. Check your internet connection.', '', 'If this copy comes from a private repository, git needs your GitHub sign-in, which it cannot ask for from here: run `git fetch` once in a terminal in its folder.']
    case 'detached':
      return ['This checkout is not on a branch, so there is no branch to update. In a terminal, in Golaam\'s folder:', '', '  git checkout main']
    case 'diverged':
      return ['This checkout has its own commits that are not on GitHub, so the update is not a clean fast-forward.', '', 'Golaam will not merge or rebase for you: that can conflict, and a conflict is not something to sort out from a chat.', 'In a terminal: `git pull --rebase`, or `git log origin/main..HEAD` to see what is local first.']
    case 'dirty': {
      const files = state.dirtyFiles.slice(0, 10).map(f => `    ${f}`)
      const more = state.dirtyFiles.length > 10 ? [`    …and ${state.dirtyFiles.length - 10} more`] : []
      return [
        `This checkout has ${state.dirtyFiles.length} changed file${state.dirtyFiles.length === 1 ? '' : 's'}, which updating could overwrite, so nothing was changed.`,
        '',
        ...files,
        ...more,
        '',
        '  Keep them:     git stash        then run /update-golaam again',
        '  Discard them:  git checkout .   permanent, they are gone',
      ]
    }
    default:
      return ['Cannot update: unknown reason.']
  }
}

export type UpdateDeps = {
  detect?: (fetchTimeoutMs?: number) => Promise<UpdateState>
  apply?: () => Promise<{ ok: boolean; message: string }>
  install?: () => Promise<{ ok: boolean; message: string }>
}

/**
 * /update-golaam: what is new, and on "/update-golaam --yes" the update itself
 * (a fast-forward, then the packages). Two steps on purpose: asking whether
 * there is an update never changes anything.
 */
export async function updateText(args: string, { detect = detectUpdateState, apply = applyUpdate, install = installPackages }: UpdateDeps = {}): Promise<string> {
  const confirmed = /(^|\s)(--yes|-y|yes)(\s|$)/i.test(args ?? '')
  const state = await detect()
  if (state.blockers.length > 0) {
    const out = blockerText(state)
    if (state.behind > 0) out.push('', `${state.behind} update${state.behind === 1 ? ' is' : 's are'} waiting once that is sorted out.`)
    return out.join('\n')
  }
  if (state.behind === 0) {
    const unpushed = state.ahead > 0 ? `\n\n${state.ahead} commit${state.ahead === 1 ? '' : 's'} on this computer not on GitHub yet.` : ''
    return `Golaam is up to date: ${state.branch} matches ${state.upstream}.${unpushed}`
  }
  const out = [`${state.behind} new commit${state.behind === 1 ? '' : 's'} on ${state.upstream}:`, '', ...state.incoming.map(l => `  ${l}`)]
  if (state.behind > state.incoming.length) out.push(`  …and ${state.behind - state.incoming.length} more`)
  if (!confirmed) {
    out.push('', 'To install these, type:', '', '  /update-golaam --yes', '', 'Nothing has been changed yet.')
    return out.join('\n')
  }
  const result = await apply()
  out.push('', result.message)
  if (!result.ok) return out.join('\n')
  const packages = await install()
  out.push(packages.message)
  if (!packages.ok) {
    out.push('', `The new version is in place, but its packages are not. Run ${installerCommand()} once to finish.`)
    return out.join('\n')
  }
  out.push(
    '',
    'Start Golaam again to run the new version: close its window (or press Ctrl+C in it), then run golaam.',
    'After restarting, /setup-golaam confirms nothing new is needed.',
    'Your keys, sign-ins, memory, chats and Studio and Job search files live in Golaam\'s home, not in the checkout: the update does not touch them.',
  )
  return out.join('\n')
}

/** /setup-golaam, run: the checks (with the update row) as the report. */
export async function setupGolaam(): Promise<string> {
  const { checks, ready } = await detectSetupState({ updateCheck: true })
  return setupText(checks, ready)
}
