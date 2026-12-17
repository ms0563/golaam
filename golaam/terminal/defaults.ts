// ─────────────────────────────────────────────────────────────────────────────
// The Golaam terminal's own starting choices, set once, on the first run, in the
// terminal's own settings store (Golaam's folder): after that the user's own
// choices win and are remembered. Board "the Golaam terminal look", pick E1: the
// side panel starts hidden (the status bar carries the context; the window's
// title carries the chat's name); ctrl+x b shows it, and the terminal remembers.
// ─────────────────────────────────────────────────────────────────────────────

/** Golaam's starting choices: the terminal's setting name and Golaam's value. */
export const FIRST_RUN: ReadonlyArray<readonly [string, unknown]> = [["sidebar", "hide"]]

/** What to set now: only the choices never made yet (a choice the user made stays). */
export function firstRunChoices(current: (key: string) => unknown): Array<readonly [string, unknown]> {
  return FIRST_RUN.filter(([key]) => current(key) === undefined)
}
