// ─────────────────────────────────────────────────────────────────────────────
// How a saved document looks (board "Save as PDF, Word or Markdown")
// ─────────────────────────────────────────────────────────────────────────────
// Three built in; the person's own come through /add-template (L1a). The same
// look serves the PDF (LaTeX) and the Word file. The page is A4, the
// international size, whatever the country: nothing is decided by place.
// ─────────────────────────────────────────────────────────────────────────────

export type Look = {
  id: string
  name: string
  /** Serif for print, sans-serif for the screen. */
  family: 'serif' | 'sans'
  /** Point size of the text. */
  size: 11 | 12
  /** A contents list after the title. */
  contents: boolean
  /** A page of its own for the title. */
  titlePage: boolean
  /** Line spacing: 1, or 1.5 for a thesis. */
  spacing: 1 | 1.5
  /** Each main section starts a new page. */
  newPageEachSection: boolean
  /** One of the person's own (templates.ts): its folder, LaTeX engine, and its LaTeX and/or Word template. */
  own?: { dir: string; engine: string; tex?: string; docx?: string }
}

export const LOOKS: Look[] = [
  { id: 'academic', name: 'Academic paper', family: 'serif', size: 11, contents: false, titlePage: false, spacing: 1, newPageEachSection: false },
  { id: 'clean', name: 'Clean report', family: 'sans', size: 11, contents: true, titlePage: false, spacing: 1, newPageEachSection: false },
  { id: 'thesis', name: 'Thesis, with a title page', family: 'serif', size: 12, contents: true, titlePage: true, spacing: 1.5, newPageEachSection: true },
]

export const lookOf = (id: string | undefined): Look => LOOKS.find(l => l.id === id) ?? LOOKS[0]!

/**
 * The fonts a PDF is set in, by the computer's system: a text, a sans-serif
 * and a code font, then fonts that between them hold the world's scripts, so
 * a character the text font lacks is taken from one that has it. Never by
 * language: every script is covered at once (measured 2026-10-15 on Windows:
 * English, Bengali, Chinese and Greek on one page).
 */
export type Fonts = { main: string; sans: string; mono: string; fallback: string[] }
export function fontsFor(platform: string = process.platform): Fonts {
  if (platform === 'win32') {
    return {
      main: 'Times New Roman',
      sans: 'Arial',
      mono: 'Consolas',
      fallback: ['Nirmala UI', 'Microsoft YaHei', 'Yu Gothic', 'Malgun Gothic', 'Leelawadee UI', 'Ebrima', 'Gadugi', 'Segoe UI Historic', 'Segoe UI Symbol', 'Arial'],
    }
  }
  if (platform === 'darwin') {
    return { main: 'Times New Roman', sans: 'Helvetica', mono: 'Menlo', fallback: ['Kohinoor Bangla', 'PingFang SC', 'Hiragino Sans', 'Apple SD Gothic Neo', 'Thonburi', 'Arial Unicode MS'] }
  }
  return { main: 'DejaVu Serif', sans: 'DejaVu Sans', mono: 'DejaVu Sans Mono', fallback: ['Noto Sans Bengali', 'Noto Sans CJK SC', 'Noto Sans Devanagari', 'Noto Sans Arabic', 'Noto Sans Symbols'] }
}

/** Headings whose paragraphs are references (Golaam's own reports write these): set with a hanging indent. */
export const REFERENCE_HEADINGS = /^(references|sources|bibliography)$/i
