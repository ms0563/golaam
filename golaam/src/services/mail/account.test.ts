import { afterAll, describe, expect, test } from 'bun:test'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { mailState, mailView, presetsFor, readPassword, removeAccount, saveAccount } from './account.ts'
import type { ConnectImap } from './imap.ts'

// Hermetic: a throwaway home, a stand-in mail server.
const ROOT = mkdtempSync(join(tmpdir(), 'gn-mail-'))
afterAll(() => rmSync(ROOT, { recursive: true, force: true }))
let n = 0
const fresh = () => join(ROOT, String(++n))

const server = (password: string, seen: { host?: string; pass?: string }[] = []): ConnectImap => (account, pass) => ({
  async connect() {
    seen.push({ host: account.host, pass })
    if (pass !== password) throw Object.assign(new Error('no'), { authenticationFailed: true })
  },
  async logout() {},
  async mailboxOpen() { return { exists: 3, uidValidity: 1n } as never },
  async search() { return [] },
  fetch() { return (async function* () {})() as never },
})

describe('the mailbox Golaam reads', () => {
  test('saved only once it signs in; the usual server filled in; the password kept, never shown', async () => {
    const home = fresh()
    const seen: { host?: string; pass?: string }[] = []
    const r = await saveAccount(home, { address: 'Ana@Gmail.com ', password: 'abcd efgh ijkl mnop' }, { connect: server('abcd efgh ijkl mnop', seen) })
    expect(r).toEqual({ ok: true, account: { address: 'Ana@Gmail.com', host: 'imap.gmail.com', port: 993 }, messages: 3 })
    expect(seen[0].host).toBe('imap.gmail.com')
    expect(await mailState(home)).toEqual({ account: { address: 'Ana@Gmail.com', host: 'imap.gmail.com', port: 993 }, passwordSet: true })
    expect(readFileSync(join(home, 'mail.json'), 'utf8')).not.toContain('abcd')
    expect(await readPassword(home)).toBe('abcd efgh ijkl mnop')
  })

  test('a refused sign-in keeps nothing', async () => {
    const home = fresh()
    const r = await saveAccount(home, { address: 'ana@gmail.com', password: 'wrong' }, { connect: server('right') })
    expect(r.ok).toBe(false)
    expect(existsSync(join(home, 'mail.json'))).toBe(false)
    expect(await readPassword(home)).toBe('')
  })

  test('an unknown provider needs its server; no password at all is asked for', async () => {
    const home = fresh()
    expect(await saveAccount(home, { address: 'me@uni-example.de', password: 'x' }, { connect: server('x') })).toEqual({ ok: false, error: 'Give the mail server, like imap.gmail.com.' })
    expect(await saveAccount(home, { address: 'me@uni-example.de', host: 'imap.uni-example.de' }, { connect: server('x') })).toEqual({ ok: false, error: "Paste the mailbox's app password." })
    expect((await saveAccount(home, { address: 'me@uni-example.de', host: 'imap.uni-example.de', password: 'x' }, { connect: server('x') })).ok).toBe(true)
  })

  test('saving again without a password keeps the saved one for the same address only', async () => {
    const home = fresh()
    await saveAccount(home, { address: 'ana@gmail.com', password: 'pw1' }, { connect: server('pw1') })
    expect((await saveAccount(home, { address: 'ana@gmail.com', port: 993 }, { connect: server('pw1') })).ok).toBe(true)
    expect(await saveAccount(home, { address: 'bo@gmail.com' }, { connect: server('pw1') })).toEqual({ ok: false, error: "Paste the mailbox's app password." })
  })

  test('a sending server you give is kept with it (board "Mail at the desk"); a known provider needs none', async () => {
    const home = fresh()
    const r = await saveAccount(home, { address: 'me@uni-example.de', host: 'imap.uni-example.de', smtpHost: ' smtp.uni-example.de ', smtpPort: 587, password: 'x' }, { connect: server('x') })
    expect(r).toMatchObject({ ok: true, account: { host: 'imap.uni-example.de', smtpHost: 'smtp.uni-example.de', smtpPort: 587 } })
    expect((await mailState(home)).account).toMatchObject({ smtpHost: 'smtp.uni-example.de', smtpPort: 587 })
    expect(await saveAccount(home, { address: 'me@uni-example.de', host: 'imap.uni-example.de', smtpHost: 'not a host', password: 'x' }, { connect: server('x') })).toEqual({ ok: false, error: 'Give the sending server, like smtp.gmail.com.' })
    const gmail = fresh()
    await saveAccount(gmail, { address: 'ana@gmail.com', password: 'pw' }, { connect: server('pw') })
    expect((await mailState(gmail)).account).toEqual({ address: 'ana@gmail.com', host: 'imap.gmail.com', port: 993 })
  })

  test('what Settings › Your mail shows: where it reads, where it sends; the usual servers for an address being typed', async () => {
    const home = fresh()
    await saveAccount(home, { address: 'ana@gmail.com', password: 'pw' }, { connect: server('pw') })
    expect(await mailView(home)).toEqual({ account: { address: 'ana@gmail.com', host: 'imap.gmail.com', port: 993 }, passwordSet: true, sending: { host: 'smtp.gmail.com', port: 465, secure: true } })
    expect(await mailView(fresh())).toEqual({ account: null, passwordSet: false, sending: null })
    expect(presetsFor('ana@gmail.com')).toEqual({ preset: { host: 'imap.gmail.com', port: 993 }, smtp: { host: 'smtp.gmail.com', port: 465, secure: true } })
    expect(presetsFor('me@uni.example')).toEqual({ preset: null, smtp: null })
  })

  test('forgetting removes the settings and the password', async () => {
    const home = fresh()
    await saveAccount(home, { address: 'ana@gmail.com', password: 'pw' }, { connect: server('pw') })
    await removeAccount(home)
    expect(await mailState(home)).toEqual({ account: null, passwordSet: false })
  })
})
