// ─────────────────────────────────────────────────────────────────────────────
// /keybindings in the Next terminal: change a key (board "Batch 3, drawn", D; D1b)
// ─────────────────────────────────────────────────────────────────────────────
// Every command you can change, with its key now; Enter, then press the new
// key; ctrl+d goes back to Golaam's; ctrl+e opens the file. Your keys are kept
// in <home>/keybindings.json (GOLAAM_KEYS_FILE, set by open-terminal.ps1):
// "keybinds" in the terminal's own names (OpenCode's keybind table), read by
// terminal-config.ts at each start so yours win; "golaam" for Golaam's own
// chat-wide keys (mode, search), read here. A change shows the next time the
// terminal opens. Only the words and the file live here, with no UI, so they
// can be tested; golaam-terminal.tsx draws them.
// ─────────────────────────────────────────────────────────────────────────────
import fs from "node:fs"
import path from "node:path"
import { appWords } from "../../packages/tui/src/util/app-words.ts"
import golaamTui from "./tui.json"

export type KeyEntry = { kind: "terminal" | "golaam"; name: string; command?: string }
export type KeysFile = { keybinds: Record<string, string>; golaam: Record<string, string> }
type KeyEventLike = { name?: string; ctrl?: boolean; meta?: boolean; option?: boolean; shift?: boolean }

/** What Golaam switched off on purpose (tui.json "none": the mode picker does their job): not offered. */
const GOLAAM_OFF = new Set(Object.entries((golaamTui as { keybinds?: Record<string, string> }).keybinds ?? {}).filter(([, v]) => v === "none").map(([k]) => k))

/** Golaam's own chat-wide keys, as they are until you change them. */
export const GOLAAM_KEYS: Record<string, string> = { "golaam.mode.cycle": "shift+tab", "golaam.history.search": "ctrl+r" }

export function readKeys(file: string): KeysFile {
  try {
    const raw = JSON.parse(fs.readFileSync(file, "utf8"))
    const strings = (o: unknown) => Object.fromEntries(Object.entries(o && typeof o === "object" ? o : {}).filter(([, v]) => typeof v === "string")) as Record<string, string>
    return { keybinds: strings(raw.keybinds), golaam: strings(raw.golaam) }
  } catch {
    return { keybinds: {}, golaam: {} }
  }
}

/** Your key for one command (undefined: back to Golaam's). */
export function setKey(file: string, entry: KeyEntry, key: string | undefined) {
  const keys = readKeys(file)
  const place = entry.kind === "golaam" ? keys.golaam : keys.keybinds
  if (key) place[entry.name] = key
  else delete place[entry.name]
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const tmp = `${file}.${process.pid}.tmp`
  fs.writeFileSync(tmp, JSON.stringify(keys, null, 2), "utf8")
  fs.renameSync(tmp, file)
  return keys
}

/** One of Golaam's own keys: yours, else Golaam's. */
export function golaamKey(name: string, fallback: string, file: string | undefined = process.env.GOLAAM_KEYS_FILE) {
  return (file && readKeys(file).golaam[name]) || fallback
}

const LETTER = /^[a-z0-9]$/i

/** The key just pressed, as the terminal writes keys ("ctrl+n", "alt+shift+a"). */
export function keyFromEvent(e: KeyEventLike): { key: string } | { cancel: true } | { refused: string } {
  const name = String(e.name ?? "").toLowerCase()
  if (!name || name === "escape") return { cancel: true }
  const alt = Boolean(e.meta || e.option)
  if (LETTER.test(name) && !e.ctrl && !alt) return { refused: "A letter or number alone would stop you typing it. Hold ctrl or alt with it." }
  return { key: [e.ctrl ? "ctrl" : "", alt ? "alt" : "", e.shift ? "shift" : "", name].filter(Boolean).join("+") }
}

/**
 * The list: every command you can change (the terminal's own, by its name in the
 * keybind table, and Golaam's own keys), with its key now, or yours from the next
 * start; yours first, then those with a key, then the rest.
 */
export function keyRows(
  commands: readonly { name: string; title?: unknown }[],
  keyOf: (command: string) => string,
  configNames: Readonly<Record<string, string>>,
  own: KeysFile,
  env: Record<string, string | undefined> = process.env,
  descriptions: Readonly<Record<string, string>> = {},
) {
  const rows = commands.flatMap((c) => {
    const golaam = c.name in GOLAAM_KEYS
    const name = golaam ? c.name : configNames[c.name]
    if (!name || (!golaam && GOLAAM_OFF.has(name))) return []
    const title = appWords(typeof c.title === "string" ? c.title : (descriptions[name] ?? c.name), env)
    const yours = golaam ? own.golaam[name] : own.keybinds[name]
    const footer = yours ? `${yours} · next start` : keyOf(c.name) || "none"
    return [{ title, value: { kind: golaam ? "golaam" : "terminal", name, command: c.name } as KeyEntry, footer, mine: Boolean(yours) }]
  })
  const rank = (r: (typeof rows)[number]) => (r.mine ? 0 : r.footer !== "none" ? 1 : 2)
  return rows.sort((a, b) => rank(a) - rank(b) || a.title.localeCompare(b.title))
}
