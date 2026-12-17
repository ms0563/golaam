import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { appFiles, brand, nameFor } from './brand.cjs';

// 2026-11-26 (the 11-10 finding, built): Golaam no longer edits electron.exe. An edited program exists only on
// that one PC, so Windows' Smart App Control blocked it ("could not verify its publisher"); Electron's own file is
// one Microsoft knows. The name Start shows comes from Golaam's own Start entry instead (rules.cjs startEntryPlan).
// The program still starts Golaam by itself (dist/resources/app), named as the installer's entry.
describe("the app's program: Electron's own, starting Golaam by itself (Windows)", () => {
  const made = () => {
    const files = {};
    const did = [];
    const base = {
      exe: 'C:/G/electron.exe', appDir: 'C:/G/resources/app', main: 'C:/G/golaam/app/main.cjs', platform: 'win32', name: 'Golaam Next',
      exists: () => true,
      write: (f, t) => { files[f.replace(/\\/g, '/')] = t; },
      productName: () => 'Electron',
      remove: f => { did.push(['remove', f]); },
      refetch: () => { did.push(['refetch']); },
    };
    return { files, did, base };
  };

  test('never edits the program: no rcedit anywhere in the app', () => {
    expect(readFileSync(new URL('./brand.cjs', import.meta.url), 'utf8')).not.toMatch(/require\(['"]rcedit/);
    expect(JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')).dependencies?.rcedit).toBeUndefined();
  });

  test("Electron's own program: left as it is; resources/app names Golaam and starts this checkout's main.cjs", async () => {
    const { files, did, base } = made();
    expect(await brand(base)).toEqual({ done: true, line: 'app       starts Golaam by itself, as Golaam Next' });
    expect(did).toEqual([]);
    expect(JSON.parse(files['C:/G/resources/app/package.json'])).toEqual({ name: 'golaam', productName: 'Golaam Next', main: 'index.js' });
    expect(files['C:/G/resources/app/index.js']).toBe('require("C:/G/golaam/app/main.cjs");\n');
    expect(appFiles('Golaam', 'C:\\G\\main.cjs')['index.js']).toBe('require("C:\\\\G\\\\main.cjs");\n');
  });

  test("a program Golaam edited before (2026-11-05 to 11-26): Electron's own put back, fetched again", async () => {
    const { did, base } = made();
    const out = await brand({ ...base, productName: () => 'Golaam Next' });
    expect(did).toEqual([['remove', 'C:/G/electron.exe'], ['refetch']]);
    expect(out).toEqual({ done: true, line: "app       Electron's own program put back (an edited one is blocked by Smart App Control); starts Golaam by itself, as Golaam Next" });
  });

  test('Golaam open (the program in use), or the fetch failing: said, with what to do', async () => {
    const { base } = made();
    const busy = await brand({ ...base, productName: () => 'Golaam', remove: () => { throw Object.assign(new Error('EBUSY: resource busy or locked'), { code: 'EBUSY' }); } });
    expect(busy).toEqual({ done: false, line: "app       Golaam is open, so its program could not be put back to Electron's own now: quit Golaam (tray, Quit) and run the installer again" });
    const offline = await brand({ ...base, productName: () => 'Golaam', refetch: () => { throw new Error('getaddrinfo ENOTFOUND'); } });
    expect(offline.done).toBe(false);
    expect(offline.line).toContain('could not be fetched again');
  });

  test('the name: given, else the one set before (an update keeps "Golaam Next"), else Golaam', () => {
    const before = file => (file.replace(/\\/g, '/') === 'C:/G/resources/app/package.json' ? '{"productName":"Golaam Next"}' : '');
    expect(nameFor('Golaam', 'C:/G/resources/app', before)).toBe('Golaam');
    expect(nameFor(undefined, 'C:/G/resources/app', before)).toBe('Golaam Next');
    expect(nameFor('', 'C:/X', () => { throw new Error('none'); })).toBe('Golaam');
  });

  test('elsewhere nothing; Electron not fetched: said', async () => {
    const { did, base } = made();
    expect(await brand({ ...base, platform: 'darwin' })).toEqual({ done: false, line: '' });
    expect((await brand({ ...base, exists: () => false })).line).toContain('not fetched yet');
    expect(did).toEqual([]);
  });
});
