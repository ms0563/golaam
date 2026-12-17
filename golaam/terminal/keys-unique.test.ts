import { describe, expect, test } from "bun:test"
import { Definitions } from "../../packages/tui/src/config/keybind.ts"
import golaamTui from "./tui.json"
import { GOLAAM_KEYS } from "./keybindings-door"

// The Next terminal's keys as Golaam ships them (OpenCode's defaults, tui.json, Golaam's own): the keyboard
// audit of 2026-11-04 found <leader>q both quitting and listing queued messages (OpenCode's own defaults),
// ctrl+b both backgrounding a helper and moving the cursor, and undo and delete-line on keys Windows Terminal
// and GNOME Terminal keep for themselves (smaller text, a duplicated tab).

const overrides = (golaamTui as { keybinds?: Record<string, string> }).keybinds ?? {}
const effective: Record<string, string[]> = {}
for (const [name, def] of Object.entries(Definitions)) {
  const value = name in overrides ? overrides[name] : def.default
  if (typeof value !== "string" || value === "none") continue
  effective[name] = value.split(",").map((k) => k.trim()).filter(Boolean)
}
for (const [name, key] of Object.entries(GOLAAM_KEYS)) effective[name] = [key]

/** What Windows Terminal, GNOME Terminal and Konsole keep for themselves among the keys tested here. */
const KEPT = new Set(["ctrl+-", "ctrl+shift+d", "ctrl+shift+a", "super+z", "super+shift+z"])

describe("the Next terminal's keys", () => {
  test("every ctrl+x chord does one thing", () => {
    const byChord = new Map<string, string[]>()
    for (const [name, keys] of Object.entries(effective)) {
      for (const key of keys.filter((k) => k.startsWith("<leader>"))) byChord.set(key, [...(byChord.get(key) ?? []), name])
    }
    expect([...byChord].filter(([, names]) => names.length > 1)).toEqual([])
  })

  test("backgrounding a helper is not the cursor's ctrl+b", () => {
    expect(effective.session_background).not.toContain("ctrl+b")
    expect(effective.input_move_left).toContain("ctrl+b")
  })

  test("undo, redo and delete-line each have a key no terminal program keeps", () => {
    for (const name of ["input_undo", "input_redo", "input_delete_line"]) {
      expect(effective[name].some((key) => !KEPT.has(key))).toBe(true)
    }
  })
})
