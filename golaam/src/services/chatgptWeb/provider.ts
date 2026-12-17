// ─────────────────────────────────────────────────────────────────────────────
// The ChatGPT Web provider adapter
// ─────────────────────────────────────────────────────────────────────────────
// Same contract as OllamaProvider and OpenAICompatibleProvider: take Golaam's
// Anthropic-shaped request, return an Anthropic-shaped message, stream deltas
// through `onStreamDelta` while it runs. Behind it:
//
//   Golaam request ──conversation.ts──▶ upstream request shape
//     ──retainedChats.ts──▶ this conversation's open chat? send only the new part
//     ──upstream/prompt.ts──▶ one ChatGPT message
//     ──upstream/browser-worker.ts──▶ a Temporary Chat in Golaam's hidden browser
//     ──▶ streamed Markdown back, as the assistant's text
//
// TOOLS. With Golaam's connector set up (tunnel.ts), ChatGPT calls Golaam's
// tools from inside ONE response, the way upstream's full mode does for Codex.
// Golaam's query loop, though, runs a tool between two calls of complete().
// So a LiveTurn outlives a single complete(): when ChatGPT calls a tool, this
// returns a tool_use message while the ChatGPT response keeps waiting; Golaam
// runs the tool (asking permission as usual) and calls complete() again with
// the result, which goes back to the same waiting response.
// ─────────────────────────────────────────────────────────────────────────────

import type {
  BetaMessage,
  BetaMessageParam,
  BetaMessageStreamParams,
} from '@anthropic-ai/sdk/resources/beta/messages/messages.mjs'
import { randomUUID } from 'node:crypto'
import type { Page } from 'playwright-core'
import { logForDebugging } from '../../utils/debug.ts'
/** One streamed piece of the answer: its visible text, or ChatGPT's visible thinking. */
export type OllamaStreamDelta = { kind: 'thinking' | 'content'; text: string }
export type OnOllamaStreamDelta = (delta: OllamaStreamDelta) => void
import { readChatGptWebAccount } from './accountState.js'
import { ChatGptWebSetupError, getChatGptWebBrowserHost } from './browserHost.js'
import { bridgeToolsOf, toChatGptWebRequest, toolResultsOf } from './conversation.js'
import { dropOldestExchanges, shortenEarlierToolResults } from './historyFit.js'
import { LunaCheckpointStore } from './lunaCheckpoints.js'
import { chatGptWebModelBudget, resolveChatGptWebRoute } from './models.js'
import {
  conversationFingerprint,
  describeHistory,
  historyThroughLastAnswer,
  type RetainedChat,
  RetainedChats,
} from './retainedChats.js'
import {
  type BridgeTool,
  type BridgeToolCall,
  type BridgeToolResult,
  ChatGptToolTurn,
  getChatGptToolBridgeServer,
  READ_ONLY_TOOLS,
} from './toolBridge.js'
import { ensureTunnelRunning, stopTunnelInBackground } from './tunnel.js'
import { chatGptWebToolsEnabled } from './tunnelSetup.js'
import { ChatGptBrowserWorker, type ChatGptBrowserContextHost } from './upstream/browser-worker.js'
import { getConfigDir } from './upstream/config.js'
import { liveUsers, removeLease, writeLease } from './usage.js'
import { ensureChatGptWebWatchdog } from './watchdog.js'
import {
  type ChatGptWebAccountCapabilities,
  type ChatGptWebModelFamily,
  resolveChatGptWebContextLimits,
  CHATGPT_LUNA_BROWSER_INPUT_TOKEN_BUDGET,
} from './upstream/chatgpt-web-models.js'
import { CHATGPT_CONNECTOR_NAME } from './upstream/config.js'
import {
  estimateChatGptWebImageTokens,
  estimateCompiledChatGptWebInputTokens,
  measureChatGptWebTransport,
} from './upstream/input-tokens.js'
import { CHATGPT_WEB_LUNA_MODEL_ID, type ChatGptWebCapabilities } from './upstream/model.js'
import { type CompiledChatGptWebPrompt, compileChatGptWebPrompt } from './upstream/prompt.js'
import type { CapturedChatGptLunaCheckpoint } from './upstream/rolling-checkpoint.js'
import { estimateTokens } from './upstream/token-estimate.js'
import { saidOnce } from './statusText.js'
import type { CodexParsedRequest } from './upstream/types.js'

/** A response left waiting on a tool result this long is given up. */
const ABANDONED_AFTER_MS = 20 * 60_000

export type ChatGptWebProviderOptions = {
  /** Golaam's model id, e.g. `luna`. */
  modelId: string
  /** Scopes Luna checkpoints. Defaults to this Golaam session. */
  sessionKey?: string
  host?: ChatGptBrowserContextHost
  checkpoints?: LunaCheckpointStore
  chats?: RetainedChats
}

// One of each per process: the browser connection, and the tabs in it, are.
let sharedCheckpoints: LunaCheckpointStore | undefined
let sharedChats: RetainedChats | undefined
const liveTurns = new Set<LiveTurn>()
let cleanupRegistered = false
let orphansPruned = false

// ── The browser's lifetime (see usage.ts) ────────────────────────────────────
/** The ChatGPT home this process took its lease in; unset while it holds none. */
let leaseHome: string | undefined
let exiting = false

function ensureCleanup(): void {
  if (cleanupRegistered) return
  cleanupRegistered = true
  // golaam-next: OpenCode's process, not the old Golaam's cleanup registry.
  // Its lease file goes on any exit (the watchdog covers a kill).
  const release = () => {
    exiting = true
    void releaseChatGptWeb()
  }
  process.once('beforeExit', release)
  process.once('exit', () => {
    exiting = true
    if (leaseHome) removeLease(process.pid, leaseHome)
  })
}

/**
 * This Golaam is using ChatGPT: mid-answer (`busy`), or it finished just now.
 * Its lease says so to the watchdog, which closes the browser ten minutes after
 * the last message from any Golaam (usage.ts).
 */
export function noteChatGptWebUse(busy: boolean): void {
  if (exiting) return
  ensureCleanup()
  const home = getConfigDir()
  try {
    writeLease({ pid: process.pid, lastUsedAt: Date.now(), busy }, home)
    leaseHome = home
  } catch (error) {
    logForDebugging(
      `[chatgpt-web] could not record ChatGPT use: ${error instanceof Error ? error.message : String(error)}`,
      { level: 'warn' },
    )
  }
  ensureChatGptWebWatchdog(home)
}

/**
 * Golaam is exiting. Gives up its lease and closes its tabs; when no other
 * Golaam counts as a user, stops the tunnel too. Acts only on the ChatGPT home
 * the lease was taken in — so a test, whose leases live in a throwaway home,
 * never stops the user's tunnel.
 *
 * The browser is not closed here: it is Golaam's browser, shared with the
 * Browser tool (boards 23–24), and one rule closes it for both — the
 * watchdog, and Golaam-Web's idle check (golaamBrowser.ts closeIfIdle). A
 * test calling this can never close the user's browser either.
 */
export async function releaseChatGptWeb(): Promise<void> {
  const home = leaseHome
  if (!home) return
  leaseHome = undefined
  for (const turn of liveTurns) turn.cancel(new Error('Golaam is exiting'))
  removeLease(process.pid, home)
  await sharedChats?.closeAll().catch(() => {})
  if (liveUsers(home).length > 0) return
  logForDebugging('[chatgpt-web] no Golaam is using ChatGPT; stopping its tunnel', { level: 'info' })
  stopTunnelInBackground(home)
}

/**
 * What a retained chat has not seen: the messages after ChatGPT's last answer.
 *
 * The system prompt is left out too, which upstream does not do. Upstream
 * retains chats only for its large-context modes and never for Luna, whose
 * whole chat shares one 28,000-token budget. Golaam's system prompt alone is
 * about 20,000 tokens, so resending it would fill that budget on the second
 * turn. The chat already holds it, in its first message.
 */
function resumeRequest(request: CodexParsedRequest): CodexParsedRequest {
  const lastAnswer = request.context.messages.findLastIndex(message => message.role === 'assistant')
  const { systemPrompt: _alreadyInChat, ...context } = request.context
  return { ...request, context: { ...context, messages: request.context.messages.slice(lastAnswer + 1) } }
}

/**
 * Names Golaam's tools in the prompt itself. Upstream relies on the connector's
 * catalogue alone; with a small model that meant listing the tools and then
 * guessing instead of calling one (seen live).
 */
function toolsNote(tools: readonly BridgeTool[]): string {
  const readOnly = tools.filter(tool => READ_ONLY_TOOLS.has(tool.name)).map(tool => tool.name)
  return (
    `Golaam tools in this task, reached through the Golaam connector: ${tools.map(tool => tool.name).join(', ')}. ` +
    // A plugin created before golaam_tool_read existed does not offer it.
    (readOnly.length > 0
      ? `Run a read-only one (${readOnly.join(', ')}) with golaam_tool_read and any other with golaam_tool_call; ` +
        'if golaam_tool_read is not offered, run everything with golaam_tool_call. '
      : 'Run one with golaam_tool_call. ') +
    'Pass tool = its exact name and arguments = its input; for its arguments, call golaam_tool_inventory with ' +
    'query = its name. Read files, search and run commands through these tools; never guess what a file or a ' +
    'command would show.'
  )
}

/** Tells ChatGPT that a continuation's JSON is only the new part of a task it already holds. */
const CONTINUATION_NOTE =
  'This message continues the Golaam task already in this chat. Its system instructions and every earlier ' +
  'message above still apply; the JSON below carries only what is new since your last answer. Its last user ' +
  "message is the user's newest; what the user asked before it is in the earlier messages of this chat."

function toolUseIds(messages: readonly BetaMessageParam[]): Set<string> {
  const ids = new Set<string>()
  for (const message of messages) {
    if (message.role !== 'assistant' || typeof message.content === 'string') continue
    for (const block of message.content as unknown as Array<Record<string, unknown>>) {
      if (block.type === 'tool_use' && typeof block.id === 'string') ids.add(block.id)
    }
  }
  return ids
}

function contentTokens(result: BridgeToolResult): number {
  return result.content.reduce((sum, part) => sum + (part.type === 'text' ? estimateTokens(part.text) : 800), 0)
}

type LiveTurnSetup = {
  modelLabel: string
  mode: string
  budget: number
  chats: RetainedChats
  chat?: RetainedChat
  prompt: CompiledChatGptWebPrompt
  promptTokens: number
  toolTurn?: ChatGptToolTurn
  luna: boolean
  sessionKey: string
  checkpoints: LunaCheckpointStore
}

/** One ChatGPT response, from its prompt to its final answer, across however many tool rounds it takes. */
class LiveTurn {
  readonly traceId = `golaam_${randomUUID().replaceAll('-', '').slice(0, 24)}`
  private readonly abort = new AbortController()
  private run!: Promise<string>
  private emit?: OnOllamaStreamDelta
  private buffered: OllamaStreamDelta[] = []
  /** Every visible Markdown delta of the response, in order. */
  private allText = ''
  /** The part of it already returned to Golaam with earlier tool calls. */
  private returnedText = ''
  private readonly awaiting = new Set<string>()
  private toolTokens = 0
  private promptCounted = false
  private keptPage?: Page
  private captured?: CapturedChatGptLunaCheckpoint
  private settled = false
  lastActivity = Date.now()

  constructor(private readonly setup: LiveTurnSetup) {}

  start(worker: ChatGptBrowserWorker, route: { backendModel: string; adapterEffort: string; modelFamily?: ChatGptWebModelFamily }, capabilities: ChatGptWebCapabilities): void {
    const { prompt, toolTurn, luna, chat } = this.setup
    const trace = (text: string, continuation?: boolean) =>
      this.send({ kind: 'thinking', text: continuation ? text : `${saidOnce(text)}\n` })
    this.run = worker.run({
      traceId: this.traceId,
      modelId: route.backendModel,
      reasoning: route.adapterEffort,
      // v6: GPT-5.6 Pro and GPT-6 Pro share a backend mode; the family picks which (upstream verifies it).
      ...(route.modelFamily ? { modelFamily: route.modelFamily } : {}),
      capabilities,
      prepare: async () => ({ ...prompt, release: () => {} }),
      prepareResume: async () => ({ ...prompt, release: () => {} }),
      ...(chat ? { retainedPage: chat.page } : {}),
      onPageRetained: page => {
        this.keptPage = page
      },
      abortSignal: this.abort.signal,
      onReasoningSummary: trace,
      onCommentary: trace,
      onTextDelta: text => {
        this.allText += text
        this.send({ kind: 'content', text })
      },
      ...(toolTurn ? { externalProgress: toolTurn.progress, completionFence: toolTurn.completionFence } : {}),
      ...(luna
        ? {
            captureLunaCheckpoint: true,
            onLunaCheckpoint: (checkpoint: CapturedChatGptLunaCheckpoint) => {
              this.captured = checkpoint
            },
          }
        : {}),
    })
    // Observed by pump(); this only keeps a failure between pumps from being "unhandled".
    this.run.catch(() => {})
  }

  /** Whether this history's last message answers calls this response is waiting on. */
  answers(results: Map<string, BridgeToolResult>): boolean {
    return [...results.keys()].some(id => this.awaiting.has(id))
  }

  /** Whether this history holds calls of this response that it will never continue. */
  abandonedBy(historyToolUses: Set<string>, now: number): boolean {
    if (this.awaiting.size === 0) return false
    return [...this.awaiting].some(id => historyToolUses.has(id)) || now - this.lastActivity > ABANDONED_AFTER_MS
  }

  deliver(results: Map<string, BridgeToolResult>): void {
    for (const id of this.awaiting) {
      const result = results.get(id) ?? {
        content: [{ type: 'text' as const, text: 'Golaam returned no result for this call.' }],
        isError: true,
      }
      this.toolTokens += contentTokens(result)
      this.setup.toolTurn?.resolve(id, result)
    }
    this.awaiting.clear()
  }

  /** Run until ChatGPT calls a tool (returned as tool_use) or finishes (the final answer). */
  async pump(params: BetaMessageStreamParams, signal: AbortSignal, emit?: OnOllamaStreamDelta): Promise<BetaMessage> {
    this.attach(emit)
    const onAbort = () => this.cancel(new Error('Cancelled in Golaam'))
    if (signal.aborted) onAbort()
    signal.addEventListener('abort', onAbort, { once: true })
    try {
      const toolTurn = this.setup.toolTurn
      const next = await Promise.race([
        this.run.then(answer => ({ kind: 'done' as const, answer })),
        toolTurn ? toolTurn.whenCallsArrive().then(() => ({ kind: 'calls' as const })) : new Promise<never>(() => {}),
      ])
      if (next.kind === 'calls') {
        const calls = toolTurn!.takeCalls()
        if (calls.length > 0) {
          for (const call of calls) this.awaiting.add(call.id)
          const text = this.allText.slice(this.returnedText.length)
          this.returnedText = this.allText
          this.lastActivity = Date.now()
          return this.message(text, calls)
        }
        // Woken because the turn was retired; the browser run settles on its own.
        return await this.finish(await this.run, params)
      }
      return await this.finish(next.answer, params)
    } catch (error) {
      await this.dispose(false)
      throw error
    } finally {
      signal.removeEventListener('abort', onAbort)
      this.emit = undefined
    }
  }

  cancel(reason: Error): void {
    this.setup.toolTurn?.retire(reason)
    this.abort.abort(reason)
    // When no pump is attached, nobody else will see the run end.
    void this.run?.then(
      () => this.dispose(false),
      () => this.dispose(false),
    )
  }

  private async finish(answer: string, params: BetaMessageStreamParams): Promise<BetaMessage> {
    const { chats, checkpoints, sessionKey } = this.setup
    if (this.captured) {
      try {
        checkpoints.commit(sessionKey, this.captured, answer)
      } catch (error) {
        // The answer is already correct; only the next fresh chat's size optimisation is lost.
        logForDebugging(
          `[chatgpt-web] Luna checkpoint not stored: ${error instanceof Error ? error.message : String(error)}`,
          { level: 'warn' },
        )
      }
    }
    // The final message carries only what earlier tool-round messages did not.
    const rest = answer.startsWith(this.returnedText)
      ? answer.slice(this.returnedText.length)
      : this.allText.slice(this.returnedText.length)
    const message = this.message(rest.trim() ? rest : rest || ' ', [])
    const page = this.keptPage ?? this.setup.chat?.page
    if (page && !page.isClosed()) {
      const history: BetaMessageParam[] = [
        ...params.messages,
        { role: 'assistant', content: message.content as BetaMessageParam['content'] },
      ]
      const tokens = (this.setup.chat?.tokens ?? 0) + this.setup.promptTokens + estimateTokens(answer) + this.toolTokens
      await chats.keep({
        page,
        fingerprint: conversationFingerprint(history),
        mode: this.setup.mode,
        tokens,
        lastUsedAt: Date.now(),
      })
      logForDebugging(`[chatgpt-web] kept the chat for the next turn (${tokens} of ${this.setup.budget} tokens used)`, {
        level: 'info',
      })
    }
    await this.dispose(true)
    return message
  }

  private message(text: string, calls: BridgeToolCall[]): BetaMessage {
    const inputTokens = this.promptCounted ? this.toolTokens : this.setup.promptTokens
    this.promptCounted = true
    return {
      id: `chatgptweb-${this.traceId}-${Date.now()}`,
      type: 'message',
      role: 'assistant',
      model: `chatgptweb:${this.setup.modelLabel}`,
      content: [
        ...(text ? [{ type: 'text', text, citations: [] }] : []),
        ...calls.map(call => ({ type: 'tool_use', id: call.id, name: call.name, input: call.input })),
      ],
      stop_reason: calls.length > 0 ? 'tool_use' : 'end_turn',
      stop_sequence: null,
      // ChatGPT Web reports no usage. Estimated so /cost and context meters are
      // not zero; never billed, since nothing here is metered per token.
      usage: { input_tokens: inputTokens, output_tokens: estimateTokens(text) },
    } as unknown as BetaMessage
  }

  private send(delta: OllamaStreamDelta): void {
    this.lastActivity = Date.now()
    if (this.emit) this.emit(delta)
    else this.buffered.push(delta)
  }

  private attach(emit?: OnOllamaStreamDelta): void {
    this.emit = emit
    const buffered = this.buffered
    this.buffered = []
    if (emit) for (const delta of buffered) emit(delta)
  }

  private async dispose(keepChat: boolean): Promise<void> {
    if (this.settled) return
    this.settled = true
    liveTurns.delete(this)
    if (liveTurns.size === 0) noteChatGptWebUse(false)
    const { toolTurn, chats, chat } = this.setup
    if (toolTurn) {
      toolTurn.retire(new Error('This Golaam turn has ended.'))
      getChatGptToolBridgeServer().close(toolTurn)
    }
    if (keepChat) return
    // A chat that failed or was cancelled mid-answer no longer matches any history.
    if (chat) await chats.discard(chat)
    if (this.keptPage && !this.keptPage.isClosed()) await this.keptPage.close().catch(() => {})
  }
}

export class ChatGptWebProvider {
  constructor(private readonly options: ChatGptWebProviderOptions) {}

  async complete(
    params: BetaMessageStreamParams,
    signal: AbortSignal,
    opts?: { onStreamDelta?: OnOllamaStreamDelta },
  ): Promise<BetaMessage> {
    // Busy before anything awaits, so another Golaam going idle meanwhile cannot
    // close the browser under this turn.
    noteChatGptWebUse(true)
    try {
      return await this.completeTurn(params, signal, opts)
    } finally {
      if (liveTurns.size === 0) noteChatGptWebUse(false)
    }
  }

  private async completeTurn(
    params: BetaMessageStreamParams,
    signal: AbortSignal,
    opts?: { onStreamDelta?: OnOllamaStreamDelta },
  ): Promise<BetaMessage> {
    const account = readChatGptWebAccount()
    if (!account) {
      throw new ChatGptWebSetupError(
        'ChatGPT Web is not signed in. Sign in under Settings > Accounts & models > ChatGPT Web.',
      )
    }

    // A ChatGPT response waiting on the tool results this history now ends with?
    const results = toolResultsOf(params.messages.at(-1))
    const waiting = results ? [...liveTurns].find(turn => turn.answers(results)) : undefined
    if (waiting && results) {
      waiting.deliver(results)
      return waiting.pump(params, signal, opts?.onStreamDelta)
    }
    // Responses whose calls this history settled some other way — a denied
    // permission that ended Golaam's turn, an interrupt — will never be continued.
    const historyToolUses = toolUseIds(params.messages)
    const now = Date.now()
    for (const turn of [...liveTurns]) {
      if (turn.abandonedBy(historyToolUses, now)) turn.cancel(new Error('Golaam moved on without this result.'))
    }

    const route = resolveChatGptWebRoute(this.options.modelId, account)
    const tools = chatGptWebToolsEnabled() ? bridgeToolsOf(params) : []
    if (tools.length > 0) {
      try {
        await ensureTunnelRunning()
      } catch (error) {
        throw new ChatGptWebSetupError(
          `Golaam's tools for ChatGPT are set up, but the tunnel could not start: ${error instanceof Error ? error.message : String(error)}\n` +
            'Set them up again under Settings > Accounts & models > ChatGPT Web.',
        )
      }
    }
    const capabilities: ChatGptWebCapabilities = {
      localToolsEnabled: tools.length > 0,
      solAvailable: account.solAvailable,
      extraHighAvailable: account.extraHighAvailable === true,
      proAvailable: account.proAvailable,
    }
    const luna = route.backendModel === CHATGPT_WEB_LUNA_MODEL_ID
    const mode = `${route.backendModel}|${route.adapterEffort}|${tools.length > 0 ? 'tools' : 'text'}`
    // golaam-next: one rule with the model list's context (models.ts).
    const budget = chatGptWebModelBudget(this.options.modelId, account)
    // golaam-next: the chat's OpenCode session (its X-Session-Id), from the wrapper.
    const sessionKey = this.options.sessionKey ?? 'golaam-next'
    const checkpoints = this.options.checkpoints ?? (sharedCheckpoints ??= new LunaCheckpointStore())
    const chats = this.options.chats ?? (sharedChats ??= new RetainedChats())
    const host = this.options.host ?? getChatGptWebBrowserHost()
    if (!orphansPruned) {
      orphansPruned = true
      // golaam-next carries no sign-in over from anywhere (no carrySignIn.ts).
      await chats.pruneOrphans(await host.context()).catch(() => 0)
    }

    const toolTurn = tools.length > 0 ? new ChatGptToolTurn(tools) : undefined
    const request = toChatGptWebRequest(params, route.backendModel, route.adapterEffort)
    const compile = (source: CodexParsedRequest): CompiledChatGptWebPrompt => {
      const compiled = compileChatGptWebPrompt(
        source,
        capabilities,
        toolTurn?.token,
        luna ? { captureLunaCheckpoint: true } : undefined,
      )
      return toolTurn ? { ...compiled, text: `${toolsNote(tools)}\n${compiled.text}` } : compiled
    }

    // This conversation's chat, if one is still open and holds exactly this history.
    // Tool turns too: Golaam, attached by the chat's first message, stays with the
    // whole chat, so a follow-up reaches it without attaching it again (seen live;
    // ChatGPT's @-menu does not even offer an app the chat already has).
    const heldHistory = historyThroughLastAnswer(params.messages)
    let chat = heldHistory.length > 0 ? chats.take(conversationFingerprint(heldHistory), mode) : undefined
    if (!chat && heldHistory.length > 0 && chats.size > 0) {
      logForDebugging(`[chatgpt-web] no retained chat holds this history: ${describeHistory(heldHistory)}`, {
        level: 'info',
      })
    }
    let prompt: CompiledChatGptWebPrompt | undefined
    let promptTokens = 0
    if (chat) {
      const continuation = compile(resumeRequest(request))
      prompt = { ...continuation, text: `${CONTINUATION_NOTE}\n${continuation.text}` }
      // Only what this message adds. Upstream's input estimate also reserves
      // room for ChatGPT's own hidden instructions, which the chat's first
      // message already paid for; counting it again filled Luna's chat on paper
      // after one turn.
      // (Upstream 6.1.9+ measures each message of the send; the largest is what this one adds.)
      const sent = measureChatGptWebTransport(prompt, route.backendModel)
      promptTokens = Math.max(sent.finalMessageTokens, sent.maxStageMessageTokens) + estimateChatGptWebImageTokens(prompt)
      logForDebugging(
        `[chatgpt-web] continuation: ${promptTokens} tokens for ${describeHistory(params.messages.slice(heldHistory.length))}`,
        { level: 'info' },
      )
      const needed = chat.tokens + promptTokens
      if (needed > budget * 0.9) {
        // Full enough that ChatGPT would start forgetting: a fresh chat, with Luna's checkpoint.
        logForDebugging(`[chatgpt-web] retained chat is full (${needed} of ${budget} tokens); starting a fresh one`, {
          level: 'info',
        })
        await chats.discard(chat)
        chat = undefined
        prompt = undefined
      }
    }
    if (!prompt) {
      prompt = compile(request)
      let fullTokens = estimateCompiledChatGptWebInputTokens(prompt, route.backendModel)
      logForDebugging(
        `[chatgpt-web] fresh chat: ${fullTokens} tokens (system ${estimateTokens((request.context.systemPrompt ?? []).join('\n'))}, ${request.context.messages.length} message(s))`,
        { level: 'info' },
      )
      // A history that does not fit is shortened (historyFit.ts), in the order
      // that loses least. Upstream replaces Luna's history with its last
      // checkpoint on every turn; that summary is Luna's own and can drop what
      // the user said (seen: a code word, and the user's first question), and
      // Luna sometimes writes none at all — so here it comes second, after the
      // bulky earlier tool results are cut, and the oldest exchanges go last.
      if (fullTokens > budget * 0.9) {
        const fits = (candidate: CodexParsedRequest) =>
          estimateCompiledChatGptWebInputTokens(compile(candidate), route.backendModel) <= budget * 0.9
        let fitted = shortenEarlierToolResults(request)
        if (luna && !fits(fitted)) {
          const applied = checkpoints.apply(fitted, sessionKey)
          logForDebugging(
            `[chatgpt-web] Luna rolling checkpoint applied=${applied.applied}${applied.reason ? ` reason=${applied.reason}` : ''}`,
            { level: 'info' },
          )
          if (applied.applied) fitted = applied.request
        }
        if (!fits(fitted)) fitted = dropOldestExchanges(fitted, fits)
        prompt = compile(fitted)
        fullTokens = estimateCompiledChatGptWebInputTokens(prompt, route.backendModel)
        logForDebugging(
          `[chatgpt-web] history shortened to ${fullTokens} tokens (${fitted.context.messages.length} message(s))`,
          { level: 'info' },
        )
      }
      promptTokens = fullTokens
    }
    logForDebugging(`[chatgpt-web] turn ${chat ? 'continues its retained chat' : 'opens a fresh chat'} (${mode})`, {
      level: 'info',
    })

    if (toolTurn) await getChatGptToolBridgeServer().open(toolTurn)
    const turn = new LiveTurn({
      modelLabel: this.options.modelId,
      mode,
      budget,
      chats,
      ...(chat ? { chat } : {}),
      prompt,
      promptTokens,
      ...(toolTurn ? { toolTurn } : {}),
      luna,
      sessionKey,
      checkpoints,
    })
    liveTurns.add(turn)
    turn.start(
      ChatGptBrowserWorker.forHost({ host, appName: CHATGPT_CONNECTOR_NAME, autoApproveToolCalls: true }),
      route,
      capabilities,
    )
    return turn.pump(params, signal, opts?.onStreamDelta)
  }
}
