// ─────────────────────────────────────────────────────────────────────────────
// Applications: "You", the study profile (board "Applications: find, check,
// track", 3.1, step 2a), the words both screens show and the page's block
// ─────────────────────────────────────────────────────────────────────────────
// Saved by PUT /api/studies/you (routes/studies.mjs) in its own file. Each
// field is the student's own words, in any language; the line only joins them.
// The terminal's /applications uses youLine() and YOU_FIELDS too.
// ─────────────────────────────────────────────────────────────────────────────

/**
 * The fields, in the order the line reads them; `say` puts the words in the line. `wish`: what they are
 * after, set only by them here: the box (routes/understand.mjs) never fills it, since each question there
 * is about another place (found live: "where: MIT" saved from one question, later roads said "your
 * profile names MIT"). The others are facts about them, which the box may fill when empty.
 */
export const YOU_FIELDS = [
  { key: 'citizenship', label: 'Citizen of', example: 'e.g. Bangladesh', say: v => `Citizen of ${v}` },
  { key: 'now', label: 'Now', example: 'e.g. finishing HSC (science) in 2027', say: v => v },
  { key: 'results', label: 'Results', example: 'e.g. GPA 5.0, or CGPA 3.6 of 4', say: v => v },
  { key: 'tests', label: 'Tests', example: 'e.g. IELTS 7.0; SAT not taken yet', say: v => v },
  { key: 'want', label: 'Looking for', example: 'e.g. an undergraduate degree', say: v => `looking for ${v}`, wish: true },
  { key: 'field', label: 'Subject', example: 'e.g. Computer Science', say: v => v, wish: true },
  { key: 'where', label: 'Where', example: 'e.g. the USA or Canada', say: v => `in ${v}`, wish: true },
  // "start: …", not "from …": the words are the student's own ("A gap year" read as "from A gap year").
  { key: 'when', label: 'Starting', example: 'e.g. autumn 2028', say: v => `start: ${v}`, wish: true },
  { key: 'budget', label: 'Budget', example: 'e.g. about $20,000 a year', say: v => `budget ${v}` },
];

/** "Citizen of Bangladesh · finishing HSC in 2027 · …"; '' when nothing is saved. */
export function youLine(you) {
  return YOU_FIELDS.filter(f => typeof you?.[f.key] === 'string' && you[f.key].trim()).map(f => f.say(you[f.key].trim())).join(' · ');
}

const EMPTY = 'Nothing yet. Add what you like here, or just ask in the box: Golaam asks for what it needs.';

/** The page's block: the line and Change; Change opens the fields in place. */
export function createYou({ host, fetcher = fetch }) {
  let you = {};
  let editing = false;
  let error = '';

  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  }

  function draw() {
    if (!host) return;
    host.textContent = '';
    if (!editing) {
      const line = youLine(you);
      host.append(el('div', line ? 'you-line' : 'you-line is-empty', line || EMPTY));
      const row = el('div', 'you-row');
      row.append(el('span', 'you-note', 'Your own words, in any language. Saved on this computer, beside Job search\'s profile.'));
      const change = el('button', 'btn ghost you-change', line ? 'Change' : 'Add');
      change.type = 'button';
      change.addEventListener('click', () => { editing = true; error = ''; draw(); host.querySelector('input')?.focus(); });
      row.append(change);
      host.append(row);
      return;
    }
    const form = el('form', 'you-form');
    for (const f of YOU_FIELDS) {
      const label = el('label', 'you-field');
      label.append(el('span', 'you-label', f.label));
      const input = el('input', 'you-input');
      input.id = `you-${f.key}`;
      input.name = f.key;
      input.maxLength = 200;
      input.placeholder = f.example;
      input.value = you[f.key] ?? '';
      label.append(input);
      form.append(label);
    }
    if (error) form.append(el('div', 'you-error', error));
    const row = el('div', 'you-row');
    const save = el('button', 'btn primary', 'Save');
    save.type = 'submit';
    const cancel = el('button', 'btn ghost', 'Cancel');
    cancel.type = 'button';
    cancel.addEventListener('click', () => { editing = false; draw(); });
    row.append(save, cancel);
    form.append(row);
    form.addEventListener('submit', async e => {
      e.preventDefault();
      const fields = Object.fromEntries(YOU_FIELDS.map(f => [f.key, form.elements[f.key].value]));
      try {
        const a = await (await fetcher('/api/studies/you', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(fields) })).json();
        if (!a.ok) { error = a.error ?? 'That did not save.'; draw(); return; }
        you = a.you;
        editing = false;
        error = '';
      } catch (err) {
        error = `That did not save: ${err.message}`;
      }
      draw();
    });
    form.addEventListener('keydown', e => { if (e.key === 'Escape') { e.stopPropagation(); editing = false; draw(); } });
    host.append(form);
  }

  async function refresh() {
    try {
      const a = await (await fetcher('/api/studies/you')).json();
      if (a.ok && !editing) { you = a.you ?? {}; draw(); }
    } catch { /* keep what is drawn */ }
  }

  return { refresh, you: () => you };
}
