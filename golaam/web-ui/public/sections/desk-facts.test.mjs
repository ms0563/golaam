import { describe, expect, test } from 'bun:test';
import { deskFactsHtml, factHtml, factShown } from './desk-facts.mjs';
import { eyeCardHtml } from './bot-chat.mjs';

// Board "One Golaam: the front desk", step 1: under Golaam's words, the code's facts; its side panel's card.
const fact = (over = {}) => ({ noticeId: 'n_a_000001', title: 'TU Delft invited you', quote: 'an interview on 4 November', from: 'TU Delft Admissions', date: '2026-10-21T09:00:00.000Z', confirmed: true, changed: 'MSc Water Management → invited to an interview', undoable: true, link: 'https://mail.google.com/mail/?authuser=a#search/rfc822msgid:x', ...over });

describe('the facts under Golaam\'s words', () => {
  test('the email\'s sentence, who and when, the sender confirmed; what changed, Undo, the email', () => {
    const html = factHtml(fact());
    expect(html).toContain('“an interview on 4 November” · TU Delft Admissions, ');
    expect(html).toContain('sender confirmed by its mail server');
    expect(html).toContain('Tracking changed: MSc Water Management → invited to an interview');
    expect(html).toContain('<button type="button" class="link-btn" data-desk-undo="n_a_000001">Undo</button>');
    expect(html).toContain('<a class="link-btn" href="https://mail.google.com/mail/?authuser=a#search/rfc822msgid:x" target="_blank" rel="noopener noreferrer">Open the email ↗</a>');
  });

  test('not confirmed: said in warning colour, and that Tracking was not changed', () => {
    const html = factHtml(fact({ confirmed: false, changed: undefined, undoable: false, unconfirmed: true, link: undefined }));
    expect(html).toContain('<span class="desk-fact-warn">not confirmed by its mail server</span>');
    expect(html).toContain('Tracking not changed: the sender was not confirmed');
    expect(html).not.toContain('data-desk-undo');
  });

  test('undone: says so, with no Undo button', () => {
    const html = factHtml(fact({ undone: true, undoable: false }));
    expect(html).toContain('<span class="desk-fact-undone">Undone</span>');
    expect(html).not.toContain('data-desk-undo');
  });

  test('a reminder\'s title is in the words already: no line; strangers\' words are escaped', () => {
    expect(factShown({ noticeId: 'n', title: '7 days left: DAAD' })).toBe(false);
    expect(deskFactsHtml([{ noticeId: 'n', title: 'x' }])).toBe('');
    expect(deskFactsHtml([fact({ quote: '<img src=x onerror=alert(1)>' })])).not.toContain('<img');
  });
});

describe('Golaam\'s "Keeping an eye out" card', () => {
  const now = new Date(2026, 9, 22, 14, 0).getTime();
  const hb = { enabled: true, everyMinutes: 180, activeHours: { start: '08:00', end: '22:00' }, briefing: { enabled: true, at: '08:00' }, schedule: { state: { lastRunAt: new Date(2026, 9, 22, 13, 5).getTime() }, nextRunAt: new Date(2026, 9, 22, 16, 5).getTime() } };

  test('on: what it reads, how often and when, last and next, the briefing; Look now and Settings', () => {
    const html = eyeCardHtml(hb, { account: { address: 'ana.rahman@gmail.com' } }, now);
    expect(html).toContain('Keeping an eye out');
    expect(html).toContain('Your mail (ana.rahman@gmail.com), what you track, your list · every 3 hours · 08:00–22:00 · looked ');
    expect(html).toContain('Daily briefing at 08:00, on days with something to say');
    expect(html).toContain('data-eye-now');
    expect(html).toContain('data-open-settings="background"');
  });

  test('no mailbox yet, no briefing; off: a line and Settings only', () => {
    expect(eyeCardHtml({ ...hb, briefing: { enabled: false, at: '08:00' } }, { account: null }, now)).toContain('Your mail: not set');
    expect(eyeCardHtml({ ...hb, briefing: { enabled: false, at: '08:00' } }, null, now)).toContain('No daily briefing');
    const off = eyeCardHtml({ ...hb, enabled: false }, null, now);
    expect(off).toContain('Golaam is not keeping an eye out');
    expect(off).not.toContain('data-eye-now');
  });
});
