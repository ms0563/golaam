import { describe, expect, test } from 'bun:test'
import { simpleParser } from 'mailparser'
import { composeMail, outProblem, saveDraft, sendMail, smtpFor, type ConnectOutbox, type OutMail, type Transport } from './outbox.ts'
import type { MailAccount } from './imap.ts'

// Board "Mail at the desk" (step 4): a draft goes into your own Drafts folder; an email goes out only when
// the tool says so, and the tool says so only after your yes (plugins/mail.mjs). No delete exists here.

const GMAIL: MailAccount = { address: 'ana.rahman@gmail.com', host: 'imap.gmail.com', port: 993 }
const UNI: MailAccount = { address: 'ana@uni.example', host: 'imap.uni.example', port: 993 }
const OUT: OutMail = { to: ['sarah.khan@khanlee.example'], subject: 'Re: Deposit, your instructions', text: 'Dear Ms Khan,\n\nI would settle at £750.\n\nAna', inReplyTo: '<3@x>', references: ['<0@x>', '<3@x>'] }
const NOW = new Date('2026-10-27T14:02:00Z')

function fakeImap({ drafts = '[Gmail]/Drafts', sent = '[Gmail]/Sent Mail' }: { drafts?: string | null; sent?: string | null } = {}) {
  const calls: { name: string; args: unknown[] }[] = []
  const connect: ConnectOutbox = () => ({
    async connect() { calls.push({ name: 'connect', args: [] }) },
    async logout() { calls.push({ name: 'logout', args: [] }) },
    async list() {
      calls.push({ name: 'list', args: [] })
      return [{ path: 'INBOX' }, ...(drafts ? [{ path: drafts, specialUse: '\\Drafts' }] : []), ...(sent ? [{ path: sent, specialUse: '\\Sent' }] : [])] as never
    },
    async append(...args: unknown[]) { calls.push({ name: 'append', args }); return { destination: String(args[0]), uid: 42 } as never },
  })
  return { connect, calls }
}

function fakeSmtp() {
  const sent: { raw: Buffer; envelope: unknown }[] = []
  const made: unknown[] = []
  const transport: Transport = options => {
    made.push(options)
    return { async sendMail(m: { raw: Buffer; envelope: unknown }) { sent.push(m); return { messageId: '<new@x>', accepted: ['sarah.khan@khanlee.example'], rejected: [] } } }
  }
  return { transport, sent, made }
}

describe('the sending server', () => {
  test("from your address for a known provider; the one you gave otherwise; none: said plainly", () => {
    expect(smtpFor(GMAIL)).toEqual({ host: 'smtp.gmail.com', port: 465, secure: true })
    expect(smtpFor({ ...UNI, smtpHost: 'smtp.uni.example', smtpPort: 587 })).toEqual({ host: 'smtp.uni.example', port: 587, secure: false })
    expect(smtpFor(UNI)).toBeNull()
  })
})

describe('an email as written', () => {
  test('from your address, to whom it says, in the thread it replies to', async () => {
    const p = await simpleParser(await composeMail(GMAIL, OUT, NOW))
    expect(p.from?.value[0].address).toBe('ana.rahman@gmail.com')
    expect((p.to as { value: { address: string }[] }).value.map(v => v.address)).toEqual(['sarah.khan@khanlee.example'])
    expect(p.subject).toBe('Re: Deposit, your instructions')
    expect(p.inReplyTo).toBe('<3@x>')
    expect(p.references).toEqual(['<0@x>', '<3@x>'])
    expect(p.text?.trim()).toBe('Dear Ms Khan,\n\nI would settle at £750.\n\nAna')
  })

  test('with a file attached (board 5.2): its name and its bytes, as handed in', async () => {
    const pdf = new Uint8Array(Buffer.from('%PDF-1.7\n% filled\n'))
    const p = await simpleParser(await composeMail(GMAIL, { ...OUT, attachments: [{ filename: 'deposit-form (filled).pdf', content: pdf }] }, NOW))
    expect(p.attachments.map(a => [a.filename, a.contentType, Buffer.from(a.content).equals(Buffer.from(pdf))])).toEqual([['deposit-form (filled).pdf', 'application/pdf', true]])
    expect(p.text?.trim()).toBe(OUT.text.trim())
  })

  test('what is not an email is said plainly', () => {
    expect(outProblem({ ...OUT, to: [] })).toBe('Say who it goes to.')
    expect(outProblem({ ...OUT, to: ['sarah'] })).toBe('"sarah" is not an email address.')
    expect(outProblem({ ...OUT, cc: ['x@'] })).toBe('"x@" is not an email address.')
    expect(outProblem({ ...OUT, subject: '', text: '' })).toBe('An email needs a subject or some words.')
    expect(outProblem(OUT)).toBeNull()
  })
})

describe('a draft', () => {
  test('goes into your Drafts folder, marked a draft; nothing else is touched', async () => {
    const s = fakeImap()
    expect(await saveDraft(GMAIL, 'pw', OUT, { connect: s.connect, now: NOW })).toEqual({ folder: '[Gmail]/Drafts' })
    const append = s.calls.find(c => c.name === 'append')!
    expect(append.args[0]).toBe('[Gmail]/Drafts')
    expect(append.args[2]).toEqual(['\\Draft', '\\Seen'])
    expect((await simpleParser(append.args[1] as Buffer)).subject).toBe('Re: Deposit, your instructions')
    expect(new Set(s.calls.map(c => c.name))).toEqual(new Set(['connect', 'list', 'append', 'logout']))
  })

  test('a mailbox with no Drafts folder Golaam can find says so', async () => {
    await expect(saveDraft(GMAIL, 'pw', OUT, { connect: fakeImap({ drafts: null }).connect })).rejects.toThrow('no Drafts folder')
  })
})

describe('sending', () => {
  test('through your sending server with the same app password; Gmail keeps its own copy in Sent', async () => {
    const smtp = fakeSmtp()
    const imap = fakeImap()
    const r = await sendMail(GMAIL, 'app pw', OUT, { transport: smtp.transport, connect: imap.connect, now: NOW })
    expect(r).toEqual({ messageId: '<new@x>', sentCopy: 'by your provider' })
    expect(smtp.made[0]).toMatchObject({ host: 'smtp.gmail.com', port: 465, secure: true, auth: { user: 'ana.rahman@gmail.com', pass: 'app pw' } })
    expect(smtp.sent[0].envelope).toEqual({ from: 'ana.rahman@gmail.com', to: ['sarah.khan@khanlee.example'] })
    expect((await simpleParser(smtp.sent[0].raw)).subject).toBe('Re: Deposit, your instructions')
    expect(imap.calls).toEqual([])
  })

  test('another provider: a copy is put in your Sent folder', async () => {
    const imap = fakeImap({ sent: 'Sent' })
    const r = await sendMail({ ...UNI, smtpHost: 'smtp.uni.example', smtpPort: 465 }, 'pw', OUT, { transport: fakeSmtp().transport, connect: imap.connect, now: NOW })
    expect(r.sentCopy).toBe('in Sent')
    expect(imap.calls.find(c => c.name === 'append')?.args.slice(0, 1).concat([imap.calls.find(c => c.name === 'append')?.args[2]])).toEqual(['Sent', ['\\Seen']])
  })

  test('no sending server known: nothing is sent, and it says what to set', async () => {
    const smtp = fakeSmtp()
    await expect(sendMail(UNI, 'pw', OUT, { transport: smtp.transport, connect: fakeImap().connect })).rejects.toThrow('sending server')
    expect(smtp.sent).toEqual([])
  })
})
