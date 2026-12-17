import { describe, expect, test } from 'bun:test';
import { MAIL_PAGE_NOTE, mailLine } from './your-mail.mjs';

// Board "Mail at the desk" (step 4, M2a): Settings › Your mail, as drawn.
describe('Settings › Your mail', () => {
  test('the note says what every chat may do, and that sending waits for your yes', () => {
    expect(MAIL_PAGE_NOTE).toBe('Any mailbox, with an app password. Every chat can search and read it, and draft replies in your Drafts folder. Golaam sends only after you have seen the email and said yes, whatever your mode.');
  });

  test('a saved mailbox in one line: where it reads, where it sends, what it may do', () => {
    expect(mailLine({ address: 'me@uni.example', host: 'imap.uni.example', port: 993 }, { host: 'smtp.uni.example', port: 465 })).toBe('imap.uni.example · smtp.uni.example · reads, drafts · sends on your yes');
    expect(mailLine({ address: 'me@uni.example', host: '127.0.0.1', port: 1143 }, { host: '127.0.0.1', port: 2525 })).toBe('127.0.0.1:1143 · 127.0.0.1:2525 · reads, drafts · sends on your yes');
    // No sending server known: it can read and draft; it says what to set.
    expect(mailLine({ address: 'me@uni.example', host: 'imap.uni.example', port: 993 }, null)).toBe('imap.uni.example · reads, drafts · no sending server: Change to add it');
    expect(mailLine(null, null)).toBe('');
  });
});
