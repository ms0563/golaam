// ─────────────────────────────────────────────────────────────────────────────
// What Golaam last proved about the signed-in ChatGPT account
// ─────────────────────────────────────────────────────────────────────────────
// Written only after the browser has shown an authenticated ChatGPT composer,
// and read synchronously — /provider list, the status footer and the model
// picker render without awaiting a browser. It is a record of the last proof,
// not a live session check: a turn against an expired session still fails with
// the browser's own explicit error.
//
// The model list depends on it. ChatGPT exposes a reasoning selector (Instant …
// Pro) only to paid plans; Free and Go accounts get Luna and Think. Offering a
// model the account cannot use would fail on the first turn.
// ─────────────────────────────────────────────────────────────────────────────

import { existsSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import type { ChatGptWebAccountCapabilities } from './upstream/chatgpt-web-models.js'
import { atomicWriteFile, getConfigDir } from './upstream/config.js'

export type ChatGptWebAccount = {
  version: 1
  verifiedAt: string
  solAvailable: boolean
  proAvailable: boolean
  /** v6: the plan offers Extra High thinking. A record written before golaam-next's v6 has none: no. */
  extraHighAvailable?: boolean
}

export function chatGptWebAccountPath(): string {
  return join(getConfigDir(), 'account.json')
}

export function readChatGptWebAccount(): ChatGptWebAccount | undefined {
  const path = chatGptWebAccountPath()
  if (!existsSync(path)) return undefined
  try {
    const value = JSON.parse(readFileSync(path, 'utf8')) as Partial<ChatGptWebAccount>
    if (
      value.version !== 1 ||
      typeof value.verifiedAt !== 'string' ||
      typeof value.solAvailable !== 'boolean' ||
      typeof value.proAvailable !== 'boolean'
    ) {
      return undefined
    }
    return value as ChatGptWebAccount
  } catch {
    // A corrupt record is not a signed-in account. Saying "sign in" is
    // recoverable; trusting half a file is not.
    return undefined
  }
}

export function writeChatGptWebAccount(
  capabilities: Pick<ChatGptWebAccountCapabilities, 'solAvailable' | 'proAvailable' | 'extraHighAvailable'>,
  now = new Date(),
): ChatGptWebAccount {
  const account: ChatGptWebAccount = {
    version: 1,
    verifiedAt: now.toISOString(),
    solAvailable: capabilities.solAvailable,
    extraHighAvailable: capabilities.extraHighAvailable === true,
    proAvailable: capabilities.proAvailable,
  }
  atomicWriteFile(chatGptWebAccountPath(), `${JSON.stringify(account, null, 2)}\n`)
  return account
}

export function clearChatGptWebAccount(): void {
  rmSync(chatGptWebAccountPath(), { force: true })
}
