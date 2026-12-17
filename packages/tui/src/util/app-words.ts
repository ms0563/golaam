// golaam: an app's own word for OpenCode's "session" where commands and chats are listed
// (the command list, the "/" menu, the list of past chats): OPENCODE_SESSION_WORD, e.g.
// "chat" turns "Switch session" into "Switch chat" and "Sessions" into "Chats". Unset:
// unchanged.
type Env = Record<string, string | undefined>
export function appWords(text: string, env?: Env): string
export function appWords(text: string | undefined, env?: Env): string | undefined
export function appWords(text: string | undefined, env: Env = process.env): string | undefined {
  const word = env.OPENCODE_SESSION_WORD
  if (!word || typeof text !== "string") return text
  return text.replace(/\b([Ss])ession(s?)\b/g, (_, s: string, plural: string) =>
    (s === "S" ? word.charAt(0).toUpperCase() + word.slice(1) : word) + plural,
  )
}
