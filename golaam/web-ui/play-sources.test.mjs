// Tests for the pure parts of the Play add-on client.
//
// web-ui/ had no coverage at all until this file: every fix to it was verified
// with a throwaway script that was then deleted. The functions here are the
// ones that can be tested honestly — input in, value out, no sockets, no
// filesystem, no module state — so they are where coverage starts.
//
// Several cases below are regression guards rather than behaviour checks. Each
// names the defect it exists to catch; those are real bugs that shipped, and a
// test that only covered the happy path would have missed every one.

import { describe, expect, test } from 'bun:test'
import {
  addonSupports,
  classifyStream,
  cleanPlayProxyHeaders,
  compactManifest,
  isPublicIp,
  magnetDetails,
  mergeStreamSources,
  normaliseInfoHash,
  normaliseManifestUrl,
  normaliseMeta,
  normaliseStreamUrl,
  normaliseSubtitleVtt,
  streamIdentity,
  streamQuality,
  audioTracksFromProbeJson,
  cacheableTail,
  createTailCache,
  ignoresSearch,
  searchRelevance,
} from './play-sources.mjs'

describe('isPublicIp — the SSRF guard for every Play fetch', () => {
  test('ordinary public addresses pass', () => {
    expect(isPublicIp('8.8.8.8')).toBe(true)
    expect(isPublicIp('1.1.1.1')).toBe(true)
    expect(isPublicIp('2606:4700:4700::1111')).toBe(true)
  })

  test('every private and special IPv4 range is refused', () => {
    // Each of these is a way to reach the user's own machine or LAN. The whole
    // add-on client pins its connections to an address this approved, so a gap
    // here is a route from a hostile manifest URL to localhost.
    for (const address of [
      '0.0.0.0',        // this host
      '10.0.0.1',       // private
      '127.0.0.1',      // loopback
      '100.64.0.1',     // carrier-grade NAT
      '169.254.169.254',// link-local: the cloud metadata endpoint
      '172.16.0.1',     // private
      '172.31.255.255', // private, top of range
      '192.0.2.1',      // documentation
      '192.168.1.1',    // private
      '198.18.0.1',     // benchmarking
      '224.0.0.1',      // multicast
      '255.255.255.255',// broadcast
    ]) {
      expect(isPublicIp(address)).toBe(false)
    }
  })

  test('the edges of 172.16/12 are not over-blocked', () => {
    // 172.15 and 172.32 are ordinary public space. An off-by-one here would
    // silently break real add-ons rather than leaking anything.
    expect(isPublicIp('172.15.0.1')).toBe(true)
    expect(isPublicIp('172.32.0.1')).toBe(true)
  })

  test('IPv6 loopback, unique-local and link-local are refused', () => {
    expect(isPublicIp('::1')).toBe(false)
    expect(isPublicIp('fc00::1')).toBe(false)
    expect(isPublicIp('fd12:3456::1')).toBe(false)
    expect(isPublicIp('fe80::1')).toBe(false)
  })

  test('a non-address is not treated as public', () => {
    expect(isPublicIp('not-an-ip')).toBe(false)
    expect(isPublicIp('')).toBe(false)
  })
})

describe('normaliseManifestUrl', () => {
  test('appends manifest.json when the URL omits it', () => {
    expect(normaliseManifestUrl('https://addon.example/x').href)
      .toBe('https://addon.example/x/manifest.json')
    expect(normaliseManifestUrl('https://addon.example/x/').href)
      .toBe('https://addon.example/x/manifest.json')
  })

  test('leaves an explicit manifest URL alone', () => {
    expect(normaliseManifestUrl('https://addon.example/manifest.json').href)
      .toBe('https://addon.example/manifest.json')
  })

  test('refuses plaintext and credential-bearing URLs', () => {
    expect(() => normaliseManifestUrl('http://addon.example/x')).toThrow(/HTTPS/)
    expect(() => normaliseManifestUrl('https://user:pw@addon.example/x')).toThrow(/credentials/)
    expect(() => normaliseManifestUrl('nonsense')).toThrow(/valid addon URL/)
  })
})

describe('streamQuality — an ordinal scale the client turns back into words', () => {
  test('2160p and 4K outrank 1080p, which outranks 720p', () => {
    // REGRESSION: the client's label table read `quality === 2 ? '4K'`, a score
    // this function never returns, so every 4K source was labelled SD — the
    // best source in the list advertising itself as the worst. The gap at 2 is
    // deliberate; any change to these numbers must be matched in chat.js.
    expect(streamQuality({ name: 'Film 2160p' })).toBe(5)
    expect(streamQuality({ name: 'Film 4K' })).toBe(5)
    expect(streamQuality({ name: 'Film 1080p' })).toBe(4)
    expect(streamQuality({ name: 'Film 720p' })).toBe(3)
    expect(streamQuality({ name: 'Film 480p' })).toBe(1)
    expect(streamQuality({ name: 'Film' })).toBe(0)
  })

  test('the ordering holds as a whole', () => {
    const scores = ['2160p', '1080p', '720p', '480p'].map(q => streamQuality({ name: q }))
    expect(scores).toEqual([...scores].sort((a, b) => b - a))
  })

  test('reads resolution from any of the fields an add-on may use', () => {
    expect(streamQuality({ title: '1080p' })).toBe(4)
    expect(streamQuality({ description: '720p' })).toBe(3)
    expect(streamQuality({ resolution: '2160p' })).toBe(5)
    expect(streamQuality({ behaviorHints: { videoSize: '4k' } })).toBe(5)
  })

  test('a missing or malformed stream scores zero rather than throwing', () => {
    expect(streamQuality(undefined)).toBe(0)
    expect(streamQuality({})).toBe(0)
  })
})

describe('classifyStream', () => {
  test('a plain HTTPS MP4 is browser-playable', () => {
    const c = classifyStream({ name: 'x', url: 'https://cdn.example/a.mp4' })
    expect(c.sourceKind).toBe('direct')
    expect(c.playability).toBe('browser')
    expect(c.browserReady).toBe(true)
    expect(c.advanced).toBe(false)
  })

  test('an .m3u8 is recognised as HLS', () => {
    expect(classifyStream({ url: 'https://cdn.example/a.m3u8' }).sourceKind).toBe('hls')
    expect(classifyStream({ url: 'https://cdn.example/a.m3u8?token=1' }).sourceKind).toBe('hls')
  })

  test('MKV and HEVC are marked incompatible rather than browser-ready', () => {
    // Handing these to <video> produced a black player on a source the list
    // had just described as playable.
    const mkv = classifyStream({ url: 'https://x.example/a', behaviorHints: { filename: 'r.mkv' } })
    expect(mkv.playability).toBe('incompatible')
    const hevc = classifyStream({ url: 'https://x.example/a.mp4', behaviorHints: { videoCodec: 'HEVC' } })
    expect(hevc.playability).toBe('incompatible')
    expect(hevc.compatibility).toContain('hevc')
  })

  test('notWebReady means resolver-required, never a browser bypass', () => {
    const c = classifyStream({ url: 'https://x.example/a', behaviorHints: { notWebReady: true } })
    expect(c.playability).toBe('notWebReady')
    expect(c.browserReady).toBe(false)
  })

  test('a provider saying the source is unavailable is believed', () => {
    for (const name of ['❌ no active subscription', 'donation needed', 'join the discord']) {
      expect(classifyStream({ name, url: 'https://x.example/a.mp4' }).playability).toBe('unavailable')
    }
  })

  test('magnets and info hashes classify as P2P', () => {
    const hash = 'a'.repeat(40)
    expect(classifyStream({ url: `magnet:?xt=urn:btih:${hash}` }).sourceKind).toBe('p2p')
    expect(classifyStream({ infoHash: hash }).sourceKind).toBe('p2p')
  })

  test('proxy headers make an otherwise-awkward source browser-playable', () => {
    const c = classifyStream({
      url: 'https://x.example/a.mp4',
      behaviorHints: { proxyHeaders: { request: { Referer: 'https://x.example' } } },
    })
    expect(c.playability).toBe('browser')
  })

  test('YouTube and external links are their own kinds', () => {
    expect(classifyStream({ ytId: 'abcdefghijk' }).sourceKind).toBe('youtube')
    const ext = classifyStream({ externalUrl: 'https://site.example/watch' })
    expect(ext.sourceKind).toBe('external')
    expect(ext.advanced).toBe(false)
  })
})

describe('normaliseInfoHash', () => {
  test('accepts 40-char hex and 32-char base32, trimmed', () => {
    expect(normaliseInfoHash('A'.repeat(40))).toBe('A'.repeat(40))
    expect(normaliseInfoHash(`  ${'c'.repeat(40)}  `)).toBe('c'.repeat(40))
    expect(normaliseInfoHash('ABCDEFGHIJKLMNOPQRSTUVWXYZ234567')).toBe('ABCDEFGHIJKLMNOPQRSTUVWXYZ234567')
  })

  test('refuses anything else — it reaches a torrent client', () => {
    expect(normaliseInfoHash('short')).toBeNull()
    expect(normaliseInfoHash('z'.repeat(41))).toBeNull()
    expect(normaliseInfoHash('')).toBeNull()
    expect(normaliseInfoHash(null)).toBeNull()
  })
})

describe('magnetDetails', () => {
  test('pulls the info hash and keeps only real tracker schemes', () => {
    const hash = 'd'.repeat(40)
    const d = magnetDetails(
      `magnet:?xt=urn:btih:${hash}&tr=${encodeURIComponent('udp://t.example:80')}` +
      `&tr=${encodeURIComponent('javascript:alert(1)')}`,
    )
    expect(d.infoHash).toBe(hash)
    expect(d.trackers).toEqual(['udp://t.example:80'])
  })

  test('non-magnets and malformed input return empty details', () => {
    expect(magnetDetails('https://x.example')).toEqual({ infoHash: null, trackers: [] })
    expect(magnetDetails('magnet:?xt=urn:other')).toEqual({ infoHash: null, trackers: [] })
    expect(magnetDetails(null)).toEqual({ infoHash: null, trackers: [] })
  })
})

describe('normaliseStreamUrl — identity for deduplication', () => {
  test('drops the fragment, lowercases the host, sorts the query', () => {
    expect(normaliseStreamUrl('https://A.Example.com/x?b=2&a=1#frag'))
      .toBe('https://a.example.com/x?a=1&b=2')
  })

  test('default ports are removed so the two spellings match', () => {
    expect(normaliseStreamUrl('https://x.example:443/a')).toBe(normaliseStreamUrl('https://x.example/a'))
    expect(normaliseStreamUrl('http://x.example:80/a')).toBe(normaliseStreamUrl('http://x.example/a'))
  })

  test('a non-URL falls back to its trimmed self rather than throwing', () => {
    expect(normaliseStreamUrl('  not a url  ')).toBe('not a url')
    expect(normaliseStreamUrl(null)).toBe('')
  })
})

describe('streamIdentity', () => {
  test('torrents key on hash and file index, case-insensitively', () => {
    const hash = 'E'.repeat(40)
    expect(streamIdentity({ infoHash: hash, fileIdx: 2 })).toBe(`torrent:${'e'.repeat(40)}:2`)
    expect(streamIdentity({ infoHash: hash })).toBe(`torrent:${'e'.repeat(40)}:`)
  })

  test('URLs, YouTube ids and external links each get their own namespace', () => {
    expect(streamIdentity({ url: 'https://x.example/a' })).toBe('url:https://x.example/a')
    expect(streamIdentity({ ytId: 'abcdefghijk' })).toBe('youtube:abcdefghijk')
    expect(streamIdentity({ externalUrl: 'https://s.example/w' })).toBe('external:https://s.example/w')
    expect(streamIdentity({})).toBeNull()
  })

  test('two spellings of one URL share an identity', () => {
    expect(streamIdentity({ url: 'https://X.example:443/a?b=1&a=2#f' }))
      .toBe(streamIdentity({ url: 'https://x.example/a?a=2&b=1' }))
  })
})

describe('mergeStreamSources', () => {
  const withClass = stream => ({ ...stream, ...classifyStream(stream) })

  test('the same source from two add-ons becomes one row naming both', () => {
    const url = 'https://cdn.example/a.mp4'
    const merged = mergeStreamSources([
      withClass({ name: 'A 1080p', url, addon: { key: 'one' } }),
      withClass({ name: 'A 1080p', url, addon: { key: 'two' } }),
    ])
    expect(merged).toHaveLength(1)
    expect(merged[0].providers.map(p => p.key).sort()).toEqual(['one', 'two'])
  })

  test('browser-playable sources sort above advanced ones', () => {
    const merged = mergeStreamSources([
      withClass({ name: 'P2P', infoHash: 'a'.repeat(40), addon: { key: 'x' } }),
      withClass({ name: 'Direct 720p', url: 'https://cdn.example/b.mp4', addon: { key: 'y' } }),
    ])
    expect(merged[0].browserReady).toBe(true)
  })

  test('among equals, the higher resolution leads', () => {
    const merged = mergeStreamSources([
      withClass({ name: 'Film 720p', url: 'https://cdn.example/c.mp4', addon: { key: 'x' } }),
      withClass({ name: 'Film 2160p', url: 'https://cdn.example/d.mp4', addon: { key: 'y' } }),
    ])
    expect(merged[0].quality).toBe(5)
  })

  test('subtitles from every copy are kept, deduplicated by URL', () => {
    const url = 'https://cdn.example/e.mp4'
    const merged = mergeStreamSources([
      withClass({ name: 'E', url, addon: { key: 'one' }, subtitles: [{ url: 'https://s/1.vtt' }] }),
      withClass({ name: 'E', url, addon: { key: 'two' }, subtitles: [{ url: 'https://s/1.vtt' }, { url: 'https://s/2.vtt' }] }),
    ])
    expect(merged[0].subtitles.map(s => s.url)).toEqual(['https://s/1.vtt', 'https://s/2.vtt'])
  })

  test('sources with no identity are kept rather than collapsed together', () => {
    const merged = mergeStreamSources([
      withClass({ name: 'one', addon: { key: 'x' } }),
      withClass({ name: 'two', addon: { key: 'y' } }),
    ])
    expect(merged).toHaveLength(2)
  })
})

describe('normaliseSubtitleVtt', () => {
  test('SRT comma timings become WebVTT dots', () => {
    const out = normaliseSubtitleVtt('1\n00:00:01,000 --> 00:00:02,500\nhello\n')
    expect(out.startsWith('WEBVTT\n\n')).toBe(true)
    expect(out).toContain('00:00:01.000 --> 00:00:02.500')
  })

  test('one-digit hours and minutes are padded', () => {
    // REGRESSION: the old converter assumed two-digit hours and identical
    // start/end widths, so these lines passed through unconverted and the
    // browser's strict parser dropped the cue in silence.
    const out = normaliseSubtitleVtt('1\n1:02:03,4 --> 1:02:05,50\ndeep\n')
    expect(out).toContain('01:02:03.400 --> 01:02:05.500')
  })

  test('cue settings after the end timestamp survive conversion', () => {
    const out = normaliseSubtitleVtt('1\n00:00:01,000 --> 00:00:02,000 line:90% align:start\nx\n')
    expect(out).toContain('00:00:01.000 --> 00:00:02.000 line:90% align:start')
  })

  test('a decorative first VTT document is dropped, the real payload kept', () => {
    // OpenSubtitles PRO prepends an attribution document and then sends the
    // real file with a second WEBVTT header; two headers make browsers reject
    // the whole track.
    const out = normaliseSubtitleVtt(
      'WEBVTT\n\n00:00:00.000 --> 00:00:03.000\nprovided by someone\n\n' +
      'WEBVTT\n\n00:01:00,000 --> 00:01:02,000\nthe real line\n',
    )
    expect(out).toContain('the real line')
    expect(out).not.toContain('provided by someone')
    expect(out.match(/WEBVTT/g)).toHaveLength(1)
  })

  test('a leading byte-order mark is stripped', () => {
    const out = normaliseSubtitleVtt('﻿WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nhi\n')
    expect(out.includes('﻿')).toBe(false)
    expect(out).toContain('hi')
  })

  test('CRLF input is normalised', () => {
    const out = normaliseSubtitleVtt('1\r\n00:00:01,000 --> 00:00:02,000\r\nhi\r\n')
    expect(out).not.toContain('\r')
    expect(out).toContain('00:00:01.000 --> 00:00:02.000')
  })

  test('empty and non-string input still produce a valid document', () => {
    expect(normaliseSubtitleVtt('')).toBe('WEBVTT\n\n\n')
    expect(normaliseSubtitleVtt(null)).toBe('WEBVTT\n\n\n')
  })

  test('a line that is not a timing is left untouched', () => {
    expect(normaliseSubtitleVtt('WEBVTT\n\nNOTE something -->\n')).toContain('NOTE something -->')
  })
})

describe('cleanPlayProxyHeaders', () => {
  test('keeps the allowed request headers from either add-on shape', () => {
    expect(cleanPlayProxyHeaders({ request: { Referer: 'https://a.example' } }))
      .toEqual({ referer: 'https://a.example' })
    expect(cleanPlayProxyHeaders({ 'User-Agent': 'UA/1' })).toEqual({ 'user-agent': 'UA/1' })
  })

  test('drops anything that would let an add-on steer the proxy itself', () => {
    // Host and Range are set by the proxy; connection headers belong to the hop.
    expect(cleanPlayProxyHeaders({ Host: 'evil.example', Range: 'bytes=0-1', Connection: 'close' }))
      .toEqual({})
  })

  test('accepts a JSON string, and refuses malformed input', () => {
    expect(cleanPlayProxyHeaders('{"referer":"https://a.example"}'))
      .toEqual({ referer: 'https://a.example' })
    expect(cleanPlayProxyHeaders('not json')).toEqual({})
    expect(cleanPlayProxyHeaders(null)).toEqual({})
    expect(cleanPlayProxyHeaders(['a'])).toEqual({})
  })

  test('oversized values are capped and the total is bounded', () => {
    const long = cleanPlayProxyHeaders({ referer: 'x'.repeat(5000) })
    expect(long.referer).toHaveLength(2048)
    const many = cleanPlayProxyHeaders({
      referer: 'a'.repeat(2048), origin: 'b'.repeat(2048),
      cookie: 'c'.repeat(2048), authorization: 'd'.repeat(2048),
      'user-agent': 'e'.repeat(2048),
    })
    const total = Object.values(many).reduce((n, v) => n + v.length, 0)
    expect(total).toBeLessThanOrEqual(8192)
  })

  test('non-string values are ignored rather than coerced', () => {
    expect(cleanPlayProxyHeaders({ referer: 42, origin: null })).toEqual({})
  })
})

describe('compactManifest', () => {
  test('keeps the fields Play uses and normalises the rest', () => {
    const m = compactManifest({
      id: 'org.example', name: 'Example', version: '1.0.0',
      types: ['movie', 'series', 42],
      resources: ['catalog', { name: 'stream' }, null],
      catalogs: [{ type: 'movie', id: 'top', name: 'Top' }, { bad: true }],
      behaviorHints: { p2p: true, adult: 'yes' },
    })
    expect(m.id).toBe('org.example')
    expect(m.types).toEqual(['movie', 'series'])
    expect(m.resources).toEqual(['catalog', 'stream'])
    expect(m.catalogs).toHaveLength(1)
    expect(m.behaviorHints.p2p).toBe(true)
    // Only a literal true counts: a truthy string must not become a flag.
    expect(m.behaviorHints.adult).toBe(false)
  })

  test('a manifest missing its required fields is refused', () => {
    expect(() => compactManifest({ id: 'a', name: 'b' })).toThrow(/id, name, and version/)
    expect(() => compactManifest({ id: 'a', name: ' ', version: '1' })).toThrow(/id, name, and version/)
    expect(() => compactManifest(null)).toThrow(/Invalid addon manifest/)
  })

  test('long strings are truncated — the manifest is untrusted input', () => {
    const m = compactManifest({ id: 'x'.repeat(500), name: 'n', version: '1' })
    expect(m.id).toHaveLength(200)
  })
})

describe('addonSupports', () => {
  const addon = (resources, types) => ({ manifest: { resources, types } })

  test('true only when the add-on declares the resource and the type', () => {
    expect(addonSupports(addon(['stream'], ['movie']), 'stream', 'movie')).toBe(true)
    expect(addonSupports(addon(['meta'], ['movie']), 'stream', 'movie')).toBe(false)
    expect(addonSupports(addon(['stream'], ['series']), 'stream', 'movie')).toBe(false)
  })

  test('an empty type list means every type', () => {
    expect(addonSupports(addon(['stream'], []), 'stream', 'anything')).toBe(true)
  })

  test('a malformed add-on is unsupported rather than an exception', () => {
    expect(addonSupports(null, 'stream', 'movie')).toBe(false)
    expect(addonSupports({}, 'stream', 'movie')).toBe(false)
  })
})

describe('normaliseMeta', () => {
  test('an explicit id is kept', () => {
    expect(normaliseMeta({ id: 'tt1', type: 'movie' }).id).toBe('tt1')
  })

  test('falls back through imdb, tmdb and tvdb ids', () => {
    expect(normaliseMeta({ imdb_id: 'tt2' }).id).toBe('tt2')
    expect(normaliseMeta({ tmdb_id: 5 }).id).toBe('tmdb:5')
    expect(normaliseMeta({ tvdb_id: 7 }).id).toBe('tvdb:7')
  })

  test('the fallback type fills in only when one is missing', () => {
    expect(normaliseMeta({ id: 'a' }, 'series').type).toBe('series')
    expect(normaliseMeta({ id: 'a', type: 'movie' }, 'series').type).toBe('movie')
  })

  test('an entry with no usable id is dropped', () => {
    expect(normaliseMeta({ title: 'no id' })).toBeNull()
    expect(normaliseMeta(null)).toBeNull()
  })
})

describe('audioTracksFromProbeJson — what the picker lists', () => {
  const probe = streams => JSON.stringify({ streams })

  test('keeps only audio, and numbers it the way -map 0:a:N counts', () => {
    // FFprobe reports every stream. The index the player sends back selects
    // among AUDIO streams only, so a file whose audio sits after video and
    // before subtitles must still yield 0, 1, 2 — passing the container's own
    // stream index would play the wrong track, or none.
    // The `index` fields are here because real FFprobe output always carries
    // them — the probe asks for `stream=index`. Without them this case passed
    // against an implementation that returned the container index instead.
    const tracks = audioTracksFromProbeJson(probe([
      { index: 0, codec_type: 'video', codec_name: 'h264' },
      { index: 1, codec_type: 'audio', codec_name: 'ac3', tags: { language: 'eng' } },
      { index: 2, codec_type: 'subtitle', codec_name: 'subrip' },
      { index: 3, codec_type: 'audio', codec_name: 'aac', tags: { language: 'ben' } },
    ]))
    expect(tracks.map(track => track.index)).toEqual([0, 1])
    expect(tracks.map(track => track.language)).toEqual(['eng', 'ben'])
  })

  test('carries the tag through untouched, never a language name', () => {
    // The client renders the tag with Intl.DisplayNames. Nothing here should
    // ever spell a language out, so no list has to be maintained and every
    // language a file can carry is supported by default.
    const [track] = audioTracksFromProbeJson(probe([
      { codec_type: 'audio', codec_name: 'aac', channels: 2, tags: { language: 'ben', title: 'Original' }, disposition: { default: 1 } },
    ]))
    expect(track).toEqual({ index: 0, language: 'ben', title: 'Original', codec: 'aac', channels: 2, default: true })
  })

  test('an untagged track is reported as und, not guessed at', () => {
    const [track] = audioTracksFromProbeJson(probe([{ codec_type: 'audio', codec_name: 'aac' }]))
    expect(track.language).toBe('und')
    expect(track.title).toBe('')
    expect(track.channels).toBeNull()
    expect(track.default).toBe(false)
  })

  test('unreadable output offers no selector rather than a wrong one', () => {
    // FFprobe writes nothing when it cannot parse a container. A stream that
    // cannot be probed is still watchable; it simply has no picker.
    expect(audioTracksFromProbeJson('')).toEqual([])
    expect(audioTracksFromProbeJson('not json at all')).toEqual([])
    expect(audioTracksFromProbeJson('{"streams":null}')).toEqual([])
  })

  test('long tags are bounded', () => {
    const [track] = audioTracksFromProbeJson(probe([
      { codec_type: 'audio', codec_name: 'x'.repeat(200), tags: { language: 'y'.repeat(200), title: 'z'.repeat(400) } },
    ]))
    expect(track.language.length).toBe(32)
    expect(track.codec.length).toBe(32)
    expect(track.title.length).toBe(120)
  })
})

describe('cacheableTail', () => {
  const MB = 1024 * 1024

  test('a read that runs to the last byte and fits is cacheable', () => {
    // The real case: a 42-track Matroska file's Cues, fetched by FFmpeg on
    // every open.
    expect(cacheableTail('bytes=1664386193-', 'bytes 1664386193-1670740272/1670740273', 16 * MB))
      .toEqual({ start: 1664386193, end: 1670740272, total: 1670740273 })
  })

  test('the start of the file is not a tail, however it is asked for', () => {
    // bytes=0- is the whole film. Caching it would hold gigabytes.
    expect(cacheableTail('bytes=0-', 'bytes 0-1670740272/1670740273', 16 * MB)).toBeNull()
  })

  test('a closed range, or an answer that stops short of the end, is not a tail', () => {
    expect(cacheableTail('bytes=100-199', 'bytes 100-199/1000', 16 * MB)).toBeNull()
    expect(cacheableTail('bytes=100-', 'bytes 100-500/1000', 16 * MB)).toBeNull()
  })

  test('an answer for a different offset than was asked is not stored under it', () => {
    expect(cacheableTail('bytes=100-', 'bytes 0-999/1000', 16 * MB)).toBeNull()
  })

  test('no range, or no Content-Range, is never cacheable', () => {
    expect(cacheableTail('', 'bytes 0-999/1000', 16 * MB)).toBeNull()
    expect(cacheableTail('bytes=100-', undefined, 16 * MB)).toBeNull()
    expect(cacheableTail('bytes=100-', 'bytes */1000', 16 * MB)).toBeNull()
  })

  test('the size limit is inclusive', () => {
    expect(cacheableTail('bytes=0-', 'bytes 0-99/100', 100)).toEqual({ start: 0, end: 99, total: 100 })
    expect(cacheableTail('bytes=0-', 'bytes 0-100/101', 100)).toBeNull()
  })
})

describe('createTailCache', () => {
  const body = n => Buffer.alloc(n)

  test('returns what was stored', () => {
    const cache = createTailCache()
    cache.set('a', { body: body(3), headers: { x: 1 } })
    expect(cache.get('a').headers).toEqual({ x: 1 })
    expect(cache.get('missing')).toBeNull()
  })

  test('evicts the least recently USED entry, not the oldest stored', () => {
    const cache = createTailCache({ maxBytes: 10 })
    cache.set('a', { body: body(4) })
    cache.set('b', { body: body(4) })
    cache.get('a')
    cache.set('c', { body: body(4) })
    expect(cache.get('a')).not.toBeNull()
    expect(cache.get('b')).toBeNull()
    expect(cache.size).toBe(8)
  })

  test('expires entries, because signed media URLs do', () => {
    let clock = 0
    const cache = createTailCache({ ttlMs: 1000, now: () => clock })
    cache.set('a', { body: body(4) })
    clock = 1001
    expect(cache.get('a')).toBeNull()
    expect(cache.size).toBe(0)
  })

  test('refuses an entry bigger than the whole cache instead of emptying it', () => {
    const cache = createTailCache({ maxBytes: 10 })
    cache.set('a', { body: body(4) })
    cache.set('huge', { body: body(11) })
    expect(cache.get('a')).not.toBeNull()
    expect(cache.get('huge')).toBeNull()
  })

  test('replacing a key does not count its bytes twice', () => {
    const cache = createTailCache({ maxBytes: 10 })
    cache.set('a', { body: body(4) })
    cache.set('a', { body: body(6) })
    expect(cache.size).toBe(6)
  })
})

describe('searchRelevance', () => {
  const q = 'Pirates of the Caribbean'
  test('orders the films the query names above titles that share a word', () => {
    // Cinemeta's real answer to this query, in the order it sent it.
    const titles = [
      'Children of the Corn V: Fields of Terror',
      'Pirates of Silicon Valley',
      'Primates of the Caribbean',
      'Lionfish: New Pirates of the Caribbean',
      'Pirates of the Caribbean: The Curse of the Black Pearl',
      'Pirates of the Caribbean',
    ]
    const ranked = [...titles].sort((a, b) => searchRelevance(q, b) - searchRelevance(q, a))
    expect(ranked).toEqual([
      'Pirates of the Caribbean',
      'Pirates of the Caribbean: The Curse of the Black Pearl',
      'Lionfish: New Pirates of the Caribbean',
      'Pirates of Silicon Valley',
      'Primates of the Caribbean',
      'Children of the Corn V: Fields of Terror',
    ])
  })

  test('"of the" alone is not a match', () => {
    expect(searchRelevance(q, 'Voyage of the Damned')).toBe(0)
  })

  test('ignores case, punctuation and accents', () => {
    expect(searchRelevance('amelie', 'Amélie')).toBe(100)
    expect(searchRelevance('spider man', 'Spider-Man: No Way Home')).toBe(90)
  })

  test('works in any script, and a query of only common words still matches', () => {
    expect(searchRelevance('পথের পাঁচালী', 'পথের পাঁচালী')).toBe(100)
    expect(searchRelevance('the one', 'The One')).toBe(100)
    expect(searchRelevance('of the', 'Out of the Past')).toBe(75)
  })

  test('a word inside another word is not a match', () => {
    // "man" must not match "Batman".
    expect(searchRelevance('man', 'Batman')).toBe(0)
  })
})

describe('ignoresSearch', () => {
  const list = (...ids) => ids.map(id => ({ id }))

  test('the same list as the catalogue gives unsearched means the query was ignored', () => {
    expect(ignoresSearch(list('a', 'b', 'c'), list('a', 'b', 'c', 'd'))).toBe(true)
  })

  test('a different answer is a real search, even if it overlaps', () => {
    expect(ignoresSearch(list('b', 'a'), list('a', 'b'))).toBe(false)
    expect(ignoresSearch(list('a', 'x'), list('a', 'b'))).toBe(false)
  })

  test('an empty answer on either side proves nothing', () => {
    expect(ignoresSearch([], list('a'))).toBe(false)
    expect(ignoresSearch(list('a'), [])).toBe(false)
    expect(ignoresSearch(list('a'), undefined)).toBe(false)
  })
})
