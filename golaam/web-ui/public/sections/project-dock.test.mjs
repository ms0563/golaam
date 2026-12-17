import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'bun:test';
import { cutOf, footageAsks, madeFor, projectFor, sameFolder } from './project-dock.mjs';

// A Studio project's work beside its chat (decisions/0004, slice 4c): which
// project a chat's folder is, what was made for it, what its buttons ask.

describe("a chat's folder is a project when it is that project's folder", () => {
  const projects = [{ id: 'golaam-intro', name: 'Golaam intro', path: String.raw`C:\Users\sam\.golaam-next\studio\work\golaam-intro` }];

  test("Windows' folders compare without case or a trailing slash; a Mac's with case", () => {
    expect(sameFolder('c:/users/sam/.golaam-next/studio/work/golaam-intro/', projects[0].path)).toBe(true);
    expect(sameFolder('/Users/Sam/work', '/users/sam/work')).toBe(false);
    expect(sameFolder('', '')).toBe(false);
  });

  test('a project folder finds its project; any other folder, none', () => {
    expect(projectFor(String.raw`C:\Users\sam\.golaam-next\studio\work\golaam-intro`, projects)?.id).toBe('golaam-intro');
    expect(projectFor(String.raw`C:\Users\sam\.golaam-next\workspace`, projects)).toBeNull();
    expect(projectFor(String.raw`C:\Users\sam\.golaam-next\studio\work\golaam-intro\clips`, projects)).toBeNull();
  });
});

describe("what was made for a project: Made's one list, by its folder and by its chats", () => {
  test('its edits and clips by project; pictures its chats asked for by the chat; nothing else', () => {
    const items = [
      { name: 'talk (clip 1).mp4', project: { id: 'p' }, story: { how: 'clip' } },
      { name: 'dial.jpg', kind: 'picture', made: { sessionId: 'ses_project', prompt: 'a dial' } },
      { name: 'other.jpg', kind: 'picture', made: { sessionId: 'ses_elsewhere' } },
      { name: 'old.jpg', kind: 'picture' },
    ];
    expect(madeFor(items, { id: 'p' }, new Set(['ses_project'])).map(i => i.name)).toEqual(['talk (clip 1).mp4', 'dial.jpg']);
  });
});

describe('the Edit tab holds what was cut, never a picture', () => {
  test("edits and clips only; a project's pictures and its finished videos are Made's (film R)", () => {
    const items = [
      { name: 'a (edit 1).mp4', story: { how: 'edit' } },
      { name: 'a (clip 1).mp4', story: { how: 'clip' } },
      { name: 'output.mp4', story: { how: 'render' } },
      { name: 'locket.jpg', kind: 'picture', story: { how: 'picture' } },
      { name: 'dial.jpg', kind: 'picture' },
    ];
    expect(cutOf(items).map(i => i.name)).toEqual(['a (edit 1).mp4', 'a (clip 1).mp4']);
  });
});

describe('footage buttons put plain words in the box (you press Enter)', () => {
  test('not heard yet: listen; heard: edit by its words, or clips', () => {
    expect(footageAsks({ rel: 'walk.mp4', words: null })).toEqual([['Listen', 'Listen to walk.mp4']]);
    expect(footageAsks({ rel: 'intro.mp4', words: 'transcripts/intro.words.json' }).map(([label]) => label)).toEqual(['Let Golaam cut it', 'Clips']);
  });
});

// A tall picture in the square Made/Kit tile was drawn at its own height and clipped at the
// tile's bottom, so the tile showed its top (cloth) and cover never cropped. The tile's one grid
// cell must be the tile's size for the picture's height: 100% to mean the tile. (A text check:
// bun has no layout; the 2026-12-01 live check measured 94x117 before and 94x94 after.)
describe('project picture thumbnails fill their square tile', () => {
  const css = readFileSync(new URL('../style.css', import.meta.url), 'utf8');
  const rule = (sel) => css.match(new RegExp(`(?:^|\\n)${sel.replace(/[.]/g, '\\.')}\\s*\\{([^}]*)\\}`))?.[1] ?? '';

  test('the tile has one cell the size of the tile', () => {
    expect(rule('.project-dock-thumb')).toMatch(/grid-template:\s*100%\s*\/\s*100%/);
  });

  test('pictures and videos fill that cell and crop to the middle, like the Library', () => {
    const fill = rule('.project-dock-thumb img, .project-dock-thumb video');
    expect(fill).toMatch(/height:\s*100%/);
    expect(fill).toMatch(/object-fit:\s*cover/);
    expect(css).not.toMatch(/\.project-dock-thumb img\s*\{[^}]*object-position/);
  });
});
