// ─────────────────────────────────────────────────────────────────────────────
// /offrecord in the Next terminal: a chat Golaam keeps nothing of
// ─────────────────────────────────────────────────────────────────────────────
// Board "Off the record" v3 (https://claude.ai/artifact/AuzRSkDArBhf9crE9m7ikB;
// the user's T5a: the command only, T6a, T7a). /offrecord asks Golaam for a new
// chat off the record in this terminal's folder (POST /api/terminal/off-record:
// made by the engine, titled, marked, its denials set, listed with this window)
// and opens it. While it is open: its line above the typing line, the typing
// line's words, "off the record" in the status bar. Leaving it (ctrl+x n, /new,
// another chat) erases it (POST /api/terminal/off-record/leave); so does closing
// this window (its presence connection names the window, page.ts holdPresence).
// The terminal's own chat list and ↑ history leave it out (OpenCode's, keyed on
// the mark: OPENCODE_HIDE_SESSION_KEY, open-terminal.ps1). Only the words and
// small decisions live here, with no UI, so they can be tested;
// golaam-terminal.tsx draws them. The line is the page's (sections/off-record.mjs).
// ─────────────────────────────────────────────────────────────────────────────
import { randomBytes } from "node:crypto"
// @ts-ignore the page's module is plain JavaScript for the browser
import { OFF_RECORD_WORDS as PAGE } from "../web-ui/public/sections/off-record.mjs"

/** The engine's mark on such a chat (routes/opencode.mjs OFF_RECORD_MARK). */
export const OFF_RECORD_MARK = "golaamOffRecord"

export const OFF_WORDS = {
  command: "Start a chat Golaam keeps nothing of",
  title: "Off the record",
  // T7a: what it makes for you stays, said where the chat starts.
  line: `${PAGE.line as string} Files it makes for you stay.`,
  placeholder: "Ask Golaam anything… (off the record)",
  status: "off the record",
}

/** A chat is off the record when the engine marked it so at its birth. */
export function isOffRecord(metadata: Record<string, unknown> | undefined): boolean {
  return Boolean(metadata?.[OFF_RECORD_MARK])
}

/** The opening screen's "carry on" chat: the newest that is not off the record. */
export function lastToCarryOn<T extends { metadata?: Record<string, unknown> }>(sessions: readonly T[] | undefined): T | undefined {
  return sessions?.find((s) => !isOffRecord(s.metadata))
}

/** This window's name for the page's server (its presence connection, and the chats it starts off the record). */
export function newWindowId(): string {
  return `w_${randomBytes(9).toString("base64url").replace(/[^A-Za-z0-9]/g, "x")}`
}
