#!/usr/bin/env bun
/**
 * golaam-next's setup checks as JSON, for the page: each sector's header and
 * Settings > About (routes/lists.mjs -> /api/setup). The checks are
 * src/utils/setupState.ts; spawned because the server is plain Node and
 * cannot import TypeScript.
 *
 *   bun list-setup.mjs [--provider <id>] [--model <id>] [--no-update] [--text]
 *
 * --text: the same checks in words, for a person (the installers end with them, step 9).
 *
 * The provider and model are the page's pickers: they say which model will
 * answer.
 */
import { detectSetupState } from '../src/utils/setupState.ts'

/** --provider and --model, when given. */
export function parseArgs(argv) {
  const out = { updateCheck: !argv.includes('--no-update'), text: argv.includes('--text') }
  for (let i = 0; i < argv.length; i++) {
    if ((argv[i] === '--provider' || argv[i] === '--model') && argv[i + 1]) out[argv[i].slice(2)] = argv[++i]
  }
  return out
}

/** The checks in words: what is ready, what is missing and how to fix it; the same rows as /setup-golaam. */
export function setupText(state) {
  const mark = { ok: 'ready   ', missing: 'MISSING ', optional: 'optional' }
  return [
    state.ready ? 'Golaam is ready.' : 'Golaam is installed. Before it can answer, see what is MISSING:',
    ...state.checks.flatMap(c => [`  ${mark[c.status] ?? c.status.padEnd(8)}  ${c.label}${c.detail ? `: ${c.detail}` : ''}`, ...(c.status !== 'ok' && c.fix ? [`            how: ${c.fix}`] : [])]),
    'The same list later: /setup-golaam in Golaam, or Settings > About.',
  ].join('\n')
}

async function main() {
  const args = parseArgs(process.argv.slice(2))
  const state = await detectSetupState(args)
  if (args.text) { process.stdout.write(setupText(state) + '\n'); return }
  process.stdout.write(JSON.stringify({
    ready: state.ready,
    checks: state.checks.map(c => ({ id: c.id, label: c.label, status: c.status, detail: c.detail ?? '', fix: c.fix ?? '' })),
  }))
}

if (import.meta.main) {
  main().catch(error => {
    // A failure must not blank the section: reported as data, so the page keeps its last rows.
    process.stdout.write(JSON.stringify({ ready: false, checks: [], error: String(error?.message ?? error) }))
  })
}
