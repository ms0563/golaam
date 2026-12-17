import { describe, expect, test } from 'bun:test';
import { answerKey, factsHtml, holdAsk, keysHint, onAnswerKey, realParts, saysHtml, wake } from './trust.mjs';

// Board 7, the trust card: what every ask card in the chat shares.
describe('the trust card', () => {
  test('the keys: Esc and what it does there; Ctrl+Enter (⌘ Enter on a Mac) for yes', () => {
    expect(keysHint('for no', { mac: false })).toBe('<span class="trust-note"><span class="trust-key">Esc</span> for no · <span class="trust-key">Ctrl+Enter</span> for yes</span>');
    expect(keysHint('keeps it as a draft', { mac: true })).toContain('</span> keeps it as a draft · <span class="trust-key">⌘ Enter</span> for yes');
  });

  test('the facts Golaam checked: empty ones left out, every word shown as words', () => {
    expect(factsHtml([['In', '~/shop'], ['To', '']])).toBe('<dl class="trust-facts"><dt>In</dt><dd>~/shop</dd></dl>');
    expect(factsHtml([['In', '']])).toBe('');
    expect(factsHtml([['On', '<b>x</b>']])).toContain('&lt;b&gt;');
  });

  test('what the AI says is marked as its own, on one line; nothing when it said nothing', () => {
    expect(saysHtml('removes   the\nbuild <i>folders</i>')).toBe('<div class="trust-says"><b>Golaam says:</b> removes the build &lt;i&gt;folders&lt;/i&gt;</div>');
    expect(saysHtml('  ')).toBe('');
    expect(saysHtml(undefined)).toBe('');
  });

  test("a step for real's reasons: the AI's apart from what Golaam's code read", () => {
    expect(realParts(['Golaam says: places the order', 'This page takes card details', 7])).toEqual({ says: 'places the order', checked: ['This page takes card details'] });
    expect(realParts(['This page takes card details'])).toEqual({ says: '', checked: ['This page takes card details'] });
    expect(realParts(null)).toEqual({ says: '', checked: [] });
  });

  test('the yes sleeps half a second, then wakes', () => {
    const button = () => { const cls = new Set(); return { disabled: false, classList: { add: c => cls.add(c), remove: c => cls.delete(c), has: c => cls.has(c) } }; };
    const yes = button();
    const always = button();
    let wakeUp = null;
    let after = 0;
    wake([yes, always, null], { later: (fn, ms) => { wakeUp = fn; after = ms; } });
    expect(after).toBe(500);
    expect([yes.disabled, always.disabled, yes.classList.has('trust-wake')]).toEqual([true, true, true]);
    wakeUp();
    expect([yes.disabled, always.disabled, yes.classList.has('trust-wake')]).toEqual([false, false, false]);
  });

  // The user's choice (2026-11-04): plain Enter sends a message, Ctrl+Enter (⌘ Enter) says yes, Esc says no.
  test('the newest ask: Esc says no, Ctrl+Enter or ⌘ Enter presses its awake yes; plain Enter never; never from a field being typed in', () => {
    const key = (target, k, mods = {}) => ({ key: k, target, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...mods, prevented: false, stopped: false, preventDefault() { this.prevented = true; }, stopImmediatePropagation() { this.stopped = true; } });
    const page = { id: '', closest: () => null };
    const box = { id: 'input', closest: () => box };
    const field = { id: 'search', closest: () => field };
    const yesButton = () => ({ disabled: false, clicks: 0, click() { this.clicks += 1; } });
    expect(answerKey(key(page, 'Escape'))).toBe(null); // nothing open
    const said = [];
    const yesA = yesButton();
    const yesB = yesButton();
    const releaseA = holdAsk('a', () => said.push('no a'), yesA);
    const releaseB = holdAsk('b', () => said.push('no b'), yesB);
    expect(answerKey(key(box, 'Enter'))).toBe(null); // plain Enter: the message box sends
    expect(answerKey(key(box, 'Enter', { shiftKey: true, ctrlKey: true }))).toBe(null);
    expect(answerKey(key(field, 'Escape'))).toBe(null);
    expect(answerKey(key(field, 'Enter', { ctrlKey: true }))).toBe(null);
    // A yes still asleep is never pressed.
    yesB.disabled = true;
    onAnswerKey(key(box, 'Enter', { ctrlKey: true }));
    expect(yesB.clicks).toBe(0);
    yesB.disabled = false;
    const e = key(box, 'Enter', { ctrlKey: true });
    onAnswerKey(e);
    expect([yesB.clicks, yesA.clicks]).toEqual([1, 0]);
    expect([e.prevented, e.stopped]).toEqual([true, true]); // never also sends the message
    onAnswerKey(key(page, 'Enter', { metaKey: true }));
    expect(yesB.clicks).toBe(2);
    const esc = key(box, 'Escape');
    onAnswerKey(esc);
    expect(said).toEqual(['no b']);
    expect([esc.prevented, esc.stopped]).toEqual([true, true]); // never also Stop the turn
    releaseB();
    onAnswerKey(key(page, 'Escape'));
    expect(said).toEqual(['no b', 'no a']);
    releaseA();
    expect(answerKey(key(page, 'Escape'))).toBe(null);
  });
});
