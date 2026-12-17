// ─────────────────────────────────────────────────────────────────────────────
// Golaam-Web's Play routes: a Stremio-compatible add-on client, and its player's
// media, subtitle and P2P routes
// ─────────────────────────────────────────────────────────────────────────────
// Moved out of server.js (One Road, step 4). The pure parts (manifest and
// stream normalising, the public-address check) are in ../play-sources.mjs,
// covered by play-sources.test.mjs; the routes are covered by play.test.mjs.
//
// What it needs from the server arrives as arguments: its body reader, and the
// token that the subtitle URLs it hands the browser must carry. Tests may also
// pass fetchJson, standing in for an add-on's HTTPS answers.
// ─────────────────────────────────────────────────────────────────────────────

import http from 'node:http';
import https from 'node:https';
import fsp from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { lookup } from 'node:dns/promises';
import {
  addonSupports,
  audioTracksFromProbeJson,
  cacheableTail,
  createTailCache,
  ignoresSearch,
  searchRelevance,
  classifyStream,
  cleanPlayProxyHeaders,
  compactManifest,
  isPublicIp,
  magnetDetails,
  mergeStreamSources,
  normaliseInfoHash,
  normaliseManifestUrl,
  normaliseMeta,
  normaliseSubtitleVtt,
} from '../play-sources.mjs';
import { applyLibraryAction, createPlayLibrary, libraryView } from '../play-library.mjs';
import { createPicksStore, createPicksTool, hasPlayLists } from '../play-picks.mjs';

/** What routes() returns for a path that is not one of Play's. */
const NOT_PLAY = Symbol('not a Play route');

/**
 * @param {{
 *   readJson: (req: import('node:http').IncomingMessage) => Promise<any>,
 *   token: string,
 *   fetchJson?: (url: URL) => Promise<any>,
 * }} deps
 */
export function createPlayRoutes({ readJson, token: TOKEN, fetchJson, port: PORT = 3737, restartEngine = async () => {} }) {
  // Tests stand in for an add-on's HTTPS answers here. The server passes no
  // fetchJson, so it always gets fetchAddonJson and its public-address pinning.
  const addonJson = fetchJson ?? fetchAddonJson;
  const library = createPlayLibrary();
  const picks = createPicksStore();

  // ---------- Play: Stremio-compatible addon client ----------
  //
  // This is an original implementation of the public addon HTTP protocol, not
  // code from Stremio Web (which is GPL-2.0). An addon is data supplied by its
  // owner: it advertises a manifest, then catalog/meta/stream routes. Golaam
  // ships no content addon and never turns an addon's text into instructions.

  const PLAY_MAX_JSON_BYTES = 1_000_000;
  const PLAY_ADDON_STATE_VERSION = 1;

  function playStatePath() {
    const home = process.env.GOLAAM_CONFIG_DIR ?? path.join(os.homedir(), '.golaam-next');
    return path.join(home, 'play', 'addons.json');
  }

  async function readPlayState() {
    try {
      const parsed = JSON.parse(await fsp.readFile(playStatePath(), 'utf8'));
      return {
        version: PLAY_ADDON_STATE_VERSION,
        addons: Array.isArray(parsed.addons) ? parsed.addons : [],
      };
    } catch {
      return { version: PLAY_ADDON_STATE_VERSION, addons: [] };
    }
  }

  let playStateWrite = Promise.resolve();
  function writePlayState(state) {
    playStateWrite = playStateWrite.then(async () => {
      const target = playStatePath();
      await fsp.mkdir(path.dirname(target), { recursive: true });
      const tmp = `${target}.${process.pid}.${crypto.randomUUID()}.tmp`;
      await fsp.writeFile(tmp, JSON.stringify(state, null, 2), 'utf8');
      await fsp.rename(tmp, target);
    });
    return playStateWrite;
  }

  async function resolvePublicHost(hostname) {
    const addresses = await lookup(hostname, { all: true, verbatim: true });
    const address = addresses.find(row => isPublicIp(row.address));
    if (!address || addresses.some(row => !isPublicIp(row.address))) {
      throw new Error('Addon host must resolve only to public addresses.');
    }
    return address.address;
  }

  /** Fetch a small JSON document while pinning the HTTPS connection to a
   * pre-validated public IP. That prevents a manifest URL from turning this
   * local server into a route to localhost/LAN services through DNS rebinding. */
  async function fetchAddonJson(rawUrl, redirects = 0) {
    if (redirects > 3) throw new Error('Addon redirected too many times.');
    const url = rawUrl instanceof URL ? rawUrl : new URL(rawUrl);
    if (url.protocol !== 'https:' || url.username || url.password) {
      throw new Error('Only credential-free HTTPS addon URLs are supported.');
    }
    const address = await resolvePublicHost(url.hostname);
    const payload = await new Promise((resolve, reject) => {
      const request = https.request({
        protocol: 'https:', hostname: address, port: url.port || 443,
        path: `${url.pathname}${url.search}`, method: 'GET',
        servername: url.hostname, timeout: 15_000,
        headers: { Host: url.host, Accept: 'application/json', 'User-Agent': 'Golaam-Play/1.0' },
      }, response => {
        const location = response.headers.location;
        if (response.statusCode >= 300 && response.statusCode < 400 && location) {
          response.resume();
          resolve({ redirect: new URL(location, url) });
          return;
        }
        if (response.statusCode !== 200) {
          response.resume();
          reject(new Error(`Addon returned HTTP ${response.statusCode}.`));
          return;
        }
        let body = '';
        response.setEncoding('utf8');
        response.on('data', chunk => {
          body += chunk;
          if (Buffer.byteLength(body, 'utf8') > PLAY_MAX_JSON_BYTES) request.destroy(new Error('Addon response is too large.'));
        });
        response.on('end', () => resolve({ body }));
      });
      request.on('error', reject);
      request.on('timeout', () => request.destroy(new Error('Addon request timed out.')));
      request.end();
    });
    if (payload.redirect) return fetchAddonJson(payload.redirect, redirects + 1);
    try { return JSON.parse(payload.body); } catch { throw new Error('Addon did not return valid JSON.'); }
  }

  /** Open a user-selected HTTP(S) media URL through the same public-address pinning
   * used for addon manifests. This lets the local player handle valid HLS sources
   * which do not send browser CORS headers, without allowing the route to reach
   * localhost or the user's LAN. */
  async function openPublicMedia(rawUrl, range, redirects = 0, proxyHeaders = {}) {
    if (redirects > 3) throw new Error('Media source redirected too many times.');
    let url;
    try { url = rawUrl instanceof URL ? rawUrl : new URL(String(rawUrl)); } catch { throw new Error('Invalid media URL.'); }
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) {
      throw new Error('Media URLs must be credential-free HTTP(S) URLs.');
    }
    const address = await resolvePublicHost(url.hostname);
    return new Promise((resolve, reject) => {
      const transport = url.protocol === 'https:' ? https : http;
      const request = transport.request({
        protocol: url.protocol, hostname: address, port: url.port || (url.protocol === 'https:' ? 443 : 80), path: `${url.pathname}${url.search}`,
        method: 'GET', servername: url.hostname, timeout: 20_000,
        headers: {
          Host: url.host,
          'User-Agent': proxyHeaders['user-agent'] || 'Golaam-Play/1.0',
          ...proxyHeaders,
          ...(range ? { Range: range } : {}),
        },
      }, response => {
        const location = response.headers.location;
        if (response.statusCode >= 300 && response.statusCode < 400 && location) {
          response.resume();
          const redirected = new URL(location, url);
          const nextHeaders = redirected.origin === url.origin ? proxyHeaders : {};
          openPublicMedia(redirected, range, redirects + 1, nextHeaders).then(resolve, reject);
          return;
        }
        if (response.statusCode < 200 || response.statusCode >= 300) {
          response.resume(); reject(new Error(`Media source returned HTTP ${response.statusCode}.`)); return;
        }
        resolve({ response, url });
      });
      request.on('error', reject);
      request.on('timeout', () => request.destroy(new Error('Media source timed out.')));
      request.end();
    });
  }

  function proxiedMediaUrl(url, playlist = false, token = '', proxyHeaders = {}) {
    const headers = cleanPlayProxyHeaders(proxyHeaders);
    const headerParam = Object.keys(headers).length
      ? `&proxyHeaders=${encodeURIComponent(JSON.stringify(headers))}`
      : '';
    return `/api/play/media?url=${encodeURIComponent(url)}${playlist ? '&playlist=1' : ''}${token ? `&token=${encodeURIComponent(token)}` : ''}${headerParam}`;
  }

  function rewriteHlsPlaylist(text, baseUrl, token, proxyHeaders = {}) {
    const rewrite = value => {
      const resolved = new URL(value, baseUrl);
      const headers = resolved.origin === new URL(baseUrl).origin ? proxyHeaders : {};
      return proxiedMediaUrl(resolved.href, /\.m3u8(?:$|[?#])/i.test(value), token, headers);
    };
    return text.split(/\r?\n/).map(line => {
      if (!line) return line;
      if (!line.startsWith('#')) return rewrite(line.trim());
      return line.replace(/URI="([^"]+)"/g, (_all, value) => `URI="${rewrite(value)}"`);
    }).join('\n');
  }

  function proxiedSubtitleUrl(url, token = '') {
    return `/api/play/subtitle?url=${encodeURIComponent(url)}${token ? `&token=${encodeURIComponent(token)}` : ''}`;
  }

  function addonResourceUrl(addon, resource, type, id, extra = '') {
    const base = new URL('./', addon.manifestUrl);
    const route = `${resource}/${encodeURIComponent(type)}/${encodeURIComponent(id)}`;
    return new URL(`${route}${extra ? `/${extra}` : ''}.json`, base);
  }

  // Each searchable catalogue's list with no search, to tell whether it
  // actually searched (see ignoresSearch). One request per catalogue per ten
  // minutes; a catalogue that cannot be listed without a search, or fails,
  // gives null and is trusted.
  const unsearchedLists = new Map();
  const UNSEARCHED_TTL = 10 * 60_000;
  function unsearchedCatalogue(addon, catalog) {
    if ((catalog.extra || []).some(extra => extra?.isRequired)) return Promise.resolve(null);
    const key = `${addon.key}\n${catalog.type}\n${catalog.id}`;
    const cached = unsearchedLists.get(key);
    if (cached && Date.now() - cached.at < UNSEARCHED_TTL) return cached.value;
    const value = addonJson(addonResourceUrl(addon, 'catalog', catalog.type, catalog.id))
      .then(payload => payload?.metas || null, () => null);
    unsearchedLists.set(key, { at: Date.now(), value });
    return value;
  }

  function publicAddon(addon) {
    let configureUrl = null;
    if (addon.manifest.behaviorHints?.configurationRequired || addon.manifest.behaviorHints?.configurable) {
      try { configureUrl = new URL('configure/', new URL('./', addon.manifestUrl)).href; } catch { /* malformed saved URL: retain basic add-on details */ }
    }
    // The host only: a personalised manifest URL can carry an account key in its path.
    let host = null;
    try { host = new URL(addon.manifestUrl).host; } catch { /* malformed saved URL */ }
    return { key: addon.key, manifest: addon.manifest, installedAt: addon.installedAt, configureUrl, host };
  }

  function publicSubtitle(value, addon) {
    if (!value || typeof value !== 'object' || typeof value.url !== 'string') return null;
    // Subtitle URLs are loaded by the browser, so keep the same HTTPS-only rule
    // used by direct web streams. This also avoids handing an add-on a way to
    // make the browser fetch a local-network URL.
    if (!/^https:\/\//i.test(value.url)) return null;
    return {
      id: String(value.id || `${addon.key}:${value.url}`).slice(0, 300),
      url: value.url.slice(0, 4000), proxiedUrl: proxiedSubtitleUrl(value.url, TOKEN),
      lang: String(value.lang || 'und').slice(0, 40),
      addon: publicAddon(addon),
    };
  }

  async function requestAddonResource(addon, resource, type, id) {
    return addonJson(addonResourceUrl(addon, resource, type, id));
  }

  // P2P playback stays entirely on the machine running golaam-web. WebTorrent
  // caches pieces under the user's Golaam config folder and this process exposes
  // the selected media file only through its token-protected localhost route.
  // Nothing starts until the person presses "Connect (P2P)" in Play.
  let torrentClient = null;
  let torrentRuntimeError = null;
  const torrentSessions = new Map();
  const PLAY_TORRENT_EXTENSIONS = /\.(mkv|mp4|m4v|webm|avi|mov|ogv|ts)$/i;
  // Some add-ons return only an info hash. In that case there are no tracker
  // URLs for the client to contact while DHT is still warming up, so retain a
  // small discovery fallback. It is used only after a person chooses Connect.
  const DEFAULT_P2P_TRACKERS = [
    'udp://tracker.opentrackr.org:1337/announce',
    'udp://open.stealth.si:80/announce',
    'udp://tracker.torrent.eu.org:451/announce',
    'udp://exodus.desync.com:6969/announce',
  ];

  async function getTorrentClient() {
    if (torrentClient) return torrentClient;
    if (torrentRuntimeError) throw torrentRuntimeError;
    try {
      // Keep the ordinary local web UI available even if the optional native P2P
      // runtime has not yet been built for this computer.
      const { default: WebTorrent } = await import('webtorrent');
      torrentClient = new WebTorrent();
      return torrentClient;
    } catch (err) {
      torrentRuntimeError = new Error(`The P2P runtime could not start: ${String(err?.message ?? err)}`);
      throw torrentRuntimeError;
    }
  }

  function torrentCachePath() {
    const home = process.env.GOLAAM_CONFIG_DIR ?? path.join(os.homedir(), '.golaam-next');
    return path.join(home, 'play', 'torrent-cache');
  }

  function serialiseTorrentSession(session) {
    const torrent = session.torrent;
    return {
      id: session.id, state: session.error ? 'error' : (session.file ? 'ready' : 'connecting'),
      error: session.error || null, fileName: session.file?.name || null,
      fileLength: session.file?.length || null, progress: torrent?.progress ?? 0,
      downloadSpeed: torrent?.downloadSpeed ?? 0, peers: torrent?.numPeers ?? 0,
    };
  }

  function chooseTorrentFile(torrent, fileIndex) {
    if (Number.isInteger(fileIndex) && torrent.files[fileIndex]) return torrent.files[fileIndex];
    return torrent.files.filter(file => PLAY_TORRENT_EXTENSIONS.test(file.name))
      .sort((a, b) => b.length - a.length)[0] || torrent.files.sort((a, b) => b.length - a.length)[0];
  }

  function torrentTrackers(sources) {
    const fromSource = (Array.isArray(sources) ? sources : [])
      .filter(source => typeof source === 'string')
      .map(source => source.startsWith('tracker:') ? source.slice('tracker:'.length) : source)
      .filter(source => /^(udp|https?|wss?):\/\//i.test(source))
      .slice(0, 40);
    return [...new Set([...fromSource, ...DEFAULT_P2P_TRACKERS])];
  }

  async function startTorrentSession({ infoHash, fileIdx, sources }) {
    if (!/^[a-fA-F0-9]{40}$|^[a-zA-Z2-7]{32}$/.test(infoHash || '')) {
      throw new Error('This addon returned an invalid torrent info hash.');
    }
    const id = crypto.randomUUID();
    const session = { id, torrent: null, file: null, error: null, startedAt: Date.now() };
    torrentSessions.set(id, session);
    try {
      await fsp.mkdir(torrentCachePath(), { recursive: true });
      const client = await getTorrentClient();
      const torrent = client.add({ infoHash, announce: torrentTrackers(sources) }, {
        path: torrentCachePath(), destroyStoreOnDestroy: true, deselect: true,
      });
      session.torrent = torrent;
      torrent.once('ready', () => {
        session.file = chooseTorrentFile(torrent, Number.isInteger(fileIdx) ? fileIdx : null);
        if (!session.file) session.error = 'Torrent contains no files.';
      });
      torrent.once('error', err => { session.error = String(err?.message ?? err); });
    } catch (err) {
      session.error = String(err?.message ?? err);
    }
    return serialiseTorrentSession(session);
  }

  function destroyTorrentSession(id) {
    const session = torrentSessions.get(id);
    if (!session) return false;
    torrentSessions.delete(id);
    try { session.torrent?.destroy({ destroyStore: true }); } catch { /* already stopped */ }
    return true;
  }

  function serveTorrentVideo(req, res, url) {
    const id = url.searchParams.get('id') || '';
    const session = torrentSessions.get(id);
    if (!session?.file) { res.writeHead(425, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ error: 'Torrent metadata is still loading.' })); return; }
    const file = session.file;
    // Audio selection is deliberately part of the media URL. Torrent containers
    // commonly put a dub before the original track; the browser cannot choose a
    // track inside the MKV we transcode, so a requested track gets its own small
    // FFmpeg pipeline. The client keeps the current time when it swaps URLs.
    const requestedAudio = Number(url.searchParams.get('audio'));
    const audioIndex = Number.isInteger(requestedAudio) && requestedAudio >= 0 && requestedAudio < 32
      ? requestedAudio
      : 0;
    // Most torrent add-ons return MKV/HEVC files. Browsers do not reliably play
    // either, so a raw MIME-type guess leaves a perfectly healthy torrent stuck
    // on a black video element. Stream those containers through FFmpeg as a
    // fragmented H.264/AAC MP4 instead. A plain MP4 is kept direct so it can
    // seek immediately and does not waste CPU.
    if (!/\.(mp4|m4v)$/i.test(file.name) || audioIndex > 0) {
      serveTranscodedTorrentVideo(req, res, file, audioIndex);
      return;
    }
    const range = req.headers.range;
    let start = 0;
    let end = file.length - 1;
    if (range) {
      const match = /^bytes=(\d*)-(\d*)$/.exec(range);
      if (!match) { res.writeHead(416).end(); return; }
      start = match[1] ? Number(match[1]) : 0;
      end = match[2] ? Math.min(Number(match[2]), file.length - 1) : end;
      if (start > end || start >= file.length) { res.writeHead(416, { 'Content-Range': `bytes */${file.length}` }).end(); return; }
    }
    res.writeHead(range ? 206 : 200, {
      'Content-Type': 'video/mp4', 'Accept-Ranges': 'bytes', 'Content-Length': end - start + 1,
      ...(range ? { 'Content-Range': `bytes ${start}-${end}/${file.length}` } : {}),
      'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
    });
    file.createReadStream({ start, end }).on('error', () => res.destroy()).pipe(res);
  }

  function serveTranscodedTorrentVideo(req, res, file, audioIndex = 0) {
    const ffmpeg = spawn(process.env.GOLAAM_FFMPEG_PATH || 'ffmpeg', [
      '-hide_banner', '-loglevel', 'error', '-probesize', '256k', '-analyzeduration', '0', '-fflags', '+nobuffer',
      '-i', 'pipe:0', '-map', '0:v:0', '-map', `0:a:${audioIndex}?`, '-c:v', 'libx264', '-preset', 'veryfast',
      '-crf', '23', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '160k',
      '-movflags', 'frag_keyframe+empty_moov+default_base_moof', '-f', 'mp4', 'pipe:1',
    ], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    let outputStarted = false;
    let stderr = '';
    const source = file.createReadStream();
    const fail = (status, error) => {
      if (res.headersSent || res.writableEnded) return;
      res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify({ ok: false, error }));
    };
    const stop = () => {
      source.destroy();
      if (!ffmpeg.killed) ffmpeg.kill();
    };
    req.once('aborted', stop);
    res.once('close', stop);
    source.once('error', () => { if (!outputStarted) fail(502, 'Could not read the torrent media.'); stop(); });
    ffmpeg.once('error', () => { if (!outputStarted) fail(503, 'FFmpeg is required to play this media format.'); stop(); });
    ffmpeg.stderr.on('data', chunk => { stderr = (stderr + chunk).slice(-3000); });
    // Headers only. The on('data') below is also called with this first chunk
    // and writes it; writing it here as well sent the stream's header twice.
    ffmpeg.stdout.once('data', () => {
      outputStarted = true;
      res.writeHead(200, {
        'Content-Type': 'video/mp4', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
      });
    });
    ffmpeg.stdout.on('data', chunk => { if (outputStarted) res.write(chunk); });
    ffmpeg.stdout.once('end', () => { if (outputStarted) res.end(); });
    ffmpeg.once('close', code => {
      if (!outputStarted && !res.writableEnded) {
        fail(502, `Could not prepare this stream${stderr ? `: ${stderr.trim().slice(-300)}` : ` (FFmpeg exited ${code})`}.`);
      } else if (!res.writableEnded) res.end();
    });
    source.pipe(ffmpeg.stdin);
  }

  // The arguments both probes use. `index` in the result is the position among
  // AUDIO streams, which is what `-map 0:a:N` takes — not the container's own
  // stream index, which counts video and subtitles too.
  const PROBE_ENTRIES = 'stream=index,codec_type,codec_name,channels:stream_tags=language,title:stream_disposition=default';

  // Probing costs a request and a few megabytes, and the client asks again on
  // every source switch and rebuild. Keyed by URL, small, and time-limited.
  const directAudioTracks = new Map();
  const DIRECT_TRACKS_TTL = 10 * 60_000;

  // Tail-of-file reads (a Matroska index, mostly), kept so a seek on a chosen
  // audio track does not download the same index again. See cacheableTail().
  const mediaTails = createTailCache();
  const MEDIA_TAIL_MAX = 16 * 1024 * 1024;

  /**
   * The audio tracks inside a direct HTTP(S) media file.
   *
   * FFprobe reads from a pipe we fill through openPublicMedia() rather than
   * being handed the URL: that keeps every outbound fetch behind the same
   * public-address pinning as the rest of this file, so a media URL still
   * cannot be used to reach localhost or the LAN.
   *
   * Best-effort by design, exactly as the torrent probe is. A container with
   * its index at the end of the file will not answer from the first megabytes,
   * and a stream nobody can probe is still perfectly watchable — it simply
   * offers no selector.
   */
  function probeDirectAudioTracks(rawUrl, proxyHeaders = {}) {
    const cached = directAudioTracks.get(rawUrl);
    if (cached && cached.at > Date.now() - DIRECT_TRACKS_TTL) return cached.value;

    const value = (async () => {
      const upstream = await openPublicMedia(rawUrl, undefined, 0, proxyHeaders);
      return new Promise(resolve => {
        const probe = spawn(process.env.GOLAAM_FFPROBE_PATH || 'ffprobe', [
          '-v', 'error', '-probesize', '8M', '-analyzeduration', '4M',
          '-show_entries', PROBE_ENTRIES, '-of', 'json', '-i', 'pipe:0',
        ], { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });
        let output = '';
        let read = 0;
        let finished = false;
        const finish = () => {
          if (finished) return;
          finished = true;
          clearTimeout(timeout);
          try { upstream.response.destroy(); } catch { /* already closed */ }
          try { if (!probe.killed) probe.kill(); } catch { /* already closed */ }
          resolve(audioTracksFromProbeJson(output));
        };
        const timeout = setTimeout(finish, 12_000);
        probe.stdout.on('data', chunk => { output = (output + chunk).slice(-65536); });
        probe.once('error', finish);
        probe.once('close', finish);
        upstream.response.once('error', finish);
        // Stop pulling once FFprobe has had enough to read a header. Without
        // this the whole movie would be downloaded to answer a question about
        // its first few kilobytes.
        upstream.response.on('data', chunk => {
          read += chunk.length;
          if (read > 12 * 1024 * 1024) { try { upstream.response.destroy(); } catch { /* done */ } }
        });
        // EPIPE once FFprobe has what it needs and exits first; not an error.
        probe.stdin.on('error', () => {});
        upstream.response.pipe(probe.stdin);
      });
    })().catch(() => []);

    directAudioTracks.set(rawUrl, { at: Date.now(), value });
    return value;
  }

  /**
   * Play a direct file on a chosen audio track.
   *
   * FFmpeg reads through THIS server's own /api/play/media route instead of the
   * remote URL, which buys two things: every outbound fetch still goes through
   * openPublicMedia() and its public-address pinning, and that route answers
   * byte ranges, so `-ss` seeks to the position instead of decoding from zero
   * to reach it.
   *
   * The video is COPIED, never re-encoded — only the audio is turned into AAC,
   * which every browser plays.
   *
   * Starting part-way in has two traps, both measured in Edge with a clip that
   * flashes and beeps on the same frame:
   *
   *   * A copied video can only begin on a keyframe, which is usually a second
   *     or more BEFORE the asked-for position, while an accurately seeked audio
   *     track begins exactly on it. The MP4 muxer wrote that gap as one long
   *     first audio sample, the browser played the samples back to back, and
   *     the sound ran seconds away from the picture (3.9s, measured).
   *     -noaccurate_seek starts both on the same keyframe, so there is sound
   *     from the first frame; offset measured within 20ms.
   *   * The keyframe is not known in advance, so a stream whose clock starts at
   *     0 cannot say where in the film it is. -copyts keeps the file's own
   *     timestamps, and Matroska carries them through (fragmented MP4 rebases
   *     every track to 0), so the player's currentTime IS the position in the
   *     film — the time shown, saved progress and subtitles need no offset.
   */
  function serveAudioSelectedMedia(req, res, sourceUrl, audioIndex, startSeconds, proxyHeaders) {
    const input = `http://127.0.0.1:${PORT}${proxiedMediaUrl(sourceUrl, false, TOKEN, proxyHeaders)}`;
    const args = ['-hide_banner', '-loglevel', 'error', '-noaccurate_seek', '-copyts'];
    // Before -i, so FFmpeg seeks the input rather than decoding and discarding.
    if (startSeconds > 0) args.push('-ss', String(Math.floor(startSeconds)));
    args.push(
      '-i', input,
      '-map', '0:v:0', '-map', `0:a:${audioIndex}?`,
      '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k',
      '-f', 'matroska', 'pipe:1',
    );
    const ffmpeg = spawn(process.env.GOLAAM_FFMPEG_PATH || 'ffmpeg', args, {
      stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
    });
    let outputStarted = false;
    let stderr = '';
    const fail = (status, error) => {
      if (res.headersSent || res.writableEnded) return;
      res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify({ ok: false, error }));
    };
    const stop = () => { if (!ffmpeg.killed) ffmpeg.kill(); };
    req.once('aborted', stop);
    res.once('close', stop);
    ffmpeg.once('error', () => { if (!outputStarted) fail(503, 'FFmpeg is required to switch audio track.'); stop(); });
    ffmpeg.stderr.on('data', chunk => { stderr = (stderr + chunk).slice(-3000); });
    // Headers only: the on('data') below writes this first chunk too.
    ffmpeg.stdout.once('data', () => {
      outputStarted = true;
      // No Accept-Ranges: this is a live remux, so the player must not try to
      // seek it by byte. Seeking is done by asking for a new `start` instead.
      res.writeHead(200, {
        'Content-Type': 'video/x-matroska', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
      });
    });
    ffmpeg.stdout.on('data', chunk => { if (outputStarted) res.write(chunk); });
    ffmpeg.stdout.once('end', () => { if (outputStarted) res.end(); });
    ffmpeg.once('close', code => {
      if (!outputStarted && !res.writableEnded) {
        fail(502, `Could not switch audio track${stderr ? `: ${stderr.trim().slice(-300)}` : ` (FFmpeg exited ${code})`}.`);
      } else if (!res.writableEnded) res.end();
    });
  }

  function probeTorrentAudioTracks(session) {
    if (session.audioTracks) return Promise.resolve(session.audioTracks);
    if (session.audioTracksPromise) return session.audioTracksPromise;
    // MKV declares its tracks in the header, so FFprobe can normally answer
    // before the download is complete. This is intentionally best-effort: a
    // stream remains watchable even if an unusual container cannot be probed.
    session.audioTracksPromise = new Promise(resolve => {
      const source = session.file?.createReadStream();
      if (!source) { resolve([]); return; }
      const probe = spawn(process.env.GOLAAM_FFPROBE_PATH || 'ffprobe', [
        '-v', 'error', '-probesize', '2M', '-analyzeduration', '2M',
        '-show_entries', PROBE_ENTRIES, '-of', 'json', '-i', 'pipe:0',
      ], { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });
      let output = '';
      let finished = false;
      const finish = () => {
        if (finished) return;
        finished = true;
        clearTimeout(timeout);
        try { source.destroy(); } catch { /* already closed */ }
        try { if (!probe.killed) probe.kill(); } catch { /* already closed */ }
        const tracks = audioTracksFromProbeJson(output);
        session.audioTracks = tracks;
        session.audioTracksPromise = null;
        resolve(tracks);
      };
      const timeout = setTimeout(finish, 8000);
      probe.stdout.on('data', chunk => { output = (output + chunk).slice(-65536); });
      probe.once('error', finish);
      probe.once('close', finish);
      source.once('error', finish);
      source.pipe(probe.stdin);
    });
    return session.audioTracksPromise;
  }

  setInterval(() => {
    const cutoff = Date.now() - 2 * 60 * 60_000;
    for (const [id, session] of torrentSessions) if (session.startedAt < cutoff) destroyTorrentSession(id);
  }, 10 * 60_000).unref();

  // Golaam's picks (play-picks.mjs): the play_picks tool reads the same lists
  // the page does, through the same pinned fetch, and the library's marks.
  const picksTool = createPicksTool({
    readAddons: async () => (await readPlayState()).addons,
    fetchList: async (addon, catalog, extra) => {
      const payload = await addonJson(addonResourceUrl(addon, 'catalog', catalog.type, catalog.id, extra));
      return Array.isArray(payload?.metas) ? payload.metas.map(meta => normaliseMeta(meta, catalog.type)).filter(Boolean) : [];
    },
    readLibrary: () => library.read(),
    store: picks,
  });

  // play_picks is offered only while an add-on gives lists (plugins/play.mjs:
  // a tool nothing can use costs every message), so the first such add-on
  // installed, or the last removed, starts the engine again (as bots do).
  async function afterAddonsChange(had) {
    if (had !== hasPlayLists()) await restartEngine().catch(() => {});
  }

  async function routes(req, res, url) {
    // Golaam's picks: the page reads and clears them; the tool's own door is POST .../tool.
    if (url.pathname === '/api/play/picks' && (req.method === 'GET' || req.method === 'DELETE')) {
      if (req.method === 'DELETE') await picks.clear();
      const saved = req.method === 'GET' ? await picks.read() : null;
      const addons = saved ? (await readPlayState()).addons : [];
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        ok: true,
        picks: saved ? { ...saved, items: saved.items.map(item => {
          const addon = addons.find(entry => entry.key === item.addonKey);
          return { ...item, addon: addon ? publicAddon(addon) : null };
        }) } : null,
      }));
      return;
    }
    if (req.method === 'POST' && url.pathname === '/api/play/picks/tool') {
      const body = await readJson(req).catch(() => null);
      const output = await picksTool(body?.args && typeof body.args === 'object' ? body.args : {});
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ output }));
      return;
    }
    // Play's library (play-library.mjs): My list, where you stopped, what you finished.
    if (url.pathname === '/api/play/library' && (req.method === 'GET' || req.method === 'POST')) {
      let answer;
      if (req.method === 'GET') answer = { ok: true, ...libraryView(await library.read()) };
      else {
        const body = await readJson(req).catch(() => null);
        const { library: updated, error } = await library.update((current, now) => applyLibraryAction(current, body, now));
        answer = error ? { ok: false, error } : { ok: true, ...libraryView(updated) };
      }
      res.writeHead(answer.ok ? 200 : 400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(answer));
      return;
    }
    if (req.method === 'GET' && url.pathname === '/api/play/addons') {
      const state = await readPlayState();
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, addons: state.addons.map(publicAddon) }));
      return;
    }
    if (req.method === 'POST' && url.pathname === '/api/play/addons') {
      const body = await readJson(req).catch(() => null);
      if (!body || typeof body.manifestUrl !== 'string') {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'A manifest URL is required.' }));
        return;
      }
      try {
        const manifestUrl = normaliseManifestUrl(body.manifestUrl);
        const manifest = compactManifest(await addonJson(manifestUrl));
        if (!manifest.resources.length) throw new Error('Manifest declares no supported resources.');
        const state = await readPlayState();
        const had = hasPlayLists();
        const already = state.addons.find(addon => addon.manifestUrl === manifestUrl.href);
        const addon = already ?? { key: crypto.randomUUID(), manifestUrl: manifestUrl.href, installedAt: Date.now() };
        addon.manifest = manifest;
        if (!already) state.addons.push(addon);
        await writePlayState(state);
        await afterAddonsChange(had);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, addon: publicAddon(addon), addons: state.addons.map(publicAddon) }));
      } catch (err) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: String(err?.message ?? err) }));
      }
      return;
    }
    if (req.method === 'DELETE' && url.pathname === '/api/play/addons') {
      const key = url.searchParams.get('key') ?? '';
      const state = await readPlayState();
      if (!state.addons.some(addon => addon.key === key)) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'Addon not found.' }));
        return;
      }
      const had = hasPlayLists();
      state.addons = state.addons.filter(addon => addon.key !== key);
      await writePlayState(state);
      await afterAddonsChange(had);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, addons: state.addons.map(publicAddon) }));
      return;
    }
    if (req.method === 'GET' && url.pathname === '/api/play/catalog') {
      const key = url.searchParams.get('addon') ?? '';
      const type = url.searchParams.get('type') ?? '';
      const catalog = url.searchParams.get('catalog') ?? '';
      const search = (url.searchParams.get('search') ?? '').trim();
      const state = await readPlayState();
      const addon = state.addons.find(entry => entry.key === key);
      const declared = addon?.manifest.catalogs.find(entry => entry.type === type && entry.id === catalog);
      if (!addon || !declared) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'Unknown addon catalogue.' }));
        return;
      }
      try {
        const allowsSearch = declared.extra.some(extra => (typeof extra === 'string' ? extra : extra?.name) === 'search');
        const extra = search && allowsSearch ? `search=${encodeURIComponent(search)}` : '';
        const payload = await addonJson(addonResourceUrl(addon, 'catalog', type, catalog, extra));
        const metas = Array.isArray(payload.metas)
          ? payload.metas.map(meta => normaliseMeta(meta, type)).filter(Boolean)
          : [];
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, metas, addon: publicAddon(addon), catalog: declared }));
      } catch (err) {
        res.writeHead(502, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: String(err?.message ?? err) }));
      }
      return;
    }
    if (req.method === 'GET' && url.pathname === '/api/play/search') {
      const query = (url.searchParams.get('q') ?? '').trim();
      if (query.length < 2 || query.length > 160) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'Enter at least two characters to search.' }));
        return;
      }
      const state = await readPlayState();
      const candidates = state.addons.flatMap(addon => (addon.manifest.catalogs || [])
        .filter(catalog => (catalog.extra || []).some(extra => (typeof extra === 'string' ? extra : extra?.name) === 'search'))
        .map(catalog => ({ addon, catalog })));
      const results = await Promise.allSettled(candidates.map(async ({ addon, catalog }) => {
        const [payload, browsed] = await Promise.all([
          addonJson(addonResourceUrl(addon, 'catalog', catalog.type, catalog.id, `search=${encodeURIComponent(query)}`)),
          unsearchedCatalogue(addon, catalog),
        ]);
        return { addon, catalog, payload, ignored: ignoresSearch(payload?.metas, browsed) };
      }));
      const seen = new Set();
      const metas = [];
      const ignored = [];
      for (const result of results) {
        if (result.status !== 'fulfilled') continue;
        // A catalogue that answers every search with its usual list adds
        // nothing but unrelated titles. Leave it out, and say so.
        if (result.value.ignored) {
          ignored.push({ addon: publicAddon(result.value.addon), catalog: result.value.catalog });
          continue;
        }
        for (const rawMeta of result.value.payload?.metas || []) {
          const meta = normaliseMeta(rawMeta, result.value.catalog.type);
          if (!meta?.id || !meta?.type) continue;
          const key = `${meta.type}:${meta.id}`;
          if (seen.has(key)) continue;
          seen.add(key);
          metas.push({ meta, addon: publicAddon(result.value.addon), catalog: result.value.catalog });
        }
      }
      // Best match first. Before this, results came in add-on install order,
      // so the first card was whichever catalogue happened to be installed
      // first. The sort is stable: equal scores keep the add-ons' own order.
      const scored = metas.map((item, index) => ({ item, index, score: searchRelevance(query, item.meta.name) }));
      scored.sort((a, b) => b.score - a.score || a.index - b.index);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        ok: true, metas: scored.map(entry => entry.item), query, ignored,
        searched: candidates.map(({ addon, catalog }) => ({ addon: publicAddon(addon), catalog })),
        unavailable: results.filter(result => result.status === 'rejected').length,
      }));
      return;
    }
    if (req.method === 'GET' && url.pathname === '/api/play/meta') {
      const type = url.searchParams.get('type') ?? '';
      const id = url.searchParams.get('id') ?? '';
      const state = await readPlayState();
      if (!type || !id) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'Type and title id are required.' }));
        return;
      }
      // Catalog, metadata, and stream addons are deliberately independent.
      // Asking the catalogue addon for /meta was the bug behind "did not
      // return valid JSON": Stream Catalogs does not implement that route.
      const requestedAddon = url.searchParams.get('addon') ?? '';
      const candidates = state.addons
        .filter(addon => addonSupports(addon, 'meta', type))
        .sort((left, right) => Number(right.key === requestedAddon) - Number(left.key === requestedAddon));
      const results = await Promise.allSettled(candidates.map(async addon => ({
        addon, payload: await requestAddonResource(addon, 'meta', type, id),
      })));
      const hit = results.find(result => result.status === 'fulfilled' && result.value.payload?.meta);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        ok: true,
        meta: hit ? normaliseMeta(hit.value.payload.meta, type) : null,
        addon: hit ? publicAddon(hit.value.addon) : null,
        attempted: candidates.map(publicAddon),
      }));
      return;
    }
    if (req.method === 'GET' && url.pathname === '/api/play/streams') {
      const type = url.searchParams.get('type') ?? '';
      const id = url.searchParams.get('id') ?? '';
      const state = await readPlayState();
      if (!type || !id) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'Type and video id are required.' }));
        return;
      }
      const candidates = state.addons.filter(addon => addonSupports(addon, 'stream', type));
      const results = await Promise.allSettled(candidates.map(async addon => ({
        addon, payload: await requestAddonResource(addon, 'stream', type, id),
      })));
      const streams = results.flatMap(result => {
        if (result.status !== 'fulfilled' || !Array.isArray(result.value.payload?.streams)) return [];
        return result.value.payload.streams.map(stream => {
          const magnet = magnetDetails(stream?.url);
          const infoHash = normaliseInfoHash(stream?.infoHash) || magnet.infoHash;
          const proxyUri = typeof stream?.behaviorHints?.proxyUri === 'string'
            && /^https?:\/\//i.test(stream.behaviorHints.proxyUri)
            ? stream.behaviorHints.proxyUri
            : null;
          const sources = [
            ...(Array.isArray(stream?.sources) ? stream.sources.filter(source => typeof source === 'string') : []),
            ...magnet.trackers,
          ];
          const normalized = {
            addon: publicAddon(result.value.addon),
            name: String(stream?.name || '').slice(0, 240),
            title: String(stream?.description || stream?.title || '').slice(0, 500),
            url: proxyUri || (typeof stream?.url === 'string' ? stream.url : null),
            originalUrl: typeof stream?.url === 'string' ? stream.url : null,
            externalUrl: typeof stream?.externalUrl === 'string' ? stream.externalUrl : null,
            ytId: typeof stream?.ytId === 'string' ? stream.ytId : null,
            infoHash,
            fileIdx: Number.isInteger(stream?.fileIdx) ? stream.fileIdx : null,
            sources: [...new Set(sources)].slice(0, 40),
            filename: typeof stream?.filename === 'string' ? stream.filename.slice(0, 500) : null,
            headers: stream?.headers && typeof stream.headers === 'object' ? stream.headers : {},
            proxyHeaders: stream?.proxyHeaders && typeof stream.proxyHeaders === 'object'
              ? stream.proxyHeaders
              : null,
            subtitles: Array.isArray(stream?.subtitles)
              ? stream.subtitles.map(subtitle => publicSubtitle(subtitle, result.value.addon)).filter(Boolean)
              : [],
            // Preserve the audio metadata that add-ons actually expose. Direct
            // media cannot switch tracks in the browser today, but the client
            // needs this information to distinguish a genuinely single-audio
            // source from a multi-audio source with no switcher.
            audioTracks: Array.isArray(stream?.audioTracks) ? stream.audioTracks.slice(0, 32) : [],
            audioLanguages: Array.isArray(stream?.audioLanguages) ? stream.audioLanguages.slice(0, 32) : [],
            languages: Array.isArray(stream?.languages) ? stream.languages.slice(0, 32) : [],
            behaviorHints: stream?.behaviorHints && typeof stream.behaviorHints === 'object'
              ? stream.behaviorHints
              : {},
          };
          return { ...normalized, ...classifyStream(normalized) };
        });
      });
      const uniqueStreams = mergeStreamSources(streams);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, streams: uniqueStreams, attempted: candidates.map(publicAddon) }));
      return;
    }
    if (req.method === 'GET' && url.pathname === '/api/play/audio-tracks') {
      const sourceUrl = url.searchParams.get('url') ?? '';
      const proxyHeaders = cleanPlayProxyHeaders(url.searchParams.get('proxyHeaders') || '');
      if (!sourceUrl) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'A media URL is required.' }));
        return;
      }
      const tracks = await probeDirectAudioTracks(sourceUrl, proxyHeaders);
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify({ ok: true, tracks }));
      return;
    }
    if (req.method === 'GET' && url.pathname === '/api/play/media') {
      const sourceUrl = url.searchParams.get('url') ?? '';
      const proxyHeaders = cleanPlayProxyHeaders(url.searchParams.get('proxyHeaders') || '');
      // A chosen audio track cannot be honoured by passing bytes through: no
      // browser can select a track inside an MP4 or MKV. The file is remuxed
      // instead, with the video copied untouched, so this costs no re-encode.
      const audio = Number(url.searchParams.get('audio'));
      if (Number.isInteger(audio) && audio > 0) {
        serveAudioSelectedMedia(req, res, sourceUrl, audio, Number(url.searchParams.get('start')) || 0, proxyHeaders);
        return;
      }
      const tailKey = [sourceUrl, JSON.stringify(proxyHeaders), req.headers.range || ''].join('\n');
      const tail = url.searchParams.get('playlist') === '1' ? null : mediaTails.get(tailKey);
      if (tail) {
        // Only ever stored after openPublicMedia() accepted this same URL, so
        // answering from memory does not step around the public-address check.
        res.writeHead(206, tail.headers);
        res.end(tail.body);
        return;
      }
      try {
        const upstream = await openPublicMedia(sourceUrl, req.headers.range, 0, proxyHeaders);
        if (url.searchParams.get('playlist') === '1') {
          let body = '';
          upstream.response.setEncoding('utf8');
          upstream.response.on('data', chunk => {
            body += chunk;
            if (Buffer.byteLength(body, 'utf8') > PLAY_MAX_JSON_BYTES * 2) upstream.response.destroy(new Error('Playlist is too large.'));
          });
          upstream.response.on('error', err => { if (!res.headersSent) { res.writeHead(502, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ ok: false, error: String(err.message || err) })); } });
          upstream.response.on('end', () => {
            res.writeHead(200, { 'Content-Type': 'application/vnd.apple.mpegurl; charset=utf-8', 'Cache-Control': 'no-store' });
            res.end(rewriteHlsPlaylist(body, upstream.url, url.searchParams.get('token') ?? '', proxyHeaders));
          });
        } else {
          const headers = { 'Content-Type': upstream.response.headers['content-type'] || 'application/octet-stream', 'Cache-Control': 'no-store', 'Accept-Ranges': 'bytes' };
          if (upstream.response.headers['content-length']) headers['Content-Length'] = upstream.response.headers['content-length'];
          if (upstream.response.headers['content-range']) headers['Content-Range'] = upstream.response.headers['content-range'];
          res.writeHead(upstream.response.statusCode === 206 ? 206 : 200, headers);
          // A media element abandons a response on every seek, and closes one
          // on every navigation. The upstream socket is remote, so unlike the
          // local file streams elsewhere in this file nothing tears it down
          // for us — it would go on draining the source into a dead response.
          // Same teardown the transcoding route already does for FFmpeg.
          const stopUpstream = () => upstream.response.destroy();
          const cacheable = upstream.response.statusCode === 206
            && cacheableTail(req.headers.range, headers['Content-Range'], MEDIA_TAIL_MAX);
          if (cacheable) {
            // Read to the end even when the reader stops early: FFmpeg reads
            // the index and seeks away, and a read that never finished is never
            // stored. Bounded by MEDIA_TAIL_MAX, so this cannot become a download.
            const chunks = [];
            upstream.response.on('data', chunk => chunks.push(chunk));
            upstream.response.once('end', () => {
              const body = Buffer.concat(chunks);
              if (body.length === cacheable.end - cacheable.start + 1) mediaTails.set(tailKey, { headers, body });
            });
          } else {
            req.once('aborted', stopUpstream);
            res.once('close', stopUpstream);
          }
          upstream.response.on('error', () => res.destroy());
          upstream.response.pipe(res);
        }
      } catch (err) {
        res.writeHead(502, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: String(err?.message ?? err) }));
      }
      return;
    }
    if (req.method === 'GET' && url.pathname === '/api/play/subtitle') {
      const sourceUrl = url.searchParams.get('url') ?? '';
      try {
        const upstream = await openPublicMedia(sourceUrl);
        let body = '';
        upstream.response.setEncoding('utf8');
        upstream.response.on('data', chunk => {
          body += chunk;
          if (Buffer.byteLength(body, 'utf8') > PLAY_MAX_JSON_BYTES * 4) {
            upstream.response.destroy(new Error('Subtitle file is too large.'));
          }
        });
        upstream.response.on('error', err => {
          if (!res.headersSent) {
            res.writeHead(502, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ ok: false, error: String(err.message || err) }));
          }
        });
        upstream.response.on('end', () => {
          res.writeHead(200, {
            'Content-Type': 'text/vtt; charset=utf-8',
            'Cache-Control': 'no-store',
            'X-Content-Type-Options': 'nosniff',
          });
          res.end(normaliseSubtitleVtt(body));
        });
      } catch (err) {
        res.writeHead(502, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: String(err?.message ?? err) }));
      }
      return;
    }
    if (req.method === 'GET' && url.pathname === '/api/play/subtitles') {
      const type = url.searchParams.get('type') ?? '';
      const id = url.searchParams.get('id') ?? '';
      if (!type || !id) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'Type and video id are required.' }));
        return;
      }
      const state = await readPlayState();
      const candidates = state.addons.filter(addon => addonSupports(addon, 'subtitles', type));
      const results = await Promise.allSettled(candidates.map(async addon => ({
        addon, payload: await requestAddonResource(addon, 'subtitles', type, id),
      })));
      const subtitles = results.flatMap(result => {
        if (result.status !== 'fulfilled' || !Array.isArray(result.value.payload?.subtitles)) return [];
        return result.value.payload.subtitles.map(subtitle => publicSubtitle(subtitle, result.value.addon)).filter(Boolean);
      });
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, subtitles, attempted: candidates.map(publicAddon) }));
      return;
    }
    if (req.method === 'POST' && url.pathname === '/api/play/p2p/start') {
      const body = await readJson(req).catch(() => null);
      if (body?.confirmed !== true) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'P2P playback requires explicit confirmation.' }));
        return;
      }
      try {
        const session = await startTorrentSession({
          infoHash: body?.infoHash, fileIdx: body?.fileIdx, sources: body?.sources,
        });
        res.writeHead(session.error ? 400 : 200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: !session.error, session }));
      } catch (err) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: String(err?.message ?? err) }));
      }
      return;
    }
    if (req.method === 'GET' && url.pathname === '/api/play/p2p/status') {
      const session = torrentSessions.get(url.searchParams.get('id') || '');
      if (!session) { res.writeHead(404, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ ok: false, error: 'P2P session expired or was stopped.' })); return; }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, session: serialiseTorrentSession(session) }));
      return;
    }
    if (req.method === 'GET' && url.pathname === '/api/play/p2p/tracks') {
      const session = torrentSessions.get(url.searchParams.get('id') || '');
      if (!session) { res.writeHead(404, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ ok: false, error: 'P2P session expired or was stopped.' })); return; }
      if (!session.file) { res.writeHead(425, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ ok: false, error: 'Torrent metadata is still loading.' })); return; }
      const tracks = await probeTorrentAudioTracks(session);
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify({ ok: true, tracks }));
      return;
    }
    if (req.method === 'DELETE' && url.pathname === '/api/play/p2p') {
      const stopped = destroyTorrentSession(url.searchParams.get('id') || '');
      res.writeHead(stopped ? 200 : 404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: stopped }));
      return;
    }
    if (req.method === 'GET' && url.pathname === '/api/play/p2p/video') {
      return serveTorrentVideo(req, res, url);
    }
    return NOT_PLAY;
  }

  /** Answers an /api/play/ request and returns true; returns false for anything else. */
  async function handle(req, res, url) {
    if (!url.pathname.startsWith('/api/play/')) return false;
    return (await routes(req, res, url)) !== NOT_PLAY;
  }

  return { handle, picksTool };
}
