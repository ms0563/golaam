import { describe, expect, test } from 'bun:test'
import { reportSummary, slideOutline, spokenText } from './shapes.ts'

// Board "After a research is done" (other shapes): each made from the report
// itself, so it says only what the report says.

const REPORT = `_Literature review · 16 papers · APA_

## Summary

Batteries age mainly through **SEI growth** [1], and faster when hot (Menye et al., 2025).
Fast charging adds lithium plating [2].

## Chemical ageing

- SEI growth eats lithium [1].
- Plating at low temperature [2].
- Electrolyte breaks down.
- Gas forms.
- Binders weaken.
- A sixth point.

## Mechanical ageing

Particles crack under stress. Silicon anodes swell by up to 300%. Cracks open new surface for SEI growth.

## Sources

1. [Menye 2025](https://doi.org/10.1/a)
2. [Lee 2026](https://doi.org/10.1/b)`

describe('the shapes of a report', () => {
  test('its summary: the first section, in plain words', () => {
    expect(reportSummary(REPORT)).toBe('Batteries age mainly through SEI growth [1], and faster when hot (Menye et al., 2025). Fast charging adds lithium plating [2].')
    expect(reportSummary('# T\n\n## Abstract\n\nShort.\n\n## 1 Intro\n\nX.')).toBe('Short.')
  })
  test('spoken: the title, then the summary, without the citation marks a voice would read out', () => {
    expect(spokenText(REPORT, 'How batteries age')).toBe('How batteries age. Batteries age mainly through SEI growth, and faster when hot. Fast charging adds lithium plating.')
  })
  test('slides: a title slide, one a section with at most five points (its list, else its sentences), the sources last', () => {
    const slides = slideOutline(REPORT, 'How batteries age')
    expect(slides[0]).toEqual({ title: 'How batteries age', points: ['Literature review · 16 papers · APA'] })
    expect(slides[1]).toEqual({ title: 'Summary', points: ['Batteries age mainly through SEI growth [1], and faster when hot (Menye et al., 2025).', 'Fast charging adds lithium plating [2].'] })
    expect(slides[2]!.points).toEqual(['SEI growth eats lithium [1].', 'Plating at low temperature [2].', 'Electrolyte breaks down.', 'Gas forms.', 'Binders weaken.'])
    expect(slides[3]).toEqual({ title: 'Mechanical ageing', points: ['Particles crack under stress.', 'Silicon anodes swell by up to 300%.', 'Cracks open new surface for SEI growth.'] })
    expect(slides[4]).toEqual({ title: 'Sources', points: ['Menye 2025', 'Lee 2026'] })
  })
})

// Slides as a PDF (beamer, on the documents road) and as PowerPoint (written by Golaam).
describe('slides', () => {
  const slides = [{ title: 'How batteries age', points: ['Literature review · 16 papers'] }, { title: 'Chemical ageing', points: ['SEI growth eats lithium [1].', '100% & $5 at https://a.example/x_y'] }]
  test('as LaTeX: a widescreen beamer deck, a title slide, a slide a section with its points, every special character as itself', async () => {
    const { slidesLatex } = await import('./slides.ts')
    const tex = slidesLatex(slides, { main: 'Times New Roman', sans: 'Arial', mono: 'Consolas', fallback: ['Nirmala UI'] })
    expect(tex).toContain('\\documentclass[aspectratio=169,t]{beamer}')
    expect(tex).toContain('\\golaamtitle{How batteries age}{How batteries age}{Literature review · 16 papers}')
    expect(tex).toContain('\\golaamkicker{}\n\\begin{frame}{Chemical ageing}\n\\begin{itemize}\n\\item SEI growth eats lithium [1].\n\\item 100\\% \\& \\$5 at \\url{https://a.example/x_y}\n\\end{itemize}\n\\end{frame}')
    expect(tex).toContain('luaotfload.add_fallback("golaam", {"Nirmala UI:mode=harf;"})')
  })
  // Board "Make slides" (S2a, S3a): a look of Golaam's own, the slide's label, numbers, and the speaker notes.
  test('the look: the copper band, the label over the headline, slide numbers; the notes on a handout page', async () => {
    const { slidesLatex } = await import('./slides.ts')
    const tex = slidesLatex([
      { title: 'Chevening', kicker: 'Research', points: ['The round has closed.'] },
      { title: 'This year’s round has closed', kicker: 'Step 1 · the deadline', points: ['Closed 6 October 2026 [5]'], notes: 'Start with the date.' },
    ], { main: 'Times New Roman', sans: 'Arial', mono: 'Consolas', fallback: [] })
    expect(tex).toContain('\\definecolor{golaamcopper}{HTML}{C97A3A}')
    // The deck's own total (one LaTeX pass knows none); the band a plain rule, for the same reason.
    expect(tex).toContain('\\insertframenumber\\,/\\,2}')
    expect(tex).toContain('\\rule{0.32cm}{\\paperheight}')
    expect(tex).toContain('\\documentclass[aspectratio=169,t]{beamer}')
    expect(tex).toContain('\\golaamkicker{Step 1 · the deadline}\n\\begin{frame}{This year’s round has closed}')
    // The handout page is not counted as a slide.
    expect(tex).toContain('\\begin{frame}[allowframebreaks,noframenumbering]{Speaker notes}')
    expect(tex).toContain('{\\color{golaamlabel}\\bfseries 2}\\quad\\textbf{This year’s round has closed}\\par Start with the date.\\par\\smallskip')
    // No notes, no handout page.
    expect(slidesLatex([{ title: 'A', points: ['b'] }, { title: 'C', points: ['d'] }], { main: 'x', sans: 'y', mono: 'z', fallback: [] })).not.toContain('Speaker notes')
  })
  test('PowerPoint in the same look, the notes in its notes', async () => {
    const { makePptx } = await import('./slides.ts')
    const { strFromU8, unzipSync } = await import('fflate')
    const files = unzipSync(makePptx([
      { title: 'Chevening', kicker: 'Research', points: ['The round has closed.'] },
      { title: 'Closed', kicker: 'Step 1 · the deadline', points: ['Closed 6 October 2026 [5]'], notes: 'Start with the date.' },
    ]))
    const two = strFromU8(files['ppt/slides/slide2.xml']!)
    expect(two).toContain('<a:srgbClr val="C97A3A"/>')
    expect(two).toContain('<a:t>Step 1 · the deadline</a:t>')
    expect(two).toContain('<a:t>2 / 2</a:t>')
    expect(strFromU8(files['ppt/slides/_rels/slide2.xml.rels']!)).toContain('notesSlide')
    expect(strFromU8(files['ppt/notesSlides/notesSlide2.xml']!)).toContain('<a:t>Start with the date.</a:t>')
    expect(files['ppt/notesSlides/notesSlide1.xml']).toBeUndefined()
    expect(strFromU8(files['ppt/presentation.xml']!)).toContain('<p:notesMasterIdLst>')
    expect(strFromU8(files['[Content_Types].xml']!)).toContain('/ppt/notesSlides/notesSlide2.xml')
  })
  test('as PowerPoint: a real .pptx, a slide each, the words in it, escaped for XML', async () => {
    const { makePptx } = await import('./slides.ts')
    const { strFromU8, unzipSync } = await import('fflate')
    const files = unzipSync(makePptx(slides))
    expect(Object.keys(files).filter(f => /^ppt\/slides\/slide\d+\.xml$/.test(f)).sort()).toEqual(['ppt/slides/slide1.xml', 'ppt/slides/slide2.xml'])
    for (const part of ['[Content_Types].xml', '_rels/.rels', 'ppt/presentation.xml', 'ppt/_rels/presentation.xml.rels', 'ppt/slideMasters/slideMaster1.xml', 'ppt/slideLayouts/slideLayout1.xml', 'ppt/theme/theme1.xml']) expect(files[part]).toBeDefined()
    const two = strFromU8(files['ppt/slides/slide2.xml']!)
    expect(two).toContain('<a:t>Chemical ageing</a:t>')
    expect(two).toContain('<a:t>100% &amp; $5 at https://a.example/x_y</a:t>')
    expect(strFromU8(files['ppt/presentation.xml']!)).toContain('<p:sldSz cx="12192000" cy="6858000"/>')
    // Golaam's own Office reader reads it back.
    // @ts-ignore Golaam's own reader, plain JavaScript
    const { officeText } = await import('../../../plugins/documents.mjs')
    const back = officeText(makePptx(slides), '.pptx')
    expect(back).toContain('Chemical ageing')
    expect(back).toContain('SEI growth eats lithium [1].')
  })
})
