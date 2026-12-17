import { describe, expect, test } from 'bun:test';
import { appWindowClasses, hexColor, tellTopbar } from './app-window.mjs';

// Board "App browser panel" 1: in the app the top bar is the window's title bar (Windows'
// buttons at its end, a Mac's traffic lights before the brand); a browser tab is unchanged.
describe('the window the page draws', () => {
  test('a browser tab: nothing changes', () => {
    expect(appWindowClasses({})).toEqual([]);
  });
  test('the app on Windows, on a Mac, on Linux (its own system frame)', () => {
    expect(appWindowClasses({ golaamApp: { realBrowser: true, platform: 'win32' } })).toEqual(['is-app', 'is-app-win']);
    expect(appWindowClasses({ golaamApp: { realBrowser: true, platform: 'darwin' } })).toEqual(['is-app', 'is-app-mac']);
    expect(appWindowClasses({ golaamApp: { realBrowser: true, platform: 'linux' } })).toEqual(['is-app']);
  });
  // Measured: Electron said the system was dark while the page showed its light look; the buttons,
  // drawn light, were all but invisible. Their symbols take the bar's own text colour.
  test('the bar\'s height and text colour go to the app; never from a browser tab', () => {
    const told = [];
    const app = { golaamApp: { setTopbar: t => told.push(t) } };
    expect(tellTopbar({ height: 57.6, color: 'rgb(31, 31, 31)' }, app)).toBe(true);
    expect(tellTopbar({ height: 60, color: 'rgba(231, 233, 238, 0.9)' }, app)).toBe(true);
    expect(told).toEqual([{ height: 58, symbol: '#1f1f1f' }, { height: 60, symbol: '#e7e9ee' }]);
    expect(tellTopbar({ height: 58, color: 'rgb(0, 0, 0)' }, {})).toBe(false);
    expect(tellTopbar({ height: 0, color: 'rgb(0, 0, 0)' }, app)).toBe(false);
  });
  test('a colour the page computed, as #rrggbb', () => {
    expect(hexColor('rgb(250, 249, 246)')).toBe('#faf9f6');
    expect(hexColor('canvastext')).toBeNull();
  });
});
