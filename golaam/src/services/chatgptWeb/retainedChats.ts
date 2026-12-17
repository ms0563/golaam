// ─────────────────────────────────────────────────────────────────────────────
// Retained ChatGPT chats
// ─────────────────────────────────────────────────────────────────────────────
// A Golaam conversation keeps its ChatGPT Temporary Chat open between turns,
// the way upstream's launcher does. The first turn sends the whole compiled
// context; every later turn sends only what Golaam added after ChatGPT's last
// answer, into the same chat. That is most of the speed: no page load, no
// onboarding, no fresh model selection, and a prompt of a few hundred tokens
// instead of tens of thousands.
//
// A tab is reused only when Golaam's history still begins with EXACTLY the
// conversation that tab holds, checked by a fingerprint of that history.
// Anything else — a rewind, /clear, compaction, another model, a closed tab —
// gets a fresh chat with the full context, so a mismatch costs speed, never
// correctness. Matching by history rather than by session id also keeps
// sub-agents, which share their parent's session id, in chats of their own.
//
// Tabs belong to the Golaam process that opened them; the browser is shared.
// Each retained tab is registered under tabs/, so a process that exits without
// closing its tabs (killed, crashed) has them closed by the next one.
// ─────────────────────────────────────────────────────────────────────────────

import type { BetaMessageParam } from '@anthropic-ai/sdk/resources/beta/messages/messages.mjs'
import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import type { BrowserContext, Page } from 'playwright-core'
import { logForDebugging } from '../../utils/debug.ts'
import { atomicWriteFile, getConfigDir } from './upstream/config.js'

/** Each open chatgpt.com tab costs a few hundred MB; four covers a conversation and its agents. */
const MAX_RETAINED_CHATS = 4
const IDLE_CLOSE_MS = 30 * 60_000

export type RetainedChat = {
  page: Page
  /** Fingerprint of the Golaam history this chat holds, through ChatGPT's last answer. */
  fingerprint: string
  /** Model and tool access the chat was set up with; either changing means a fresh chat. */
  mode: string
  /** Estimated tokens already in the chat, against the model's budget. */
  tokens: number
  lastUsedAt: number
}

/** The part of a history a retained chat must already hold: everything through the last answer. */
export function historyThroughLastAnswer<T extends { role: string }>(messages: readonly T[]): T[] {
  const last = messages.findLastIndex(message => message.role === 'assistant')
  return messages.slice(0, last + 1)
}

/**
 * Identity of a history, as a retained chat saw it. Only what ChatGPT was
 * given, and what cannot be rewritten later without changing the conversation:
 * roles, text, tool-call ids and image positions. Tool-result bodies are left
 * out, because Golaam may later shorten old ones to save context; thinking is
 * left out, because it is never sent back.
 */
export function conversationFingerprint(messages: readonly BetaMessageParam[]): string {
  const hash = createHash('sha256')
  for (const message of messages) {
    hash.update(`|${message.role}:`)
    const blocks = typeof message.content === 'string' ? [{ type: 'text', text: message.content }] : message.content
    for (const block of blocks as Array<Record<string, unknown>>) {
      if (block.type === 'text' && typeof block.text === 'string' && block.text.trim()) {
        hash.update(`t${JSON.stringify(block.text.trim())}`)
      } else if (block.type === 'tool_use') {
        hash.update(`u${String(block.id)}`)
      } else if (block.type === 'tool_result') {
        hash.update(`r${String(block.tool_use_id)}`)
      } else if (block.type === 'image' || block.type === 'document') {
        hash.update(block.type === 'image' ? 'i' : 'd')
      }
    }
  }
  return hash.digest('hex')
}

/** A readable outline of what a fingerprint covers, for the debug log when a chat is not reused. */
export function describeHistory(messages: readonly BetaMessageParam[]): string {
  return messages
    .map(message => {
      const blocks = typeof message.content === 'string' ? [{ type: 'text', text: message.content }] : message.content
      const parts = (blocks as Array<Record<string, unknown>>).map(block => {
        if (block.type === 'text' && typeof block.text === 'string') {
          const text = block.text.trim()
          return `t${text.length}:${JSON.stringify(text.slice(0, 24))}`
        }
        if (block.type === 'tool_use') return `u:${String(block.id)}`
        if (block.type === 'tool_result') return `r:${String(block.tool_use_id)}`
        return String(block.type)
      })
      return `${message.role}[${parts.join(' ')}]`
    })
    .join(' ')
}

type TabRegistration = { pid: number; targetId: string }

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM'
  }
}

async function targetIdOf(page: Page): Promise<string | undefined> {
  try {
    const session = await page.context().newCDPSession(page)
    const { targetInfo } = (await session.send('Target.getTargetInfo')) as { targetInfo: { targetId: string } }
    await session.detach().catch(() => {})
    return targetInfo.targetId
  } catch {
    return undefined
  }
}

export class RetainedChats {
  private chats: RetainedChat[] = []
  private readonly targets = new WeakMap<Page, string>()

  constructor(private readonly registryDir = join(getConfigDir(), 'tabs')) {}

  get size(): number {
    return this.chats.length
  }

  /** Claim the chat that holds exactly this history, if one is open. Owned by the caller until keep() or discard(). */
  take(fingerprint: string, mode: string): RetainedChat | undefined {
    this.expireIdle()
    const index = this.chats.findIndex(
      chat => chat.fingerprint === fingerprint && chat.mode === mode && !chat.page.isClosed(),
    )
    return index < 0 ? undefined : this.chats.splice(index, 1)[0]
  }

  /** Keep a chat for its conversation's next turn. */
  async keep(chat: RetainedChat): Promise<void> {
    if (chat.page.isClosed()) return
    chat.lastUsedAt = Date.now()
    this.chats.push(chat)
    await this.register(chat.page)
    while (this.chats.length > MAX_RETAINED_CHATS) await this.discard(this.chats.shift()!)
  }

  async discard(chat: RetainedChat): Promise<void> {
    this.chats = this.chats.filter(candidate => candidate !== chat)
    await this.unregister(chat.page)
    await chat.page.close().catch(() => {})
  }

  async closeAll(): Promise<void> {
    await Promise.all(this.chats.splice(0).map(chat => this.discard(chat)))
  }

  /** Close tabs retained by Golaam processes that have since exited. */
  async pruneOrphans(context: BrowserContext): Promise<number> {
    if (!existsSync(this.registryDir)) return 0
    const orphans = new Set<string>()
    for (const name of readdirSync(this.registryDir)) {
      const path = join(this.registryDir, name)
      try {
        const registration = JSON.parse(readFileSync(path, 'utf8')) as TabRegistration
        if (isAlive(registration.pid)) continue
        orphans.add(registration.targetId)
      } catch {
        // Unreadable: nothing to match it to, so just drop it.
      }
      rmSync(path, { force: true })
    }
    if (orphans.size === 0) return 0
    let closed = 0
    for (const page of context.pages()) {
      const targetId = await targetIdOf(page)
      if (targetId && orphans.has(targetId)) {
        await page.close().catch(() => {})
        closed += 1
      }
    }
    if (closed > 0) logForDebugging(`[chatgpt-web] closed ${closed} tab(s) left by exited Golaam processes`)
    return closed
  }

  private expireIdle(): void {
    const now = Date.now()
    for (const chat of this.chats.filter(candidate => now - candidate.lastUsedAt > IDLE_CLOSE_MS)) {
      void this.discard(chat)
    }
  }

  private async register(page: Page): Promise<void> {
    const targetId = this.targets.get(page) ?? (await targetIdOf(page))
    if (!targetId) return
    this.targets.set(page, targetId)
    const registration: TabRegistration = { pid: process.pid, targetId }
    atomicWriteFile(join(this.registryDir, `${targetId}.json`), JSON.stringify(registration))
  }

  private async unregister(page: Page): Promise<void> {
    const targetId = this.targets.get(page)
    if (targetId) rmSync(join(this.registryDir, `${targetId}.json`), { force: true })
  }
}
