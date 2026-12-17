import { describe, expect, test } from 'bun:test';
import { attachedWords, emailCardHtml, emailDoneLine } from './send-email.mjs';

// Board "Mail at the desk" (step 4): the Next page's "Send this email?" card, as drawn.
const INPUT = {
  from: 'ana.rahman@uni.example',
  to: ['sarah.khan@khanlee.example'],
  cc: [],
  subject: 'Re: Deposit, your instructions',
  text: 'Dear Ms Khan,\n\nI would settle at £750.\n\nAna Rahman',
  inReplyTo: 'Deposit, your instructions',
};

describe('the "Send this email?" card', () => {
  test('the exact email: who it goes to, the subject, who it is from, every word', () => {
    const html = emailCardHtml(INPUT);
    expect(html).toContain('<b class="perm-card-title">Send this email?</b>');
    expect(html).toContain('<dt>To</dt><dd>sarah.khan@khanlee.example</dd>');
    expect(html).toContain('<dt>Subject</dt><dd>Re: Deposit, your instructions</dd>');
    expect(html).toContain('<dt>From</dt><dd>ana.rahman@uni.example · a reply to “Deposit, your instructions”</dd>');
    expect(html).not.toContain('<dt>Cc</dt>');
    expect(html).toContain('<div class="perm-card-mailbody">Dear Ms Khan,\n\nI would settle at £750.\n\nAna Rahman</div>');
  });

  test('Send, Change it, Keep as a draft; never "Always allow"; Esc keeps it', () => {
    const html = emailCardHtml(INPUT);
    const buttons = [...html.matchAll(/<button class="([^"]+)"[^>]*>([^<]+)<\/button>/g)].map(m => [m[1], m[2]]);
    // Board 7: the no first, the yes on the right, as on every card.
    expect(buttons).toEqual([['btn perm-no', 'Keep as a draft'], ['btn perm-change', 'Change it'], ['btn primary perm-yes', 'Send']]);
    expect(html).toContain('for yes');
    expect(html).not.toContain('Always');
    expect(html).toContain('Esc</span> keeps it as a draft');
  });

  test('copied in, and what an email says, shown as words, never as the page', () => {
    const html = emailCardHtml({ ...INPUT, cc: ['bo@x.example', 'cy@x.example'], subject: '<img src=x onerror=alert(1)>', text: '</div><script>x</script>' });
    expect(html).toContain('<dt>Cc</dt><dd>bo@x.example, cy@x.example</dd>');
    expect(html).not.toContain('<img');
    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;script&gt;');
  });

  test('what is attached (board 5.2): its name, pages and size, after the subject', () => {
    const html = emailCardHtml({ ...INPUT, attachments: [{ filename: 'deposit-form (filled).pdf', size: 188416, pages: 2 }, { filename: 'notes.txt', size: 812 }] });
    expect(html).toContain('<dt>Subject</dt><dd>Re: Deposit, your instructions</dd><dt>Attached</dt><dd>deposit-form (filled).pdf · 2 pages · 184 KB, notes.txt · 812 bytes</dd><dt>From</dt>');
    expect(emailCardHtml(INPUT)).not.toContain('Attached');
    expect(attachedWords({ filename: 'a.pdf', size: 1024 * 1024 * 2.4, pages: 1 })).toBe('a.pdf · 1 page · 2.4 MB');
  });

  test('once answered, one line says what happened', () => {
    expect(emailDoneLine('allow', INPUT)).toBe('Sending to sarah.khan@khanlee.example: “Re: Deposit, your instructions”');
    expect(emailDoneLine('deny', INPUT)).toBe('Kept as a draft: “Re: Deposit, your instructions”');
    expect(emailDoneLine('change', INPUT)).toBe('Not sent: say what to change');
  });
});
