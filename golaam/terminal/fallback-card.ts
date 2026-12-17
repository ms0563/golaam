// ─────────────────────────────────────────────────────────────────────────────
// The fallback card's rows in the Next terminal (board "Fallback, compared",
// OK'd 2026-10-08: A2, B2), from what Golaam's server answered
// (routes/fallback.mjs createTerminalFallback): the old Golaam's card, the same
// rows as the Next page's, numbered. Nothing is switched until you choose.
// ─────────────────────────────────────────────────────────────────────────────
// @ts-ignore the page's module is plain JavaScript for the browser
import { shortWhen } from "../web-ui/public/sections/scheduled.mjs"

export type Choice = { provider: string; label: string; model: string | null; disabled?: string }
export type FallbackCardInfo = {
  failedLabel: string
  cause: string
  currentProviderName: string
  models?: string[]
  providers?: Choice[]
  claude?: Choice | null
  local?: Choice | null
  retryAt?: number | null
}
export type CardRow =
  | { kind: "switch"; provider: string; model: string; label: string; note?: string; greyed?: false }
  | { kind: "greyed"; label: string; note: string; greyed: true }
  | { kind: "model" | "add" | "retry" | "cancel"; label: string; note?: string; greyed?: false }

/** The others, Claude and Local (greyed when not ready), another model, add a provider or key, retry, cancel. */
export function cardChoices(card: FallbackCardInfo, now = Date.now()): CardRow[] {
  const name = card.currentProviderName || "it"
  const own = (c: Choice | null | undefined): CardRow[] => {
    if (!c) return []
    const label = c.model ? `${c.label} · ${c.model}` : c.label
    if (c.disabled || !c.model) return [{ kind: "greyed", label, note: c.provider === "claude-plan" ? `${c.disabled ?? "not ready"}: /accounts` : (c.disabled ?? "not ready"), greyed: true }]
    return [{ kind: "switch", provider: c.provider, model: c.model, label }]
  }
  const count = card.models?.length ?? 0
  return [
    ...(card.providers ?? []).filter((p) => p.model).map((p) => ({ kind: "switch" as const, provider: p.provider, model: p.model!, label: `${p.label} · ${p.model}` })),
    ...own(card.claude),
    ...own(card.local),
    { kind: "model", label: `Use a different model on ${name}…`, note: count ? `${count} available, or type one` : "type one" },
    { kind: "add", label: "Add a provider or key…", note: "your message waits" },
    { kind: "retry", label: `Retry on ${name}`, note: card.retryAt ? `ready at ${shortWhen(card.retryAt, now)}` : "same model" },
    { kind: "cancel", label: "Cancel", note: "answer nothing" },
  ]
}

/**
 * One card per chat at a time: the engine reports some failures twice (a model
 * it doesn't know: measured live), and a second card would close the first,
 * which counts as Cancel and drops the waiting message.
 */
export function oneCardPerChat() {
  const open = new Set<string>()
  return {
    claim: (sessionID: string) => (open.has(sessionID) ? false : (open.add(sessionID), true)),
    release: (sessionID: string) => void open.delete(sessionID),
  }
}

/** The old card's words under the choices. */
export function cardNotes() {
  return [
    "Switching mid-task hands the new model a conversation it didn't write. For work that must stay exact, finish on this provider or restart the task.",
    "Your pick becomes your model from now on. Fallbacks (/settings) are used only where nobody can be asked: the phone, background tasks, bots.",
  ]
}
