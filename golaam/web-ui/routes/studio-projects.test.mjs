import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createStudioProjectRoutes } from './studio-projects.mjs';
import { isInside, listProjects, slugOf } from '../studio-projects.mjs';

// Hermetic: a throwaway home; the editing engine stood in (no ffmpeg run here).
let home;
let edits;
beforeEach(() => { home = mkdtempSync(join(tmpdir(), 'golaam-studio-projects-')); edits = []; });
afterEach(() => rmSync(home, { recursive: true, force: true }));

const transcript = { version: 1, file: 'talk.mp4', engine: 'local', model: 'base', duration: 3, words: [{ text: ' Hi', start: 0, end: 0.4 }, { text: ' there.', start: 0.4, end: 1 }], segments: [{ text: 'Hi there.', start: 0, end: 1 }] };
const fakeEdit = async () => ({
  readTranscript: async path => JSON.parse(readFileSync(path, 'utf8')),
  DEFAULT_PAUSES: { maxPause: 0.7, keepPause: 0.35 },
  cutByWords: async args => { edits.push({ kind: 'cut', ...args }); return { file: join(args.folder, 'talk (edit 1).mp4'), after: 1 }; },
  editSummary: (words, duration, cuts) => ({ keeps: cuts.length ? [[0.4, 1]] : [[0, 1]], before: duration, after: cuts.length ? 0.6 : 1, cutWords: cuts.length, wordSeconds: 0.4, silenceSeconds: 2 }),
  makeClips: async args => { edits.push({ kind: 'clips', ...args }); return [{ file: join(args.folder, 'talk (clip 1).mp4'), seconds: 1 }]; },
});

let named = [];
beforeEach(() => { named = []; });
function routes(addWorkspace = (dir, name) => { named.push(name); return { id: 'ws-' + dir.split(/[\\/]/).pop() }; }) {
  return createStudioProjectRoutes({ home, readJson: async req => (req.body ? JSON.parse(req.body) : {}), addWorkspace, edit: fakeEdit });
}

async function request(api, method, path, body) {
  const res = { status: 0, json: undefined, writeHead(s) { this.status = s; return this; }, end(b = '') { this.json = b ? JSON.parse(String(b)) : undefined; } };
  const handled = await api.handle({ method, body: body === undefined ? '' : JSON.stringify(body) }, res, new URL(`http://x${path}`));
  return { handled, status: res.status, json: res.json };
}

describe('a project is a folder, and its chat works there', () => {
  test('a new project: a folder in Studio\'s own folder, its name kept, registered as a workspace', async () => {
    const api = routes();
    const made = await request(api, 'POST', '/api/studio/projects', { name: 'SBGA211, a year later' });
    expect(made.json.project).toMatchObject({ id: 'sbga211-a-year-later', name: 'SBGA211, a year later', workspaceId: 'ws-sbga211-a-year-later' });
    expect(named).toEqual(['SBGA211, a year later']);   // its workspace is called by the project's name
    expect(made.json.project.path).toBe(join(home, 'studio', 'work', 'sbga211-a-year-later'));
    const again = await request(api, 'POST', '/api/studio/projects', { name: 'SBGA211, a year later' });
    expect(again.json.project.id).toBe('sbga211-a-year-later-2');
    expect((await request(api, 'POST', '/api/studio/projects', { name: '  ' })).status).toBe(400);
  });

  test('a folder name in any script; something always comes out', () => {
    expect(slugOf('ঘড়ির রিভিউ')).toBe('ঘড়ির-রিভিউ');
    expect(slugOf('東京の時計店')).toBe('東京の時計店');
    expect(slugOf('!!!')).toBe('project');
  });

  test('what a project holds is read from its folder: footage, its words, edits and clips with how they were made', async () => {
    const api = routes();
    const { json } = await request(api, 'POST', '/api/studio/projects', { name: 'Talk' });
    const dir = json.project.path;
    writeFileSync(join(dir, 'talk.mp4'), 'v');
    mkdirSync(join(dir, 'transcripts'));
    writeFileSync(join(dir, 'transcripts', 'talk.words.json'), JSON.stringify(transcript));
    mkdirSync(join(dir, 'clips'));
    writeFileSync(join(dir, 'clips', 'talk (clip 1).mp4'), 'c');
    writeFileSync(join(dir, 'clips', 'talk (clip 1).edit.json'), JSON.stringify({ source: join(dir, 'talk.mp4'), after: 12.5, shape: 'tall', clip: { title: 'The hook' } }));
    const detail = (await request(api, 'GET', '/api/studio/projects/talk')).json.project;
    const byKind = Object.fromEntries(detail.media.map(m => [m.kind, m]));
    expect(byKind.footage).toMatchObject({ rel: 'talk.mp4', words: 'transcripts/talk.words.json', path: join(dir, 'talk.mp4') });
    expect(byKind.clip).toMatchObject({ rel: 'clips/talk (clip 1).mp4', from: 'talk.mp4', seconds: 12.5, shape: 'tall', title: 'The hook' });
    const [listed] = await listProjects(home);
    expect(listed).toMatchObject({ id: 'talk', name: 'Talk', footage: 1, clips: 1, edits: 0, heard: 1 });
  });

  test('one folder for Studio\'s work: a /studio-video folder from before projects is a project, its finished render in it', async () => {
    // studio/work is where /studio-video and /studio-short already put one
    // video's work; projects live there too, never in a second folder.
    const old = join(home, 'studio', 'work', 'cox-bazar');
    mkdirSync(join(old, 'renders', 'reel-1'), { recursive: true });
    writeFileSync(join(old, 'renders', 'reel-1', 'output.mp4'), 'v');
    writeFileSync(join(old, 'renders', 'reel-1', 'status'), 'done');
    mkdirSync(join(old, 'video'));
    writeFileSync(join(old, 'video', 'voice.mp3'), 'a');            // its workings, not shown
    const [listed] = await listProjects(home);
    expect(listed).toMatchObject({ id: 'cox-bazar', name: 'cox-bazar', workspaceId: null, renders: 1, footage: 0 });
    const detail = (await request(routes(), 'GET', '/api/studio/projects/cox-bazar')).json.project;
    expect(detail.media.map(m => [m.kind, m.rel, m.title])).toEqual([['render', 'renders/reel-1/output.mp4', 'reel-1']]);
  });

  test('a project holding only pictures counts them, so its card is not "Nothing in it yet" (film, 2026-12-03)', async () => {
    const dir = join(home, 'studio', 'work', 'nusrat');
    mkdirSync(join(dir, 'necklace', 'final'), { recursive: true });
    mkdirSync(join(dir, 'necklace', 'cutout'), { recursive: true });
    writeFileSync(join(dir, 'necklace', 'final', 'post.png'), 'p');
    writeFileSync(join(dir, 'necklace', 'scene.jpg'), 'p');
    writeFileSync(join(dir, 'necklace', 'cutout', 'necklace.png'), 'p');   // Studio's workings: not counted
    const [listed] = await listProjects(home);
    expect(listed).toMatchObject({ id: 'nusrat', pictures: 2, footage: 0, edits: 0, clips: 0, renders: 0 });
  });

  test("the Library's footage: the creator's recordings in every project, heard or not, with Studio's own folder for the Desk", async () => {
    const api = routes();
    const { json } = await request(api, 'POST', '/api/studio/projects', { name: 'Talk' });
    writeFileSync(join(json.project.path, 'talk.mp4'), 'v');
    writeFileSync(join(json.project.path, 'walk.mov'), 'v');
    mkdirSync(join(json.project.path, 'transcripts'));
    writeFileSync(join(json.project.path, 'transcripts', 'talk.words.json'), JSON.stringify(transcript));
    mkdirSync(join(json.project.path, 'clips'));
    writeFileSync(join(json.project.path, 'clips', 'talk (clip 1).mp4'), 'c');   // Golaam's, not footage
    const footage = (await request(api, 'GET', '/api/studio/footage')).json.footage;
    expect(footage.map(f => [f.name, f.heard, f.seconds, f.words, f.project.name]).sort()).toEqual([['talk.mp4', true, 3, 2, 'Talk'], ['walk.mov', false, null, null, 'Talk']]);
    expect((await request(api, 'GET', '/api/studio/projects')).json.studio).toBe(join(home, 'studio'));
  });

  test('the page reads a recording\'s words; one with none says to listen first', async () => {
    const api = routes();
    const { json } = await request(api, 'POST', '/api/studio/projects', { name: 'Talk' });
    writeFileSync(join(json.project.path, 'talk.mp4'), 'v');
    expect((await request(api, 'GET', '/api/studio/projects/talk/words?file=talk.mp4')).json.error).toContain('listen to it first');
    mkdirSync(join(json.project.path, 'transcripts'));
    writeFileSync(join(json.project.path, 'transcripts', 'talk.words.json'), JSON.stringify(transcript));
    expect((await request(api, 'GET', '/api/studio/projects/talk/words?file=talk.mp4')).json).toMatchObject({ ok: true, words: transcript.words, duration: 3, engine: 'local' });
  });

  test("a cut and clips from the page are the chat tool's own work, saved in the project's edits/ and clips/", async () => {
    const api = routes();
    const { json } = await request(api, 'POST', '/api/studio/projects', { name: 'Talk' });
    const dir = json.project.path;
    writeFileSync(join(dir, 'talk.mp4'), 'v');
    mkdirSync(join(dir, 'transcripts'));
    writeFileSync(join(dir, 'transcripts', 'talk.words.json'), JSON.stringify(transcript));
    expect((await request(api, 'POST', '/api/studio/projects/talk/cut', { file: 'talk.mp4', cuts: [{ from: 0, to: 0 }] })).json.ok).toBe(true);
    expect((await request(api, 'POST', '/api/studio/projects/talk/clips', { file: 'talk.mp4', clips: [{ from: 0, to: 1 }], shape: 'square' })).json.ok).toBe(true);
    expect(edits.map(e => [e.kind, e.folder, e.shape])).toEqual([['cut', join(dir, 'edits'), undefined], ['clips', join(dir, 'clips'), 'square']]);
  });

  test('nothing outside a project is reached: not ../, not another project', async () => {
    const api = routes();
    await request(api, 'POST', '/api/studio/projects', { name: 'Talk' });
    writeFileSync(join(home, 'secret.mp4'), 'x');
    expect((await request(api, 'GET', '/api/studio/projects/talk/words?file=../../../secret.mp4')).json.error).toBe('There is no such recording in this project.');
    expect((await request(api, 'GET', '/api/studio/projects/..%2F..')).status).toBe(404);
    expect(isInside(join(home, 'a', 'b'), join(home, 'a'))).toBe(true);
    expect(isInside(join(home, 'a'), join(home, 'a'))).toBe(false);
  });
});

// Slice 4d, the Edit room: it opens an edit with its cuts, a clip with its words
// picked and Golaam's reason, shows what an edit would keep before it is made,
// and can clean the sound.
describe('the Edit room, on the server', () => {
  async function talk(api) {
    const { json } = await request(api, 'POST', '/api/studio/projects', { name: 'Talk' });
    const dir = json.project.path;
    writeFileSync(join(dir, 'talk.mp4'), 'v');
    mkdirSync(join(dir, 'transcripts'));
    writeFileSync(join(dir, 'transcripts', 'talk.words.json'), JSON.stringify(transcript));
    return dir;
  }

  test('an edit tells which words it cut and whether its sound was cleaned; a clip its words and why it was picked', async () => {
    const api = routes();
    const dir = await talk(api);
    mkdirSync(join(dir, 'edits'));
    writeFileSync(join(dir, 'edits', 'talk (edit 1).mp4'), 'e');
    writeFileSync(join(dir, 'edits', 'talk (edit 1).edit.json'), JSON.stringify({ source: join(dir, 'talk.mp4'), cuts: [{ from: 0, to: 0 }], sound: 'cleaned', after: 0.95 }));
    mkdirSync(join(dir, 'clips'));
    writeFileSync(join(dir, 'clips', 'talk (clip 1).mp4'), 'c');
    writeFileSync(join(dir, 'clips', 'talk (clip 1).edit.json'), JSON.stringify({ source: join(dir, 'talk.mp4'), after: 1, shape: 'tall', clip: { from: 0, to: 1, title: 'Hi', why: 'the greeting lands' } }));
    const detail = (await request(api, 'GET', '/api/studio/projects/talk')).json.project;
    const byKind = Object.fromEntries(detail.media.map(m => [m.kind, m]));
    expect(byKind.edit).toMatchObject({ fromRel: 'talk.mp4', cuts: [{ from: 0, to: 0 }], sound: 'cleaned' });
    expect(byKind.clip).toMatchObject({ fromRel: 'talk.mp4', range: { from: 0, to: 1 }, why: 'the greeting lands' });
  });

  test('what an edit would keep, asked as you strike words: the engine answers, nothing is made', async () => {
    const api = routes();
    await talk(api);
    const plan = await request(api, 'POST', '/api/studio/projects/talk/plan', { file: 'talk.mp4', cuts: [{ from: 0, to: 0 }] });
    expect(plan.json).toMatchObject({ ok: true, after: 0.6, cutWords: 1, keeps: [[0.4, 1]] });
    expect(edits).toEqual([]);
  });

  test('Clean the sound is passed to the edit and the clips', async () => {
    const api = routes();
    await talk(api);
    await request(api, 'POST', '/api/studio/projects/talk/cut', { file: 'talk.mp4', cuts: [], clean: true });
    await request(api, 'POST', '/api/studio/projects/talk/clips', { file: 'talk.mp4', clips: [{ from: 0, to: 1 }] });
    expect(edits.map(e => [e.kind, e.clean])).toEqual([['cut', true], ['clips', false]]);
  });
});

// Slice 4e: what Golaam packed ready to post (its ReadyToPost tool's kits/), read
// with the project; only files inside Golaam's home are shown.
describe('a project\'s kits, ready to post', () => {
  test('each kit with its files (relative where they are in the project), covers and words; a file elsewhere is left out', async () => {
    const api = routes();
    const { json } = await request(api, 'POST', '/api/studio/projects', { name: 'Talk' });
    const dir = json.project.path;
    mkdirSync(join(dir, 'clips'));
    writeFileSync(join(dir, 'clips', 'talk (clip 1).mp4'), 'c');
    mkdirSync(join(home, 'pictures'));
    writeFileSync(join(home, 'pictures', 'cover.png'), 'p');
    mkdirSync(join(dir, 'kits'));
    writeFileSync(join(dir, 'kits', 'talk (clip 1).kit.json'), JSON.stringify({
      version: 1, for: join(dir, 'clips', 'talk (clip 1).mp4'), made: '2026-11-21T10:00:00Z',
      files: [{ path: join(dir, 'clips', 'talk (clip 1).mp4'), shape: 'tall' }, { path: join(tmpdir(), 'elsewhere.mp4'), shape: 'wide' }],
      covers: [join(home, 'pictures', 'cover.png')], titles: ['One'], caption: 'Short.', hashtags: ['#a'], alt: [],
    }));
    writeFileSync(join(dir, 'kits', 'broken.kit.json'), '{not json');
    const detail = (await request(api, 'GET', '/api/studio/projects/talk')).json.project;
    expect(detail.kits).toHaveLength(1);
    expect(detail.kits[0]).toMatchObject({ forRel: 'clips/talk (clip 1).mp4', titles: ['One'], caption: 'Short.' });
    expect(detail.kits[0].files.map(f => [f.rel, f.shape])).toEqual([['clips/talk (clip 1).mp4', 'tall']]);
    expect(detail.kits[0].covers).toEqual([join(home, 'pictures', 'cover.png')]);
    expect(detail.media.some(m => m.rel.startsWith('kits/'))).toBe(false);
  });
});
