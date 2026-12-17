// Loaded before these tests (bunfig.toml): a throwaway golaam-next home and
// ChatGPT Web home, so no test can read or write the user's real ones.
// Removed when the run ends: by the runner's own last hook (a process 'exit'
// handler never ran under `bun test`, measured 2026-10-01: one folder left in
// Temp per run).
import { afterAll } from 'bun:test'
import '../test-network-lock.ts'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const home = mkdtempSync(join(tmpdir(), 'gn-src-home-'))
process.env.GOLAAM_CONFIG_DIR = home
process.env.GOLAAM_CHATGPTWEB_HOME = join(home, 'chatgptweb')
process.env.NODE_ENV = 'test'
afterAll(() => rmSync(home, { recursive: true, force: true }))
