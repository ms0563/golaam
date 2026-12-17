import { expect, test } from 'bun:test';
import { BROWSER_REAL as MODES_BROWSER_REAL, SIGNED_IN as MODES_SIGNED_IN } from '../web-ui/routes/opencode-modes.mjs';
import { BROWSER_REAL, SIGNED_IN, runBrowser } from './browser.mjs';

const action = async args => ({ ok: true, message: `Tab ab12 · Jobs · https://jobs.example\n\n[e3] button "Apply" (${args.action})`, tab: 'ab12' });

test('reading needs no question', async () => {
  let asked = 0;
  const out = await runBrowser({ action: 'open', url: 'jobs.example' }, { ask: async () => { asked++; } }, { permission: async () => ({ behavior: 'allow' }), action });
  expect(out).toContain('Tab ab12');
  expect(asked).toBe(0);
});

test('acting asks first, on the Browser card with its question; a no stops it', async () => {
  const asks = [];
  const permission = async () => ({ behavior: 'ask', question: 'Click "Apply" on jobs.example?', what: 'click "Apply"', host: 'jobs.example', real: [] });
  const yes = await runBrowser({ action: 'click', ref: 'e3', step: 'Applying' }, { ask: async a => { asks.push(a); } }, { permission, action });
  expect(yes).toContain('(click)');
  expect(asks[0]).toEqual({
    permission: 'browser', patterns: ['jobs.example'], always: ['jobs.example'],
    metadata: {
      card: { toolName: 'Browser', input: { action: 'click', ref: 'e3', step: 'Applying', question: 'Click "Apply" on jobs.example?' } },
      // The Next terminal's card names the step (packages/tui ask-words.ts "browser").
      browserAsk: { what: 'click "Apply"', on: 'jobs.example', step: 'Applying' },
    },
  });
  const no = await runBrowser({ action: 'click', ref: 'e3' }, { ask: async () => { throw new Error('rejected'); } }, { permission, action });
  expect(no).toBe('The user did not allow this step. Do not try another way to do the same thing.');
});

test('a password field is refused before anything; a screenshot comes back as a picture', async () => {
  expect(await runBrowser({ action: 'type', ref: 'e1', text: 'x' }, { ask: async () => {} }, { permission: async () => ({ behavior: 'deny', message: 'Golaam never types into a password field.' }), action })).toBe('Golaam never types into a password field.');
  const shot = await runBrowser({ action: 'screenshot' }, { ask: async () => {} }, { permission: async () => ({ behavior: 'allow' }), action: async () => ({ ok: true, message: 'Tab ab12', tab: 'ab12', image: { base64: 'QUJD', type: 'image/jpeg' } }) });
  expect(shot).toEqual({ output: 'Tab ab12', attachments: [{ type: 'file', mime: 'image/jpeg', url: 'data:image/jpeg;base64,QUJD', filename: 'ab12.jpg' }] });
});

// Board H1: a step for real asks on its own permission, in every mode, never "always".
test('a step for real: its own ask with its reasons, a yes answers the site’s "Are you sure?"', async () => {
  expect(BROWSER_REAL).toBe(MODES_BROWSER_REAL);
  const asks = [];
  const done = [];
  const permission = async () => ({ behavior: 'ask', question: 'Click “Place order” on shop.example?', what: 'click “Place order”', host: 'shop.example', real: ['Golaam says: places the order', 'This page takes card details'] });
  const act = async (args, options) => { done.push(options); return { ok: true, message: 'Tab ab12 · Done', tab: 'ab12' }; };
  const args = { action: 'click', ref: 'e3', step: 'Ordering', for_real: 'places the order' };
  expect(await runBrowser(args, { ask: async a => { asks.push(a); } }, { permission, action: act })).toBe('Tab ab12 · Done');
  expect(asks[0]).toEqual({
    permission: BROWSER_REAL, patterns: ['shop.example'], always: [],
    metadata: {
      card: { toolName: 'Browser', input: { ...args, question: 'Click “Place order” on shop.example?', real: ['Golaam says: places the order', 'This page takes card details'] } },
      askCard: {
        lead: 'For real',
        what: 'click “Place order”',
        lines: ['on shop.example', 'Golaam says: places the order', 'This page takes card details'],
        answers: { once: 'Yes, do it', no: 'No', tell: 'No, and tell Golaam what to do instead' },
      },
    },
  });
  expect(done).toEqual([{ confirmed: true }]);
});

test('a step for real not allowed: why, in words the model can act on', async () => {
  const permission = async () => ({ behavior: 'ask', question: 'Q?', what: 'click “Pay”', host: 'shop.example', real: ['It sends this page’s form to shop.example'] });
  const refuse = err => ({ ask: async () => { throw err; } });
  const act = async () => { throw new Error('must not act'); };
  expect(await runBrowser({ action: 'click', ref: 'e1' }, refuse(Object.assign(new Error('x'), { _tag: 'PermissionRejectedError' })), { permission, action: act }))
    .toBe('The user did not allow this step. Do not try another way to do the same thing.');
  expect(await runBrowser({ action: 'click', ref: 'e1' }, refuse(Object.assign(new Error('x'), { _tag: 'PermissionCorrectedError', feedback: 'use the cheaper one' })), { permission, action: act }))
    .toBe('Not done. The user said: use the cheaper one');
  expect(await runBrowser({ action: 'click', ref: 'e1' }, refuse(Object.assign(new Error('x'), { _tag: 'PermissionDeniedError' })), { permission, action: act }))
    .toMatch(/^Not done: this step does something for real/);
});

// Security review H2: a step on a site you are signed in to is asked under its own pattern, which Bypass
// asks about too (opencode-modes.mjs); every other mode asks for every browser step already.
test('a step on a site you are signed in to is marked in its pattern; others as before', async () => {
  const asks = [];
  const verdict = signedIn => async () => ({ behavior: 'ask', question: 'Click "Send" on mail.example?', what: 'click "Send"', host: 'mail.example', real: [], ...(signedIn ? { signedIn: true } : {}) });
  await runBrowser({ action: 'click', ref: 'e3' }, { ask: async a => { asks.push(a); } }, { permission: verdict(true), action });
  await runBrowser({ action: 'click', ref: 'e3' }, { ask: async a => { asks.push(a); } }, { permission: verdict(false), action });
  expect(asks.map(a => [a.permission, a.patterns, a.always])).toEqual([
    ['browser', ['signed-in:mail.example'], ['signed-in:mail.example']],
    ['browser', ['mail.example'], ['mail.example']],
  ]);
});

test("the signed-in mark is the same word in the plugin and in the modes", () => {
  expect(SIGNED_IN).toBe(MODES_SIGNED_IN);
});
