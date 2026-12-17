// Board "Setup on one road" (2026-12-16, the user's pick C1 A): the Next terminal's Accounts & models opens with
// the setup's four ways, as the page's Settings › Accounts & models opens with its four cards. Each opens the
// setup's own list and comes back to Accounts & models, never on to About you.
import { describe, expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { accountsGroupRows, groupOptions } from "./first-setup-door"
import type { Account, KeyRow } from "./accounts-door"

const account = (id: string, label: string, connected = false, extra: Partial<Account> = {}): Account => ({ id, label, connected, detail: "", provider: id, ...extra })
const key = (id: string, label: string, connected = false): KeyRow => ({ id, label, group: "Chat models", purpose: "", keys: [], connected })
const source = readFileSync(new URL("./golaam-terminal.tsx", import.meta.url), "utf8")

describe("Accounts & models' four ways", () => {
  test("the setup's own rows, words and order, without Continue", () => {
    const accounts = [account("local", "Local models (Ollama)", true, { detail: "2 installed" })]
    const rows = accountsGroupRows(false, accounts, [], 328)
    expect(rows.map((r) => r.title)).toEqual(["Free (recommended)", "I already pay for an AI", "On this computer", "More: 328 providers"])
    expect(rows.map((r) => r.value)).toEqual([
      { kind: "group", group: "free" },
      { kind: "group", group: "pay" },
      { kind: "group", group: "local" },
      { kind: "group", group: "more" },
    ])
    // The same words as the setup's step 1 (one list, first-setup-door.ts groupOptions).
    const step1 = groupOptions(false, accounts, [], 328).filter((o) => o.value.kind !== "continue")
    expect(rows.map((r) => r.description)).toEqual(step1.map((o) => o.description))
  })

  test("its heading names what can answer now, as the page's Connected now", () => {
    expect(accountsGroupRows(false, [], [])[0].category).toBe("Connect an AI")
    const rows = accountsGroupRows(true, [account("copilot", "GitHub Copilot", true)], [key("nvidia", "NVIDIA NIM", true)])
    expect(new Set(rows.map((r) => r.category))).toEqual(new Set(["Connect an AI · connected now: Claude (your plan), GitHub Copilot, NVIDIA NIM"]))
  })

  test("the list puts them first, and a pick opens the setup's list, which comes back to Accounts & models", () => {
    expect(source).toContain("options={[...(openGroup ? accountsGroupRows(claude, accounts, keys, catalogCount) : []), ...accountsOptions(claude, accounts, keys)]}")
    expect(source).toContain('if (value.kind === "group") return openGroup?.(value.group)')
    expect(source).toContain("accountsDoor.setGroups(fromAccounts)")
    // Back (esc) and done go home, never to step 2 (About you), while opened from there.
    expect(source).toContain("const onward = () => (home ? home() : step2())")
    expect(source).toMatch(/home = \(\) => \{\s*home = undefined\s*accountsDoor\.show\(\{ kind: "group", group \}\)/)
    expect(source).toContain('title: titled("Free")')
    // /setup-golaam's own walk is unchanged: step 1 forgets any way home.
    expect(source).toMatch(/async function step1\(current\?: SetupGroup, fresh = true\) \{\s*home = undefined/)
  })
})
