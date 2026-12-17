import { describe, expect, test } from 'bun:test';
import { createRequire } from 'node:module';
import path from 'node:path';

const rules = createRequire(import.meta.url)('./rules.cjs');

// The app's rules (rules.cjs), the parts of main.cjs that decide rather than draw.

describe('the door lets in only Golaam, and only what it should', () => {
  test('the secret: the same, or nothing', () => {
    expect(rules.sameSecret('a'.repeat(48), 'a'.repeat(48))).toBe(true);
    expect(rules.sameSecret('a'.repeat(47), 'a'.repeat(48))).toBe(false);
    expect(rules.sameSecret(undefined, 'a'.repeat(48))).toBe(false);
  });
  test('a tab opens a web address or a blank page, never a script, a file or data', () => {
    expect(rules.tabAddress({ url: 'https://example.com/' })).toBe('https://example.com/');
    expect(rules.tabAddress({})).toBe('about:blank');
    for (const url of ['javascript:alert(1)', 'file:///C:/Windows/win.ini', 'data:text/html,<b>x', 'chrome://settings']) expect(rules.tabAddress({ url })).toBeNull();
  });
  test('downloads go to a full path Golaam names, nothing else', () => {
    const full = path.resolve('downloads');
    expect(rules.downloadFolder({ dir: full })).toBe(full);
    expect(rules.downloadFolder({ dir: 'downloads' })).toBeNull();
    expect(rules.downloadFolder({})).toBeNull();
  });
  test('cookies are asked about for web addresses only, at most 20', () => {
    expect(rules.cookieAddresses({ urls: 'https://chatgpt.com' })).toEqual(['https://chatgpt.com']);
    expect(rules.cookieAddresses({ urls: ['file:///x', 'https://a.example', 7] })).toEqual(['https://a.example']);
    expect(rules.cookieAddresses({ urls: Array.from({ length: 30 }, (_, i) => `https://s${i}.example`) })).toHaveLength(20);
  });
  test('a sign-out clears the site named: by its name, by a pattern (never one that remembers where it stopped), or all', () => {
    const byName = rules.cookieMatcher('chatgpt.com');
    expect([byName('.chatgpt.com'), byName('chatgpt.com'), byName('notchatgpt.com')]).toEqual([true, true, false]);
    const byPattern = rules.cookieMatcher({ source: '(^|\\.)example\\.com$', flags: 'gy' });
    // With g or y kept, the second test of the same text would fail.
    expect([byPattern('a.example.com'), byPattern('a.example.com'), byPattern('example.org')]).toEqual([true, true, false]);
    expect(rules.cookieMatcher(null)('anything')).toBe(true);
  });
});

describe('a download lands in its folder, never anywhere else', () => {
  const dir = path.resolve('downloads');
  const none = () => false;
  test('a name that is a path stays in the folder', () => {
    for (const name of ['../../evil.exe', '..\\..\\evil.exe', 'C:\\Windows\\evil.exe', '/etc/evil.exe']) {
      expect(path.dirname(rules.freePath(dir, name, none))).toBe(dir);
      expect(path.basename(rules.freePath(dir, name, none))).toBe('evil.exe');
    }
  });
  test('characters a file name cannot hold become _; a name of dots only is a download', () => {
    expect(path.basename(rules.freePath(dir, 'a:b?c*.txt', none))).toBe('a_b_c_.txt');
    expect(path.basename(rules.freePath(dir, '...', none))).toBe('download');
    expect(path.basename(rules.freePath(dir, '', none))).toBe('download');
  });
  test('one already there: "name (2).ext", then (3)', () => {
    const taken = new Set([path.join(dir, 'report.pdf'), path.join(dir, 'report (2).pdf')]);
    expect(path.basename(rules.freePath(dir, 'report.pdf', p => taken.has(p)))).toBe('report (3).pdf');
  });
});

test('the browser calls itself a Chromium, without Electron or the app in its name', () => {
  const agent = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) golaam-app/0.1.0 Chrome/146.0.0.0 Electron/42.3.3 Safari/537.36';
  expect(rules.plainUserAgent(agent, 'golaam-app')).toBe('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/146.0.0.0 Safari/537.36');
});

describe('which tab is on the screen, and how', () => {
  const rect = { x: 0, y: 0, width: 677, height: 616 };
  test('the tab Golaam is on, where the panel is; never a hidden one, nor any with no panel or window', () => {
    const at = { current: 'ab12cd34', rect, window: true };
    expect(rules.isShown('AB12CD34EF', { hidden: false }, at)).toBe(true);
    expect(rules.isShown('AB12CD34EF', { hidden: true }, at)).toBe(false);
    expect(rules.isShown('FFFF0000EF', { hidden: false }, at)).toBe(false);
    expect(rules.isShown('AB12CD34EF', { hidden: false }, { ...at, rect: null })).toBe(false);
    expect(rules.isShown('AB12CD34EF', { hidden: false }, { ...at, window: null })).toBe(false);
    expect(rules.isShown('AB12CD34EF', { hidden: false }, { ...at, current: '' })).toBe(false);
  });
  test('the panel\'s place: whole and sensible, or none', () => {
    expect(rules.isRect(rect)).toBe(true);
    for (const bad of [null, { ...rect, width: 0 }, { ...rect, x: -1 }, { ...rect, height: 1e9 }, { ...rect, y: Number.NaN }]) expect(rules.isRect(bad)).toBe(false);
  });
  test('narrower than a desktop, zoomed out to keep the desktop layout', () => {
    expect(rules.zoomFor(512)).toBe(0.5);
    expect(rules.zoomFor(1440)).toBe(1);
  });
});

test('what the page tells about its top bar: a sensible height, a #rrggbb symbol; nothing when nothing changed', () => {
  const before = { height: 58, symbol: null };
  expect(rules.topbarFrom({ height: 59.5, symbol: '#1f1f1f' }, before)).toEqual({ height: 60, symbol: '#1f1f1f' });
  expect(rules.topbarFrom({ height: 58, symbol: 'red; injected' }, before)).toBeNull();
  expect(rules.topbarFrom({ height: 5000, symbol: '#1f1f1f' }, before)).toBeNull();
  expect(rules.topbarFrom({ height: 70, symbol: 'nope' }, { height: 58, symbol: '#e7e9ee' })).toEqual({ height: 70, symbol: '#e7e9ee' });
});

// The Golaam app's first start carries the sign-ins of Golaam's browser before it (the user's choice,
// 2026-11-04: "Bring them over"): each cookie, as Electron takes it.
describe('a carried cookie, as the app\'s browser takes it', () => {
  test('one for a whole site (a leading dot) keeps its domain; its expiry and same-site come along', () => {
    expect(rules.electronCookie({ name: 'sid', value: 'v', domain: '.github.com', path: '/', expires: 1893456000, httpOnly: true, secure: true, sameSite: 'Lax' })).toEqual({
      url: 'https://github.com/', name: 'sid', value: 'v', domain: '.github.com', path: '/', secure: true, httpOnly: true, expirationDate: 1893456000, sameSite: 'lax',
    });
  });
  test('one for its host alone stays so (no domain: a __Host- cookie must not have one); a session cookie stays one', () => {
    const c = rules.electronCookie({ name: '__Host-session', value: 'v', domain: 'chatgpt.com', path: '/', expires: -1, httpOnly: true, secure: true, sameSite: 'None' });
    expect(c.domain).toBeUndefined();
    expect(c.expirationDate).toBeUndefined();
    expect(c).toMatchObject({ url: 'https://chatgpt.com/', sameSite: 'no_restriction' });
  });
  test('not a cookie: nothing', () => {
    for (const bad of [null, {}, { name: 'a', value: 'b', domain: '' }, { name: 'a', value: 'b', domain: 'evil.com/../x' }, { name: 1, value: 'b', domain: 'a.com' }]) expect(rules.electronCookie(bad)).toBeNull();
  });
});

// The keyboard audit (2026-11-04): Electron's default menu reloaded the whole page on Ctrl+R, and there was
// no zoom. Golaam's own menu: editing and zoom only.
describe('the app\'s menu and its keys', () => {
  const roles = items => items.flatMap(i => [i.role, ...(i.submenu ? roles(i.submenu) : [])]).filter(Boolean);
  const keys = items => items.flatMap(i => [i.accelerator, ...(i.submenu ? keys(i.submenu) : [])]).filter(Boolean);
  for (const platform of ['win32', 'linux', 'darwin']) {
    test(`${platform}: never reload, the developer tools or close; editing and zoom always`, () => {
      const menu = rules.appMenu(platform);
      expect(roles(menu).filter(r => /reload|devtools|toggledevtools|close|quit|help/i.test(r))).toEqual([]);
      expect(keys(menu)).not.toContain('CommandOrControl+R');
      expect(keys(menu)).toEqual(expect.arrayContaining(['CommandOrControl+=', 'CommandOrControl+-', 'CommandOrControl+0']));
      expect(roles(menu)).toEqual(expect.arrayContaining(['copy', 'paste', 'undo', 'selectAll']));
    });
  }
  test('a Mac keeps its app and window menus', () => {
    expect(rules.appMenu('darwin').map(i => i.role)).toEqual(['appMenu', undefined, undefined, 'windowMenu']);
  });
  test('zoom steps half a level, within what stays usable; reset is actual size', () => {
    expect(rules.zoomStep(0, 'in')).toBe(0.5);
    expect(rules.zoomStep(4, 'in')).toBe(4);
    expect(rules.zoomStep(-3, 'out')).toBe(-3);
    expect(rules.zoomStep(2, 'reset')).toBe(0);
  });
  test('the panel\'s place in the window\'s units: the page\'s pixels times its zoom', () => {
    expect(rules.windowRect({ x: 100, y: 50, width: 600, height: 400 }, 1.25)).toEqual({ x: 125, y: 63, width: 750, height: 500 });
    expect(rules.windowRect({ x: 1, y: 2, width: 3, height: 4 }, 0)).toEqual({ x: 1, y: 2, width: 3, height: 4 });
    expect(rules.windowRect(null, 2)).toBeNull();
  });
});

// Measured: with the browser panel open the focus can be in the website's view, where the menu does not
// hear its keys; zoom keys are caught in every view.
describe('a zoom key, from any view', () => {
  const key = (k, o = {}) => ({ type: 'keyDown', key: k, control: true, ...o });
  test('Ctrl with = or +, -, 0', () => {
    expect(rules.zoomKey(key('='), 'win32')).toBe('in');
    expect(rules.zoomKey(key('+'), 'linux')).toBe('in');
    expect(rules.zoomKey(key('-'), 'win32')).toBe('out');
    expect(rules.zoomKey(key('0'), 'win32')).toBe('reset');
  });
  test('a Mac\'s Cmd, not its Ctrl; never with Alt, never a key going up, never another key', () => {
    expect(rules.zoomKey({ type: 'keyDown', key: '=', meta: true }, 'darwin')).toBe('in');
    expect(rules.zoomKey(key('='), 'darwin')).toBeNull();
    expect(rules.zoomKey(key('=', { alt: true }), 'win32')).toBeNull();
    expect(rules.zoomKey(key('=', { type: 'keyUp' }), 'win32')).toBeNull();
    expect(rules.zoomKey(key('r'), 'win32')).toBeNull();
    expect(rules.zoomKey({ type: 'keyDown', key: '=' }, 'win32')).toBeNull();
  });
});

// Security review H3: with no handler Electron says yes to every permission a page asks for. A website in
// the app's browser gets no camera, microphone, location, notifications, clipboard reading or devices;
// it may go full screen (a video) and copy on a click, as in any browser without asking. Golaam's own
// page gets what it uses: the microphone for dictation (sound only), copying, full screen.
describe('what a page may use', () => {
  const golaam = 'http://127.0.0.1:3747';
  const site = 'https://evil.example';
  test('a website: no camera, microphone, location, notifications, clipboard reading, devices, other apps', () => {
    for (const permission of ['media', 'geolocation', 'notifications', 'clipboard-read', 'midi', 'midiSysex', 'display-capture', 'hid', 'serial', 'usb', 'openExternal', 'pointerLock', 'idle-detection', 'window-management', 'speaker-selection', 'storage-access', 'unknown']) {
      expect(rules.permissionFor({ permission, origin: site, golaamOrigin: golaam })).toBe(false);
    }
    expect(rules.permissionFor({ permission: 'media', origin: site, golaamOrigin: golaam, mediaTypes: ['audio'] })).toBe(false);
  });
  test('a website: full screen and copying, as any browser allows', () => {
    expect(rules.permissionFor({ permission: 'fullscreen', origin: site, golaamOrigin: golaam })).toBe(true);
    expect(rules.permissionFor({ permission: 'clipboard-sanitized-write', origin: site, golaamOrigin: golaam })).toBe(true);
  });
  test("Golaam's own page: the microphone for dictation (sound only), copying, full screen; nothing else", () => {
    expect(rules.permissionFor({ permission: 'media', origin: golaam, golaamOrigin: golaam, mediaTypes: ['audio'] })).toBe(true);
    expect(rules.permissionFor({ permission: 'media', origin: golaam, golaamOrigin: golaam, mediaTypes: ['audio', 'video'] })).toBe(false);
    expect(rules.permissionFor({ permission: 'media', origin: golaam, golaamOrigin: golaam, mediaTypes: [] })).toBe(true);
    expect(rules.permissionFor({ permission: 'clipboard-sanitized-write', origin: golaam, golaamOrigin: golaam })).toBe(true);
    expect(rules.permissionFor({ permission: 'fullscreen', origin: golaam, golaamOrigin: golaam })).toBe(true);
    for (const permission of ['geolocation', 'clipboard-read', 'openExternal', 'display-capture']) {
      expect(rules.permissionFor({ permission, origin: golaam, golaamOrigin: golaam })).toBe(false);
    }
  });
  // The handlers the app installs on each session (main.cjs) answer with these rules, asks and checks alike.
  test('a guarded session answers every ask and every check with these rules', () => {
    const ses = {};
    ses.setPermissionRequestHandler = fn => (ses.ask = fn);
    ses.setPermissionCheckHandler = fn => (ses.check = fn);
    rules.guardPermissions(ses, golaam);
    const ask = (url, permission, details = {}) => { let answer; ses.ask({ getURL: () => url }, permission, a => (answer = a), details); return answer; };
    expect(ask(site, 'media', { mediaTypes: ['audio'] })).toBe(false);
    expect(ask(`${golaam}/`, 'media', { mediaTypes: ['audio'] })).toBe(true);
    expect(ask(`${golaam}/`, 'media', { mediaTypes: ['video'] })).toBe(false);
    expect(ask(`${golaam}/`, 'geolocation', { requestingUrl: `${golaam}/` })).toBe(false);
    expect(ask(`${golaam}/`, 'media', { requestingUrl: `${site}/frame`, mediaTypes: ['audio'] })).toBe(false);
    expect(ask(site, 'fullscreen')).toBe(true);
    expect(ses.check(null, 'media', site, { mediaType: 'audio' })).toBe(false);
    expect(ses.check(null, 'media', golaam, { mediaType: 'audio' })).toBe(true);
    expect(ses.check(null, 'media', golaam, { mediaType: 'video' })).toBe(false);
    expect(ses.check(null, 'notifications', golaam, {})).toBe(false);
  });
  test("an address that only looks like Golaam's is a website", () => {
    for (const origin of ['http://127.0.0.1:3748', 'http://127.0.0.1.evil.example:3747', 'https://127.0.0.1:3747', '', undefined, 'null']) {
      expect(rules.permissionFor({ permission: 'media', origin, golaamOrigin: golaam, mediaTypes: ['audio'] })).toBe(false);
    }
    // A full address names its origin.
    expect(rules.permissionFor({ permission: 'media', origin: `${golaam}/index.html?x=1`, golaamOrigin: golaam, mediaTypes: ['audio'] })).toBe(true);
  });
});

// Break-it APP1: Golaam's server cannot start. Plain words and a way forward, never Electron's own box.
describe('when Golaam cannot start', () => {
  test("the installer named as this system's own, the same words as /update-golaam's", async () => {
    const { installerCommand } = await import('../src/utils/updateState.ts');
    for (const os of ['win32', 'darwin', 'linux']) expect(rules.installerCommand(os)).toBe(installerCommand(os));
    expect(rules.installerAt('C:\\Golaam-Next', 'win32')).toBe('C:\\Golaam-Next\\golaam\\install.cmd');
    expect(rules.installerAt('/Users/me/golaam-next', 'darwin')).toBe('sh /Users/me/golaam-next/golaam/install.sh');
    expect(rules.installerAt('/home/me/golaam-next', 'linux')).not.toContain('install.cmd');
  });
  test('the words: why, what to do, and where the log is; three buttons', () => {
    const missing = rules.startWords('missing', { installer: 'sh /x/golaam/install.sh', logs: '/h/logs' });
    expect(missing.message).toBe('Golaam could not start');
    expect(missing.detail).toBe("Golaam needs Bun, the program it runs on, and it was not found on this computer. Run Golaam's installer again (sh /x/golaam/install.sh): it sets Bun up. Then press Try again.\n\nWhat it said is in its log, in /h/logs.");
    expect(missing.buttons).toEqual(['Try again', 'Open the log', 'Quit']);
    // Step 9: every installer sets Bun up, so it is the one thing to run.
    expect(rules.startWords('missing', { installer: 'C:\\G\\golaam\\install.cmd', logs: 'C:\\h\\logs' }).detail).toStartWith("Golaam needs Bun, the program it runs on, and it was not found on this computer. Run Golaam's installer again (C:\\G\\golaam\\install.cmd): it sets Bun up. Then press Try again.");
    expect(rules.startWords('ended', { logs: '/h/logs' }).detail).toStartWith('Golaam stopped while it was starting.');
    expect(rules.startWords('slow', { logs: '/h/logs' }).detail).toStartWith('Golaam took too long to start.');
    expect(rules.startWords('keeps-stopping', { logs: '/h/logs' }).detail).toStartWith('Golaam stopped 3 times in a few minutes.');
    // Whatever the reason, never a developer's words.
    expect(rules.startWords('something else', { logs: '/h/logs' }).detail).toStartWith('Golaam stopped while it was starting.');
  });
  test('Bun: GOLAAM_BUN, else PATH, else where Bun installs itself (a Mac app from the Dock has no terminal PATH)', () => {
    const at = set => p => set.includes(p);
    expect(rules.findBun({ env: { GOLAAM_BUN: '/x/bun' }, platform: 'linux', exists: () => false })).toBe('/x/bun');
    expect(rules.findBun({ env: { PATH: '/usr/bin:/a/bin' }, platform: 'linux', home: '/h', exists: at(['/a/bin/bun', '/h/.bun/bin/bun']) })).toBe('/a/bin/bun');
    expect(rules.findBun({ env: { PATH: '/usr/bin:/bin' }, platform: 'darwin', home: '/Users/me', exists: at(['/Users/me/.bun/bin/bun']) })).toBe('/Users/me/.bun/bin/bun');
    expect(rules.findBun({ env: { PATH: '/usr/bin' }, platform: 'darwin', home: '/Users/me', exists: at(['/opt/homebrew/bin/bun']) })).toBe('/opt/homebrew/bin/bun');
    expect(rules.findBun({ env: { Path: 'C:\\Windows;C:\\tools' }, platform: 'win32', home: 'C:\\Users\\me', exists: at(['C:\\tools\\bun.exe']) })).toBe('C:\\tools\\bun.exe');
    expect(rules.findBun({ env: { Path: 'C:\\Windows' }, platform: 'win32', home: 'C:\\Users\\me', exists: at(['C:\\Users\\me\\.bun\\bin\\bun.exe']) })).toBe('C:\\Users\\me\\.bun\\bin\\bun.exe');
    expect(rules.findBun({ env: {}, platform: 'linux', home: '/h', exists: () => false })).toBe('bun');
  });
  test('a process runs, or not (EPERM: it runs, as another user)', () => {
    expect(rules.pidAlive(process.pid)).toBe(true);
    expect(rules.pidAlive(0)).toBe(false);
    expect(rules.pidAlive(undefined)).toBe(false);
    const fail = code => () => { throw Object.assign(new Error(code), { code }); };
    expect(rules.pidAlive(1234, fail('ESRCH'))).toBe(false);
    expect(rules.pidAlive(1234, fail('EPERM'))).toBe(true);
  });
});

// Break-it APP2: Golaam's page crashed or failed to load comes back by itself; the third time in a while, it says so.
describe("when Golaam's page closes or fails to load", () => {
  test('strikes count within their time only; Try again starts over', () => {
    let t = 0;
    const strikes = rules.createStrikes({ windowMs: 120_000, now: () => t });
    expect(strikes.add()).toBe(1);
    t = 60_000;
    expect(strikes.add()).toBe(2);
    t = 150_000; // the first is over two minutes old
    expect(strikes.add()).toBe(2);
    expect(strikes.add()).toBe(3);
    strikes.reset();
    expect(strikes.add()).toBe(1);
  });
  test('a crash or its own page failing is trouble; a page closed on purpose or a load stopped for another is not', () => {
    expect(rules.pageGone({ reason: 'crashed', exitCode: 133 })).toBe(true);
    expect(rules.pageGone({ reason: 'oom' })).toBe(true);
    expect(rules.pageGone({ reason: 'clean-exit' })).toBe(false);
    expect(rules.loadFailed(-102, true)).toBe(true); // refused
    expect(rules.loadFailed(-3, true)).toBe(false); // aborted: another load began
    expect(rules.loadFailed(-102, false)).toBe(false); // a frame inside the page
  });
  test('the words', () => {
    expect(rules.PAGE_TRIES).toBe(3);
    expect(rules.pageWords({ logs: '/h/logs' })).toEqual({ message: "Golaam's page could not open", detail: "It closed or failed to load 3 times in a row.\n\nWhat happened is in the app's log, in /h/logs.", buttons: ['Try again', 'Open the log', 'Quit'] });
  });
});

// Break-it APP3: Golaam's server stopped while the app is open.
describe('what became of Golaam', () => {
  const known = { pid: 10, token: 'a' };
  const alive = pids => pid => pids.includes(pid);
  test('it runs (even slow to answer: only a process that is gone counts)', () => {
    expect(rules.serverFate({ pid: 10, token: 'a' }, known, alive([10]))).toBe('same');
  });
  test('crashed: the file names a process that is gone (a stop on purpose removes the file)', () => {
    expect(rules.serverFate({ pid: 10, token: 'a' }, known, alive([]))).toBe('crashed');
    expect(rules.serverFate({ pid: 11, token: 'b' }, known, alive([10]))).toBe('crashed');
  });
  test('another Golaam runs (golaam-next restart): follow it', () => {
    expect(rules.serverFate({ pid: 11, token: 'b' }, known, alive([11]))).toBe('moved');
    expect(rules.serverFate({ pid: 10, token: 'b' }, known, alive([10]))).toBe('moved');
  });
  test('stopped on purpose: no file, or not a whole one', () => {
    expect(rules.serverFate(null, known, alive([10]))).toBe('stopped');
    expect(rules.serverFate({ port: 3747 }, known, alive([10]))).toBe('stopped');
  });
  test('the permission guard asks for the origin now, when given a function', () => {
    let origin = 'http://127.0.0.1:3747';
    const handlers = {};
    rules.guardPermissions({ setPermissionRequestHandler: h => { handlers.request = h; }, setPermissionCheckHandler: h => { handlers.check = h; } }, () => origin);
    expect(handlers.check(null, 'media', 'http://127.0.0.1:3747', { mediaType: 'audio' })).toBe(true);
    origin = 'http://127.0.0.1:3748';
    expect(handlers.check(null, 'media', 'http://127.0.0.1:3747', { mediaType: 'audio' })).toBe(false);
    expect(handlers.check(null, 'media', 'http://127.0.0.1:3748', { mediaType: 'audio' })).toBe(true);
  });
});

// Break-it APP7: a download before Golaam named its folder went nowhere (a "Save as" box out of sight).
describe('a download before Golaam named its folder', () => {
  test("said where it went, in Settings' own short form (~ for your folder)", () => {
    expect(rules.downloadWords('/home/me/Golaam/downloads/report.pdf', '/home/me')).toEqual({ title: 'Downloaded report.pdf', body: 'Saved in ~/Golaam/downloads. Click to see it.' });
    expect(rules.downloadWords('C:\\Users\\Me\\Golaam\\downloads\\report (2).pdf', 'C:\\Users\\me')).toEqual({ title: 'Downloaded report (2).pdf', body: 'Saved in ~/Golaam/downloads. Click to see it.' });
    expect(rules.downloadWords('/home/me/Downloads/a.zip', '/home/me')).toEqual({ title: 'Downloaded a.zip', body: 'Saved in ~/Downloads. Click to see it.' });
    // Elsewhere, the folder as it is; a home that is only the start of another name is not "~".
    expect(rules.downloadWords('/data/x/a.zip', '/home/me').body).toBe('Saved in /data/x. Click to see it.');
    expect(rules.downloadWords('/home/meg/a.zip', '/home/me').body).toBe('Saved in /home/meg. Click to see it.');
  });
});

// Break-it APP4: a crashed website tab stayed listed, dead.
test('a tab crashing twice in a minute is closed; once, loaded again', () => {
  expect(rules.TAB_CRASHES).toBe(2);
});

// Break-it APP5: a website opened 30 tabs with no click.
describe('pop-ups, as a browser blocks them', () => {
  test('no press, no window; a press opens one, once, for 5 seconds', () => {
    let t = 1_000;
    const gate = rules.createPopupGate({ now: () => t });
    expect(gate.mayOpen()).toBe(false);
    gate.input('mouseMove');
    expect(gate.mayOpen()).toBe(false);
    gate.input('mouseDown');
    gate.input('mouseUp');
    expect(gate.mayOpen()).toBe(true);
    expect(gate.mayOpen()).toBe(false); // one window per press
    gate.input('keyDown');
    t += 4_999;
    expect(gate.mayOpen()).toBe(true);
    gate.input('mouseUp');
    t += 5_000;
    expect(gate.mayOpen()).toBe(false); // too long after
  });
  test('touch and taps count; a wheel or a hover does not', () => {
    const gate = rules.createPopupGate();
    for (const type of ['mouseWheel', 'mouseEnter', 'mouseMove', 'char']) { gate.input(type); expect(gate.mayOpen()).toBe(false); }
    for (const type of ['touchEnd', 'gestureTap', 'rawKeyDown']) { gate.input(type); expect(gate.mayOpen()).toBe(true); }
  });
});

// Break-it APP6: a site asking for its own sign-in box showed a blank tab.
describe('a site asking for its own user name and password box', () => {
  test("the note, in the user's words", () => {
    expect(rules.loginWords('https://intranet.example/')).toEqual([
      "This site asks for a user name and password in a box of its own, which Golaam's browser cannot show yet.",
      'To sign in, open it in your own browser: https://intranet.example/',
    ]);
  });
  test('it writes text only: an address with HTML or quotes in it stays text', () => {
    const address = 'https://x.example/"><img src=x onerror=alert(1)>\'`${1}';
    const script = rules.loginNoteScript(address);
    expect(script).not.toContain('innerHTML');
    expect(() => new Function(script)).not.toThrow();
    expect(script).toContain(JSON.stringify(address));
  });
});

// Step 9, seen on the user's PC (2026-11-06): the taskbar showed Electron's icon, not the orb. The window carries
// the details.
describe("the app's taskbar button: Golaam's orb and name, from the window", () => {
  test('the id the app sets, the orb, and a relaunch named Golaam', () => {
    const details = rules.taskbarDetails({ execPath: 'C:\G\electron.exe', main: 'C:\G\golaam\app\main.cjs', icon: 'C:\G\golaam.ico' });
    expect(details).toEqual({ appId: 'Golaam.App', appIconPath: 'C:\G\golaam.ico', appIconIndex: 0, relaunchCommand: '"C:\G\electron.exe" "C:\G\golaam\app\main.cjs"', relaunchDisplayName: 'Golaam' });
  });
  test('the app sets that id and its notifications\' fixed number, and gives the window its details', () => {
    const main = require('node:fs').readFileSync(require('node:path').join(import.meta.dir, 'main.cjs'), 'utf8');
    expect(main).toContain('app.setAppUserModelId(rules.APP_ID)');
    expect(main).toContain('app.setToastActivatorCLSID(rules.TOAST_CLSID)');
    expect(main).toContain('win.setAppDetails(rules.taskbarDetails(');
  });
});

// 2026-11-26: Golaam no longer edits electron.exe (Smart App Control blocks an edited program: brand.cjs). Measured
// with a throwaway Electron: at each start's first notification Electron writes its own Start entry, named after
// the PROGRAM ("Electron.lnk", whatever the app's name), and Start then listed the app as "Electron" (the user's
// PC, that morning). Golaam's own entry carrying the app id AND the notifications' fixed number, with Electron's
// entry removed, is what Start lists, by Golaam's name; Electron then updates Golaam's entry, not its own (the
// 11-06 note "the id on the shortcut made Start say Electron" was Electron's own entry beside it, without the number).
describe("Golaam's Start entry, not Electron's (Windows)", () => {
  const exe = 'C:\\G\\golaam\\app\\node_modules\\electron\\dist\\electron.exe';
  const start = 'C:\\U\\Start Menu\\Programs';
  const link = (name, target, appUserModelId = '', toastActivatorClsid = '') => ({ file: `${start}\\${name}`, target, appUserModelId, toastActivatorClsid });

  test('a fixed number, one GUID', () => {
    expect(rules.TOAST_CLSID).toMatch(/^\{[0-9A-F]{8}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{12}\}$/);
  });
  test("Golaam's entry gets the id and the number; Electron's own, at the same program, is removed", () => {
    const plan = rules.startEntryPlan([link('Golaam Next.lnk', exe), link('Electron.lnk', exe, 'Golaam.App', '{0}'), link('Golaam.lnk', 'C:\\U\\.local\\bin\\golaam.cmd')], exe);
    expect(plan).toEqual({ give: [`${start}\\Golaam Next.lnk`], remove: [`${start}\\Electron.lnk`] });
  });
  test('already given: nothing to write; the same program written another way (case, slashes) is still ours', () => {
    const given = link('Golaam Next.lnk', exe.toUpperCase().replace(/\\/g, '/'), 'Golaam.App', rules.TOAST_CLSID.toLowerCase());
    expect(rules.startEntryPlan([given], exe)).toEqual({ give: [], remove: [] });
  });
  test("never another program's entries: the old Golaam's, another Electron app's", () => {
    const plan = rules.startEntryPlan([link('Golaam.lnk', 'C:\\U\\.local\\bin\\golaam.cmd'), link('Electron.lnk', 'C:\\Other\\electron.exe')], exe);
    expect(plan).toEqual({ give: [], remove: [] });
  });
  test("no entry of Golaam's own (started some other way): Electron's is left, the one way back in from Start", () => {
    expect(rules.startEntryPlan([link('Electron.lnk', exe)], exe)).toEqual({ give: [], remove: [] });
  });
  test('the app tidies Start at start and after its first notification, on Windows only', () => {
    const main = require('node:fs').readFileSync(require('node:path').join(import.meta.dir, 'main.cjs'), 'utf8');
    expect(main).toContain('rules.startEntryPlan(');
    expect(main).toContain("shell.writeShortcutLink(file, 'update'");
    expect(main).toMatch(/function tidyStart\(\)\s*\{\s*if \(process\.platform !== 'win32'\) return;/);
  });
});

// Settings › Look (board "Titles, panel, theme", 2026-11-26): the window follows the page's theme.
describe("the window's theme", () => {
  test('system, dark or light; anything else is the computer\'s own', () => {
    expect(rules.themeSourceFrom('dark')).toBe('dark');
    expect(rules.themeSourceFrom('light')).toBe('light');
    expect(rules.themeSourceFrom('system')).toBe('system');
    expect(rules.themeSourceFrom('neon')).toBe('system');
    expect(rules.themeSourceFrom(undefined)).toBe('system');
  });
  test("read from Golaam's home when the app starts; no file or a broken one is the computer's own", () => {
    expect(rules.savedTheme(() => '{"theme":"light"}')).toBe('light');
    expect(rules.savedTheme(() => { throw new Error('ENOENT'); })).toBe('system');
    expect(rules.savedTheme(() => 'not json')).toBe('system');
  });
});
