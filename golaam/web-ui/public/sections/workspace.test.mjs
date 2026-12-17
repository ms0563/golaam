import { describe, expect, test } from 'bun:test';
import { resumedFolder } from './workspace.mjs';

// The chip above the box names the folder a chat works in. A chat you go back
// to names it as you named it (a Studio project: "Golaam intro"), not by the
// last part of its path ("golaam-intro"): found while drawing slice 4e.

describe("a resumed chat's folder, named as you named it", () => {
  const list = [{ id: 'w1', name: 'Golaam intro', path: String.raw`C:\Users\sam\.golaam-next\studio\work\golaam-intro` }];

  test('a folder you named is called by its name, matched as the computer matches folders', () => {
    expect(resumedFolder('c:/users/sam/.golaam-next/studio/work/golaam-intro/', list)).toEqual({ id: 'w1', name: 'Golaam intro' });
  });

  test('a folder never named is called by the last part of its path; none, "its own folder"', () => {
    expect(resumedFolder(String.raw`D:\work\thesis`, list)).toEqual({ id: '', name: 'thesis' });
    expect(resumedFolder('', list)).toEqual({ id: '', name: 'its own folder' });
    expect(resumedFolder('/Users/Sam/work', [{ id: 'm', name: 'Work', path: '/users/sam/work' }])).toEqual({ id: '', name: 'work' });
  });
});
