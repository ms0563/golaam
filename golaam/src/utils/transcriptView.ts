// ─────────────────────────────────────────────────────────────────────────────
// A saved chat, for golaam-next's background code: does it still exist, and
// the phone's mark on a message
// ─────────────────────────────────────────────────────────────────────────────
// The old Golaam read its own transcript files; golaam-next's chats are
// OpenCode's sessions, in OpenCode's database in golaam-next's home
// (<home>/opencode/data/opencode/opencode-local.db, routes/opencode.mjs
// openCodeFolders). Background helpers (Activity, Telegram) have no OpenCode
// server of their own to ask, so they read that database, read-only: OpenCode
// keeps it in WAL mode with a busy timeout, made for several readers.
// The page and the chats go through OpenCode's server (routes/opencode.mjs).
//
// PHONE_MARK and fromPhone are the old Golaam's (its utils/transcriptView.ts):
// a message from the phone carries a hidden first line; the page shows "from
// your phone" and never the line.
// ─────────────────────────────────────────────────────────────────────────────
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { getConfigHomeDir } from '../../engines/home.ts'

export function openCodeDatabasePath(): string {
  return join(getConfigHomeDir(), 'opencode', 'data', 'opencode', 'opencode-local.db')
}

/**
 * Whether a chat (an OpenCode session) still exists: its id when it does,
 * null when it is gone. When the database cannot be read at all the chat is
 * taken to exist, so nothing is forgotten or restarted over a read failure.
 * (The name is the old Golaam's, which returned a transcript's path.)
 */
export function findTranscript(id: string): string | null {
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) return null
  const file = openCodeDatabasePath()
  if (!existsSync(file)) return id
  try {
    const { Database } = require('bun:sqlite') as typeof import('bun:sqlite')
    const db = new Database(file, { readonly: true })
    try {
      return db.query('SELECT id FROM session WHERE id = ?').get(id) ? id : null
    } finally {
      db.close()
    }
  } catch {
    return id
  }
}

export const PHONE_MARK = '<!-- golaam: from=telegram -->'
/** What Telegram turns said before PHONE_MARK: the rules, sent as the message's first lines. */
const LEGACY_PHONE_NOTE = /^\[From the user, on Telegram on their phone\.[\s\S]*?\]\s*\n\n?/

/** A message's text without the phone's marks, and whether it came from the phone. */
export function fromPhone(text: string): { phone: boolean; text: string } {
  if (text.startsWith(PHONE_MARK)) return { phone: true, text: text.slice(PHONE_MARK.length).replace(/^\s*\n/, '') }
  const legacy = LEGACY_PHONE_NOTE.exec(text)
  if (legacy) return { phone: true, text: text.slice(legacy[0].length) }
  // A list's first-prompt is cut short, often inside the old rules: nothing of the message is left.
  if (text.startsWith('[From the user, on Telegram on their phone.')) return { phone: true, text: '' }
  return { phone: false, text }
}
