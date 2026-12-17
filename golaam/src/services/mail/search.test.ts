import { describe, expect, test } from 'bun:test'
import { MAX_FOUND, mailId, parseMailId, readById, searchMail, type ConnectSearch, type MailAccount } from './imap.ts'

// Board "Mail at the desk" (step 4): any chat looks through your mail, read only.

const ACCOUNT: MailAccount = { address: 'ana@example.org', host: 'imap.example.org', port: 993 }
type Msg = { uid: number; from: string; to?: string; subject: string; date: string; body?: string }
const FOLDERS = [
  { path: 'INBOX', specialUse: undefined },
  { path: '[Gmail]/Sent Mail', specialUse: '\\Sent' },
  { path: '[Gmail]/All Mail', specialUse: '\\All' },
  { path: '[Gmail]/Drafts', specialUse: '\\Drafts' },
]

/** A stand-in IMAP server: each folder its own messages; every call recorded. */
function fakeServer(boxes: Record<string, Msg[]>, { uidValidity = 7n, folders = FOLDERS } = {}) {
  const calls: { name: string; args: unknown[] }[] = []
  let open = 'INBOX'
  const connect: ConnectSearch = () => ({
    async connect() { calls.push({ name: 'connect', args: [] }) },
    async logout() { calls.push({ name: 'logout', args: [] }) },
    async list() { calls.push({ name: 'list', args: [] }); return folders as never },
    async mailboxOpen(...args: unknown[]) {
      calls.push({ name: 'mailboxOpen', args })
      open = String(args[0])
      return { path: open, uidValidity, uidNext: 1000, exists: (boxes[open] ?? []).length, delimiter: '/', flags: new Set(), readOnly: true } as never
    },
    async search(...args: unknown[]) {
      calls.push({ name: 'search', args })
      const q = args[0] as { from?: string; subject?: string; body?: string; since?: Date }
      return (boxes[open] ?? [])
        .filter(m => (!q.from || m.from.includes(q.from)) && (!q.subject || m.subject.includes(q.subject)) && (!q.body || (m.body ?? '').includes(q.body)) && (!q.since || Date.parse(m.date) >= q.since.getTime()))
        .map(m => m.uid)
    },
    fetch(...args: unknown[]) {
      calls.push({ name: 'fetch', args })
      const uids = String(args[0]).split(',').map(Number)
      const query = args[1] as { source?: unknown }
      return (async function* () {
        for (const m of (boxes[open] ?? []).filter(x => uids.includes(x.uid))) {
          yield query.source
            ? { seq: m.uid, uid: m.uid, source: Buffer.from(`From: ${m.from}\r\nTo: ${m.to ?? 'ana@example.org'}\r\nSubject: ${m.subject}\r\nMessage-ID: <${m.uid}@x>\r\nReferences: <0@x>\r\nDate: ${new Date(m.date).toUTCString()}\r\n\r\n${m.body ?? ''}`) }
            : { seq: m.uid, uid: m.uid, envelope: { from: [{ name: '', address: m.from }], to: [{ name: '', address: m.to ?? 'ana@example.org' }], subject: m.subject, date: m.date, messageId: `<${m.uid}@x>` } }
        }
      })() as never
    },
  })
  return { connect, calls }
}

const msg = (uid: number, from: string, subject: string, day: string, body = '') => ({ uid, from, subject, date: `2026-10-${day}T09:00:00Z`, body })

describe('searching your mail', () => {
  test('the inbox by default, newest first, read only; each result carries an id to read it by', async () => {
    const s = fakeServer({ INBOX: [msg(3, 'sarah.khan@khanlee.example', 'Re: Deposit', '21', 'the landlord offers £600'), msg(2, 'shop@x.example', 'Sale', '20'), msg(1, 'sarah.khan@khanlee.example', 'Deposit', '02')] })
    const r = await searchMail(ACCOUNT, 'pw', { from: 'sarah.khan' }, { connect: s.connect })
    expect(r.folder).toBe('INBOX')
    expect(r.found.map(f => f.subject)).toEqual(['Re: Deposit', 'Deposit'])
    expect(r.found[0].from.address).toBe('sarah.khan@khanlee.example')
    expect(parseMailId(r.found[0].id)).toEqual({ path: 'INBOX', uidValidity: '7', uid: 3 })
    expect(s.calls.find(c => c.name === 'mailboxOpen')?.args).toEqual(['INBOX', { readOnly: true }])
    expect(s.calls.find(c => c.name === 'search')?.args[0]).toEqual({ from: 'sarah.khan' })
    // Read-only calls only: nothing that could flag, move, append, send or delete.
    expect(new Set(s.calls.map(c => c.name))).toEqual(new Set(['connect', 'mailboxOpen', 'search', 'fetch', 'logout']))
  })

  test('what you sent, or everything: the folders your server marks as Sent and All Mail', async () => {
    const s = fakeServer({ '[Gmail]/Sent Mail': [msg(9, 'ana@example.org', 'To the lawyer', '03')], '[Gmail]/All Mail': [msg(4, 'a@b.example', 'x', '05')] })
    expect((await searchMail(ACCOUNT, 'pw', { folder: 'sent' }, { connect: s.connect })).found.map(f => f.subject)).toEqual(['To the lawyer'])
    expect((await searchMail(ACCOUNT, 'pw', { folder: 'all' }, { connect: s.connect })).folder).toBe('[Gmail]/All Mail')
    expect(s.calls.filter(c => c.name === 'mailboxOpen').map(c => c.args)).toEqual([['[Gmail]/Sent Mail', { readOnly: true }], ['[Gmail]/All Mail', { readOnly: true }]])
  })

  test('words, a subject and dates; a date that is not one is said plainly', async () => {
    const s = fakeServer({ INBOX: [msg(5, 'a@b.example', 'Visa letter', '22', 'your appointment')] })
    await searchMail(ACCOUNT, 'pw', { words: 'appointment', subject: 'Visa', since: '2026-10-01', before: '2026-10-31' }, { connect: s.connect })
    const q = s.calls.find(c => c.name === 'search')?.args[0] as Record<string, unknown>
    expect(q.body).toBe('appointment')
    expect(q.subject).toBe('Visa')
    expect((q.since as Date).toISOString()).toBe('2026-10-01T00:00:00.000Z')
    expect((q.before as Date).toISOString()).toBe('2026-10-31T00:00:00.000Z')
    await expect(searchMail(ACCOUNT, 'pw', { since: 'last week' }, { connect: s.connect })).rejects.toThrow('a date like 2026-10-01')
  })

  test(`at most ${MAX_FOUND} at a time, and it says there were more`, async () => {
    const many = Array.from({ length: MAX_FOUND + 5 }, (_, i) => msg(i + 1, 'a@b.example', `m${i + 1}`, String(10 + (i % 15))))
    const r = await searchMail(ACCOUNT, 'pw', {}, { connect: fakeServer({ INBOX: many }).connect })
    expect(r.found).toHaveLength(MAX_FOUND)
    expect(r.more).toBe(true)
  })

  test('a mailbox with no Sent folder Golaam can find says so', async () => {
    const s = fakeServer({}, { folders: [{ path: 'INBOX', specialUse: undefined }] })
    await expect(searchMail(ACCOUNT, 'pw', { folder: 'sent' }, { connect: s.connect })).rejects.toThrow("no Sent folder")
  })
})

describe('reading one', () => {
  test('by its id: its words, who it was to, what it replies to; never marked read', async () => {
    const s = fakeServer({ INBOX: [msg(3, 'sarah.khan@khanlee.example', 'Re: Deposit', '21', 'The landlord offers £600.')] })
    const m = await readById(ACCOUNT, 'pw', mailId('INBOX', '7', 3), { connect: s.connect })
    expect(m?.text).toBe('The landlord offers £600.')
    expect(m?.messageId).toBe('<3@x>')
    expect(m?.references).toEqual(['<0@x>'])
    expect(m?.to?.[0].address).toBe('ana@example.org')
    expect(s.calls.find(c => c.name === 'mailboxOpen')?.args).toEqual(['INBOX', { readOnly: true }])
    // BODY.PEEK: imapflow's source fetch never sets \Seen.
    expect((s.calls.find(c => c.name === 'fetch')?.args[1] as { source?: unknown }).source).toBeTruthy()
  })

  test('an id from before the folder was rebuilt, or not an id at all: nothing, never another message', async () => {
    const s = fakeServer({ INBOX: [msg(3, 'a@b.example', 'x', '21')] }, { uidValidity: 8n })
    expect(await readById(ACCOUNT, 'pw', mailId('INBOX', '7', 3), { connect: s.connect })).toBeNull()
    expect(parseMailId('nonsense')).toBeNull()
  })
})
