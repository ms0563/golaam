// ─────────────────────────────────────────────────────────────────────────────
// Fitting a long conversation into one ChatGPT chat
// ─────────────────────────────────────────────────────────────────────────────
// Luna's whole chat holds about 28k tokens. When a conversation no longer
// fits, provider.ts shortens it in the order that loses least:
//   1. shortenEarlierToolResults — earlier tool output becomes a preview. It
//      is most of the bulk, and a file can always be read again.
//   2. Luna's rolling checkpoint, when it wrote one for the last answer.
//   3. dropOldestExchanges — the oldest replies go, then the oldest messages;
//      the user's own words last.
// Without this a conversation could stop for good: seen live, Luna left out
// its checkpoint, a 43 KB file read stayed in the history, and every later
// message failed with "exceeds the 28,000-token budget" — "Hi?" included.
// ─────────────────────────────────────────────────────────────────────────────

import type { CodexContentPart, CodexMessage, CodexParsedRequest } from './upstream/types.js'

/** An earlier tool result longer than this keeps only its first characters. */
export const TOOL_RESULT_PREVIEW_CHARS = 1_200
/** An earlier user message kept after the replies to it were dropped. */
const EARLIER_MESSAGE_CHARS = 600
/** Golaam's context kept beside them: the user's project instructions, reminders. */
const EARLIER_CONTEXT_CHARS = 2_000

function currentUserIndex(messages: readonly CodexMessage[]): number {
  return messages.findLastIndex(message => message.role === 'user')
}

function withMessages(request: CodexParsedRequest, messages: CodexMessage[]): CodexParsedRequest {
  return { ...request, context: { ...request.context, messages } }
}

function shortened(
  content: string | CodexContentPart[],
  limit: number,
  advice: string,
): string | CodexContentPart[] {
  const text = typeof content === 'string' ? content : content.map(part => (part.type === 'text' ? part.text : '')).join('\n')
  const images = typeof content === 'string' ? 0 : content.filter(part => part.type === 'image').length
  if (text.length <= limit && images === 0) return content
  const kept = text.slice(0, limit)
  const left = [
    text.length > kept.length ? `${(text.length - kept.length).toLocaleString('en-US')} more characters` : '',
    images > 0 ? `${images} image${images === 1 ? '' : 's'}` : '',
  ]
    .filter(Boolean)
    .join(' and ')
  return `${kept}\n…[shortened to fit the chat: ${left} left out.${advice}]`
}

/**
 * Every tool result before the current user message, cut to a preview. The
 * current message and this turn's own tool rounds are left exactly as they are.
 */
export function shortenEarlierToolResults(
  request: CodexParsedRequest,
  limit = TOOL_RESULT_PREVIEW_CHARS,
): CodexParsedRequest {
  const messages = request.context.messages
  const current = currentUserIndex(messages)
  if (current <= 0) return request
  let changed = false
  const next = messages.map((message, index) => {
    if (index >= current || message.role !== 'toolResult') return message
    const content = shortened(message.content, limit, ' Run the tool again if you need the rest.')
    if (content === message.content) return message
    changed = true
    return { ...message, content }
  })
  return changed ? withMessages(request, next) : request
}

/**
 * Drops the oldest parts of the conversation until `fits` accepts it: first the
 * replies and tool traffic of the oldest exchanges, one exchange at a time,
 * keeping the user's messages and Golaam's context for them (the user's
 * project instructions, reminders), shortened; then those, oldest first. The
 * current user message and what follows it are never touched. When nothing
 * fits, returns the current exchange alone.
 */
export function dropOldestExchanges(
  request: CodexParsedRequest,
  fits: (candidate: CodexParsedRequest) => boolean,
): CodexParsedRequest {
  const messages = request.context.messages
  const current = currentUserIndex(messages)
  if (current <= 0 || fits(request)) return request
  const kept = (message: CodexMessage) => message.role === 'user' || message.role === 'developer'
  const shorter = (message: CodexMessage): CodexMessage =>
    message.role === 'user'
      ? { ...message, content: shortened(message.content, EARLIER_MESSAGE_CHARS, '') }
      : message.role === 'developer'
        ? { ...message, content: shortened(message.content, EARLIER_CONTEXT_CHARS, '') }
        : message

  // 1. The replies of the oldest exchanges.
  const earlierUsers = messages.flatMap((message, index) => (message.role === 'user' && index < current ? [index] : []))
  for (const end of [...earlierUsers.slice(1), current]) {
    const candidate = withMessages(request, [...messages.slice(0, end).filter(kept).map(shorter), ...messages.slice(end)])
    if (fits(candidate)) return candidate
  }

  // 2. The oldest user messages and context themselves.
  const earlier = messages.slice(0, current).filter(kept).map(shorter)
  for (let from = 1; from < earlier.length; from += 1) {
    const candidate = withMessages(request, [...earlier.slice(from), ...messages.slice(current)])
    if (fits(candidate)) return candidate
  }
  return withMessages(request, messages.slice(current))
}
