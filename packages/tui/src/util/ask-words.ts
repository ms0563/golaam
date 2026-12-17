// golaam: the words of the ask card (the Golaam look, OPENCODE_TRANSCRIPT_STYLE=dots):
// "<App> wants to <what>" in its border, what exactly (a command, a path), a dim note
// (the model's own description of a command), and the three numbered answers. The app's
// name comes from OPENCODE_APP_NAME. Only words here; routes/session/ask-card.tsx draws.

export type AskWords = {
  /** Before "<App> wants to ", said first: "For real" (golaam: a browser step for real, board H1). */
  lead?: string
  /** After "<App> wants to ": "run this", "edit src/a.ts". */
  what: string
  /** A command, shown on its own. */
  code?: string
  /** A path, URL or query, shown plainly. */
  detail?: string
  /** A dim line: why, in the model's own words, or what this means. */
  note?: string
  /** Patterns the ask covers (outside folders). */
  patterns?: string[]
  /** Plain lines a tool's own card gives (who an email goes to, its subject). */
  lines?: string[]
}

/**
 * A tool's own card (golaam: Golaam's "send an email"): its words, its lines, a body shown
 * as a command is, and its own three answers: yes, a plain no, no and say why. Never
 * "always": each ask is its own yes. Given in the ask's metadata as askCard.
 */
type ToolCard = { lead?: string; what: string; lines?: string[]; body?: string; answers?: { once?: string; no?: string; tell?: string } }

function toolCard(metadata: Record<string, unknown> | undefined): ToolCard | undefined {
  const card = metadata?.askCard as ToolCard | undefined
  return card && typeof card === "object" && typeof card.what === "string" && card.what ? card : undefined
}

const str = (value: unknown) => (typeof value === "string" ? value : "")

export function askWords(input: {
  permission: string
  data: Record<string, unknown>
  metadata?: Record<string, unknown>
  patterns?: readonly string[]
  path?: (value: string) => string
}): AskWords {
  const path = input.path ?? ((value) => value)
  const data = input.data
  const card = toolCard(input.metadata)
  if (card) {
    const lines = (Array.isArray(card.lines) ? card.lines : []).filter((l) => typeof l === "string")
    return {
      ...(typeof card.lead === "string" && card.lead ? { lead: card.lead } : {}),
      what: card.what,
      ...(lines.length ? { lines } : {}),
      ...(typeof card.body === "string" && card.body ? { code: card.body } : {}),
    }
  }
  switch (input.permission) {
    case "bash":
      return { what: "run this", code: str(data.command), note: str(data.description) || undefined }
    case "edit": {
      const file = str(input.metadata?.filepath) || str(data.filePath)
      return { what: file ? `edit ${path(file)}` : "change a file" }
    }
    case "read":
      return { what: `read ${path(str(data.filePath))}` }
    case "list":
      return { what: `look in ${path(str(data.path))}` }
    case "glob":
      return { what: "find files", detail: `matching "${str(data.pattern)}"` }
    case "grep":
      return { what: "search the files", detail: `for "${str(data.pattern)}"` }
    case "webfetch":
      return { what: "open a web page", detail: str(data.url) }
    case "websearch":
      return { what: "search the web", detail: `for "${str(data.query)}"` }
    case "task":
      return { what: "hand work to a helper", note: str(data.description) || undefined }
    case "external_directory":
      return {
        what: "reach outside this folder",
        patterns: (input.patterns ?? []).filter((p) => typeof p === "string"),
      }
    case "browser": {
      // golaam: Golaam's browser names what it will press and where (metadata.browserAsk, board H1).
      const ask = input.metadata?.browserAsk as { what?: unknown; on?: unknown; step?: unknown } | undefined
      if (!ask || typeof ask.what !== "string" || !ask.what) return { what: "use browser" }
      const note = [str(ask.on) ? `on ${str(ask.on)}` : "", str(ask.step)].filter(Boolean).join(" · ")
      return { what: ask.what, ...(note ? { note } : {}) }
    }
    case "doom_loop":
      return { what: "keep going", note: "It has failed the same way several times in a row." }
    default:
      return { what: `use ${input.permission}` }
  }
}

/**
 * The three answers, in order: once, always (until the app restarts, as the engine keeps it), no.
 * A tool's own card: once, a plain no, no and say why (no "always").
 */
export function askAnswers(input: { permission: string; always: readonly string[]; app: string; metadata?: Record<string, unknown> }): {
  once: string
  always?: string
  no?: string
  reject: string
} {
  const card = toolCard(input.metadata)
  if (card) {
    return {
      once: card.answers?.once || "Yes, this once",
      no: card.answers?.no || "No",
      reject: card.answers?.tell || `No, and tell ${input.app} what to do instead`,
    }
  }
  const shown = input.always.filter((p) => p && p !== "*")
  const list = shown.length > 2 ? `${shown.slice(0, 2).map((p) => `"${p}"`).join(", ")} and ${shown.length - 2} more` : shown.map((p) => `"${p}"`).join(" and ")
  return {
    once: "Yes, this once",
    always: shown.length
      ? `Yes, and don't ask again for ${list} until ${input.app} restarts`
      : `Yes, and don't ask again about ${input.permission} until ${input.app} restarts`,
    reject: `No, and tell ${input.app} what to do instead`,
  }
}

/** The app's name for the words above (OPENCODE_APP_NAME), else this project's. */
export function appName(env: Record<string, string | undefined> = process.env) {
  return env.OPENCODE_APP_NAME || "OpenCode"
}
