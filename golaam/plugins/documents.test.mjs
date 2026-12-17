import { describe, expect, test } from 'bun:test';
import { zipSync, strToU8 } from 'fflate';
import plugin, { DOCUMENT_DESCRIPTION, docxText, pdfText, pptxText, readDocument, xlsxText } from './documents.mjs';
import { makePdf } from './test-pdf.mjs';

// Board "PDFs, compared" (A1, B2, C2): documents any model can read.
const long = n => `Line ${n}: ${'the assignment asks for a smart home agent and a warehouse search. '.repeat(4)}`;
const files = map => Object.fromEntries(Object.entries(map).map(([k, v]) => [k, strToU8(v)]));
const zip = map => zipSync(files(map));
const reading = bytes => ({ readFile: async () => bytes });

describe('a PDF for a model that takes none', () => {
  const pdf = makePdf([[long(1), long(2)], null, ['Due 14 November, 5 PM.']]);

  test('the text page by page; a page with no text as a picture for a model that sees pictures (A1)', async () => {
    const got = await readDocument({ filepath: 'C:/x/assignment.pdf', mime: 'application/pdf', takesPdf: false, takesImages: true }, reading(pdf));
    expect(got.text.split('\n')[0]).toBe('[assignment.pdf: 3 pages, as text (this model takes no PDFs)]');
    expect(got.text).toContain('— page 1 of 3 —\nLine 1: the assignment asks');
    expect(got.text).toContain('— page 2 of 3 —\n[This page has little or no text: it is shown as picture 1 with this read.]');
    // Page 3 has some text, under 200 characters: its text, and its picture too.
    expect(got.text).toContain('— page 3 of 3 —\nDue 14 November, 5 PM.\n[This page has little or no text: it is shown as picture 2 with this read.]');
    expect(got.attachments).toHaveLength(2);
    expect(got.attachments[0].mime).toBe('image/png');
    expect(got.attachments[0].url.startsWith('data:image/png;base64,iVBORw0KGgo')).toBe(true);
  });

  test('a model that cannot see pictures is told so, plainly; no pictures', async () => {
    const got = await readDocument({ filepath: 'a.pdf', mime: 'application/pdf', takesPdf: false, takesImages: false }, reading(pdf));
    expect(got.attachments).toEqual([]);
    expect(got.text).toContain('— page 2 of 3 —\n[This page has no text (a scan or a drawing); this model cannot see pictures.]');
  });

  test('a model that takes PDFs gets the PDF itself (not ours: OpenCode reads it as before)', async () => {
    expect(await readDocument({ filepath: 'a.pdf', mime: 'application/pdf', takesPdf: true, takesImages: true }, reading(pdf))).toBe(null);
  });

  test('pictures share a budget (OpenClaw: 4 million pixels); past it, the page says how to see it', async () => {
    const many = await pdfText(makePdf(Array.from({ length: 8 }, () => null)), { pictures: true });
    expect(many.attachments).toHaveLength(4);
    expect(many.text).toContain('its picture is not included (too many such pages at once)');
  });

  test('a damaged PDF says so instead of failing the read', async () => {
    const got = await readDocument({ filepath: 'broken.pdf', mime: 'application/pdf', takesPdf: false }, reading(new Uint8Array([1, 2, 3])));
    expect(got.text).toMatch(/^\[broken\.pdf cannot be read: it could not be opened/);
  });
});

describe('Word, Excel, PowerPoint for every model (C2)', () => {
  test('Word: paragraphs as lines, a table as rows with " | ", entities decoded', () => {
    const doc = files({
      'word/document.xml': '<w:document><w:body><w:p><w:r><w:t>Assignment 1</w:t></w:r></w:p><w:p><w:r><w:t xml:space="preserve">Due: </w:t></w:r><w:r><w:t>14 Nov &amp; late</w:t></w:r></w:p>'
        + '<w:tbl><w:tr><w:tc><w:p><w:r><w:t>Part</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>Marks</w:t></w:r></w:p></w:tc></w:tr>'
        + '<w:tr><w:tc><w:p><w:r><w:t>Agent</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>60</w:t></w:r></w:p></w:tc></w:tr></w:tbl></w:body></w:document>',
    });
    expect(docxText(doc)).toBe('Assignment 1\nDue: 14 Nov & late\nPart | Marks\nAgent | 60');
  });

  test('Excel: each sheet by name, shared and inline strings, numbers, booleans, a gap kept in place', () => {
    const book = files({
      'xl/workbook.xml': '<workbook><sheets><sheet name="Marks" sheetId="1" r:id="rId1"/><sheet name="Notes &amp; more" sheetId="2" r:id="rId2"/></sheets></workbook>',
      'xl/_rels/workbook.xml.rels': '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Target="worksheets/sheet2.xml"/></Relationships>',
      'xl/sharedStrings.xml': '<sst><si><t>Name</t></si><si><r><t>Sco</t></r><r><t>re</t></r></si></sst>',
      'xl/worksheets/sheet1.xml': '<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="C1" t="s"><v>1</v></c></row><row r="2"><c r="A2" t="inlineStr"><is><t>Ada</t></is></c><c r="B2" t="b"><v>1</v></c><c r="C2"><v>87.5</v></c></row></sheetData></worksheet>',
      'xl/worksheets/sheet2.xml': '<worksheet><sheetData/></worksheet>',
    });
    expect(xlsxText(book)).toBe('— sheet Marks —\nName\t\tScore\nAda\tTRUE\t87.5\n\n— sheet Notes & more —\n(empty)');
  });

  test('PowerPoint: slides in their order (slide 10 after slide 2)', () => {
    const deck = files({
      'ppt/slides/slide10.xml': '<p:sld><a:p><a:r><a:t>Last</a:t></a:r></a:p></p:sld>',
      'ppt/slides/slide2.xml': '<p:sld><a:p><a:r><a:t>Second</a:t></a:r></a:p></p:sld>',
      'ppt/slides/slide1.xml': '<p:sld><a:p><a:r><a:t>Title</a:t></a:r></a:p><a:p><a:r><a:t>Sub</a:t></a:r></a:p></p:sld>',
    });
    expect(pptxText(deck)).toBe('— slide 1 of 3 —\nTitle\nSub\n\n— slide 2 of 3 —\nSecond\n\n— slide 3 of 3 —\nLast');
  });

  test('through the hook: a real zip, its header line; a damaged one and an old .doc say why', async () => {
    const docx = zip({ 'word/document.xml': '<w:p><w:r><w:t>Hello</w:t></w:r></w:p>' });
    expect((await readDocument({ filepath: 'C:/x/report.docx', mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' }, reading(docx))).text).toBe('[report.docx: Word, as text]\n\nHello');
    expect((await readDocument({ filepath: 'bad.xlsx', mime: '' }, reading(new Uint8Array([9, 9, 9])))).text).toMatch(/^\[bad\.xlsx cannot be read: this Excel file is damaged/);
    expect((await readDocument({ filepath: 'old.doc', mime: '' }, reading(new Uint8Array()))).text).toBe('[old.doc is an old Word format Golaam cannot read. Saved as .docx from Word, it can be read.]');
    expect(await readDocument({ filepath: 'notes.txt', mime: 'text/plain' }, reading(new Uint8Array()))).toBe(null);
  });
});

// Board "One look, one road" (D1a): the one documents road has a door for chats. /prepare (and any chat)
// prints a letter, a statement, a proposal or a CV through it, as Save as prints a report; never its own LaTeX.
describe('MakeDocument: a document made from its Markdown, beside it', () => {
  const head = '---\nkind: letter\nname: Nadia Karim\nsubject: An application\n---\nTwo words.\n';

  test('the tool is there, with its file, and PDF and Word to choose', async () => {
    const hooks = await plugin.server();
    expect(Object.keys(hooks.tool ?? {})).toEqual(['MakeDocument', 'FillPdfForm']);
    expect(Object.keys(hooks.tool.MakeDocument.args)).toEqual(['file', 'pdf', 'word']);
    expect(hooks.tool.MakeDocument.description).toContain('kind (letter, statement, proposal or cv)');
  });

  test('made beside the .md, inside Golaam\'s own folders without asking; the files, words and characters said', async () => {
    const { mkdirSync, writeFileSync, existsSync } = await import('node:fs');
    const { join } = await import('node:path');
    const { getConfigHomeDir } = await import('../engines/home.ts');
    const dir = join(getConfigHomeDir(), 'job-search', 'studies', 'documents', 'daad');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'motivation-letter.md'), head);
    const asked = [];
    const hooks = await plugin.server();
    const shown = [];
    const { output: answer, metadata, title } = await hooks.tool.MakeDocument.execute({ file: join(dir, 'motivation-letter.md'), pdf: false, word: true }, { directory: dir, ask: async a => asked.push(a), metadata: m => shown.push(m.metadata) });
    expect(existsSync(join(dir, 'motivation-letter.docx'))).toBe(true);
    expect(asked).toEqual([]);
    expect(answer).toContain('motivation-letter.docx');
    expect(answer).toContain('2 words');
    // Step 8 (U8): the step in words on both screens, the file on /files, and the model told the card is there.
    expect(answer).toMatch(/Open it and Show in folder: name it, without its full path/);
    expect(title).toBe('Documents · Made motivation-letter.docx');
    expect(metadata).toEqual({ name: 'Documents', detail: 'Made motivation-letter.docx', result: [], made: [join(dir, 'motivation-letter.docx')] });
    expect(shown).toEqual([{ name: 'Documents', detail: 'Making motivation-letter.docx', result: [] }]);
  });

  // Step 7 (U8): Karim's first try made the PDF before its words were written, and failed.
  test('no .md yet: write it first, then make it; nothing asked', async () => {
    const { join } = await import('node:path');
    const { getConfigHomeDir } = await import('../engines/home.ts');
    const asked = [];
    const hooks = await plugin.server();
    const { output } = await hooks.tool.MakeDocument.execute({ file: join(getConfigHomeDir(), 'price-list.md') }, { directory: getConfigHomeDir(), ask: async a => asked.push(a) });
    expect(output).toBe("There is no price-list.md yet: write the document's .md file first (its head, then its words), then make it.");
    expect(asked).toEqual([]);
  });

  test('a file that is no application document: the answer says what its head needs', async () => {
    const { mkdirSync, writeFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const { getConfigHomeDir } = await import('../engines/home.ts');
    const dir = join(getConfigHomeDir(), 'job-search', 'studies', 'documents', 'x');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'notes.md'), '# Notes');
    const hooks = await plugin.server();
    const { output: answer, metadata } = await hooks.tool.MakeDocument.execute({ file: join(dir, 'notes.md') }, { directory: dir, ask: async () => {} });
    expect(answer).toContain('kind: letter, statement, proposal or cv');
    expect(metadata.made).toBeUndefined();
  });
});

describe('FillPdfForm (board 5.2): a form\'s fields read, a copy filled beside it', () => {
  async function aForm(dir) {
    const { writeFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const { PDFDocument, PDFName } = await import('../src/node_modules/pdf-lib/cjs/index.js');
    const doc = await PDFDocument.create();
    const page = doc.addPage([595, 842]);
    const form = doc.getForm();
    form.createTextField('tenant').addToPage(page, { x: 200, y: 700, width: 300, height: 22 });
    const sig = form.createTextField('Sig1');
    sig.addToPage(page, { x: 200, y: 200, width: 300, height: 40 });
    sig.acroField.dict.set(PDFName.of('FT'), PDFName.of('Sig'));
    const file = join(dir, 'deposit-form.pdf');
    writeFileSync(file, await doc.save());
    return file;
  }

  test('the tool is there beside MakeDocument, with fields and fill', async () => {
    const hooks = await plugin.server();
    expect(Object.keys(hooks.tool ?? {})).toEqual(['MakeDocument', 'FillPdfForm']);
    expect(Object.keys(hooks.tool.FillPdfForm.args)).toEqual(['action', 'file', 'values']);
    expect(hooks.tool.FillPdfForm.description).toContain('Never fill a field meant for a signature');
    // Found live: values given in two goes made two half-filled copies.
    expect(hooks.tool.FillPdfForm.description).toContain('Give every value you have in one fill. To add or change values later, fill the filled copy');
  });

  test('fields, then fill: the copy beside it, asked first outside Golaam\'s folders; its line and the file it made', async () => {
    const { mkdtempSync, rmSync, existsSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');
    const dir = mkdtempSync(join(tmpdir(), 'gn-fill-'));
    try {
      const file = await aForm(dir);
      const asked = [];
      const context = { directory: dir, ask: async a => asked.push(a), metadata: () => {} };
      const hooks = await plugin.server();
      const fields = await hooks.tool.FillPdfForm.execute({ action: 'fields', file: 'deposit-form.pdf' }, context);
      expect(fields.output).toContain('a form with 2 fields on 1 page');
      expect(fields.output).toContain('"Sig1" · a signature: never filled, the user signs it');
      expect(fields.metadata.detail).toBe('the form: 2 fields');
      expect(asked).toEqual([]);
      const filled = await hooks.tool.FillPdfForm.execute({ action: 'fill', file: 'deposit-form.pdf', values: [{ field: 'tenant', value: 'Ana Rahman', from: 'your profile' }] }, context);
      const copy = join(dir, 'deposit-form (filled).pdf');
      expect(existsSync(copy)).toBe(true);
      expect(asked.map(a => [a.permission, a.patterns])).toEqual([['edit', [copy]]]);
      expect(filled.output).toContain('- tenant = Ana Rahman [your profile]');
      expect(filled.output).toContain('- Signature: a signature, never filled: the user signs it');
      expect(filled.metadata).toEqual({ name: 'Documents', detail: 'filled deposit-form (filled).pdf', result: ['1 of 2 · signature left for you'], made: [copy] });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('no values, or no such file: said', async () => {
    const hooks = await plugin.server();
    const context = { directory: 'C:/nowhere', ask: async () => { throw new Error('asked'); }, metadata: () => {} };
    expect((await hooks.tool.FillPdfForm.execute({ action: 'fill', file: 'x.pdf' }, context)).output).toContain('Give the values to fill');
    expect((await hooks.tool.FillPdfForm.execute({ action: 'fields', file: 'x.pdf' }, context)).output).toContain('There is no file');
  });
});

describe('the plugin', () => {
  test('answers the read tool through its hook; leaves other files alone', async () => {
    const hooks = await plugin.server();
    const out = { text: undefined, attachments: [] };
    await hooks['tool.read.document']({ sessionID: 's', filepath: 'C:/nowhere/never.txt', mime: 'text/plain' }, out);
    expect(out.text).toBe(undefined);
  });
});

// Step 7 (U1): a letter came with a made-up email, phone, internship and the employer's address.
describe('MakeDocument: facts about the person are theirs, never made up', () => {
  test('its description asks for placeholders for what is not known, and to say which are left', () => {
    expect(DOCUMENT_DESCRIPTION).toMatch(/Every fact about the person/);
    expect(DOCUMENT_DESCRIPTION).toMatch(/never made up: contact: \[your email\] · \[your phone\]/);
    expect(DOCUMENT_DESCRIPTION).toMatch(/Say which placeholders are left/);
  });
});
