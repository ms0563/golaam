// Loaded before the app folder's tests (bunfig.toml): a throwaway golaam-next home and the
// network lock, as every Golaam test folder (web-ui/network-lock.test.mjs checks it).
import { afterAll } from 'bun:test'
import '../test-network-lock.ts'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const home = mkdtempSync(join(tmpdir(), 'gn-app-home-'))
process.env.GOLAAM_CONFIG_DIR = home
process.env.GOLAAM_NEXT_HOME = home
afterAll(() => rmSync(home, { recursive: true, force: true }))
