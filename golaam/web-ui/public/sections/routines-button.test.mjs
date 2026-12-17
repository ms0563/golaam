import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { ROUTINES_OPEN_KEY, routinesButtonHtml, routinesOpen } from './bot-chat.mjs';

// Board "Titles, panel, theme" (2026-11-26), item 2: the panel beside a bot's chat (Keeping an eye
// out and the routines, 290 px) was always open, so every chat with Golaam was narrower. It starts
// closed now; a chip above the message box opens it (round 2, B: the top bar did not sit well), the
// way a Studio project's chip shows its work; open or closed is kept.
const store = value => ({ getItem: key => (key === ROUTINES_OPEN_KEY ? value : null) });

describe("a bot's routines panel", () => {
  test('starts closed; opened only when the person opened it', () => {
    expect(routinesOpen(store(null))).toBe(false);
    expect(routinesOpen(store('0'))).toBe(false);
    expect(routinesOpen(store('1'))).toBe(true);
    expect(routinesOpen({ getItem: () => { throw new Error('blocked'); } })).toBe(false);
  });
  test("the chip: Show / Hide routines; on Golaam's chat its pill says if Golaam keeps an eye out, another bot's has none", () => {
    expect(routinesButtonHtml(true)).toBe('<span>Show <b>routines</b></span><span class="apps-track-pill is-on">eye on</span>');
    expect(routinesButtonHtml(false, true)).toBe('<span>Hide <b>routines</b></span><span class="apps-track-pill">eye off</span>');
    expect(routinesButtonHtml(undefined)).toBe('<span>Show <b>routines</b></span>');
  });
  test('the page: the chip sits above the message box, not in the top bar; opening a chat no longer opens the panel', () => {
    const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
    expect(html).toMatch(/<div class="workspace-bar">[\s\S]*?<div id="routines-bar" class="workspace-bar routines-bar" hidden>\s*<button id="bot-routines-btn" class="workspace-chip routines-chip"[^>]*aria-controls="bot-routines"/);
    const topBar = html.slice(html.indexOf('<div class="controls">'), html.indexOf('</header>'));
    expect(topBar).not.toContain('routines');
    const code = readFileSync(new URL('./bot-chat.mjs', import.meta.url), 'utf8');
    expect(code).not.toContain('$routines.hidden = false');
    expect(code).toContain("document.body.classList.toggle('with-routines', open)");
    // Over a section (Studio, Settings…) the panel never shows, so neither does its chip.
    const css = readFileSync(new URL('../style.css', import.meta.url), 'utf8');
    expect(css).toContain('body:has(#messages[hidden]) #routines-bar { display: none; }');
  });
});
