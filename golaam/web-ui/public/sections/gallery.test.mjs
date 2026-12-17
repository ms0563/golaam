import { describe, expect, test } from 'bun:test';
import { clockOf, detailRows, kindLabel, madeTitle, mediaCaption, storyLine } from './gallery.mjs';

/**
 * The caption under a tile.
 *
 * MakePicture names its files `<date>-<time>-<the prompt, trimmed>.jpg`, so the
 * filename is the ONLY description these files carry — there is no sidecar and
 * no metadata. Turning it back into words is the difference between a gallery
 * and a directory listing.
 *
 * Importing gallery.mjs is safe here: it touches no DOM at module scope, only
 * inside createGallery().
 */
describe('mediaCaption', () => {
  test('recovers the prompt from a generated filename', () => {
    expect(mediaCaption('20260914-140703-a-lighthouse-on-a-cliff-at.jpg')).toBe(
      'A lighthouse on a cliff at',
    );
    expect(mediaCaption('20260914-135655-a-cute-red-panda-sitting-comfortably.jpg')).toBe(
      'A cute red panda sitting comfortably',
    );
  });

  test('a file that is not stamped keeps its own name', () => {
    // Anything a user dropped in, or a tool that names files its own way.
    expect(mediaCaption('holiday-photo.png')).toBe('Holiday photo');
    expect(mediaCaption('report.mp3')).toBe('Report');
  });

  test('underscores read as spaces too', () => {
    expect(mediaCaption('20260914-140703-red_panda_on_a_log.jpg')).toBe('Red panda on a log');
  });

  test('a stamp with nothing after it falls back to the whole name', () => {
    // Otherwise the tile is captioned with an empty string and looks broken.
    expect(mediaCaption('20260914-140703-.jpg')).toBe('20260914-140703-');
  });

  test('no name at all is no caption, not a crash', () => {
    expect(mediaCaption('')).toBe('');
    expect(mediaCaption(undefined)).toBe('');
    expect(mediaCaption(null)).toBe('');
  });

  test('a name that is only an extension survives', () => {
    expect(mediaCaption('.gitkeep')).toBe('.gitkeep');
  });
});

describe('detailRows', () => {
  const base = {
    name: 'a.jpg', size: 818000, mtime: Date.UTC(2026, 8, 14, 12, 0),
    width: 1024, height: 1024,
    // String.raw, because a Windows path in a normal string literal quietly
    // loses every separator: '\U' and '\s' are just the letters U and s, so
    // the value becomes "C:Userssam.golaampicturesa.jpg" with nothing to split
    // on — which is exactly how this fixture was wrong the first time.
    path: String.raw`C:\Users\sam\.golaam\pictures\a.jpg`,
  };

  test('names the engine and model when the sidecar recorded them', () => {
    const rows = detailRows({ ...base, made: {
      engine: { label: 'Cloudflare Workers AI', free: true },
      model: { label: 'flux-1-schnell' },
    } });
    const madeBy = rows.find(([k]) => k === 'Made by');
    expect(madeBy[1]).toBe('Cloudflare Workers AI');
    expect(madeBy[2]).toContain('free');
    expect(madeBy[2]).toContain('flux-1-schnell');
  });

  test('a paid engine shows what it cost, not the word free', () => {
    const rows = detailRows({ ...base, made: {
      engine: { label: 'OpenRouter', free: false },
      model: { label: 'sdxl' },
      cost: 'USD 0.04 a picture',
    } });
    expect(rows.find(([k]) => k === 'Made by')[2]).toContain('0.04');
  });

  test('the sidecar date wins over the file date', () => {
    // mtime is when these BYTES were last written, which a copy, a move or a
    // backup restore all change. madeAt is when it was actually made.
    const rows = detailRows({ ...base, made: { madeAt: '2026-09-14T14:07:03.000Z' } });
    expect(rows.find(([k]) => k === 'When')[1]).toContain('2026');
    expect(rows.find(([k]) => k === 'When')[1]).not.toBe(new Date(base.mtime).toLocaleString());
  });

  test('a corrupt sidecar date falls back to the file, not to Invalid Date', () => {
    const rows = detailRows({ ...base, made: { madeAt: 'not a date' } });
    expect(rows.find(([k]) => k === 'When')[1]).toBe(new Date(base.mtime).toLocaleString());
  });

  test('a file from before sidecars says so instead of inventing one', () => {
    // The five pictures already on disk will read exactly this. Guessing an
    // engine would be worse than admitting the record does not exist.
    const rows = detailRows(base);
    const madeBy = rows.find(([k]) => k === 'Made by');
    expect(madeBy[1]).toBe('not recorded');
    expect(madeBy[2]).toMatch(/before/i);
  });

  test('dimensions appear only when they were readable', () => {
    expect(detailRows(base).find(([k]) => k === 'File')[1]).toContain('1024×1024');
    const noSize = detailRows({ ...base, width: undefined, height: undefined });
    expect(noSize.find(([k]) => k === 'File')[1]).not.toContain('×');
  });

  test('WHERE shortens the path to the config folder', () => {
    // The row is about which of Golaam's folders this lives in, not about
    // which user is logged in.
    expect(detailRows(base).find(([k]) => k === 'Where')[1]).toBe('~/.golaam/pictures');
  });

  test('a posix path works the same', () => {
    const rows = detailRows({ ...base, path: '/home/sam/.golaam/audio/said.mp3' });
    expect(rows.find(([k]) => k === 'Where')[1]).toBe('~/.golaam/audio');
  });

  test('a path outside the config folder is shown as it is', () => {
    const rows = detailRows({ ...base, path: '/tmp/elsewhere/a.jpg' });
    expect(rows.find(([k]) => k === 'Where')[1]).toBe('tmp/elsewhere');
  });

  test('no path drops the row rather than throwing', () => {
    // Every field here comes off the wire. A blank dialog is worse than a
    // missing line.
    const rows = detailRows({ ...base, path: undefined });
    expect(rows.map(r => r[0])).not.toContain('Where');
    expect(rows.length).toBeGreaterThan(2);
  });

  test('voice and length show up only for what has them', () => {
    const speech = detailRows({ ...base, name: 'x.mp3', made: { voice: 'Aurora', seconds: 12 } });
    expect(speech.map(r => r[0])).toContain('Voice');
    expect(detailRows(base).map(r => r[0])).not.toContain('Voice');
  });
});

describe("what Golaam made by editing: one list with Studio's Library", () => {
  const clip = {
    name: 'intro (clip 1).mp4', kind: 'video', size: 32800, mtime: Date.UTC(2026, 10, 20, 8, 32),
    path: String.raw`C:\Users\sam\.golaam-next\studio\work\golaam-intro\clips\intro (clip 1).mp4`,
    project: { id: 'golaam-intro', name: 'Golaam intro' },
    story: { how: 'clip', from: 'intro.mp4', seconds: 1.8, shape: 'square', title: 'The promise', captions: 'burned' },
  };

  test('says what it is and that Golaam made it, never "not recorded"', () => {
    const rows = detailRows(clip);
    expect(rows.find(([k]) => k === 'Made by').slice(0, 3)).toEqual(['Made by', 'Golaam, from the words of intro.mp4', 'on this computer · free']);
    expect(rows.map(r => r[0])).toEqual(['Made by', 'Project', 'When', 'File', 'Length', 'Where']);
    expect(storyLine(clip)).toBe('A clip of intro.mp4, cut by its words: square, captions burned in.');
    expect(storyLine({ story: { how: 'edit' } })).toBe('An edit, cut by its words.');
  });

  test("Where shortens from this Golaam's home, .golaam-next (it showed the user's name)", () => {
    expect(detailRows(clip).find(([k]) => k === 'Where')[1]).toBe('~/.golaam-next/studio/work/golaam-intro/clips');
  });

  test("a picture Golaam made in a project says so: a picture, its size, made by Golaam or by its engine (film R)", () => {
    const sized = { name: 'locket-square-1080x1080.jpg', kind: 'picture', width: 1080, height: 1080, size: 1, mtime: 0, path: '/h/studio/work/ballery/final/locket-square-1080x1080.jpg', project: { id: 'ballery', name: 'Ballery' }, story: { how: 'picture', final: true }, made: null };
    expect(kindLabel(sized)).toBe('Picture · 1080×1080');
    expect(madeTitle(sized)).toBe('Locket square 1080x1080');
    expect(detailRows(sized).find(([k]) => k === 'Made by').slice(0, 3)).toEqual(['Made by', 'Golaam, in Studio', 'on this computer · free']);
    expect(storyLine(sized)).toBe("Finished: it passed Studio's check, ready to post.");
    const drawn = { ...sized, story: { how: 'picture' }, made: { prompt: 'cream linen', engine: { label: 'Cloudflare Workers AI', free: true }, model: { label: 'FLUX.2 klein 9B' } } };
    expect(detailRows(drawn).find(([k]) => k === 'Made by').slice(0, 3)).toEqual(['Made by', 'Cloudflare Workers AI', 'free · FLUX.2 klein 9B']);
    expect(storyLine(drawn)).toBe('');
  });

  test('a clip goes by its title, a finished video by its project; the Library says what each tile is', () => {
    expect(madeTitle(clip)).toBe('The promise');
    const render = { name: 'output.mp4', kind: 'video', project: { id: 'cox', name: 'cox-bazar' }, story: { how: 'render', title: 'reel-1' } };
    expect(madeTitle(render)).toBe('cox-bazar · reel-1');
    expect(detailRows({ ...render, path: '/x/output.mp4', mtime: 0, size: 1 }).find(([k]) => k === 'Made by')[1]).toBe("Golaam's video maker");
    expect(kindLabel(clip)).toBe('Clip · square · 0:02');
    expect(kindLabel({ kind: 'picture', width: 1024, height: 768 })).toBe('Picture · 1024×768');
    expect(kindLabel({ kind: 'audio', made: { seconds: 41 } })).toBe('Voice · 0:41');
    expect(clockOf(3725)).toBe('1:02:05');
  });
});
