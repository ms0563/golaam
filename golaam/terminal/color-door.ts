// ─────────────────────────────────────────────────────────────────────────────
// /color in the Next terminal: a colour for this chat (board "Batch 3, drawn", A; A1a)
// ─────────────────────────────────────────────────────────────────────────────
// "/color blue" colours this chat; "/color" alone opens the picker; "none"
// takes it off. The status bar's dot before "Golaam" takes the colour; the
// prompt lines keep the mode's. Kept by the page's server in the chat's own
// slot (routes/chat-color.mjs), so the page shows the same dot. Only the words
// live here, with no UI, so they can be tested; golaam-terminal.tsx draws them.
// The colours are the page's (sections/chat-color.mjs).
// ─────────────────────────────────────────────────────────────────────────────
import { CHAT_COLORS, cleanColor } from "../web-ui/public/sections/chat-color.mjs"

const colors = CHAT_COLORS as Record<string, string>

export function colorRows(current: string | null | undefined) {
  return [
    ...Object.entries(colors).map(([name, hex]) => ({ title: name, value: name, hex: hex as string | undefined, description: name === current ? "this chat's now" : undefined })),
    { title: "none", value: "none", hex: undefined as string | undefined, description: current ? undefined : "this chat's now" },
  ]
}

/** The dot's colour for a chat, from its own slot (OpenCode's session metadata). */
export function colorOf(metadata: Record<string, unknown> | undefined): string | undefined {
  const name = cleanColor(metadata?.golaamColor) as string | null
  return name ? colors[name] : undefined
}

export function colorBody(color: string, chat: { sessionID: string; directory?: string }) {
  return { session: chat.sessionID, ...(chat.directory ? { directory: chat.directory } : {}), color }
}
