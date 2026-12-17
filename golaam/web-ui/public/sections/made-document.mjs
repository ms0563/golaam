// ─────────────────────────────────────────────────────────────────────────────
// A document made: its words for the model and both screens (step 8, U8)
// ─────────────────────────────────────────────────────────────────────────────
// MakeDocument's answer (golaam/plugins/documents.mjs) is written here and read
// back here, as a filled form's is (form-fill.mjs): the model's words, the step
// line (the Next page's tool-views.mjs describeStep and the Next terminal's,
// from the step's metadata), /files (routes/chat-files.mjs, which reads it from
// the answer when a step has no metadata: Claude on the plan) and the page's
// card under the step. Seen in step 7 (U8): Karim asked for a price list to
// print and got a long Windows path; the card is the form card's look with
// Open it and Show in folder, the same pair as Activity's made files.
// ─────────────────────────────────────────────────────────────────────────────

const plural = (n, one, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`;
const nameOf = file => String(file ?? '').split(/[\\/]/).pop();
const KIND = { '.pdf': 'the PDF', '.docx': 'the Word file' };
// The folder it is in, by name: a document is made beside its .md, which is not always the chat's folder.
const folderOf = file => String(file ?? '').split(/[\\/]/).slice(-2, -1)[0] || 'its folder';
const kindOf = file =>KIND[(/\.[^.\\/]+$/.exec(file)?.[0] ?? '').toLowerCase()] ?? nameOf(file);

/** What making did, for the model; read back by parseMade. */
export function madeAnswer(made) {
  return [
    `Made: ${made.files.join(', ')}`,
    [made.pages !== undefined ? plural(made.pages, 'page') : '', plural(made.words, 'word'), plural(made.characters, 'character') + ' without spaces'].filter(Boolean).join(' · '),
    made.missingChars?.length ? `No font here has these characters, so they are missing from the PDF: ${made.missingChars.join(' ')}` : '',
    'The user sees the file under this step, with Open it and Show in folder: name it, without its full path.',
  ].filter(Boolean).join('\n');
}

/** A missing .md (Karim's first try made the PDF before its words were written). */
export const NO_MARKDOWN_YET = file => `There is no ${nameOf(file)} yet: write the document's .md file first (its head, then its words), then make it.`;

/** The answer read back: { files, pages }, or null when nothing was made. */
export function parseMade(text) {
  const line = /^Made: (.+)$/m.exec(String(text ?? ''))?.[1];
  if (!line) return null;
  const files = [...line.matchAll(/(.+?\.(?:pdf|docx))(?:, |$)/gi)].map(m => m[1].trim()).filter(Boolean);
  if (!files.length) return null;
  const pages = /^(\d[\d,]*) pages?\b/m.exec(String(text))?.[1];
  return { files, pages: pages === undefined ? undefined : Number(pages.replace(/,/g, '')) };
}

/** The step's words on both screens: "Made price-list.pdf", its pages beside it; while it runs, what it makes. */
export function madeStep(input = {}, output = '') {
  const made = parseMade(output);
  if (made) return { text: `Made ${made.files.map(nameOf).join(' and ')}`, tail: made.pages !== undefined ? plural(made.pages, 'page') : '' };
  const base = nameOf(input.file).replace(/\.md$/i, '');
  const as = [...(input.pdf === false ? [] : [`${base}.pdf`]), ...(input.word ? [`${base}.docx`] : [])];
  return { text: as.length ? `Making ${as.join(' and ')}` : `Making ${nameOf(input.file)}`, tail: '' };
}

/** Show in folder, for the page's one click handler (chat.js; Open it is form-fill.mjs's FORM_OPEN). */
export const MADE_REVEAL = '.form-card [data-reveal-file]';

/** The page's card under the step: the file and its pages, Open it (one per file when there are two), Show in folder. */
export function madeCardHtml(made, escapeHtml) {
  const one = made.files.length === 1;
  const opens = made.files.map(f => `<button type="button" class="btn" data-open-file="${escapeHtml(f)}">${one ? 'Open it' : `Open ${kindOf(f)}`}</button>`);
  return (
    `<div class="form-card-head">${escapeHtml(made.files.map(nameOf).join(' · '))}${made.pages !== undefined ? ` · ${plural(made.pages, 'page')}` : ''}</div>` +
    `<div class="form-card-foot">${opens.join('')}<button type="button" class="btn ghost" data-reveal-file="${escapeHtml(made.files[0])}">Show in folder</button><span class="form-card-note">Saved in ${escapeHtml(folderOf(made.files[0]))}</span></div>`
  );
}
