// ─────────────────────────────────────────────────────────────────────────────
// /statusline in the Next terminal: your own part at the end of the status bar
// (board "Batch 3, drawn", B; B1c)
// ─────────────────────────────────────────────────────────────────────────────
// "/statusline" opens the picker: Enter turns a ready-made piece on or off, or
// asks for your own command; "/statusline off" takes everything away. Saved by
// the page's server (routes/status-line.mjs), so the page shows the same.
// Only the words live here, with no UI, so they can be tested;
// golaam-terminal.tsx draws them. The words are the page's
// (sections/status-line.mjs).
// ─────────────────────────────────────────────────────────────────────────────
import { PIECE_WORDS } from "../web-ui/public/sections/status-line.mjs"

export type StatusSettings = { pieces: string[]; command: string }
export type StatusPart = { key: string; text?: string }
type Where = { sessionID?: string; directory?: string }

const words = PIECE_WORDS as Record<string, string[]>

export function pieceRows(settings: StatusSettings) {
  const on = (yes: boolean) => (yes ? "●" : "○")
  return [
    ...Object.entries(words).map(([key, [name, example]]) => ({ title: `${on(settings.pieces.includes(key))} ${name}`, value: key, description: example })),
    { title: `${on(Boolean(settings.command))} A command…`, value: "command", description: settings.command || "its first line" },
  ]
}

export function togglePiece(settings: StatusSettings, key: string): StatusSettings {
  const pieces = settings.pieces.includes(key) ? settings.pieces.filter((p) => p !== key) : [...settings.pieces, key]
  return { pieces: Object.keys(words).filter((p) => pieces.includes(p)), command: settings.command }
}

/** The server makes the part for this chat's folder, or on the home screen the folder the terminal opened in. */
export function statusLineQuery(where: Where) {
  return new URLSearchParams({ ...(where.sessionID ? { session: where.sessionID } : {}), ...(where.directory ? { directory: where.directory } : {}) }).toString()
}
