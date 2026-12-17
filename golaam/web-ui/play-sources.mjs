// ─────────────────────────────────────────────────────────────────────────────
// Play: the pure parts of the Stremio-compatible add-on client.
// ─────────────────────────────────────────────────────────────────────────────
//
// WHY A SEPARATE FILE: same reason as list-models.mjs and usage-status.mjs —
// server.js cannot be imported. Its module scope loads .env, sweeps stale
// approver configs out of the temp directory, registers exit handlers, starts
// three timers and calls server.listen(). A test that imported it would bind
// the port and delete files. Everything here is side-effect-free, so it can be
// exercised directly; see play-sources.test.mjs.
//
// WHAT BELONGS HERE: functions that map input to output and touch nothing else.
// Anything reading TOKEN, PORT, the addon list, the torrent sessions or the
// filesystem stays in server.js — publicSubtitle is the near miss, since it
// reads TOKEN to build a proxied URL.
//
// This is an original implementation of the public addon HTTP protocol, not
// code from Stremio Web (which is GPL-2.0). An addon is data supplied by its
// owner, and none of its text is ever treated as an instruction.

import path from 'node:path';
import net from 'node:net';

/**
 * Is this address outside every private, loopback and link-local range?
 *
 * The SSRF guard for the whole Play client: manifests, metadata, media and
 * subtitles are all fetched against an address this has approved, which is
 * what stops an add-on URL turning this local server into a route to the
 * user's LAN or to localhost by way of DNS rebinding.
 */
export function isPublicIp(address) {
  if (net.isIP(address) === 4) {
    const [a, b] = address.split('.').map(Number);
    return !(
      a === 0 || a === 10 || a === 127 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && (b === 0 || b === 168)) ||
      (a === 198 && (b === 18 || b === 19)) ||
      a >= 224
    );
  }
  const lower = address.toLowerCase();
  return net.isIP(address) === 6 && lower !== '::1' &&
    !lower.startsWith('fc') && !lower.startsWith('fd') && !lower.startsWith('fe80');
}

export function normaliseManifestUrl(raw) {
  let url;
  try { url = new URL(String(raw).trim()); } catch { throw new Error('Enter a valid addon URL.'); }
  if (url.protocol !== 'https:') throw new Error('Addon URLs must use HTTPS.');
  if (url.username || url.password) throw new Error('Addon URLs cannot include credentials.');
  if (!url.pathname.endsWith('/manifest.json')) {
    url.pathname = `${url.pathname.replace(/\/$/, '')}/manifest.json`;
  }
  return url;
}

export const PLAY_PROXY_HEADER_NAMES = new Set([
  'accept', 'accept-language', 'cache-control', 'origin', 'referer',
  'user-agent', 'cookie', 'authorization',
]);

/**
 * Stremio addons may return request headers in either `headers` (legacy) or
 * `behaviorHints.proxyHeaders.request`. The browser cannot attach these to a
 * cross-origin media request, so the local proxy must carry them upstream.
 * Keep this deliberately small: forwarding Host/Range/connection headers would
 * let an addon interfere with the proxy itself.
 */
export function cleanPlayProxyHeaders(value) {
  let input = value;
  if (typeof input === 'string') {
    try { input = JSON.parse(input); } catch { return {}; }
  }
  if (!input || typeof input !== 'object' || Array.isArray(input)) return {};
  const request = input.request && typeof input.request === 'object' ? input.request : input;
  const headers = {};
  let bytes = 0;
  for (const [name, raw] of Object.entries(request)) {
    const lower = String(name).toLowerCase();
    if (!PLAY_PROXY_HEADER_NAMES.has(lower) || typeof raw !== 'string') continue;
    const value = raw.trim().slice(0, 2048);
    if (!value || bytes + value.length > 8192) continue;
    headers[lower] = value;
    bytes += value.length;
  }
  return headers;
}

/**
 * Add-on subtitle feeds are not reliably browser-ready even when their route
 * ends in `.vtt`: OpenSubtitles PRO, for example, prepends an attribution VTT
 * document and then sends an SRT file with a second WEBVTT header. Native
 * browser caption parsers reject that silently. Serve one clean WebVTT document
 * from localhost so the player receives the same well-formed format for SRT,
 * VTT and these mixed provider responses.
 */
export function normaliseSubtitleVtt(source) {
  const text = String(source ?? '').replace(/^﻿/, '').replace(/\r\n?/g, '\n');
  const starts = [...text.matchAll(/^WEBVTT(?:[ \t].*)?$/gmi)].map(match => match.index ?? 0);
  // A second WebVTT header marks the real payload in known mixed feeds. Drop
  // the provider's decorative first document, rather than feeding two headers
  // to the browser's strict parser.
  const payload = starts.length > 1 ? text.slice(starts[1]) : text;
  const withoutHeader = payload.replace(/^\s*WEBVTT[^\n]*\n*/i, '');
  // Convert SRT-style timing lines rather than assuming two-digit hours and
  // perfectly matching start/end widths. Providers commonly emit one-digit
  // hours, extra whitespace, or cue settings after the end timestamp.
  const toVttTime = value => {
    const match = String(value).trim().match(/^(?:(\d+):)?(\d{1,2}):(\d{2})[,.](\d{1,3})$/);
    if (!match) return null;
    const [, hours = '0', minutes, seconds, milliseconds] = match;
    return `${String(Number(hours)).padStart(2, '0')}:${String(Number(minutes)).padStart(2, '0')}:${seconds}.${milliseconds.padEnd(3, '0').slice(0, 3)}`;
  };
  const cleaned = withoutHeader
    .replace(/^﻿/, '')
    .replace(/^\s*header\s*\n/i, '')
    .split('\n')
    .map(line => {
      const timing = line.match(/^\s*(\S+)\s*-->\s*(\S+)(.*)$/);
      if (!timing) return line;
      const start = toVttTime(timing[1]);
      const end = toVttTime(timing[2]);
      return start && end ? `${start} --> ${end}${timing[3]}` : line;
    })
    .join('\n')
    .trim();
  return `WEBVTT\n\n${cleaned}\n`;
}

export function compactManifest(value) {
  if (!value || typeof value !== 'object') throw new Error('Invalid addon manifest.');
  if (!['id', 'name', 'version'].every(key => typeof value[key] === 'string' && value[key].trim())) {
    throw new Error('Manifest needs id, name, and version.');
  }
  const resources = Array.isArray(value.resources) ? value.resources : [];
  const catalogs = Array.isArray(value.catalogs) ? value.catalogs
    .filter(c => c && typeof c.type === 'string' && typeof c.id === 'string')
    .map(c => ({ type: c.type.slice(0, 60), id: c.id.slice(0, 200), name: String(c.name || c.id).slice(0, 160), extra: Array.isArray(c.extra) ? c.extra : [] })) : [];
  return {
    id: value.id.slice(0, 200), name: value.name.slice(0, 160), version: value.version.slice(0, 80),
    description: String(value.description || '').slice(0, 500),
    logo: typeof value.logo === 'string' ? value.logo.slice(0, 2000) : null,
    types: Array.isArray(value.types) ? value.types.filter(x => typeof x === 'string').slice(0, 20) : [],
    resources: resources.map(r => typeof r === 'string' ? r : r?.name).filter(Boolean).slice(0, 20),
    catalogs,
    behaviorHints: value.behaviorHints && typeof value.behaviorHints === 'object' ? {
      p2p: value.behaviorHints.p2p === true, adult: value.behaviorHints.adult === true,
      configurable: value.behaviorHints.configurable === true,
      configurationRequired: value.behaviorHints.configurationRequired === true,
    } : {},
  };
}

export function addonSupports(addon, resource, type) {
  if (!addon?.manifest?.resources?.includes(resource)) return false;
  return !addon.manifest.types.length || addon.manifest.types.includes(type);
}

export function normaliseInfoHash(value) {
  const hash = String(value || '').trim();
  return /^[a-fA-F0-9]{40}$/.test(hash) || /^[a-zA-Z2-7]{32}$/.test(hash) ? hash : null;
}

export function magnetDetails(value) {
  if (typeof value !== 'string' || !/^magnet:\?/i.test(value)) return { infoHash: null, trackers: [] };
  try {
    const magnet = new URL(value);
    const xt = magnet.searchParams.getAll('xt').find(item => /^urn:btih:/i.test(item));
    const infoHash = normaliseInfoHash(xt?.replace(/^urn:btih:/i, ''));
    return {
      infoHash,
      trackers: magnet.searchParams.getAll('tr').filter(tracker => /^(udp|https?|wss?):\/\//i.test(tracker)).slice(0, 40),
    };
  } catch {
    return { infoHash: null, trackers: [] };
  }
}

export function normaliseMeta(value, fallbackType = '') {
  if (!value || typeof value !== 'object') return null;
  const meta = { ...value };
  if (typeof meta.id !== 'string' || !meta.id) {
    if (typeof meta.imdb_id === 'string' && meta.imdb_id) meta.id = meta.imdb_id;
    else if (meta.tmdb_id !== undefined && meta.tmdb_id !== null) meta.id = `tmdb:${meta.tmdb_id}`;
    else if (meta.tvdb_id !== undefined && meta.tvdb_id !== null) meta.id = `tvdb:${meta.tvdb_id}`;
  }
  if ((!meta.type || typeof meta.type !== 'string') && fallbackType) meta.type = fallbackType;
  return typeof meta.id === 'string' && meta.id ? meta : null;
}

export function normaliseStreamUrl(value) {
  try {
    const url = new URL(value);
    url.hash = '';
    url.hostname = url.hostname.toLowerCase();
    if ((url.protocol === 'https:' && url.port === '443') ||
        (url.protocol === 'http:' && url.port === '80')) url.port = '';
    url.searchParams.sort();
    return url.href;
  } catch {
    return String(value || '').trim();
  }
}

/**
 * Rank a source by resolution: 5=2160p/4K, 4=1080p, 3=720p, 1=480p and below,
 * 0=unknown. The scale is ordinal — the server sorts on it and the client turns
 * it back into words — so a gap in it is deliberate, and any change here has to
 * be matched in the client's label table.
 */
export function streamQuality(stream) {
  const hints = stream?.behaviorHints || {};
  const text = [
    stream?.name, stream?.title, stream?.description, hints.videoSize,
    stream?.videoSize, stream?.quality, stream?.resolution,
  ].filter(Boolean).join(' ').toLowerCase();
  if (/\b(2160p?|4k)\b/.test(text)) return 5;
  if (/\b1080p?\b/.test(text)) return 4;
  if (/\b720p?\b/.test(text)) return 3;
  if (/\b(480|576|360|240)p?\b/.test(text)) return 1;
  return 0;
}

export function classifyStream(stream) {
  const hints = stream.behaviorHints || {};
  const sourceUrl = typeof stream.url === 'string' ? stream.url : '';
  const magnet = magnetDetails(sourceUrl);
  const extension = (() => {
    try { return path.extname(new URL(sourceUrl).pathname).slice(1).toLowerCase(); } catch { return ''; }
  })();
  const filename = String(hints.filename || stream.filename || stream.fileName || '').toLowerCase();
  const filenameExtension = path.extname(filename).slice(1).toLowerCase();
  const container = String(hints.container || stream.container || filenameExtension || extension).toLowerCase();
  const videoCodec = String(hints.videoCodec || stream.videoCodec || '').toLowerCase();
  const audioCodec = String(hints.audioCodec || stream.audioCodec || '').toLowerCase();
  const hls = /\.m3u8(?:$|[?#])/i.test(sourceUrl) || container === 'hls';
  const providerText = `${stream.name || ''} ${stream.title || ''} ${stream.description || ''}`;
  let sourceKind = 'unknown';
  let playability = 'advanced';
  let compatibility = null;
  if (/[❌✖]\s*|no active subscription|donation needed|join the discord/i.test(providerText)) {
    sourceKind = sourceUrl ? 'direct' : 'unavailable';
    playability = 'unavailable';
    compatibility = 'provider reported this source is unavailable';
  } else if (sourceUrl && /^https?:\/\//i.test(sourceUrl)
             && (hints.proxyUri || hints.proxyHeaders || stream.proxyHeaders || stream.headers)) {
    sourceKind = hls ? 'hls' : 'direct';
    playability = 'browser';
  } else if (hints.notWebReady === true) {
    sourceKind = sourceUrl ? 'resolver' : 'unresolved';
    playability = 'notWebReady';
    compatibility = 'resolver-required';
  } else if (magnet.infoHash || (stream.infoHash && !/^https?:\/\//i.test(sourceUrl))) {
    sourceKind = 'p2p';
    playability = 'p2p';
  } else if (sourceUrl && /^https?:\/\//i.test(sourceUrl)) {
    sourceKind = hls ? 'hls' : 'direct';
    // A signed URL commonly has no useful extension. Addons still provide the
    // real release filename, and handing MKV/HEVC to <video> creates the
    // misleading "browser source" that made large result sets look playable.
    const incompatibleContainer = /^(mkv|avi|wmv|flv|ts|m2ts|mpeg|mpg)$/i.test(container);
    const incompatibleCodec = /\b(hevc|h\.?265|av1|truehd|dts(?:-hd)?|eac3)\b/i.test(`${videoCodec} ${audioCodec}`);
    if (!hls && (incompatibleContainer || incompatibleCodec)) {
      playability = 'incompatible';
      compatibility = [videoCodec, audioCodec, container].filter(Boolean).join(', ') || 'container/codec not supported by this browser';
    } else {
      playability = 'browser';
      if (videoCodec || audioCodec || container) {
        compatibility = [videoCodec, audioCodec, container].filter(Boolean).join(', ');
      }
    }
  } else if (stream.ytId) {
    sourceKind = 'youtube';
    playability = 'browser';
  } else if (stream.externalUrl && /^https?:\/\//i.test(stream.externalUrl)) {
    sourceKind = 'external';
    playability = 'external';
  } else if (stream.infoHash) {
    sourceKind = 'p2p';
    playability = 'p2p';
  }
  return {
    sourceKind, playability, browserReady: playability === 'browser',
    advanced: !['browser', 'external'].includes(playability),
    quality: streamQuality(stream), compatibility,
    magnetInfoHash: magnet.infoHash,
    magnetTrackers: magnet.trackers,
  };
}

export function streamIdentity(stream) {
  if (stream.infoHash) {
    return `torrent:${String(stream.infoHash).toLowerCase()}:${Number.isInteger(stream.fileIdx) ? stream.fileIdx : ''}`;
  }
  if (stream.url) return `url:${normaliseStreamUrl(stream.url)}`;
  if (stream.ytId) return `youtube:${stream.ytId}`;
  if (stream.externalUrl) return `external:${normaliseStreamUrl(stream.externalUrl)}`;
  return null;
}

export function mergeStreamSources(streams) {
  const merged = new Map();
  for (const stream of streams) {
    const identity = streamIdentity(stream);
    if (!identity || !merged.has(identity)) {
      merged.set(identity || `unique:${merged.size}`, {
        ...stream,
        providers: [stream.addon],
      });
      continue;
    }
    const current = merged.get(identity);
    const providers = [...(current.providers || []), stream.addon]
      .filter((addon, index, list) => addon?.key && list.findIndex(other => other?.key === addon.key) === index);
    current.providers = providers;
    const subtitles = [...(current.subtitles || []), ...(stream.subtitles || [])]
      .filter((subtitle, index, list) => subtitle?.url && list.findIndex(other => other.url === subtitle.url) === index);
    const shouldReplace = (!current.browserReady && stream.browserReady)
      || (current.browserReady === stream.browserReady && stream.quality > current.quality);
    if (shouldReplace) {
      Object.assign(current, stream);
      current.providers = providers;
      current.subtitles = subtitles;
    } else {
      if (!current.title && stream.title) current.title = stream.title;
      if (!current.name && stream.name) current.name = stream.name;
      current.subtitles = subtitles;
    }
  }
  return [...merged.values()].sort((left, right) =>
    Number(right.browserReady) - Number(left.browserReady)
    || right.quality - left.quality
    || Number(left.advanced) - Number(right.advanced)
    || String(left.name).localeCompare(String(right.name)));
}

/**
 * Turn FFprobe's JSON into the audio track list every caller returns.
 *
 * Shared so the torrent path and the direct-file path cannot describe the
 * same file differently — the client renders one list and does not care which
 * kind of source produced it.
 */
export function audioTracksFromProbeJson(output) {
  try {
    const parsed = JSON.parse(output);
    return (parsed.streams || [])
      .filter(stream => stream.codec_type === 'audio')
      .map((stream, index) => ({
        index,
        // Whatever tag the container carries, unmodified. Naming is the
        // client's job: it renders the tag through Intl.DisplayNames, so no
        // language is ever spelled out here.
        language: String(stream.tags?.language || 'und').slice(0, 32),
        title: String(stream.tags?.title || '').slice(0, 120),
        codec: String(stream.codec_name || '').slice(0, 32),
        channels: Number.isInteger(stream.channels) ? stream.channels : null,
        default: Boolean(stream.disposition?.default),
      }));
  } catch { return []; /* report no selector rather than a misleading one */ }
}

/**
 * The part of a media request worth remembering: a read from some offset to
 * the END of the file, small enough to hold.
 *
 * A Matroska file keeps its index (the Cues) at the end, and every reader
 * fetches it before it can seek. FFmpeg is started afresh for every seek on a
 * chosen audio track, so without this each one downloaded the same index
 * again — 6.3MB and 7-12 seconds on a real 42-track file, most of the wait.
 * The offset is the same every time, so the answer is too.
 *
 * `range` is the request's Range header; `contentRange` is the upstream's
 * answer. Returns { start, end, total } when the answer runs to the last byte
 * and fits in `maxBytes`, otherwise null.
 */
export function cacheableTail(range, contentRange, maxBytes) {
  const asked = /^bytes=(\d+)-$/.exec(String(range || '').trim());
  const got = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(String(contentRange || '').trim());
  if (!asked || !got) return null;
  const [start, end, total] = [Number(got[1]), Number(got[2]), Number(got[3])];
  if (start !== Number(asked[1]) || end !== total - 1 || end < start) return null;
  if (end - start + 1 > maxBytes) return null;
  return { start, end, total };
}

/**
 * A small least-recently-used store of tail reads, bounded by total bytes and
 * by age. Age matters because signed media URLs expire and a file behind a
 * stable URL can be replaced; neither should be answered from memory forever.
 */
export function createTailCache({ maxBytes = 64 * 1024 * 1024, ttlMs = 30 * 60_000, now = Date.now } = {}) {
  const entries = new Map();
  let size = 0;
  const drop = key => {
    const entry = entries.get(key);
    if (!entry) return;
    size -= entry.body.length;
    entries.delete(key);
  };
  return {
    get(key) {
      const entry = entries.get(key);
      if (!entry) return null;
      if (now() - entry.at > ttlMs) { drop(key); return null; }
      // Re-insert so Map order stays least-recently-used first.
      entries.delete(key);
      entries.set(key, entry);
      return entry;
    },
    set(key, value) {
      if (value.body.length > maxBytes) return;
      drop(key);
      entries.set(key, { ...value, at: now() });
      size += value.body.length;
      for (const oldest of entries.keys()) {
        if (size <= maxBytes) break;
        drop(oldest);
      }
    },
    get size() { return size; },
  };
}

// Words too common to say whether a title matches a search. English only,
// because they only ever LOWER a score: a query entirely of these falls back
// to using every word, so no query in any language is left unmatched.
const SEARCH_FILLER = new Set(['the', 'a', 'an', 'of', 'and', 'in', 'on', 'to', 'at', 'for', 'with', 'from', 'by']);

function searchWords(value) {
  return String(value || '').normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

/**
 * How well a title answers a search, 0 to 100. Only used to ORDER results:
 * nothing is dropped for scoring 0, because a catalogue may rightly answer a
 * query in one script with titles in another.
 *
 *   100  the title is the query
 *    90  the title begins with the query as whole words ("… : The Curse …")
 *    75  the query appears inside the title as a phrase
 *    60  every meaningful word of the query is in the title, in any order
 *   0-50 the share of meaningful words present
 */
export function searchRelevance(query, title) {
  const q = searchWords(query);
  const t = searchWords(title);
  if (!q || !t) return 0;
  if (t === q) return 100;
  if (t.startsWith(`${q} `)) return 90;
  if (` ${t} `.includes(` ${q} `)) return 75;
  const all = q.split(' ');
  const meaningful = all.filter(word => !SEARCH_FILLER.has(word));
  const wanted = meaningful.length ? meaningful : all;
  const words = new Set(t.split(' '));
  const found = wanted.filter(word => words.has(word)).length;
  if (found === wanted.length) return 60;
  return Math.round(found / wanted.length * 50);
}

/**
 * Did a catalogue ignore the search? True when its answer to the search is the
 * same list it gives with no search at all. HdHub, for one, declares search on
 * all four catalogues and returns its featured list for every query — even
 * "zzzzqqq". Comparing against the catalogue's own list tells that apart in
 * any language, where judging the titles by their words could not.
 */
export function ignoresSearch(searched, browsed) {
  const ids = list => (Array.isArray(list) ? list : []).map(meta => meta?.id || meta?.imdb_id).filter(Boolean).slice(0, 20);
  const a = ids(searched);
  const b = ids(browsed);
  if (!a.length || !b.length) return false;
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) if (a[i] !== b[i]) return false;
  return true;
}
