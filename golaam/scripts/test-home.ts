// Loaded before the scripts' tests (bunfig.toml): the network lock and a throwaway golaam-next
// home, as every Golaam test folder has (web-ui/test-network-lock.test.mjs holds it).
import { afterAll } from 'bun:test'
import '../test-network-lock.ts'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const home = mkdtempSync(join(tmpdir(), 'gn-scripts-home-'))
process.env.GOLAAM_CONFIG_DIR = home
afterAll(() => rmSync(home, { recursive: true, force: true }))
