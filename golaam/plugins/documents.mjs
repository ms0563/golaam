// ─────────────────────────────────────────────────────────────────────────────
// Documents any model can read (board "PDFs, compared", OK'd 2026-10-08: A1, B2, C2)
// ─────────────────────────────────────────────────────────────────────────────
// OpenCode's read tool asks before reading a file (tool.read.document, an edit
// listed in golaam/UPSTREAM-EDITS.md); this answers with the document as text,
// which the read tool then pages like a text file (100 KB a read, the rest by
// offset: B2).
// - A PDF, for a model that takes no PDFs: the text page by page ("— page 3 of
//   12 —"); a page with almost no text (a scan, a drawing) as a picture when
//   the model sees pictures (A1, OpenClaw's rule: under 200 characters, a
//   shared budget of 4 million pixels), else said plainly. A model that takes
//   PDFs gets the PDF itself, as before (OpenCode's own road).
// - Word (.docx), Excel (.xlsx), PowerPoint (.pptx), for every model (C2):
//   paragraphs and tables as rows; each sheet's rows; slides in order. OpenCode
//   refused them as binary files.
// PDFs are read with clawpdf (MIT: OpenClaw's PDFium in WebAssembly, nothing
// to install); Office files are zip folders of XML, opened with fflate (MIT).
//
// And made (board "One look, one road", D1a): MakeDocument, the one documents
// road's door for chats. A letter, a statement, a research proposal or a CV,
// from its Markdown, as a PDF (and Word) beside it, laid out as its kind is and
// checked, as Save as makes a report (src/services/documents/application.ts).
// /prepare prints through it; no writer prints by itself.
//
// And filled (board "A form by email, filled", 5.2): FillPdfForm reads a PDF
// form's fields and fills a copy beside it, "(filled)" (src/services/documents/
// form.ts holds the guarantees: the original only read, a signature never
// filled, only values that fit, scripts stripped, fonts for every script).
// Its words for the model and both screens: web-ui/public/sections/form-fill.mjs.
// ─────────────────────────────────────────────────────────────────────────────
import fs from 'node:fs/promises';
import path from 'node:path';
import { unzipSync, strFromU8 } from 'fflate';
import { z } from 'zod';
import { makeApplication } from '../src/services/documents/application.ts';
import { filledPath, fillForm, readForm } from '../src/services/documents/form.ts';
import { fieldsAnswer, filledAnswer, formStep, parseFilled } from '../web-ui/public/sections/form-fill.mjs';
import { madeAnswer, madeStep, NO_MARKDOWN_YET, parseMade } from '../web-ui/public/sections/made-document.mjs';
import { insideGolaamHome, savePath } from './media.mjs';

const LOW_TEXT_CHARS = 200;
const PICTURE_PIXELS = 4_000_000;
const PICTURE_DPI = 96;

const OFFICE = { '.docx': 'Word', '.xlsx': 'Excel', '.pptx': 'PowerPoint' };
const OLD_OFFICE = { '.doc': 'Word', '.xls': 'Excel', '.ppt': 'PowerPoint' };

const entity = s => s.replace(/&(lt|gt|amp|quot|apos|#\d+|#x[0-9a-f]+);/gi, (m, e) => {
  const named = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" }[e.toLowerCase()];
  if (named) return named;
  const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
  return Number.isFinite(code) ? String.fromCodePoint(code) : m;
});
const tidy = text => text.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();

/** Word: paragraphs as lines; a table's cells joined by " | ", a row a line. */
export function docxText(files) {
  const xml = files['word/document.xml'];
  if (!xml) throw new Error('not a Word document (no word/document.xml)');
  let out = '';
  let cells = 0; // > 0 while inside a table cell: paragraphs there join with spaces
  for (const [tag] of strFromU8(xml).matchAll(/<w:t(?:\s[^>]*)?>[^<]*<\/w:t>|<w:tab\/>|<w:br\/>|<\/w:p>|<w:tc[\s>]|<\/w:tc>|<\/w:tr>/g)) {
    // A cell's tag (<w:tc>) also begins "<w:t": it is checked first.
    if (tag.startsWith('<w:tc')) cells++;
    else if (tag.startsWith('<w:t') && tag.endsWith('</w:t>')) out += entity(tag.replace(/^<w:t(?:\s[^>]*)?>|<\/w:t>$/g, ''));
    else if (tag === '<w:tab/>') out += '\t';
    else if (tag === '<w:br/>') out += cells ? ' ' : '\n';
    else if (tag === '</w:p>') out += cells ? ' ' : '\n';
    else if (tag === '</w:tc>') { cells--; out = `${out.trimEnd()} | `; }
    else if (tag === '</w:tr>') out = `${out.replace(/ \| $/, '')}\n`;
  }
  return tidy(out);
}

/** PowerPoint: each slide's text, in order, under "— slide n of N —". */
export function pptxText(files) {
  const slides = Object.keys(files)
    .map(name => [name, /^ppt\/slides\/slide(\d+)\.xml$/.exec(name)?.[1]])
    .filter(([, n]) => n)
    .sort((a, b) => Number(a[1]) - Number(b[1]));
  if (!slides.length) throw new Error('not a PowerPoint file (no slides)');
  return slides.map(([name], i) => {
    let text = '';
    for (const [tag] of strFromU8(files[name]).matchAll(/<a:t>[^<]*<\/a:t>|<\/a:p>|<a:br\/>/g)) {
      text += tag === '</a:p>' || tag === '<a:br/>' ? '\n' : entity(tag.slice(5, -6));
    }
    return `— slide ${i + 1} of ${slides.length} —\n${tidy(text)}`;
  }).join('\n\n');
}

const columnIndex = ref => [...String(ref).replace(/\d+/g, '')].reduce((n, c) => n * 26 + (c.charCodeAt(0) - 64), 0) - 1;

/** Excel: each sheet's rows, cells separated by tabs, under "— sheet Name —". */
export function xlsxText(files) {
  const book = files['xl/workbook.xml'];
  if (!book) throw new Error('not an Excel workbook (no xl/workbook.xml)');
  const shared = [];
  if (files['xl/sharedStrings.xml']) {
    for (const [, si] of strFromU8(files['xl/sharedStrings.xml']).matchAll(/<si>([\s\S]*?)<\/si>/g)) {
      shared.push(entity([...si.matchAll(/<t(?:\s[^>]*)?>([^<]*)<\/t>/g)].map(m => m[1]).join('')));
    }
  }
  const rels = files['xl/_rels/workbook.xml.rels'] ? strFromU8(files['xl/_rels/workbook.xml.rels']) : '';
  const target = id => {
    const t = new RegExp(`<Relationship[^>]*Id="${id}"[^>]*Target="([^"]+)"`).exec(rels)?.[1] ?? new RegExp(`<Relationship[^>]*Target="([^"]+)"[^>]*Id="${id}"`).exec(rels)?.[1];
    return t ? (t.startsWith('/') ? t.slice(1) : `xl/${t}`) : null;
  };
  const sheets = [...strFromU8(book).matchAll(/<sheet\b[^>]*>/g)].map(([tag]) => ({
    name: entity(/name="([^"]*)"/.exec(tag)?.[1] ?? 'Sheet'),
    file: target(/r:id="([^"]+)"/.exec(tag)?.[1] ?? ''),
  }));
  return sheets.map(({ name, file }) => {
    const xml = file && files[file] ? strFromU8(files[file]) : '';
    const rows = [];
    for (const [, row] of xml.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)) {
      const cells = [];
      for (const [, attrs, inner] of row.matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const type = /\bt="([^"]+)"/.exec(attrs)?.[1];
        const v = /<v>([^<]*)<\/v>/.exec(inner ?? '')?.[1];
        const value = type === 's' ? (shared[Number(v)] ?? '')
          : type === 'inlineStr' ? entity([...(inner ?? '').matchAll(/<t(?:\s[^>]*)?>([^<]*)<\/t>/g)].map(m => m[1]).join(''))
            : type === 'b' ? (v === '1' ? 'TRUE' : 'FALSE')
              : entity(v ?? '');
        const at = /\br="([A-Z]+)\d+"/.exec(attrs) ? columnIndex(/\br="([A-Z]+\d+)"/.exec(attrs)[1]) : cells.length;
        while (cells.length < at) cells.push('');
        cells[at] = value;
      }
      if (cells.some(c => c !== '')) rows.push(cells.join('\t').replace(/\t+$/, ''));
    }
    return `— sheet ${name} —\n${rows.join('\n') || '(empty)'}`;
  }).join('\n\n');
}

/** An Office file's text, or a reason it cannot be read. */
export function officeText(bytes, ext) {
  let files;
  try {
    files = unzipSync(bytes);
  } catch {
    throw new Error(`this ${OFFICE[ext]} file is damaged or not really ${ext}`);
  }
  return ext === '.docx' ? docxText(files) : ext === '.pptx' ? pptxText(files) : xlsxText(files);
}

/**
 * A PDF as text page by page; pages with almost no text as pictures when the
 * model sees pictures (`pictures`), within a shared pixel budget. Returns
 * {text, attachments, pages}.
 */
export async function pdfText(bytes, { pictures = false, openPdf } = {}) {
  const open = openPdf ?? (await import('clawpdf')).openPdf;
  const pdf = await open(bytes);
  try {
    const count = pdf.pageCount;
    const parts = [];
    const attachments = [];
    let budget = PICTURE_PIXELS;
    for (let n = 1; n <= count; n++) {
      const page = pdf.page(n);
      try {
        const text = tidy(String(page.text() ?? '').replace(/\r\n?/g, '\n'));
        let note = '';
        if (text.length < LOW_TEXT_CHARS) {
          const pixels = Math.round((page.width ?? 612) * PICTURE_DPI / 72) * Math.round((page.height ?? 792) * PICTURE_DPI / 72);
          if (!pictures) note = text ? '[This page has little text (perhaps a scan or a drawing); this model cannot see pictures.]' : '[This page has no text (a scan or a drawing); this model cannot see pictures.]';
          else if (pixels > budget) note = '[This page has little or no text; its picture is not included (too many such pages at once): read it again with only this page to see it.]';
          else {
            const png = await page.png({ dpi: PICTURE_DPI });
            budget -= pixels;
            attachments.push({ mime: 'image/png', url: `data:image/png;base64,${Buffer.from(png).toString('base64')}` });
            note = `[This page has little or no text: it is shown as picture ${attachments.length} with this read.]`;
          }
        }
        parts.push(`— page ${n} of ${count} —\n${[text, note].filter(Boolean).join('\n')}`);
      } finally {
        page[Symbol.dispose]?.();
      }
    }
    return { text: parts.join('\n\n'), attachments, pages: count };
  } finally {
    pdf[Symbol.dispose]?.();
  }
}

/**
 * The hook's answer for one file: {text, attachments} or null (not ours: the
 * read tool reads it as before). `takesPdf` / `takesImages` come from the model.
 */
export async function readDocument({ filepath, mime, takesPdf, takesImages }, { readFile = p => fs.readFile(p), openPdf } = {}) {
  const ext = path.extname(filepath).toLowerCase();
  const name = path.basename(filepath);
  if (ext === '.pdf' || mime === 'application/pdf') {
    // A model that takes PDFs gets the PDF itself (OpenCode's road).
    if (takesPdf === true) return null;
    try {
      const read = await pdfText(new Uint8Array(await readFile(filepath)), { pictures: takesImages === true, openPdf });
      return { text: `[${name}: ${read.pages} page${read.pages === 1 ? '' : 's'}, as text (this model takes no PDFs)]\n\n${read.text}`, attachments: read.attachments };
    } catch (err) {
      const why = /password/i.test(String(err?.message ?? err)) ? 'it is protected with a password' : `it could not be opened (${String(err?.message ?? err).slice(0, 120)})`;
      return { text: `[${name} cannot be read: ${why}.]`, attachments: [] };
    }
  }
  if (OFFICE[ext]) {
    try {
      return { text: `[${name}: ${OFFICE[ext]}, as text]\n\n${officeText(new Uint8Array(await readFile(filepath)), ext)}`, attachments: [] };
    } catch (err) {
      return { text: `[${name} cannot be read: ${String(err?.message ?? err).slice(0, 160)}.]`, attachments: [] };
    }
  }
  if (OLD_OFFICE[ext]) {
    return { text: `[${name} is an old ${OLD_OFFICE[ext]} format Golaam cannot read. Saved as ${ext}x from ${OLD_OFFICE[ext]}, it can be read.]`, attachments: [] };
  }
  return null;
}

export const DOCUMENT_DESCRIPTION = `Make a finished letter, statement (SOP, personal statement), research proposal or CV from its Markdown file: a PDF beside it (and a Word file), laid out properly and checked. The answer says the files, the pages, the words and the characters.
The file starts with a head between --- lines: kind (letter, statement, proposal or cv); name; contact (its parts split by " · "); date. A letter: to (the addressee, a line each; a line starting with two spaces continues), subject, salutation, closing. A statement: title, programme. A proposal: title, programme, supervisor. A CV: headline.
After the head, the words. A proposal's sections as "## Heading". A CV: "## Section", each entry "### What", then a line "when | where", then what to say; skills and languages as "- **Label:** words".
Every fact about the person (contact, studies, jobs, projects, skills, results) comes from what they told you or their profile, and every address you state from what you found. Anything you do not know is a placeholder in square brackets, never made up: contact: [your email] · [your phone]. Say which placeholders are left.`;
export const DOCUMENT_ARGS = {
  file: z.string().describe('The document\'s .md file'),
  pdf: z.boolean().optional().describe('Make the PDF (default true)'),
  word: z.boolean().optional().describe('Also make a Word file (default false)'),
};


/** MakeDocument: made beside the .md; outside golaam-next's own folders it asks first, as a file write does. */
export async function runMakeDocument(args, context, { make = makeApplication } = {}) {
  const file = savePath(args.file, context?.directory);
  if (!file) return 'Name the document\'s .md file.';
  if (!(await fs.stat(file).then(s => s.isFile(), () => false))) return NO_MARKDOWN_YET(file);
  if (!insideGolaamHome(file)) await context.ask({ permission: 'edit', patterns: [file], always: ['*'], metadata: { filepath: file } });
  const as = [...(args.pdf === false ? [] : ['pdf']), ...(args.word ? ['docx'] : [])];
  if (!as.length) return 'Nothing to make: ask for the PDF, the Word file, or both.';
  const made = await make(file, { as });
  if (!made.ok) return made.error;
  return madeAnswer(made);
}

// ── FillPdfForm (board "A form by email, filled", 5.2) ───────────────────────

export const FORM_DESCRIPTION = `Fill in a PDF form: read its fields, then fill a copy. The original is never changed: the filled copy is saved beside it, "(filled)" in its name.

- action "fields": the form's fields, each by its name, with what it takes (text and its length, a box to tick, its choices) and the form's own label when it has one. Read the form's pages too (the read tool) to see what each field asks.
- action "fill": values, each {field: its name, value, from}. A box to tick takes true or false; a choice takes one of its choices exactly. "from" is where the value came from, in a few words the user understands: "you, just now", "your profile", "Sarah's email".
- Take values from what the user said, what you remember of them, and the email or document the form came with. Never invent one: ask the user, in one message, for what you do not know.
- Give every value you have in one fill. To add or change values later, fill the filled copy (its values are kept, and the next copy is made from it), never the original again.
- Never fill a field meant for a signature, even a plain text one: the user signs it. Say it is left for them.
- A form with no fields (a scan, a printed form) cannot be filled: offer the answers as a short document to send beside it.
- After filling, tell the user what was filled, from where, and what is left for them.`;
export const FORM_ARGS = {
  action: z.enum(['fields', 'fill']).describe('fields: read the form\'s fields; fill: fill a copy'),
  file: z.string().describe('The form\'s PDF file'),
  values: z.array(z.object({
    field: z.string().describe('The field\'s name, as fields lists it'),
    value: z.union([z.string(), z.boolean()]).describe('The words to put in it; true or false for a box to tick'),
    from: z.string().optional().describe('Where the value came from, in a few words'),
  })).optional().describe('fill: the values'),
};

/** MakeDocument's step line for the Next terminal (packages/tui tool-line.ts) and the files it made (routes/chat-files.mjs). */
export function documentMetadata(args, output = '') {
  const step = madeStep(args, output);
  const made = parseMade(output);
  return { name: 'Documents', detail: step.text, result: step.tail ? [step.tail] : [], ...(made ? { made: made.files } : {}) };
}

/** The step's line for the Next terminal (packages/tui tool-line.ts) and the file it made (routes/chat-files.mjs). */
export function formMetadata(args, output = '') {
  const step = formStep(args, output);
  const filled = parseFilled(output);
  return { name: 'Documents', detail: step.text, result: step.tail ? [step.tail] : [], ...(filled ? { made: [filled.file] } : {}) };
}

/** FillPdfForm: read a form's fields, or fill a copy beside it (outside golaam-next's own folders it asks first, as a file write does). */
export async function runFillForm(args, context, { read = readForm, fill = fillForm } = {}) {
  const file = savePath(args.file, context?.directory);
  if (!file) return 'Name the form\'s PDF file.';
  if (args.action !== 'fill') return fieldsAnswer(await read(file), file);
  const values = Array.isArray(args.values) ? args.values : [];
  if (!values.length) return 'Give the values to fill: each {field, value, from}. Read the fields first (action "fields").';
  const target = filledPath(file);
  const there = await fs.stat(file).then(s => s.isFile(), () => false);
  if (there && !insideGolaamHome(target)) await context.ask({ permission: 'edit', patterns: [target], always: ['*'], metadata: { filepath: target } });
  return filledAnswer(await fill(file, values));
}

export default {
  id: 'golaam-documents',
  async server() {
    // The same file read again (the rest, by offset) is not opened again.
    const kept = new Map();
    return {
      tool: {
        MakeDocument: {
          description: DOCUMENT_DESCRIPTION,
          args: DOCUMENT_ARGS,
          async execute(args, context) {
            context.metadata?.({ metadata: documentMetadata(args) });
            const output = await runMakeDocument(args, context);
            return { title: `Documents · ${madeStep(args, output).text}`, output, metadata: documentMetadata(args, output) };
          },
        },
        FillPdfForm: {
          description: FORM_DESCRIPTION,
          args: FORM_ARGS,
          async execute(args, context) {
            context.metadata?.({ metadata: formMetadata(args) });
            const output = await runFillForm(args, context);
            return { title: `Documents · ${args?.action ?? ''}`, output, metadata: formMetadata(args, output) };
          },
        },
      },
      'tool.read.document': async (input, output) => {
        const stat = await fs.stat(input.filepath).catch(() => null);
        const key = stat ? `${input.filepath}|${stat.size}|${stat.mtimeMs}|${input.takesPdf}|${input.takesImages}` : null;
        let answer = key ? kept.get(key) : undefined;
        if (answer === undefined) {
          answer = await readDocument(input).catch(() => null);
          if (key) {
            kept.set(key, answer);
            if (kept.size > 20) kept.delete(kept.keys().next().value);
          }
        }
        if (answer) {
          output.text = answer.text;
          output.attachments = answer.attachments;
        }
      },
    };
  },
};
