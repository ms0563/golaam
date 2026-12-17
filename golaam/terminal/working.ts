// ─────────────────────────────────────────────────────────────────────────────
// The Golaam terminal's working line (board "the Golaam terminal look", 2; picks
// A1 and B3): above the prompt while a reply runs,
//   ● Brewing… · running npm test  (12s · ↓ 1.4k tokens · esc to stop)
// The orb fills and empties (A1, Golaam's own sign, the orb from the page); a
// playful word shimmers in gold, then what is really happening (B3). The idea
// of a playful word, a shimmer, tokens after a few seconds and a word that dims
// when nothing moves is the old Golaam's (its spinner); the words, the orb and
// how they are drawn are Golaam's own. Only the words and frames live here, so
// they can be tested; golaam-terminal.tsx draws the line.
// ─────────────────────────────────────────────────────────────────────────────

/** The orb, filling and emptying: one frame per tick. */
export const ORB_FRAMES = ["·", "•", "○", "●", "○", "•"] as const

/** Golaam's own words for "working on it": a helper's, at a bench or a hearth. */
export const WORDS = [
  "Brewing",
  "Untangling",
  "Polishing",
  "Kneading",
  "Stitching",
  "Sifting",
  "Whittling",
  "Steeping",
  "Mending",
  "Weaving",
  "Sorting",
  "Sweeping",
  "Tidying",
  "Folding",
  "Sharpening",
  "Winnowing",
  "Churning",
  "Threading",
  "Measuring",
  "Sanding",
  "Gilding",
  "Tempering",
  "Lacing",
  "Grinding",
  "Pressing",
  "Mapping",
  "Combing",
  "Fetching",
  "Stoking",
  "Shelling",
] as const

/** A word for one reply, the same for all of it (seeded by when the reply started). */
export function pickWord(seed: number): string {
  return WORDS[Math.abs(Math.floor(seed)) % WORDS.length]
}

export function orbFrame(tick: number): string {
  return ORB_FRAMES[((tick % ORB_FRAMES.length) + ORB_FRAMES.length) % ORB_FRAMES.length]
}

/**
 * The shimmer: a bright spot moving across the word. For each character, how
 * bright it is now: 2 the spot, 1 next to it, 0 the rest.
 */
export function shimmer(word: string, tick: number): number[] {
  const chars = [...word]
  const span = chars.length + 6
  const at = (tick % span) - 3
  return chars.map((_, i) => {
    const d = Math.abs(i - at)
    return d === 0 ? 2 : d === 1 ? 1 : 0
  })
}

/** "1.4k", "830", "12k": a token count as the line shows it. */
export function formatTokens(n: number): string {
  if (n < 1000) return String(Math.max(0, Math.round(n)))
  const k = n / 1000
  return (k < 10 ? k.toFixed(1).replace(/\.0$/, "") : String(Math.round(k))) + "k"
}

/** The parts of one reply, as the engine gives them (only what is read here). */
export type Part = {
  type: string
  text?: string
  tool?: string
  time?: { start?: number; end?: number }
  state?: { status?: string; input?: Record<string, unknown> }
}

const short = (path: unknown) => {
  const text = typeof path === "string" ? path : ""
  return text.split(/[\\/]/).filter(Boolean).pop() ?? text
}
const quoted = (value: unknown, max = 40) => {
  const text = typeof value === "string" ? value.split("\n")[0]!.trim() : ""
  return text.length > max ? text.slice(0, max - 1) + "…" : text
}

/** What is really happening now, from the reply's last part: "running npm test", "thinking". */
export function activity(parts: readonly Part[]): string | undefined {
  const last = parts.findLast((p) => p.type === "tool" || p.type === "reasoning" || p.type === "text")
  if (!last) return
  if (last.type === "reasoning") return last.time?.end === undefined ? "thinking" : undefined
  if (last.type === "text") return "writing"
  const status = last.state?.status
  if (status !== "running" && status !== "pending") return
  const input = last.state?.input ?? {}
  switch (last.tool) {
    case "bash":
    case "shell":
      return `running ${quoted(input.command)}`
    case "read":
      return `reading ${short(input.filePath)}`
    case "write":
      return `writing ${short(input.filePath)}`
    case "edit":
    case "apply_patch":
      return `editing ${short(input.filePath) || "files"}`
    case "glob":
      return "finding files"
    case "grep":
      return `searching "${quoted(input.pattern, 24)}"`
    case "webfetch":
      return "reading the web"
    case "websearch":
      return `searching the web`
    case "task":
      return "handing work to a helper"
    case "todowrite":
      return "updating the to-do list"
    default:
      return `using ${last.tool}`
  }
}

/** About how many tokens the reply has written so far (its text and thinking, four characters a token). */
export function estimateTokens(parts: readonly Part[]): number {
  const chars = parts.reduce((n, p) => n + (p.type === "text" || p.type === "reasoning" ? (p.text ?? "").length : 0), 0)
  return Math.round(chars / 4)
}

/** Tokens show only after the reply has run this long, as in the old Golaam. */
export const TOKENS_AFTER_MS = 3000
/** With nothing new for this long, the word dims (the old Golaam's "stalled"). */
export const STALLED_AFTER_MS = 10_000

/** The part of the line in brackets: seconds, tokens (after a moment), how to stop. */
export function tail(input: { elapsedMs: number; tokens: number; interrupt: number }): string {
  const bits = [`${Math.floor(input.elapsedMs / 1000)}s`]
  if (input.elapsedMs >= TOKENS_AFTER_MS && input.tokens > 0) bits.push(`↓ ${formatTokens(input.tokens)} tokens`)
  bits.push(input.interrupt > 0 ? "esc again to stop" : "esc to stop")
  return `(${bits.join(" · ")})`
}
