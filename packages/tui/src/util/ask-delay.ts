// golaam: how long an ask (a permission or a question) waits, unanswered, before the
// terminal shows its card or sounds for it: OPENCODE_ASK_DELAY_MS. An app that answers
// some asks itself from the same engine (Golaam answers from the chat's mode within
// a moment) sets it, so those never flash a card or make a sound. Unset or 0: every
// ask is shown at once, as before.
import { createSignal, onCleanup } from "solid-js"

export function askDelay(env: Record<string, string | undefined> = process.env) {
  const ms = Number(env.OPENCODE_ASK_DELAY_MS)
  return Number.isFinite(ms) && ms > 0 ? Math.min(ms, 5000) : 0
}

/**
 * The asks old enough to show. `seen` keeps when each was first seen (answered
 * ones are forgotten); `nextDue` is when the next hidden one becomes due.
 */
export function visibleAsks<T extends { id: string }>(
  items: readonly T[],
  seen: Map<string, number>,
  now: number,
  delay: number,
): { visible: T[]; nextDue?: number } {
  if (delay <= 0) return { visible: [...items] }
  const ids = new Set(items.map((item) => item.id))
  for (const id of [...seen.keys()]) if (!ids.has(id)) seen.delete(id)
  let nextDue: number | undefined
  const visible = items.filter((item) => {
    if (!seen.has(item.id)) seen.set(item.id, now)
    const due = seen.get(item.id)! + delay
    if (due <= now) return true
    nextDue = Math.min(nextDue ?? due, due)
    return false
  })
  return nextDue === undefined ? { visible } : { visible, nextDue }
}

/** For a component: a filter that hides asks until they have waited, and wakes when one is due. */
export function createAskGate(delay = askDelay()) {
  const seen = new Map<string, number>()
  const [tick, setTick] = createSignal(0)
  let timer: ReturnType<typeof setTimeout> | undefined
  onCleanup(() => clearTimeout(timer))
  return <T extends { id: string }>(items: readonly T[]): T[] => {
    if (delay <= 0) return [...items]
    tick()
    const now = Date.now()
    const { visible, nextDue } = visibleAsks(items, seen, now, delay)
    clearTimeout(timer)
    if (nextDue !== undefined) timer = setTimeout(() => setTick((n) => n + 1), Math.max(0, nextDue - now))
    return visible
  }
}
