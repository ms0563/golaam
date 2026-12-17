// The folder window's plumbing, with the window itself stood in for. Opening
// the real one was checked by hand on Windows: it came up in front of the
// browser, and a folder chosen there came back as its full path.
import { describe, expect, test } from 'bun:test';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { createFolderPicker, createWindowsSession } from './folder-picker.mjs';
import { shortPath } from './public/sections/workspace.mjs';

describe('the folder window', () => {
  test('one at a time: a second ask while one is open is told so', async () => {
    let finish;
    const pick = createFolderPicker({ platform: 'win32', runCommand: () => new Promise(r => { finish = r; }) });
    const first = pick();
    expect(await pick()).toEqual({ busy: true });
    finish({ path: 'C:\\Work' });
    expect(await first).toEqual({ path: 'C:\\Work' });
    // And once closed, it can open again.
    const again = pick();
    finish({ cancelled: true });
    expect(await again).toEqual({ cancelled: true });
  });

  test('Windows opens the Explorer picker in PowerShell, with a single-threaded apartment', async () => {
    const seen = [];
    await createFolderPicker({ platform: 'win32', runCommand: async c => { seen.push(c); return { cancelled: true }; } })();
    expect(seen[0][0]).toBe('powershell.exe');
    expect(seen[0][1]).toContain('-STA');
    expect(seen[0][1].at(-1)).toContain('0x20');   // FOS_PICKFOLDERS
  });

  test('a Mac asks Finder', async () => {
    const seen = [];
    await createFolderPicker({ platform: 'darwin', runCommand: async c => { seen.push(c[0]); return { cancelled: true }; } })();
    expect(seen).toEqual(['osascript']);
  });

  test('Linux tries zenity, then kdialog, then says none is there', async () => {
    const seen = [];
    const result = await createFolderPicker({ platform: 'linux', runCommand: async c => { seen.push(c[0]); return { missing: true }; } })();
    expect(seen).toEqual(['zenity', 'kdialog']);
    expect(result.unavailable).toBeTruthy();
  });
});

describe('paths as the design writes them', () => {
  test('inside the home folder, from ~', () => {
    expect(shortPath('C:\\Users\\ada\\Golaam', 'C:\\Users\\ada')).toBe('~/Golaam');
    expect(shortPath('c:\\users\\ada\\Documents\\Notes', 'C:\\Users\\ada')).toBe('~/Documents/Notes');
    expect(shortPath('/Users/kazi/Golaam', '/Users/kazi')).toBe('~/Golaam');
    expect(shortPath('C:\\Users\\ada', 'C:\\Users\\ada')).toBe('~');
  });

  test('anywhere else, as it is', () => {
    expect(shortPath('C:\\Softwares\\Golaam-Code', 'C:\\Users\\ada')).toBe('C:\\Softwares\\Golaam-Code');
    // A folder whose name only starts like the home folder is not inside it.
    expect(shortPath('C:\\Users\\adam\\x', 'C:\\Users\\ada')).toBe('C:\\Users\\adam\\x');
    expect(shortPath('/x/y', '')).toBe('/x/y');
  });
});

describe('the warm Windows window', () => {
  // A stand-in for the PowerShell that stays running: it says READY once
  // compiled, and answers each "pick" on a line.
  function fakePowerShell(answer) {
    const spawned = [];
    const spawnImpl = () => {
      const child = new EventEmitter();
      child.stdout = new PassThrough();
      child.stderr = new PassThrough();
      child.stdin = new PassThrough();
      child.stdin.setEncoding('utf8');
      child.stdin.on('data', line => { if (line.trim() === 'pick') answer(child); });
      child.stdin.on('finish', () => child.emit('close', 0));
      setTimeout(() => child.stdout.write('READY\r\n'), 5);
      spawned.push(child);
      return child;
    };
    return { spawnImpl, spawned };
  }
  const folder = 'C:\\Users\\me\\Work Folder';

  test('warming starts it once, and every pick after uses the same one', async () => {
    const ps = fakePowerShell(child => child.stdout.write(`PICKED:${folder}\r\n`));
    const session = createWindowsSession({ spawnImpl: ps.spawnImpl });
    await Promise.all([session.warm(), session.warm()]);
    expect(await session.pick()).toEqual({ path: folder });
    expect(await session.pick()).toEqual({ path: folder });
    expect(ps.spawned).toHaveLength(1);
  });

  test('Cancel and a failure are told apart', async () => {
    let next = 'CANCELLED';
    const session = createWindowsSession({ spawnImpl: fakePowerShell(child => child.stdout.write(`${next}\n`)).spawnImpl });
    expect(await session.pick()).toEqual({ cancelled: true });
    next = 'ERROR:Access is denied.';
    expect(await session.pick()).toEqual({ unavailable: 'Access is denied.' });
  });

  test('if it dies while the window is open, the page hears so, and the next pick starts a new one', async () => {
    const ps = fakePowerShell(child => child.emit('close', 1));
    const session = createWindowsSession({ spawnImpl: ps.spawnImpl });
    expect((await session.pick()).unavailable).toBeTruthy();
    await session.pick();
    expect(ps.spawned).toHaveLength(2);
  });

  test('no PowerShell at all reads as missing, not as an error', async () => {
    const session = createWindowsSession({ spawnImpl: () => { throw Object.assign(new Error('spawn powershell.exe ENOENT'), { code: 'ENOENT' }); } });
    expect(await session.pick()).toEqual({ missing: true });
  });

  test('left unused, it is let go', async () => {
    const ps = fakePowerShell(() => {});
    const session = createWindowsSession({ spawnImpl: ps.spawnImpl, idleMs: 20 });
    await session.warm();
    await new Promise(r => setTimeout(r, 60));
    expect(ps.spawned[0].stdin.writableEnded).toBe(true);
  });
});
