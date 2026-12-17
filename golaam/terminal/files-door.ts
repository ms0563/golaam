// ─────────────────────────────────────────────────────────────────────────────
// /files in the Next terminal: the files in this chat (board "Batch 2, drawn", E; E1a)
// ─────────────────────────────────────────────────────────────────────────────
// Every file this chat read, was given or changed, newest first, from the
// page's server (routes/chat-files.mjs). Enter opens a document in its own
// program, a program is shown in its folder (the same way Activity's files
// open). Files from before a tidy-up are dimmed: only a summary is left. Only
// the words live here, with no UI, so they can be tested; golaam-terminal.tsx
// draws them. The words are the page's (sections/chat-files.mjs).
// ─────────────────────────────────────────────────────────────────────────────
import { fileNote } from "../web-ui/public/sections/chat-files.mjs"

export type ChatFile = {
  path: string | null
  shown: string
  how: "changed" | "read" | "given"
  additions: number
  deletions: number
  note?: string
  old: boolean
  at: number
  canOpen: boolean
}
type Chat = { sessionID: string; directory?: string }

export const filesTitle = (n: number) => `Files in this chat · ${n}`

export function fileRows(files: readonly ChatFile[]) {
  return files.map((f) => ({ tag: f.how, title: f.shown, footer: fileNote(f, { long: true }) as string, old: f.old, file: f }))
}

export function filesQuery(chat: Chat) {
  return new URLSearchParams({ session: chat.sessionID, ...(chat.directory ? { directory: chat.directory } : {}) }).toString()
}

export function openBody(file: ChatFile, chat: Chat) {
  return { session: chat.sessionID, ...(chat.directory ? { directory: chat.directory } : {}), path: file.path, action: file.canOpen ? "open" : "reveal" }
}
