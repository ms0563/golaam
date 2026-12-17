// ─────────────────────────────────────────────────────────────────────────────
// The Golaam terminal's opening (board "the Golaam terminal look", 1I): the
// name গোলাম drawn big in gold blocks, the line under it, and the chat to
// carry on. Only the drawing and the words live here, with no UI, so they can
// be tested; golaam-terminal.tsx puts them on the screen.
// ─────────────────────────────────────────────────────────────────────────────
// The name comes from name-art.json (made by make-name-art.ps1 from Windows'
// Bengali font): one string per row of "pixels", a digit per pixel, 0 empty to
// 9 full ink. A terminal cell holds two pixels, one over the other: "▀" in the
// top pixel's colour on the bottom pixel's colour. The gold runs from light at
// the top to deep at the bottom and is made from the theme's primary colour,
// so another colour skin recolours the name too.
// ─────────────────────────────────────────────────────────────────────────────
import art from "./name-art.json"

export type Rgb = readonly [number, number, number]
/** A stretch of one row with one look; no fg = nothing drawn there. */
export type Run = { text: string; fg?: string; bg?: string }

const WHITE: Rgb = [255, 255, 255]
const BLACK: Rgb = [0, 0, 0]
const mix = (a: Rgb, b: Rgb, t: number): Rgb => [0, 1, 2].map((i) => a[i] + (b[i] - a[i]) * t) as unknown as Rgb
const hex = (c: Rgb) => "#" + c.map((v) => Math.round(v).toString(16).padStart(2, "0")).join("")

/** The name for a window `width` cells wide: big, middle (an 80-column window), small, or none (plain text then). */
export function pickArt(width: number): readonly string[] | undefined {
  if (width >= art.wide[0].length + 4) return art.wide
  if (width >= art.medium[0].length + 4) return art.medium
  if (width >= art.small[0].length + 4) return art.small
  return undefined
}

/**
 * The gold at height t (0 top, 1 bottom), from the theme's primary colour: light at the
 * top to deep at the bottom. On a light skin it is ink on paper instead: the colour
 * itself at the top to deeper below, never lighter than the colour.
 */
export function gold(primary: Rgb, t: number, light = false): Rgb {
  const stops: [number, Rgb][] = light
    ? [
        [0, primary],
        [0.35, mix(primary, BLACK, 0.12)],
        [0.7, mix(primary, BLACK, 0.25)],
        [1, mix(primary, BLACK, 0.45)],
      ]
    : [
        [0, mix(primary, WHITE, 0.6)],
        [0.35, mix(primary, WHITE, 0.3)],
        [0.7, primary],
        [1, mix(primary, BLACK, 0.55)],
      ]
  t = Math.max(0, Math.min(1, t))
  for (let i = 1; i < stops.length; i++) {
    const [at, to] = stops[i]
    if (t > at) continue
    const [from, c] = stops[i - 1]
    return mix(c, to, (t - from) / (at - from))
  }
  return stops[stops.length - 1][1]
}

/** One pixel's colour, or undefined when it is (nearly) empty. Faint ink fades into the background. */
function pixel(rows: readonly string[], x: number, y: number, primary: Rgb, background: Rgb): string | undefined {
  const ink = Number(rows[y]?.[x] ?? 0) / 9
  if (ink < 0.2) return undefined
  const light = (background[0] + background[1] + background[2]) / 765 > 0.5
  return hex(mix(background, gold(primary, 0.05 + (0.8 * y) / rows.length, light), Math.min(1, ink * 1.3)))
}

/** The name as rows of runs: two pixel rows per cell row. */
export function drawName(rows: readonly string[], primary: Rgb, background: Rgb): Run[][] {
  const width = rows[0]?.length ?? 0
  const out: Run[][] = []
  for (let y = 0; y < rows.length; y += 2) {
    const line: Run[] = []
    for (let x = 0; x < width; x++) {
      const top = pixel(rows, x, y, primary, background)
      const bottom = pixel(rows, x, y + 1, primary, background)
      const cell: Run = top
        ? { text: "▀", fg: top, ...(bottom ? { bg: bottom } : {}) }
        : bottom
          ? { text: "▄", fg: bottom }
          : { text: " " }
      const last = line[line.length - 1]
      if (last && last.fg === cell.fg && last.bg === cell.bg) last.text += cell.text
      else line.push(cell)
    }
    out.push(line)
  }
  return out
}

export const TAGLINE = "YOUR OWN HELPER · ON YOUR COMPUTER · ANY MODEL"

/** Under the keys: Golaam remembers across your chats, and how to have one it keeps nothing of (board "The chat places", C2a). */
export const MEMORY_LINE = "Remembers you across your chats · /offrecord keeps nothing"

/** The line under the name, spaced out like the board when it fits in `width` cells. */
export function tagline(width: number): string {
  const spaced = TAGLINE.split(" ")
    .map((word) => word.split("").join(" "))
    .join("   ")
  return spaced.length + 2 <= width ? spaced : TAGLINE
}

/** A chat's title as plain words: titles can carry markdown (**A title**). */
export function plainTitle(title: string | undefined): string {
  return (title ?? "")
    .replace(/[*_`#]+/g, "")
    .replace(/\s+/g, " ")
    .trim()
}

/** Shortens a title to `max` cells, ending in "…". */
export function clip(text: string, max: number): string {
  const chars = [...text]
  return chars.length <= max ? text : chars.slice(0, Math.max(0, max - 1)).join("") + "…"
}
