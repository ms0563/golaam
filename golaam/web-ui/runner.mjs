#!/usr/bin/env bun
// ─────────────────────────────────────────────────────────────────────────────
// Golaam's background runner: schedules, page watches, the heartbeat.
// ─────────────────────────────────────────────────────────────────────────────
// One at a time (a pid in ~/.golaam/activity/runner.pid). Every half minute it
// calls schedules.tick(), which starts what is due as ordinary Activity tasks
// and looks at the watches whose turn it is. Beside that, when Telegram is
// connected, it listens to the bot (src/services/telegram/telegram.ts): one
// runner, so one poller per bot. It stops when there is nothing
// turned on, or — in "While Golaam is open" — a few minutes after the last
// Golaam closed. src/services/activity/runner.ts says who starts it.
//
//   bun runner.mjs          run until there is no reason to
//   bun runner.mjs --once   one pass, then exit (for trying it by hand)
// ─────────────────────────────────────────────────────────────────────────────
import { appendFileSync, mkdirSync, statSync, writeFileSync } from 'fs'
import path from 'path'

const root = path.resolve(import.meta.dir, '..')
process.env.GOLAAM_PROJECT_ROOT ??= root

const { claimRunner, recordRunnerCode, releaseRunner, shouldKeepRunning, TICK_MS } = await import('../src/services/activity/runner.ts')
const { tick } = await import('../src/services/activity/schedules.ts')
const { getConfigHomeDir } = await import('../engines/home.ts')
const { runTelegram } = await import('../src/services/telegram/telegram.ts')

const once = process.argv.includes('--once')
const logPath = path.join(getConfigHomeDir(), 'activity', 'runner.log')

function log(line) {
  try {
    mkdirSync(path.dirname(logPath), { recursive: true })
    // Kept small: started over past 256 KB.
    if ((statSync(logPath, { throwIfNoEntry: false })?.size ?? 0) > 256 * 1024) writeFileSync(logPath, '')
    appendFileSync(logPath, `${new Date().toISOString()} ${line}\n`)
  } catch { /* nowhere to say it */ }
}

if (!claimRunner()) process.exit(0)
// Which Golaam this is: one started from a newer checkout replaces it (runner.ts ensureRunner).
recordRunnerCode(root)
// The phone commands' OpenCode (src/services/telegram/sources.ts), if one was started, goes too.
const { closeSources } = await import('../src/services/telegram/sources.ts')
const release = () => { closeSources(); releaseRunner() }
process.on('exit', release)
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => process.exit(0))
// Started hidden, it has no window to die in: what took it down is written down (break-it H6), and
// exiting releases its pid so the next Golaam can start one again.
for (const event of ['uncaughtException', 'unhandledRejection']) {
  process.on(event, e => {
    log(`stopped by an error nothing caught: ${e?.stack ?? e}`)
    process.exit(1)
  })
}

log(`started (pid ${process.pid})`)
// Ends with the process: the loop below exits when there is nothing left to run.
if (!once) void runTelegram({ keepGoing: () => true, log })
for (;;) {
  try {
    const r = await tick()
    const said = Object.entries(r).filter(([, ids]) => ids.length).map(([k, ids]) => `${k} ${ids.join(',')}`)
    if (said.length) log(said.join('; '))
  } catch (e) {
    log(`tick failed: ${e?.stack ?? e}`)
  }
  if (once) break
  await new Promise(resolve => setTimeout(resolve, TICK_MS))
  if (!shouldKeepRunning()) {
    log('nothing to run, or Golaam closed: stopping')
    break
  }
}
process.exit(0)
