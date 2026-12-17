import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { PDFDict, PDFDocument, PDFName, PDFString, PDFTextField, StandardFonts } from 'pdf-lib'
import { fillForm, filledPath, fontFiles, readForm } from './form.ts'

// Board "A form by email, filled" (5.2): forms made here, in a throwaway folder; nothing else is read or written.

let dir: string
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'gn-form-')) })
afterEach(() => rmSync(dir, { recursive: true, force: true }))

/** A deposit form as a landlord's agent would send it: two pages, a script, a signature field. */
async function depositForm(name = 'deposit-form.pdf'): Promise<string> {
  const doc = await PDFDocument.create()
  const one = doc.addPage([595, 842])
  const two = doc.addPage([595, 842])
  const helv = await doc.embedFont(StandardFonts.Helvetica)
  one.drawText('Deposit return form', { x: 40, y: 800, size: 16, font: helv })
  const form = doc.getForm()
  const tenant = form.createTextField('f1_01')
  tenant.acroField.dict.set(PDFName.of('TU'), PDFString.of('Tenant name'))
  tenant.addToPage(one, { x: 200, y: 700, width: 300, height: 22 })
  const code = form.createTextField('sort_code')
  code.setMaxLength(8)
  code.addToPage(one, { x: 200, y: 650, width: 120, height: 22 })
  const agree = form.createCheckBox('agree')
  agree.addToPage(one, { x: 200, y: 600, width: 14, height: 14 })
  const title = form.createDropdown('title')
  title.addOptions(['Mr', 'Ms', 'Dr'])
  title.addToPage(one, { x: 200, y: 750, width: 80, height: 22 })
  const pay = form.createRadioGroup('pay')
  pay.addOptionToPage('bank', one, { x: 200, y: 550, width: 12, height: 12 })
  pay.addOptionToPage('cheque', one, { x: 260, y: 550, width: 12, height: 12 })
  const notes = form.createTextField('notes')
  notes.enableMultiline()
  notes.addToPage(two, { x: 40, y: 600, width: 500, height: 100 })
  // A signature field (FT /Sig): pdf-lib makes none, so a text field is turned into one.
  const sig = form.createTextField('Sig1')
  sig.addToPage(two, { x: 40, y: 200, width: 300, height: 40 })
  sig.acroField.dict.set(PDFName.of('FT'), PDFName.of('Sig'))
  // Scripts: one when the form opens, one on a field.
  doc.catalog.set(PDFName.of('OpenAction'), doc.context.obj({ S: 'JavaScript', JS: PDFString.of('app.alert("hi")') }))
  tenant.acroField.dict.set(PDFName.of('AA'), doc.context.obj({ K: { S: 'JavaScript', JS: PDFString.of('event.rc = true') } }))
  const file = join(dir, name)
  writeFileSync(file, await doc.save())
  return file
}

const WIN_BENGALI = 'C:\\Windows\\Fonts\\Nirmala.ttc'

describe("a form's fields", () => {
  test('in page order, with their kind, the form\'s own label, choices and limits; a signature named as one', async () => {
    const read = await readForm(await depositForm())
    expect(read.ok).toBe(true)
    if (!read.ok) return
    expect(read.pages).toBe(2)
    expect(read.fields.map(f => [f.name, f.kind, f.page])).toEqual([
      ['title', 'choice', 1], ['f1_01', 'text', 1], ['sort_code', 'text', 1], ['agree', 'checkbox', 1], ['pay', 'radio', 1], ['notes', 'text', 2], ['Sig1', 'signature', 2],
    ])
    expect(read.fields.find(f => f.name === 'f1_01')?.label).toBe('Tenant name')
    expect(read.fields.find(f => f.name === 'title')?.options).toEqual(['Mr', 'Ms', 'Dr'])
    expect(read.fields.find(f => f.name === 'pay')?.options).toEqual(['bank', 'cheque'])
    expect(read.fields.find(f => f.name === 'sort_code')?.maxLength).toBe(8)
    expect(read.fields.find(f => f.name === 'notes')?.multiline).toBe(true)
    expect(read.fields.find(f => f.name === 'agree')?.value).toBe(false)
  })

  test('no fields (a scan, a printed form): said, never written on (F3a)', async () => {
    const doc = await PDFDocument.create()
    doc.addPage()
    const file = join(dir, 'scan.pdf')
    writeFileSync(file, await doc.save())
    expect(await readForm(file)).toEqual({ ok: false, noFields: true, pages: 1, error: 'scan.pdf has no fields to fill (1 page): perhaps a scan or a printed form. Writing on its pages would land in the wrong places, so Golaam does not.' })
    expect(await fillForm(file, [{ field: 'x', value: 'y' }])).toMatchObject({ ok: false, noFields: true })
    expect(existsSync(join(dir, 'scan (filled).pdf'))).toBe(false)
  })

  test('locked with a password, an XFA form, or not a PDF: refused plainly', async () => {
    const locked = await PDFDocument.create()
    locked.addPage()
    locked.context.trailerInfo.Encrypt = locked.context.register(locked.context.obj({ Filter: 'Standard', V: 2 }))
    writeFileSync(join(dir, 'locked.pdf'), await locked.save())
    expect(await readForm(join(dir, 'locked.pdf'))).toMatchObject({ ok: false, error: expect.stringContaining('locked with a password') })

    const xfa = await PDFDocument.load(readFileSync(await depositForm('xfa.pdf')))
    xfa.getForm().acroForm.dict.set(PDFName.of('XFA'), PDFString.of('<xdp/>'))
    writeFileSync(join(dir, 'xfa.pdf'), await xfa.save({ updateFieldAppearances: false }))
    expect(await readForm(join(dir, 'xfa.pdf'))).toMatchObject({ ok: false, error: expect.stringContaining('an XFA form') })

    writeFileSync(join(dir, 'notes.txt'), 'x')
    expect(await readForm(join(dir, 'notes.txt'))).toEqual({ ok: false, error: 'notes.txt is not a PDF.' })
    expect(await readForm(join(dir, 'gone.pdf'))).toMatchObject({ ok: false, error: expect.stringContaining('There is no file') })
  })
})

describe('a filled copy', () => {
  test('beside the original, "(filled)"; the original not changed; each value read back, with where it came from', async () => {
    const file = await depositForm()
    const before = readFileSync(file)
    const done = await fillForm(file, [
      { field: 'f1_01', value: 'Ana Rahman', from: 'your profile' },
      { field: 'title', value: 'Ms', from: 'your profile' },
      { field: 'sort_code', value: '12-34-56', from: 'you, just now' },
      { field: 'agree', value: true, from: 'you, earlier' },
      { field: 'pay', value: 'bank', from: "Sarah's email" },
    ], { fonts: [] })
    expect(done).toMatchObject({ ok: true, file: join(dir, 'deposit-form (filled).pdf'), original: file, pages: 2, total: 7 })
    if (!done.ok) return
    expect(done.filled).toEqual([
      { field: 'f1_01', label: 'Tenant name', value: 'Ana Rahman', from: 'your profile' },
      { field: 'title', label: 'title', value: 'Ms', from: 'your profile' },
      { field: 'sort_code', label: 'sort_code', value: '12-34-56', from: 'you, just now' },
      { field: 'agree', label: 'agree', value: true, from: 'you, earlier' },
      { field: 'pay', label: 'pay', value: 'bank', from: "Sarah's email" },
    ])
    expect(done.left).toEqual([{ field: 'notes', label: 'notes', why: 'not given' }, { field: 'Sig1', label: 'Signature', why: 'signature' }])
    expect(readFileSync(file).equals(before)).toBe(true)
    const copy = (await PDFDocument.load(readFileSync(done.file))).getForm()
    expect(copy.getTextField('f1_01').getText()).toBe('Ana Rahman')
    expect(copy.getCheckBox('agree').isChecked()).toBe(true)
    expect(copy.getDropdown('title').getSelected()).toEqual(['Ms'])
    expect(copy.getRadioGroup('pay').getSelected()).toBe('bank')
  })

  test('what the form would run is stripped from the copy', async () => {
    const done = await fillForm(await depositForm(), [{ field: 'f1_01', value: 'Ana Rahman' }], { fonts: [] })
    if (done.ok === false) throw new Error(done.error)
    expect(done.stripped).toBe(2)
    const copy = await PDFDocument.load(readFileSync(done.file))
    expect(copy.catalog.has(PDFName.of('OpenAction'))).toBe(false)
    expect((copy.getForm().getTextField('f1_01').acroField.dict as PDFDict).has(PDFName.of('AA'))).toBe(false)
  })

  test('a signature is never filled (F2a); a value that does not fit its field is refused and said', async () => {
    const done = await fillForm(await depositForm(), [
      { field: 'Sig1', value: 'Ana Rahman' },
      { field: 'nope', value: 'x' },
      { field: 'agree', value: 'yes' },
      { field: 'title', value: 'Prof' },
      { field: 'sort_code', value: '12-34-56-78' },
      { field: 'f1_01', value: 'Ana\nRahman' },
      { field: 'notes', value: 'Moved out on 30 September.\nKeys returned.', from: 'you, just now' },
    ], { fonts: [] })
    if (done.ok === false) throw new Error(done.error)
    expect(done.refused).toEqual([
      { field: 'Sig1', label: 'Signature', why: 'a signature field: the user signs it, Golaam never does' },
      { field: 'nope', label: 'nope', why: 'the form has no such field' },
      { field: 'agree', label: 'agree', why: 'a box to tick: true or false' },
      { field: 'title', label: 'title', why: '"Prof" is not one of its choices ("Mr", "Ms", "Dr")' },
      { field: 'sort_code', label: 'sort_code', why: '"12-34-56-78" is longer than the field allows (8 characters)' },
      { field: 'f1_01', label: 'Tenant name', why: 'a one-line field: give it on one line' },
    ])
    expect(done.filled.map(f => f.field)).toEqual(['notes'])
    expect(done.left.some(l => l.field === 'Sig1' && l.why === 'signature')).toBe(true)
    const copy = (await PDFDocument.load(readFileSync(done.file))).getForm()
    expect((copy.getField('Sig1') as unknown as PDFTextField).acroField.dict.has(PDFName.of('V'))).toBe(false)
  })

  test('nothing that fits: nothing saved, and why', async () => {
    const file = await depositForm()
    expect(await fillForm(file, [{ field: 'Sig1', value: 'Ana' }], { fonts: [] })).toEqual({ ok: false, error: 'Nothing was filled: Signature: a signature field: the user signs it, Golaam never does.' })
    expect(existsSync(join(dir, 'deposit-form (filled).pdf'))).toBe(false)
  })

  test('never over a file already there; a filled copy filled again is the next number', async () => {
    const file = await depositForm()
    writeFileSync(join(dir, 'deposit-form (filled).pdf'), 'mine')
    expect(filledPath(file)).toBe(join(dir, 'deposit-form (filled 2).pdf'))
    expect(filledPath(join(dir, 'deposit-form (filled).pdf'))).toBe(join(dir, 'deposit-form (filled 2).pdf'))
    const done = await fillForm(file, [{ field: 'f1_01', value: 'Ana Rahman' }], { fonts: [] })
    expect(done).toMatchObject({ ok: true, file: join(dir, 'deposit-form (filled 2).pdf') })
    expect(readFileSync(join(dir, 'deposit-form (filled).pdf'), 'utf8')).toBe('mine')
  })

  test('any language: letters no font here has are said, never left blank', async () => {
    const done = await fillForm(await depositForm(), [{ field: 'f1_01', value: 'সাম্মাক রহমান' }, { field: 'title', value: 'Ms' }], { fonts: [] })
    if (done.ok === false) throw new Error(done.error)
    expect(done.refused).toEqual([{ field: 'f1_01', label: 'Tenant name', why: expect.stringMatching(/^no font on this computer has these letters: স/) }])
  })

  test.if(existsSync(WIN_BENGALI))('any language: a Bengali name written with a font that has its letters, and read back', async () => {
    const done = await fillForm(await depositForm(), [{ field: 'f1_01', value: 'সাম্মাক রহমান', from: 'your profile' }], { fonts: [WIN_BENGALI] })
    if (done.ok === false) throw new Error(done.error)
    expect(done.refused).toEqual([])
    const copy = await PDFDocument.load(readFileSync(done.file))
    expect(copy.getForm().getTextField('f1_01').getText()).toBe('সাম্মাক রহমান')
    expect(copy.getForm().acroForm.dict.get(PDFName.of('NeedAppearances'))?.toString()).toBe('false')
  })

  test('the fonts looked for: Windows\' own that hold the world\'s scripts', () => {
    expect(fontFiles('win32', { WINDIR: join(dir, 'Windows') })).toEqual([])
  })
})
