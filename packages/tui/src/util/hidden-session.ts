// golaam: chats an app keeps out of the terminal's own lists. OPENCODE_HIDE_SESSION_KEY
// names a mark in a session's metadata (Golaam's chats off the record carry
// `golaamOffRecord`, set when the chat is made); a session with it is left out of
// the chat list and never added to the ↑ history of what was typed. Unset:
// nothing is hidden, as before.

type WithMetadata = { metadata?: Record<string, unknown> | null }

export function hiddenSession(session: WithMetadata | undefined, env: Record<string, string | undefined> = process.env) {
  const key = (env.OPENCODE_HIDE_SESSION_KEY ?? "").trim()
  return Boolean(key && session?.metadata?.[key])
}
