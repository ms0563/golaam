// ─────────────────────────────────────────────────────────────────────────────
// Golaam's modes in the Golaam terminal: how much Golaam asks before it acts.
// ─────────────────────────────────────────────────────────────────────────────
// The SAME five modes as the page's Mode picker (web-ui/public/index.html
// #mode-select; routes/opencode-modes.mjs MODES), with the page's names: the
// terminal only picks one, and Golaam applies it to the chat exactly as for a
// page chat (POST /api/terminal/mode). shift+tab goes round them in the old
// Golaam's order (src/utils/permissions/getNextPermissionMode.ts there):
// Ask each time → Accept edits → Plan only → Bypass permissions, then Never
// ask (the old Golaam left it out of the round; here it is last, so every one
// of the page's modes can be reached). Their colours belong to the skin
// (skins.ts; with a theme that is not Golaam's, that theme's own colours).
// ─────────────────────────────────────────────────────────────────────────────

export const MODES = ["default", "acceptEdits", "plan", "bypassPermissions", "dontAsk"] as const
export type Mode = (typeof MODES)[number]

export type ModeLook = {
  /** The page's name for it. */
  label: string
  /** The old Golaam's sign before the name (none for the default). */
  glyph: string
  /** One line on what it does, for the mode line. */
  hint: string
}

export const LOOK: Record<Mode, ModeLook> = {
  default: { label: "Ask each time", glyph: "", hint: "shift+tab to change" },
  acceptEdits: { label: "Accept edits", glyph: "►►", hint: "still asks before running commands" },
  plan: { label: "Plan only", glyph: "||", hint: "Golaam looks and plans, changes nothing" },
  bypassPermissions: { label: "Bypass permissions", glyph: "►►►", hint: "runs everything; use with care" },
  dontAsk: { label: "Never ask (deny)", glyph: "×", hint: "refuses anything it would ask about" },
}

export const isMode = (value: unknown): value is Mode => MODES.includes(value as Mode)

/** The next mode round shift+tab. */
export function nextMode(mode: Mode): Mode {
  return MODES[(MODES.indexOf(mode) + 1) % MODES.length]
}

/** The engine agent a mode answers with, as the page's (opencode-modes.mjs modeAgent). */
export function modeAgent(mode: Mode): "plan" | "build" {
  return mode === "plan" ? "plan" : "build"
}
