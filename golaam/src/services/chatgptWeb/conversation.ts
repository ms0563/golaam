// ─────────────────────────────────────────────────────────────────────────────
// Golaam's conversation → the shape upstream's prompt compiler reads
// ─────────────────────────────────────────────────────────────────────────────
// Golaam holds history as Anthropic Messages (text, images, tool_use,
// tool_result). Upstream compiles a Codex task, which it first parses into a
// neutral `CodexParsedRequest`. Mapping into THAT type, rather than writing a
// second compiler, keeps upstream's prompt contract — the part tuned against
// ChatGPT's behaviour — byte-for-byte upstream's.
//
// Three shape differences matter:
//   - Anthropic puts tool results inside a user message; upstream gives each
//     its own `toolResult` message, named after the call it answers.
//   - Golaam's own context (system reminders, the deferred-tool list, local
//     command output) also rides in user messages. Upstream's contract tells
//     ChatGPT that user messages are the human's words, so that context goes
//     as `developer` messages: sent as the user's, ChatGPT named the
//     deferred-tool list as "your very first message".
//   - Images become data URLs, which upstream attaches to the ChatGPT message
//     as real files. A remote image URL cannot be attached, so it is described
//     in text instead of failing the whole turn.
// ─────────────────────────────────────────────────────────────────────────────

import type {
  BetaMessageParam,
  BetaMessageStreamParams,
} from '@anthropic-ai/sdk/resources/beta/messages/messages.mjs'
import type { BridgeContent, BridgeTool, BridgeToolResult } from './toolBridge.js'
import type {
  CodexAssistantContentPart,
  CodexContentPart,
  CodexMessage,
  CodexParsedRequest,
  CodexTool,
} from './upstream/types.js'

type Block = Record<string, unknown> & { type?: string }

function blocksOf(content: unknown): Block[] {
  if (typeof content === 'string') return content ? [{ type: 'text', text: content }] : []
  if (!Array.isArray(content)) return []
  return content.filter((block): block is Block => Boolean(block) && typeof block === 'object')
}

function imagePart(block: Block): CodexContentPart {
  const source = block.source as Record<string, unknown> | undefined
  if (source?.type === 'base64' && typeof source.media_type === 'string' && typeof source.data === 'string') {
    return { type: 'image', imageUrl: `data:${source.media_type};base64,${source.data}` }
  }
  const where = source?.type === 'url' && typeof source.url === 'string' ? ` ${source.url}` : ''
  return { type: 'text', text: `[image not attached: ChatGPT Web accepts only inline images${where}]` }
}

function inputParts(content: unknown): CodexContentPart[] {
  const parts: CodexContentPart[] = []
  for (const block of blocksOf(content)) {
    if (block.type === 'text' && typeof block.text === 'string') {
      parts.push({ type: 'text', text: block.text })
    } else if (block.type === 'image') {
      parts.push(imagePart(block))
    } else if (block.type === 'document') {
      parts.push({ type: 'text', text: '[document not attached: ChatGPT Web cannot receive attached documents]' })
    }
  }
  return parts
}

/** A single text part collapses to a string, as upstream's own parser does. */
function collapse(parts: CodexContentPart[]): string | CodexContentPart[] {
  if (parts.length === 1 && parts[0]!.type === 'text') return parts[0]!.text
  return parts
}

function systemPrompt(system: BetaMessageStreamParams['system']): string[] {
  if (typeof system === 'string') return system.trim() ? [system] : []
  if (!Array.isArray(system)) return []
  return system
    .map(block => (block && typeof block === 'object' && 'text' in block ? String(block.text) : ''))
    .filter(text => text.trim().length > 0)
}

function toolsOf(params: BetaMessageStreamParams): CodexTool[] | undefined {
  if (!Array.isArray(params.tools)) return undefined
  const tools: CodexTool[] = []
  for (const tool of params.tools as unknown as Block[]) {
    if (typeof tool.name !== 'string' || !tool.input_schema) continue
    tools.push({
      name: tool.name,
      description: typeof tool.description === 'string' ? tool.description : '',
      parameters: tool.input_schema as Record<string, unknown>,
    })
  }
  return tools.length > 0 ? tools : undefined
}

function appendMessage(
  out: CodexMessage[],
  message: BetaMessageParam,
  toolNames: Map<string, string>,
  now: number,
): void {
  const blocks = blocksOf(message.content)

  if (message.role === 'assistant') {
    const content: CodexAssistantContentPart[] = []
    for (const block of blocks) {
      if (block.type === 'text' && typeof block.text === 'string') {
        if (block.text) content.push({ type: 'text', text: block.text })
      } else if (block.type === 'thinking' && typeof block.thinking === 'string') {
        if (block.thinking) content.push({ type: 'thinking', thinking: block.thinking })
      } else if (block.type === 'tool_use' && typeof block.id === 'string' && typeof block.name === 'string') {
        toolNames.set(block.id, block.name)
        const input = block.input
        content.push({
          type: 'toolCall',
          id: block.id,
          name: block.name,
          arguments: input && typeof input === 'object' && !Array.isArray(input)
            ? (input as Record<string, unknown>)
            : {},
        })
      }
    }
    if (content.length > 0) out.push({ role: 'assistant', content, timestamp: now })
    return
  }

  // Tool results first: Anthropic requires them to lead the user message, and
  // upstream reads a result as answering the call before it.
  for (const block of blocks) {
    if (block.type !== 'tool_result' || typeof block.tool_use_id !== 'string') continue
    out.push({
      role: 'toolResult',
      toolCallId: block.tool_use_id,
      toolName: toolNames.get(block.tool_use_id) ?? '',
      content: collapse(inputParts(block.content)),
      isError: block.is_error === true,
      timestamp: now,
    })
  }
  // The rest in order, Golaam's own context as developer messages (see above).
  let run: { role: 'user' | 'developer'; blocks: Block[] } | undefined
  const flush = () => {
    if (!run) return
    const parts = inputParts(run.blocks)
    if (parts.length > 0) {
      const content = collapse(parts)
      out.push(run.role === 'user' ? { role: 'user', content, timestamp: now } : { role: 'developer', content, timestamp: now })
    }
    run = undefined
  }
  for (const block of blocks) {
    if (block.type === 'tool_result') continue
    const role = block.type === 'text' && typeof block.text === 'string' && GOLAAM_CONTEXT.test(block.text) ? 'developer' : 'user'
    if (!run || run.role !== role) {
      flush()
      run = { role, blocks: [] }
    }
    run.blocks.push(block)
  }
  flush()
}

/** Text Golaam adds for the model, not words the user typed. Slash commands stay the user's. */
const GOLAAM_CONTEXT =
  /^\s*<(system-reminder|available-deferred-tools|local-command-caveat|local-command-stdout|local-command-stderr)>/

/** Golaam's tools as the connector lists them to ChatGPT. */
export function bridgeToolsOf(params: BetaMessageStreamParams): BridgeTool[] {
  return (toolsOf(params) ?? []).map(tool => ({
    name: tool.name,
    description: tool.description,
    inputSchema: tool.parameters,
  }))
}

function bridgeContent(content: unknown): BridgeContent[] {
  const out: BridgeContent[] = []
  for (const block of blocksOf(content)) {
    if (block.type === 'text' && typeof block.text === 'string') {
      if (block.text) out.push({ type: 'text', text: block.text })
    } else if (block.type === 'image') {
      const source = block.source as Record<string, unknown> | undefined
      if (source?.type === 'base64' && typeof source.media_type === 'string' && typeof source.data === 'string') {
        out.push({ type: 'image', data: source.data, mimeType: source.media_type })
      } else {
        out.push({ type: 'text', text: '[image omitted: only inline images can be returned]' })
      }
    }
  }
  return out
}

/**
 * The results Golaam just produced for tool calls ChatGPT made, keyed by call
 * id. Text Golaam placed beside them (reminders, the user's note on a denied
 * permission) travels with the last result, so ChatGPT still reads it.
 */
export function toolResultsOf(message: BetaMessageParam | undefined): Map<string, BridgeToolResult> | undefined {
  if (!message || message.role !== 'user') return undefined
  const blocks = blocksOf(message.content)
  const results = new Map<string, BridgeToolResult>()
  let last: BridgeToolResult | undefined
  for (const block of blocks) {
    if (block.type !== 'tool_result' || typeof block.tool_use_id !== 'string') continue
    last = { content: bridgeContent(block.content), isError: block.is_error === true }
    results.set(block.tool_use_id, last)
  }
  if (!last) return undefined
  last.content.push(...bridgeContent(blocks.filter(block => block.type !== 'tool_result')))
  return results
}

/**
 * Build the request upstream's compiler takes. `modelId` and `reasoning` are
 * the route's backend model and adapter effort — the route, not Golaam, decides
 * which ChatGPT mode the browser selects.
 */
export function toChatGptWebRequest(
  params: BetaMessageStreamParams,
  modelId: string,
  reasoning: string,
  now = Date.now(),
): CodexParsedRequest {
  const messages: CodexMessage[] = []
  const toolNames = new Map<string, string>()
  for (const message of params.messages) appendMessage(messages, message, toolNames, now)
  const system = systemPrompt(params.system)
  const tools = toolsOf(params)
  return {
    modelId,
    context: {
      ...(system.length > 0 ? { systemPrompt: system } : {}),
      messages,
      ...(tools ? { tools } : {}),
    },
    stream: true,
    options: { reasoning },
  }
}
