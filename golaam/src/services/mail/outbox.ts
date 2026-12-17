/**
 * Golaam writing mail: a draft into your Drafts folder, and sending.
 *
 * Board "Mail at the desk" (step 4, the user's M1a–M4a). The same mailbox and
 * app password as reading (imap.ts, which stays read only). Two writes, and no
 * other: APPEND a draft (marked \Draft) to the folder your server marks as
 * Drafts; send through your sending server (SMTP), then, unless your provider
 * keeps its own copy, APPEND a copy to Sent. Nothing here moves, flags or
 * deletes mail.
 *
 * This file sends whatever it is handed. The guarantee that an email goes out
 * only after your yes on that exact email lives in the one door that calls it
 * (plugins/mail.mjs and Claude on the plan's copy): the ask "mail_send", which
 * every mode shows you (web-ui/routes/opencode-modes.mjs).
 *
 * Nodemailer (MIT-0, Andris Reinman, imapflow's author): its composer writes
 * the message, its SMTP transport sends it, and its table of well-known
 * services gives a known provider's sending server from your address.
 */
import nodemailer from 'nodemailer'
import MailComposer from 'nodemailer/lib/mail-composer'
import wellKnown from 'nodemailer/lib/well-known'
import type { ImapFlow } from 'imapflow'
import { connectImap, mailError, specialFolder, type MailAccount } from './imap.ts'

/** A file an email carries: its bytes as read when the email was put together, so what the user said yes to is what goes. */
export type OutAttachment = { filename: string; content: Uint8Array }

/** One email as Golaam writes it: plain words, to people by address, in a thread when it replies, files attached (board 5.2). */
export type OutMail = { to: string[]; cc?: string[]; subject: string; text: string; inReplyTo?: string; references?: string[]; attachments?: OutAttachment[] }

/** The subset of ImapFlow a draft and a Sent copy need, so tests can stand in for a server. */
export type OutboxClient = Pick<ImapFlow, 'connect' | 'logout' | 'list' | 'append'>
export type ConnectOutbox = (account: MailAccount, password: string) => OutboxClient
// connectImap makes a real ImapFlow; reading code sees only its read-only part.
const connectOutbox: ConnectOutbox = (account, password) => connectImap(account, password) as unknown as OutboxClient

export type SmtpOptions = { host: string; port: number; secure: boolean; auth: { user: string; pass: string } }
export type Transport = (options: SmtpOptions) => { sendMail(message: { envelope: { from: string; to: string[] }; raw: Buffer }): Promise<{ messageId?: string; rejected?: unknown[] }> }
const smtpTransport: Transport = options =>
  nodemailer.createTransport({ ...options, connectionTimeout: 30_000, greetingTimeout: 15_000, socketTimeout: 60_000 }) as unknown as ReturnType<Transport>

/** Providers whose sending server files its own copy in Sent; for the rest Golaam puts one there. */
const KEEPS_SENT = new Set(['smtp.gmail.com', 'smtp-mail.outlook.com', 'smtp.office365.com'])

const isAddress = (a: string) => /^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/.test(a.trim())

/** Your sending server: the one you gave, else your provider's from your address; null when neither is known. */
export function smtpFor(account: MailAccount): { host: string; port: number; secure: boolean } | null {
  if (account.smtpHost) {
    const port = account.smtpPort ?? 465
    return { host: account.smtpHost, port, secure: port === 465 }
  }
  const known = wellKnown(account.address)
  if (!known || !known.host) return null
  const port = Number(known.port) || 465
  return { host: known.host, port, secure: known.secure ?? port === 465 }
}

/** Why this is not an email that can go out, or null. */
export function outProblem(m: OutMail): string | null {
  if (!m.to?.length) return 'Say who it goes to.'
  for (const a of [...m.to, ...(m.cc ?? [])]) if (!isAddress(a)) return `"${a}" is not an email address.`
  if (!m.subject?.trim() && !m.text?.trim()) return 'An email needs a subject or some words.'
  return null
}

/** The email as it will be sent or kept: from your address, plain words. */
export function composeMail(account: MailAccount, m: OutMail, date = new Date()): Promise<Buffer> {
  return new MailComposer({
    from: account.address,
    to: m.to,
    ...(m.cc?.length ? { cc: m.cc } : {}),
    subject: m.subject,
    text: m.text,
    date,
    ...(m.inReplyTo ? { inReplyTo: m.inReplyTo } : {}),
    ...(m.references?.length ? { references: m.references } : {}),
    ...(m.attachments?.length ? { attachments: m.attachments.map(a => ({ filename: a.filename, content: Buffer.from(a.content) })) } : {}),
  }).compile().build()
}

async function withImap<T>(account: MailAccount, password: string, connect: ConnectOutbox, work: (c: OutboxClient) => Promise<T>): Promise<T> {
  const client = connect(account, password)
  await client.connect()
  try {
    return await work(client)
  } finally {
    await client.logout().catch(() => {})
  }
}

/** Into your Drafts folder, marked a draft: nothing leaves. */
export async function saveDraft(
  account: MailAccount,
  password: string,
  m: OutMail,
  { connect = connectOutbox, now = new Date() }: { connect?: ConnectOutbox; now?: Date } = {},
): Promise<{ folder: string }> {
  const raw = await composeMail(account, m, now)
  return withImap(account, password, connect, async client => {
    const folder = await specialFolder(client, '\\Drafts')
    if (!folder) throw new Error('Your mailbox has no Drafts folder Golaam can find.')
    await client.append(folder, raw, ['\\Draft', '\\Seen'], now)
    return { folder }
  })
}

/**
 * Sends it, through your sending server with the same app password. The copy
 * in Sent: your provider's own, Golaam's (APPEND), or none when that could not
 * be done (the email has gone either way).
 */
export async function sendMail(
  account: MailAccount,
  password: string,
  m: OutMail,
  { transport = smtpTransport, connect = connectOutbox, now = new Date() }: { transport?: Transport; connect?: ConnectOutbox; now?: Date } = {},
): Promise<{ messageId: string; sentCopy: 'by your provider' | 'in Sent' | 'not kept'; rejected?: string[] }> {
  const problem = outProblem(m)
  if (problem) throw new Error(problem)
  const server = smtpFor(account)
  if (!server) throw new Error('Golaam does not know your sending server: set it in Settings › Your mail.')
  const raw = await composeMail(account, m, now)
  let info
  try {
    info = await transport({ ...server, auth: { user: account.address, pass: password } }).sendMail({ envelope: { from: account.address, to: [...m.to, ...(m.cc ?? [])] }, raw })
  } catch (err) {
    throw new Error(sendError(err))
  }
  const rejected = (info.rejected ?? []).map(String)
  let sentCopy: 'by your provider' | 'in Sent' | 'not kept' = 'by your provider'
  if (!KEEPS_SENT.has(server.host)) {
    sentCopy = await withImap(account, password, connect, async client => {
      const folder = await specialFolder(client, '\\Sent')
      if (!folder) return 'not kept' as const
      await client.append(folder, raw, ['\\Seen'], now)
      return 'in Sent' as const
    }).catch(() => 'not kept' as const)
  }
  return { messageId: info.messageId ?? '', sentCopy, ...(rejected.length ? { rejected } : {}) }
}

/** A sending failure in words; never the password or the server's whole reply. */
export function sendError(err: unknown): string {
  const e = err as { code?: string; responseCode?: number; message?: string }
  if (e?.code === 'EAUTH' || e?.responseCode === 535) return 'The sending server refused the sign-in. Check the app password (an app password, not your usual one).'
  if (e?.code === 'ECONNECTION' || e?.code === 'ETIMEDOUT' || e?.code === 'ESOCKET') return 'The sending server could not be reached.'
  const said = mailError(err)
  return said.replace('The mail could not be read', 'The email could not be sent')
}
