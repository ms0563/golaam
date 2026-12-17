import { describe, expect, test } from 'bun:test';
import { mailStep } from './mail-steps.mjs';

// Board "Mail at the desk": a Mail step in words, the same on the Next page and the Next terminal.
describe("a Mail step's line", () => {
  test('a search: who and since when; how many were found', () => {
    expect(mailStep({ action: 'search', from: 'Sarah Khan', since: '2026-10-01' }, '')).toEqual({ text: 'search from Sarah Khan, since 2026-10-01', tail: '' });
    expect(mailStep({ action: 'search', from: 'Sarah Khan' }, '2 found in INBOX, newest first:\n1. …')).toEqual({ text: 'search from Sarah Khan', tail: '2 found' });
    expect(mailStep({ action: 'search', words: 'visa', folder: 'sent' }, 'Nothing found in [Gmail]/Sent Mail.').tail).toBe('nothing found');
    expect(mailStep({ action: 'search', words: 'visa', folder: 'sent' }, '').text).toBe('search what you sent for “visa”');
  });

  test('a read: the subject and the day, and whether the sender is confirmed', () => {
    const out = 'From: Sarah Khan <s@k.example> (sender confirmed by your mail provider)\nTo: ana\nDate: 21 Oct 2026\nSubject: Deposit, your instructions\nid: X';
    expect(mailStep({ action: 'read', id: 'X' }, '')).toEqual({ text: 'read an email', tail: '' });
    expect(mailStep({ action: 'read', id: 'X' }, out)).toEqual({ text: 'read “Deposit, your instructions” (21 Oct 2026)', tail: 'sender confirmed by your mail provider' });
    expect(mailStep({ action: 'read', id: 'X' }, out.replace('sender confirmed', 'sender not confirmed')).tail).toBe('sender not confirmed by your mail provider');
  });

  test('a draft and a send: to whom, a reply, asking you, and how it ended', () => {
    expect(mailStep({ action: 'draft', reply_to: 'X' }, 'Saved in your Drafts ([Gmail]/Drafts): to sarah.khan@khanlee.example, "Re: Deposit". Nothing was sent.')).toEqual({ text: 'draft a reply to sarah.khan@khanlee.example', tail: 'in your Drafts' });
    expect(mailStep({ action: 'send', reply_to: 'X' }, '')).toEqual({ text: 'a reply', tail: 'asking you' });
    expect(mailStep({ action: 'send', to: ['bo@x.example'] }, '')).toEqual({ text: 'an email to bo@x.example', tail: 'asking you' });
    expect(mailStep({ action: 'send', reply_to: 'X' }, 'Sent to sarah.khan@khanlee.example: "Re: Deposit". It is in your Sent folder.')).toEqual({ text: 'a reply to sarah.khan@khanlee.example', tail: 'sent' });
    expect(mailStep({ action: 'send', reply_to: 'X' }, 'Not sent (the user did not send it): it is kept in your Drafts ([Gmail]/Drafts), to sarah.khan@khanlee.example, "Re: Deposit".')).toEqual({ text: 'a reply to sarah.khan@khanlee.example', tail: 'kept in your Drafts' });
    expect(mailStep({ action: 'send', to: 'bo@x.example' }, 'Not sent. The user wants it changed: say 800').tail).toBe('not sent: to be changed');
  });
});
