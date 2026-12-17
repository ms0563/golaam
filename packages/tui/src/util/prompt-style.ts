// golaam: the prompt's look, OPENCODE_PROMPT_STYLE. "lines": the prompt sits between two
// rules that plugins draw (the prompt_top / prompt_bottom slots; the theme's primary
// colour when none does), with "›" before the text and no box; the agent and model row
// is left out (an app shows them elsewhere) and the row under it, when idle, is the
// prompt_footer slot's; while a reply runs, the prompt_working slot draws above it (OpenCode's
// spinner and "esc interrupt" when no plugin does). The home screen then puts the prompt at the bottom, full width.
// Unset (or anything else): OpenCode's own box, as before.
export function promptStyle(env: Record<string, string | undefined> = process.env): "box" | "lines" {
  return env.OPENCODE_PROMPT_STYLE === "lines" ? "lines" : "box"
}

/** The "lines" prompt's placeholder: "Ask <app> anything…" (OPENCODE_APP_NAME). */
export function linesPlaceholder(appName: string | undefined = process.env.OPENCODE_APP_NAME): string | undefined {
  return appName ? `Ask ${appName} anything…` : undefined
}

/**
 * golaam: the typing line's words when a plugin gives its own (TuiPromptProps.placeholder,
 * e.g. Golaam's "(off the record)"), else the lines style's; never in shell mode (that has
 * its own). Undefined: OpenCode's own placeholder, as before.
 */
export function promptPlaceholder(input: { own?: string; lines: boolean; shell: boolean; appName?: string }): string | undefined {
  if (input.shell) return undefined
  if (input.own?.trim()) return input.own
  return input.lines ? linesPlaceholder(input.appName) : undefined
}

// golaam: the chat's look, OPENCODE_TRANSCRIPT_STYLE. "dots": each step is "● <name> <detail>"
// with what came back on "⎿" lines under it (util/tool-line.ts, routes/session/dots.tsx),
// answers start with "●", your messages with "›", thinking is a dim "✻" line and the to-do
// list is a small box. Unset (or anything else): OpenCode's own look, as before.
export function transcriptStyle(env: Record<string, string | undefined> = process.env): "blocks" | "dots" {
  return env.OPENCODE_TRANSCRIPT_STYLE === "dots" ? "dots" : "blocks"
}
