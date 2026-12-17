import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import MailComposer from 'nodemailer/lib/mail-composer/index.js'
import { mailId, saveAttachment, type ConnectImap, type MailAccount } from './imap.ts'

// Board "A form by email, filled" (5.2): an attachment saved into the chat's folder; the mailbox only read.

const ACCOUNT: MailAccount = { address: 'ana@example.org', host: 'imap.example.org', port: 993 }
const PDF = Buffer.from('%PDF-1.7\n% a stand-in form\n')

async function raw(attachments: { filename: string; content: Buffer }[]): Promise<Buffer> {
  return new MailComposer({ from: 'sarah@khanlee.example', to: ACCOUNT.address, subject: 'Deposit form to sign', text: 'Please fill this in.', attachments }).compile().build()
}

function fakeServer(source: Buffer, uidValidity = 7n) {
  const calls: { name: string; args: unknown[] }[] = []
  const connect: ConnectImap = () => ({
    async connect() {},
    async logout() {},
    async mailboxOpen(...args: unknown[]) { calls.push({ name: 'mailboxOpen', args }); return { path: String(args[0]), uidValidity, exists: 1 } as never },
    async search() { return [] as never },
    fetch(...args: unknown[]) {
      calls.push({ name: 'fetch', args })
      return (async function* () { yield { seq: 3, uid: 3, source } })() as never
    },
  })
  return { connect, calls }
}

let dir: string
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'gn-attach-')) })
afterEach(() => rmSync(dir, { recursive: true, force: true }))

describe('saving an attachment', () => {
  test('by its name, into the folder given; read only; its name, size and kind said', async () => {
    const s = fakeServer(await raw([{ filename: 'deposit-form.pdf', content: PDF }, { filename: 'notes.txt', content: Buffer.from('x') }]))
    const saved = await saveAttachment(ACCOUNT, 'pw', mailId('INBOX', '7', 3), 'deposit-form.pdf', dir, { connect: s.connect })
    expect(saved).toEqual({ ok: true, path: join(dir, 'deposit-form.pdf'), filename: 'deposit-form.pdf', size: PDF.length, contentType: 'application/pdf' })
    expect(readFileSync(join(dir, 'deposit-form.pdf'))).toEqual(PDF)
    expect(s.calls.find(c => c.name === 'mailboxOpen')?.args).toEqual(['INBOX', { readOnly: true }])
  })

  test('never over a file already there: a number added', async () => {
    writeFileSync(join(dir, 'deposit-form.pdf'), 'mine')
    const s = fakeServer(await raw([{ filename: 'deposit-form.pdf', content: PDF }]))
    const saved = await saveAttachment(ACCOUNT, 'pw', mailId('INBOX', '7', 3), 'deposit-form.pdf', dir, { connect: s.connect })
    expect(saved).toMatchObject({ ok: true, path: join(dir, 'deposit-form (2).pdf') })
    expect(readFileSync(join(dir, 'deposit-form.pdf'), 'utf8')).toBe('mine')
  })

  test("a name from the sender is a file's name only, never a path", async () => {
    const s = fakeServer(await raw([{ filename: '../../evil.pdf', content: PDF }]))
    const saved = await saveAttachment(ACCOUNT, 'pw', mailId('INBOX', '7', 3), '../../evil.pdf', dir, { connect: s.connect })
    expect(saved).toMatchObject({ ok: true, path: join(dir, 'evil.pdf') })
    expect(existsSync(join(dir, '..', '..', 'evil.pdf'))).toBe(false)
  })

  test('no such attachment, or the mail gone: said, nothing written', async () => {
    const s = fakeServer(await raw([{ filename: 'a.pdf', content: PDF }]))
    expect(await saveAttachment(ACCOUNT, 'pw', mailId('INBOX', '7', 3), 'b.pdf', dir, { connect: s.connect })).toEqual({ ok: false, error: 'That email has no attachment named "b.pdf". It has: a.pdf.' })
    const gone = fakeServer(await raw([{ filename: 'a.pdf', content: PDF }]), 8n)
    expect(await saveAttachment(ACCOUNT, 'pw', mailId('INBOX', '7', 3), 'a.pdf', dir, { connect: gone.connect })).toEqual({ ok: false, error: 'That email is no longer there: search again.' })
  })
})
