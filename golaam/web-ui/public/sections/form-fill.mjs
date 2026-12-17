// ─────────────────────────────────────────────────────────────────────────────
// A form, filled: its words for the model and both screens (board 5.2)
// ─────────────────────────────────────────────────────────────────────────────
// FillPdfForm's answers (golaam/plugins/documents.mjs) are written here and read
// back here, so the model's words, the step line (the Next page's tool-views.mjs
// describeStep and the Next terminal's, from the step's metadata) and the
// page's card under the step say the same, in a chat just run and in one
// opened again. The card: each value with where it came from (F1a), what is
// left for the user (a signature always, F2a), and Open it.
// ─────────────────────────────────────────────────────────────────────────────

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const quoted = list => list.map(o => `"${o}"`).join(', ');
const nameOf = file => String(file ?? '').split(/[\\/]/).pop();
const valueWords = v => (v === true ? 'ticked' : v === false ? 'not ticked' : String(v ?? ''));

/** The fields of a form, for the model: each by its name, with what it takes. */
export function fieldsAnswer(read, file) {
  if (!read?.ok) return read?.noFields ? `${read.error} Offer the user the answers as a short document (MakeDocument) to send beside it.` : String(read?.error ?? 'The form could not be read.');
  const lines = read.fields.map(f => {
    const kind = f.kind === 'signature' ? 'a signature: never filled, the user signs it'
      : f.kind === 'checkbox' ? `a box to tick (now ${f.value ? 'ticked' : 'not ticked'})`
      : f.kind === 'radio' ? `one of: ${quoted(f.options ?? [])}`
      : f.kind === 'choice' ? `a choice: ${quoted(f.options ?? [])}`
      : `text${f.maxLength !== undefined ? `, at most ${f.maxLength} characters` : ''}${f.multiline ? ', several lines' : ''}`;
    const now = f.kind !== 'checkbox' && f.value !== undefined && f.value !== '' ? ` · now: "${f.value}"` : '';
    return `- "${f.name}"${f.label ? ` ("${f.label}")` : ''} · ${kind}${now}${f.required ? ' · required' : ''}${f.readOnly ? ' · cannot be changed' : ''}${f.page ? ` · page ${f.page}` : ''}`;
  });
  return [`${nameOf(file)}: a form with ${plural(read.fields.length, 'field')} on ${plural(read.pages, 'page')}, in the order they are on the page.`, ...lines].join('\n');
}

/** What filling did, for the model; read back by parseFilled for the card. */
export function filledAnswer(done) {
  if (!done?.ok) return done?.noFields ? `${done.error} Offer the user the answers as a short document (MakeDocument) to send beside it.` : String(done?.error ?? 'The form could not be filled.');
  return [
    `Filled a copy: ${done.file} · ${plural(done.pages, 'page')} · ${done.filled.length} of ${plural(done.total, 'field')} filled. The original was not changed.`,
    'Filled:',
    ...done.filled.map(f => `- ${f.label} = ${valueWords(f.value)} [${f.from || 'not said'}]`),
    ...(done.left.length ? ['Left for the user:', ...done.left.map(l => `- ${l.label}: ${l.why === 'signature' ? 'a signature, never filled: the user signs it' : 'not given'}`)] : []),
    ...(done.refused.length ? ['Not filled:', ...done.refused.map(r => `- ${r.label}: ${r.why}`)] : []),
    ...(done.stripped ? [`What the form would run (${plural(done.stripped, 'script')}) was taken out of the copy.`] : []),
    // Found live: the rest filled into the original made a second, half-filled copy.
    ...(done.refused.length || done.left.some(l => l.why !== 'signature') ? [`To add or change values, fill this copy (${done.file}), not the original: its values are kept.`] : []),
  ].join('\n');
}

/** filledAnswer's words back as parts, or null when it is not a filled form's answer. */
export function parseFilled(text) {
  const lines = String(text ?? '').split(/\r?\n/);
  const head = /^Filled a copy: (.+) · (\d+) pages? · (\d+) of (\d+) fields? filled\./.exec(lines[0] ?? '');
  if (!head) return null;
  const out = { file: head[1], name: nameOf(head[1]), pages: Number(head[2]), filled: Number(head[3]), total: Number(head[4]), rows: [], left: [], refused: [] };
  let part = '';
  for (const line of lines.slice(1)) {
    if (/^(Filled|Left for the user|Not filled):$/.test(line)) { part = line; continue; }
    if (!line.startsWith('- ')) continue;
    if (part === 'Filled:') {
      const m = /^- (.+?) = (.*) \[([^\[\]]*)\]$/.exec(line);
      if (m) out.rows.push({ label: m[1], value: m[2], from: m[3] });
    } else {
      const m = /^- (.+?): (.*)$/.exec(line);
      if (m && part === 'Left for the user:') out.left.push({ label: m[1], signature: m[2].startsWith('a signature'), why: m[2] });
      if (m && part === 'Not filled:') out.refused.push({ label: m[1], why: m[2] });
    }
  }
  return out;
}

/** The step's line: "the form: 14 fields", "filled deposit-form (filled).pdf · 13 of 14 · signature left for you". */
export function formStep(input = {}, result = '') {
  const file = nameOf(input.file) || 'a form';
  const filled = parseFilled(result);
  if (filled) {
    const signature = filled.left.some(l => l.signature) ? ['signature left for you'] : [];
    return { text: `filled ${filled.name}`, tail: [`${filled.filled} of ${filled.total}`, ...signature].join(' · ') };
  }
  const fields = /a form with (\d+ fields?) on/.exec(String(result ?? ''))?.[1];
  if (fields) return { text: `the form: ${fields}`, tail: '' };
  if (/has no fields to fill/.test(String(result ?? ''))) return { text: `${file}: no fields to fill`, tail: '' };
  return { text: input.action === 'fill' ? `fill ${file}` : `read ${file}`, tail: '' };
}

/** The card's Open it, for the page's one click handler (chat.js: the /files door). */
export const FORM_OPEN = '.form-card [data-open-file]';

/** The page's card under the step (board 5.2): each value and where it came from; what is left for the user; Open it. */
export function formCardHtml(filled, escapeHtml) {
  const value = v => (v === 'ticked' ? '☑' : v === 'not ticked' ? '☐' : v);
  const rows = [
    ...filled.rows.map(r => `<span class="form-card-k">${escapeHtml(r.label)}</span><span>${escapeHtml(value(r.value))}</span><span class="form-card-src">${escapeHtml(r.from)}</span>`),
    ...filled.left.map(l => `<span class="form-card-k">${escapeHtml(l.label)}</span><span class="form-card-left">left for you</span><span class="form-card-src">${l.signature ? 'never filled' : 'not given'}</span>`),
    ...filled.refused.map(r => `<span class="form-card-k">${escapeHtml(r.label)}</span><span class="form-card-left">left for you</span><span class="form-card-src" title="${escapeHtml(r.why)}">did not fit</span>`),
  ];
  return (
    `<div class="form-card-head">${escapeHtml(filled.name)} · ${filled.filled} of ${plural(filled.total, 'field')} filled</div>` +
    `<div class="form-card-fields">${rows.join('')}</div>` +
    `<div class="form-card-foot"><button type="button" class="btn" data-open-file="${escapeHtml(filled.file)}">Open it</button><span class="form-card-note">The original stays as it was.</span></div>`
  );
}
