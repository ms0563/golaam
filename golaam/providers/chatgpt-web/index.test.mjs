import { describe, expect, test } from 'bun:test'
import { createGolaamChatGptWeb, failureForOpenCode, headerOf, streamTurn, titleFrom, TITLES_MODEL, toParams } from './index.mjs'

// Hermetic: the old provider is faked (makeProvider); no browser, no ChatGPT.
async function drain(stream) {
  const parts = []
  const reader = stream.getReader()
  for (;;) {
    const { done, value } = await reader.read()
    if (done) return parts
    parts.push(value)
  }
}
const text = s => ({ type: 'text', text: s })

describe("OpenCode's call, in the old provider's shape", () => {
  test('system text, the messages in order, tool calls and their results, the tools', () => {
    const params = toParams({
      prompt: [
        { role: 'system', content: 'Be brief.' },
        { role: 'system', content: '  ' },
        { role: 'user', content: [text('List the files'), { type: 'file', mediaType: 'image/png', data: new Uint8Array([1, 2, 3]) }] },
        { role: 'assistant', content: [{ type: 'reasoning', text: 'Use ls.' }, text('Looking.'), { type: 'tool-call', toolCallId: 'c1', toolName: 'bash', input: { command: 'ls' } }] },
        { role: 'tool', content: [{ type: 'tool-result', toolCallId: 'c1', toolName: 'bash', output: { type: 'text', value: 'a.txt' } }] },
      ],
      tools: [{ type: 'function', name: 'bash', description: 'Run a command', inputSchema: { type: 'object', properties: { command: { type: 'string' } } } }],
      maxOutputTokens: 1000,
    }, 'medium')
    expect(params.model).toBe('medium')
    expect(params.max_tokens).toBe(1000)
    expect(params.system).toEqual([text('Be brief.')])
    expect(params.messages).toEqual([
      { role: 'user', content: [text('List the files'), { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AQID' } }] },
      { role: 'assistant', content: [{ type: 'thinking', thinking: 'Use ls.', signature: '' }, text('Looking.'), { type: 'tool_use', id: 'c1', name: 'bash', input: { command: 'ls' } }] },
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'c1', content: 'a.txt' }] },
    ])
    expect(params.tools).toEqual([{ name: 'bash', description: 'Run a command', input_schema: { type: 'object', properties: { command: { type: 'string' } } } }])
  })

  test('a refused step, an error, JSON and content results; a file that is not a picture is named, not lost', () => {
    const results = toParams({
      prompt: [
        { role: 'user', content: [{ type: 'file', mediaType: 'application/pdf', filename: 'cv.pdf', data: 'AAAA' }] },
        { role: 'tool', content: [
          { type: 'tool-result', toolCallId: 'a', toolName: 'x', output: { type: 'execution-denied', reason: 'No.' } },
          { type: 'tool-result', toolCallId: 'b', toolName: 'x', output: { type: 'error-text', value: 'boom' } },
          { type: 'tool-result', toolCallId: 'c', toolName: 'x', output: { type: 'json', value: { n: 1 } } },
          { type: 'tool-result', toolCallId: 'd', toolName: 'x', output: { type: 'content', value: [{ type: 'text', text: 'hi' }, { type: 'file-data', data: 'QQ==', mediaType: 'image/jpeg' }] } },
        ] },
      ],
    }, 'luna')
    expect(results.messages[0].content[0].text).toContain('cv.pdf')
    expect(results.messages[1].content).toEqual([
      { type: 'tool_result', tool_use_id: 'a', content: 'No.', is_error: true },
      { type: 'tool_result', tool_use_id: 'b', content: 'boom', is_error: true },
      { type: 'tool_result', tool_use_id: 'c', content: '{"n":1}' },
      { type: 'tool_result', tool_use_id: 'd', content: [text('hi'), { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: 'QQ==' } }] },
    ])
    expect(results.tools).toBeUndefined()
  })
})

describe('the answer, as stream parts', () => {
  test("ChatGPT's thinking, then its text as it comes; a plain answer finishes with stop", async () => {
    const parts = await drain(streamTurn(async emit => {
      emit({ kind: 'thinking', text: 'Searching' })
      emit({ kind: 'content', text: 'Hel' })
      emit({ kind: 'content', text: 'lo' })
      return { content: [text('Hello')], stop_reason: 'end_turn', usage: { input_tokens: 10, output_tokens: 2 } }
    }))
    expect(parts.map(p => p.type)).toEqual(['stream-start', 'reasoning-start', 'reasoning-delta', 'reasoning-end', 'text-start', 'text-delta', 'text-delta', 'text-end', 'finish'])
    expect(parts.filter(p => p.type === 'text-delta').map(p => p.delta).join('')).toBe('Hello')
    expect(parts.at(-1)).toMatchObject({ finishReason: { unified: 'stop' }, usage: { inputTokens: { total: 10 }, outputTokens: { total: 2 } } })
  })

  test('a reply read only at the end (a bare number) still arrives', async () => {
    const parts = await drain(streamTurn(async () => ({ content: [text('4')], stop_reason: 'end_turn', usage: {} })))
    expect(parts.filter(p => p.type === 'text-delta').map(p => p.delta).join('')).toBe('4')
  })

  test('a tool ChatGPT calls comes out as a tool call for OpenCode to run, and the turn waits on it', async () => {
    const parts = await drain(streamTurn(async emit => {
      emit({ kind: 'content', text: 'Let me look.' })
      return { content: [text('Let me look.'), { type: 'tool_use', id: 'call_1', name: 'read', input: { filePath: 'a.txt' } }], stop_reason: 'tool_use', usage: {} }
    }))
    expect(parts.find(p => p.type === 'tool-call')).toEqual({ type: 'tool-call', toolCallId: 'call_1', toolName: 'read', input: '{"filePath":"a.txt"}' })
    expect(parts.at(-1).finishReason.unified).toBe('tool-calls')
  })

  // The user, 2026-11-10: "Trying again, try 3" for 6 minutes, each try starting ChatGPT's answer over (one
  // more of the account's messages each time). OpenCode tries again when a failure's words match its list
  // (packages/opencode/src/session/retry.ts), which begins /429|500|502|503|504|524/: "did not respond within
  // 5000ms" matched only because 5000 contains 500. A ChatGPT Web failure is said in seconds, so it is
  // tried again only when its words really say to; otherwise the person is asked (the fallback card).
  test('a failure is said in seconds, so a number of milliseconds is never taken for a server error code', async () => {
    const codes = /429|500|502|503|504|524/i
    const said = failureForOpenCode(new Error('ChatGPT browser DOM observation did not respond within 5000ms'))
    expect(said.message).toBe('ChatGPT browser DOM observation did not respond within 5 seconds')
    expect(codes.test(said.message)).toBe(false)
    expect(failureForOpenCode(new Error('ChatGPT browser observation failed 9 times in a row: ChatGPT browser DOM observation did not respond within 5000ms')).message).not.toMatch(codes)
    expect(failureForOpenCode(new Error('waited 1500 ms, then 250ms more')).message).toBe('waited 1.5 seconds, then 0.25 seconds more')
    expect(failureForOpenCode(new Error('waited 1000ms')).message).toBe('waited 1 second')
    // What it is stays: its name, its cause, and words that hold no milliseconds come back as the same error.
    const plain = new Error('ChatGPT Web is not signed in.')
    expect(failureForOpenCode(plain)).toBe(plain)
    const named = Object.assign(new Error('gone after 5000ms', { cause: plain }), { name: 'ChatGptBrowserObservationTimeoutError' })
    expect(failureForOpenCode(named).name).toBe('ChatGptBrowserObservationTimeoutError')
    expect(failureForOpenCode(named).cause).toBe(plain)
    expect(failureForOpenCode('not an error')).toBe('not an error')

    const parts = await drain(streamTurn(async () => { throw new Error('ChatGPT browser DOM observation did not respond within 5000ms') }))
    expect(parts.at(-1).error.message).toBe('ChatGPT browser DOM observation did not respond within 5 seconds')
  })

  test('a failure becomes an error part, never a hang', async () => {
    const parts = await drain(streamTurn(async () => { throw new Error('ChatGPT Web is not signed in.') }))
    expect(parts.at(-1)).toMatchObject({ type: 'error' })
    expect(parts.at(-1).error.message).toContain('not signed in')
  })
})

describe('the provider OpenCode loads', () => {
  test("a call reaches the old provider with the chat's session and the call's abort signal", async () => {
    const made = []
    const provider = createGolaamChatGptWeb({
      makeProvider: settings => ({
        complete: async (params, signal) => {
          made.push({ settings, params, signal })
          return { content: [text('Hi')], stop_reason: 'end_turn', usage: {} }
        },
      }),
    })
    const abort = new AbortController()
    const { stream } = await provider.languageModel('medium').doStream({ headers: { 'X-Session-Id': 'ses_9' }, abortSignal: abort.signal, prompt: [{ role: 'user', content: [text('Hi')] }] })
    await drain(stream)
    expect(made[0].settings).toEqual({ modelId: 'medium', sessionKey: 'ses_9' })
    expect(made[0].signal).toBe(abort.signal)
    expect(made[0].params.messages).toEqual([{ role: 'user', content: [text('Hi')] }])
  })

  test('chat titles never reach ChatGPT: named from the user\'s own first line, here', async () => {
    let made = 0
    const provider = createGolaamChatGptWeb({ makeProvider: () => { made++; return {} } })
    const prompt = [
      { role: 'user', content: [text('Generate a title for this conversation:\n')] },
      { role: 'user', content: [text('\n  Why is the sky blue at noon but red at sunset, and what about Mars?\nmore')] },
    ]
    const { stream } = await provider.languageModel(TITLES_MODEL).doStream({ prompt })
    const parts = await drain(stream)
    expect(made).toBe(0)
    expect(parts.find(p => p.type === 'text-delta').delta).toBe('Why is the sky blue at noon but red at sunset, and what a...')
    expect(titleFrom([])).toBe('New chat')
    expect(titleFrom([{ role: 'user', content: [text('আকাশ নীল কেন?')] }])).toBe('আকাশ নীল কেন?')
  })

  test('doGenerate gives the same answer, whole', async () => {
    const provider = createGolaamChatGptWeb({ makeProvider: () => ({ complete: async (_p, _s, o) => { o.onStreamDelta({ kind: 'content', text: 'Yes' }); return { content: [text('Yes')], stop_reason: 'end_turn', usage: {} } } }) })
    const result = await provider.languageModel('luna').doGenerate({ prompt: [{ role: 'user', content: [text('?')] }] })
    expect(result.content).toEqual([{ type: 'text', text: 'Yes' }])
    expect(result.finishReason.unified).toBe('stop')
    expect(headerOf({ 'x-session-id': 'a' }, 'X-Session-Id')).toBe('a')
  })
})
