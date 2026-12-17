/**
 * The mailbox Golaam reads (board "Dots, Bots and Muse", piece 1): which one
 * in <home>/mail.json (address, server, port), its app password in the key
 * store (<home>/.env, GOLAAM_MAIL_PASSWORD), which never puts it into an
 * environment (keys/store.mjs PRIVATE_KEYS). One mailbox.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'fs'
import { join } from 'path'
import { createKeyStore } from '../../../keys/store.mjs'
import { accountProblem, checkAccount, presetFor, type ConnectImap, type MailAccount } from './imap.ts'
import { smtpFor } from './outbox.ts'

export const MAIL_PASSWORD_KEY = 'GOLAAM_MAIL_PASSWORD'

const fileOf = (home: string) => join(home, 'mail.json')

export function readAccount(home: string): MailAccount | null {
  try {
    const a = JSON.parse(readFileSync(fileOf(home), 'utf8')) as MailAccount
    return accountProblem(a) ? null : {
      address: a.address,
      host: a.host,
      port: a.port,
      ...(typeof a.authserv === 'string' && a.authserv ? { authserv: a.authserv } : {}),
      // The sending server you gave (board "Mail at the desk"); a known provider's comes from the address (outbox.ts smtpFor).
      ...(typeof a.smtpHost === 'string' && a.smtpHost ? { smtpHost: a.smtpHost } : {}),
      ...(Number.isInteger(a.smtpPort) ? { smtpPort: a.smtpPort } : {}),
    }
  } catch {
    return null
  }
}

export async function readPassword(home: string): Promise<string> {
  return String((await createKeyStore({ home }).all())[MAIL_PASSWORD_KEY] ?? '')
}

/** The account and whether a password is kept; never the password. */
export async function mailState(home: string): Promise<{ account: MailAccount | null; passwordSet: boolean }> {
  return { account: readAccount(home), passwordSet: Boolean(await readPassword(home)) }
}

/** What Settings › Your mail shows (board "Mail at the desk"): the account, whether its password is kept, where it sends. */
export async function mailView(home: string): Promise<{ account: MailAccount | null; passwordSet: boolean; sending: ReturnType<typeof smtpFor> }> {
  const state = await mailState(home)
  return { ...state, sending: state.account ? smtpFor(state.account) : null }
}

/** The usual reading and sending servers for an address being typed; null where not known. */
export function presetsFor(address: string): { preset: { host: string; port: number } | null; smtp: ReturnType<typeof smtpFor> } {
  return { preset: presetFor(address), smtp: smtpFor({ address: address.trim(), host: '', port: 993 }) }
}

/**
 * Save, but only an account that signs in: Check first, so a wrong password is
 * never kept. No password given keeps the one already saved (changing the
 * server, say). The server and port default to the provider's usual ones.
 */
export async function saveAccount(
  home: string,
  input: { address?: string; host?: string; port?: number; smtpHost?: string; smtpPort?: number; password?: string },
  { connect }: { connect?: ConnectImap } = {},
): Promise<{ ok: true; account: MailAccount; messages: number } | { ok: false; error: string }> {
  const address = String(input.address ?? '').trim()
  const preset = presetFor(address)
  const account: MailAccount = {
    address,
    host: String(input.host ?? '').trim() || preset?.host || '',
    port: Number(input.port) || preset?.port || 993,
    ...(String(input.smtpHost ?? '').trim() ? { smtpHost: String(input.smtpHost).trim() } : {}),
    ...(Number(input.smtpPort) ? { smtpPort: Number(input.smtpPort) } : {}),
  }
  const problem = accountProblem(account)
  if (problem) return { ok: false, error: problem }
  const password = String(input.password ?? '').trim() || (readAccount(home)?.address === address ? await readPassword(home) : '')
  if (!password) return { ok: false, error: "Paste the mailbox's app password." }
  const checked = await checkAccount(account, password, connect ? { connect } : {})
  if ('error' in checked) return { ok: false, error: checked.error }
  // Your provider's name on its sender checks, learned from your newest mail (imap.ts learnAuthserv).
  if (checked.authserv) account.authserv = checked.authserv
  const store = createKeyStore({ home })
  await store.set(MAIL_PASSWORD_KEY, password)
  mkdirSync(home, { recursive: true })
  const tmp = `${fileOf(home)}.${process.pid}.tmp`
  writeFileSync(tmp, JSON.stringify(account, null, 2), 'utf8')
  renameSync(tmp, fileOf(home))
  return { ok: true, account, messages: checked.messages }
}

/** Forget the mailbox: its settings and its password. */
export async function removeAccount(home: string): Promise<void> {
  await createKeyStore({ home }).remove(MAIL_PASSWORD_KEY)
  if (existsSync(fileOf(home))) rmSync(fileOf(home), { force: true })
}
