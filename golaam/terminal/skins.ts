// ─────────────────────────────────────────────────────────────────────────────
// Golaam's skins (board "the Golaam terminal look", 5; the user kept seven):
// each a whole palette, with Golaam's own colours for its five modes. The
// terminal's theme files (skins/*.json) are made from this table by
// make-skins.ts, and skins.test.ts checks they still match it. A skin keeps its
// colours whether the terminal says light or dark: you pick Paper or Jamdani
// for a bright room.
// ─────────────────────────────────────────────────────────────────────────────
import type { Mode } from "./modes"

export type Palette = {
  background: string
  panel: string
  element: string
  text: string
  muted: string
  primary: string
  /** A brighter (on light skins: deeper) primary, for highlights. */
  bright: string
  secondary: string
  accent: string
  green: string
  red: string
  orange: string
  cyan: string
  yellow: string
}

export type Skin = {
  /** The theme's name in the terminal (its file name). */
  id: string
  /** What the list calls it. */
  title: string
  light: boolean
  palette: Palette
  /** Golaam's five mode colours: Ask each time, Accept edits, Plan only, Bypass, Never ask. */
  modes: Record<Mode, string>
}

const modes = (m: [string, string, string, string, string]): Record<Mode, string> => ({
  default: m[0],
  acceptEdits: m[1],
  plan: m[2],
  bypassPermissions: m[3],
  dontAsk: m[4],
})

export const SKINS: readonly Skin[] = [
  {
    id: "golaam",
    title: "Gold",
    light: false,
    palette: { background: "#0e0f12", panel: "#16181d", element: "#1d2027", text: "#e8e6e1", muted: "#8a867d", primary: "#caa24a", bright: "#e0bd6a", secondary: "#5c9cf5", accent: "#c97a3a", green: "#7fd88f", red: "#e06c75", orange: "#f5a742", cyan: "#56b6c2", yellow: "#e5c07b" },
    modes: modes(["#caa24a", "#b48ad8", "#6f9fd8", "#e06c75", "#8f8a80"]),
  },
  {
    id: "golaam-night",
    title: "Night",
    light: false,
    palette: { background: "#0b1020", panel: "#131b31", element: "#1a2440", text: "#dfe6f5", muted: "#7f8aa6", primary: "#9db4ff", bright: "#c4d2ff", secondary: "#6fd3e8", accent: "#c3a6ff", green: "#7fd6b0", red: "#ff7a8a", orange: "#ffb070", cyan: "#6fd3e8", yellow: "#f2d48a" },
    modes: modes(["#9db4ff", "#c3a6ff", "#6fd3e8", "#ff7a8a", "#7f8aa6"]),
  },
  {
    id: "golaam-monsoon",
    title: "Monsoon",
    light: false,
    palette: { background: "#0d1614", panel: "#14211e", element: "#1b2b27", text: "#dde9e4", muted: "#7c938b", primary: "#5fc6a4", bright: "#8ee0c3", secondary: "#7fb7d8", accent: "#c7b46a", green: "#9ad66b", red: "#e57a6e", orange: "#e8a65c", cyan: "#7fb7d8", yellow: "#d9cf7a" },
    modes: modes(["#5fc6a4", "#b59be0", "#7fb7d8", "#e57a6e", "#7c938b"]),
  },
  {
    id: "golaam-terracotta",
    title: "Terracotta",
    light: false,
    palette: { background: "#17110e", panel: "#22180f", element: "#2c2016", text: "#f0e3d6", muted: "#9a8574", primary: "#d9774a", bright: "#eba07a", secondary: "#79a7d6", accent: "#e3b25b", green: "#a3c46c", red: "#e0605b", orange: "#e8955a", cyan: "#7bbcb8", yellow: "#e3b25b" },
    modes: modes(["#d9774a", "#c79bd6", "#79a7d6", "#e0605b", "#9a8574"]),
  },
  {
    id: "golaam-indigo",
    title: "Indigo",
    light: false,
    palette: { background: "#0f0e1f", panel: "#18162f", element: "#211e3e", text: "#e4e2f5", muted: "#8783a8", primary: "#8c7cf0", bright: "#b4a9ff", secondary: "#6fb6e8", accent: "#e0a85a", green: "#7fd0a0", red: "#f0707e", orange: "#e0a85a", cyan: "#6fb6e8", yellow: "#e8cf7a" },
    modes: modes(["#8c7cf0", "#e0a85a", "#6fb6e8", "#f0707e", "#8783a8"]),
  },
  {
    id: "golaam-paper",
    title: "Paper",
    light: true,
    palette: { background: "#f6f1e7", panel: "#ebe3d3", element: "#e2d8c4", text: "#2b2722", muted: "#7a7266", primary: "#a07818", bright: "#7d5c0c", secondary: "#2f6db5", accent: "#b4532a", green: "#3f8f4f", red: "#b8323c", orange: "#b86a1c", cyan: "#2a7f8a", yellow: "#8a6d10" },
    modes: modes(["#a07818", "#7c4fb0", "#2f6db5", "#b8323c", "#8a8276"]),
  },
  {
    id: "golaam-jamdani",
    title: "Jamdani",
    light: true,
    palette: { background: "#fbf8f2", panel: "#efe9dd", element: "#e5ddce", text: "#2a2a33", muted: "#7d7a85", primary: "#2f6f8f", bright: "#1f5370", secondary: "#2f8f86", accent: "#c0567a", green: "#3e8a5c", red: "#b83e4a", orange: "#b56a2a", cyan: "#2f8f86", yellow: "#8a7420" },
    modes: modes(["#2f6f8f", "#c0567a", "#2f8f86", "#b83e4a", "#8a8790"]),
  },
]

export const skinOf = (themeName: string | undefined) => SKINS.find((s) => s.id === themeName)

const hex = (c: number[]) => "#" + c.map((v) => Math.round(v).toString(16).padStart(2, "0")).join("")
const rgb = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16))
/** A colour between two (0 = a, 1 = b). */
export const mix = (a: string, b: string, t: number) => hex(rgb(a).map((v, i) => v + (rgb(b)[i] - v) * t))

/** Every colour role the terminal's theme has, from a palette. */
export function themeColours(p: Palette): Record<string, string> {
  const line = (t: number) => mix(p.background, p.text, t)
  return {
    primary: p.primary,
    secondary: p.secondary,
    accent: p.accent,
    error: p.red,
    warning: p.orange,
    success: p.green,
    info: p.cyan,
    text: p.text,
    textMuted: p.muted,
    background: p.background,
    backgroundPanel: p.panel,
    backgroundElement: p.element,
    border: line(0.28),
    borderActive: line(0.42),
    borderSubtle: line(0.16),
    diffAdded: p.green,
    diffRemoved: p.red,
    diffContext: p.muted,
    diffHunkHeader: p.muted,
    diffHighlightAdded: p.green,
    diffHighlightRemoved: p.red,
    diffAddedBg: mix(p.background, p.green, 0.16),
    diffRemovedBg: mix(p.background, p.red, 0.16),
    diffContextBg: p.panel,
    diffLineNumber: p.muted,
    diffAddedLineNumberBg: mix(p.background, p.green, 0.1),
    diffRemovedLineNumberBg: mix(p.background, p.red, 0.1),
    markdownText: p.text,
    markdownHeading: p.accent,
    markdownLink: p.primary,
    markdownLinkText: p.cyan,
    markdownCode: p.green,
    markdownBlockQuote: p.yellow,
    markdownEmph: p.yellow,
    markdownStrong: p.orange,
    markdownHorizontalRule: p.muted,
    markdownListItem: p.primary,
    markdownListEnumeration: p.cyan,
    markdownImage: p.primary,
    markdownImageText: p.cyan,
    markdownCodeBlock: p.text,
    syntaxComment: p.muted,
    syntaxKeyword: p.accent,
    syntaxFunction: p.primary,
    syntaxVariable: p.red,
    syntaxString: p.green,
    syntaxNumber: p.orange,
    syntaxType: p.yellow,
    syntaxOperator: p.cyan,
    syntaxPunctuation: p.text,
  }
}

/** A skin as the terminal's theme file: the same colours whether the terminal says light or dark. */
export function themeFile(skin: Skin) {
  const colours = themeColours(skin.palette)
  return {
    $schema: "https://opencode.ai/theme.json",
    theme: Object.fromEntries(Object.entries(colours).map(([key, value]) => [key, { dark: value, light: value }])),
  }
}

/** Golaam's skins first in the terminal's theme list, then "Follow my terminal" (OPENCODE_THEME_LIST). */
export function themeList(): string {
  return [...SKINS.map((skin) => `${skin.id}=${skin.title}`), "system=Follow my terminal"].join(",")
}

/** A mode's colour in this skin; undefined for a theme that is not Golaam's (then the theme's own colours). */
export function skinModeColour(themeName: string | undefined, mode: Mode): string | undefined {
  return skinOf(themeName)?.modes[mode]
}
