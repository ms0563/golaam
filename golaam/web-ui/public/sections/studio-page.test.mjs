import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'bun:test';
import { heardWords, libraryItems, matchesQuery, projectCounts, tileRatio } from './studio-page.mjs';

// Studio's page (decisions/0004, slice 4b): the words and choices it draws from
// the one list Made and the Library share. No DOM at module scope.

const items = [
  { name: 'a.jpg', kind: 'picture', made: { prompt: 'a leather strap on oak' } },
  { name: 'talk (clip 1).mp4', kind: 'video', project: { id: 'sbga', name: 'SBGA211, a year later' }, story: { how: 'clip', title: 'The dial shot', shape: 'tall' } },
  { name: 'said.mp3', kind: 'audio' },
  { name: 'output.mp4', kind: 'video', project: { id: 'cox', name: 'cox-bazar' }, story: { how: 'render', title: 'reel-1' } },
];

describe("Studio's Library: Made's one list, chosen by kind, project and words", () => {
  test('a kind, a project, words: each narrows, together they combine', () => {
    expect(libraryItems(items, {}).length).toBe(4);
    expect(libraryItems(items, { kind: 'pictures' }).map(i => i.name)).toEqual(['a.jpg']);
    expect(libraryItems(items, { kind: 'videos' }).map(i => i.name)).toEqual(['talk (clip 1).mp4', 'output.mp4']);
    expect(libraryItems(items, { kind: 'voices' }).map(i => i.name)).toEqual(['said.mp3']);
    expect(libraryItems(items, { project: 'cox' }).map(i => i.name)).toEqual(['output.mp4']);
    // By what is shown (a clip's title, a project's name, a picture's prompt), in any case.
    expect(libraryItems(items, { query: 'DIAL' }).map(i => i.name)).toEqual(['talk (clip 1).mp4']);
    expect(libraryItems(items, { query: 'strap' }).map(i => i.name)).toEqual(['a.jpg']);
    expect(libraryItems(items, { kind: 'videos', query: 'cox' }).map(i => i.name)).toEqual(['output.mp4']);
    expect(matchesQuery('ঘড়ির রিভিউ', 'রিভিউ')).toBe(true);
  });

  test('each tile is framed in the shape it was made in', () => {
    expect(tileRatio(items[1])).toBe('9 / 16');
    expect(tileRatio({ kind: 'picture', width: 1344, height: 768 })).toBe('1344 / 768');
    expect(tileRatio(items[2])).toBe('1 / 1');
    expect(tileRatio(items[3])).toBe('9 / 16');
    expect(tileRatio({ kind: 'video' })).toBe('16 / 9');
  });

  test("footage says whether Golaam heard it, and stock clips say they are stock", () => {
    expect(heardWords({ heard: true, words: 21480 })).toBe(`Heard · ${(21480).toLocaleString()} words`);
    expect(heardWords({ heard: false })).toBe('Not heard yet');
    expect(heardWords({ stock: true })).toBe('Stock footage, downloaded for a video · credits kept');
  });
});

describe("Studio's Projects: what each holds, only what it has", () => {
  test('recordings and how many were heard, then edits, clips and finished videos', () => {
    expect(projectCounts({ footage: 1, heard: 1, edits: 2, clips: 3 })).toBe('1 recording, heard · 2 edits · 3 clips');
    expect(projectCounts({ footage: 3, heard: 1, clips: 1 })).toBe('3 recordings, 1 heard · 1 clip');
    expect(projectCounts({ footage: 2, heard: 2 })).toBe('2 recordings, all heard');
    expect(projectCounts({ renders: 1 })).toBe('1 video');
    expect(projectCounts({})).toBe('Nothing in it yet');
  });

  test('pictures count too: a project of only pictures is not "Nothing in it yet" (film, 2026-12-03)', () => {
    expect(projectCounts({ pictures: 10 })).toBe('10 pictures');
    expect(projectCounts({ pictures: 1 })).toBe('1 picture');
    expect(projectCounts({ footage: 1, renders: 1, pictures: 4 })).toBe('1 recording · 1 video · 4 pictures');
  });
});

// A project card's 140px strip drew a 9:16 video at its own height (258x459) and showed its top 30%:
// the strip's grid row grew to the video. One cell the strip's size makes height: 100% the strip's.
// (A text check: bun has no layout; measured live 2026-12-01.)
describe("a project card's video fills its strip", () => {
  const css = readFileSync(new URL('../style.css', import.meta.url), 'utf8');
  const rule = (sel) => css.match(new RegExp(`(?:^|\\n)${sel.replace(/[.]/g, '\\.')}\\s*\\{([^}]*)\\}`))?.[1] ?? '';

  test('the strip has one cell its own size, and the video covers it from the middle', () => {
    expect(rule('.studio-project-art')).toMatch(/grid-template:\s*100%\s*\/\s*100%/);
    expect(rule('.studio-project-art video')).toMatch(/height:\s*100%[^]*object-fit:\s*cover/);
  });
});
