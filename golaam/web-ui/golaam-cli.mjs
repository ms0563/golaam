#!/usr/bin/env bun
/**
 * Golaam's own commands, run on this computer (no model): /setup-golaam and
 * /update-golaam (src/commands/golaamCommands.ts). The page catches them in
 * chat and the server runs this (routes/golaam-commands.mjs): it cannot import
 * TypeScript itself.
 *
 *   bun golaam-cli.mjs setup-golaam
 *   bun golaam-cli.mjs update-golaam [--yes]
 *
 * Prints {ok, text}; a failure is data too, never a crash without a reason.
 */
import { setupGolaam, updateText } from '../src/commands/golaamCommands.ts'

async function main() {
  const [command, ...rest] = process.argv.slice(2)
  if (command === 'setup-golaam') return setupGolaam()
  if (command === 'update-golaam') return updateText(rest.join(' '))
  throw new Error(`not one of Golaam's commands: ${command ?? '(none)'}`)
}

if (import.meta.main) {
  main().then(
    text => process.stdout.write(JSON.stringify({ ok: true, text })),
    error => process.stdout.write(JSON.stringify({ ok: false, text: String(error?.message ?? error) })),
  )
}
