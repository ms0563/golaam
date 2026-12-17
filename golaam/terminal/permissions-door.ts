// ─────────────────────────────────────────────────────────────────────────────
// /permissions in the Next terminal: your rules on top of the mode
// (board "Batch 3, drawn", C; C1a)
// ─────────────────────────────────────────────────────────────────────────────
// The list the page shows in Settings › Permissions (routes/permissions.mjs):
// "+ a rule…" asks what kind of step, what it covers, always or never; ctrl+d
// takes one off. The mode stays Shift+Tab's. Only the words live here, with no
// UI, so they can be tested; golaam-terminal.tsx draws them. The kinds are the
// page's (sections/permissions.mjs).
// ─────────────────────────────────────────────────────────────────────────────
import { RULE_KINDS } from "../web-ui/public/sections/permissions.mjs"

export type OwnRule = { kind: string; pattern: string; action: "allow" | "deny"; what: string; shown: string }

export const rulesTitle = (mode: string) => `Your rules · mode: ${mode} (shift+tab)`

export function ruleRows(rules: readonly OwnRule[]) {
  const ordered = [...rules.filter((r) => r.action === "allow"), ...rules.filter((r) => r.action === "deny")]
  return [
    ...ordered.map((r) => ({ title: r.what, value: r as OwnRule | "add", description: r.shown, category: r.action === "allow" ? "Always allow" : "Never" })),
    { title: "+ a rule…", value: "add" as const, description: "always allow or never, on top of the mode", category: "Add one" },
  ]
}

export function kindRows() {
  return (RULE_KINDS as string[][]).map(([value, title, example]) => ({ title, value, description: `like ${example}` }))
}
