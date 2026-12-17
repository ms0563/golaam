// ─────────────────────────────────────────────────────────────────────────────
// /tag in the Next terminal: a word on a chat, to find it again
// (board "Batch 2, drawn", A; A1a)
// ─────────────────────────────────────────────────────────────────────────────
// "/tag study" tags this chat (caught on the typing line); "/tag" alone lists
// your tags: Enter shows that tag's chats (Enter opens one), ctrl+d takes it
// off this chat. Kept by the page's server in OpenCode's metadata for the chat
// (routes/tags.mjs), the same tags the page's Past chats shows. Only the words
// live here, with no UI, so they can be tested; golaam-terminal.tsx draws them.
// ─────────────────────────────────────────────────────────────────────────────
import { chatAgeLabel, chatFolderLabel } from "../web-ui/public/chat-format.mjs"

export type TagCount = { tag: string; count: number }
export type TaggedChat = { id: string; title: string; updated: number; directory: string | null }

export function tagBody(tag: string, sessionID: string, directory?: string) {
  return { tag, session: sessionID, ...(directory ? { directory } : {}) }
}

export function tagOptions(tags: readonly TagCount[], mine: readonly string[]) {
  return tags.map((t) => ({
    title: t.tag,
    value: t.tag,
    description: `${t.count} chat${t.count === 1 ? "" : "s"}${mine.includes(t.tag) ? " · on this chat" : ""}`,
  }))
}

/** A tag's chats, as Past chats words them (when, the folder). */
export function chatOptions(chats: readonly TaggedChat[], now = Date.now()) {
  return chats.map((c) => ({
    title: c.title || "untitled chat",
    value: c.id,
    description: [chatAgeLabel(c.updated, now), c.directory ? chatFolderLabel(c.directory) : ""].filter(Boolean).join(" · "),
  }))
}
