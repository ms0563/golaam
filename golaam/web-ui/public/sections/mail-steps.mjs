// ─────────────────────────────────────────────────────────────────────────────
// A Mail step in words (board "Mail at the desk", step 4)
// ─────────────────────────────────────────────────────────────────────────────
// What the Mail tool did, from its input and, once it is done, its answer's own
// words (golaam/plugins/mail.mjs): "search from Sarah Khan, since 2026-10-01 ·
// 2 found", "read “Deposit” (21 Oct 2026) · sender confirmed by your mail
// provider", "a reply to sarah@… · asking you". One function for both screens:
// the Next page's step line (tool-views.mjs describeStep) and the Next
// terminal's (the plugin gives it as the step's metadata).
// ─────────────────────────────────────────────────────────────────────────────

const list = v => (Array.isArray(v) ? v : typeof v === 'string' ? v.split(/[,;]/) : []).map(s => String(s).trim()).filter(Boolean);
const FOLDER = { sent: 'what you sent', all: 'all your mail' };

/** { text, tail } for a Mail step; `result` is the tool's answer ('' while it runs). */
export function mailStep(input = {}, result = '') {
  const out = String(result ?? '');
  const to = list(input.to)[0] ?? '';
  const toInResult = /(?:^|\s)to ([^\s,:]+@[^\s,:]+)/.exec(out)?.[1] ?? '';
  if (input.action === 'search') {
    const parts = [FOLDER[input.folder] ? `search ${FOLDER[input.folder]}` : 'search'];
    if (input.from) parts[0] += ` from ${input.from}`;
    if (input.to) parts[0] += ` to ${to}`;
    if (input.subject) parts[0] += ` about “${input.subject}”`;
    if (input.words) parts[0] += ` for “${input.words}”`;
    if (input.since) parts.push(`since ${input.since}`);
    if (input.before) parts.push(`before ${input.before}`);
    const found = /^(\d+) found/.exec(out)?.[1];
    return { text: parts.join(', '), tail: found ? `${found} found` : /^Nothing found/.test(out) ? 'nothing found' : '' };
  }
  if (input.action === 'read') {
    const subject = /^Subject: (.*)$/m.exec(out)?.[1];
    const date = /^Date: (.*)$/m.exec(out)?.[1];
    const sender = /\((sender (?:not )?confirmed by your mail provider)\)/.exec(out)?.[1] ?? '';
    return { text: subject ? `read “${subject}”${date ? ` (${date})` : ''}` : 'read an email', tail: sender };
  }
  if (input.action === 'save_attachment') {
    // Board 5.2: "saved deposit-form.pdf · 2 pages", the name it was saved under.
    const saved = /^Saved (.+) \(([^()]*)\) in this chat's folder/.exec(out);
    return saved ? { text: `saved ${saved[1]}`, tail: /\d+ pages?/.exec(saved[2])?.[0] ?? '' } : { text: `save ${input.attachment ?? 'an attachment'}`, tail: '' };
  }
  const who = to || toInResult;
  if (input.action === 'draft') {
    return { text: `draft ${input.reply_to ? 'a reply' : 'an email'}${who ? ` to ${who}` : ''}`, tail: /^Saved in your Drafts/.test(out) ? 'in your Drafts' : '' };
  }
  if (input.action === 'send') {
    const tail = !out ? 'asking you' : /^Sent to/.test(out) ? 'sent' : /kept in your Drafts/.test(out) ? 'kept in your Drafts' : /wants it changed/.test(out) ? 'not sent: to be changed' : '';
    return { text: `${input.reply_to ? 'a reply' : 'an email'}${who ? ` to ${who}` : ''}`, tail };
  }
  return { text: String(input.action ?? ''), tail: '' };
}
