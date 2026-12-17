import { describe, expect, test } from "bun:test"
import fs from "node:fs"
import path from "node:path"
import { MODES } from "./modes"
import { mix, skinModeColour, SKINS, skinOf, themeColours, themeFile, themeList } from "./skins"

// Every role OpenCode's own themes give (its opencode theme: the full set the terminal reads).
const opencodeTheme = JSON.parse(
  fs.readFileSync(path.join(import.meta.dirname, "../../packages/tui/src/theme/assets/opencode.json"), "utf8"),
)

describe("Golaam's skins", () => {
  test("the seven the user kept, Gold first", () => {
    expect(SKINS.map((s) => s.title)).toEqual(["Gold", "Night", "Monsoon", "Terracotta", "Indigo", "Paper", "Jamdani"])
    expect(SKINS[0].id).toBe("golaam")
    expect(new Set(SKINS.map((s) => s.id)).size).toBe(SKINS.length)
  })

  test("each gives every colour role the terminal's themes have", () => {
    const roles = Object.keys(opencodeTheme.theme).filter((k) => !["selectedListItemText", "backgroundMenu"].includes(k)).sort()
    for (const skin of SKINS) expect(Object.keys(themeColours(skin.palette)).sort()).toEqual(roles)
  })

  test("each has a colour for every one of Golaam's modes", () => {
    for (const skin of SKINS) expect(Object.keys(skin.modes).sort()).toEqual([...MODES].sort())
  })

  test("the theme files in skins/ are made from this table (bun golaam/terminal/make-skins.ts)", () => {
    for (const skin of SKINS) {
      const file = path.join(import.meta.dirname, "skins", `${skin.id}.json`)
      expect(JSON.parse(fs.readFileSync(file, "utf8"))).toEqual(themeFile(skin))
    }
    expect(fs.readdirSync(path.join(import.meta.dirname, "skins")).sort()).toEqual([...SKINS.map((s) => `${s.id}.json`), "list.txt"].sort())
    expect(fs.readFileSync(path.join(import.meta.dirname, "skins", "list.txt"), "utf8").trim()).toBe(themeList())
  })

  test("text reads on its background: light skins dark ink, dark skins light", () => {
    const lum = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)).reduce((a, b) => a + b, 0) / 765
    for (const skin of SKINS) {
      const gap = lum(skin.palette.text) - lum(skin.palette.background)
      expect(skin.light ? gap < -0.5 : gap > 0.5).toBe(true)
    }
  })
})

test("skinOf and mix", () => {
  expect(skinOf("golaam-night")?.title).toBe("Night")
  expect(skinOf("dracula")).toBeUndefined()
  expect(mix("#000000", "#ffffff", 0.5)).toBe("#808080")
})

test("the theme list: Golaam's seven by name, then Follow my terminal", () => {
  expect(themeList()).toBe(
    "golaam=Gold,golaam-night=Night,golaam-monsoon=Monsoon,golaam-terracotta=Terracotta,golaam-indigo=Indigo,golaam-paper=Paper,golaam-jamdani=Jamdani,system=Follow my terminal",
  )
})

test("mode colours follow the skin; another theme's come from that theme", () => {
  expect(skinModeColour("golaam-night", "plan")).toBe("#6fd3e8")
  expect(skinModeColour("golaam", "default")).toBe("#caa24a")
  expect(skinModeColour("dracula", "plan")).toBeUndefined()
})
