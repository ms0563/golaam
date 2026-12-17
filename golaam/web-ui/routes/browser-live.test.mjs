// Golaam's browser inside Golaam-Web (boards 20–22): where a click lands, the
// page's shape, input only while the user has it, and how it shows.
import { afterAll, describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addressTarget, createBrowserLive, fitFor, fitPage, followOpened, KEY_CODES, mayBringForward, openedBy, ownTabList, panelScale, streamSize, tabOpener, toPage } from './browser-live.mjs';
import { createBrowserRoutes } from './browser.mjs';

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'golaam-browser-live-'));
afterAll(() => fs.rmSync(home, { recursive: true, force: true }));

/** A request and a response, as much of them as the routes use. */
function call(handle, method, target, body) {
  const url = new URL(target, 'http://127.0.0.1');
  const req = { method, on() {} };
  let status = 0;
  let text = '';
  const res = { writeHead(s) { status = s; }, end(t) { text = t ?? ''; }, write() {} };
  return Promise.resolve(handle(req, res, url, async () => body ?? {})).then(handled => ({ handled, status, body: text ? JSON.parse(text) : null }));
}

describe('the live view (board 20)', () => {
  test('a click on the view lands on the same spot of the page', () => {
    const meta = { deviceWidth: 1280, deviceHeight: 800 };
    expect(toPage(0.5, 0.5, meta)).toEqual({ x: 640, y: 400 });
    expect(toPage(0, 0, meta)).toEqual({ x: 0, y: 0 });
    // Past the edge stays on the page.
    expect(toPage(1.2, -0.1, meta)).toEqual({ x: 1279, y: 0 });
  });
  test('the page takes the panel’s shape, never narrower than a desktop site wants', () => {
    // The panel beside the chat: 1024 wide, scaled into it.
    expect(fitPage(680, 700)).toEqual({ width: 1024, height: 1054 });
    // Signing in, beside Settings: one to one.
    expect(fitPage(560, 650, { exact: true })).toEqual({ width: 560, height: 650 });
    // Filling the screen: one to one.
    expect(fitPage(1380, 700)).toEqual({ width: 1380, height: 700 });
    // Never absurdly short or tall.
    expect(fitPage(1024, 100).height).toBe(400);
    expect(fitPage(100, 1000).height).toBe(2560);
  });
  test('the keys sent as keys; the rest arrive as typed text', () => {
    for (const key of ['Enter', 'Backspace', 'Tab', 'Escape', 'ArrowDown']) expect(KEY_CODES[key]).toBeGreaterThan(0);
    expect(KEY_CODES.a).toBeUndefined();
  });
});

describe('the panel’s address and tabs (board 18)', () => {
  test('an address as it is, a site name over https, anything else searched', () => {
    expect(addressTarget('https://en.wikipedia.org/wiki/Dhaka')).toEqual({ url: 'https://en.wikipedia.org/wiki/Dhaka' });
    expect(addressTarget('gmail.com')).toEqual({ url: 'https://gmail.com/' });
    expect(addressTarget('news.ycombinator.com/item?id=1')).toEqual({ url: 'https://news.ycombinator.com/item?id=1' });
    expect(addressTarget('weather in dhaka')).toEqual({ url: 'https://www.google.com/search?q=weather%20in%20dhaka' });
    expect(addressTarget('  ')).toBe(null);
  });

  test('never this computer, the home network or Golaam itself', () => {
    for (const typed of ['localhost:3737', '192.168.1.1', 'http://127.0.0.1:3737/', 'http://192.168.1.1', 'http://10.0.0.8/admin', 'printer.local', 'http://[::1]/']) {
      expect(addressTarget(typed)?.error).toBe('only the public internet opens here, never this computer or your home network.');
    }
  });

  test('only Golaam’s own tabs still open, oldest first, and the one it is on', () => {
    const targets = [
      { targetId: 'AAAA1111X', type: 'page', url: 'https://mail.google.com/', title: 'Gmail' },
      { targetId: 'CCCC3333X', type: 'page', url: 'https://chatgpt.com/', title: 'ChatGPT' },
      { targetId: 'BBBB2222X', type: 'page', url: 'https://accounts.google.com/signup', title: 'Create a Google Account' },
    ];
    expect(ownTabList(['aaaa1111', 'gone0000', 'bbbb2222'], targets, 'bbbb2222')).toEqual([
      { tab: 'aaaa1111', title: 'Gmail', url: 'https://mail.google.com/', current: false },
      { tab: 'bbbb2222', title: 'Create a Google Account', url: 'https://accounts.google.com/signup', current: true },
    ]);
  });

  test('back, reload, an address and the tabs wait until you take control', async () => {
    const live = createBrowserLive({ configHome: fs.mkdtempSync(path.join(home, 'nav-')) });
    for (const body of [{ type: 'back' }, { type: 'reload' }, { type: 'navigate', url: 'gmail.com' }, { type: 'newtab' }, { type: 'close', tab: 'aaaa1111' }]) {
      const answer = await call(live.handle, 'POST', '/api/browser/input', body);
      expect(answer.status).toBe(409);
      expect(answer.body.error).toBe('Take control first.');
    }
  });
});

// A browser tab's panel asked to "fit" while the Golaam app was the browser: the app's real page, on the
// screen, went from 1024x932 to 1544x2163 (measured 2026-11-04, scratchpad proof/fit-check.mjs).
describe('what a panel’s fit may change', () => {
  const app = { devtools: 1, door: 2, secret: 'x'.repeat(16), pid: 3 };
  test('Golaam’s own browser, out of sight: the page takes the panel’s shape', () => {
    expect(fitFor({ width: 680, height: 700, dpr: 1.5 }, { mode: 'inside', app: undefined })).toEqual({
      page: { width: 1024, height: 1054 }, scale: 1, stream: { maxWidth: 1020, maxHeight: 1050 },
    });
  });
  test('the Golaam app’s browser: the page keeps the app window’s size; only the pictures fit the tab', () => {
    const plan = fitFor({ width: 680, height: 700, dpr: 1.5 }, { mode: 'inside', app });
    expect(plan.page).toBeNull();
    expect(plan.stream).toEqual({ maxWidth: 1020, maxHeight: 1050 });
  });
  test('its own window, or no size: nothing to fit', () => {
    expect(fitFor({ width: 680, height: 700 }, { mode: 'window', app: undefined })).toBeNull();
    expect(fitFor({ width: 0, height: 700 }, { mode: 'inside', app: undefined })).toBeNull();
  });
});

// Decision 0002: Electron opens no tab over DevTools ("Target.createTarget: Not supported"; the user's
// own try, 2026-11-04: + did nothing in the app). With the app as the browser, the panel asks its door.
describe('the panel opens and closes tabs the one way the browser allows', () => {
  const app = { devtools: 1, door: 2, secret: 'x'.repeat(16), pid: 3 };
  test('the Golaam app is the browser: its door opens and closes, never DevTools', async () => {
    const sent = [];
    const asked = [];
    const door = { newTab: async tab => { asked.push(['new', tab]); return 'NEWTAB01'; }, closeTab: async id => { asked.push(['close', id]); } };
    const tabs = tabOpener('dir', async (method, params) => { sent.push([method, params]); return {}; }, { appBrowser: () => app, doorFor: () => door });
    expect(await tabs.open()).toBe('NEWTAB01');
    await tabs.close('OLDTAB02');
    expect(asked).toEqual([['new', { url: 'about:blank' }], ['close', 'OLDTAB02']]);
    expect(sent).toEqual([]);
  });
  test('Edge or Chrome: over DevTools, as before', async () => {
    const sent = [];
    const tabs = tabOpener('dir', async (method, params) => { sent.push([method, params]); return method === 'Target.createTarget' ? { targetId: 'EDGETAB1' } : {}; }, { appBrowser: () => undefined });
    expect(await tabs.open()).toBe('EDGETAB1');
    await tabs.close('EDGETAB2');
    expect(sent).toEqual([['Target.createTarget', { url: 'about:blank' }], ['Target.closeTarget', { targetId: 'EDGETAB2' }]]);
  });
});

describe('a tab the page opens is followed', () => {
  // Two clicks on Google's "Create an account" opened two sign-up tabs the
  // panel never showed; it kept the page they came from.
  const watched = '26348790C3D1';

  test('only a page the watched tab opened', () => {
    expect(openedBy({ type: 'page', openerId: watched, targetId: '4302E9AF11' }, watched)).toBe(true);
    expect(openedBy({ type: 'page', targetId: 'B6A0FD1C22' }, watched)).toBe(false);          // Edge's own page
    expect(openedBy({ type: 'page', openerId: 'OTHER', targetId: 'C1' }, watched)).toBe(false); // ChatGPT's, say
    expect(openedBy({ type: 'service_worker', openerId: watched }, watched)).toBe(false);
    expect(openedBy({ type: 'page', openerId: watched }, null)).toBe(false);
  });

  test('it becomes Golaam’s and the one Golaam is on, in the short ids every process uses', () => {
    const dir = fs.mkdtempSync(path.join(home, 'opened-'));
    fs.writeFileSync(path.join(dir, 'tabs.json'), JSON.stringify({ tabs: ['26348790'] }));
    expect(followOpened(dir, '4302E9AF11')).toBe('4302e9af');
    expect(JSON.parse(fs.readFileSync(path.join(dir, 'tabs.json'), 'utf8'))).toEqual({ tabs: ['26348790', '4302e9af'] });
    expect(JSON.parse(fs.readFileSync(path.join(dir, 'current.json'), 'utf8'))).toEqual({ tab: '4302e9af' });
    followOpened(dir, '4302E9AF11');
    expect(JSON.parse(fs.readFileSync(path.join(dir, 'tabs.json'), 'utf8')).tabs).toEqual(['26348790', '4302e9af']);
  });
});

describe('frames the size the panel shows them (after OpenClaw)', () => {
  test('the panel in screen pixels: its width, and its longer side for the height', () => {
    expect(streamSize(675, 925, 1.6)).toEqual({ maxWidth: 1080, maxHeight: 1480 });
    expect(streamSize(700, 500, 1)).toEqual({ maxWidth: 700, maxHeight: 700 });
  });

  test('the page drawn at 1x for the panel; a sign-in at the screen’s own scale', () => {
    // At the window's 2x every frame started from four times the pixels: 2.7 frames a second.
    expect(panelScale(false, 1.6)).toBe(1);
    expect(panelScale(true, 1.6)).toBe(1.6);
    expect(panelScale(true, undefined)).toBe(0);
  });

  test('never above 2000 or below 320, and a missing scale counts as 1', () => {
    expect(streamSize(1800, 1200, 2)).toEqual({ maxWidth: 2000, maxHeight: 2000 });
    expect(streamSize(100, 100, undefined)).toEqual({ maxWidth: 320, maxHeight: 320 });
  });
});

describe('the watched tab in front, never over ChatGPT', () => {
  // The user's browser had an extension's welcome page in front; Golaam's tab
  // behind it painted nothing and clicks waited ~5 s.
  const page = (targetId, url) => ({ targetId, type: 'page', url });
  const golaam = page('G1', 'https://workspace.google.com/intl/en-US/gmail/');

  test('behind other pages, it may come forward', () => {
    expect(mayBringForward('G1', [golaam, page('X1', 'https://getadblock.com/en/installed/'), page('X2', 'about:blank')])).toBe(true);
  });

  test('while ChatGPT Web has a tab open, it waits', () => {
    expect(mayBringForward('G1', [golaam, page('C1', 'https://chatgpt.com/?temporary-chat=true')])).toBe(false);
    expect(mayBringForward('G1', [golaam, page('C2', 'https://auth.openai.com/log-in')])).toBe(false);
  });

  test('watching the ChatGPT sign-in itself is not waiting on ChatGPT', () => {
    expect(mayBringForward('C1', [page('C1', 'https://chatgpt.com/auth/login'), page('X1', 'https://www.coupert.com/welcome')])).toBe(true);
  });

  test('a look-alike address or a background worker is not ChatGPT', () => {
    expect(mayBringForward('G1', [golaam, page('X3', 'https://notchatgpt.com/'), { targetId: 'W1', type: 'service_worker', url: 'https://chatgpt.com/sw.js' }])).toBe(true);
  });
});

describe('your hands on the page (board 21)', () => {
  const live = createBrowserLive({ configHome: home });
  const dir = path.join(home, 'browser');
  test('input is refused until you take control', async () => {
    const answer = await call(live.handle, 'POST', '/api/browser/input', { type: 'click', x: 0.5, y: 0.5 });
    expect(answer.handled).toBe(true);
    expect(answer.status).toBe(409);
    expect(answer.body.error).toBe('Take control first.');
  });
  test('taken, it goes to the page (here: none showing yet)', async () => {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'control.json'), '{}');
    const answer = await call(live.handle, 'POST', '/api/browser/input', { type: 'click', x: 0.5, y: 0.5 });
    expect(answer.body.error).toBe('The page is not showing yet.');
    fs.rmSync(path.join(dir, 'control.json'));
  });
  test('control nobody has shown for a while lapses: refused, and the file gone', async () => {
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, 'control.json');
    fs.writeFileSync(file, '{}');
    const long = new Date(Date.now() - 16 * 60_000);
    fs.utimesSync(file, long, long);
    const answer = await call(live.handle, 'POST', '/api/browser/input', { type: 'click', x: 0.5, y: 0.5 });
    expect(answer.body.error).toBe('Take control first.');
    expect(fs.existsSync(file)).toBe(false);
  });
  test('other addresses are left to the other routes', async () => {
    expect((await call(live.handle, 'GET', '/api/browser/info')).handled).toBe(false);
  });
});

describe('how it shows (board 22)', () => {
  const asked = [];
  const routes = createBrowserRoutes({ configHome: home, runBrowser: async args => { asked.push(args); return { ok: true, mode: args[1] }; } });
  test('inside Golaam unless you chose its own window', async () => {
    fs.rmSync(path.join(home, 'browser', 'settings.json'), { force: true });
    expect((await call(routes.handle, 'GET', '/api/browser/mode')).body).toEqual({ ok: true, mode: 'inside' });
    fs.mkdirSync(path.join(home, 'browser'), { recursive: true });
    fs.writeFileSync(path.join(home, 'browser', 'settings.json'), JSON.stringify({ mode: 'window' }));
    expect((await call(routes.handle, 'GET', '/api/browser/mode')).body).toEqual({ ok: true, mode: 'window' });
  });
  test('changing it goes through the browser’s own code; nothing else is accepted', async () => {
    expect((await call(routes.handle, 'POST', '/api/browser/mode?to=inside')).status).toBe(200);
    expect(asked.at(-1)).toEqual(['mode', 'inside']);
    expect((await call(routes.handle, 'POST', '/api/browser/mode?to=fullscreen')).status).toBe(400);
    expect(asked).toHaveLength(1);
  });
  test('a clean browser or your own (board 19): through the browser’s own code; nothing else is accepted', async () => {
    expect((await call(routes.handle, 'POST', '/api/browser/clean?to=off')).status).toBe(200);
    expect(asked.at(-1)).toEqual(['clean', 'off']);
    expect((await call(routes.handle, 'POST', '/api/browser/clean?to=maybe')).status).toBe(400);
    expect(asked.at(-1)).toEqual(['clean', 'off']);
  });
});
