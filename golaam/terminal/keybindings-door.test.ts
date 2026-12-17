import { afterAll, describe, expect, test } from "bun:test"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { golaamKey, keyFromEvent, keyRows, readKeys, setKey } from "./keybindings-door"

// Board "Batch 3, drawn", D (D1b): /keybindings in the Next terminal.
const home = fs.mkdtempSync(path.join(os.tmpdir(), "gn-keybindings-"))
const file = path.join(home, "keybindings.json")
afterAll(() => fs.rmSync(home, { recursive: true, force: true }))

describe("pressing the new key", () => {
  test("a key with what was held: ctrl, alt, shift", () => {
    expect(keyFromEvent({ name: "n", ctrl: true })).toEqual({ key: "ctrl+n" })
    expect(keyFromEvent({ name: "a", meta: true, shift: true })).toEqual({ key: "alt+shift+a" })
    expect(keyFromEvent({ name: "f5" })).toEqual({ key: "f5" })
    expect(keyFromEvent({ name: "tab", shift: true })).toEqual({ key: "shift+tab" })
  })
  test("esc cancels; a letter alone would stop you typing it", () => {
    expect(keyFromEvent({ name: "escape" })).toEqual({ cancel: true })
    expect(keyFromEvent({ name: "q" })).toEqual({ refused: "A letter or number alone would stop you typing it. Hold ctrl or alt with it." })
    expect(keyFromEvent({ name: "q", shift: true })).toEqual({ refused: "A letter or number alone would stop you typing it. Hold ctrl or alt with it." })
  })
})

describe("your keys file", () => {
  test("the terminal's own commands by its own names; Golaam's own keys apart; back to Golaam's takes yours out", () => {
    setKey(file, { kind: "terminal", name: "session_new" }, "ctrl+n")
    setKey(file, { kind: "golaam", name: "golaam.history.search" }, "ctrl+h")
    expect(readKeys(file)).toEqual({ keybinds: { session_new: "ctrl+n" }, golaam: { "golaam.history.search": "ctrl+h" } })
    expect(golaamKey("golaam.history.search", "ctrl+r", file)).toBe("ctrl+h")
    expect(golaamKey("golaam.mode.cycle", "shift+tab", file)).toBe("shift+tab")
    setKey(file, { kind: "terminal", name: "session_new" }, undefined)
    expect(readKeys(file)).toEqual({ keybinds: {}, golaam: { "golaam.history.search": "ctrl+h" } })
  })
  test("no file, or one that cannot be read: Golaam's keys", () => {
    expect(golaamKey("golaam.mode.cycle", "shift+tab", path.join(home, "nothing.json"))).toBe("shift+tab")
  })
})

describe("the list, in order", () => {
  test("yours first, then the commands with a key, then the rest; the ones Golaam switched off are not offered", () => {
    const rows = keyRows(
      [
        { name: "agent.cycle", title: "Agent cycle" },
        { name: "app.toggle.animations", title: "Disable animations" },
        { name: "session.new", title: "New session" },
        { name: "golaam.history.search", title: "Search what you sent" },
      ],
      (name) => ({ "session.new": "ctrl+x n", "golaam.history.search": "ctrl+r" })[name] ?? "",
      { "agent.cycle": "agent_cycle", "app.toggle.animations": "app_toggle_animations", "session.new": "session_new" },
      { keybinds: { session_new: "ctrl+n" }, golaam: {} },
      { OPENCODE_SESSION_WORD: "chat" },
    )
    expect(rows.map((r) => [r.title, r.footer])).toEqual([
      ["New chat", "ctrl+n · next start"],
      ["Search what you sent", "ctrl+r"],
      ["Disable animations", "none"],
    ])
  })
})

describe("a command with no title", () => {
  test("takes the terminal's own description of it, never its programmer name", () => {
    const rows = keyRows([{ name: "input.delete.to.line.end" }], () => "ctrl+k", { "input.delete.to.line.end": "input_delete_to_line_end" }, { keybinds: {}, golaam: {} }, {}, { input_delete_to_line_end: "Delete to end of line" })
    expect(rows.map((r) => r.title)).toEqual(["Delete to end of line"])
  })
})

describe("the list", () => {
  test("every command you can change, with its key now; yours marked; Golaam's own keys too", () => {
    const rows = keyRows(
      [
        { name: "session.new", title: "New session" },
        { name: "golaam.history.search", title: "Find something you sent" },
        { name: "golaam.memory", title: "Memory" },
      ],
      (name) => ({ "session.new": "ctrl+x n", "golaam.history.search": "ctrl+h" })[name] ?? "",
      { "session.new": "session_new" },
      { keybinds: {}, golaam: { "golaam.history.search": "ctrl+h" } },
      { OPENCODE_SESSION_WORD: "chat" },
    )
    expect(rows).toEqual([
      { title: "Find something you sent", value: { kind: "golaam", name: "golaam.history.search", command: "golaam.history.search" }, footer: "ctrl+h · next start", mine: true },
      { title: "New chat", value: { kind: "terminal", name: "session_new", command: "session.new" }, footer: "ctrl+x n", mine: false },
    ])
  })
})
