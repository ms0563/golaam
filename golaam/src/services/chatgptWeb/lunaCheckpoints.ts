// ─────────────────────────────────────────────────────────────────────────────
// Luna rolling checkpoints, keyed by Golaam's session
// ─────────────────────────────────────────────────────────────────────────────
// ChatGPT Free/Go (Luna) accepts about 28,000 tokens per browser message —
// a transport ceiling, not the model's window. A conversation would outgrow it
// within a few turns. Upstream's answer: every Luna reply ends with a private
// checkpoint of the task so far (stripped from what the user sees), and the
// next turn sends that checkpoint in place of the history it summarises.
//
// The marker, schema, stream splitter and answer hash are upstream's
// (upstream/rolling-checkpoint.ts). Only the store is Golaam's: upstream keys
// it by turn ids Codex stamps on its Responses input, which Golaam does not
// have. Here the key is the session plus a hash of the exact previous answer.
//
// A checkpoint applies ONLY when the previous assistant answer in the history
// is byte-identical to the one it was captured with. Any mismatch — an edited
// history, a resumed session, a different subagent — sends the full history
// instead. Losing the optimisation is safe; summarising the wrong conversation
// into this one is not.
// ─────────────────────────────────────────────────────────────────────────────

import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { atomicWriteFile, getConfigDir } from './upstream/config.js'
import {
  checkpointContext,
  hashChatGptLunaAnswer,
  parseChatGptLunaCheckpoint,
  type CapturedChatGptLunaCheckpoint,
  type ChatGptLunaCheckpoint,
} from './upstream/rolling-checkpoint.js'
import type { CodexMessage, CodexParsedRequest } from './upstream/types.js'

type StoredCheckpoint = {
  sessionKey: string
  answerHash: string
  checkpoint: ChatGptLunaCheckpoint
  updatedAt: number
}

// Upstream's bounds for its store, kept.
const MAX_STORED_CHECKPOINTS = 512
const CHECKPOINT_TTL_MS = 30 * 24 * 60 * 60_000

function assistantText(message: CodexMessage): string | undefined {
  if (message.role !== 'assistant') return undefined
  // Joined without separators, as upstream hashes the concatenated output text.
  const text = message.content
    .map(part => (part.type === 'text' ? part.text : ''))
    .join('')
  return text.trim() ? text : undefined
}

export class LunaCheckpointStore {
  private loaded = false
  private readonly checkpoints = new Map<string, StoredCheckpoint>()

  /** `path: null` keeps checkpoints in memory only. (`undefined` means "the default file".) */
  constructor(
    private readonly path: string | null = join(getConfigDir(), 'luna-checkpoints.json'),
    private readonly now: () => number = Date.now,
  ) {}

  /**
   * Replace everything up to and including the previous answer with that
   * answer's checkpoint. The current user message and anything after it — this
   * turn's own tool rounds — are kept exactly.
   */
  apply(
    request: CodexParsedRequest,
    sessionKey: string,
  ): { request: CodexParsedRequest; applied: boolean; reason?: string } {
    const messages = request.context.messages
    const currentUser = messages.findLastIndex(message => message.role === 'user')
    if (currentUser < 0) return { request, applied: false, reason: 'no user message' }

    let parentIndex = -1
    let parentAnswer: string | undefined
    for (let index = currentUser - 1; index >= 0; index -= 1) {
      parentAnswer = assistantText(messages[index]!)
      if (parentAnswer !== undefined) {
        parentIndex = index
        break
      }
    }
    if (parentAnswer === undefined) return { request, applied: false, reason: 'no previous answer' }

    const stored = this.get(sessionKey, hashChatGptLunaAnswer(parentAnswer))
    if (!stored) return { request, applied: false, reason: 'no checkpoint for the exact previous answer' }

    const checkpointMessage: CodexMessage = {
      role: 'assistant',
      content: [{ type: 'text', text: checkpointContext(stored.checkpoint) }],
      timestamp: messages[parentIndex]!.timestamp,
    }
    return {
      request: {
        ...request,
        context: {
          ...request.context,
          messages: [checkpointMessage, ...messages.slice(parentIndex + 1)],
        },
      },
      applied: true,
    }
  }

  commit(sessionKey: string, captured: CapturedChatGptLunaCheckpoint, answer: string): void {
    const answerHash = hashChatGptLunaAnswer(answer)
    if (captured.answerHash !== answerHash) {
      throw new Error('ChatGPT Luna rolling checkpoint answer hash does not match the completed browser answer')
    }
    this.load()
    const key = `${sessionKey}\u0000${answerHash}`
    this.checkpoints.delete(key)
    this.checkpoints.set(key, {
      sessionKey,
      answerHash,
      checkpoint: parseChatGptLunaCheckpoint(captured.checkpoint),
      updatedAt: this.now(),
    })
    this.prune()
    this.persist()
  }

  private get(sessionKey: string, answerHash: string): StoredCheckpoint | undefined {
    this.load()
    this.prune()
    return this.checkpoints.get(`${sessionKey}\u0000${answerHash}`)
  }

  private prune(): void {
    const cutoff = this.now() - CHECKPOINT_TTL_MS
    for (const [key, stored] of this.checkpoints) {
      if (stored.updatedAt < cutoff) this.checkpoints.delete(key)
    }
    while (this.checkpoints.size > MAX_STORED_CHECKPOINTS) {
      const oldest = this.checkpoints.keys().next().value as string | undefined
      if (!oldest) break
      this.checkpoints.delete(oldest)
    }
  }

  private load(): void {
    if (this.loaded) return
    this.loaded = true
    if (!this.path || !existsSync(this.path)) return
    try {
      const payload = JSON.parse(readFileSync(this.path, 'utf8')) as { version?: number; checkpoints?: unknown[] }
      if (payload.version !== 1 || !Array.isArray(payload.checkpoints)) return
      for (const raw of payload.checkpoints) {
        const value = raw as Partial<StoredCheckpoint>
        if (
          typeof value.sessionKey !== 'string' ||
          typeof value.answerHash !== 'string' ||
          !/^[a-f0-9]{64}$/.test(value.answerHash) ||
          typeof value.updatedAt !== 'number'
        ) {
          continue
        }
        const stored: StoredCheckpoint = {
          sessionKey: value.sessionKey,
          answerHash: value.answerHash,
          checkpoint: parseChatGptLunaCheckpoint(value.checkpoint),
          updatedAt: value.updatedAt,
        }
        this.checkpoints.set(`${stored.sessionKey}\u0000${stored.answerHash}`, stored)
      }
    } catch {
      // A damaged store only costs the optimisation: every turn sends full history.
      this.checkpoints.clear()
    }
  }

  private persist(): void {
    if (!this.path) return
    atomicWriteFile(
      this.path,
      `${JSON.stringify({ version: 1, checkpoints: [...this.checkpoints.values()] }, null, 2)}\n`,
    )
  }
}
