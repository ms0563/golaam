/**
 * A PDF form: its fields read, and a filled copy made (board "A form by email,
 * filled", 5.2; the user's F1a F2a F3a).
 *
 * The model is the brain: it decides which value goes in which field and asks
 * the user what it does not know. This file holds the guarantees:
 * - the original is never changed: the filled one is a new file beside it,
 *   "(filled)" in its name, never over a file already there;
 * - a signature field is never filled (F2a): the user signs;
 * - only fields the form has, and only a value that fits its field (a box is
 *   ticked or not, a choice is one the form offers, a text no longer than the
 *   field allows); anything else is refused and said;
 * - anything the form would run (its scripts, a launch, a submit) is stripped
 *   from the copy;
 * - a form locked with a password, or an XFA form (made for Adobe's own
 *   reader), is refused, never written half-right;
 * - any language: a value is written with a font of this computer that has
 *   all its letters (fontkit shapes Bengali, Devanagari, Arabic…), never only
 *   Latin letters; none there: said, not left blank;
 * - read back: the copy is opened again and every value checked.
 * A form with no fields (a scan, a printed form) is said (F3a), never written on.
 *
 * pdf-lib (MIT, Andrew Dillon) reads and fills the form; fontkit 2 (MIT,
 * Devon Govett) gives it the fonts. The idea is openmuse's PDF job (MIT); its
 * standard-font-only writing failed on non-Latin names, so the fonts are Golaam's.
 */
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'fs'
import { homedir } from 'os'
import { basename, dirname, extname, join } from 'path'
import {
  PDFArray,
  PDFBool,
  PDFCheckBox,
  PDFDict,
  PDFDocument,
  PDFDropdown,
  PDFName,
  PDFOptionList,
  PDFRadioGroup,
  PDFSignature,
  PDFString,
  PDFHexString,
  PDFTextField,
  StandardFonts,
  type PDFField,
  type PDFFont,
} from 'pdf-lib'
// @ts-ignore fontkit 2 ships no types of its own
import * as fontkit from 'fontkit'

export type FieldKind = 'text' | 'checkbox' | 'radio' | 'choice' | 'signature'
export type FormField = {
  name: string
  kind: FieldKind
  /** The form's own words for it (its tooltip), when it has some. */
  label?: string
  page?: number
  value?: string | boolean
  options?: string[]
  maxLength?: number
  multiline?: boolean
  required?: boolean
  readOnly?: boolean
}
export type FormRead =
  | { ok: true; file: string; pages: number; fields: FormField[] }
  | { ok: false; error: string; noFields?: true; pages?: number }

export type FormValue = { field: string; value: string | boolean; from?: string }
export type FormFilled =
  | {
      ok: true
      file: string
      original: string
      pages: number
      /** Fields a person fills: every field but buttons. */
      total: number
      filled: { field: string; label: string; value: string | boolean; from: string }[]
      left: { field: string; label: string; why: 'signature' | 'not given' }[]
      refused: { field: string; label: string; why: string }[]
      stripped: number
    }
  | { ok: false; error: string; noFields?: true; pages?: number }

/** The largest form Golaam opens. */
const MAX_FORM = 50 * 1024 * 1024

/** Actions a copy never keeps: they run code, open files or programs, or send the form away. */
const RISKY = new Set(['JavaScript', 'Launch', 'SubmitForm', 'ImportData', 'Rendition', 'GoToR', 'GoToE', 'RichMediaExecute'])

// ── Fonts for every script ───────────────────────────────────────────────────

/** Windows' fonts that between them hold the world's scripts (looks.ts fontsFor names them for LaTeX). */
const WINDOWS_FONTS = ['segoeui.ttf', 'arial.ttf', 'Nirmala.ttc', 'msyh.ttc', 'YuGothR.ttc', 'malgun.ttf', 'LeelawUI.ttf', 'ebrima.ttf', 'gadugi.ttf', 'seguihis.ttf', 'seguisym.ttf']
/** Elsewhere, these first when they are there (the families looks.ts names), then any other font found. */
const PREFERRED = /^(DejaVuSans\.ttf|NotoSans-Regular|NotoSans(Bengali|Devanagari|Arabic|Hebrew|Thai|Tamil|Symbols2?)-Regular|NotoSansCJK.*-Regular|Arial Unicode|Helvetica)/i

/** Font files on this computer to write a value with, best first. */
export function fontFiles(platform: string = process.platform, env: NodeJS.ProcessEnv = process.env): string[] {
  if (platform === 'win32') {
    const dir = join(env.WINDIR || env.SystemRoot || 'C:\\Windows', 'Fonts')
    return WINDOWS_FONTS.map(f => join(dir, f)).filter(f => existsSync(f))
  }
  const dirs = platform === 'darwin'
    ? ['/System/Library/Fonts', '/Library/Fonts', join(homedir(), 'Library', 'Fonts')]
    : ['/usr/share/fonts', '/usr/local/share/fonts', join(homedir(), '.local', 'share', 'fonts'), join(homedir(), '.fonts')]
  const found: string[] = []
  const walk = (dir: string, depth: number) => {
    if (depth > 4 || found.length > 400) return
    let names: string[] = []
    try { names = readdirSync(dir) } catch { return }
    for (const name of names) {
      const path = join(dir, name)
      if (/\.(ttf|otf|ttc)$/i.test(name)) found.push(path)
      else if (!name.includes('.')) walk(path, depth + 1)
    }
  }
  for (const dir of dirs) walk(dir, 0)
  return [...found.filter(f => PREFERRED.test(basename(f))), ...found.filter(f => !PREFERRED.test(basename(f)))]
}

type Face = { postscriptName: string; hasGlyphForCodePoint(cp: number): boolean; createSubset(): { encode(): Uint8Array; encodeStream?: unknown } }

/** fontkit as pdf-lib expects it: one face of a collection (.ttc), and the stream pdf-lib reads a subset from. */
function fontkitFor(want: { name: string }) {
  return {
    create(bytes: Uint8Array) {
      let font = (fontkit as unknown as { create(b: Uint8Array): Face & { fonts?: Face[] } }).create(bytes)
      if (font.fonts) font = (font.fonts.find(f => f.postscriptName === want.name) ?? font.fonts[0]) as typeof font
      const make = font.createSubset.bind(font)
      font.createSubset = () => {
        const subset = make()
        // pdf-lib reads a subset as fontkit 1 wrote it: a stream of data, then end.
        subset.encodeStream = () => {
          const on: Record<string, (x?: unknown) => void> = {}
          setTimeout(() => {
            try {
              on.data?.(subset.encode())
              on.end?.()
            } catch (err) {
              on.error?.(err)
            }
          })
          const stream = { on(event: string, fn: (x?: unknown) => void) { on[event] = fn; return stream } }
          return stream
        }
        return subset
      }
      return font
    },
  }
}

/** The faces of a font file (a collection has several); unreadable: none. */
function facesOf(file: string): Face[] {
  try {
    const font = (fontkit as unknown as { create(b: Uint8Array): Face & { fonts?: Face[] } }).create(readFileSync(file))
    return font.fonts ?? [font]
  } catch {
    return []
  }
}

/** Writes values with fonts that have their letters: Helvetica when it can, else a font of this computer. */
function fontPicker(doc: PDFDocument, files: string[]) {
  const want = { name: '' }
  doc.registerFontkit(fontkitFor(want) as unknown as Parameters<PDFDocument['registerFontkit']>[0])
  const faces = new Map<string, Face[]>()
  const embedded = new Map<string, PDFFont>()
  let helvetica: PDFFont | undefined
  let custom = false
  return {
    /** The font for this text, or the letters no font here has. */
    async pick(text: string): Promise<{ font: PDFFont } | { missing: string[] }> {
      helvetica ??= await doc.embedFont(StandardFonts.Helvetica)
      const standard = (words: string) => {
        try {
          helvetica!.widthOfTextAtSize(words.replace(/[\r\n]+/g, ' '), 10)
          return true
        } catch {
          return false
        }
      }
      if (standard(text)) return { font: helvetica }
      const points = [...new Set([...text].map(c => c.codePointAt(0)!).filter(cp => cp > 0x20 && !(cp >= 0x200b && cp <= 0x200f)))]
      for (const file of files) {
        if (!faces.has(file)) faces.set(file, facesOf(file))
        for (const face of faces.get(file)!) {
          if (!points.every(cp => face.hasGlyphForCodePoint(cp))) continue
          const key = `${file}|${face.postscriptName}`
          if (!embedded.has(key)) {
            want.name = face.postscriptName
            embedded.set(key, await doc.embedFont(readFileSync(file), { subset: true }))
          }
          custom = true
          return { font: embedded.get(key)! }
        }
      }
      // The letters no font here has; when each has a font but no one font has them all, every letter not in the standard one.
      const unwritable = points.map(cp => String.fromCodePoint(cp)).filter(c => !standard(c))
      const missing = unwritable.filter(c => !files.some(f => faces.get(f)?.some(face => face.hasGlyphForCodePoint(c.codePointAt(0)!))))
      return { missing: missing.length ? missing : unwritable }
    },
    /** Whether a value needed a font other than the form's standard one. */
    get custom() {
      return custom
    },
  }
}

// ── Reading a form ───────────────────────────────────────────────────────────

const text = (v: unknown) => (v instanceof PDFString || v instanceof PDFHexString ? v.decodeText() : undefined)

function kindOf(field: PDFField): FieldKind | null {
  if (field instanceof PDFSignature) return 'signature'
  if (field instanceof PDFTextField) return 'text'
  if (field instanceof PDFCheckBox) return 'checkbox'
  if (field instanceof PDFRadioGroup) return 'radio'
  if (field instanceof PDFDropdown || field instanceof PDFOptionList) return 'choice'
  return null
}

/** The page a field is on (1-based), and where (top first). */
function placeOf(doc: PDFDocument, field: PDFField): { page?: number; top: number; left: number } {
  const widget = field.acroField.getWidgets()[0]
  if (!widget) return { top: 0, left: 0 }
  const rect = widget.getRectangle()
  const ref = doc.context.getObjectRef(widget.dict)
  const pages = doc.getPages()
  let index = pages.findIndex(p => p.ref === widget.P())
  if (index < 0 && ref) index = pages.findIndex(p => (p.node.Annots()?.asArray() ?? []).some(a => a === ref))
  return { page: index >= 0 ? index + 1 : undefined, top: -rect.y, left: rect.x }
}

function describe(doc: PDFDocument, field: PDFField, kind: FieldKind): FormField & { at: { page: number; top: number; left: number } } {
  const label = text(field.acroField.dict.lookup(PDFName.of('TU')))?.trim()
  const place = placeOf(doc, field)
  const f: FormField = { name: field.getName(), kind, ...(label ? { label } : {}), ...(place.page ? { page: place.page } : {}) }
  if (field.isRequired()) f.required = true
  if (field.isReadOnly()) f.readOnly = true
  if (field instanceof PDFTextField) {
    const value = field.getText()
    if (value) f.value = value
    const max = field.getMaxLength()
    if (max !== undefined) f.maxLength = max
    if (field.isMultiline()) f.multiline = true
  } else if (field instanceof PDFCheckBox) {
    f.value = field.isChecked()
  } else if (field instanceof PDFRadioGroup) {
    f.options = field.getOptions()
    const picked = field.getSelected()
    if (picked) f.value = picked
  } else if (field instanceof PDFDropdown || field instanceof PDFOptionList) {
    f.options = field.getOptions()
    const picked = field.getSelected()
    if (picked.length) f.value = picked.join(', ')
  }
  return { ...f, at: { page: place.page ?? 0, top: place.top, left: place.left } }
}

type Opened = { ok: true; doc: PDFDocument; fields: { field: PDFField; info: FormField }[] } | { ok: false; error: string; noFields?: true; pages?: number }

async function open(file: string): Promise<Opened> {
  const name = basename(file)
  const size = statSync(file, { throwIfNoEntry: false })
  if (!size?.isFile()) return { ok: false, error: `There is no file "${file}".` }
  if (extname(file).toLowerCase() !== '.pdf') return { ok: false, error: `${name} is not a PDF.` }
  if (size.size > MAX_FORM) return { ok: false, error: `${name} is too large for Golaam to fill (${MAX_FORM / (1024 * 1024)} MB at most).` }
  let doc: PDFDocument
  try {
    doc = await PDFDocument.load(readFileSync(file), { updateMetadata: false })
  } catch (err) {
    if ((err as Error)?.name === 'EncryptedPDFError' || /encrypt/i.test(String((err as Error)?.message))) return { ok: false, error: `${name} is locked with a password: Golaam cannot fill it without changing what it is. Fill it in a PDF reader.` }
    return { ok: false, error: `${name} could not be opened as a PDF (${String((err as Error)?.message ?? err).slice(0, 120)}).` }
  }
  // Read from the catalog: pdf-lib's getForm() deletes XFA without a word.
  const acroForm = doc.catalog.lookup(PDFName.of('AcroForm'))
  if (acroForm instanceof PDFDict && acroForm.has(PDFName.of('XFA'))) return { ok: false, error: `${name} is an XFA form (made for Adobe's own reader): Golaam cannot fill it safely. Open it in Adobe Acrobat Reader to fill it.` }
  const fields = doc.getForm().getFields()
    .map(field => ({ field, kind: kindOf(field) }))
    .filter((f): f is { field: PDFField; kind: FieldKind } => f.kind !== null)
    .map(({ field, kind }) => ({ field, info: describe(doc, field, kind) }))
    .sort((a, b) => a.info.at.page - b.info.at.page || a.info.at.top - b.info.at.top || a.info.at.left - b.info.at.left)
    .map(({ field, info: { at: _at, ...info } }) => ({ field, info }))
  if (!fields.length) return { ok: false, noFields: true, pages: doc.getPageCount(), error: `${name} has no fields to fill (${doc.getPageCount()} page${doc.getPageCount() === 1 ? '' : 's'}): perhaps a scan or a printed form. Writing on its pages would land in the wrong places, so Golaam does not.` }
  return { ok: true, doc, fields }
}

/** A form's fields, in the order they are on the page. */
export async function readForm(file: string): Promise<FormRead> {
  const opened = await open(file)
  if (opened.ok === false) return opened
  return { ok: true, file, pages: opened.doc.getPageCount(), fields: opened.fields.map(f => f.info) }
}

// ── Filling a copy ───────────────────────────────────────────────────────────

/** An action that runs code, opens something or sends the form away (or chains to one). */
function risky(action: unknown, depth = 0): boolean {
  if (!(action instanceof PDFDict) || depth > 8) return false
  const kind = action.lookup(PDFName.of('S'))
  if (kind instanceof PDFName && RISKY.has(kind.decodeText())) return true
  const next = action.lookup(PDFName.of('Next'))
  if (next instanceof PDFArray) return next.asArray().some(n => risky(action.context.lookup(n), depth + 1))
  return risky(next, depth + 1)
}

/** Everything the copy would run, taken out; how many were. */
function stripScripts(doc: PDFDocument): number {
  let n = 0
  const AA = PDFName.of('AA')
  const A = PDFName.of('A')
  for (const [, obj] of doc.context.enumerateIndirectObjects()) {
    if (!(obj instanceof PDFDict)) continue
    if (obj.has(AA)) { obj.delete(AA); n++ }
    if (risky(obj.lookup(A))) { obj.delete(A); n++ }
  }
  const catalog = doc.catalog
  if (catalog.has(AA)) { catalog.delete(AA); n++ }
  if (risky(catalog.lookup(PDFName.of('OpenAction')))) { catalog.delete(PDFName.of('OpenAction')); n++ }
  const names = catalog.lookup(PDFName.of('Names'))
  if (names instanceof PDFDict && names.has(PDFName.of('JavaScript'))) { names.delete(PDFName.of('JavaScript')); n++ }
  return n
}

/** "form (filled).pdf" beside the original, never over a file: "form (filled 2).pdf", … */
export function filledPath(original: string): string {
  const dir = dirname(original)
  const base = basename(original, extname(original)).replace(/ \(filled(?: \d+)?\)$/, '')
  for (let n = 1; ; n++) {
    const path = join(dir, `${base} (filled${n > 1 ? ` ${n}` : ''}).pdf`)
    if (!existsSync(path)) return path
  }
}

const shown = (v: string | boolean) => (typeof v === 'boolean' ? (v ? 'ticked' : 'not ticked') : `"${v}"`)

/** Why this value cannot go in this field, or null. */
function misfit(info: FormField, value: string | boolean): string | null {
  if (info.kind === 'signature') return 'a signature field: the user signs it, Golaam never does'
  if (info.readOnly) return 'the form does not let this field be changed'
  if (info.kind === 'checkbox') return typeof value === 'boolean' ? null : 'a box to tick: true or false'
  if (typeof value !== 'string') return `${info.kind === 'text' ? 'a text field' : 'a choice'}: give words, not true or false`
  if (info.kind === 'radio' || info.kind === 'choice') {
    if (info.options?.includes(value)) return null
    return `${shown(value)} is not one of its choices (${(info.options ?? []).map(o => `"${o}"`).join(', ')})`
  }
  if (info.maxLength !== undefined && [...value].length > info.maxLength) return `${shown(value)} is longer than the field allows (${info.maxLength} characters)`
  if (!info.multiline && /[\r\n]/.test(value)) return 'a one-line field: give it on one line'
  return null
}

/**
 * Fills a copy of the form beside it ("(filled)") with the values given, each
 * checked against its field; the original is only read. `fonts` are the font
 * files a value can be written with (tests hand in their own).
 */
export async function fillForm(file: string, values: FormValue[], { fonts = fontFiles() }: { fonts?: string[] } = {}): Promise<FormFilled> {
  const opened = await open(file)
  if (opened.ok === false) return opened
  const { doc, fields } = opened
  const byName = new Map(fields.map(f => [f.info.name, f]))
  // A field's own label (its tooltip); a signature with none is named so on the card, never by its code name ("Sig1").
  const labelOf = (info: FormField) => info.label || (info.kind === 'signature' ? 'Signature' : info.name)
  const picker = fontPicker(doc, fonts)
  const filled: Extract<FormFilled, { ok: true }>['filled'] = []
  const refused: Extract<FormFilled, { ok: true }>['refused'] = []
  const given = new Set<string>()

  for (const v of values) {
    const one = byName.get(v.field) ?? fields.find(f => f.info.label === v.field)
    if (!one) {
      refused.push({ field: v.field, label: v.field, why: 'the form has no such field' })
      continue
    }
    const { field, info } = one
    given.add(info.name)
    const value = typeof v.value === 'string' ? v.value.trim() : v.value
    const wrong = misfit(info, value)
    if (wrong) {
      refused.push({ field: info.name, label: labelOf(info), why: wrong })
      continue
    }
    if (field instanceof PDFCheckBox) {
      if (value) field.check()
      else field.uncheck()
    } else {
      const words = String(value)
      const font = await picker.pick(words)
      if ('missing' in font) {
        refused.push({ field: info.name, label: labelOf(info), why: `no font on this computer has these letters: ${font.missing.join(' ')}` })
        continue
      }
      if (field instanceof PDFTextField) {
        field.setText(words)
        field.updateAppearances(font.font)
      } else if (field instanceof PDFRadioGroup) {
        field.select(words)
      } else if (field instanceof PDFDropdown || field instanceof PDFOptionList) {
        field.select(words)
        field.updateAppearances(font.font)
      }
    }
    filled.push({ field: info.name, label: labelOf(info), value, from: String(v.from ?? '').trim() })
  }

  if (!filled.length) return { ok: false, error: `Nothing was filled${refused.length ? `: ${refused.map(r => `${r.label}: ${r.why}`).join('; ')}` : ': give the values to put in its fields'}.` }
  const stripped = stripScripts(doc)
  // A viewer that redraws every field would write a Bengali name back in Latin-only letters.
  if (picker.custom) doc.getForm().acroForm.dict.set(PDFName.of('NeedAppearances'), PDFBool.False)
  const out = filledPath(file)
  const bytes = await doc.save({ updateFieldAppearances: false })

  // Read back: the copy holds what was put in it.
  const back = await PDFDocument.load(bytes, { updateMetadata: false })
  const form = back.getForm()
  const lost = filled.filter(f => {
    const field = form.getFieldMaybe(f.field)
    if (!field) return true
    if (field instanceof PDFTextField) return field.getText() !== f.value
    if (field instanceof PDFCheckBox) return field.isChecked() !== f.value
    if (field instanceof PDFRadioGroup) return field.getSelected() !== f.value
    if (field instanceof PDFDropdown || field instanceof PDFOptionList) return !field.getSelected().includes(String(f.value))
    return true
  })
  if (lost.length) return { ok: false, error: `The filled copy did not keep ${lost.map(f => `"${f.label}"`).join(', ')}: nothing was saved.` }
  writeFileSync(out, bytes, { flag: 'wx' })

  // A signature is always the user's to sign; other fields, when nobody gave them and they are empty.
  const left = fields
    .filter(f => f.info.kind === 'signature' || (!given.has(f.info.name) && !f.info.readOnly && f.info.value === undefined))
    .map(f => ({ field: f.info.name, label: labelOf(f.info), why: f.info.kind === 'signature' ? ('signature' as const) : ('not given' as const) }))
  return { ok: true, file: out, original: file, pages: doc.getPageCount(), total: fields.length, filled, left, refused, stripped }
}
