// Board "One look, one road" (B, the user 2026-10-21: "not like one button behaves one way, the other in a
// different way, one drop down works one way, the other in a different way"). Measured before: five ▾ menus
// that stayed open on Esc and a click away (two of them inside their card), four buttons that jumped to a new
// chat and sent at once, a "gold" button that is no kind of the page's family. This holds the page to one way.
import { describe, expect, test } from 'bun:test';
import { readFileSync, readdirSync } from 'node:fs';

const read = p => readFileSync(new URL(p, import.meta.url), 'utf8');
const sections = readdirSync(new URL('./sections/', import.meta.url)).filter(f => f.endsWith('.mjs') && !f.endsWith('.test.mjs'));
const source = Object.fromEntries([...sections.map(f => [`sections/${f}`, read(`./sections/${f}`)]), ['chat.js', read('./chat.js')]]);
const css = read('./style.css');

describe('one look, one road', () => {
  test('a button that needs a chat puts its words in the box below (the rail\'s putInBox); nothing sends or opens a chat by itself', () => {
    const chat = source['chat.js'];
    for (const hook of ['putInBox: text => putInBox(text)', 'onAsk: text => putInBox(text)']) expect(chat).toContain(hook);
    expect(chat).not.toMatch(/startChat|startJob|askInChat/);
    // Only the composer sends (Enter, the send button); only + New chat and Ctrl+L open a new chat.
    // The one exception (DESIGN.md, board H4 A2): a "Not sent" message's Send again, in chat.js.
    expect(chat.match(/requestSubmit\(/g)?.length ?? 0).toBe(2);
    expect(chat).toMatch(/if \(e\.key === 'Enter' && !e\.shiftKey\) \{\s*\n\s*e\.preventDefault\(\);\s*\n\s*\$form\.requestSubmit\(\);/);
    expect(chat).toMatch(/resend = message;\s*\n\s*\$form\.requestSubmit\(\);/);
    for (const [file, text] of Object.entries(source)) {
      if (file === 'chat.js') continue;
      expect(`${file}: ${/requestSubmit\(|newChat\.click\(|#new-chat/.test(text)}`).toBe(`${file}: false`);
    }
  });

  test('every ▾ menu is the one pop-up (popup.mjs): a file drawing a ▾ button opens it with attachMenu', () => {
    for (const [file, text] of Object.entries(source)) {
      // listbox.mjs is the list itself; bots.mjs's "Advanced ▾" opens a part of its form in place (a disclosure, not a menu).
      if (!/['"`>][^'"`<]*▾/.test(text) || file === 'sections/listbox.mjs' || file === 'sections/bots.mjs') continue;
      expect(`${file}: ${text.includes('attachMenu(')}`).toBe(`${file}: true`);
    }
    // And the menus inside a card are gone.
    expect(Object.values(source).join('\n')).not.toContain('apps-found-keep-menu');
    expect(css).not.toContain('.apps-found-keep-menu');
  });

  test('only the family\'s kinds: no "gold" button; links dressed as buttons carry no underline', () => {
    for (const [file, text] of Object.entries(source)) expect(`${file}: ${/\bgold"|btn gold|-btn gold/.test(text)}`).toBe(`${file}: false`);
    expect(css).not.toMatch(/\.(btn|context-notice-btn)\.gold/);
    expect(css).toMatch(/a\.btn[^{]*\{[^}]*text-decoration:\s*none/);
    // Found live (board "Prepare", 3): a person's page in its card was the browser's own dark blue on the dark card.
    expect(css).toMatch(/\.message \.content a, \.apps-found-kv a \{/);
  });

  test("Research's rows and chips, and Settings' tabs, answer as the family does (the same press, hover and focus)", () => {
    const family = css.slice(css.indexOf('one family of buttons, tabs and chips'));
    for (const cls of ['.research-depth button', '.research-chip', '.settings-tab']) expect(`${cls}: ${family.slice(0, 4000).includes(cls)}`).toBe(`${cls}: true`);
  });
});
