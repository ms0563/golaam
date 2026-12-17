// ─────────────────────────────────────────────────────────────────────────────
// ChatGPT Web, as one more OpenCode provider
// ─────────────────────────────────────────────────────────────────────────────
// chatgpt.com in golaam-next's own browser, signed in to the user's own
// ChatGPT account: for their OWN use (PROGRESS.md, decision 4). OpenCode loads
// this file by its `file://` path from the config golaam-next's server writes
// once the user has signed in (web-ui/routes/chatgpt-web.mjs), and calls
// createGolaamChatGptWeb(options), then languageModel(id).
//
// The work is the old Golaam's (src/services/chatgptWeb/provider.ts, ported:
// the browser turn, retained chats, Luna checkpoints, history fit, and one
// ChatGPT answer that stays open across tool calls). That code speaks
// Anthropic's message shape, as the old Golaam did; this file only translates
// between it and the AI SDK's, both ways:
//   OpenCode's prompt  ──toParams──▶  { system, messages, tools }
//   streamed thinking / text, then tool_use blocks  ──▶  stream parts
// A tool ChatGPT calls comes out as an ordinary tool call, which OpenCode runs
// under its own permission rules (the card) and answers with a result; the
// next call carries that result back to the same, still-open ChatGPT answer.
//
// Chat titles never reach ChatGPT: every call there is a real browser turn and
// one of the account's ChatGPT messages. OpenCode titles a chat with the
// provider's small model (family gpt-nano), which here is TITLES_MODEL: it
// names the chat from the user's own first line, on this computer. A chat's
// summary (compaction) still goes to ChatGPT, as in the old Golaam: it IS the
// conversation.
// ─────────────────────────────────────────────────────────────────────────────

import { ChatGptWebProvider } from '../../src/services/chatgptWeb/provider.ts'
import { TITLES_MODEL, titleFrom, titleStream } from '../titles.mjs'

// The titles model (named on this computer) is shared with local models: ../titles.mjs.
export { TITLES_MODEL, titleFrom }

/** A header from the AI SDK's headers object, whatever its case. */
export function headerOf(headers, name) {
  if (!headers) return undefined
  const want = name.toLowerCase()
  for (const [k, v] of Object.entries(headers)) if (k.toLowerCase() === want && v != null) return String(v)
  return undefined
}

function base64Of(data) {
  if (typeof data === 'string') return data
  if (data instanceof Uint8Array) return Buffer.from(data).toString('base64')
  return null
}

/** An AI SDK file part as Anthropic content: an image, or a note naming the file. */
function fileBlock(part) {
  const isImage = typeof part.mediaType === 'string' && part.mediaType.startsWith('image/')
  if (isImage && part.data instanceof URL) return { type: 'image', source: { type: 'url', url: part.data.href } }
  const data = isImage ? base64Of(part.data) : null
  if (isImage && data) return { type: 'image', source: { type: 'base64', media_type: part.mediaType, data } }
  return { type: 'text', text: `[Attached file${part.filename ? ` ${part.filename}` : ''} (${part.mediaType ?? 'unknown type'}): not readable through ChatGPT Web]` }
}

/** A tool's result as Anthropic tool_result content. */
function resultContent(output) {
  if (!output) return { content: '', isError: false }
  switch (output.type) {
    case 'text': return { content: output.value, isError: false }
    case 'json': return { content: JSON.stringify(output.value), isError: false }
    case 'error-text': return { content: output.value, isError: true }
    case 'error-json': return { content: JSON.stringify(output.value), isError: true }
    case 'execution-denied': return { content: output.reason || 'The user did not allow this step.', isError: true }
    case 'content': return {
      content: output.value.map(item => item.type === 'text'
        ? { type: 'text', text: item.text }
        : item.type === 'file-data' && String(item.mediaType).startsWith('image/')
          ? { type: 'image', source: { type: 'base64', media_type: item.mediaType, data: item.data } }
          : { type: 'text', text: `[${item.type}]` }),
      isError: false,
    }
    default: return { content: JSON.stringify(output), isError: false }
  }
}

/**
 * OpenCode's call as the request the old Golaam's provider takes (Anthropic's
 * shape): system text, the messages in order (a tool's results as a user
 * message of tool_result blocks), and the tools.
 */
export function toParams(callOptions, model) {
  const system = []
  const messages = []
  for (const message of callOptions.prompt ?? []) {
    if (message.role === 'system') {
      if (message.content?.trim()) system.push({ type: 'text', text: message.content })
      continue
    }
    if (message.role === 'user') {
      const content = []
      for (const part of message.content ?? []) {
        if (part.type === 'text') content.push({ type: 'text', text: part.text })
        else if (part.type === 'file') content.push(fileBlock(part))
      }
      if (content.length) messages.push({ role: 'user', content })
      continue
    }
    if (message.role === 'assistant') {
      const content = []
      for (const part of message.content ?? []) {
        if (part.type === 'text' && part.text) content.push({ type: 'text', text: part.text })
        else if (part.type === 'reasoning' && part.text) content.push({ type: 'thinking', thinking: part.text, signature: '' })
        else if (part.type === 'tool-call') {
          const input = typeof part.input === 'string' ? safeJson(part.input) : part.input
          content.push({ type: 'tool_use', id: part.toolCallId, name: part.toolName, input: input ?? {} })
        }
      }
      if (content.length) messages.push({ role: 'assistant', content })
      continue
    }
    if (message.role === 'tool') {
      const content = []
      for (const part of message.content ?? []) {
        if (part.type !== 'tool-result') continue
        const { content: value, isError } = resultContent(part.output)
        content.push({ type: 'tool_result', tool_use_id: part.toolCallId, content: value, ...(isError ? { is_error: true } : {}) })
      }
      if (content.length) messages.push({ role: 'user', content })
    }
  }
  const tools = (callOptions.tools ?? [])
    .filter(tool => tool.type === 'function')
    .map(tool => ({ name: tool.name, description: tool.description ?? '', input_schema: tool.inputSchema ?? { type: 'object' } }))
  return { model, max_tokens: callOptions.maxOutputTokens ?? 32_000, system, messages, ...(tools.length ? { tools } : {}) }
}

function safeJson(text) {
  try { return JSON.parse(text) } catch { return {} }
}

/**
 * A failure as OpenCode is told it: any number of milliseconds said in seconds. OpenCode tries a failed
 * answer again, up to five times, when its words match a list that begins /429|500|502|503|504|524/
 * (packages/opencode/src/session/retry.ts): "did not respond within 5000ms" matched only because 5000
 * holds 500. On ChatGPT Web a try is a whole new answer and one more of the account's messages (the user,
 * 2026-11-10: "Trying again, try 3" for 6 minutes, starting over each time). Said in seconds, a failure is
 * tried again only when its words really say so; otherwise the person is asked (routes/fallback.mjs).
 */
export function failureForOpenCode(error) {
  if (!(error instanceof Error) || !/\d\s?ms\b/.test(error.message)) return error
  const seconds = (_all, ms) => { const s = Number(ms) / 1000; return `${s} ${s === 1 ? 'second' : 'seconds'}` }
  const said = new Error(error.message.replace(/\b(\d+)\s?ms\b/g, seconds), error.cause === undefined ? undefined : { cause: error.cause })
  said.name = error.name
  if (error.stack) said.stack = error.stack
  return said
}

const usageOf = (input, output) => ({
  inputTokens: { total: input, noCache: input, cacheRead: undefined, cacheWrite: undefined },
  outputTokens: { total: output, text: output, reasoning: undefined },
})

/**
 * The old provider's answer as stream parts: thinking and text as they come
 * (ChatGPT's visible status rows are its thinking), then the tool calls, then
 * the finish. `streamed` is the text already sent; the final message may add
 * to it (a reply that is only a number is read at the end, see UPSTREAM.md).
 */
export function streamTurn(run) {
  let textOpen = false
  let reasoningOpen = false
  let streamed = ''
  let n = 0
  return new ReadableStream({
    async start(controller) {
      const textId = `text-${n++}`
      const reasoningId = `reasoning-${n++}`
      const closeReasoning = () => {
        if (reasoningOpen) controller.enqueue({ type: 'reasoning-end', id: reasoningId })
        reasoningOpen = false
      }
      const text = delta => {
        if (!delta) return
        closeReasoning()
        if (!textOpen) controller.enqueue({ type: 'text-start', id: textId })
        textOpen = true
        streamed += delta
        controller.enqueue({ type: 'text-delta', id: textId, delta })
      }
      controller.enqueue({ type: 'stream-start', warnings: [] })
      try {
        const message = await run(delta => {
          if (delta.kind === 'content') return text(delta.text)
          if (!reasoningOpen) controller.enqueue({ type: 'reasoning-start', id: reasoningId })
          reasoningOpen = true
          controller.enqueue({ type: 'reasoning-delta', id: reasoningId, delta: delta.text })
        })
        const blocks = message?.content ?? []
        const finalText = blocks.filter(b => b.type === 'text').map(b => b.text).join('')
        if (finalText.trim() && finalText.startsWith(streamed)) text(finalText.slice(streamed.length))
        closeReasoning()
        if (textOpen) controller.enqueue({ type: 'text-end', id: textId })
        const calls = blocks.filter(b => b.type === 'tool_use')
        for (const call of calls) {
          controller.enqueue({ type: 'tool-call', toolCallId: call.id, toolName: call.name, input: JSON.stringify(call.input ?? {}) })
        }
        controller.enqueue({
          type: 'finish',
          finishReason: { unified: calls.length ? 'tool-calls' : 'stop', raw: message?.stop_reason ?? undefined },
          usage: usageOf(message?.usage?.input_tokens, message?.usage?.output_tokens),
        })
      } catch (error) {
        controller.enqueue({ type: 'error', error: failureForOpenCode(error) })
      }
      controller.close()
    },
  })
}

/** The provider. `makeProvider` is for tests (a fake old provider). */
export function createGolaamChatGptWeb(options = {}) {
  const { makeProvider = settings => new ChatGptWebProvider(settings) } = options

  function languageModel(modelId) {
    async function doStream(callOptions) {
      if (modelId === TITLES_MODEL) return titleStream(callOptions.prompt)
      // The chat's OpenCode session scopes its retained chat and Luna's checkpoints.
      const sessionKey = headerOf(callOptions.headers, 'x-session-id') ?? 'golaam-next'
      const provider = makeProvider({ modelId, sessionKey })
      const params = toParams(callOptions, modelId)
      const signal = callOptions.abortSignal ?? new AbortController().signal
      return { stream: streamTurn(onStreamDelta => provider.complete(params, signal, { onStreamDelta })) }
    }
    return {
      specificationVersion: 'v3',
      provider: 'golaam-chatgpt-web',
      modelId,
      supportedUrls: {},
      doStream,
      async doGenerate(callOptions) {
        const { stream } = await doStream(callOptions)
        const content = []
        let finishReason = { unified: 'stop', raw: undefined }
        let usage = usageOf(undefined, undefined)
        let text = ''
        const reader = stream.getReader()
        for (;;) {
          const { done, value } = await reader.read()
          if (done) break
          if (value.type === 'text-delta') text += value.delta
          else if (value.type === 'tool-call') content.push(value)
          else if (value.type === 'finish') { finishReason = value.finishReason; usage = value.usage }
          else if (value.type === 'error') throw value.error
        }
        return { content: [...(text ? [{ type: 'text', text }] : []), ...content], finishReason, usage, warnings: [] }
      },
    }
  }

  const provider = modelId => languageModel(modelId)
  provider.specificationVersion = 'v3'
  provider.languageModel = languageModel
  return provider
}
