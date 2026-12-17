import { describe, expect, test } from "bun:test"
import { kindRows, ruleRows, rulesTitle, type OwnRule } from "./permissions-door"

// Board "Batch 3, drawn", C (C1a): /permissions in the Next terminal.
describe("/permissions in the terminal", () => {
  const rules: OwnRule[] = [
    { kind: "bash", pattern: "npm test *", action: "allow", what: "Run", shown: "npm test *" },
    { kind: "edit", pattern: "C:/Windows/*", action: "deny", what: "Edit", shown: "C:/Windows/*" },
  ]
  test("the mode in the title; always first, then never; a row to add one", () => {
    expect(rulesTitle("Ask each time")).toBe("Your rules · mode: Ask each time (shift+tab)")
    const rows = ruleRows(rules)
    expect(rows.map((r) => [r.category, r.title, r.description])).toEqual([
      ["Always allow", "Run", "npm test *"],
      ["Never", "Edit", "C:/Windows/*"],
      ["Add one", "+ a rule…", "always allow or never, on top of the mode"],
    ])
    expect(ruleRows([]).map((r) => r.title)).toEqual(["+ a rule…"])
  })
  test("the kinds you can add, with what to type", () => {
    expect(kindRows().map((r) => [r.value, r.title, r.description])).toEqual([
      ["bash", "Run a command", "like npm test"],
      ["edit", "Edit files in a folder", "like ~/Documents/notes"],
      ["read", "Read files in a folder", "like ~/Documents"],
      ["webfetch", "Fetch from a website", "like en.wikipedia.org"],
      ["websearch", "Search the web", "like (anything)"],
    ])
  })
})
