import { describe, expect, test } from 'bun:test';
import { escapeHtml } from '../chat-format.mjs';
import { fieldsAnswer, filledAnswer, formCardHtml, formStep, parseFilled } from './form-fill.mjs';

// Board "A form by email, filled" (5.2): the words written for the model, read back for both screens.

const DONE = {
  ok: true,
  file: 'C:\\Users\\ana\\Golaam\\deposit-form (filled).pdf',
  original: 'C:\\Users\\ana\\Golaam\\deposit-form.pdf',
  pages: 2,
  total: 6,
  filled: [
    { field: 'f1_01', label: 'Tenant name', value: 'Ana Rahman', from: 'your profile' },
    { field: 'amount', label: 'Deposit amount', value: '£900', from: "Sarah's email" },
    { field: 'agree', label: 'I agree to £700', value: true, from: 'you, earlier' },
  ],
  left: [{ field: 'Sig1', label: 'Signature', why: 'signature' }, { field: 'moved', label: 'Moved out', why: 'not given' }],
  refused: [{ field: 'title', label: 'Title', why: '"Prof" is not one of its choices ("Mr", "Ms")' }],
  stripped: 2,
};

describe('a filled form in words', () => {
  test('for the model: where the copy is, what was filled and from where, what is left, what did not fit', () => {
    expect(filledAnswer(DONE)).toBe([
      'Filled a copy: C:\\Users\\ana\\Golaam\\deposit-form (filled).pdf · 2 pages · 3 of 6 fields filled. The original was not changed.',
      'Filled:',
      '- Tenant name = Ana Rahman [your profile]',
      "- Deposit amount = £900 [Sarah's email]",
      '- I agree to £700 = ticked [you, earlier]',
      'Left for the user:',
      '- Signature: a signature, never filled: the user signs it',
      '- Moved out: not given',
      'Not filled:',
      '- Title: "Prof" is not one of its choices ("Mr", "Ms")',
      'What the form would run (2 scripts) was taken out of the copy.',
      'To add or change values, fill this copy (C:\\Users\\ana\\Golaam\\deposit-form (filled).pdf), not the original: its values are kept.',
    ].join('\n'));
    // Found live: a second fill on the original made a second, half-filled copy. Nothing left: no such line.
    expect(filledAnswer({ ...DONE, left: [{ field: 'Sig1', label: 'Signature', why: 'signature' }], refused: [] })).not.toContain('To add or change values');
  });

  test('read back, the same parts', () => {
    expect(parseFilled(filledAnswer(DONE))).toEqual({
      file: DONE.file, name: 'deposit-form (filled).pdf', pages: 2, filled: 3, total: 6,
      rows: [{ label: 'Tenant name', value: 'Ana Rahman', from: 'your profile' }, { label: 'Deposit amount', value: '£900', from: "Sarah's email" }, { label: 'I agree to £700', value: 'ticked', from: 'you, earlier' }],
      left: [{ label: 'Signature', signature: true, why: 'a signature, never filled: the user signs it' }, { label: 'Moved out', signature: false, why: 'not given' }],
      refused: [{ label: 'Title', why: '"Prof" is not one of its choices ("Mr", "Ms")' }],
    });
    expect(parseFilled('Sent to x')).toBeNull();
  });

  test("the step's line on both screens", () => {
    expect(formStep({ action: 'fields', file: 'C:/w/deposit-form.pdf' })).toEqual({ text: 'read deposit-form.pdf', tail: '' });
    expect(formStep({ action: 'fields', file: 'C:/w/deposit-form.pdf' }, 'deposit-form.pdf: a form with 14 fields on 2 pages, in the order they are on the page.')).toEqual({ text: 'the form: 14 fields', tail: '' });
    expect(formStep({ action: 'fill', file: 'C:/w/deposit-form.pdf' }, filledAnswer(DONE))).toEqual({ text: 'filled deposit-form (filled).pdf', tail: '3 of 6 · signature left for you' });
    expect(formStep({ action: 'fill', file: 'C:/w/scan.pdf' }, 'scan.pdf has no fields to fill (1 page): perhaps a scan.')).toEqual({ text: 'scan.pdf: no fields to fill', tail: '' });
  });

  test("the page's card: each value and its source, the signature left for you, Open it; a form's words shown as words", () => {
    const html = formCardHtml(parseFilled(filledAnswer(DONE)), escapeHtml);
    expect(html).toContain('<div class="form-card-head">deposit-form (filled).pdf · 3 of 6 fields filled</div>');
    expect(html).toContain('<span class="form-card-k">Tenant name</span><span>Ana Rahman</span><span class="form-card-src">your profile</span>');
    expect(html).toContain('<span class="form-card-k">I agree to £700</span><span>☑</span>');
    expect(html).toContain('<span class="form-card-k">Signature</span><span class="form-card-left">left for you</span><span class="form-card-src">never filled</span>');
    expect(html).toContain('data-open-file="C:\\Users\\ana\\Golaam\\deposit-form (filled).pdf">Open it</button>');
    expect(html).toContain('The original stays as it was.');
    const evil = formCardHtml(parseFilled(filledAnswer({ ...DONE, filled: [{ field: 'x', label: '<img src=x onerror=alert(1)>', value: '<b>', from: 'x' }], left: [], refused: [] })), escapeHtml);
    expect(evil).not.toContain('<img');
    expect(evil).not.toContain('<b>');
  });

  test('the fields, for the model; no fields: said, with the answers offered as a document (F3a)', () => {
    const read = { ok: true, pages: 2, fields: [
      { name: 'f1_01', kind: 'text', label: 'Tenant name', page: 1, required: true },
      { name: 'code', kind: 'text', maxLength: 8, page: 1 },
      { name: 'agree', kind: 'checkbox', value: false, page: 1 },
      { name: 'title', kind: 'choice', options: ['Mr', 'Ms'], value: 'Ms', page: 1 },
      { name: 'Sig1', kind: 'signature', page: 2 },
    ] };
    expect(fieldsAnswer(read, 'C:/w/deposit-form.pdf')).toBe([
      'deposit-form.pdf: a form with 5 fields on 2 pages, in the order they are on the page.',
      '- "f1_01" ("Tenant name") · text · required · page 1',
      '- "code" · text, at most 8 characters · page 1',
      '- "agree" · a box to tick (now not ticked) · page 1',
      '- "title" · a choice: "Mr", "Ms" · now: "Ms" · page 1',
      '- "Sig1" · a signature: never filled, the user signs it · page 2',
    ].join('\n'));
    expect(fieldsAnswer({ ok: false, noFields: true, error: 'scan.pdf has no fields to fill (1 page).' })).toBe('scan.pdf has no fields to fill (1 page). Offer the user the answers as a short document (MakeDocument) to send beside it.');
  });
});
