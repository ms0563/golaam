import { describe, expect, test } from 'bun:test';
import { createRequire } from 'node:module';

const { trayMenu, needsDot, paintDot } = createRequire(import.meta.url)('./tray.cjs');

// The tray (board "App browser panel" 8a, 8b; decision 0003): what Golaam already has, reached from the
// taskbar or the menu bar. No new setting: Start with the computer IS Settings › Background's choice.
describe('the tray\'s menu', () => {
  const labels = menu => menu.filter(i => i.type !== 'separator').map(i => i.label);

  test('as the board draws it, in the activity pill\'s own words', () => {
    const menu = trayMenu({ summary: ['2 working', '1 needs you'], platform: 'win32' });
    expect(labels(menu)).toEqual(['Golaam', '2 working · 1 needs you', 'Open Golaam', 'Golaam’s chat', 'Activity', 'Start with the computer', 'Quit Golaam']);
    expect(menu.slice(0, 2).every(i => i.enabled === false)).toBe(true);
  });

  test('nothing going says so; something new in Golaam\'s chat wears the dot', () => {
    const menu = trayMenu({ unseen: true, platform: 'win32' });
    expect(menu[1].label).toBe('Nothing going');
    expect(menu.find(i => i.action === 'chat').label).toContain('●');
  });

  test('Start with the computer is the one switch Golaam has, checked as it is set; a Mac says "at login"', () => {
    const win = trayMenu({ withComputer: true, platform: 'win32' }).find(i => i.action === 'with-computer');
    expect(win).toMatchObject({ type: 'checkbox', checked: true, label: 'Start with the computer' });
    expect(trayMenu({ platform: 'darwin' }).find(i => i.action === 'with-computer')).toMatchObject({ checked: false, label: 'Start at login' });
  });
});

describe('the dot on the orb', () => {
  test('only when something needs you or waits in Golaam\'s chat', () => {
    expect(needsDot({ needsYou: 0, unseen: false })).toBe(false);
    expect(needsDot({ needsYou: 1 })).toBe(true);
    expect(needsDot({ unseen: true })).toBe(true);
  });

  test('painted top right in the accent, with a clear ring; the rest of the orb untouched', () => {
    const size = 32;
    const orb = Buffer.alloc(size * size * 4, 0x80);
    const painted = paintDot(orb, size, { order: 'bgra' });
    const at = (x, y) => [...painted.subarray((y * size + x) * 4, (y * size + x) * 4 + 4)];
    expect(at(size - 9, 9)).toEqual([0x3a, 0x7a, 0xc9, 255]);
    expect(at(2, size - 3)).toEqual([0x80, 0x80, 0x80, 0x80]);
    expect(paintDot(orb, size, { order: 'rgba' }).subarray(((9 * size) + size - 9) * 4, ((9 * size) + size - 9) * 4 + 3)).toEqual(Buffer.from([0xc9, 0x7a, 0x3a]));
    expect(orb[0]).toBe(0x80);
  });
});
