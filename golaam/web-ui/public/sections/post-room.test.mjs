import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'bun:test';
import { isPicture, isVideo, kitPicture, packAsk, packable, phoneWords, postNote, shapeWords } from './post-room.mjs';

// Ready to post (decisions/0004, slice 4e, made lean: "one sentence in, finished
// posts out"): what Golaam packed, shown by shape, sent by you.

describe('a kit, by shape', () => {
  test('a shape said plainly; a file without one by its kind', () => {
    expect(shapeWords({ path: 'a.mp4', shape: 'tall' })).toBe('Tall · 9:16');
    expect(shapeWords({ path: 'a.mp4' })).toBe('Video');
    expect(shapeWords({ path: 'cover.PNG' })).toBe('Picture');
    expect(shapeWords({ path: 'notes.srt' })).toBe('File');
    expect([isVideo('x.mov'), isPicture('x.webp'), isVideo('x.png')]).toEqual([true, true, false]);
  });

  test('what goes with a file to the phone: the caption, then the hashtags', () => {
    expect(phoneWords({ caption: 'Short words.', hashtags: ['#a', '#b'] })).toBe('Short words.\n\n#a #b');
    expect(phoneWords({ hashtags: [] })).toBe('');
  });

  test('a message sent from here names the kit (shown as sent)', () => {
    expect(postNote({ forRel: 'clips/talk (clip 1).mp4', name: 'talk (clip 1)' })).toBe('[Ready to post · clips/talk (clip 1).mp4]');
    expect(postNote({ forRel: null, name: 'reel-1' })).toBe('[Ready to post · reel-1]');
  });
});

describe("a project's finished things, packed or not", () => {
  test('edits, clips and finished videos, each with its kit if there is one (the same file, as the computer compares)', () => {
    const items = [
      { name: 'talk (edit 1).mp4', path: String.raw`C:\h\studio\work\t\edits\talk (edit 1).mp4`, story: { how: 'edit', from: 'talk.mp4' } },
      { name: 'talk (clip 1).mp4', path: String.raw`C:\h\studio\work\t\clips\talk (clip 1).mp4`, story: { how: 'clip' } },
      { name: 'dial.jpg', path: 'C:/h/pictures/dial.jpg', kind: 'picture' },
    ];
    const kits = [{ name: 'talk (edit 1)', for: 'c:/h/studio/work/t/edits/talk (edit 1).mp4' }];
    expect(packable(items, kits).map(r => [r.item.name, r.kit?.name ?? null])).toEqual([['talk (edit 1).mp4', 'talk (edit 1)'], ['talk (clip 1).mp4', null]]);
  });

  test("every kit has its row, a picture's or an album's too; finished pictures not packed yet ask to be (film R)", () => {
    // Film R (2026-11-27): "Kit · 1" over "Nothing finished yet": a kit saved for a picture had no row,
    // so Ready to post could never be opened for photos.
    const dir = 'C:/h/studio/work/ballery';
    const items = [
      { name: 'locket-portrait.jpg', kind: 'picture', path: `${dir}/locket-portrait.jpg`, story: { how: 'picture' } },
      { name: 'hoops-square.jpg', kind: 'picture', path: `${dir}/hoops/final/hoops-square.jpg`, story: { how: 'picture', final: true } },
      { name: 'ring-square.jpg', kind: 'picture', path: `${dir}/ring/final/ring-square.jpg`, story: { how: 'picture', final: true } },
      { name: 'warm-bg.jpg', kind: 'picture', path: `${dir}/warm-bg.jpg`, story: { how: 'picture' } },
    ];
    const kits = [
      { name: 'locket-portrait', for: `${dir}/locket-portrait.jpg`, files: [{ path: `${dir}/locket-portrait.jpg` }], covers: [] },
      { name: 'album', for: `${dir}/album-cover.jpg`, files: [{ path: `${dir}/ring/final/ring-square.jpg` }], covers: [] },
    ];
    const rows = packable(items, kits);
    expect(rows.map(r => [r.item.name, r.kit?.name ?? null])).toEqual([['locket-portrait.jpg', 'locket-portrait'], ['album-cover.jpg', 'album'], ['hoops-square.jpg', null]]);
    expect(rows[1].item).toMatchObject({ kind: 'picture', path: `${dir}/album-cover.jpg` });
    expect(packAsk(rows[2].item)).toBe('Make hoops-square.jpg ready to post: the sizes it needs and the words in my voice');
    expect(kitPicture(kits[1], rows[1].item)).toBe(`${dir}/album-cover.jpg`);
    expect(kitPicture({ files: [{ path: 'a.mp4' }, { path: 'b.png' }], covers: ['c.jpg'] }, { kind: 'video', path: 'a.mp4' })).toBe('c.jpg');
    expect(kitPicture({ files: [{ path: 'a.mp4' }], covers: [] }, { kind: 'video', path: 'a.mp4' })).toBeNull();
  });

  test('"Make it ready to post" puts plain words in the box; the model does the rest', () => {
    expect(packAsk({ name: 'talk (edit 1).mp4', story: { from: 'talk.mp4' } })).toBe('Make talk (edit 1).mp4 (from talk.mp4) ready to post: the shapes it needs, two or three covers to test, and the words in my voice');
  });
});

// Ready to post: a file whose shape differs from its frame showed only its top (Ballery's 4:5 cover
// in a 16:9 box drew 84x105 in 86x48: candles, no locket). One cell the frame's size fixes it.
// (A text check: bun has no layout; measured live 2026-12-01.)
describe('a post frame and a cover fill their box', () => {
  const css = readFileSync(new URL('../style.css', import.meta.url), 'utf8');
  const rule = (sel) => css.match(new RegExp(`(?:^|\\n)${sel.replace(/[.]/g, '\\.')}\\s*\\{([^}]*)\\}`))?.[1] ?? '';

  test('the frame has one cell its own size, and its picture or video covers it from the middle', () => {
    expect(rule('.post-frame')).toMatch(/grid-template:\s*100%\s*\/\s*100%/);
    expect(rule('.post-frame img, .post-frame video')).toMatch(/height:\s*100%[^]*object-fit:\s*cover/);
  });
});
