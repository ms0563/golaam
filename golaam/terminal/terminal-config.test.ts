import { afterAll, describe, expect, test } from "bun:test"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { buildTerminalConfig, writeTerminalConfig } from "./terminal-config"

// Board "Batch 3, drawn", D (D1b): your keys win over Golaam's. The terminal starts with one file:
// Golaam's settings, then your keys from <home>/keybindings.json.
const golaam = {
  plugin: ["./golaam-terminal.tsx"],
  plugin_enabled: { "internal:home-tips": false },
  keybinds: { agent_cycle: "none", session_rename: "<leader>w" },
}
const golaamPath = "C:/golaam/terminal/tui.json"

describe("the terminal's settings with your keys", () => {
  test("yours on top of Golaam's; Golaam's plugin found from anywhere", () => {
    const merged = buildTerminalConfig(golaam, golaamPath, { keybinds: { session_rename: "ctrl+t", session_new: "ctrl+n" } })
    expect(merged.keybinds).toEqual({ agent_cycle: "none", session_rename: "ctrl+t", session_new: "ctrl+n" })
    expect(merged.plugin).toEqual([path.resolve("C:/golaam/terminal", "./golaam-terminal.tsx")])
    expect(merged.plugin_enabled).toEqual({ "internal:home-tips": false })
  })
  test("a name the terminal does not know, or a value that is not a key, is left out (it would stop the terminal opening)", () => {
    const merged = buildTerminalConfig(golaam, golaamPath, { keybinds: { not_a_command: "ctrl+q", session_new: 42, session_list: "" } as never })
    expect(merged.keybinds).toEqual(golaam.keybinds)
  })
  test("no file of yours, or one that cannot be read: Golaam's as they are", () => {
    expect(buildTerminalConfig(golaam, golaamPath, undefined).keybinds).toEqual(golaam.keybinds)
  })

  const home = fs.mkdtempSync(path.join(os.tmpdir(), "gn-terminal-config-"))
  afterAll(() => fs.rmSync(home, { recursive: true, force: true }))
  test("written in Golaam's home for the launcher; a broken keys file changes nothing", () => {
    const repoTui = path.join(home, "tui.json")
    fs.writeFileSync(repoTui, JSON.stringify(golaam))
    fs.writeFileSync(path.join(home, "keybindings.json"), "{ not json")
    const file = writeTerminalConfig(home, repoTui)
    expect(file).toBe(path.join(home, "opencode", "config", "golaam-tui.json"))
    expect(JSON.parse(fs.readFileSync(file, "utf8")).keybinds).toEqual(golaam.keybinds)
    fs.writeFileSync(path.join(home, "keybindings.json"), JSON.stringify({ keybinds: { session_new: "ctrl+n" } }))
    expect(JSON.parse(fs.readFileSync(writeTerminalConfig(home, repoTui), "utf8")).keybinds.session_new).toBe("ctrl+n")
  })
})
