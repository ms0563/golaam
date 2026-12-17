// ─────────────────────────────────────────────────────────────────────────────
// The terminal's settings with your keys on top (board "Batch 3, drawn", D; D1b)
// ─────────────────────────────────────────────────────────────────────────────
// The engine reads a keys file of yours UNDER Golaam's terminal settings
// (packages/opencode/src/config/tui.ts: the global file first, then
// OPENCODE_TUI_CONFIG), so Golaam's keys would win. Instead the launcher
// (open-terminal.ps1) runs this before each start: Golaam's settings
// (terminal/tui.json), then your keys from <home>/keybindings.json, written to
// <home>/opencode/config/golaam-tui.json, and the terminal starts with that.
// Your file: { "keybinds": { "session_new": "ctrl+n" }, "golaam": { ... } };
// "keybinds" uses the terminal's own names (OpenCode's keybind table), "golaam"
// Golaam's own keys (keybindings-door.ts). A name the terminal does not know,
// or a value that is not a key, is left out: it would stop the terminal opening.
//   bun terminal-config.ts <home>   prints the file's path
// ─────────────────────────────────────────────────────────────────────────────
import fs from "node:fs"
import path from "node:path"
import { Definitions } from "../../packages/tui/src/config/keybind.ts"

type Tui = { plugin?: unknown[]; keybinds?: Record<string, unknown>; [key: string]: unknown }
type Own = { keybinds?: Record<string, unknown> } | undefined

const KNOWN = new Set(Object.keys(Definitions))
const isKey = (v: unknown) => (typeof v === "string" && v.trim() !== "") || v === false

export function buildTerminalConfig(golaam: Tui, golaamPath: string, own: Own): Tui {
  const base = path.dirname(golaamPath)
  // Golaam's plugin is named relative to its own file; this file lives elsewhere.
  const plugin = (golaam.plugin ?? []).map((spec) => (typeof spec === "string" && spec.startsWith(".") ? path.resolve(base, spec) : spec))
  const yours = Object.fromEntries(Object.entries(own?.keybinds ?? {}).filter(([name, key]) => KNOWN.has(name) && isKey(key)))
  return { ...golaam, plugin, keybinds: { ...(golaam.keybinds ?? {}), ...yours } }
}

export function readOwnKeys(home: string): Own {
  try {
    return JSON.parse(fs.readFileSync(path.join(home, "keybindings.json"), "utf8"))
  } catch {
    return undefined
  }
}

export function writeTerminalConfig(home: string, golaamPath: string) {
  const golaam = JSON.parse(fs.readFileSync(golaamPath, "utf8")) as Tui
  const file = path.join(home, "opencode", "config", "golaam-tui.json")
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const tmp = `${file}.${process.pid}.tmp`
  fs.writeFileSync(tmp, JSON.stringify(buildTerminalConfig(golaam, golaamPath, readOwnKeys(home)), null, 2), "utf8")
  fs.renameSync(tmp, file)
  return file
}

if (import.meta.main) {
  const home = process.argv[2]
  if (!home) {
    console.error("usage: bun terminal-config.ts <home>")
    process.exit(2)
  }
  console.log(writeTerminalConfig(home, path.join(import.meta.dir, "tui.json")))
}
