import { afterAll, describe, expect, test } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setProfileAside } from '../chatgptWeb/browserHost.js'
import { profileState } from './browserFiles.js'

/**
 * A clean browser (board 19). Edge signed a fresh profile in to the Windows
 * account and synced six extensions into it within seconds, and its own Sign
 * out, pressed and confirmed, kept the account: a signed-in profile is set
 * aside for a fresh one, never deleted, its cookies carried.
 */
const home = mkdtempSync(join(tmpdir(), 'golaam-browser-clean-'))
afterAll(() => rmSync(home, { recursive: true, force: true }))

function profile(name: string, prefs: object, secure: object = {}): string {
  const dir = join(home, name)
  mkdirSync(join(dir, 'Default'), { recursive: true })
  writeFileSync(join(dir, 'Default', 'Preferences'), JSON.stringify(prefs))
  writeFileSync(join(dir, 'Default', 'Secure Preferences'), JSON.stringify(secure))
  return dir
}

describe('what a profile carries, read without starting it', () => {
  test('a browser account, and the extensions installed from a store or by sync', () => {
    const dir = profile('signed-in', { account_info: [{ account_id: 'x' }] }, {
      extensions: { settings: {
        a: { location: 1, manifest: { name: 'AdBlock' } },
        b: { location: 1, manifest: { name: 'Coupert' } },
        c: { location: 5, manifest: { name: 'Microsoft Edge PDF Viewer' } },
      } },
    })
    expect(profileState(dir)).toEqual({ signedIn: true, extensions: 2 })
  })

  test('a fresh or missing profile has neither', () => {
    expect(profileState(profile('fresh', { account_info: [] }))).toEqual({ signedIn: false, extensions: 0 })
    expect(profileState(join(home, 'nowhere'))).toEqual({ signedIn: false, extensions: 0 })
  })
})

describe('a signed-in profile set aside, never deleted', () => {
  test('moved next to where it was, dated, its files intact', () => {
    const dir = profile('profile', { account_info: [{ account_id: 'x' }] })
    const aside = setProfileAside(dir, new Date('2026-09-27T12:00:00Z'))
    expect(aside).toBe(`${dir}-before-clean-2026-09-27`)
    expect(existsSync(dir)).toBe(false)
    expect(JSON.parse(readFileSync(join(aside!, 'Default', 'Preferences'), 'utf8')).account_info).toHaveLength(1)
  })

  test('a second one the same day gets its own name', () => {
    const dir = profile('profile', { account_info: [{ account_id: 'y' }] })
    expect(setProfileAside(dir, new Date('2026-09-27T18:00:00Z'))).toBe(`${dir}-before-clean-2026-09-27-2`)
  })

  test('nothing to move: it stays where it is', () => {
    expect(setProfileAside(join(home, 'not-there'))).toBeUndefined()
  })
})
