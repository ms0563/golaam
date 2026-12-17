// ─────────────────────────────────────────────────────────────────────────────
// Golaam-Web's files: the pictures and videos the page may show, and the page
// ─────────────────────────────────────────────────────────────────────────────
// Moved out of server.js (One Road, step 4). Everything here reads a file a
// request names, so everything here is an allow-list: a picture, video or speech
// only from the folders imageRoots() lists and only of a known type, and the
// page's own files only from public/. Covered by files.test.mjs.
//
// The factory takes the three folders under the names the moved code already
// used, and hands back what the server calls: the two media routes, the
// page's files, the paths a tool result names, and sendRanged (Studio's
// renders use it too).
// ─────────────────────────────────────────────────────────────────────────────

import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { madeByEditing, projectMadeFile } from '../studio-projects.mjs';

/**
 * @param {{ attachDir: string, projectRoot: string, publicDir: string }} dirs
 */
/**
 * The page's own security rules, on every file of the page (security review M1, 2026-11-05): a
 * second wall behind the escaping in chat-format.mjs and the sections. If words from a web page ever
 * slipped into the page as markup, no script but Golaam's own files would run (script-src 'self': the
 * page has one script tag, /chat.js, no inline script, no inline handlers, no eval). Pictures and
 * streams may come from anywhere (Play's posters and streams; they run nothing); styles inline (the
 * sections set widths and colours inline); the one frame from elsewhere is Play's trailer
 * (youtube-nocookie); hls.js may start a worker from a blob. The page is never shown inside another
 * site (frame-ancestors, X-Frame-Options), and no address it opens is told where it came from.
 * `host`: the request's Host, for the page's own WebSocket (page-channel.mjs); only a plain
 * host:port is ever written into the policy.
 */
export function pageSecurityHeaders(host) {
  const own = typeof host === 'string' && /^(?:[A-Za-z0-9.-]+|\[[0-9A-Fa-f:.]+\])(?::\d{1,5})?$/.test(host) ? ` ws://${host}` : '';
  const policy = [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https: http:",
    "media-src 'self' data: blob: https: http:",
    "font-src 'self' data:",
    `connect-src 'self'${own}`,
    "frame-src 'self' https://www.youtube-nocookie.com",
    "worker-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ];
  return {
    'Content-Security-Policy': `${policy.join('; ')};`,
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'no-referrer',
    'X-Content-Type-Options': 'nosniff',
  };
}

export function createFiles({ attachDir: ATTACH_DIR, projectRoot: PROJECT_ROOT, publicDir: PUBLIC_DIR, extraImageRoots = () => [] }) {
  /**
   * Directories the browser may load images from.
   *
   * A chat surface that cannot show a picture the tools just made is a poor one:
   * /studio generates product photos and the terminal can only name the file, so
   * the browser is the first surface able to display them at all.
   *
   * Serving them means reading OUTSIDE web-ui/, which is why this is an explicit
   * allow-list of roots rather than a path parameter. Every request is resolved
   * to an absolute path and must sit under one of these; anything else is 403.
   * Without that a `?path=` endpoint is an arbitrary-file-read hole in a server
   * that already runs with --dangerously-skip-permissions.
   */
  function imageRoots() {
    const configHome =
      process.env.GOLAAM_CONFIG_DIR ?? path.join(os.homedir(), '.golaam-next');
    return [
      // Where /studio writes generated and cleaned product photos.
      path.resolve(configHome, 'studio'),
      // Where MakePicture saves a picture nothing else asked a place for.
      path.resolve(configHome, 'pictures'),
      // Where MakeVideo saves a video, likewise.
      path.resolve(configHome, 'videos'),
      // Where MakeSpeech saves what it spoke.
      path.resolve(configHome, 'audio'),
      // Files the user dropped into the composer.
      path.resolve(ATTACH_DIR),
      // The repo itself, so a tool that writes a diagram into the project can
      // show it. Narrower than it looks: PROJECT_ROOT is the checkout, and the
      // extension allow-list below still applies.
      path.resolve(PROJECT_ROOT),
      // The workspaces chats run in, for the same reason as the repo above,
      // and attachments saved before they moved out of the checkout.
      ...extraImageRoots().map(root => path.resolve(root)),
    ];
  }

  /**
   * The three directories holding what Golaam MADE for you, and only those.
   *
   * Narrower than imageRoots() on purpose. That list exists so a picture can be
   * shown, and includes the studio workspace, the attachments folder and the
   * checkout — none of which the gallery should offer to delete. Studio's work
   * belongs to its own projects and its renders board; the repo is your code;
   * attachments are files you supplied rather than ones Golaam produced.
   *
   * So: one list for "may be displayed", a second for "is Golaam's output and
   * may be removed". Conflating them would put a delete button on the user's
   * source tree.
   */
  const configHome = () => process.env.GOLAAM_CONFIG_DIR ?? path.join(os.homedir(), '.golaam-next');

  function madeRoots() {
    return [
      { kind: 'picture', dir: path.resolve(configHome(), 'pictures') },
      { kind: 'video', dir: path.resolve(configHome(), 'videos') },
      { kind: 'audio', dir: path.resolve(configHome(), 'audio') },
    ];
  }

  /** True when `abs` is a file the gallery is allowed to remove. */
  function isRemovableMedia(abs) {
    return madeRoots().some(({ dir }) => isInside(abs, dir));
  }

  /**
   * The folders a made file must really be inside (every link followed): one
   * of madeRoots, or, for an edit or a clip in a Studio project (and, to show
   * it, a finished render or a picture made there), that project's own folder. Null: not Golaam's.
   */
  function madeHome(abs, { renders = false, pictures = false } = {}) {
    if (isRemovableMedia(abs)) return madeRoots().map(r => r.dir);
    const project = projectMadeFile(configHome(), abs, { renders, pictures });
    return project ? [project] : null;
  }

  /**
   * A picture's dimensions, read from its own header.
   *
   * No library, and no decode: PNG states its size in the IHDR chunk at a fixed
   * offset, and JPEG carries it in the first SOF marker, which is found by
   * walking the segment lengths. Reading 64KB is enough for both in practice
   * and bounds the cost of a directory of large photos.
   *
   * Returns {} rather than nulls, so a format this does not read (GIF, WEBP,
   * SVG) simply contributes nothing to the item instead of claiming 0x0.
   */
  async function pictureSize(abs) {
    let head;
    try {
      const fh = await fsp.open(abs, 'r');
      try {
        const buf = Buffer.alloc(65536);
        const { bytesRead } = await fh.read(buf, 0, buf.length, 0);
        head = buf.subarray(0, bytesRead);
      } finally {
        await fh.close();
      }
    } catch {
      return {};
    }

    // PNG: 8-byte signature, then an IHDR chunk whose width and height are the
    // two big-endian 32-bit values at 16 and 20.
    if (head.length >= 24 && head.readUInt32BE(0) === 0x89504e47) {
      return { width: head.readUInt32BE(16), height: head.readUInt32BE(20) };
    }

    // JPEG: 0xFFD8, then segments. Each is 0xFF, a marker, then a 2-byte
    // length. The SOF markers carry the size; C4/C8/CC are not SOF despite
    // sitting in the range, which is the detail this is usually written wrong.
    if (head.length >= 4 && head[0] === 0xff && head[1] === 0xd8) {
      let i = 2;
      while (i + 9 < head.length) {
        if (head[i] !== 0xff) { i++; continue; }
        const marker = head[i + 1];
        if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { i += 2; continue; }
        const length = head.readUInt16BE(i + 2);
        const isSof = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
        if (isSof) {
          return { height: head.readUInt16BE(i + 5), width: head.readUInt16BE(i + 7) };
        }
        if (length < 2) break;         // malformed; stop rather than loop
        i += 2 + length;
      }
    }
    return {};
  }

  /** What the engine recorded beside a file it made (its sidecar), or null. */
  async function readSidecar(abs) {
    try {
      const made = JSON.parse(await fsp.readFile(`${abs}.json`, 'utf8'));
      return made && typeof made === 'object' && !Array.isArray(made) ? made : null;
    } catch {
      return null;           // absent, unreadable or truncated — all mean "not recorded"
    }
  }

  /**
   * Everything Golaam has made, newest first.
   *
   * A flat read of three directories rather than a walk: MakePicture, MakeVideo
   * and MakeSpeech each write files directly into theirs, so there is nothing
   * nested to find, and a recursive scan would reach whatever else a user has
   * put there.
   */
  async function listGallery(limit = 200) {
    const typesFor = kind =>
      kind === 'picture' ? IMAGE_TYPES : kind === 'video' ? VIDEO_TYPES : AUDIO_TYPES;
    const items = [];
    for (const { kind, dir } of madeRoots()) {
      let names;
      try {
        names = await fsp.readdir(dir);
      } catch {
        continue;               // never made one of that kind yet
      }
      for (const name of names) {
        const ext = path.extname(name).toLowerCase();
        if (!typesFor(kind).has(ext)) continue;
        const abs = path.join(dir, name);
        try {
          const stat = await fsp.stat(abs);
          // A link that leads out is not one of Golaam's (it could be neither shown nor deleted).
          if (!stat.isFile() || !reallyInside(abs, [dir])) continue;
          // What the engine recorded when it made this, if anything. Written by
          // src/services/engines/mediaSidecar.ts. Files made before that
          // existed simply have none, and say so rather than guessing.
          const made = await readSidecar(abs);
          items.push({
            path: abs, name, kind, size: stat.size, mtime: stat.mtimeMs,
            made,
            ...(kind === 'picture' ? await pictureSize(abs) : {}),
          });
        } catch {
          // raced with a delete
        }
      }
    }
    // What Golaam made by editing: every Studio project's edits, clips and
    // finished videos, and ordinary chats' edits and clips, so Made and
    // Studio's Library are one list (decisions/0004).
    for (const item of await madeByEditing(configHome()).catch(() => [])) {
      try {
        // A link that leads out of the project is not one of Golaam's.
        const types = item.kind === 'picture' ? IMAGE_TYPES : item.kind === 'audio' ? AUDIO_TYPES : VIDEO_TYPES;
        if (!reallyInside(item.path, [projectMadeFile(configHome(), item.path, { renders: true, pictures: true }) ?? '']) || !types.has(path.extname(item.name).toLowerCase())) continue;
        // A picture in a project (film R): its size, and what MakePicture recorded when it drew it there.
        if (item.kind === 'picture') Object.assign(item, await pictureSize(item.path), { made: await readSidecar(item.path) });
        items.push(item);
      } catch { /* raced with a delete */ }
    }
    items.sort((a, b) => b.mtime - a.mtime);
    return { items: items.slice(0, limit), total: items.length };
  }

  /** Videos a tool's result may name, played inline like its pictures. */
  const VIDEO_TYPES = new Map([
    ['.mp4', 'video/mp4'],
    ['.m4v', 'video/mp4'],
    ['.webm', 'video/webm'],
    ['.mov', 'video/quicktime'],
  ]);

  /** Speech a tool's result may name, played inline like its pictures. */
  const AUDIO_TYPES = new Map([
    ['.mp3', 'audio/mpeg'],
    ['.wav', 'audio/wav'],
    ['.m4a', 'audio/mp4'],
    ['.ogg', 'audio/ogg'],
    ['.opus', 'audio/ogg'],
    ['.flac', 'audio/flac'],
  ]);

  const IMAGE_TYPES = new Map([
    ['.png', 'image/png'],
    ['.jpg', 'image/jpeg'],
    ['.jpeg', 'image/jpeg'],
    ['.gif', 'image/gif'],
    ['.webp', 'image/webp'],
    ['.svg', 'image/svg+xml'],
    ['.bmp', 'image/bmp'],
  ]);

  /** Whether `abs` is inside `root` — separator-anchored, so a sibling directory
   *  whose name merely begins with root's does not pass. */
  function isInside(abs, root) {
    return abs === root || abs.startsWith(root + path.sep);
  }

  /**
   * Whether the file `abs` really is inside one of `roots`, every link (a junction on Windows) followed
   * on both sides. isInside compares the words of a path only: a link inside pictures/ passed it and led
   * reads and deletes anywhere (break-it M1). Asked after isInside, once the file is known to be there.
   */
  function reallyInside(abs, roots) {
    const real = p => { try { return fs.realpathSync.native(p); } catch { return null; } };
    const file = real(abs);
    return !!file && roots.some(root => {
      const dir = real(root);
      return !!dir && isInside(file, dir);
    });
  }

  /**
   * Serve one image by absolute path, if it is inside an allowed root.
   *
   * SVG is served with a restrictive CSP: it is the one image type that can
   * carry script, and these files are written by a model.
   */

  /** A file to a <video>, honouring Range: seeking is a Range request, and a 200 with the whole body leaves the scrub bar dead. */
  function sendRanged(req, res, abs, size, headers) {
    const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
    if (range) {
      const start = range[1] ? Number(range[1]) : 0;
      const end = range[2] ? Number(range[2]) : size - 1;
      if (!(start >= 0 && end < size && start <= end)) {
        res.writeHead(416, { 'Content-Range': `bytes */${size}` }).end();
        return;
      }
      res.writeHead(206, {
        ...headers,
        'Content-Range': `bytes ${start}-${end}/${size}`,
        'Content-Length': end - start + 1,
      });
      fs.createReadStream(abs, { start, end }).pipe(res);
      return;
    }

    res.writeHead(200, { ...headers, 'Content-Length': size });
    fs.createReadStream(abs).pipe(res);
  }

  /**
   * Stream a video a tool made (MakeVideo, a plugin's download) to the chat.
   * The same two guards as serveImage(): a video extension, and a path inside
   * the directories the page may read.
   */
  async function serveToolVideo(req, res, url) {
    const raw = url.searchParams.get('path');
    if (!raw) { res.writeHead(400).end('path required'); return; }
    const abs = path.resolve(raw);
    const mime = VIDEO_TYPES.get(path.extname(abs).toLowerCase());
    if (!mime) { res.writeHead(415).end('not a video type'); return; }
    if (!imageRoots().some(root => isInside(abs, root))) {
      res.writeHead(403).end('outside the allowed directories');
      return;
    }
    let stat;
    try {
      stat = await fsp.stat(abs);
      if (!stat.isFile()) throw new Error('not a file');
    } catch { res.writeHead(404).end('not found'); return; }
    if (!reallyInside(abs, imageRoots())) { res.writeHead(403).end('outside the allowed directories'); return; }
    sendRanged(req, res, abs, stat.size, {
      'Content-Type': mime,
      'X-Content-Type-Options': 'nosniff',
      // Not no-store: a <video> re-requests ranges it already has (see serveRenderVideo).
      'Cache-Control': 'private, max-age=0',
      'Accept-Ranges': 'bytes',
    });
  }

  /**
   * Stream speech a tool made (MakeSpeech, a plugin's file) to the chat. The
   * same two guards as serveToolVideo — an audio extension, and a path inside
   * the directories the page may read — and ranged, so the scrub bar works.
   */
  async function serveToolAudio(req, res, url) {
    const raw = url.searchParams.get('path');
    if (!raw) { res.writeHead(400).end('path required'); return; }
    const abs = path.resolve(raw);
    const mime = AUDIO_TYPES.get(path.extname(abs).toLowerCase());
    if (!mime) { res.writeHead(415).end('not an audio type'); return; }
    if (!imageRoots().some(root => isInside(abs, root))) {
      res.writeHead(403).end('outside the allowed directories');
      return;
    }
    let stat;
    try {
      stat = await fsp.stat(abs);
      if (!stat.isFile()) throw new Error('not a file');
    } catch { res.writeHead(404).end('not found'); return; }
    if (!reallyInside(abs, imageRoots())) { res.writeHead(403).end('outside the allowed directories'); return; }
    sendRanged(req, res, abs, stat.size, {
      'Content-Type': mime,
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'private, max-age=0',
      'Accept-Ranges': 'bytes',
    });
  }

  function serveImage(req, res, url) {
    const raw = url.searchParams.get('path');
    if (!raw) {
      res.writeHead(400).end('path required');
      return;
    }
    const abs = path.resolve(raw);
    const ext = path.extname(abs).toLowerCase();
    const mime = IMAGE_TYPES.get(ext);
    if (!mime) {
      res.writeHead(415).end('not an image type');
      return;
    }
    if (!imageRoots().some(root => isInside(abs, root))) {
      res.writeHead(403).end('outside the allowed directories');
      return;
    }
    fs.stat(abs, (err, stat) => {
      if (err || !stat.isFile()) {
        res.writeHead(404).end('not found');
        return;
      }
      if (!reallyInside(abs, imageRoots())) {
        res.writeHead(403).end('outside the allowed directories');
        return;
      }
      res.writeHead(200, {
        'Content-Type': mime,
        'Content-Length': stat.size,
        // Same-origin only, and no script even for SVG.
        'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox",
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'no-store',
      });
      fs.createReadStream(abs).pipe(res);
    });
  }

  /**
   * Image file paths mentioned in a tool result, filtered to ones we may serve.
   *
   * Tools report what they wrote in prose — "Saved to C:\Users\me\.golaam\studio\
   * out\scene.png" — so the path is in the text rather than in a structured
   * field. Scanning for it is what lets /studio output appear inline instead of
   * as a filename the user has to go open.
   *
   * Every hit is checked against the same allow-list the endpoint enforces, so a
   * model writing a plausible-looking path to somewhere else produces no link
   * rather than a broken image or a leak. Existence is checked too: a tool that
   * merely PLANS to write a file should not render an empty box.
   */
  function findImagePaths(content) {
    return findMediaPaths(content, IMAGE_TYPES);
  }

  /** Video files a tool result names, under the same rules as its pictures. */
  function findVideoPaths(content) {
    return findMediaPaths(content, VIDEO_TYPES);
  }

  /** Audio files a tool result names, under the same rules as its pictures. */
  function findAudioPaths(content) {
    return findMediaPaths(content, AUDIO_TYPES);
  }

  function findMediaPaths(content, types) {
    const text =
      typeof content === 'string'
        ? content
        : Array.isArray(content)
          ? content.map(c => (typeof c === 'string' ? c : c?.text ?? '')).join('\n')
          : '';
    if (!text) return [];

    const exts = [...types.keys()].map(e => e.slice(1)).join('|');
    // Windows (C:\a\b.png) and POSIX (/a/b.png) in one pass. Quotes, backticks
    // and common trailing punctuation are excluded so a path at the end of a
    // sentence does not swallow the full stop.
    const re = new RegExp(
      String.raw`(?:[A-Za-z]:[\\/]|/)[^\s"'\`<>|*?]+?\.(?:${exts})\b`,
      'gi',
    );
    const roots = imageRoots();
    const seen = new Set();
    const out = [];
    for (const match of text.matchAll(re)) {
      const abs = path.resolve(match[0]);
      if (seen.has(abs)) continue;
      seen.add(abs);
      if (!roots.some(root => isInside(abs, root))) continue;
      try {
        if (!fs.statSync(abs).isFile()) continue;
      } catch {
        continue; // named but not written
      }
      if (!reallyInside(abs, roots)) continue;
      out.push(abs);
      // A generous ceiling: /studio-generate --n 8 is a real invocation, and a
      // result naming dozens of files is a bug worth not amplifying.
      if (out.length >= 12) break;
    }
    return out;
  }

  function serveStatic(req, res) {
    let rel = req.url.split('?')[0];
    if (rel === '/') rel = '/index.html';
    // HLS playback is optional client-side infrastructure, served locally rather
    // than loaded from a CDN so Play continues to work offline from third-party
    // script hosts and does not leak viewing activity to one.
    if (rel === '/vendor/hls.min.js' || rel === '/vendor/hls.min.mjs') {
      const vendor = path.join(PROJECT_ROOT, 'node_modules', 'hls.js', 'dist', path.basename(rel));
      fs.stat(vendor, (err, stat) => {
        if (err || !stat.isFile()) { res.writeHead(404).end(); return; }
        res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-store', ...pageSecurityHeaders(req.headers?.host) });
        fs.createReadStream(vendor).pipe(res);
      });
      return;
    }
    // Defuse any leftover SvelteKit-style PWA service workers
    if (rel === '/service-worker.js' || rel === '/sw.js') {
      res.writeHead(200, {
        'Content-Type': 'text/javascript; charset=utf-8',
        'Cache-Control': 'no-store',
        'Service-Worker-Allowed': '/',
      });
      res.end(
        "self.addEventListener('install',()=>self.skipWaiting());" +
        "self.addEventListener('activate',e=>{e.waitUntil((async()=>{await self.registration.unregister();const c=await self.clients.matchAll();c.forEach(x=>x.navigate(x.url));})());});",
      );
      return;
    }
    const filePath = path.join(PUBLIC_DIR, rel);
    // isInside, not startsWith: a sibling such as public-old/ begins with the
    // same letters and is still outside public/.
    if (!isInside(filePath, PUBLIC_DIR)) {
      res.writeHead(403).end();
      return;
    }
    fs.stat(filePath, (err, stat) => {
      if (err || !stat.isFile()) {
        res.writeHead(404, { 'Content-Type': 'text/plain' }).end('Not found');
        return;
      }
      const ext = path.extname(filePath).toLowerCase();
      const mime =
        ext === '.html' ? 'text/html; charset=utf-8' :
        ext === '.css' ? 'text/css; charset=utf-8' :
        // .mjs as well as .js: a browser refuses an ES module served as
        // application/octet-stream, and chat.js statically imports
        // chat-format.mjs — so the wrong type here takes down the whole client,
        // not just the module it could not load.
        ext === '.js' || ext === '.mjs' ? 'text/javascript; charset=utf-8' :
        ext === '.svg' ? 'image/svg+xml' :
        // Golaam as an app (board "Golaam as an app"): its app card and icons.
        ext === '.webmanifest' ? 'application/manifest+json; charset=utf-8' :
        ext === '.png' ? 'image/png' :
        ext === '.ico' ? 'image/x-icon' :
        'application/octet-stream';
      res.writeHead(200, { 'Content-Type': mime, 'Cache-Control': 'no-store', ...pageSecurityHeaders(req.headers?.host) });
      fs.createReadStream(filePath).pipe(res);
    });
  }

  /**
   * Open the system file manager with one of Golaam's files selected.
   *
   * Possible only because golaam-web is a LOCAL server: the browser cannot
   * open Explorer, but the process serving the page is sitting on the same
   * machine and can. A hosted version of this page would simply not have the
   * button.
   *
   * The path is checked against madeRoots() first, exactly as deleting is —
   * this launches a program with an argument that came from a request, and
   * "only ever a file Golaam made" is what keeps that narrow.
   */
  async function revealMedia(raw) {
    if (!raw) return { revealed: false, note: 'path required' };
    const abs = path.resolve(raw);
    const roots = madeHome(abs, { renders: true, pictures: true });
    if (!roots) {
      return { revealed: false, note: 'not something Golaam made' };
    }
    try {
      if (!(await fsp.stat(abs)).isFile()) return { revealed: false, note: 'not a file' };
    } catch {
      return { revealed: false, note: 'that file is no longer there' };
    }
    if (!reallyInside(abs, roots)) return { revealed: false, note: 'not something Golaam made' };

    // execFile, never a shell: the path holds spaces on this machine and would
    // need quoting, and quoting a request-supplied string into a command line
    // is how an argument becomes a second command.
    const [command, args] =
      process.platform === 'win32'
        ? ['explorer.exe', [`/select,${abs}`]]
        : process.platform === 'darwin'
          ? ['open', ['-R', abs]]
          : ['xdg-open', [path.dirname(abs)]];   // Linux has no universal "select"
    try {
      await new Promise((resolve, reject) => {
        // Explorer exits 1 even when it worked, so the callback's error is not
        // a reliable signal — only a failure to SPAWN is.
        const child = execFile(command, args, () => resolve());
        child.on('error', reject);
      });
      return { revealed: true, note: null };
    } catch (error) {
      return { revealed: false, note: error?.message ?? 'could not open the folder' };
    }
  }

  /**
   * Remove one thing Golaam made.
   *
   * The path arrives from the browser, so it is resolved and checked against
   * madeRoots() — not imageRoots(), which would put a delete on the checkout —
   * and against the same extension tables the serving routes use. A directory
   * is refused outright: nothing in these folders is one, so a path naming one
   * did not come from the gallery.
   */
  async function deleteMedia(raw) {
    if (!raw) return { deleted: false, note: 'path required' };
    const abs = path.resolve(raw);
    const roots = madeHome(abs);
    if (!roots) {
      return { deleted: false, note: 'not something Golaam made' };
    }
    const ext = path.extname(abs).toLowerCase();
    if (!IMAGE_TYPES.has(ext) && !VIDEO_TYPES.has(ext) && !AUDIO_TYPES.has(ext)) {
      return { deleted: false, note: 'not a media file' };
    }
    try {
      const stat = await fsp.stat(abs);
      if (!stat.isFile()) return { deleted: false, note: 'not a file' };
    } catch {
      return { deleted: true, note: 'already gone' };
    }
    if (!reallyInside(abs, roots)) return { deleted: false, note: 'not something Golaam made' };
    try {
      await fsp.unlink(abs);
      // Its sidecar goes too, or the folder fills with orphaned .json files
      // describing pictures that no longer exist.
      await fsp.unlink(`${abs}.json`).catch(() => {});
      // An edit's or a clip's own story and captions (engines/wordEdit.ts).
      if (!isRemovableMedia(abs)) {
        const stem = abs.replace(/\.[^.\\/]+$/, '');
        for (const ext of ['.edit.json', '.srt', '.vtt']) await fsp.unlink(stem + ext).catch(() => {});
      }
      return { deleted: true, note: null };
    } catch (error) {
      return { deleted: false, note: error?.message ?? 'could not delete it' };
    }
  }

  return { sendRanged, serveToolVideo, serveToolAudio, serveImage, findImagePaths, findVideoPaths, findAudioPaths, serveStatic, listGallery, deleteMedia, revealMedia };
}
