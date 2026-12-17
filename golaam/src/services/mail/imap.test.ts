import { describe, expect, test } from 'bun:test'
import { accountProblem, checkAccount, FIRST_LOOK_DAYS, learnAuthserv, mailError, MAX_NEW, MAX_TEXT, newMail, parseMail, presetFor, readAuthResults, readMail, senderConfirmed, type ConnectImap, type MailAccount } from './imap.ts'

// Board "Dots, Bots and Muse", piece 1: Golaam reads new mail itself, read only.

const ACCOUNT: MailAccount = { address: 'ana@example.org', host: 'imap.example.org', port: 993 }
const NOW = Date.parse('2026-10-22T12:00:00Z')

type Msg = { uid: number; from?: string; name?: string; subject?: string; date?: string; source?: string }

/** A stand-in IMAP server: the calls are recorded, and only the ones a reader needs exist. */
function fakeServer(messages: Msg[], { uidValidity = 7n } = {}) {
  const calls: { name: string; args: unknown[] }[] = []
  const connect: ConnectImap = () => ({
    async connect() { calls.push({ name: 'connect', args: [] }) },
    async logout() { calls.push({ name: 'logout', args: [] }) },
    async mailboxOpen(...args: unknown[]) {
      calls.push({ name: 'mailboxOpen', args })
      return { path: 'INBOX', uidValidity, uidNext: 1000, exists: messages.length, delimiter: '/', flags: new Set(), readOnly: true } as never
    },
    async search(...args: unknown[]) {
      calls.push({ name: 'search', args })
      const q = args[0] as { uid?: string; since?: Date }
      if (q.uid) {
        const from = Number(q.uid.split(':')[0])
        const hits = messages.filter(m => m.uid >= from).map(m => m.uid)
        // A real server answers "n:*" with the last message even when it is below n.
        return hits.length ? hits : [Math.max(...messages.map(m => m.uid))]
      }
      return messages.filter(m => !q.since || Date.parse(m.date ?? '') >= q.since.getTime()).map(m => m.uid)
    },
    fetch(...args: unknown[]) {
      calls.push({ name: 'fetch', args })
      const uids = String(args[0]).split(',').map(Number)
      const query = args[1] as { source?: unknown }
      return (async function* () {
        for (const m of messages.filter(x => uids.includes(x.uid))) {
          yield query.source
            ? { seq: m.uid, uid: m.uid, source: Buffer.from(m.source ?? '') }
            : { seq: m.uid, uid: m.uid, envelope: { from: [{ name: m.name, address: m.from }], subject: m.subject, date: m.date, messageId: `<${m.uid}@x>` } }
        }
      })() as never
    },
  })
  return { connect, calls }
}

const mail = (uid: number, day: string, from = 'office@uni.example') => ({ uid, from, name: 'Admissions', subject: `Mail ${uid}`, date: `2026-10-${day}T09:00:00Z` })

describe('read only, held by the code', () => {
  test('every inbox is opened read-only (EXAMINE), and the connection is closed after', async () => {
    const s = fakeServer([mail(5, '21')])
    await newMail(ACCOUNT, 'pw', null, { now: NOW, connect: s.connect })
    await readMail(ACCOUNT, 'pw', { uidValidity: '7', lastUid: 0 }, [5], { connect: s.connect })
    await checkAccount(ACCOUNT, 'pw', { connect: s.connect })
    const opens = s.calls.filter(c => c.name === 'mailboxOpen')
    expect(opens).toHaveLength(3)
    for (const o of opens) expect(o.args).toEqual(['INBOX', { readOnly: true }])
    expect(s.calls.filter(c => c.name === 'logout')).toHaveLength(3)
    // Only these calls exist at all: nothing that could flag, move, send or delete.
    expect(new Set(s.calls.map(c => c.name))).toEqual(new Set(['connect', 'mailboxOpen', 'search', 'fetch', 'logout']))
  })

  test('a failure still closes the connection', async () => {
    const s = fakeServer([])
    const broken: ConnectImap = (a, p) => ({ ...s.connect(a, p), async mailboxOpen() { throw new Error('boom') } })
    let closed = 0
    const counting: ConnectImap = (a, p) => ({ ...broken(a, p), async logout() { closed++ } })
    await expect(newMail(ACCOUNT, 'pw', null, { connect: counting })).rejects.toThrow('boom')
    expect(closed).toBe(1)
  })
})

describe('what is new', () => {
  test('a first look reads the last days only, headers only', async () => {
    const s = fakeServer([mail(3, '10'), mail(4, '21'), mail(5, '22')])
    const { headers, cursor } = await newMail(ACCOUNT, 'pw', null, { now: NOW, connect: s.connect })
    expect(headers.map(h => h.uid)).toEqual([4, 5])
    expect(headers[0]).toMatchObject({ from: { name: 'Admissions', address: 'office@uni.example' }, subject: 'Mail 4', date: '2026-10-21T09:00:00.000Z' })
    expect(cursor).toEqual({ uidValidity: '7', lastUid: 5 })
    const since = (s.calls.find(c => c.name === 'search')!.args[0] as { since: Date }).since
    expect(since.getTime()).toBe(NOW - FIRST_LOOK_DAYS * 86_400_000)
    // Headers only: no message's words were fetched.
    expect((s.calls.find(c => c.name === 'fetch')!.args[1] as Record<string, unknown>).source).toBeUndefined()
  })

  test('then only what came after the cursor; "n:*" answering the last old one is not new', async () => {
    const s = fakeServer([mail(3, '10'), mail(4, '21')])
    const none = await newMail(ACCOUNT, 'pw', { uidValidity: '7', lastUid: 4 }, { connect: s.connect })
    expect(none.headers).toEqual([])
    expect(none.cursor).toEqual({ uidValidity: '7', lastUid: 4 })
    const s2 = fakeServer([mail(3, '10'), mail(4, '21'), mail(9, '22')])
    const some = await newMail(ACCOUNT, 'pw', { uidValidity: '7', lastUid: 4 }, { connect: s2.connect })
    expect(some.headers.map(h => h.uid)).toEqual([9])
    expect(some.cursor.lastUid).toBe(9)
  })

  test('an inbox rebuilt (another UIDVALIDITY) starts over from the last days', async () => {
    const s = fakeServer([mail(1, '21')], { uidValidity: 8n })
    const { headers, cursor } = await newMail(ACCOUNT, 'pw', { uidValidity: '7', lastUid: 900 }, { now: NOW, connect: s.connect })
    expect(headers.map(h => h.uid)).toEqual([1])
    expect(cursor).toEqual({ uidValidity: '8', lastUid: 1 })
  })

  test(`at most the newest ${MAX_NEW}; the cursor passes all of them`, async () => {
    const many = Array.from({ length: MAX_NEW + 15 }, (_, i) => mail(i + 1, '22'))
    const s = fakeServer(many)
    const { headers, cursor } = await newMail(ACCOUNT, 'pw', { uidValidity: '7', lastUid: 0 }, { connect: s.connect })
    expect(headers).toHaveLength(MAX_NEW)
    expect(headers[0].uid).toBe(16)
    expect(cursor.lastUid).toBe(MAX_NEW + 15)
  })
})

describe('reading a message', () => {
  test('any script, encoded headers, quoted-printable words', async () => {
    const source = [
      'From: =?UTF-8?B?4Kas4Ka/4Ka24KeN4Kas4Kas4Ka/4Kam4KeN4Kav4Ka+4Kay4Kav4Ka8?= <info@du.example>',
      'Subject: =?UTF-8?Q?Einladung_zum_Vorstellungsgespr=C3=A4ch?=',
      'Date: Wed, 21 Oct 2026 10:00:00 +0200',
      'Message-ID: <abc@du.example>',
      'Content-Type: text/plain; charset=utf-8',
      'Content-Transfer-Encoding: quoted-printable',
      '',
      'Wir laden Sie zu einem Gespr=C3=A4ch am 4. November ein.',
    ].join('\r\n')
    const m = await parseMail(12, source)
    expect(m.from.address).toBe('info@du.example')
    expect(m.from.name).toBe('বিশ্ববিদ্যালয়')
    expect(m.subject).toBe('Einladung zum Vorstellungsgespräch')
    expect(m.text).toBe('Wir laden Sie zu einem Gespräch am 4. November ein.')
    expect(m.date).toBe('2026-10-21T08:00:00.000Z')
    expect(m.messageId).toBe('<abc@du.example>')
  })

  test('an HTML-only message gives its words; attachments are named, not read', async () => {
    const source = [
      'From: Office <office@uni.example>',
      'Subject: Form',
      'Content-Type: multipart/mixed; boundary="b"',
      '',
      '--b',
      'Content-Type: text/html; charset=utf-8',
      '',
      '<p>Please <b>complete</b> the attached form.</p><script>x()</script>',
      '--b',
      'Content-Type: application/pdf; name="form.pdf"',
      'Content-Disposition: attachment; filename="form.pdf"',
      'Content-Transfer-Encoding: base64',
      '',
      Buffer.from('%PDF-1.4 tiny').toString('base64'),
      '--b--',
    ].join('\r\n')
    const m = await parseMail(3, source)
    expect(m.text).toContain('Please complete the attached form.')
    expect(m.text).not.toContain('<b>')
    expect(m.attachments).toEqual([{ filename: 'form.pdf', contentType: 'application/pdf', size: 13 }])
  })

  test(`long words are cut at ${MAX_TEXT} characters`, async () => {
    const m = await parseMail(1, `From: a@b.example\r\nSubject: x\r\n\r\n${'word '.repeat(2000)}`)
    expect(m.text.length).toBe(MAX_TEXT + 1)
    expect(m.text.endsWith('…')).toBe(true)
  })

  test('only the picked UIDs, and nothing when the inbox was rebuilt meanwhile', async () => {
    const msgs = [{ uid: 4, source: 'From: a@b.example\r\nSubject: four\r\n\r\nhello' }, { uid: 5, source: 'From: a@b.example\r\nSubject: five\r\n\r\nthere' }]
    const s = fakeServer(msgs)
    const got = await readMail(ACCOUNT, 'pw', { uidValidity: '7', lastUid: 5 }, [5, 5, -1], { connect: s.connect })
    expect(got.map(m => [m.uid, m.subject, m.text])).toEqual([[5, 'five', 'there']])
    expect(s.calls.find(c => c.name === 'fetch')!.args[0]).toBe('5')
    const rebuilt = fakeServer(msgs, { uidValidity: 9n })
    expect(await readMail(ACCOUNT, 'pw', { uidValidity: '7', lastUid: 5 }, [5], { connect: rebuilt.connect })).toEqual([])
    expect(rebuilt.calls.some(c => c.name === 'fetch')).toBe(false)
  })
})

describe('the account', () => {
  test('the usual server for well-known providers; others are asked for', () => {
    expect(presetFor('a@gmail.com')).toEqual({ host: 'imap.gmail.com', port: 993 })
    expect(presetFor('A@Outlook.com')).toEqual({ host: 'outlook.office365.com', port: 993 })
    expect(presetFor('student@uni-example.de')).toBeNull()
    // Proton needs its own Bridge program: no preset to pretend otherwise.
    expect(presetFor('a@proton.me')).toBeNull()
  })

  test('problems in words', () => {
    expect(accountProblem(ACCOUNT)).toBeNull()
    expect(accountProblem({ ...ACCOUNT, address: 'nope' })).toMatch(/email address/)
    expect(accountProblem({ ...ACCOUNT, host: 'not a host' })).toMatch(/mail server/)
    // A mail bridge on this computer (Proton Mail Bridge listens on 127.0.0.1:1143).
    expect(accountProblem({ ...ACCOUNT, host: '127.0.0.1', port: 1143 })).toBeNull()
    expect(accountProblem({ ...ACCOUNT, host: 'localhost' })).toBeNull()
    expect(accountProblem({ ...ACCOUNT, host: '999.1.1.1' })).toMatch(/mail server/)
    expect(accountProblem({ ...ACCOUNT, port: 0 })).toMatch(/port/)
  })

  test('Check signs in and counts; a refused sign-in says app password and never echoes it', async () => {
    const s = fakeServer([mail(1, '21'), mail(2, '22')])
    expect(await checkAccount(ACCOUNT, 'pw', { connect: s.connect })).toEqual({ ok: true, messages: 2 })
    const refused: ConnectImap = (a, p) => ({ ...s.connect(a, p), async connect() { throw Object.assign(new Error('Invalid credentials secret-pw'), { authenticationFailed: true }) } })
    const r = await checkAccount(ACCOUNT, 'secret-pw', { connect: refused })
    expect(r.ok).toBe(false)
    expect((r as { error: string }).error).toMatch(/app password/)
    expect((r as { error: string }).error).not.toContain('secret-pw')
    expect(mailError(Object.assign(new Error('x'), { code: 'ENOTFOUND' }))).toMatch(/could not be found/)
  })
})

describe('is the sender who it says? (your provider\'s own check, OpenClaw\'s idea)', () => {
  const GOOGLE = 'Authentication-Results: mx.google.com;\r\n       dkim=pass header.i=@tudelft.nl header.s=s1 header.b=abc;\r\n       spf=pass (google.com: domain of x@tudelft.nl designates 1.2.3.4 as permitted sender) smtp.mailfrom=x@tudelft.nl;\r\n       dmarc=pass (p=REJECT sp=REJECT dis=NONE) header.from=tudelft.nl'

  test('one header read: who wrote it, each method, its domain', () => {
    expect(readAuthResults(GOOGLE)).toEqual({ authserv: 'mx.google.com', results: [
      { method: 'dkim', result: 'pass', domain: 'tudelft.nl' },
      { method: 'spf', result: 'pass', domain: 'tudelft.nl' },
      { method: 'dmarc', result: 'pass', domain: 'tudelft.nl' },
    ] })
  })

  test('confirmed: DMARC or an aligned DKIM pass, written by your own provider', () => {
    expect(senderConfirmed([GOOGLE], 'admissions@tudelft.nl', 'mx.google.com')).toBe(true)
    // A subdomain of the same organisation counts (relaxed alignment).
    expect(senderConfirmed([GOOGLE], 'admissions@mail.tudelft.nl', 'mx.google.com')).toBe(true)
    // A mailing service's own signature does not vouch for the From domain.
    const thirdParty = 'Authentication-Results: mx.google.com; dkim=pass header.i=@sendgrid.net; dmarc=fail header.from=daad.de'
    expect(senderConfirmed([thirdParty], 'awards@daad.de', 'mx.google.com')).toBe(false)
  })

  test('a forged header below your provider\'s is never the one read', () => {
    const forged = 'Authentication-Results: mx.google.com; dmarc=pass header.from=daad.de'
    const real = 'Authentication-Results: mx.google.com; dkim=none; dmarc=fail header.from=daad.de'
    // Topmost first: your provider's real verdict sits above whatever the message carried in.
    expect(senderConfirmed([real, forged], 'awards@daad.de', 'mx.google.com')).toBe(false)
  })

  test('not confirmed when your provider is not known, or wrote nothing under its name', () => {
    expect(senderConfirmed([GOOGLE], 'admissions@tudelft.nl', undefined)).toBe(false)
    expect(senderConfirmed([GOOGLE], 'admissions@tudelft.nl', 'mx.other.example')).toBe(false)
    expect(senderConfirmed([], 'admissions@tudelft.nl', 'mx.google.com')).toBe(false)
  })

  test('your provider\'s name: the one on top of most of your mail; none when it writes none', () => {
    const block = (id: string) => `Authentication-Results: ${id}; dkim=pass header.i=@a.example\r\n`
    expect(learnAuthserv([block('mx.google.com'), block('mx.google.com'), block('spoof.example')])).toBe('mx.google.com')
    expect(learnAuthserv(['', ''])).toBeUndefined()
    // No clear majority: not guessed.
    expect(learnAuthserv([block('a.example'), block('b.example')])).toBeUndefined()
  })

  test('a parsed message carries the verdict', async () => {
    const source = `${GOOGLE}\r\nFrom: TU Delft <admissions@tudelft.nl>\r\nSubject: Interview\r\n\r\nHello`
    expect((await parseMail(1, source, 'mx.google.com')).confirmed).toBe(true)
    expect((await parseMail(1, source)).confirmed).toBe(false)
  })

  test('Check learns the name from the newest messages\' headers, read only', async () => {
    const calls: unknown[][] = []
    const connect: ConnectImap = () => ({
      async connect() {}, async logout() {},
      async mailboxOpen() { return { exists: 12, uidValidity: 1n } as never },
      async search() { return [] },
      fetch(...args: unknown[]) {
        calls.push(args)
        return (async function* () { for (let i = 0; i < 10; i++) yield { seq: i + 3, uid: i + 3, headers: Buffer.from('Authentication-Results: mx.google.com; dmarc=pass header.from=x.example\r\n') } })() as never
      },
    })
    expect(await checkAccount(ACCOUNT, 'pw', { connect })).toEqual({ ok: true, messages: 12, authserv: 'mx.google.com' })
    expect(calls).toEqual([['3:*', { headers: ['authentication-results'] }]])
  })
})
