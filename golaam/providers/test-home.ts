// Loaded before the providers tests (bunfig.toml): a throwaway golaam-next home,
// so no test can read the user's keys or write into their real home. Removed
// by the runner's own last hook (a process 'exit' handler never runs under
// `bun test`).
import { afterAll } from 'bun:test'
import '../test-network-lock.ts'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const home = mkdtempSync(join(tmpdir(), 'gn-providers-home-'))
process.env.GOLAAM_CONFIG_DIR = home
afterAll(() => rmSync(home, { recursive: true, force: true }))
