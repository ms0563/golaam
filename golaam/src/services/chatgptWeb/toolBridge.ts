// ─────────────────────────────────────────────────────────────────────────────
// Golaam's tool bridge for ChatGPT Web
// ─────────────────────────────────────────────────────────────────────────────
// ChatGPT reaches Golaam's tools through a ChatGPT connector named "Golaam".
// The connector is an MCP server (mcpServer.ts) that OpenAI's tunnel-client
// runs on this computer. Every tool call ChatGPT makes arrives there and is
// forwarded HERE, to the Golaam process whose turn it belongs to:
//
//   ChatGPT ──connector──▶ OpenAI tunnel ──▶ golaam --chatgptweb-mcp (stdio)
//     ──HTTP on 127.0.0.1──▶ this process ──tool_use──▶ Golaam's query loop
//
// HOW A CALL FINDS ITS PROCESS. Each tool-capable turn gets a random token,
// which the prompt hands to ChatGPT and ChatGPT passes back on every call. The
// turn registers sha256(token) → port under turns/, and the MCP server looks
// that up per call. So several Golaam processes — the terminal and each
// Golaam-Web worker — share one tunnel and one connector, and the MCP server
// itself holds no state.
//
// THE TWO-MINUTE LIMIT. OpenAI's tunnel drops a call that runs for two
// minutes, and upstream answers every call within 90 seconds, abandoning the
// tool if it has to. A Golaam tool can legitimately take longer: a permission
// prompt the user has not answered yet, a long build. So a call still running
// after WAIT_SLICE_MS answers "still running" with its call_id, and ChatGPT
// asks again with golaam_tool_wait. The tool is never cut off.
// ─────────────────────────────────────────────────────────────────────────────

import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { join } from 'node:path'
import { logForDebugging } from '../../utils/debug.ts'
import { atomicWriteFile, getConfigDir } from './upstream/config.js'
import { ChatGptExternalTurnProgress } from './upstream/turn-progress.js'

/** How long one connector call waits for Golaam before answering "still running". */
export const WAIT_SLICE_MS = 60_000
/** How long a call waits for the browser to capture the text ChatGPT wrote before it. */
const OBSERVATION_GRACE_MS = 3_000
/** A file write can be large; a runaway body cannot. */
const MAX_BODY_BYTES = 32 * 1024 * 1024

export type BridgeTool = { name: string; description: string; inputSchema: Record<string, unknown> }
export type BridgeToolCall = { id: string; name: string; input: Record<string, unknown> }
export type BridgeContent =
  | { type: 'text'; text: string }
  | { type: 'image'; data: string; mimeType: string }
export type BridgeToolResult = { content: BridgeContent[]; isError: boolean }

/** What the connector hands back to ChatGPT: the fields of an MCP CallToolResult. */
export type BridgeAnswer = {
  content: BridgeContent[]
  structuredContent?: Record<string, unknown>
  isError?: boolean
}

export type BridgeRequest =
  | { op: 'inventory'; query?: string; offset?: number; limit?: number; includeSchema?: boolean }
  | { op: 'call'; tool: string; arguments: Record<string, unknown>; readOnly?: boolean }
  | { op: 'wait'; callId: string }

/** One registration file: which port on this computer serves the turn. */
export type TurnRegistration = { version: 1; port: number; pid: number; openedAt: string }

type PendingCall = {
  call: BridgeToolCall
  result: Promise<BridgeAnswer>
  settle: (answer: BridgeAnswer) => void
}

export function tokenDigest(token: string): string {
  return createHash('sha256').update(token).digest('hex')
}

export function turnsDir(home = getConfigDir()): string {
  return join(home, 'turns')
}

export function turnRegistrationPath(token: string, home?: string): string {
  return join(turnsDir(home), `${tokenDigest(token)}.json`)
}

/** An answer ChatGPT reads as data. isError marks a failed call, not a failed transport. */
export function jsonAnswer(value: Record<string, unknown>, isError = false): BridgeAnswer {
  return {
    content: [{ type: 'text', text: JSON.stringify(value) }],
    structuredContent: value,
    ...(isError ? { isError: true } : {}),
  }
}

/** A tool's first sentence: enough to choose it, not enough to fill a small model's budget. */
function summarize(description: string): string {
  const firstLine = description.trim().split(/\r?\n/)[0] ?? ''
  const sentence = firstLine.match(/^.*?[.!?](?=\s|$)/)?.[0] ?? firstLine
  return sentence.trim().slice(0, 200)
}

/**
 * Golaam's tools that only look. golaam_tool_read runs these and nothing else.
 * ChatGPT's safety layer weighs a call by its connector tool's annotations: with
 * one "destructive, open-world" golaam_tool_call for everything, it blocked plain
 * Reads, while golaam_tool_inventory, marked read-only, was never blocked (seen
 * live, 2026-09-13).
 */
export const READ_ONLY_TOOLS: ReadonlySet<string> = new Set(['Read', 'Glob', 'Grep', 'LS', 'NotebookRead', 'ToolSearch'])

function raceTimeout<T>(promise: Promise<T>, ms: number): Promise<T | undefined> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<undefined>(resolve => {
    timer = setTimeout(resolve, ms, undefined)
  })
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer))
}

/**
 * One ChatGPT response that may call Golaam's tools. Lives from the moment the
 * prompt is sent until ChatGPT's final answer, across as many of Golaam's
 * query-loop steps as the response has tool rounds.
 */
export class ChatGptToolTurn {
  /** 128 random bits: unguessable, and short enough for a small model to copy whole. */
  readonly token = randomBytes(16).toString('base64url')
  readonly digest = tokenDigest(this.token)
  /** Upstream's liveness channel: tells the browser worker a tool call is in flight. */
  readonly progress = new ChatGptExternalTurnProgress()
  private readonly pending = new Map<string, PendingCall>()
  private readonly settled = new Map<string, BridgeAnswer>()
  private readonly undelivered: BridgeToolCall[] = []
  private arrivalWaiters: Array<() => void> = []
  private activities = 0
  private revision = 0
  private completedAt?: number
  private retirement?: Error

  constructor(
    readonly tools: readonly BridgeTool[],
    private readonly timing = { waitSliceMs: WAIT_SLICE_MS, observationGraceMs: OBSERVATION_GRACE_MS },
  ) {}

  // ── Golaam's side ──────────────────────────────────────────────────────────

  /** Resolves once ChatGPT has called a tool Golaam has not been handed yet, or the turn ended. */
  whenCallsArrive(): Promise<void> {
    if (this.undelivered.length > 0 || this.retirement) return Promise.resolve()
    return new Promise(resolve => this.arrivalWaiters.push(resolve))
  }

  /** Every call waiting for Golaam, handed over once each. */
  takeCalls(): BridgeToolCall[] {
    return this.undelivered.splice(0)
  }

  /** Calls handed to Golaam whose results have not come back. */
  outstandingCallIds(): string[] {
    const waiting = new Set(this.undelivered.map(call => call.id))
    return [...this.pending.keys()].filter(id => !waiting.has(id))
  }

  /** Deliver Golaam's result for one call back to the ChatGPT response. */
  resolve(callId: string, result: BridgeToolResult): boolean {
    const pending = this.pending.get(callId)
    if (!pending) return false
    this.pending.delete(callId)
    const answer: BridgeAnswer = {
      content: result.content.length > 0 ? result.content : [{ type: 'text', text: '(no output)' }],
      ...(result.isError ? { isError: true } : {}),
    }
    this.settled.set(callId, answer)
    pending.settle(answer)
    this.progress.recordToolResult()
    this.bump()
    return true
  }

  /** End the turn: every unanswered call fails with this reason, and later calls are refused. */
  retire(error: Error): void {
    if (this.retirement) return
    this.retirement = error
    for (const pending of this.pending.values()) {
      pending.settle(jsonAnswer({ code: 'golaam_turn_ended', message: error.message }, true))
    }
    this.pending.clear()
    this.undelivered.length = 0
    this.progress.retire(error)
    this.wake()
  }

  get retired(): Error | undefined {
    return this.retirement
  }

  /**
   * Upstream's completion fence: the browser may call the answer final only
   * when no connector call is running, and none started since it looked.
   */
  readonly completionFence = {
    begin: async (): Promise<number | undefined> => {
      if (this.completedAt !== undefined) return this.completedAt
      return this.activities > 0 || this.pending.size > 0 ? undefined : this.revision
    },
    commit: async (revision: number): Promise<boolean> => {
      if (this.completedAt !== undefined) return this.completedAt === revision
      if (revision !== this.revision || this.activities > 0 || this.pending.size > 0) return false
      this.completedAt = revision
      return true
    },
  }

  // ── The connector's side ───────────────────────────────────────────────────

  async handle(request: BridgeRequest): Promise<BridgeAnswer> {
    this.activities += 1
    this.bump()
    try {
      if (this.retirement) {
        return jsonAnswer({ code: 'golaam_turn_ended', message: this.retirement.message }, true)
      }
      if (this.completedAt !== undefined) {
        return jsonAnswer(
          {
            code: 'golaam_turn_completed',
            message: 'This Golaam turn already delivered its final answer; its tools are closed.',
          },
          true,
        )
      }
      if (request.op === 'inventory') return this.inventory(request)
      if (request.op === 'call') return await this.call(request.tool, request.arguments, request.readOnly === true)
      return await this.wait(request.callId)
    } finally {
      this.activities -= 1
      this.bump()
    }
  }

  private inventory({ query, offset = 0, limit, includeSchema }: Extract<BridgeRequest, { op: 'inventory' }>): BridgeAnswer {
    const needle = query?.trim().toLowerCase()
    // An exact name first: the usual question is "what are Read's arguments?".
    const exact = needle ? this.tools.filter(tool => tool.name.toLowerCase() === needle) : []
    const matches =
      exact.length > 0
        ? exact
        : this.tools.filter(tool => !needle || `${tool.name}\n${tool.description}`.toLowerCase().includes(needle))
    // Unfiltered, the catalogue is names and one-line summaries. Golaam's full
    // descriptions and schemas run to tens of thousands of tokens — more than
    // Luna's whole budget — and a model handed that much stops and guesses.
    // A query returns the matching tools in full.
    const detailed = includeSchema ?? Boolean(needle)
    const pageSize = limit ?? (detailed ? 5 : 100)
    const page = matches.slice(offset, offset + pageSize).map(tool => ({
      ...(detailed
        ? { name: tool.name, description: tool.description, input_schema: tool.inputSchema }
        : { name: tool.name, summary: summarize(tool.description) }),
      ...(READ_ONLY_TOOLS.has(tool.name) ? { read_only: true } : {}),
    }))
    return jsonAnswer({
      tools: page,
      total: matches.length,
      next_offset: offset + page.length < matches.length ? offset + page.length : null,
      ...(detailed
        ? {}
        : {
            hint:
              'Call golaam_tool_inventory with query set to a tool name for its full description and input_schema. ' +
              'Run read_only tools with golaam_tool_read, the others with golaam_tool_call.',
          }),
    })
  }

  private async call(name: string, input: Record<string, unknown>, readOnly = false): Promise<BridgeAnswer> {
    if (!this.tools.some(tool => tool.name === name)) {
      return jsonAnswer(
        {
          code: 'golaam_unknown_tool',
          message: `Golaam has no tool named ${JSON.stringify(name)} in this turn. Call golaam_tool_inventory for the exact names.`,
        },
        true,
      )
    }
    // The read-only annotation is a promise to ChatGPT; this keeps it.
    if (readOnly && !READ_ONLY_TOOLS.has(name)) {
      return jsonAnswer(
        {
          code: 'golaam_not_read_only',
          message: `${name} can change things, so golaam_tool_read does not run it. Run it with golaam_tool_call.`,
        },
        true,
      )
    }
    const call: BridgeToolCall = { id: `toolu_cgw_${randomBytes(12).toString('hex')}`, name, input }
    let settle!: (answer: BridgeAnswer) => void
    const result = new Promise<BridgeAnswer>(resolve => {
      settle = resolve
    })
    const pending: PendingCall = { call, result, settle }
    this.pending.set(call.id, pending)
    const revision = this.progress.recordToolBatch(1)
    // Let the browser capture what ChatGPT wrote before this call, so that
    // text reaches Golaam ahead of the tool call rather than after it.
    await raceTimeout(
      this.progress.waitForToolBatchObservation(revision).catch(() => undefined),
      this.timing.observationGraceMs,
    )
    if (!this.retirement) {
      this.undelivered.push(call)
      this.wake()
    }
    return this.awaitAnswer(pending)
  }

  private async wait(callId: string): Promise<BridgeAnswer> {
    const done = this.settled.get(callId)
    if (done) return done
    const pending = this.pending.get(callId)
    if (!pending) {
      return jsonAnswer({ code: 'golaam_unknown_call', message: `No Golaam tool call ${callId} in this turn.` }, true)
    }
    return this.awaitAnswer(pending)
  }

  private async awaitAnswer(pending: PendingCall): Promise<BridgeAnswer> {
    const answer = await raceTimeout(pending.result, this.timing.waitSliceMs)
    if (answer) return answer
    return jsonAnswer({
      status: 'running',
      call_id: pending.call.id,
      tool: pending.call.name,
      message:
        `Golaam is still running ${pending.call.name}; it may be waiting for the user to approve it. ` +
        'Call golaam_tool_wait with this call_id to keep waiting for its result. Do not call the tool again.',
    })
  }

  private bump(): void {
    this.revision += 1
  }

  private wake(): void {
    const waiters = this.arrivalWaiters
    this.arrivalWaiters = []
    for (const waiter of waiters) waiter()
  }
}

function isBridgeRequest(value: unknown): value is BridgeRequest {
  if (!value || typeof value !== 'object') return false
  const request = value as Record<string, unknown>
  if (request.op === 'inventory') {
    return (
      (request.query === undefined || typeof request.query === 'string') &&
      (request.offset === undefined || Number.isSafeInteger(request.offset)) &&
      (request.limit === undefined || Number.isSafeInteger(request.limit)) &&
      (request.includeSchema === undefined || typeof request.includeSchema === 'boolean')
    )
  }
  if (request.op === 'call') {
    return (
      typeof request.tool === 'string' &&
      (request.readOnly === undefined || typeof request.readOnly === 'boolean') &&
      !!request.arguments &&
      typeof request.arguments === 'object' &&
      !Array.isArray(request.arguments)
    )
  }
  return request.op === 'wait' && typeof request.callId === 'string'
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM'
  }
}

/** Remove registrations left by Golaam processes that no longer exist. */
export function pruneStaleTurnRegistrations(home?: string): number {
  const dir = turnsDir(home)
  if (!existsSync(dir)) return 0
  let removed = 0
  for (const name of readdirSync(dir)) {
    if (!name.endsWith('.json')) continue
    const path = join(dir, name)
    try {
      const registration = JSON.parse(readFileSync(path, 'utf8')) as Partial<TurnRegistration>
      if (typeof registration.pid === 'number' && isAlive(registration.pid)) continue
    } catch {
      // Unreadable is as good as stale.
    }
    rmSync(path, { force: true })
    removed += 1
  }
  return removed
}

/** The digests of the turns that running Golaam processes have open. */
export function openTurnDigests(home?: string): string[] {
  const dir = turnsDir(home)
  if (!existsSync(dir)) return []
  const open: string[] = []
  for (const name of readdirSync(dir)) {
    if (!name.endsWith('.json')) continue
    try {
      const registration = JSON.parse(readFileSync(join(dir, name), 'utf8')) as Partial<TurnRegistration>
      if (typeof registration.pid === 'number' && isAlive(registration.pid)) open.push(name.slice(0, -'.json'.length))
    } catch {
      // Unreadable: not an open turn.
    }
  }
  return open
}

/** Serves every tool-capable turn of this process on one loopback port. */
export class ChatGptToolBridgeServer {
  private server?: Server
  private listening?: Promise<number>
  private readonly turns = new Map<string, ChatGptToolTurn>()

  constructor(private readonly home?: string) {}

  async open(turn: ChatGptToolTurn): Promise<void> {
    const port = await this.listen()
    this.turns.set(turn.digest, turn)
    const registration: TurnRegistration = {
      version: 1,
      port,
      pid: process.pid,
      openedAt: new Date().toISOString(),
    }
    atomicWriteFile(turnRegistrationPath(turn.token, this.home), JSON.stringify(registration))
  }

  close(turn: ChatGptToolTurn): void {
    this.turns.delete(turn.digest)
    rmSync(turnRegistrationPath(turn.token, this.home), { force: true })
  }

  private listen(): Promise<number> {
    this.listening ??= new Promise<number>((resolve, reject) => {
      pruneStaleTurnRegistrations(this.home)
      const server = createServer((req, res) => {
        void this.serve(req, res)
      })
      server.once('error', reject)
      // Loopback only. The token, not the port, is what authorises a call.
      server.listen(0, '127.0.0.1', () => {
        const address = server.address()
        if (!address || typeof address === 'string') {
          reject(new Error('The ChatGPT tool bridge could not read its port'))
          return
        }
        // Waiting turns must not keep a finished Golaam process alive.
        server.unref()
        this.server = server
        resolve(address.port)
      })
    }).catch(error => {
      this.listening = undefined
      throw error
    })
    return this.listening
  }

  private async serve(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const reply = (status: number, body: unknown) => {
      res.writeHead(status, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify(body))
    }
    if (req.method !== 'POST' || req.url !== '/v1/turn') {
      reply(404, { error: 'not found' })
      return
    }
    let body: unknown
    try {
      body = JSON.parse(await readBody(req))
    } catch (error) {
      reply(400, { error: error instanceof Error ? error.message : 'bad request' })
      return
    }
    const { token, request } = (body ?? {}) as { token?: unknown; request?: unknown }
    if (typeof token !== 'string' || !isBridgeRequest(request)) {
      reply(400, { error: 'expected { token, request }' })
      return
    }
    const turn = this.turns.get(tokenDigest(token))
    if (!turn || !sameToken(turn.token, token)) {
      reply(200, jsonAnswer({ code: 'golaam_turn_ended', message: 'This Golaam turn is no longer running.' }, true))
      return
    }
    try {
      reply(200, await turn.handle(request))
    } catch (error) {
      logForDebugging(`[chatgpt-web] tool bridge failed: ${error instanceof Error ? error.message : String(error)}`, {
        level: 'error',
      })
      reply(200, jsonAnswer({ code: 'golaam_bridge_error', message: String(error) }, true))
    }
  }
}

function sameToken(expected: string, actual: string): boolean {
  const a = Buffer.from(expected)
  const b = Buffer.from(actual)
  return a.length === b.length && timingSafeEqual(a, b)
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    let size = 0
    req.on('data', (chunk: Buffer) => {
      size += chunk.length
      if (size > MAX_BODY_BYTES) {
        reject(new Error('request body too large'))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    req.on('error', reject)
  })
}

let sharedServer: ChatGptToolBridgeServer | undefined

export function getChatGptToolBridgeServer(): ChatGptToolBridgeServer {
  sharedServer ??= new ChatGptToolBridgeServer()
  return sharedServer
}
