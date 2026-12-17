import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { CHATGPT_IDLE_MS, liveUsers, removeLease, writeLease } from './usage.js'

// Hermetic: a throwaway ChatGPT Web home, so nothing here can reach the user's
// browser or tunnel.
let home: string
let previousHome: string | undefined
beforeEach(() => {
  previousHome = process.env.GOLAAM_CHATGPTWEB_HOME
  home = mkdtempSync(join(tmpdir(), 'golaam-chatgptweb-usage-'))
  process.env.GOLAAM_CHATGPTWEB_HOME = home
})
afterEach(() => {
  if (previousHome === undefined) delete process.env.GOLAAM_CHATGPTWEB_HOME
  else process.env.GOLAAM_CHATGPTWEB_HOME = previousHome
  rmSync(home, { recursive: true, force: true })
})

describe('who is using the ChatGPT browser', () => {
  const now = 1_000_000_000

  test('a live Golaam counts while mid-answer or within ten minutes of its last message', () => {
    writeLease({ pid: 11, lastUsedAt: now - 1_000, busy: false }, home)
    writeLease({ pid: 12, lastUsedAt: now - CHATGPT_IDLE_MS - 1, busy: false }, home)
    writeLease({ pid: 13, lastUsedAt: now - CHATGPT_IDLE_MS * 5, busy: true }, home)
    writeLease({ pid: 14, lastUsedAt: now, busy: false }, home)
    expect(liveUsers(home, 14, now, () => true).sort()).toEqual([11, 13])
  })

  test('the lease of a Golaam that is gone is removed, not counted', () => {
    writeLease({ pid: 21, lastUsedAt: now, busy: true }, home)
    expect(liveUsers(home, undefined, now, () => false)).toEqual([])
    expect(existsSync(join(home, 'users', '21.json'))).toBe(false)
  })

  test('giving a lease up removes it', () => {
    writeLease({ pid: 31, lastUsedAt: now, busy: false }, home)
    removeLease(31, home)
    expect(liveUsers(home, undefined, now, () => true)).toEqual([])
  })
})

describe('this Golaam, through the provider', () => {
  test('using ChatGPT records a lease, and exiting gives it up', async () => {
    const { noteChatGptWebUse, releaseChatGptWeb } = await import('./provider.js')
    noteChatGptWebUse(false)
    const path = join(home, 'users', `${process.pid}.json`)
    expect(JSON.parse(readFileSync(path, 'utf8'))).toMatchObject({ pid: process.pid, busy: false })
    // No browser runs in this throwaway home and it holds no tunnel-client, so
    // the release closes and stops nothing real.
    await releaseChatGptWeb()
    expect(existsSync(path)).toBe(false)
  })
})
