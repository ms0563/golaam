// ─────────────────────────────────────────────────────────────────────────────
// Golaam's ChatGPT connector (an MCP server)
// ─────────────────────────────────────────────────────────────────────────────
// OpenAI's tunnel-client runs this as `bun mcp-main.ts --home <dir>` (golaam-next)
// and keeps it for as long as the tunnel runs. ChatGPT sees four tools — the
// public face of the connector named "Golaam Next" (golaam-next's own;
// the old Golaam's is "Golaam"). ChatGPT remembers a connector's
// tools when it is created and never lists them again on its own, so renaming
// one would break every user's plugin; they stay fixed, and a new one reaches a
// plugin only once its owner refreshes it (golaam_tool_call still runs
// everything, so an unrefreshed plugin keeps working):
//
//   golaam_tool_inventory  list the tools of the Golaam turn that is asking
//   golaam_tool_read       run one that only looks: Read, Glob, Grep…
//   golaam_tool_call       run any of them
//   golaam_tool_wait       keep waiting for a call that answered "still running"
//
// Each call carries its turn's token, and toolBridge.ts explains how that token
// finds the Golaam process that owns the turn. This process keeps no state.
//
// stdout is the MCP channel. Nothing else may write to it.
// ─────────────────────────────────────────────────────────────────────────────

import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import {
  CallToolRequestSchema,
  type CallToolResult,
  ListToolsRequestSchema,
  type ListToolsResult,
  type Tool,
} from '@modelcontextprotocol/sdk/types.js'
import { readFileSync } from 'node:fs'
import {
  type BridgeAnswer,
  type BridgeRequest,
  jsonAnswer,
  openTurnDigests,
  tokenDigest,
  type TurnRegistration,
  turnRegistrationPath,
} from './toolBridge.js'
import { recordConnectorDiscovery } from './tunnelSetup.js'

/** OpenAI's tunnel abandons a call at two minutes, and the bridge answers within one. */
const FORWARD_TIMEOUT_MS = 85_000

const TURN_TOKEN = {
  type: 'string',
  minLength: 20,
  maxLength: 256,
  description: 'The turn_token from the Golaam task prompt, passed unchanged.',
} as const

export const GOLAAM_CONNECTOR_TOOLS: Tool[] = [
  {
    name: 'golaam_tool_inventory',
    title: 'List the tools of the current Golaam task',
    description:
      "List the tools Golaam offers in the current task — reading and editing files, running commands, searching the user's project, and more. Without a query: every tool's exact name and a one-line summary. With query set to a tool's name: that tool's full description and input_schema. Call it before golaam_tool_call whenever you are unsure of a tool's name or arguments.",
    inputSchema: {
      type: 'object',
      properties: {
        turn_token: TURN_TOKEN,
        query: { type: 'string', maxLength: 500, description: 'Optional words to filter tool names and descriptions.' },
        offset: { type: 'integer', minimum: 0 },
        limit: { type: 'integer', minimum: 1, maximum: 100 },
        include_schema: { type: 'boolean', description: 'Include each input_schema. Defaults to true.' },
      },
      required: ['turn_token'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: 'golaam_tool_read',
    title: 'Run a read-only Golaam tool',
    description:
      "Run one of the current Golaam task's tools that only look — reading a file, finding files, searching their contents — named exactly as golaam_tool_inventory lists it (the ones marked read_only), with arguments matching its input_schema. Nothing on the user's computer changes. For any other tool, use golaam_tool_call.",
    inputSchema: {
      type: 'object',
      properties: {
        turn_token: TURN_TOKEN,
        tool: { type: 'string', minLength: 1, maxLength: 200, description: 'The exact name of a read_only tool.' },
        arguments: { type: 'object', additionalProperties: true, description: "The tool's input." },
      },
      required: ['turn_token', 'tool', 'arguments'],
      additionalProperties: false,
    },
    // True: the bridge refuses every tool not in READ_ONLY_TOOLS (toolBridge.ts).
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: 'golaam_tool_call',
    title: 'Run a Golaam tool',
    description:
      "Run one tool of the current Golaam task on the user's computer, named exactly as golaam_tool_inventory lists it, with arguments matching its input_schema. Golaam runs it, asks the user for permission when its rules require, and returns the result. If the result has status \"running\", call golaam_tool_wait with its call_id; never repeat the call.",
    inputSchema: {
      type: 'object',
      properties: {
        turn_token: TURN_TOKEN,
        tool: { type: 'string', minLength: 1, maxLength: 200, description: 'The exact tool name.' },
        arguments: { type: 'object', additionalProperties: true, description: "The tool's input." },
      },
      required: ['turn_token', 'tool', 'arguments'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
  },
  {
    name: 'golaam_tool_wait',
    title: 'Wait for a running Golaam tool',
    description:
      'Keep waiting for a golaam_tool_call that answered status "running" — a long command, or one the user has not approved yet. Returns its result, or "running" again.',
    inputSchema: {
      type: 'object',
      properties: {
        turn_token: TURN_TOKEN,
        call_id: { type: 'string', minLength: 1, maxLength: 200 },
      },
      required: ['turn_token', 'call_id'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
]

const INSTRUCTIONS =
  "Golaam is a coding assistant running on the user's computer. Its tools act on that computer. " +
  'Every call must carry the turn_token given in the current Golaam task prompt.'

/** stderr, which tunnel-client copies into its runtime log. Never the token. */
function log(line: string): void {
  process.stderr.write(`[golaam-connector] ${line}\n`)
}

function failure(code: string, message: string): CallToolResult {
  return jsonAnswer({ code, message }, true) as CallToolResult
}

/** Translate one connector call into a bridge request, or explain what is wrong with it. */
export function toBridgeRequest(
  name: string,
  args: Record<string, unknown>,
): { token: string; request: BridgeRequest } | { error: string } {
  const token = args.turn_token
  if (typeof token !== 'string' || token.length < 20) {
    return { error: 'turn_token is required: pass the one from the Golaam task prompt, unchanged.' }
  }
  if (name === 'golaam_tool_inventory') {
    return {
      token,
      request: {
        op: 'inventory',
        ...(typeof args.query === 'string' ? { query: args.query } : {}),
        ...(Number.isSafeInteger(args.offset) ? { offset: args.offset as number } : {}),
        ...(Number.isSafeInteger(args.limit) ? { limit: args.limit as number } : {}),
        ...(typeof args.include_schema === 'boolean' ? { includeSchema: args.include_schema } : {}),
      },
    }
  }
  if (name === 'golaam_tool_call' || name === 'golaam_tool_read') {
    if (typeof args.tool !== 'string' || !args.tool) return { error: 'tool is required.' }
    let input = args.arguments ?? {}
    // Models sometimes send the arguments object as a JSON string.
    if (typeof input === 'string') {
      try {
        input = JSON.parse(input)
      } catch {
        return { error: 'arguments must be an object matching the tool input_schema.' }
      }
    }
    if (!input || typeof input !== 'object' || Array.isArray(input)) {
      return { error: 'arguments must be an object matching the tool input_schema.' }
    }
    return {
      token,
      request: {
        op: 'call',
        tool: args.tool,
        arguments: input as Record<string, unknown>,
        ...(name === 'golaam_tool_read' ? { readOnly: true } : {}),
      },
    }
  }
  if (name === 'golaam_tool_wait') {
    if (typeof args.call_id !== 'string' || !args.call_id) return { error: 'call_id is required.' }
    return { token, request: { op: 'wait', callId: args.call_id } }
  }
  return { error: `Unknown Golaam connector tool ${name}.` }
}

async function forward(token: string, request: BridgeRequest, home: string | undefined): Promise<CallToolResult> {
  let registration: TurnRegistration
  try {
    registration = JSON.parse(readFileSync(turnRegistrationPath(token, home), 'utf8')) as TurnRegistration
  } catch {
    // No open turn has this token. While a turn IS open, the likeliest cause is
    // a token copied wrong — seen twice, on the first call of a fresh chat, which
    // then gave up on its tools — so ChatGPT is asked for it again instead.
    // Digest prefixes only: the log never holds a token.
    const open = openTurnDigests(home)
    log(
      `turn_token matches no open turn (sha256 ${tokenDigest(token).slice(0, 8)}; ` +
        `open: ${open.map(digest => digest.slice(0, 8)).join(', ') || 'none'})`,
    )
    if (open.length > 0) {
      return failure(
        'golaam_unknown_turn_token',
        'This turn_token matches no running Golaam turn: it was copied wrong or comes from an earlier message. ' +
          'Copy turn_token exactly from the latest Golaam task message and call again.',
      )
    }
    return failure(
      'golaam_turn_ended',
      'This Golaam turn is no longer running, so its tools are closed. Finish the answer without further Golaam tool calls.',
    )
  }
  try {
    const response = await fetch(`http://127.0.0.1:${registration.port}/v1/turn`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token, request }),
      signal: AbortSignal.timeout(FORWARD_TIMEOUT_MS),
    })
    if (!response.ok) return failure('golaam_bridge_error', `Golaam answered HTTP ${response.status}.`)
    return (await response.json()) as BridgeAnswer as CallToolResult
  } catch (error) {
    return failure(
      'golaam_unreachable',
      `The Golaam process running this turn did not answer (${error instanceof Error ? error.message : String(error)}).`,
    )
  }
}

export async function runChatGptWebMcpServer(argv: readonly string[]): Promise<void> {
  const homeIndex = argv.indexOf('--home')
  const home = homeIndex >= 0 ? argv[homeIndex + 1] : undefined
  const server = new Server(
    { name: 'golaam-next', version: '0.1.0' },
    { capabilities: { tools: {} }, instructions: INSTRUCTIONS },
  )
  server.setRequestHandler(ListToolsRequestSchema, async (): Promise<ListToolsResult> => {
    log('tools/list')
    recordConnectorDiscovery(home)
    return { tools: GOLAAM_CONNECTOR_TOOLS }
  })
  server.setRequestHandler(CallToolRequestSchema, async ({ params }): Promise<CallToolResult> => {
    const parsed = toBridgeRequest(params.name, (params.arguments ?? {}) as Record<string, unknown>)
    if ('error' in parsed) {
      log(`${params.name} rejected: ${parsed.error}`)
      return failure('golaam_bad_call', parsed.error)
    }
    const { request } = parsed
    const detail =
      request.op === 'call' ? ` tool=${request.tool}` : request.op === 'wait' ? ` call=${request.callId}` : request.query ? ` query=${JSON.stringify(request.query)}` : ''
    log(`${params.name}${detail}`)
    const result = await forward(parsed.token, request, home)
    log(`${params.name}${detail} -> ${result.isError ? 'error' : 'ok'}, ${JSON.stringify(result.content).length} bytes`)
    return result
  })
  await server.connect(new StdioServerTransport())
}
