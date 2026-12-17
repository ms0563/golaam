import { describe, expect, test } from 'bun:test'
import { dropOldestExchanges, shortenEarlierToolResults, TOOL_RESULT_PREVIEW_CHARS } from './historyFit.js'
import type { CodexMessage, CodexParsedRequest } from './upstream/types.js'

const user = (content: string): CodexMessage => ({ role: 'user', content, timestamp: 0 })
const answer = (text: string): CodexMessage => ({ role: 'assistant', content: [{ type: 'text', text }], timestamp: 0 })
const call = (id: string): CodexMessage => ({
  role: 'assistant',
  content: [{ type: 'toolCall', id, name: 'Read', arguments: {} }],
  timestamp: 0,
})
const result = (id: string, content: string): CodexMessage => ({
  role: 'toolResult',
  toolCallId: id,
  toolName: 'Read',
  content,
  isError: false,
  timestamp: 0,
})
const request = (messages: CodexMessage[]): CodexParsedRequest => ({
  modelId: 'gpt-5.6-luna',
  context: { messages },
  stream: true,
  options: { reasoning: 'low' } as CodexParsedRequest['options'],
})
const size = (candidate: CodexParsedRequest) => JSON.stringify(candidate.context.messages).length
const contentOf = (message: CodexMessage | undefined) => (message as { content: unknown } | undefined)?.content

describe('earlier tool results', () => {
  // The case that stopped a Golaam-Web conversation: a 43 KB read, then "Hi?".
  test('an earlier 43 KB result becomes a preview, and this turn is left alone', () => {
    const big = 'x'.repeat(43_000)
    const original = request([user('read it'), call('a'), result('a', big), answer('done'), user('Hi?'), call('b'), result('b', big)])
    const out = shortenEarlierToolResults(original).context.messages
    const preview = String(contentOf(out[2]))
    expect(preview.length).toBeLessThan(TOOL_RESULT_PREVIEW_CHARS + 200)
    expect(preview).toContain('41,800 more characters')
    expect(preview).toContain('Run the tool again')
    expect(contentOf(out[6])).toBe(big)
    expect(out.slice(3, 6)).toEqual(original.context.messages.slice(3, 6))
  })

  test('short results, and a conversation of one message, come back unchanged', () => {
    const short = request([user('q'), call('a'), result('a', 'small'), answer('a'), user('next')])
    expect(shortenEarlierToolResults(short)).toBe(short)
    const single = request([user('only')])
    expect(shortenEarlierToolResults(single)).toBe(single)
  })
})

describe('dropping the oldest exchanges', () => {
  const context: CodexMessage = { role: 'developer', content: '<system-reminder>project rules</system-reminder>', timestamp: 0 }
  const conversation = request([
    context,
    user('first question'),
    answer('a'.repeat(5_000)),
    user('second question'),
    answer('b'.repeat(5_000)),
    user('third'),
  ])

  test("the oldest replies go first; the user's messages and Golaam's context for them stay", () => {
    const out = dropOldestExchanges(conversation, candidate => size(candidate) < 7_000).context.messages
    expect(out.map(message => message.role)).toEqual(['developer', 'user', 'user', 'assistant', 'user'])
    expect(contentOf(out[0])).toBe('<system-reminder>project rules</system-reminder>')
    expect(contentOf(out[1])).toBe('first question')
    expect(contentOf(out.at(-1))).toBe('third')
  })

  test('when even that is too much, the oldest messages go, never the current one', () => {
    const out = dropOldestExchanges(conversation, candidate => size(candidate) < 90).context.messages
    expect(out).toEqual([conversation.context.messages[5]])
  })

  test('a conversation that already fits comes back as it is', () => {
    expect(dropOldestExchanges(conversation, () => true)).toBe(conversation)
  })
})
