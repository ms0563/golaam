import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Writable } from 'node:stream';
import { createFiles, pageSecurityHeaders } from './files.mjs';

// Real files in throwaway folders: the Golaam config home (studio, pictures,
// videos), the composer's attachments, a project checkout, and public/. Each
// test asks for a file the way the page does, and some try to get out.
let dir;
let home;
let files;
let savedHome;

/** A response the served file can be piped into; `done` settles when it ends. */
function response() {
  const chunks = [];
  const res = new Writable({ write(chunk, _enc, cb) { chunks.push(Buffer.from(chunk)); cb(); } });
  res.status = 0;
  res.headers = {};
  res.writeHead = (status, headers = {}) => { res.status = status; res.headers = headers; return res; };
  res.done = new Promise(resolve => res.on('finish', resolve));
  Object.defineProperty(res, 'body', { get: () => Buffer.concat(chunks).toString('utf8') });
  return res;
}

async function ask(fn, { path, url = '/', range } = {}) {
  const res = response();
  const req = { url, headers: range ? { range } : {} };
  await fn(req, res, new URL(`http://x/api/any${path === undefined ? '' : `?path=${encodeURIComponent(path)}`}`));
  await res.done;
  return res;
}

function file(where, content = 'x') {
  mkdirSync(join(where, '..'), { recursive: true });
  writeFileSync(where, content);
  return where;
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'golaam-files-'));
  home = join(dir, 'home');
  savedHome = process.env.GOLAAM_CONFIG_DIR;
  process.env.GOLAAM_CONFIG_DIR = home;
  files = createFiles({ attachDir: join(dir, 'attachments'), projectRoot: join(dir, 'project'), publicDir: join(dir, 'project', 'web-ui', 'public') });
});
afterEach(() => {
  if (savedHome === undefined) delete process.env.GOLAAM_CONFIG_DIR;
  else process.env.GOLAAM_CONFIG_DIR = savedHome;
  rmSync(dir, { recursive: true, force: true });
});

describe('pictures', () => {
  test('from an allowed folder, of a picture type: served, and an SVG can run no script', async () => {
    const png = file(join(home, 'pictures', 'cat.png'), 'PNG');
    const svg = file(join(home, 'studio', 'out', 'logo.svg'), '<svg/>');
    const a = await ask(files.serveImage, { path: png });
    expect([a.status, a.headers['Content-Type'], a.body]).toEqual([200, 'image/png', 'PNG']);
    const b = await ask(files.serveImage, { path: svg });
    expect(b.headers['Content-Type']).toBe('image/svg+xml');
    expect(b.headers['Content-Security-Policy']).toContain('sandbox');
    const dropped = await ask(files.serveImage, { path: file(join(dir, 'attachments', 'drop.jpg')) });
    expect(dropped.status).toBe(200);
  });

  test('anything else is refused before a byte is read', async () => {
    const outside = file(join(dir, 'elsewhere', 'secret.png'), 'SECRET');
    const lookalike = file(join(home, 'pictures-old', 'x.png'), 'SECRET');
    const cases = [
      [undefined, 400],
      [file(join(home, 'pictures', 'notes.txt')), 415],
      [outside, 403],
      [join(home, 'pictures', '..', '..', 'elsewhere', 'secret.png'), 403],
      [lookalike, 403],
      [join(home, 'pictures', 'missing.png'), 404],
    ];
    for (const [path, status] of cases) {
      const res = await ask(files.serveImage, { path });
      expect({ path, status: res.status }).toEqual({ path, status });
      expect(res.body).not.toContain('SECRET');
    }
  });
});

describe('videos', () => {
  test('a tool’s video streams, and seeking asks for a range', async () => {
    const mp4 = file(join(home, 'videos', 'clip.m4v'), '0123456789');
    const whole = await ask(files.serveToolVideo, { path: mp4 });
    expect([whole.status, whole.headers['Content-Type'], whole.headers['Content-Length'], whole.body]).toEqual([200, 'video/mp4', 10, '0123456789']);
    const part = await ask(files.serveToolVideo, { path: mp4, range: 'bytes=2-5' });
    expect([part.status, part.headers['Content-Range'], part.body]).toEqual([206, 'bytes 2-5/10', '2345']);
    const open = await ask(files.serveToolVideo, { path: mp4, range: 'bytes=4-' });
    expect([open.status, open.body]).toEqual([206, '456789']);
    const backwards = await ask(files.serveToolVideo, { path: mp4, range: 'bytes=5-2' });
    expect([backwards.status, backwards.headers['Content-Range']]).toEqual([416, 'bytes */10']);
  });

  test('the same allow-list as pictures', async () => {
    expect((await ask(files.serveToolVideo, { path: file(join(home, 'videos', 'x.mkv')) })).status).toBe(415);
    expect((await ask(files.serveToolVideo, { path: file(join(dir, 'elsewhere', 'x.mp4')) })).status).toBe(403);
    expect((await ask(files.serveToolVideo, { path: file(join(home, 'videos-old', 'x.mp4')) })).status).toBe(403);
    expect((await ask(files.serveToolVideo, { path: join(home, 'videos', 'gone.mp4') })).status).toBe(404);
  });
});

describe('speech', () => {
  test('a tool’s audio streams from the audio folder, and seeking asks for a range', async () => {
    const mp3 = file(join(home, 'audio', 'said.mp3'), '0123456789');
    const whole = await ask(files.serveToolAudio, { path: mp3 });
    expect([whole.status, whole.headers['Content-Type'], whole.body]).toEqual([200, 'audio/mpeg', '0123456789']);
    const part = await ask(files.serveToolAudio, { path: mp3, range: 'bytes=2-5' });
    expect([part.status, part.headers['Content-Range'], part.body]).toEqual([206, 'bytes 2-5/10', '2345']);
    const wav = file(join(home, 'audio', 'said.wav'), 'RIFF');
    expect((await ask(files.serveToolAudio, { path: wav })).headers['Content-Type']).toBe('audio/wav');
  });

  test('the same allow-list as pictures', async () => {
    expect((await ask(files.serveToolAudio, { path: file(join(home, 'audio', 'x.aiff')) })).status).toBe(415);
    expect((await ask(files.serveToolAudio, { path: file(join(dir, 'elsewhere', 'x.mp3')) })).status).toBe(403);
    expect((await ask(files.serveToolAudio, { path: file(join(home, 'audio-old', 'x.mp3')) })).status).toBe(403);
    expect((await ask(files.serveToolAudio, { path: join(home, 'audio', 'gone.mp3') })).status).toBe(404);
  });
});

describe('what a tool result names', () => {
  test('real files in the allowed folders, once each, without the full stop after them', () => {
    const png = file(join(home, 'studio', 'out', 'scene.png'));
    const mp4 = file(join(home, 'videos', 'clip.mp4'));
    const outside = file(join(dir, 'elsewhere', 'x.png'));
    const text = `Saved to ${png}. Also ${png} again, ${outside}, and ${join(home, 'pictures', 'planned.png')}. Video: ${mp4}.`;
    expect(files.findImagePaths(text)).toEqual([png]);
    expect(files.findVideoPaths([{ type: 'text', text }])).toEqual([mp4]);
    const mp3 = file(join(home, 'audio', 'said.mp3'));
    expect(files.findAudioPaths(`Spoke it with Cloudflare: ${mp3}.`)).toEqual([mp3]);
    expect(files.findImagePaths(undefined)).toEqual([]);
  });

  test('never more than twelve, however many are named', () => {
    const many = Array.from({ length: 20 }, (_, i) => file(join(home, 'pictures', `p${i}.png`)));
    expect(files.findImagePaths(many.join('\n'))).toHaveLength(12);
  });
});

describe('the page’s own files', () => {
  const pub = () => join(dir, 'project', 'web-ui', 'public');

  test('each with the type a browser needs: an ES module refused as octet-stream would stop the page', async () => {
    file(join(pub(), 'index.html'), '<!doctype html>');
    file(join(pub(), 'sections', 'play.mjs'), 'export {}');
    file(join(pub(), 'style.css'), 'body{}');
    const page = await ask(files.serveStatic, { url: '/?token=abc' });
    expect([page.status, page.headers['Content-Type'], page.body]).toEqual([200, 'text/html; charset=utf-8', '<!doctype html>']);
    expect((await ask(files.serveStatic, { url: '/sections/play.mjs' })).headers['Content-Type']).toBe('text/javascript; charset=utf-8');
    expect((await ask(files.serveStatic, { url: '/style.css' })).headers['Content-Type']).toBe('text/css; charset=utf-8');
    expect((await ask(files.serveStatic, { url: '/nope.js' })).status).toBe(404);
  });

  // Security review M1: a second wall behind the page's escaping. Only Golaam's own scripts run, the
  // page is never shown inside another site, and an address never leaves in a Referer.
  test("the page's own files carry its security rules: only its own scripts, never framed, no referrer", async () => {
    file(join(pub(), 'index.html'), '<!doctype html>');
    file(join(pub(), 'chat.js'), '');
    for (const url of ['/?token=abc', '/chat.js']) {
      const { headers } = await ask(files.serveStatic, { url });
      const csp = headers['Content-Security-Policy'] ?? '';
      expect(csp).toContain("script-src 'self'");
      expect(csp).not.toContain('unsafe-eval');
      expect(csp).not.toMatch(/script-src[^;]*unsafe-inline/);
      expect(csp).toContain("object-src 'none'");
      expect(csp).toContain("base-uri 'none'");
      expect(csp).toContain("frame-ancestors 'none'");
      expect(headers['X-Frame-Options']).toBe('DENY');
      expect(headers['Referrer-Policy']).toBe('no-referrer');
      expect(headers['X-Content-Type-Options']).toBe('nosniff');
    }
  });

  test("the page's WebSocket is allowed at its own address only", () => {
    expect(pageSecurityHeaders('127.0.0.1:3747')['Content-Security-Policy']).toContain("connect-src 'self' ws://127.0.0.1:3747;");
    expect(pageSecurityHeaders('localhost:3800')['Content-Security-Policy']).toContain('ws://localhost:3800;');
    // A Host that is not a plain host:port adds nothing (never words into the policy).
    expect(pageSecurityHeaders("evil; script-src *")['Content-Security-Policy']).toContain("connect-src 'self';");
    expect(pageSecurityHeaders(undefined)['Content-Security-Policy']).toContain("connect-src 'self';");
  });

  test("Golaam as an app: its app card and icons go out with their own types, so a browser takes them", async () => {
    file(join(pub(), 'manifest.webmanifest'), '{}');
    file(join(pub(), 'golaam-192.png'), 'png');
    file(join(pub(), 'golaam.ico'), 'ico');
    expect((await ask(files.serveStatic, { url: '/manifest.webmanifest' })).headers['Content-Type']).toBe('application/manifest+json; charset=utf-8');
    expect((await ask(files.serveStatic, { url: '/golaam-192.png' })).headers['Content-Type']).toBe('image/png');
    expect((await ask(files.serveStatic, { url: '/golaam.ico' })).headers['Content-Type']).toBe('image/x-icon');
  });

  test('a path climbing out of public/ is refused', async () => {
    file(join(dir, 'project', 'web-ui', 'server.js'), 'SERVER CODE');
    const res = await ask(files.serveStatic, { url: '/../server.js' });
    expect(res.status).toBe(403);
    expect(res.body).not.toContain('SERVER CODE');
  });

  test('a folder beside public/ whose name merely begins with it is outside public/', async () => {
    // public-old/ sits next to public/: a prefix test on the path lets it through.
    file(join(dir, 'project', 'web-ui', 'public-old', 'secret.txt'), 'OLD SECRET');
    const res = await ask(files.serveStatic, { url: '/../public-old/secret.txt' });
    expect(res.status).toBe(403);
    expect(res.body).not.toContain('OLD SECRET');
  });

  test('HLS comes from node_modules; a leftover service worker is told to remove itself', async () => {
    file(join(dir, 'project', 'node_modules', 'hls.js', 'dist', 'hls.min.js'), 'HLS');
    expect((await ask(files.serveStatic, { url: '/vendor/hls.min.js' })).body).toBe('HLS');
    expect((await ask(files.serveStatic, { url: '/vendor/hls.min.mjs' })).status).toBe(404);
    const sw = await ask(files.serveStatic, { url: '/sw.js' });
    expect(sw.headers['Service-Worker-Allowed']).toBe('/');
    expect(sw.body).toContain('unregister');
  });
});

describe('the gallery: what Golaam made', () => {
  test('lists pictures, video and speech, newest first', async () => {
    file(join(home, 'pictures', 'a.jpg'));
    file(join(home, 'videos', 'b.mp4'));
    file(join(home, 'audio', 'c.mp3'));
    const { items, total } = await files.listGallery();
    expect(total).toBe(3);
    expect(items.map(i => i.kind).sort()).toEqual(['audio', 'picture', 'video']);
    // Newest first, so the thing you just made is the thing you see.
    const times = items.map(i => i.mtime);
    expect([...times].sort((a, b) => b - a)).toEqual(times);
  });

  test("Studio's projects are in it: what Golaam made there, by project, never the creator's footage", async () => {
    // One list for Made and Studio's Library (decisions/0004; the user,
    // 2026-11-20: "they all should be connected"). What made the old rule
    // ("a grid that mixed the two would offer to delete a product shoot") is
    // kept: the shoot itself (footage) never shows, and a render is not
    // deleted from here.
    const work = join(home, 'studio', 'work', 'shoot');
    file(join(work, 'project.json'), JSON.stringify({ version: 1, name: 'The shoot' }));
    file(join(work, 'talk.mp4'));                                   // the creator's own
    file(join(work, 'footage', 'stock.mp4'));                       // stock, still footage
    file(join(work, 'edits', 'talk (edit 1).mp4'));
    file(join(work, 'edits', 'talk (edit 1).edit.json'), JSON.stringify({ source: join(work, 'talk.mp4'), after: 42 }));
    file(join(work, 'clips', 'talk (clip 1).mp4'));
    file(join(work, 'clips', 'talk (clip 1).edit.json'), JSON.stringify({ source: join(work, 'talk.mp4'), after: 9, shape: 'tall', clip: { title: 'The hook' } }));
    file(join(work, 'renders', 'done-job', 'output.mp4'));
    file(join(work, 'renders', 'done-job', 'status'), 'done');
    file(join(work, 'renders', 'half-job', 'output.mp4'));         // still running: half written
    file(join(work, 'renders', 'half-job', 'status'), 'failed');
    file(join(work, 'renders', 'out.mp4'));                         // not a job's output
    file(join(work, 'video', 'voice.mp3'));                         // a render's workings
    file(join(home, 'pictures', 'a.jpg'));
    const { items } = await files.listGallery();
    expect(items.map(i => i.name).sort()).toEqual(['a.jpg', 'output.mp4', 'talk (clip 1).mp4', 'talk (edit 1).mp4']);
    const byName = Object.fromEntries(items.map(i => [i.name, i]));
    expect(byName['talk (clip 1).mp4']).toMatchObject({ kind: 'video', project: { id: 'shoot', name: 'The shoot' }, story: { how: 'clip', from: 'talk.mp4', seconds: 9, shape: 'tall', title: 'The hook' } });
    expect(byName['talk (edit 1).mp4'].story).toEqual({ how: 'edit', from: 'talk.mp4', seconds: 42 });
    expect(byName['output.mp4']).toMatchObject({ project: { id: 'shoot' }, story: { how: 'render', title: 'done-job' } });
    expect(byName['a.jpg'].project).toBeUndefined();
  });

  test("a project's pictures are in it, by project, with their size and prompt; never Studio's working folders (film R)", async () => {
    // Film R (2026-11-27): MakePicture saved warm-bg.jpg into the project and Golaam's sizes sat beside
    // it, yet Made and Studio's Library stayed empty: a project knew only videos and sound.
    const work = join(home, 'studio', 'work', 'ballery');
    const png = Buffer.alloc(24); png.writeUInt32BE(0x89504e47, 0); png.writeUInt32BE(1080, 16); png.writeUInt32BE(1350, 20);
    file(join(work, 'project.json'), JSON.stringify({ version: 1, name: 'Ballery' }));
    file(join(work, 'locket-portrait.png'), png);
    file(join(work, 'warm-bg.jpg'));
    file(join(work, 'warm-bg.jpg.json'), JSON.stringify({ v: 1, kind: 'picture', prompt: 'cream linen, candlelight', madeAt: '2026-11-27T02:00:00Z' }));
    file(join(work, 'hoops', 'final', 'hoops-square.jpg'));
    file(join(work, 'hoops', 'cutout', 'hoops.png'));               // Studio's working files
    file(join(work, 'hoops', 'work', 'hoops-draft.png'));
    file(join(work, 'footage', 'shelf.jpg'));                       // the creator's, as footage is
    const { items } = await files.listGallery();
    const byName = Object.fromEntries(items.map(i => [i.name, i]));
    expect(Object.keys(byName).sort()).toEqual(['hoops-square.jpg', 'locket-portrait.png', 'warm-bg.jpg']);
    expect(byName['locket-portrait.png']).toMatchObject({ kind: 'picture', width: 1080, height: 1350, project: { id: 'ballery', name: 'Ballery' }, story: { how: 'picture' } });
    expect(byName['warm-bg.jpg'].made.prompt).toBe('cream linen, candlelight');
    expect(byName['hoops-square.jpg'].story).toEqual({ how: 'picture', final: true });
    // Shown in its folder (Made's window, Ready to post), never deleted from Golaam's side.
    expect((await files.deleteMedia(byName['warm-bg.jpg'].path)).deleted).toBe(false);
    expect((await files.revealMedia(join(work, 'hoops', 'cutout', 'hoops.png'))).note).toBe('not something Golaam made');
  });

  test("an ordinary chat's edits and clips are in it too (Golaam's own folder), never the rest of that folder", async () => {
    const chats = join(home, 'workspace');
    const clip = file(join(chats, 'clips', 'call (clip 1).mp4'));
    file(join(chats, 'clips', 'call (clip 1).edit.json'), JSON.stringify({ source: join(chats, 'call.mp4'), after: 20, shape: 'square' }));
    file(join(chats, 'call.mp4'));                                  // what the person brought
    file(join(chats, 'some-project', 'edits', 'x.mp4'));            // not Golaam's edits folder
    const { items } = await files.listGallery();
    expect(items.map(i => i.name)).toEqual(['call (clip 1).mp4']);
    expect(items[0].project).toBeUndefined();
    expect(items[0].story).toEqual({ how: 'clip', from: 'call.mp4', seconds: 20, shape: 'square' });
    expect((await files.deleteMedia(join(chats, 'call.mp4'))).deleted).toBe(false);
    expect(await files.deleteMedia(clip)).toEqual({ deleted: true, note: null });
  });

  test("a project's edit or clip can be deleted from Made, with its story and captions; its footage and renders cannot", async () => {
    const work = join(home, 'studio', 'work', 'shoot');
    const edit = file(join(work, 'edits', 'talk (edit 1).mp4'));
    file(join(work, 'edits', 'talk (edit 1).edit.json'), '{}');
    file(join(work, 'edits', 'talk (edit 1).srt'), '1');
    const other = file(join(work, 'edits', 'talk (edit 2).mp4'));
    const footage = file(join(work, 'talk.mp4'));
    const render = file(join(work, 'renders', 'job', 'output.mp4'));
    file(join(work, 'renders', 'job', 'status'), 'done');
    expect(await files.deleteMedia(edit)).toEqual({ deleted: true, note: null });
    expect(existsSync(join(work, 'edits', 'talk (edit 1).edit.json'))).toBe(false);
    expect(existsSync(join(work, 'edits', 'talk (edit 1).srt'))).toBe(false);
    expect(existsSync(other)).toBe(true);
    expect((await files.deleteMedia(footage)).deleted).toBe(false);
    expect((await files.deleteMedia(render)).deleted).toBe(false);
    expect(existsSync(footage) && existsSync(render)).toBe(true);
    // Showing it in its folder: a render yes (refused only for not being Golaam's otherwise).
    expect((await files.revealMedia(footage)).note).toBe('not something Golaam made');
  });

  test('files it cannot play are skipped', async () => {
    file(join(home, 'pictures', 'notes.txt'));
    file(join(home, 'pictures', 'a.png'));
    const { items } = await files.listGallery();
    expect(items.map(i => i.name)).toEqual(['a.png']);
  });

  test('no directory yet is an empty gallery, not an error', async () => {
    expect(await files.listGallery()).toEqual({ items: [], total: 0 });
  });

  test('deletes one of its own', async () => {
    const target = file(join(home, 'pictures', 'a.jpg'));
    expect(await files.deleteMedia(target)).toEqual({ deleted: true, note: null });
    expect(await files.listGallery()).toEqual({ items: [], total: 0 });
  });

  test('already gone counts as deleted', async () => {
    const r = await files.deleteMedia(join(home, 'pictures', 'never.jpg'));
    expect(r.deleted).toBe(true);
  });

  describe('what it refuses to delete', () => {
    // The path comes from the browser. These are the ones that matter: the
    // roots that may be DISPLAYED are wider than the roots that may be
    // REMOVED, and conflating them puts a delete on the user's own code.
    test('the checkout, studio, and attachments', async () => {
      const project = file(join(dir, 'project', 'diagram.png'));
      const studio = file(join(home, 'studio', 'work', 'shoot', 'out.mp4'));   // the creator's own footage
      const attach = file(join(dir, 'attachments', 'dropped.png'));
      for (const p of [project, studio, attach]) {
        expect((await files.deleteMedia(p)).deleted).toBe(false);
      }
    });

    test('a climb out of a media directory', async () => {
      const secret = file(join(home, 'projects', 'chat.jsonl'));
      const climbing = join(home, 'pictures', '..', 'projects', 'chat.jsonl');
      expect((await files.deleteMedia(climbing)).deleted).toBe(false);
      expect(await files.listGallery()).toEqual({ items: [], total: 0 });
      expect(secret).toBeTruthy();
    });

    test('a directory, and an empty path', async () => {
      mkdirSync(join(home, 'pictures', 'sub'), { recursive: true });
      expect((await files.deleteMedia(join(home, 'pictures', 'sub'))).deleted).toBe(false);
      expect((await files.deleteMedia('')).deleted).toBe(false);
    });
  });
});

// Break-it M1 (2026-10-30): the checks compared path text only, so a link (a junction on Windows) inside
// pictures/ led /api/image, /api/video, /api/audio to read, and the gallery's Delete to delete, outside
// Golaam's folders. A model with a shell can make such a link. Each link is followed before the check.
describe('a link inside a media folder that leads out', () => {
  let outside;
  beforeEach(() => {
    outside = join(dir, 'elsewhere');
    for (const name of ['secret.png', 'secret.mp4', 'secret.mp3']) file(join(outside, name), 'SECRET');
    mkdirSync(join(home, 'pictures'), { recursive: true });
    symlinkSync(outside, join(home, 'pictures', 'door'), process.platform === 'win32' ? 'junction' : 'dir');
    symlinkSync(join(outside, 'secret.png'), join(home, 'pictures', 'alias.png'));
  });

  test('is never served', async () => {
    for (const [fn, name] of [[files.serveImage, 'secret.png'], [files.serveToolVideo, 'secret.mp4'], [files.serveToolAudio, 'secret.mp3']]) {
      const res = await ask(fn, { path: join(home, 'pictures', 'door', name) });
      expect([name, res.status, res.body]).toEqual([name, 403, 'outside the allowed directories']);
    }
    expect((await ask(files.serveImage, { path: join(home, 'pictures', 'alias.png') })).status).toBe(403);
  });

  test('is never deleted through, or opened in a folder', async () => {
    expect((await files.deleteMedia(join(home, 'pictures', 'door', 'secret.png'))).deleted).toBe(false);
    expect(existsSync(join(outside, 'secret.png'))).toBe(true);
    expect((await files.revealMedia(join(home, 'pictures', 'door', 'secret.png'))).revealed).toBe(false);
  });

  test('is not listed in the gallery', async () => {
    file(join(home, 'pictures', 'cat.png'), 'PNG');
    expect((await files.listGallery()).items.map(i => i.name)).toEqual(['cat.png']);
  });

  test('a picture named in a reply through it is not shown', () => {
    expect(files.findImagePaths(`made ${join(home, 'pictures', 'door', 'secret.png')}`)).toEqual([]);
  });

  test("Golaam's own files still are, also when its home is reached through a link", async () => {
    file(join(home, 'pictures', 'cat.png'), 'PNG');
    const linkedHome = join(dir, 'home-link');
    symlinkSync(home, linkedHome, process.platform === 'win32' ? 'junction' : 'dir');
    process.env.GOLAAM_CONFIG_DIR = linkedHome;
    expect((await ask(files.serveImage, { path: join(linkedHome, 'pictures', 'cat.png') })).status).toBe(200);
    expect(await files.deleteMedia(join(linkedHome, 'pictures', 'cat.png'))).toEqual({ deleted: true, note: null });
  });
});
