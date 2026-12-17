// ─────────────────────────────────────────────────────────────────────────────
// Golaam-Web's Studio routes: its settings file, its voice list and samples,
// and its render jobs
// ─────────────────────────────────────────────────────────────────────────────
// Moved out of server.js (One Road, step 4). The render index and job folders
// on disk are the only state: the CLI writes them and this reads them, so a
// render outlives the turn, the worker and the server. Covered by
// studio.test.mjs.
//
// What it needs from the server arrives as arguments: its body reader, and
// sendRanged, the Range-honouring file sender it shares with /api/video.
// ─────────────────────────────────────────────────────────────────────────────

import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { listRenders, RENDER_INDEX, studioDir } from '../../src/skills/bundled/studio/renderJobs.mjs';

/** What routes() returns for a path that is not one of Studio's. */
const NOT_STUDIO = Symbol('not a Studio route');

/**
 * @param {{
 *   readBody: (req: import('node:http').IncomingMessage) => Promise<string>,
 *   sendRanged: (req: import('node:http').IncomingMessage, res: import('node:http').ServerResponse,
 *     abs: string, size: number, headers: Record<string, string>) => void,
 * }} deps
 */
export function createStudioRoutes({ readBody, sendRanged }) {
  /** Where studio/helpers/prefs.py looks. Must stay in step with prefs_path(). */
  function studioPrefsPath() {
    const configHome =
      process.env.GOLAAM_CONFIG_DIR ?? path.join(os.homedir(), '.golaam-next');
    return path.join(configHome, 'studio', 'prefs.json');
  }

  /**
   * Run a studio helper under the venv interpreter and parse its JSON.
   *
   * Mirrors venvPython() in src/skills/bundled/studio.ts. Duplicated for the
   * same reason studioDir() is: this server is dependency-free Node and cannot
   * import the CLI's TypeScript.
   *
   * The venv is what has edge-tts installed, so a bare `python` would fail with
   * ModuleNotFoundError on a machine where studio is perfectly well set up.
   */
  function runStudioHelper(helper, args, { timeoutMs = 60_000 } = {}) {
    return new Promise(resolve => {
      const dir = studioDir();
      const py = process.platform === 'win32'
        ? path.join(dir, 'venv', 'Scripts', 'python.exe')
        : path.join(dir, 'venv', 'bin', 'python');
      const child = spawn(py, [path.join(dir, 'helpers', helper), ...args], {
        env: process.env,
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
      });
      let out = '';
      let err = '';
      child.stdout.on('data', d => (out += d));
      child.stderr.on('data', d => (err += d));
      // A helper that never exits must not hold the request open forever; the
      // list call reaches Microsoft's endpoint and can hang on a dead network.
      const timer = setTimeout(() => child.kill(), timeoutMs);
      child.on('error', e => {
        clearTimeout(timer);
        resolve({ ok: false, error: `cannot run ${helper}: ${e.message}` });
      });
      child.on('close', () => {
        clearTimeout(timer);
        try {
          resolve(JSON.parse(out));
        } catch {
          // Helpers report failure as JSON on stdout AND exit non-zero, so a
          // parse failure means something else broke — surface stderr rather
          // than a bare "invalid JSON", which explains nothing.
          resolve({ ok: false, error: (err || out || 'no output').trim().slice(-400) });
        }
      });
    });
  }

  /* Changing two settings quickly fires two POSTs, and two overlapping
     writeFile calls on one path can leave a truncated file — measured: three
     changes dispatched together left prefs.json holding `{}`, silently
     discarding every setting. Writes are chained so they cannot interleave, and
     each goes to a temp file first so a reader never catches a partial one.
     Same reason render.py writes its status through os.replace. */
  // 47 English voices that change maybe twice a year, behind a network call.
  let voiceListCache = null;

  let studioPrefsWrite = Promise.resolve();
  function writeStudioPrefs(clean) {
    studioPrefsWrite = studioPrefsWrite.then(async () => {
      const target = studioPrefsPath();
      await fsp.mkdir(path.dirname(target), { recursive: true });
      const tmp = `${target}.${process.pid}.tmp`;
      await fsp.writeFile(tmp, JSON.stringify(clean, null, 2), 'utf8');
      await fsp.rename(tmp, target);
    }, () => {});
    return studioPrefsWrite;
  }

  /**
   * Stream a finished render to a <video> element.
   *
   * The path is NOT trusted because it came from our own JSON: a query parameter
   * is a query parameter, and `/api/render/video?path=C:\Users\me\.ssh\id_rsa`
   * would otherwise be a file read. Two independent guards, same shape as
   * serveImage(): the path must resolve inside a directory the render index
   * actually names, and it must be the output.mp4 of a job whose status is done.
   *
   * Range support is not optional — a <video> element issues a Range request to
   * seek, and a server answering 200 with the whole body makes the scrub bar
   * dead.
   */
  async function serveRenderVideo(req, res, url) {
    const raw = url.searchParams.get('path');
    if (!raw) { res.writeHead(400).end('path required'); return; }

    const abs = path.resolve(raw);
    if (path.basename(abs) !== 'output.mp4') {
      res.writeHead(403).end('not a render output');
      return;
    }

    // The registry is the allow-list. A job directory this server never recorded
    // is not servable, however plausible the path looks.
    const { jobs } = await listRenders({ limit: 200 });
    const job = jobs.find(j => j.output && path.resolve(j.output) === abs);
    if (!job) { res.writeHead(403).end('not a known finished render'); return; }

    let stat;
    try {
      stat = await fsp.stat(abs);
      if (!stat.isFile()) throw new Error('not a file');
    } catch { res.writeHead(404).end('not found'); return; }

    const headers = {
      'Content-Type': 'video/mp4',
      'X-Content-Type-Options': 'nosniff',
      // NOT `no-store`. A <video> element streams by issuing follow-up Range
      // requests and expects to reuse what it already pulled; with no-store the
      // media stack re-requests from zero and the load fails outright, reported
      // as a bare "MEDIA_ELEMENT_ERROR: Format error" on a file that plays
      // perfectly when handed to the same element as a blob. `private` keeps it
      // out of shared caches, which is the part that actually mattered here.
      'Cache-Control': 'private, max-age=0',
      'Accept-Ranges': 'bytes',
    };

    sendRanged(req, res, abs, stat.size, headers);
  }

  // ---------- render jobs ----------
  // Read by ../../src/skills/bundled/studio/renderJobs.mjs, shared with Activity.


  async function routes(req, res, url) {
    if (req.method === 'POST' && url.pathname === '/api/renders/clear') {
      // Clears the INDEX, never the renders. The files live beside the user's
      // photos and deleting those is not this endpoint's business — the index
      // is a record of where they went, and a record is allowed to be reset.
      try {
        await fsp.rm(RENDER_INDEX(), { force: true });
      } catch { /* already gone, or unwritable — either way, nothing to report */ }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
      return;
    }
    // Studio settings live in a FILE, not in the prompt. The browser cannot
    // hand them to a render directly the way it can with research: you type
    // /studio-short, the model reads the skill and calls the helpers several
    // steps later. A setting mentioned only in the prompt has to survive that
    // trip, and "the model usually honours it" is not a contract. The helpers
    // read this file themselves (studio/helpers/prefs.py), so a setting that
    // is set is applied.
    // The voice list, from edge-tts itself rather than a hardcoded eight.
    // Cached for the process: it is 47 English voices that change maybe twice
    // a year, and the call crosses the network.
    if (req.method === 'GET' && url.pathname === '/api/studio/voices') {
      if (!voiceListCache) {
        const locale = (url.searchParams.get('locale') ?? 'en').slice(0, 12);
        voiceListCache = await runStudioHelper('voices.py', ['list', '--locale', locale]);
        if (!voiceListCache?.ok) {
          const failed = voiceListCache;
          voiceListCache = null;        // never cache a failure
          // An answer, not a server failure: Studio not set up is a fresh
          // install's ordinary state (the page then offers the default voice).
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify(failed ?? { ok: false, error: 'voice list failed' }));
          return;
        }
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(voiceListCache));
      return;
    }

    // A spoken sample, so picking a voice is listening rather than reading a
    // name. `en-GB-SoniaNeural` and `en-GB-LibbyNeural` are both British women
    // and sound nothing alike; no name tells you that.
    if (req.method === 'GET' && url.pathname === '/api/studio/voice-sample') {
      const voice = url.searchParams.get('voice') ?? '';
      // This reaches a filename and a subprocess argument, so constrain the
      // shape rather than trusting it: locale-Name-Neural and nothing else.
      if (!/^[a-z]{2}(-[A-Za-z]{2,8})?-[A-Za-z]+Neural$/.test(voice)) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'not a voice name' }));
        return;
      }
      const result = await runStudioHelper('voices.py', ['sample', '--voice', voice]);
      if (!result?.ok || !result.path) {
        res.writeHead(502, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(result ?? { ok: false, error: 'sample failed' }));
        return;
      }
      // Serve the bytes, not the path: the <audio> element cannot read a
      // local file, and the same token problem applies as with render video.
      try {
        const audio = await fsp.readFile(result.path);
        res.writeHead(200, {
          'Content-Type': 'audio/mpeg',
          'Content-Length': audio.length,
          // The sentence is fixed, so a sample never changes for a voice.
          'Cache-Control': 'public, max-age=86400',
        });
        res.end(audio);
      } catch (err) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: String(err?.message ?? err) }));
      }
      return;
    }

    if (req.method === 'GET' && url.pathname === '/api/studio/prefs') {
      let payload = {};
      try {
        payload = JSON.parse(await fsp.readFile(studioPrefsPath(), 'utf8'));
      } catch {
        /* no file yet, or a corrupt one — the defaults are all fine */
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(payload));
      return;
    }
    if (req.method === 'POST' && url.pathname === '/api/studio/prefs') {
      const body = await readBody(req);
      let incoming;
      try {
        incoming = JSON.parse(body || '{}');
      } catch {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'malformed JSON' }));
        return;
      }
      // Only known keys, correctly typed. This file is read by a renderer that
      // passes values into an ffmpeg command line, so an unvalidated string
      // from a POST body has no business reaching it.
      const clean = {};
      const num = (v, lo, hi) => {
        const n = Number(v);
        return Number.isFinite(n) && n >= lo && n <= hi ? n : undefined;
      };
      const pick = (v, allowed) => (allowed.includes(v) ? v : undefined);
      // A voice name reaches edge-tts, so constrain the shape rather than the
      // list — there are 314 and new ones appear.
      if (typeof incoming.voice === 'string'
          && /^[A-Za-z]{2}-[A-Za-z]{2,8}-[A-Za-z]+Neural$/.test(incoming.voice)) {
        clean.voice = incoming.voice;
      }
      const width = num(incoming.width, 240, 4096);
      const height = num(incoming.height, 240, 4096);
      if (width && height) { clean.width = Math.round(width); clean.height = Math.round(height); }
      const maxClip = num(incoming.max_clip, 1, 30);
      if (maxClip !== undefined) clean.max_clip = maxClip;
      const musicVolume = num(incoming.music_volume, 0, 1);
      if (musicVolume !== undefined) clean.music_volume = musicVolume;
      const transition = pick(incoming.transition, [
        'none', 'fade', 'fadeblack', 'dissolve', 'smoothleft', 'smoothright',
        'circlecrop', 'wipeleft', 'slideup',
      ]);
      if (transition) clean.transition = transition;
      const fit = pick(incoming.fit, ['pad', 'cover']);
      if (fit) clean.fit = fit;
      const shadow = pick(incoming.shadow, ['soft', 'none']);
      if (shadow) clean.shadow = shadow;
      const scale = num(incoming.scale, 0.05, 1);
      if (scale !== undefined) clean.scale = scale;

      // Subtitles. `caption_colour` reaches an ASS style line, so it is
      // matched against a hex shape rather than trusted — anything else could
      // inject a field separator into the subtitle file.
      const fontScale = num(incoming.font_scale, 0.5, 2.5);
      if (fontScale !== undefined) clean.font_scale = fontScale;
      const capPos = pick(incoming.caption_position, ['bottom', 'center', 'top']);
      if (capPos) clean.caption_position = capPos;
      if (typeof incoming.caption_colour === 'string'
          && /^#[0-9A-Fa-f]{6}$/.test(incoming.caption_colour)) {
        clean.caption_colour = incoming.caption_colour.toUpperCase();
      }
      if (typeof incoming.caption_box === 'boolean') {
        clean.caption_box = incoming.caption_box;
      }

      try {
        await writeStudioPrefs(clean);
      } catch (err) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: String(err?.message ?? err) }));
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, prefs: clean }));
      return;
    }
    if (req.method === 'GET' && url.pathname === '/api/renders') {
      const payload = await listRenders();
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(payload));
      return;
    }
    if (req.method === 'GET' && url.pathname === '/api/render/video') {
      return serveRenderVideo(req, res, url);
    }
    return NOT_STUDIO;
  }

  /** Answers a Studio request and returns true; returns false for anything else. */
  async function handle(req, res, url) {
    if (!/^\/api\/(studio|renders?)(\/|$)/.test(url.pathname)) return false;
    return (await routes(req, res, url)) !== NOT_STUDIO;
  }

  return { handle };
}
