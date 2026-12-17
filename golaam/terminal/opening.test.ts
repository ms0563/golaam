import { describe, expect, test } from "bun:test"
import art from "./name-art.json"
import { clip, drawName, gold, MEMORY_LINE, pickArt, plainTitle, tagline, TAGLINE, type Rgb } from "./opening"

const GOLD: Rgb = [0xca, 0xa2, 0x4a]
const BG: Rgb = [0x0e, 0x0f, 0x12]
const width = (runs: { text: string }[]) => runs.reduce((n, r) => n + [...r.text].length, 0)

describe("the name's drawing (name-art.json)", () => {
  test("every row of both sizes is digits only and the same length", () => {
    for (const rows of [art.wide, art.medium, art.small]) {
      expect(rows.length).toBeGreaterThan(4)
      for (const row of rows) {
        expect(row).toMatch(/^[0-9]+$/)
        expect(row.length).toBe(rows[0].length)
      }
    }
    expect(art.wide[0].length).toBe(96)
    expect(art.medium[0].length).toBe(72)
    expect(art.small[0].length).toBe(40)
  })
})

describe("pickArt", () => {
  test("big in a wide window, middle at 80 columns, small in a narrow one, none in a very narrow one", () => {
    expect(pickArt(140)).toBe(art.wide)
    expect(pickArt(100)).toBe(art.wide)
    expect(pickArt(99)).toBe(art.medium)
    expect(pickArt(80)).toBe(art.medium)
    expect(pickArt(76)).toBe(art.medium)
    expect(pickArt(75)).toBe(art.small)
    expect(pickArt(44)).toBe(art.small)
    expect(pickArt(43)).toBeUndefined()
  })
})

describe("drawName", () => {
  test("two pixels per cell: top and bottom, top only, bottom only, neither", () => {
    const [row] = drawName(["9900", "9090"], GOLD, BG)
    expect(row.map((r) => r.text).join("")).toBe("▀▀▄ ")
    expect(row[0].bg).toBeDefined() // top and bottom: the bottom pixel is the background
    expect(row[1].bg).toBeUndefined() // top only: nothing behind it
    expect(row[3].fg).toBeUndefined() // neither: nothing drawn
  })

  test("an odd last row has only top pixels", () => {
    const rows = drawName(["9", "9", "9"], GOLD, BG)
    expect(rows.length).toBe(2)
    expect(rows[1]).toEqual([{ text: "▀", fg: rows[1][0].fg }])
  })

  test("faint ink is left out; neighbours with one look join into one run", () => {
    const [row] = drawName(["1999"], GOLD, BG)
    expect(row.map((r) => r.text)).toEqual([" ", "▀▀▀"])
  })

  test("the real name fills its width on every row, half as many rows as pixels", () => {
    const rows = drawName(art.wide, GOLD, BG)
    expect(rows.length).toBe(Math.ceil(art.wide.length / 2))
    for (const row of rows) expect(width(row)).toBe(96)
    expect(rows.flat().some((r) => r.fg)).toBe(true)
  })

  test("the colours come from the theme, so another skin recolours the name", () => {
    const a = drawName(["9", "9"], GOLD, BG)[0][0]
    const b = drawName(["9", "9"], [0x6f, 0x9f, 0xd8], BG)[0][0]
    expect(a.fg).not.toBe(b.fg)
  })
})

describe("gold", () => {
  test("light at the top, the theme's own colour lower down, deep at the bottom", () => {
    const sum = (c: Rgb) => c[0] + c[1] + c[2]
    expect(gold(GOLD, 0.7).map(Math.round)).toEqual([...GOLD])
    expect(sum(gold(GOLD, 0))).toBeGreaterThan(sum(GOLD))
    expect(sum(gold(GOLD, 1))).toBeLessThan(sum(GOLD))
  })
})

describe("the words", () => {
  test("the line under the name is spaced out when it fits, plain when not", () => {
    expect(tagline(140)).toStartWith("Y O U R   O W N")
    expect(tagline(140).replace(/ {3}/g, "_").replace(/ /g, "").replace(/_/g, " ")).toBe(TAGLINE)
    expect(tagline(60)).toBe(TAGLINE)
  })

  test("titles lose their markdown", () => {
    expect(plainTitle("**A Friendly Greeting**")).toBe("A Friendly Greeting")
    expect(plainTitle("# Fix   the `test`")).toBe("Fix the test")
    expect(plainTitle(undefined)).toBe("")
  })

  test("long titles are clipped with an ellipsis", () => {
    expect(clip("Fix the failing test", 40)).toBe("Fix the failing test")
    expect(clip("Fix the failing test", 8)).toBe("Fix the…")
    expect([...clip("গোলাম গোলাম গোলাম", 6)].length).toBe(6)
  })
})

describe("on a light skin (Paper, Jamdani)", () => {
  const PAPER: Rgb = [0xf6, 0xf1, 0xe7]
  const DEEP: Rgb = [0xa0, 0x78, 0x18]
  const lum = (hex: string) => (parseInt(hex.slice(1, 3), 16) + parseInt(hex.slice(3, 5), 16) + parseInt(hex.slice(5, 7), 16)) / 765
  test("the name is ink on paper: darker than the paper everywhere, darkest at the bottom", () => {
    const rows = drawName(["9", "9", "9", "9", "9", "9", "9", "9"], DEEP, PAPER)
    const top = rows[0][0].fg!
    const bottom = rows[3][0].bg!
    expect(lum(top)).toBeLessThan(0.6)
    expect(lum(bottom)).toBeLessThan(lum(top))
  })

  test("gold(light) never lightens the colour", () => {
    const sum = (c: Rgb) => c[0] + c[1] + c[2]
    for (const t of [0, 0.35, 0.7, 1]) expect(sum(gold(DEEP, t, true))).toBeLessThanOrEqual(sum(DEEP) + 1)
  })
})

// Board "The chat places" (C2a): the opening says once that Golaam remembers, and how not to.
describe("the memory line", () => {
  test("the words, as drawn", () => {
    expect(MEMORY_LINE).toBe("Remembers you across your chats · /offrecord keeps nothing")
  })
})
