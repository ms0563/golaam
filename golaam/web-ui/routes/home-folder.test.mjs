import { describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { keepHomePrivate } from './home-folder.mjs';

// Security review M3: Golaam's home is its owner's only on a Mac or Linux.
describe("Golaam's home is its owner's only", () => {
  test.skipIf(process.platform === 'win32')('a new home, an open one, one already closed', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'gn-homefolder-'));
    try {
      const fresh = path.join(root, 'new', 'golaam');
      keepHomePrivate(fresh);
      expect(fs.statSync(fresh).mode & 0o777).toBe(0o700);

      const open = path.join(root, 'open');
      fs.mkdirSync(open);
      fs.chmodSync(open, 0o755);
      fs.writeFileSync(path.join(open, 'memory.md'), 'a fact');
      keepHomePrivate(open);
      expect(fs.statSync(open).mode & 0o777).toBe(0o700);
      expect(fs.readFileSync(path.join(open, 'memory.md'), 'utf8')).toBe('a fact');

      keepHomePrivate(open);
      expect(fs.statSync(open).mode & 0o777).toBe(0o700);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  test('on Windows the folder is made and its mode left alone', () => {
    const calls = [];
    const fake = {
      mkdirSync: (p, o) => calls.push(['mkdir', p, o.mode]),
      statSync: () => { calls.push(['stat']); return { mode: 0o755 }; },
      chmodSync: () => calls.push(['chmod']),
    };
    keepHomePrivate('C:/Users/me/.golaam-next', { platform: 'win32', fs: fake });
    expect(calls).toEqual([['mkdir', 'C:/Users/me/.golaam-next', 0o700]]);
  });
});
