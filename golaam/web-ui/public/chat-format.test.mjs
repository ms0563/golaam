// Tests for the pure parts of the golaam-web client.
//
// The markdown renderer and highlighter are hand-rolled because this server
// ships zero dependencies by design. That is only a safe trade while the
// escaping rules hold — escapeHtml runs before highlighting, never after, and
// renderInline refuses any href that is not http(s) or mailto. Those two are
// the reason this file exists; everything else here is ordinary coverage.
//
// Several cases are regression guards naming the defect they catch. Each is a
// bug that actually shipped.

import { describe, expect, test } from 'bun:test'
import {
  addonCatalogueLabel,
  bucketValue,
  bytesFmt,
  directAudioLanguages,
  escapeHtml,
  formatTokens,
  formatUsd,
  highlightCode,
  playerPreferenceKey,
  playerProgressKey,
  playerSubtitleKey,
  renderInline,
  renderMarkdown,
  renderStateLabel,
  runtimeMinutes,
  secondsLabel,
  severity,
  sourceOptionLabel,
  sourceReliabilityKey,
  streamProviders,
  streamProxyHeaders,
  subtitleOptionLabel,
  summarizeToolInput,
  voiceLabel,
  wrongLength,
  chatAgeLabel,
  chatFolderLabel,
} from './chat-format.mjs'

describe('backslash escapes', () => {
  // ChatGPT Web answers arrive through an HTML-to-Markdown converter that
  // escapes punctuation; a path rendered as web-ui\\list-research.mjs.
  test('an escaped character renders as itself', () => {
    expect(renderMarkdown('web-ui\\\\list-research.mjs')).toContain('web-ui\\list-research.mjs')
    expect(renderMarkdown('web-ui\\\\list-research.mjs')).not.toContain('\\\\')
    expect(renderInline('child\\_process')).toBe('child_process')
  })

  test('an escaped asterisk is not emphasis, and code keeps its backslashes', () => {
    expect(renderInline('\\*not emphasis\\*')).toBe('*not emphasis*')
    expect(renderInline('`a\\_b`')).toBe('<code>a\\_b</code>')
  })
})

describe('escapeHtml', () => {
  test('neutralises every character that could open a tag or attribute', () => {
    expect(escapeHtml('<script>')).toBe('&lt;script&gt;')
    expect(escapeHtml('a & b')).toBe('a &amp; b')
    expect(escapeHtml(`"quoted" 'single'`)).toBe('&quot;quoted&quot; &#039;single&#039;')
  })

  test('ampersands are escaped first, so nothing is double-decoded', () => {
    // If & were escaped last, `&lt;` would already contain an & and become
    // `&amp;lt;` — the classic ordering bug in a hand-rolled escaper.
    expect(escapeHtml('<')).toBe('&lt;')
    expect(escapeHtml('&lt;')).toBe('&amp;lt;')
  })

  test('non-strings are coerced rather than thrown at', () => {
    expect(escapeHtml(42)).toBe('42')
    expect(escapeHtml(null)).toBe('null')
  })
})

describe('renderInline — the XSS boundary', () => {
  test('only http(s) and mailto become links', () => {
    expect(renderInline('[ok](https://e.example)')).toContain('href="https://e.example"')
    expect(renderInline('[ok](http://e.example)')).toContain('href="http://e.example"')
    expect(renderInline('[mail](mailto:a@e.example)')).toContain('href="mailto:a@e.example"')
  })

  test('a javascript: or data: href is left as plain text, never a link', () => {
    // REGRESSION GUARD: a model-authored javascript: URL would be a live XSS
    // vector the moment someone clicked it.
    for (const href of ['javascript:alert(1)', 'JaVaScRiPt:alert(1)', 'data:text/html,<b>', 'vbscript:x', '/relative']) {
      const out = renderInline(`[click](${href})`)
      expect(out).not.toContain('<a ')
      expect(out).toBe(`[click](${href})`)
    }
  })

  test('links carry noopener noreferrer', () => {
    expect(renderInline('[x](https://e.example)')).toContain('rel="noopener noreferrer"')
  })

  test('angle-bracket destinations work for web links, and never admit a script', () => {
    expect(renderInline(escapeHtml('[docs](<https://e.example/a b>)'))).toContain('href="https://e.example/a%20b"')
    const out = renderInline(escapeHtml('[x](<javascript:alert(1)>)'))
    expect(out).not.toContain('<a ')
    expect(out).not.toContain('<code>')
  })
})

describe('links to files on this machine', () => {
  // REGRESSION GUARD: a picture's "Saved to" link from ChatGPT showed as raw
  // Markdown with a backslash missing —
  // [C:\Users\me.golaam\…](<C:/Users/me/.golaam/…>). A page cannot open a local
  // file, so the path is shown, taken from the destination where it is intact.
  test('a drive path shows as the path', () => {
    const src = escapeHtml('[C:\\Users\\me\\.golaam\\pictures\\a.jpg](<C:/Users/me/.golaam/pictures/a.jpg>)')
    expect(renderInline(src)).toBe('<code>C:\\Users\\me\\.golaam\\pictures\\a.jpg</code>')
    expect(renderInline(escapeHtml('[a.jpg](file:///C:/Users/me/a.jpg)'))).toBe('<code>C:\\Users\\me\\a.jpg</code>')
  })

  test('a Mac or Linux path shows as the path when the label names the same file', () => {
    const src = escapeHtml('[/Users/me/.golaam/pictures/a.jpg](</Users/me/.golaam/pictures/a.jpg>)')
    expect(renderInline(src)).toBe('<code>/Users/me/.golaam/pictures/a.jpg</code>')
  })

  // Film R (2026-11-27): Golaam answered "your four pictures here" with ![…](C:/…/locket.jpg) and the
  // chat drew "!" and a path. A picture on this computer is drawn; the page asks Golaam's server for it
  // (only from Golaam's folders), so the markup carries the path, never an address of its own.
  test('a picture on this computer is drawn where it is written, Windows or Mac', () => {
    expect(renderInline(escapeHtml('![পোর্ট্রেট](C:/Users/me/.golaam-next/studio/work/ballery/locket.jpg)')))
      .toBe('<img class="md-picture" data-path="C:\\Users\\me\\.golaam-next\\studio\\work\\ballery\\locket.jpg" alt="পোর্ট্রেট">')
    expect(renderInline(escapeHtml('![](C:\\Users\\me\\.golaam-next\\studio\\work\\b\\x.png)')))
      .toBe('<img class="md-picture" data-path="C:\\Users\\me\\.golaam-next\\studio\\work\\b\\x.png" alt="">')
    expect(renderInline(escapeHtml('![a & b](</Users/me/.golaam-next/studio/work/My shop/a.webp>)')))
      .toBe('<img class="md-picture" data-path="/Users/me/.golaam-next/studio/work/My shop/a.webp" alt="a &amp; b">')
  })

  test('a picture on the web is never loaded: its words link to it; anything else stays as written', () => {
    expect(renderInline(escapeHtml('![a dial](https://example.com/d.png)')))
      .toBe('<a href="https://example.com/d.png" target="_blank" rel="noopener noreferrer">a dial</a>')
    expect(renderInline(escapeHtml('![x](C:/notes/readme.txt)'))).toBe('!<code>C:\\notes\\readme.txt</code>')
    expect(renderInline(escapeHtml('![x](javascript:alert(1))'))).not.toContain('<img')
  })

  test('bold, italic and strikethrough', () => {
    expect(renderInline('**b**')).toBe('<strong>b</strong>')
    expect(renderInline('*i*')).toBe('<em>i</em>')
    expect(renderInline('~~s~~')).toBe('<del>s</del>')
  })

  test('multiplication is not emphasis', () => {
    // REGRESSION GUARD: a looser italic pattern turned "2 * 3 * 4" into
    // "2 <em> 3 </em> 4". Multiplication appears in chat far more often than
    // emphasis-with-spaces, so the asterisks must hug their content.
    expect(renderInline('2 * 3 * 4')).toBe('2 * 3 * 4')
    expect(renderInline('a * b')).toBe('a * b')
  })

  test('code spans are extracted first, so markup inside them is inert', () => {
    expect(renderInline('`a **b** c`')).toBe('<code>a **b** c</code>')
    expect(renderInline('`snake_case_name`')).toBe('<code>snake_case_name</code>')
  })

  test('text that looks like an internal placeholder is left alone', () => {
    // The parser swaps code spans out for sentinels while it works. A user
    // writing that token must not have it eaten or resolved to undefined.
    const out = renderInline('the value SPAN0 was returned')
    expect(out).toBe('the value SPAN0 was returned')
    expect(out).not.toContain('undefined')
  })
})

describe('renderMarkdown — blocks', () => {
  test('headings are capped at h4 so they cannot outrank the page', () => {
    expect(renderMarkdown('# One')).toBe('<h3>One</h3>')
    expect(renderMarkdown('## Two')).toBe('<h4>Two</h4>')
    expect(renderMarkdown('#### Four')).toBe('<h4>Four</h4>')
  })

  test('unordered and ordered lists, and a switch between them', () => {
    expect(renderMarkdown('- a\n- b')).toBe('<ul><li>a</li><li>b</li></ul>')
    expect(renderMarkdown('1. a\n2. b')).toBe('<ol><li>a</li><li>b</li></ol>')
    const mixed = renderMarkdown('- a\n1. b')
    expect(mixed).toBe('<ul><li>a</li></ul><ol><li>b</li></ol>')
  })

  test('blockquotes match the escaped form of the marker', () => {
    // REGRESSION GUARD: escapeHtml has already run by this point, so a rule
    // matching a literal '>' would silently never fire.
    expect(renderMarkdown('> quoted')).toBe('<blockquote>quoted</blockquote>')
  })

  test('horizontal rules', () => {
    expect(renderMarkdown('---')).toBe('<hr>')
    expect(renderMarkdown('***')).toBe('<hr>')
  })

  test('paragraphs join their lines with breaks', () => {
    expect(renderMarkdown('one\ntwo')).toBe('<p>one<br>two</p>')
  })

  test('raw HTML in the source is escaped, never rendered', () => {
    const out = renderMarkdown('<script>alert(1)</script>')
    expect(out).not.toContain('<script>')
    expect(out).toContain('&lt;script&gt;')
  })

  test('an img onerror payload cannot survive as markup', () => {
    const out = renderMarkdown('<img src=x onerror=alert(1)>')
    expect(out).not.toContain('<img')
    expect(out).toContain('&lt;img')
  })
})

describe('renderMarkdown — fenced code', () => {
  test('a fence becomes a code block carrying its language', () => {
    const out = renderMarkdown('```js\nconst a = 1;\n```')
    expect(out).toContain('class="lang-js"')
    expect(out).toContain('code-block')
    expect(out).toContain('code-copy')
  })

  test('one header: the language (or "code"), a wrap switch and Copy (board 15)', () => {
    const out = renderMarkdown('```ts\nconst a = 1;\n```')
    expect(out).toMatch(/<div class="code-head"><span class="code-lang">ts<\/span><button class="code-wrap"[^>]*aria-pressed="false"/)
    expect(out).toContain('<button class="code-copy" type="button" title="Copy">Copy</button></div><pre>')
    expect(renderMarkdown('```\nplain\n```')).toContain('<span class="code-lang">code</span>')
  })

  test('code inside a fence is escaped, not interpreted', () => {
    // Highlighting runs AFTER escaping and only inserts spans around already
    // escaped text, so it cannot reintroduce markup. Reversing that order
    // would hand the highlighter raw source.
    const out = renderMarkdown('```\n<script>alert(1)</script>\n```')
    expect(out).not.toContain('<script>')
    expect(out).toContain('&lt;script&gt;')
  })

  test('markdown inside a fence stays literal', () => {
    const out = renderMarkdown('```\n# not a heading\n- not a list\n```')
    expect(out).not.toContain('<h3>')
    expect(out).not.toContain('<ul>')
    expect(out).toContain('# not a heading')
  })

  test('a fence placeholder is restored even with no surrounding spaces', () => {
    // REGRESSION GUARD: the block loop pushes the trimmed placeholder as its
    // own element, so a space-anchored pattern left "FENCE0" visible on screen.
    const out = renderMarkdown('text\n\n```js\nx\n```\n\nmore')
    expect(out).not.toMatch(/FENCE\d/)
    expect(out).not.toContain('undefined')
  })

  test('text that looks like a fence placeholder is not resolved', () => {
    const out = renderMarkdown('put a FENCE0 around it')
    expect(out).toBe('<p>put a FENCE0 around it</p>')
    expect(out).not.toContain('undefined')
  })
})

describe('renderMarkdown — tables', () => {
  test('a header plus separator becomes a table', () => {
    const out = renderMarkdown('| a | b |\n|---|---|\n| 1 | 2 |')
    expect(out).toContain('<table>')
    expect(out).toContain('<th>a</th>')
    expect(out).toContain('<td>1</td>')
    expect(out).toContain('table-wrap')
  })

  test('a pipe without a separator row is just a sentence', () => {
    // This is what distinguishes a real table from prose containing a pipe.
    const out = renderMarkdown('costs | benefits are different')
    expect(out).not.toContain('<table>')
    expect(out).toContain('<p>')
  })

  test('colons in the separator set column alignment', () => {
    const out = renderMarkdown('| l | c | r |\n|:--|:-:|--:|\n| 1 | 2 | 3 |')
    expect(out).toContain('text-align:left')
    expect(out).toContain('text-align:center')
    expect(out).toContain('text-align:right')
  })

  test('a ragged row is padded to the header width', () => {
    const out = renderMarkdown('| a | b | c |\n|---|---|---|\n| 1 |')
    expect((out.match(/<td/g) || []).length).toBe(3)
  })
})

describe('highlightCode', () => {
  test('keywords, numbers, strings and comments each get their own span', () => {
    const out = highlightCode(escapeHtml('const x = 42; // note'))
    expect(out).toContain('tok-key')
    expect(out).toContain('tok-num')
    expect(out).toContain('tok-com')
  })

  test('its own span markup is never re-scanned', () => {
    // REGRESSION GUARD: writing spans inline meant later rules matched inside
    // the attributes the earlier ones emitted, producing visible
    // `class="tok-num">42` in real output. Every rule must hold its result.
    const out = highlightCode(escapeHtml('const n = 42; foo(n);'))
    expect(out).not.toMatch(/class="tok-\w+"&gt;/)
    expect(out).not.toContain('<span class="tok-key">class</span>')
  })

  test('highlighting adds no unescaped angle brackets of its own', () => {
    const escaped = escapeHtml('if (a < b) { return "x"; }')
    const out = highlightCode(escaped)
    // Only the spans this function inserts may contain raw < or >.
    expect(out.replace(/<\/?span[^>]*>/g, '')).not.toMatch(/[<>]/)
  })

  test('an empty string is returned unchanged', () => {
    expect(highlightCode('')).toBe('')
  })

  test('a lone apostrophe stays one character: its entity is never cut by the number rule (film, 2026-11-13)', () => {
    // escapeHtml turns ' into &#039;; with no closing quote it is not a string,
    // and the number rule wrapped its "039", so the page showed "&#039;".
    expect(renderMarkdown("```\nLandlord's\n```")).toContain('Landlord&#039;s')
    expect(highlightCode(escapeHtml("don't add 2 & 3 < 4"))).toBe("don&#039;t add <span class=\"tok-num\">2</span> &amp; <span class=\"tok-num\">3</span> &lt; <span class=\"tok-num\">4</span>")
  })
})

describe('formatting helpers', () => {
  test('bytesFmt switches units at the right thresholds', () => {
    expect(bytesFmt(512)).toBe('512 B')
    expect(bytesFmt(2048)).toBe('2.0 KB')
    expect(bytesFmt(5 * 1024 * 1024)).toBe('5.0 MB')
  })

  test('formatUsd shows four places below a cent', () => {
    // A short session really does cost fractions of a cent, and rounding every
    // one to "$0.00" reads as nothing having been counted.
    expect(formatUsd(0.0001)).toBe('$0.0001')
    expect(formatUsd(0.5)).toBe('$0.50')
    expect(formatUsd(12.345)).toBe('$12.35')
    expect(formatUsd(0)).toBe('$0.00')
    expect(formatUsd(NaN)).toBe('$0.00')
    expect(formatUsd('nope')).toBe('$0.00')
  })

  test('formatTokens abbreviates at thousand and million', () => {
    expect(formatTokens(0)).toBe('0')
    expect(formatTokens(999)).toBe('999')
    expect(formatTokens(1500)).toBe('1.5k')
    expect(formatTokens(2_500_000)).toBe('2.50M')
  })

  test('severity is a band, not a colour decision', () => {
    expect(severity(90)).toBe('hot')
    expect(severity(70)).toBe('warn')
    expect(severity(10)).toBe('')
    expect(severity('x')).toBe('')
  })

  test('bucketValue renders each shape a provider may report', () => {
    expect(bucketValue({ unit: 'usd', used: 1.5, limit: 10 })).toBe('$1.50 / $10.00')
    expect(bucketValue({ unit: 'usd', used: 0.5 })).toBe('$0.50')
    expect(bucketValue({ unit: 'tokens', used: 100, limit: 200 })).toBe('100 / 200')
    expect(bucketValue({ percent: 42 })).toBe('42%')
    expect(bucketValue({})).toBe('—')
  })

  test('renderStateLabel maps job state to one word', () => {
    expect(renderStateLabel({ state: 'done' })).toBe('ready')
    expect(renderStateLabel({ state: 'failed' })).toBe('failed')
    expect(renderStateLabel({ state: 'running' })).toBe('rendering')
  })

  test('secondsLabel rolls over to hours and refuses nonsense', () => {
    expect(secondsLabel(0)).toBe('0:00')
    expect(secondsLabel(61)).toBe('1:01')
    expect(secondsLabel(3661)).toBe('1:01:01')
    expect(secondsLabel(-5)).toBe('0:00')
    expect(secondsLabel(NaN)).toBe('0:00')
    expect(secondsLabel(Infinity)).toBe('0:00')
  })

  test('summarizeToolInput names the argument that matters per tool', () => {
    expect(summarizeToolInput('Bash', { command: 'ls -l' })).toBe('ls -l')
    expect(summarizeToolInput('Read', { file_path: '/a/b' })).toBe('/a/b')
    expect(summarizeToolInput('Grep', { pattern: 'x' })).toBe('x')
    expect(summarizeToolInput('Unknown', { a: 1 })).toBe('{"a":1}')
    expect(summarizeToolInput('Bash', null)).toBe('')
  })

  test('voiceLabel distinguishes the two generations of the same voice', () => {
    // Four US voices ship in both generations; without this the list holds two
    // identical-looking rows and no way to tell them apart.
    const multi = voiceLabel({
      name: 'en-US-AvaMultilingualNeural', gender: 'Female',
      personalities: ['Warm', 'Confident'], generation: 'multilingual',
    })
    expect(multi).toContain('Ava')
    expect(multi).toContain('newer, more natural')
    expect(voiceLabel({ name: 'en-GB-SoniaNeural' })).toBe('Sonia')
  })
})

describe('Play labels and keys', () => {
  const addon = (key, name) => ({ key, manifest: { name } })

  test('a 4K source is labelled 4K, not SD', () => {
    // REGRESSION GUARD: streamQuality() in server.js scores 5 for 2160p and
    // never returns 2, but this label table read `=== 2 ? '4K'` — a dead
    // branch — so every 4K source fell through to SD. The best source in the
    // list advertised itself as the worst.
    expect(sourceOptionLabel({ name: 'F', quality: 5, addon: addon('k', 'A') })).toContain('4K')
    expect(sourceOptionLabel({ name: 'F', quality: 4, addon: addon('k', 'A') })).toContain('1080p')
    expect(sourceOptionLabel({ name: 'F', quality: 3, addon: addon('k', 'A') })).toContain('720p')
    expect(sourceOptionLabel({ name: 'F', quality: 1, addon: addon('k', 'A') })).toContain('SD')
  })

  test('an unknown quality adds no label at all', () => {
    const out = sourceOptionLabel({ name: 'F', quality: 0, addon: addon('k', 'A') })
    expect(out).not.toContain('SD')
    expect(out).toContain('[Direct] F')
  })

  test('playability wins over transport when a source cannot play', () => {
    // "Resolver" is more useful to read than the transport behind something
    // that cannot play here at all.
    expect(sourceOptionLabel({ playability: 'notWebReady', sourceKind: 'hls', addon: addon('k') })).toContain('[Resolver]')
    expect(sourceOptionLabel({ playability: 'p2p', addon: addon('k') })).toContain('[P2P]')
    expect(sourceOptionLabel({ playability: 'incompatible', addon: addon('k') })).toContain('[Incompatible]')
    expect(sourceOptionLabel({ sourceKind: 'hls', addon: addon('k') })).toContain('[HLS]')
  })

  test('hidden providers are dropped from the label', () => {
    const stream = { name: 'F', providers: [addon('one', 'One'), addon('two', 'Two')] }
    expect(sourceOptionLabel(stream, new Set())).toContain('One, Two')
    expect(sourceOptionLabel(stream, new Set(['one']))).toContain('Two')
    expect(sourceOptionLabel(stream, new Set(['one']))).not.toContain('One')
  })

  test('streamProviders prefers the merged list and drops keyless entries', () => {
    expect(streamProviders({ providers: [addon('a'), null], addon: addon('b') }).map(p => p.key)).toEqual(['a'])
    expect(streamProviders({ addon: addon('b') }).map(p => p.key)).toEqual(['b'])
    expect(streamProviders({})).toEqual([])
  })

  test('subtitleOptionLabel names the language, the add-on and the release', () => {
    expect(subtitleOptionLabel({ lang: 'en', id: 'x|Release.Name', addon: { manifest: { name: 'OS' } } }))
      .toBe('en · OS · Release.Name')
    expect(subtitleOptionLabel({})).toBe('Unknown')
  })

  test('streamProxyHeaders reads either add-on shape and caps values', () => {
    expect(streamProxyHeaders({ behaviorHints: { proxyHeaders: { request: { Referer: 'https://a' } } } }))
      .toEqual({ Referer: 'https://a' })
    expect(streamProxyHeaders({ headers: { 'User-Agent': 'UA' } })).toEqual({ 'User-Agent': 'UA' })
    expect(streamProxyHeaders({})).toEqual({})
    expect(streamProxyHeaders({ headers: { a: 'x'.repeat(5000) } }).a).toHaveLength(2048)
    expect(streamProxyHeaders({ headers: { a: 42 } })).toEqual({})
  })

  test('sourceReliabilityKey falls through to something stable', () => {
    expect(sourceReliabilityKey({ url: 'https://a' })).toBe('https://a')
    expect(sourceReliabilityKey({ infoHash: 'abc' })).toBe('abc')
    expect(sourceReliabilityKey({ name: 'only a name' })).toBe('only a name')
    expect(sourceReliabilityKey({})).toBe('unknown')
  })

  test('sourceReliabilityKey knows a source again when its URL is signed afresh', () => {
    const first = sourceReliabilityKey({ url: 'https://cdn.example/v/abc.mkv?file=42&psig=AAA111&expires=1790000000' })
    const again = sourceReliabilityKey({ url: 'https://cdn.example/v/abc.mkv?file=42&psig=BBB222&expires=1790003600' })
    expect(again).toBe(first)
    expect(first).toBe('https://cdn.example/v/abc.mkv?file=42')
    // A different file stays a different source.
    expect(sourceReliabilityKey({ url: 'https://cdn.example/v/abc.mkv?file=43&psig=AAA111' })).not.toBe(first)
    // The usual signed-URL schemes: Amazon, nginx secure_link, Akamai.
    expect(sourceReliabilityKey({ url: 'https://s3.example/a.mp4?X-Amz-Signature=1&X-Amz-Date=2&X-Amz-Expires=3' })).toBe('https://s3.example/a.mp4')
    expect(sourceReliabilityKey({ url: 'https://n.example/a.mp4?md5=x&expires=9' })).toBe('https://n.example/a.mp4')
    expect(sourceReliabilityKey({ url: 'https://k.example/a.m3u8?hdnts=exp=1~hmac=2' })).toBe('https://k.example/a.m3u8')
  })

  test('sourceReliabilityKey leaves a URL with nothing volatile exactly as it was', () => {
    // So what Play already remembers about such sources is kept.
    for (const url of ['https://a', 'https://a.example/v.mp4?id=7&q=1080', 'https://a.example/p%20q.mp4?x=1'])
      expect(sourceReliabilityKey({ url })).toBe(url)
    expect(sourceReliabilityKey({ url: 'not a url ?psig=1' })).toBe('not a url ?psig=1')
  })

  test('progress keys separate episodes, so resume cannot bleed between them', () => {
    const a = playerProgressKey({ type: 'series', id: 'tt1', episode: 1 })
    const b = playerProgressKey({ type: 'series', id: 'tt1', episode: 2 })
    expect(a).not.toBe(b)
    expect(playerProgressKey({ type: 'movie', id: 'tt1' })).toBe('golaam-play-progress:movie:tt1:default')
    expect(playerProgressKey({})).toBeNull()
  })

  test('subtitle and preference keys are per title and distinct from each other', () => {
    const ctx = { type: 'movie', id: 'tt1' }
    expect(playerSubtitleKey(ctx)).toBe('golaam-play-subtitles:movie:tt1')
    expect(playerPreferenceKey(ctx)).toBe('golaam-play-preferences:movie:tt1')
    expect(playerSubtitleKey(ctx)).not.toBe(playerPreferenceKey(ctx))
    expect(playerSubtitleKey({})).toBeNull()
    expect(playerPreferenceKey(null)).toBeNull()
  })

  test('directAudioLanguages merges every field shape and deduplicates', () => {
    expect(directAudioLanguages({ audioTracks: ['en', { language: 'jpn' }] })).toEqual(['en', 'jpn'])
    expect(directAudioLanguages({ languages: ['de'], audioLanguages: [{ lang: 'de' }] })).toEqual(['de'])
    expect(directAudioLanguages({})).toEqual([])
  })

  test('addonCatalogueLabel falls back to type and id', () => {
    expect(addonCatalogueLabel({ name: 'Top' })).toBe('Top')
    expect(addonCatalogueLabel({ type: 'movie', id: 'top' })).toBe('movie: top')
  })
})

describe('past-chat row labels', () => {
  // `now` is passed in every case: a formatter that reads the clock itself
  // makes a test that fails at midnight and passes on a rerun.
  const NOW = Date.UTC(2026, 8, 17, 12, 0, 0)

  test('recent chats read as an age, not a timestamp', () => {
    expect(chatAgeLabel(NOW - 30_000, NOW)).toBe('just now')
    expect(chatAgeLabel(NOW - 5 * 60_000, NOW)).toBe('5m ago')
    expect(chatAgeLabel(NOW - 3 * 3600_000, NOW)).toBe('3h ago')
    expect(chatAgeLabel(NOW - 2 * 86_400_000, NOW)).toBe('2d ago')
  })

  test('past a week it becomes a date, because "23d ago" locates nothing', () => {
    expect(chatAgeLabel(NOW - 30 * 86_400_000, NOW)).toMatch(/[A-Za-z]{3}\s\d{1,2}/)
  })

  test('a clock behind the file mtime does not print a negative age', () => {
    // Real on Windows, where a transcript written a moment ago can carry an
    // mtime a few ms ahead of Date.now().
    expect(chatAgeLabel(NOW + 5_000, NOW)).toBe('just now')
  })

  test('a missing or nonsense timestamp renders nothing at all', () => {
    expect(chatAgeLabel(undefined, NOW)).toBe('')
    expect(chatAgeLabel(0, NOW)).toBe('')
    expect(chatAgeLabel(Number.NaN, NOW)).toBe('')
  })

  test('the folder is its last segment, on either separator', () => {
    // Every path in the list shares a long prefix, so the full cwd tells two
    // rows apart no better than nothing does -- and does not fit in 380px.
    expect(chatFolderLabel('C:\\Softwares\\Projects\\Golaam-Code')).toBe('Golaam-Code')
    expect(chatFolderLabel('/home/sam/projects/golaam')).toBe('golaam')
    expect(chatFolderLabel('/trailing/slash/')).toBe('slash')
    expect(chatFolderLabel('')).toBe('')
    expect(chatFolderLabel(null)).toBe('')
  })
})

describe('runtimeMinutes', () => {
  test('reads the forms metadata add-ons send', () => {
    expect(runtimeMinutes('143 min')).toBe(143)
    expect(runtimeMinutes('2h 23m')).toBe(143)
    expect(runtimeMinutes('2h')).toBe(120)
    expect(runtimeMinutes('1.5h')).toBe(90)
    expect(runtimeMinutes('95')).toBe(95)
  })

  test('no number, no runtime', () => {
    for (const value of [undefined, null, '', 'N/A', '0 min']) expect(runtimeMinutes(value)).toBeNull()
  })
})

describe('wrongLength', () => {
  test('the real case: a 9h26m file sold as a 2h23m film', () => {
    expect(wrongLength(33983.58, 143)).toBe(true)
  })

  test('a trailer or a sample is wrong too', () => {
    expect(wrongLength(150, 143)).toBe(true)
  })

  test("a cut of the same film is not: extended editions and director's cuts", () => {
    expect(wrongLength(154 * 60, 137)).toBe(false)
    expect(wrongLength(201 * 60, 178)).toBe(false)
    expect(wrongLength(143 * 60, 143)).toBe(false)
  })

  test('a short film is not flagged over rounding', () => {
    // 8 minutes against a listed 20: under half, but only 12 minutes off.
    expect(wrongLength(8 * 60, 20)).toBe(false)
  })

  test('nothing to compare, nothing flagged', () => {
    expect(wrongLength(Infinity, 143)).toBe(false)
    expect(wrongLength(NaN, 143)).toBe(false)
    expect(wrongLength(33983, null)).toBe(false)
  })
})

describe('the line under an answer (board "Several keys, compared", B1)', () => {
  test('the model; "· fallback"; "· work key" when not the first key answered; a key with no name stays "key 2"', async () => {
    const { answerModelLine } = await import('./chat-format.mjs')
    expect(answerModelLine({ model: 'nvidia/nemotron' })).toBe('nvidia/nemotron')
    expect(answerModelLine({ model: 'g1', backup: true })).toBe('g1 · fallback')
    expect(answerModelLine({ model: 'nvidia/nemotron', key: 'work' })).toBe('nvidia/nemotron · work key')
    expect(answerModelLine({ model: 'nvidia/nemotron', key: 'key 2' })).toBe('nvidia/nemotron · key 2')
    expect(answerModelLine({})).toBe(undefined)
  })
})

// Golaam's own reports write their first lines in underscores ("_Literature review · …_");
// shown with the underscores until 2026-10-15. A word with one inside stays as it is.
describe('italic with underscores', () => {
  test('_words_ in italic; snake_case and a_b_c left alone', () => {
    expect(renderInline(escapeHtml('_Paper draft · 2 sections_ and snake_case_name, a_b_c'))).toBe('<em>Paper draft · 2 sections</em> and snake_case_name, a_b_c');
    expect(renderMarkdown('_A draft: check it._')).toBe('<p><em>A draft: check it.</em></p>');
  });
});
