// The live panel's words and keys (boards 20–21).
import { describe, expect, test } from 'bun:test';
import { coveredAt, dockStatus, dockStep, dockWidth, dockWidthLabel, keyInput, realBrowser, realRect } from './browser-dock.mjs';

// Board 4, in the app: the real page is drawn above the page, so a pop-up over the panel (measured: Past
// chats cut off where the real page began) must be seen; the page holds still under it.
describe('does anything of the page cover the panel\'s view?', () => {
  const view = { left: 500, top: 100, width: 600, height: 500 };
  const own = { mine: true };
  const within = node => node.mine === true;
  const popUp = (l, t, r, b) => (x, y) => (x >= l && x <= r && y >= t && y <= b ? { mine: false } : own);
  test('nothing over it: the view\'s own elements, its picture included', () => {
    expect(coveredAt(view, () => own, within)).toBe(false);
  });
  // Measured: at the view's rounded corners the topmost element is the panel holding it; counted as a
  // cover, the page held still for ever. What holds the view is "within" (browser-dock.mjs passes it so).
  test('the panel behind its rounded corners is not a cover', () => {
    const panel = { holds: true };
    const corners = (x, y) => ((x < 503 || x > 1097) && (y < 103 || y > 597) ? panel : own);
    expect(coveredAt(view, corners, node => node.mine === true || node.holds === true)).toBe(false);
    expect(coveredAt(view, corners, within)).toBe(true);
  });
  test('a pop-up over its middle, or only over an edge (a menu just reaching in)', () => {
    expect(coveredAt(view, popUp(600, 150, 900, 400), within)).toBe(true);
    expect(coveredAt(view, popUp(0, 0, 505, 2000), within)).toBe(true);
    expect(coveredAt(view, popUp(0, 0, 400, 2000), within)).toBe(false);
  });
  test('no view to cover: the panel is not shown', () => {
    expect(coveredAt(null, popUp(0, 0, 9999, 9999), within)).toBe(false);
    expect(coveredAt({ ...view, width: 0 }, popUp(0, 0, 9999, 9999), within)).toBe(false);
  });
});

// Decision 0002: the one question the page asks the Golaam app, in one place.
describe('can this screen show a real browser?', () => {
  test('only the app\'s window says yes (its preload); a browser tab, the terminal, nothing: pictures', () => {
    expect(realBrowser({ golaamApp: { realBrowser: true } })).toBe(true);
    expect(realBrowser({})).toBe(false);
    expect(realBrowser(undefined)).toBe(false);
    expect(realBrowser({ golaamApp: {} })).toBe(false);
  });
  test('the real browser goes where the panel\'s view is, rounded; away while the panel is not shown', () => {
    expect(realRect(true, { left: 820.4, top: 140.6, width: 659.5, height: 600 })).toEqual({ x: 820, y: 141, width: 660, height: 600 });
    expect(realRect(false, { left: 820, top: 140, width: 660, height: 600 })).toBeNull();
    expect(realRect(true, { left: 0, top: 0, width: 0, height: 0 })).toBeNull();
  });
});

const press = (key, more = {}) => ({ key, code: '', ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...more });

describe('Golaam’s browser, inside Golaam', () => {
  test('what the panel says', () => {
    expect(dockStatus({ running: true, inControl: false })).toBe('Live · Golaam is browsing');
    expect(dockStatus({ running: true, inControl: true })).toBe('You’re in control · Golaam waits');
    expect(dockStatus({ running: false, inControl: false })).toBe('Closed · it opens when Golaam browses');
    // Signing in (board 23): ChatGPT's, or any site's again in the app (board 5).
    expect(dockStatus({ running: true, inControl: false, signingIn: true })).toBe('You’re in control · signing in to ChatGPT');
    expect(dockStatus({ running: true, inControl: false, signingIn: true, site: 'github.com' })).toBe('You’re in control · signing in to github.com');
    // Board 23: signing in to ChatGPT, beside Settings.
    expect(dockStatus({ running: true, inControl: true, signingIn: true })).toBe('You’re in control · signing in to ChatGPT');
    // Open for ChatGPT Web, with no page of Golaam's: not "live", not "closed" (the user's screenshot said both).
    expect(dockStatus({ running: true, inControl: false, showing: false })).toBe('Open · nothing of Golaam’s to show yet');
  });
  test('dragging its edge: the panel at least 360 wide, the chat keeps 420', () => {
    expect(dockWidth(1300, 2000)).toBe(700);
    expect(dockWidth(1900, 2000)).toBe(360);
    expect(dockWidth(100, 2000)).toBe(1580);
  });
  test('while the edge moves it says how wide (board 7)', () => {
    expect(dockWidthLabel(720, 1280)).toBe('720 px · 56%');
    expect(dockWidthLabel(360.4, 2000)).toBe('360 px · 18%');
  });
  test('the arrows move the edge 24 px: left widens, right narrows, within the same limits', () => {
    expect(dockStep(700, 'ArrowLeft', 2000)).toBe(724);
    expect(dockStep(700, 'ArrowRight', 2000)).toBe(676);
    expect(dockStep(370, 'ArrowRight', 2000)).toBe(360);
    expect(dockStep(1575, 'ArrowLeft', 2000)).toBe(1580);
    expect(dockStep(700, 'Enter', 2000)).toBeNull();
  });
  test('letters are typed, keys are pressed', () => {
    expect(keyInput(press('é'))).toEqual({ type: 'text', text: 'é' });
    expect(keyInput(press('Enter', { code: 'Enter' }))).toMatchObject({ type: 'key', key: 'Enter', code: 'Enter' });
    expect(keyInput(press('Backspace'))).toMatchObject({ type: 'key', key: 'Backspace' });
  });
  test('select all and undo go to the page; paste brings its text; the rest stays in Golaam-Web', () => {
    expect(keyInput(press('a', { ctrlKey: true }))).toMatchObject({ type: 'key', key: 'a', ctrl: true });
    expect(keyInput(press('Z', { metaKey: true, shiftKey: true }))).toMatchObject({ type: 'key', key: 'z', meta: true, shift: true });
    expect(keyInput(press('v', { ctrlKey: true }))).toBeNull();
    expect(keyInput(press('F5'))).toBeNull();
    expect(keyInput(press('Shift', { shiftKey: true }))).toBeNull();
  });
});
