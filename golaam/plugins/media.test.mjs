import { afterAll, afterEach, beforeEach, describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import plugin, { EDIT_DESCRIPTION, KIT_DESCRIPTION, PICTURE_DESCRIPTION, LISTEN_DESCRIPTION, runReadyToPost, MEDIA_KEY_NAMES, insideGolaamHome, offeredMedia, runEditRecording, runListen, runMakePicture, runMakeSpeech, runMakeVideo, savePath } from './media.mjs';
import { __testing as listening } from '../engines/listenEngines.ts';
import { __testing as editing } from '../engines/wordEdit.ts';

// Hermetic: a throwaway golaam-next home and no keys, so nothing can reach a
// vendor; the paid paths stop at the question (the fake ask refuses).
const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'gn-media-'));
afterAll(() => fs.rmSync(ROOT, { recursive: true, force: true }));
const KEYS = ['GEMINI_API_KEY', 'OPENROUTER_API_KEY', 'OPENAI_API_KEY', 'FAL_KEY', 'CLOUDFLARE_API_KEY', 'CLOUDFLARE_ACCOUNT_ID', 'GROQ_API_KEY', 'ELEVENLABS_API_KEY'];
let saved;
beforeEach(() => {
  saved = Object.fromEntries([...KEYS, 'GOLAAM_CONFIG_DIR'].map(k => [k, process.env[k]]));
  for (const k of KEYS) delete process.env[k];
  process.env.GOLAAM_CONFIG_DIR = path.join(ROOT, 'home');
  // Hermetic: never probe this computer for a Python; a test that wants one says so.
  listening.setSystemPython(null);
  editing.setFfmpeg(false);
});
afterEach(() => {
  for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  listening.setSystemPython(undefined);
  editing.setFfmpeg(undefined);
});

function context(over = {}) {
  const asked = [];
  return {
    asked,
    sessionID: 'ses_1', directory: path.join(ROOT, 'project'), abort: new AbortController().signal,
    ask: async req => { asked.push(req); throw new Error('The user rejected permission to use this specific tool call.'); },
    ...over,
  };
}

describe('as OpenCode loads it', () => {
  test('three tools with the old names; optional inputs stay optional', async () => {
    process.env.GEMINI_API_KEY = 'test-key';
    const hooks = await plugin.server({ directory: ROOT });
    expect(Object.keys(hooks.tool)).toEqual(['MakePicture', 'MakeVideo', 'MakeSpeech', 'ReadyToPost']);
    const pic = hooks.tool.MakePicture.args;
    expect(pic.prompt.isOptional()).toBe(true);
    expect(pic.count.safeParse(5).success).toBe(false);
    expect(hooks.tool.MakeVideo.description).toContain('Every video engine is paid');
  });

  // The user, 2026-10-13: offered only when usable (~1.7k tokens a message otherwise), as search.mjs does.
  test('a tool is offered only when an engine of its kind is connected', async () => {
    expect(offeredMedia()).toEqual([]);
    expect((await plugin.server({ directory: ROOT })).tool).toBeUndefined();
    process.env.FAL_KEY = 'test-key';
    // Packing pictures ready to post needs neither Whisper nor ffmpeg (film R): offered with a picture engine.
    expect(Object.keys((await plugin.server({ directory: ROOT })).tool)).toEqual(['MakePicture', 'ReadyToPost']);
    delete process.env.FAL_KEY;
    process.env.GROQ_API_KEY = 'test-key';
    expect(offeredMedia()).toEqual(['MakeSpeech', 'Listen']);
    process.env.OPENROUTER_API_KEY = 'test-key';
    expect(offeredMedia()).toEqual(['MakePicture', 'MakeVideo', 'MakeSpeech', 'Listen', 'ReadyToPost']);
  });

  // Film R (2026-11-27): Claude read "it cannot edit an existing photo" and made its own crop; and a kit
  // came with 11 hashtags against the shop profile's "one or two at most".
  test("the person's own photos are pointed to Studio's road; a kit's words follow the shop profile", async () => {
    const hooks = await plugin.server({ directory: ROOT });
    expect(PICTURE_DESCRIPTION).toMatch(/person's own photo.*studio skill/s);
    expect(KIT_DESCRIPTION).toContain('studio/brand/01-shop-profile.md');
    expect(KIT_DESCRIPTION).toMatch(/hashtags.*as many as it says/s);
    expect(hooks).toBeDefined();
  });

  test('the keys that connect an engine, so saving or removing one starts the engine again', () => {
    for (const name of ['FAL_KEY', 'CLOUDFLARE_API_KEY', 'CLOUDFLARE_ACCOUNT_ID', 'GEMINI_API_KEY', 'OPENROUTER_API_KEY', 'OPENAI_API_KEY', 'GROQ_API_KEY']) expect(MEDIA_KEY_NAMES).toContain(name);
    expect(MEDIA_KEY_NAMES).not.toContain('SERPER_API_KEY');
  });
});

describe('the old rules', () => {
  test('a prompt (or text) is required to make anything', async () => {
    await expect(runMakePicture({}, context())).rejects.toThrow('prompt is required');
    await expect(runMakeVideo({ prompt: ' ' }, context())).rejects.toThrow('prompt is required');
    await expect(runMakeSpeech({}, context())).rejects.toThrow('text is required');
  });

  test('an engine that is not connected never asks: it says what is missing', async () => {
    const ctx = context();
    await expect(runMakePicture({ prompt: 'a cat', engine: 'gemini' }, ctx)).rejects.toThrow(/GEMINI_API_KEY/);
    expect(ctx.asked).toEqual([]);
  });

  test('a paid engine asks first, with its card; a refusal spends nothing', async () => {
    process.env.GEMINI_API_KEY = 'test-key';
    const ctx = context();
    await expect(runMakePicture({ prompt: 'a cat', engine: 'gemini' }, ctx)).rejects.toThrow('rejected');
    expect(ctx.asked).toHaveLength(1);
    expect(ctx.asked[0]).toMatchObject({ permission: 'MakePicture', patterns: ['gemini'], metadata: { card: { toolName: 'MakePicture', input: { prompt: 'a cat', engine: 'gemini' } } } });
    // Nothing was saved.
    expect(fs.existsSync(path.join(ROOT, 'home', 'pictures'))).toBe(false);
  });

  test('an unknown engine is refused by name', async () => {
    await expect(runMakePicture({ prompt: 'x', engine: 'nope' }, context())).rejects.toThrow();
  });
});

describe('where files go', () => {
  test("~ and relative paths, from the chat's folder", () => {
    expect(savePath('~/pics', 'C:/proj')).toBe(path.resolve(os.homedir(), 'pics'));
    expect(savePath('out/cat.png', 'C:/proj')).toBe(path.resolve('C:/proj', 'out/cat.png'));
    expect(savePath('  ', 'C:/proj')).toBeUndefined();
  });

  test("golaam-next's own folders are home; anything else asks like a file write", () => {
    expect(insideGolaamHome(path.join(ROOT, 'home', 'pictures', 'a.png'))).toBe(true);
    expect(insideGolaamHome(path.join(ROOT, 'elsewhere', 'a.png'))).toBe(false);
  });
});

describe('off the record (board "Off the record" v3, T7a)', () => {
  test("a picture made in such a chat (or its helper) is kept, with a plain name and no note of the chat's words", async () => {
    process.env.OPENAI_API_KEY = 'test-key';
    const home = path.join(ROOT, 'off-home');
    process.env.GOLAAM_CONFIG_DIR = home;
    const { createOffRecord } = await import('../memory/off-record.mjs');
    createOffRecord({ home }).add({ session: 'ses_off' });
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]).toString('base64');
    const realFetch = globalThis.fetch;
    globalThis.fetch = async () => new Response(JSON.stringify({ data: [{ b64_json: png }] }), { status: 200 });
    try {
      const client = { session: { get: async ({ path: { id } }) => ({ data: { id, parentID: id === 'ses_helper' ? 'ses_off' : undefined } }) } };
      const hooks = await plugin.server({ directory: ROOT, client }, { home });
      for (const sessionID of ['ses_off', 'ses_helper', 'ses_plain']) {
        await hooks.tool.MakePicture.execute({ prompt: 'my landlord Mr Ahmed', engine: 'openai' }, context({ sessionID, ask: async () => {} }));
      }
    } finally {
      globalThis.fetch = realFetch;
    }
    const files = fs.readdirSync(path.join(home, 'pictures')).sort();
    expect(files.filter(f => /-picture(-2)?[.]png$/.test(f))).toHaveLength(2);
    // The ordinary chat's picture keeps its words and its note, as before.
    expect(files.filter(f => f.includes('landlord'))).toHaveLength(2);
    expect(files.filter(f => f.endsWith('.json')).every(f => f.includes('landlord'))).toBe(true);
  });
});

// Studio's Edit room, slice 1 (decisions/0004): hearing a recording.
describe('Listen', () => {
  test('offered with no account at all when a Python can set Whisper up here; never without either', () => {
    expect(offeredMedia()).toEqual([]);
    listening.setSystemPython(['python']);
    expect(offeredMedia()).toEqual(['Listen']);
  });

  test('its description is short, and says nothing is uploaded on this computer', () => {
    expect(LISTEN_DESCRIPTION.length).toBeLessThan(700);
    expect(LISTEN_DESCRIPTION).toContain('nothing uploaded');
  });

  test('nothing to listen with: it says how to get something, before asking anything', async () => {
    const ctx = context();
    await expect(runListen({ file: 'clip.mp4' }, ctx)).rejects.toThrow('Nothing can listen yet');
    expect(ctx.asked).toEqual([]);
  });

  test("saving the transcript outside Golaam's folders asks first, as a file write does", async () => {
    process.env.GROQ_API_KEY = 'test-key';
    const ctx = context();
    await expect(runListen({ file: 'clip.mp4', save_to: path.join(ROOT, 'elsewhere') }, ctx)).rejects.toThrow('rejected permission');
    expect(ctx.asked).toEqual([expect.objectContaining({ permission: 'edit' })]);
  });
});

// Studio's Edit room, slice 2: editing a recording by its words.
describe('EditRecording', () => {
  test('offered when Golaam can listen and an ffmpeg is here, never otherwise', () => {
    listening.setSystemPython(['python']);
    expect(offeredMedia()).toEqual(['Listen']);
    editing.setFfmpeg(true);
    expect(offeredMedia()).toEqual(['Listen', 'EditRecording', 'ReadyToPost']);
    expect(EDIT_DESCRIPTION.length).toBeLessThan(800);
    expect(KIT_DESCRIPTION.length).toBeLessThan(800);
  });

  test('no words for it yet: it says to listen first', async () => {
    await expect(runEditRecording({ file: 'clip.mp4' }, context())).rejects.toThrow('listen to it first');
  });

  test("the words, numbered, from the transcript Listen saved in the chat's folder", async () => {
    const dir = path.join(ROOT, 'project', 'transcripts');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'clip.words.json'), JSON.stringify({ version: 1, file: 'clip.mp4', engine: 'local', model: 'base', duration: 3, segments: [{ text: 'Hi there.', start: 0, end: 1 }], words: [{ text: ' Hi', start: 0, end: 0.4 }, { text: ' there.', start: 0.4, end: 1 }] }));
    const out = await runEditRecording({ file: 'clip.mp4' }, context());
    expect(out).toBe('Words #0 to #1 of 2 (0:00 to 0:01):\n0:00  #0 Hi #1 there.');
  });

  test("making the edit outside Golaam's folders asks first", async () => {
    const ctx = context();
    await expect(runEditRecording({ file: 'clip.mp4', action: 'cut', cuts: [{ from: 0, to: 0 }] }, ctx)).rejects.toThrow('rejected permission');
    expect(ctx.asked).toEqual([expect.objectContaining({ permission: 'edit' })]);
  });
});

// Slice 4e: what Golaam made, packed ready to post (shapes, covers, words), saved
// for Studio's Kit tab and Ready to post. Nothing is posted.
describe('ReadyToPost', () => {
  const project = () => path.join(ROOT, 'home', 'studio', 'work', 'talk');
  function made(...rels) {
    for (const rel of rels) { fs.mkdirSync(path.dirname(path.join(project(), rel)), { recursive: true }); fs.writeFileSync(path.join(project(), rel), 'x'); }
  }

  test('a kit: its files by shape, covers, words; paths as the chat named them, saved in kits/', async () => {
    made('edits/talk (edit 1).mp4', 'clips/talk (clip 1).mp4', 'covers/a.png');
    const out = await runReadyToPost({
      for: 'edits/talk (edit 1).mp4',
      files: [{ file: 'clips/talk (clip 1).mp4', shape: 'tall' }, { file: 'edits/talk (edit 1).mp4', shape: 'wide' }],
      covers: ['covers/a.png'], titles: ['One', 'Two'], caption: 'Short words.', description: 'Longer words.', hashtags: ['#talk'],
      alt: [{ file: 'covers/a.png', text: 'A dial in window light' }],
    }, context({ directory: project() }));
    expect(out).toContain('Nothing was posted');
    const kit = JSON.parse(fs.readFileSync(path.join(project(), 'kits', 'talk (edit 1).kit.json'), 'utf8'));
    expect(kit.for).toBe(path.join(project(), 'edits', 'talk (edit 1).mp4'));
    expect(kit.files.map(f => [path.basename(f.path), f.shape])).toEqual([['talk (clip 1).mp4', 'tall'], ['talk (edit 1).mp4', 'wide']]);
    expect(kit).toMatchObject({ titles: ['One', 'Two'], caption: 'Short words.', hashtags: ['#talk'] });
    expect(kit.alt[0]).toMatchObject({ path: path.join(project(), 'covers', 'a.png'), text: 'A dial in window light' });
  });

  test('a file that is not there is refused, by name, before anything is saved', async () => {
    made('edits/talk (edit 1).mp4');
    await expect(runReadyToPost({ for: 'edits/talk (edit 1).mp4', files: [{ file: 'clips/nope.mp4' }] }, context({ directory: project() }))).rejects.toThrow('nope.mp4');
  });

  test("saving a kit outside Golaam's folders asks first", async () => {
    const outside = path.join(ROOT, 'elsewhere');
    fs.mkdirSync(outside, { recursive: true });
    fs.writeFileSync(path.join(outside, 'v.mp4'), 'x');
    const ctx = context({ directory: outside });
    await expect(runReadyToPost({ for: 'v.mp4', caption: 'Hi' }, ctx)).rejects.toThrow('rejected permission');
    expect(ctx.asked).toEqual([expect.objectContaining({ permission: 'edit' })]);
  });
});
