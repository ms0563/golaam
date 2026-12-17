// The Next terminal reads the page's own section files (one road for the words both screens show). Found live
// (board "One look, one road"): one of them, loaded through found.mjs, set up the page's listeners on
// window, which OpenTUI sets to {} (only requestAnimationFrame): it threw on load, and Golaam's whole terminal
// plugin went with it (no /applications). Every page file the terminal imports must load with that window.
import { describe, expect, test } from "bun:test"
import { readFileSync } from "node:fs"

const sources = ["golaam-terminal.tsx", "applications-door.ts"].map((f) => readFileSync(new URL(`./${f}`, import.meta.url), "utf8"))
const pageFiles = [...new Set(sources.flatMap((s) => [...s.matchAll(/from "(\.\.\/web-ui\/public\/[^"]+\.mjs)"/g)].map((m) => m[1]!)))]

describe("the page files the Next terminal reads", () => {
  test("there are some (the import lines are read)", () => {
    expect(pageFiles.length).toBeGreaterThan(10)
    expect(pageFiles).toContain("../web-ui/public/sections/found.mjs")
  })

  test("each loads with OpenTUI's window ({}), nothing thrown", async () => {
    const before = (globalThis as { window?: unknown }).window
    ;(globalThis as { window?: unknown }).window = {}
    const failed: string[] = []
    try {
      for (const file of pageFiles) {
        await import(`${new URL(file, import.meta.url).href}?opentui=${Date.now()}`).catch((e: Error) => failed.push(`${file}: ${e.message}`))
      }
    } finally {
      if (before === undefined) delete (globalThis as { window?: unknown }).window
      else (globalThis as { window?: unknown }).window = before
    }
    expect(failed).toEqual([])
  })
})
