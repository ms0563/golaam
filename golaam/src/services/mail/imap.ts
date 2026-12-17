/**
 * Golaam reading your mail: new mail in the inbox, read only.
 *
 * Board "Dots, Bots and Muse", piece 1 (the look). The user chose this road
 * (2026-10-22): any mailbox, with an app password, over IMAP, so it works for
 * Gmail, a university mailbox and most others, and on every model (Claude on
 * the plan cannot see the Plugins' signed-in Gmail; see PROGRESS.md).
 *
 * Read only, held twice by the code, never by asking anyone: the inbox is
 * opened read-only (IMAP EXAMINE, so the server keeps every flag as it is),
 * and messages are fetched with BODY.PEEK (imapflow's fetch), so nothing is
 * marked as read. Nothing here can send, move, flag or delete.
 *
 * Two steps, so a message's words are read only when it is worth it:
 * newMail() gives the headers of what arrived since the last look (who, what,
 * when), and readMail() the text of the ones picked. The cursor is the
 * inbox's UIDVALIDITY with the last UID seen (RFC 3501: a UID is only good
 * while UIDVALIDITY stays the same).
 *
 * imapflow and mailparser: MIT, by Andris Reinman (Nodemailer); html-to-text
 * (MIT), the one mailparser itself uses.
 */
import { ImapFlow } from 'imapflow'
import { simpleParser } from 'mailparser'
import { htmlToText } from 'html-to-text'
import { existsSync, mkdirSync, writeFileSync } from 'fs'
import { basename, join } from 'path'

/**
 * authserv: the name your own mail provider signs its Authentication-Results
 * with (mx.google.com for Gmail), learned at Check from your newest mail
 * (learnAuthserv). Only its verdict is believed: anyone can write such a
 * header into a message, but only your provider's sits on top under its name.
 */
export type MailAccount = { address: string; host: string; port: number; authserv?: string; smtpHost?: string; smtpPort?: number }
export type MailCursor = { uidValidity: string; lastUid: number }
export type MailHeader = { uid: number; from: { name: string; address: string }; subject: string; date: string; messageId?: string }
/**
 * confirmed: your provider checked the sender is who it says (senderConfirmed); false when it did not or could not.
 * to and references: who it was written to, and the thread it belongs to (for a reply that lands in it).
 */
export type Mail = MailHeader & {
  text: string
  attachments: { filename: string; contentType: string; size: number }[]
  confirmed: boolean
  to?: { name: string; address: string }[]
  cc?: { name: string; address: string }[]
  references?: string[]
}

/** At most this many of the newest messages in one look. */
export const MAX_NEW = 60
/** A first look (or one after the inbox was rebuilt) goes back this far. */
export const FIRST_LOOK_DAYS = 2
/** The words of one message the model is given, at most. */
export const MAX_TEXT = 4000
/** A message is read up to this size: its words come first; big attachments are not downloaded. */
const MAX_SOURCE = 512 * 1024

/** The subset of ImapFlow used here, so tests can stand in for a server. */
export type ImapClient = Pick<ImapFlow, 'connect' | 'logout' | 'mailboxOpen' | 'search' | 'fetch'>
export type ConnectImap = (account: MailAccount, password: string) => ImapClient

export const connectImap: ConnectImap = (account, password) =>
  new ImapFlow({
    host: account.host,
    port: account.port,
    secure: account.port === 993,
    auth: { user: account.address, pass: password },
    // imapflow logs to stdout by default; a background worker's output is nobody's.
    logger: false,
    connectionTimeout: 30_000,
    greetingTimeout: 15_000,
    socketTimeout: 60_000,
    // One look, then gone: no IDLE.
    disableAutoIdle: true,
  })

/** The usual IMAP server for an address's provider; others are asked for. */
export function presetFor(address: string): { host: string; port: number } | null {
  const domain = address.trim().toLowerCase().split('@')[1] ?? ''
  const known: Record<string, string> = {
    'gmail.com': 'imap.gmail.com',
    'googlemail.com': 'imap.gmail.com',
    'outlook.com': 'outlook.office365.com',
    'hotmail.com': 'outlook.office365.com',
    'live.com': 'outlook.office365.com',
    'yahoo.com': 'imap.mail.yahoo.com',
    'icloud.com': 'imap.mail.me.com',
    'me.com': 'imap.mail.me.com',
    'aol.com': 'imap.aol.com',
    'gmx.com': 'imap.gmx.com',
    'gmx.de': 'imap.gmx.net',
    'web.de': 'imap.web.de',
    'proton.me': '',
  }
  if (!(domain in known)) return null
  return known[domain] ? { host: known[domain], port: 993 } : null
}

/** A server's name (imap.gmail.com), or one on this computer: a mail bridge (Proton Mail Bridge: 127.0.0.1). */
const isHost = (h: string) =>
  /^[a-z0-9.-]+\.[a-z]{2,}$/i.test(h) || h.toLowerCase() === 'localhost' || (/^\d{1,3}(\.\d{1,3}){3}$/.test(h) && h.split('.').every(n => Number(n) <= 255))

/** Why an account cannot be used, or null. */
export function accountProblem(account: Partial<MailAccount>): string | null {
  if (!account.address || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(account.address.trim())) return 'That does not look like an email address.'
  if (!isHost(String(account.host ?? '').trim())) return 'Give the mail server, like imap.gmail.com.'
  if (!Number.isInteger(account.port) || account.port! < 1 || account.port! > 65535) return 'The port is a number, usually 993.'
  // The sending server (board "Mail at the desk"): optional; a known provider's is filled in from the address (outbox.ts smtpFor).
  if (account.smtpHost && !isHost(String(account.smtpHost).trim())) return 'Give the sending server, like smtp.gmail.com.'
  if (account.smtpPort !== undefined && (!Number.isInteger(account.smtpPort) || account.smtpPort < 1 || account.smtpPort > 65535)) return 'The sending port is a number, usually 465 or 587.'
  return null
}

const addressOf = (list: { name?: string; address?: string }[] | undefined) => ({
  name: (list?.[0]?.name ?? '').trim(),
  address: (list?.[0]?.address ?? '').trim().toLowerCase(),
})
const isoOf = (d: Date | string | undefined): string => {
  const t = d ? new Date(d) : null
  return t && !Number.isNaN(t.getTime()) ? t.toISOString() : ''
}

/** Plain words, whitespace kept short, cut at MAX_TEXT. */
export function plainText(text: string): string {
  const t = text.replace(/\r/g, '').replace(/[ \t ]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim()
  return t.length > MAX_TEXT ? `${t.slice(0, MAX_TEXT)}…` : t
}

async function session<T, C extends ImapClient = ImapClient>(account: MailAccount, password: string, connect: (account: MailAccount, password: string) => C, work: (c: C) => Promise<T>): Promise<T> {
  const client = connect(account, password)
  await client.connect()
  try {
    return await work(client)
  } finally {
    await client.logout().catch(() => {})
  }
}

/**
 * What arrived since the cursor: headers only, newest last, at most MAX_NEW
 * (the newest). Without a cursor, or when the inbox was rebuilt (another
 * UIDVALIDITY), the last FIRST_LOOK_DAYS days. The next cursor is the highest
 * UID seen, so mail past the cap is not offered again.
 */
export async function newMail(
  account: MailAccount,
  password: string,
  cursor: MailCursor | null,
  { now = Date.now(), connect = connectImap }: { now?: number; connect?: ConnectImap } = {},
): Promise<{ headers: MailHeader[]; cursor: MailCursor }> {
  return session(account, password, connect, async client => {
    const box = await client.mailboxOpen('INBOX', { readOnly: true })
    const uidValidity = String(box.uidValidity)
    const same = cursor && cursor.uidValidity === uidValidity
    const found = same
      ? await client.search({ uid: `${cursor!.lastUid + 1}:*` }, { uid: true })
      : await client.search({ since: new Date(now - FIRST_LOOK_DAYS * 86_400_000) }, { uid: true })
    // "n:*" always matches the last message, even below n (RFC 3501): only what is new.
    const uids = (Array.isArray(found) ? found : []).filter(u => !same || u > cursor!.lastUid).sort((a, b) => a - b)
    const lastUid = Math.max(same ? cursor!.lastUid : 0, ...uids, 0)
    const picked = uids.slice(-MAX_NEW)
    const headers: MailHeader[] = []
    if (picked.length) {
      for await (const m of client.fetch(picked.join(','), { uid: true, envelope: true, internalDate: true }, { uid: true })) {
        const e = m.envelope ?? {}
        headers.push({
          uid: m.uid,
          from: addressOf(e.from),
          subject: (e.subject ?? '').replace(/\s+/g, ' ').trim(),
          date: isoOf(e.date) || isoOf(m.internalDate),
          ...(e.messageId ? { messageId: e.messageId } : {}),
        })
      }
    }
    headers.sort((a, b) => a.uid - b.uid)
    return { headers, cursor: { uidValidity, lastUid } }
  })
}

// ---------- is the sender who it says? ----------

/** One Authentication-Results header (RFC 8601): who wrote it, and each method's result with its domain. */
export function readAuthResults(value: string): { authserv: string; results: { method: string; result: string; domain: string }[] } {
  const v = value.replace(/^\s*authentication-results\s*:/i, '').replace(/\([^)]*\)/g, ' ').replace(/\s+/g, ' ').trim()
  const [head = '', ...rest] = v.split(';')
  const authserv = head.trim().split(' ')[0]?.toLowerCase() ?? ''
  const results = rest.map(r => {
    const m = /^\s*([a-z0-9-]+)\s*=\s*([a-z]+)/i.exec(r)
    const domain = /(?:header\.from|header\.d|header\.i|smtp\.mailfrom)\s*=\s*"?@?([^\s;"]+)/i.exec(r)?.[1] ?? ''
    return m ? { method: m[1].toLowerCase(), result: m[2].toLowerCase(), domain: domain.replace(/^.*@/, '').toLowerCase() } : null
  }).filter((r): r is { method: string; result: string; domain: string } => !!r)
  return { authserv, results }
}

/** Same organisation: one domain is the other or sits under it (mail.tudelft.nl and tudelft.nl), DMARC's relaxed alignment. */
const aligned = (a: string, b: string) => !!a && !!b && (a === b || a.endsWith(`.${b}`) || b.endsWith(`.${a}`))

/**
 * Whether your own provider confirmed the sender: its Authentication-Results
 * (the first under its authserv name) says DMARC passed for the From domain,
 * or a DKIM signature of that domain passed. Not confirmed when the provider
 * is not known yet, wrote nothing, or said anything else.
 */
export function senderConfirmed(authLines: string[], fromAddress: string, authserv: string | undefined): boolean {
  if (!authserv) return false
  const fromDomain = fromAddress.split('@')[1]?.toLowerCase() ?? ''
  const own = authLines.map(readAuthResults).find(r => r.authserv === authserv)
  if (!own || !fromDomain) return false
  return own.results.some(r => r.result === 'pass' && (r.method === 'dmarc' || r.method === 'dkim') && aligned(r.domain, fromDomain))
}

/** The Authentication-Results headers of a parsed message, topmost first (each server adds its own on top). */
const authLinesOf = (headerLines: readonly { key: string; line: string }[] | undefined) => (headerLines ?? []).filter(h => h.key === 'authentication-results').map(h => h.line)

/** Turn one message's source into what the look reads. */
export async function parseMail(uid: number, source: Buffer | string, authserv?: string): Promise<Mail> {
  const p = await simpleParser(source, { skipImageLinks: true, skipTextLinks: true })
  const from = p.from?.value?.[0]
  const address = (from?.address ?? '').trim().toLowerCase()
  const people = (field: typeof p.to) => (Array.isArray(field) ? field : field ? [field] : []).flatMap(a => a.value ?? []).map(v => ({ name: (v.name ?? '').trim(), address: (v.address ?? '').trim().toLowerCase() })).filter(v => v.address)
  const references = Array.isArray(p.references) ? p.references : p.references ? [p.references] : []
  const to = people(p.to)
  const cc = people(p.cc)
  return {
    uid,
    from: { name: (from?.name ?? '').trim(), address },
    subject: (p.subject ?? '').replace(/\s+/g, ' ').trim(),
    date: isoOf(p.date),
    ...(p.messageId ? { messageId: p.messageId } : {}),
    ...(to.length ? { to } : {}),
    ...(cc.length ? { cc } : {}),
    ...(references.length ? { references } : {}),
    // mailparser turns HTML into words only when it is the whole message; an HTML part beside an attachment is left as HTML.
    text: plainText(p.text?.trim() ? p.text : typeof p.html === 'string' ? htmlToText(p.html, { wordwrap: false, selectors: [{ selector: 'a', options: { ignoreHref: true } }, { selector: 'img', format: 'skip' }] }) : ''),
    attachments: (p.attachments ?? []).map(a => ({ filename: a.filename ?? '', contentType: a.contentType ?? '', size: a.size ?? 0 })),
    confirmed: senderConfirmed(authLinesOf(p.headerLines), address, authserv),
  }
}

/** The words of the messages picked, by UID, in the inbox the cursor names. */
export async function readMail(
  account: MailAccount,
  password: string,
  cursor: MailCursor,
  uids: number[],
  { connect = connectImap }: { connect?: ConnectImap } = {},
): Promise<Mail[]> {
  const wanted = [...new Set(uids.filter(u => Number.isInteger(u) && u > 0))]
  if (!wanted.length) return []
  return session(account, password, connect, async client => {
    const box = await client.mailboxOpen('INBOX', { readOnly: true })
    // Rebuilt since the headers were read: those UIDs now name other messages.
    if (String(box.uidValidity) !== cursor.uidValidity) return []
    const out: Mail[] = []
    for await (const m of client.fetch(wanted.join(','), { uid: true, source: { maxLength: MAX_SOURCE } }, { uid: true })) {
      if (!m.source) continue
      try {
        out.push(await parseMail(m.uid, m.source, account.authserv))
      } catch { /* one message that cannot be read is skipped */ }
    }
    return out.sort((a, b) => a.uid - b.uid)
  })
}

// ---------- a chat looking through your mail (board "Mail at the desk", step 4) ----------
// Read only, as everything in this file: EXAMINE, and BODY.PEEK.

/** Where a chat may look: the inbox, what you sent, or everything (the server's All Mail; else the inbox). */
export type MailFolder = 'inbox' | 'sent' | 'all'
export type MailQuery = { folder?: MailFolder; from?: string; to?: string; subject?: string; words?: string; since?: string; before?: string; limit?: number }
/** One result: its headers, who it was to, and an id to read it by. */
export type FoundMail = MailHeader & { id: string; to: { name: string; address: string }[] }
/** At most this many results at a time. */
export const MAX_FOUND = 20

/** A folder's path as your server names it, by the role it marks it with (\Sent, \Drafts, \All), or null. */
export async function specialFolder(client: Pick<ImapFlow, 'list'>, use: '\\Sent' | '\\Drafts' | '\\All'): Promise<string | null> {
  const boxes = await client.list()
  return boxes.find(b => b.specialUse === use)?.path ?? null
}

async function folderPath(client: SearchClient, folder: MailFolder | undefined): Promise<string> {
  if (!folder || folder === 'inbox') return 'INBOX'
  const path = await specialFolder(client, folder === 'sent' ? '\\Sent' : '\\All')
  if (path) return path
  if (folder === 'sent') throw new Error('Your mailbox has no Sent folder Golaam can find.')
  return 'INBOX'
}

/** A chat's searches also list the folders (to find Sent and All Mail): still read only. */
export type SearchClient = ImapClient & Pick<ImapFlow, 'list'>
export type ConnectSearch = (account: MailAccount, password: string) => SearchClient

/** A message's id for a chat: its folder, the folder's UIDVALIDITY and its UID, so an old id never names another message. */
export function mailId(path: string, uidValidity: string, uid: number): string {
  return Buffer.from(JSON.stringify([path, uidValidity, uid])).toString('base64url')
}

export function parseMailId(id: string): { path: string; uidValidity: string; uid: number } | null {
  try {
    const [path, uidValidity, uid] = JSON.parse(Buffer.from(String(id), 'base64url').toString('utf8'))
    return typeof path === 'string' && typeof uidValidity === 'string' && Number.isInteger(uid) && uid > 0 ? { path, uidValidity, uid } : null
  } catch {
    return null
  }
}

/** "2026-10-01" as the start of that day (UTC); anything else is said back plainly. */
function dayOf(value: string | undefined, what: string): Date | undefined {
  if (!value) return undefined
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim())
  const d = m ? new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))) : null
  if (!d || Number.isNaN(d.getTime())) throw new Error(`"${value}" is not a date: give ${what} as a date like 2026-10-01.`)
  return d
}

/** Messages that match, newest first, at most MAX_FOUND (or `limit`, if fewer); headers only. */
export async function searchMail(
  account: MailAccount,
  password: string,
  query: MailQuery,
  { connect = connectImap as ConnectSearch }: { connect?: ConnectSearch } = {},
): Promise<{ folder: string; found: FoundMail[]; more: boolean }> {
  const since = dayOf(query.since, 'since')
  const before = dayOf(query.before, 'before')
  const criteria: Record<string, unknown> = {}
  if (query.from?.trim()) criteria.from = query.from.trim()
  if (query.to?.trim()) criteria.to = query.to.trim()
  if (query.subject?.trim()) criteria.subject = query.subject.trim()
  if (query.words?.trim()) criteria.body = query.words.trim()
  if (since) criteria.since = since
  if (before) criteria.before = before
  const limit = Math.min(MAX_FOUND, Math.max(1, Math.floor(query.limit ?? MAX_FOUND)))
  return session(account, password, connect, async client => {
    const path = await folderPath(client, query.folder)
    const box = await client.mailboxOpen(path, { readOnly: true })
    const uidValidity = String(box.uidValidity)
    const hits = await client.search(Object.keys(criteria).length ? criteria : { all: true }, { uid: true })
    const uids = (Array.isArray(hits) ? hits : []).sort((a, b) => b - a)
    const picked = uids.slice(0, limit)
    const found: FoundMail[] = []
    if (picked.length) {
      for await (const m of client.fetch(picked.join(','), { uid: true, envelope: true, internalDate: true }, { uid: true })) {
        const e = m.envelope ?? {}
        found.push({
          id: mailId(path, uidValidity, m.uid),
          uid: m.uid,
          from: addressOf(e.from),
          to: (e.to ?? []).map(t => ({ name: (t.name ?? '').trim(), address: (t.address ?? '').trim().toLowerCase() })),
          subject: (e.subject ?? '').replace(/\s+/g, ' ').trim(),
          date: isoOf(e.date) || isoOf(m.internalDate),
          ...(e.messageId ? { messageId: e.messageId } : {}),
        })
      }
    }
    found.sort((a, b) => b.date.localeCompare(a.date) || b.uid - a.uid)
    return { folder: path, found, more: uids.length > picked.length }
  })
}

/** One message by its id: its words and who it was to; null when the id no longer names it. */
export async function readById(
  account: MailAccount,
  password: string,
  id: string,
  { connect = connectImap }: { connect?: ConnectImap } = {},
): Promise<(Mail & { id: string }) | null> {
  const ref = parseMailId(id)
  if (!ref) return null
  return session(account, password, connect, async client => {
    const box = await client.mailboxOpen(ref.path, { readOnly: true })
    if (String(box.uidValidity) !== ref.uidValidity) return null
    for await (const m of client.fetch(String(ref.uid), { uid: true, source: { maxLength: MAX_SOURCE } }, { uid: true })) {
      if (m.source) return { ...(await parseMail(m.uid, m.source, account.authserv)), id }
    }
    return null
  })
}

/** An email read whole to save one of its attachments: at most this big. */
const MAX_ATTACHMENT_SOURCE = 25 * 1024 * 1024

/** A sender's file name as a file name only: never a path, never a name Windows refuses. */
function safeName(name: string): string {
  const base = name.split(/[\\/]/).pop()?.replace(/[<>:"|?*\u0000-\u001f]/g, '').replace(/^\.+/, '').trim() ?? ''
  return base || 'attachment'
}

/** A path in `dir` not yet taken: "form.pdf", else "form (2).pdf", "form (3).pdf"… */
function freePath(dir: string, name: string): string {
  const dot = name.lastIndexOf('.')
  const [stem, ext] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, '']
  for (let n = 1; ; n++) {
    const path = join(dir, n === 1 ? name : `${stem} (${n})${ext}`)
    if (!existsSync(path)) return path
  }
}

export type SavedAttachment = { ok: true; path: string; filename: string; size: number; contentType: string } | { ok: false; error: string }

/**
 * One attachment of an email, saved into `dir` (board "A form by email,
 * filled", 5.2): the email read whole, read only (EXAMINE and BODY.PEEK, as
 * every read here), up to 25 MB; never over a file already there.
 */
export async function saveAttachment(
  account: MailAccount,
  password: string,
  id: string,
  filename: string,
  dir: string,
  { connect = connectImap }: { connect?: ConnectImap } = {},
): Promise<SavedAttachment> {
  const ref = parseMailId(id)
  if (!ref) return { ok: false, error: 'That is not an email id: search or read first.' }
  const source = await session(account, password, connect, async client => {
    const box = await client.mailboxOpen(ref.path, { readOnly: true })
    if (String(box.uidValidity) !== ref.uidValidity) return null
    for await (const m of client.fetch(String(ref.uid), { uid: true, source: { maxLength: MAX_ATTACHMENT_SOURCE } }, { uid: true })) if (m.source) return m.source
    return null
  })
  if (!source) return { ok: false, error: 'That email is no longer there: search again.' }
  const parsed = await simpleParser(source)
  const files = (parsed.attachments ?? []).filter(a => a.filename)
  const wanted = files.find(a => a.filename === filename) ?? files.find(a => a.filename?.toLowerCase() === filename.toLowerCase())
  if (!wanted) return { ok: false, error: `That email has no attachment named "${filename}". ${files.length ? `It has: ${files.map(a => a.filename).join(', ')}.` : 'It has none.'}` }
  mkdirSync(dir, { recursive: true })
  const path = freePath(dir, safeName(wanted.filename ?? filename))
  writeFileSync(path, wanted.content)
  return { ok: true, path, filename: basename(path), size: wanted.content.length, contentType: wanted.contentType ?? '' }
}

/** How many of the newest messages Check reads the provider's name from. */
const LEARN_FROM = 10

/**
 * The name your provider signs with: the authserv-id topmost on most of your
 * newest messages. A stranger can put any header in one message, never on top
 * of most of your mail. Undefined when your provider writes none.
 */
export function learnAuthserv(headerBlocks: string[]): string | undefined {
  const counts = new Map<string, number>()
  for (const block of headerBlocks) {
    const first = /^authentication-results\s*:([^\n]*(?:\n[ \t][^\n]*)*)/im.exec(block.replace(/\r/g, ''))
    const id = first ? readAuthResults(first[1]).authserv : ''
    if (id) counts.set(id, (counts.get(id) ?? 0) + 1)
  }
  const [best] = [...counts].sort((a, b) => b[1] - a[1])
  return best && best[1] * 2 > headerBlocks.length ? best[0] : undefined
}

/** Settings' "Check": signs in, opens the inbox read-only, and learns your provider's name (headers only). */
export async function checkAccount(account: MailAccount, password: string, { connect = connectImap }: { connect?: ConnectImap } = {}): Promise<{ ok: true; messages: number; authserv?: string } | { ok: false; error: string }> {
  try {
    return await session(account, password, connect, async client => {
      const box = await client.mailboxOpen('INBOX', { readOnly: true })
      const blocks: string[] = []
      if (box.exists > 0) {
        const from = Math.max(1, box.exists - LEARN_FROM + 1)
        for await (const m of client.fetch(`${from}:*`, { headers: ['authentication-results'] })) if (m.headers) blocks.push(m.headers.toString('utf8'))
      }
      const authserv = learnAuthserv(blocks)
      return { ok: true as const, messages: box.exists, ...(authserv ? { authserv } : {}) }
    })
  } catch (err) {
    return { ok: false, error: mailError(err) }
  }
}

/** A failure in words; never the password or the server's whole reply. */
export function mailError(err: unknown): string {
  const e = err as { authenticationFailed?: boolean; code?: string; message?: string }
  if (e?.authenticationFailed) return 'The mail server refused the sign-in. Check the address and the app password (an app password, not your usual one).'
  if (e?.code === 'ENOTFOUND') return 'That mail server could not be found. Check its name.'
  if (e?.code === 'ECONNREFUSED' || e?.code === 'ETIMEDOUT' || e?.code === 'ECONNRESET') return 'The mail server could not be reached.'
  const said = String(e?.message ?? '').split('\n')[0].slice(0, 160)
  return said ? `The mail could not be read: ${said}` : 'The mail could not be read.'
}
