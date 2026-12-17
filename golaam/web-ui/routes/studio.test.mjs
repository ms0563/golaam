import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createStudioRoutes } from './studio.mjs';

// Everything is real files in a throwaway GOLAAM_CONFIG_DIR: the settings
// file, the render index and its job folders. Only sendRanged, the server's
// file sender, is a stand-in that records what it was asked to send.
let dir;
let studio;
let savedHome;
let sent;

function routes() {
  return createStudioRoutes({
    readBody: async req => req.body ?? '',
    sendRanged: (req, res, abs, size, headers) => {
      sent.push({ abs, size, type: headers['Content-Type'] });
      res.writeHead(200, headers);
      res.end('');
    },
  });
}

function response() {
  return {
    status: 0, body: '',
    writeHead(status) { this.status = status; return this; },
    end(body = '') { this.body = String(body); return this; },
    get json() { try { return JSON.parse(this.body); } catch { return undefined; } },
  };
}

async function request(api, method, path, body) {
  const res = response();
  const handled = await api.handle(
    { method, headers: {}, body: body === undefined ? '' : typeof body === 'string' ? body : JSON.stringify(body) },
    res,
    new URL(`http://x${path}`),
  );
  return { handled, status: res.status, json: res.json, body: res.body };
}

/** A job folder the way render.py leaves one. */
function job(where, files) {
  mkdirSync(where, { recursive: true });
  for (const [name, content] of Object.entries(files)) writeFileSync(join(where, name), content);
  return where;
}
const index = (...dirs) => writeFileSync(join(studio, 'renders.index'), dirs.join('\n') + '\n');

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'golaam-studio-'));
  studio = join(dir, 'studio');
  mkdirSync(studio, { recursive: true });
  savedHome = process.env.GOLAAM_CONFIG_DIR;
  process.env.GOLAAM_CONFIG_DIR = dir;
  sent = [];
});
afterEach(() => {
  if (savedHome === undefined) delete process.env.GOLAAM_CONFIG_DIR;
  else process.env.GOLAAM_CONFIG_DIR = savedHome;
  rmSync(dir, { recursive: true, force: true });
});

describe('which requests are Studio’s', () => {
  test('only the Studio and render paths it knows; anything else falls through', async () => {
    const api = routes();
    expect((await request(api, 'GET', '/api/research')).handled).toBe(false);
    expect((await request(api, 'GET', '/api/studio/nothing')).handled).toBe(false);
    expect((await request(api, 'PUT', '/api/renders')).handled).toBe(false);
    expect((await request(api, 'GET', '/api/studio-prefs')).handled).toBe(false);
    expect((await request(api, 'GET', '/api/renders')).handled).toBe(true);
  });
});

describe('Studio settings', () => {
  const prefsFile = () => join(studio, 'prefs.json');

  test('no file yet reads as no settings', async () => {
    expect((await request(routes(), 'GET', '/api/studio/prefs')).json).toEqual({});
  });

  test('only known settings, of the right shape, reach the file the renderer reads', async () => {
    const api = routes();
    const { json } = await request(api, 'POST', '/api/studio/prefs', {
      voice: 'en-GB-SoniaNeural', width: 1080, height: 1920, max_clip: 4, music_volume: 0.2,
      transition: 'fade', fit: 'cover', shadow: 'none', scale: 0.5,
      font_scale: 1.2, caption_position: 'top', caption_colour: '#ffcc00', caption_box: true,
      unknown: 'dropped',
    });
    const clean = {
      voice: 'en-GB-SoniaNeural', width: 1080, height: 1920, max_clip: 4, music_volume: 0.2,
      transition: 'fade', fit: 'cover', shadow: 'none', scale: 0.5,
      font_scale: 1.2, caption_position: 'top', caption_colour: '#FFCC00', caption_box: true,
    };
    expect(json).toEqual({ ok: true, prefs: clean });
    expect(JSON.parse(readFileSync(prefsFile(), 'utf8'))).toEqual(clean);
    expect((await request(api, 'GET', '/api/studio/prefs')).json).toEqual(clean);
  });

  test('values that could reach ffmpeg or a subtitle file are dropped, not passed on', async () => {
    const { json } = await request(routes(), 'POST', '/api/studio/prefs', {
      voice: 'en-US-Andrew; rm -rf /', width: 100000, height: 1920, max_clip: 0,
      music_volume: 2, transition: 'explode', fit: 'stretch', scale: 5,
      caption_colour: '#FFF,Outline', caption_box: 'yes',
    });
    expect(json).toEqual({ ok: true, prefs: {} });
  });

  test('malformed JSON is refused and nothing is written', async () => {
    const { status } = await request(routes(), 'POST', '/api/studio/prefs', '{nope');
    expect(status).toBe(400);
    expect(existsSync(prefsFile())).toBe(false);
  });

  test('three quick changes never leave a truncated file: the last one wins', async () => {
    const api = routes();
    await Promise.all(['fade', 'dissolve', 'slideup'].map(transition =>
      request(api, 'POST', '/api/studio/prefs', { transition })));
    expect(JSON.parse(readFileSync(prefsFile(), 'utf8'))).toEqual({ transition: 'slideup' });
  });
});

describe('voices', () => {
  test('a voice sample is asked for by a voice name, nothing else', async () => {
    const { status, json } = await request(routes(), 'GET', '/api/studio/voice-sample?voice=../../etc/passwd');
    expect([status, json.error]).toEqual([400, 'not a voice name']);
  });

  // golaam-next: an answer, not a server failure. Studio not set up is the
  // ordinary state of a fresh install, and a 503 on every page load filled
  // the browser's console with an error (the page already offers the default
  // voice when the list says no).
  test('with no Studio install the list says why in an ordinary answer, and the failure is not kept', async () => {
    const api = routes();
    for (let i = 0; i < 2; i++) {
      const { status, json } = await request(api, 'GET', '/api/studio/voices');
      expect(status).toBe(200);
      expect(json.ok).toBe(false);
      expect(json.error).toContain('cannot run voices.py');
    }
  });
});

describe('the renders list', () => {
  test('no index yet is an empty list', async () => {
    expect((await request(routes(), 'GET', '/api/renders')).json).toEqual({ jobs: [] });
  });

  test('newest first, once each; finished, failed and moved jobs read the way render.py left them', async () => {
    const done = job(join(studio, 'work', 'b1', 'renders', 'job-a'), {
      status: 'running', 'progress.txt': 'out_time_ms=1500000\nprogress=end\n', 'output.mp4': '0123456789',
      'job.json': JSON.stringify({ started: '2026-09-15T10:00:00Z', expected_seconds: 12 }),
    });
    const failed = job(join(studio, 'work', 'b1', 'renders', 'job-b'), {
      status: 'running', 'progress.txt': 'out_time_ms=500000\n', 'output.mp4': '01234', 'render.log': 'ffmpeg: boom',
    });
    const moved = job(join(studio, 'work', 'b2', 'renders', 'job-c'), { status: 'done' });
    const notAJob = job(join(studio, 'work', 'b1', 'renders', 'job-d'), { 'notes.txt': 'no status file' });
    const oldPlace = join(studio, 'gone', 'renders', 'job-c');
    index(done, failed, notAJob, oldPlace, done);

    const { json } = await request(routes(), 'GET', '/api/renders');
    expect(json.jobs.map(j => [j.id, j.state])).toEqual([['job-a', 'done'], ['job-c', 'done'], ['job-b', 'failed']]);
    const [a, c, b] = json.jobs;
    expect(a).toMatchObject({ output: join(done, 'output.mp4'), bytes: 10, renderedSeconds: 1.5, expectedSeconds: 12, started: '2026-09-15T10:00:00Z' });
    expect(b).toMatchObject({ partialBytes: 5, renderedSeconds: 0.5, error: 'ffmpeg: boom' });
    expect(b.output).toBeUndefined();
    expect(c.dir).toBe(moved);
    // The move is remembered in the index, not re-scanned on every poll.
    expect(readFileSync(join(studio, 'renders.index'), 'utf8')).toContain(moved);
    expect(readFileSync(join(studio, 'renders.index'), 'utf8')).not.toContain(oldPlace);
  });

  test('clearing forgets the index and leaves every render where it is', async () => {
    const done = job(join(studio, 'work', 'b1', 'renders', 'job-a'), { status: 'done', 'output.mp4': 'x' });
    index(done);
    expect((await request(routes(), 'POST', '/api/renders/clear')).json).toEqual({ ok: true });
    expect(existsSync(join(studio, 'renders.index'))).toBe(false);
    expect(existsSync(join(done, 'output.mp4'))).toBe(true);
  });
});

describe('a render’s video', () => {
  test('only the output of a finished render the index names is ever sent', async () => {
    const done = job(join(studio, 'work', 'b1', 'renders', 'job-a'), { status: 'done', 'output.mp4': '0123456789' });
    const failed = job(join(studio, 'work', 'b1', 'renders', 'job-b'), { status: 'failed', 'output.mp4': '01' });
    const stranger = job(join(dir, 'elsewhere'), { 'output.mp4': 'secret' });
    index(done, failed);
    const api = routes();
    const ask = p => request(api, 'GET', `/api/render/video${p === undefined ? '' : `?path=${encodeURIComponent(p)}`}`);

    expect((await ask(undefined)).status).toBe(400);
    expect((await ask(join(done, 'status'))).status).toBe(403);
    expect((await ask(join(failed, 'output.mp4'))).status).toBe(403);
    expect((await ask(join(stranger, 'output.mp4'))).status).toBe(403);
    expect(sent).toEqual([]);

    expect((await ask(join(done, 'output.mp4'))).status).toBe(200);
    expect(sent).toEqual([{ abs: resolve(done, 'output.mp4'), size: 10, type: 'video/mp4' }]);
  });
});
