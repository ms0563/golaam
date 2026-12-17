import { describe, expect, test } from 'bun:test'
import { articleText, readPage, type FetchLike } from './readPage.ts'

// Board "Research, renovated", E (R3a): a page read the way Reach lists for its site, Golaam's own
// fetch first for an ordinary page, the outside reader only when that fails.

const ARTICLE = `<!doctype html><html><head><title>Battery ageing</title><script>var x = 1</script></head><body>
<header><nav><a href="/">Home</a> <a href="/news">News</a> Subscribe now</nav></header>
<main><article><h1>How batteries wear out</h1>
<p>${'Lithium-ion cells lose capacity as the SEI layer grows and traps lithium. '.repeat(12)}</p>
<h2>Heat</h2><p>Higher temperature speeds every side reaction.</p>
<ul><li>Keep between 20% and 80%</li><li>Avoid heat</li></ul></article></main>
<aside>Related: 10 phone tips</aside><footer>© 2026 Example News · Cookie settings</footer></body></html>`

const html = (body: string, type = 'text/html; charset=utf-8') => async () => new Response(body, { status: 200, headers: { 'content-type': type } })
const route = (channel: string, backends: string[]) => async () => ({ channel, backends })

describe('the article, not the page around it', () => {
  test('the text of the article, with its headings and list; menus, footers and scripts left out', () => {
    const text = articleText(ARTICLE)
    expect(text).toContain('# How batteries wear out')
    expect(text).toContain('## Heat')
    expect(text).toMatch(/-\s+Keep between 20% and 80%/)
    expect(text).not.toContain('Subscribe now')
    expect(text).not.toContain('Cookie settings')
    expect(text).not.toContain('Related: 10 phone tips')
    expect(text).not.toContain('var x')
  })
})

describe('measured on real pages, then fixed (board "Research, renovated", R3a)', () => {
  test('a page with no article: the block holding its paragraphs, not the menus around it; no picture markup', () => {
    const blog = `<html><body><div class="top"><a href="/">My Weblog</a> <a href="/n">Newsletter</a> Sponsored by: Something</div>
<div class="content"><img src="/x.png" alt="A chart"><h2>One-shot tools</h2>${'<p>Writing small tools with one prompt works well when the tool is small. </p>'.repeat(10)}</div>
<div class="side"><p>Archive</p></div></body></html>`
    const text = articleText(blog)
    expect(text).toContain('## One-shot tools')
    expect(text).toContain('Writing small tools')
    expect(text).not.toContain('Newsletter')
    expect(text).not.toContain('![')
  })
  test('a list of links inside the main part (languages, related pages) is not read; a link is its words, not its address', () => {
    const wiki = `<html><body><main><div class="langs"><ul>${'<li><a href="https://xx.example.org/wiki/Battery">Some language</a></li>'.repeat(40)}</ul></div>
<h1>Lithium-ion battery</h1><p>${'A lithium-ion battery is a <a href="/wiki/Rechargeable_battery">rechargeable battery</a> that moves lithium ions. '.repeat(8)}</p></main></body></html>`
    const text = articleText(wiki)
    expect(text.startsWith('# Lithium-ion battery')).toBe(true)
    expect(text).not.toContain('Some language')
    expect(text).toContain('is a rechargeable battery that moves')
    expect(text).not.toContain('](')
  })
  test('a robot check worded another way is not a page', async () => {
    const captcha = 'Title: reuters.com\nWarning: This page maybe requiring CAPTCHA, please make sure you are authorized to access this page.'
    const page = await readPage('https://example.org/news', { route: route('web', ['webfetch', 'jina']), fetchImpl: (async () => new Response('', { status: 401 })), reach: async () => ({ ok: true as const, backend: 'jina', content: captcha }) })
    expect(page.ok).toBe(false)
  })
  test("a page that is not there is not read as the page: the outside reader's error page says why", async () => {
    const missing = 'Title: 404: Page not found\n\nWarning: Target URL returned error 404: Not Found\n\nMarkdown Content:\n' + 'Menu and links. '.repeat(60)
    const page = await readPage('https://example.org/gone', { route: route('web', ['webfetch', 'jina']), fetchImpl: (async () => new Response('', { status: 404 })), reach: async () => ({ ok: true as const, backend: 'jina', content: missing }) })
    expect(page).toEqual({ ok: false, error: 'The page answered 404 (Not Found).' })
  })
  test("a site's own facts (a repository, a discussion) are kept, and its text is still read after them", async () => {
    const facts = JSON.stringify({ repo: 'stanford-oval/storm', description: 'A knowledge curation system', stars: 31600, language: 'Python' }, null, 2)
    const page = await readPage('https://github.com/stanford-oval/storm', { route: route('github', ['ghapi', 'webfetch']), fetchImpl: html(ARTICLE), reach: async () => ({ ok: true as const, backend: 'ghapi', content: facts }) })
    expect(page).toMatchObject({ ok: true, via: 'Reach (ghapi) + Golaam' })
    if (page.ok) {
      expect(page.text).toContain('repo: stanford-oval/storm')
      expect(page.text).toContain('stars: 31600')
      expect(page.text).toContain('How batteries wear out')
    }
  })
  test("a video: its title, who made it, its description and what is said in it", async () => {
    const video = JSON.stringify({ title: 'Why batteries die', uploader: 'A Lab', upload_date: '20260301', duration: 2460, description: 'A talk about ageing.', transcript_track: 'en-orig', transcript: 'Today we look at why cells lose capacity. '.repeat(20) })
    const page = await readPage('https://www.youtube.com/watch?v=abc', { route: route('youtube', ['ytdlp', 'webfetch']), fetchImpl: html(''), reach: async () => ({ ok: true as const, backend: 'ytdlp', content: video }) })
    expect(page).toMatchObject({ ok: true, via: 'Reach (ytdlp)' })
    if (page.ok) {
      expect(page.text).toContain('# Why batteries die')
      expect(page.text).toContain('A Lab · 2026-03-01 · 41 min')
      expect(page.text).toContain('## What is said\nToday we look at why cells lose capacity.')
    }
  })
})

describe('reading a page by its site', () => {
  test("an ordinary page: Golaam's own fetch, the outside reader never asked", async () => {
    const asked: string[] = []
    const page = await readPage('https://example.org/a', { route: route('web', ['webfetch', 'jina', 'browser']), fetchImpl: html(ARTICLE), reach: async (_u, o) => (asked.push(o?.backend ?? 'auto'), { ok: true as const, backend: 'jina', content: 'x' }) })
    expect(page).toMatchObject({ ok: true, via: 'Golaam' })
    if (page.ok) expect(page.text).toContain('How batteries wear out')
    expect(asked).toEqual([])
  })
  test('a page that refuses or says too little: the outside reader next, as Reach lists', async () => {
    const asked: string[] = []
    const reach = async (_u: string, o?: { backend?: string }) => (asked.push(o?.backend ?? 'auto'), { ok: true as const, backend: 'jina', content: 'The real article text, rendered. '.repeat(30) })
    const blocked = await readPage('https://example.org/b', { route: route('web', ['webfetch', 'jina', 'browser']), fetchImpl: html('<html><body>Verify you are human</body></html>'), reach })
    expect(blocked).toMatchObject({ ok: true, via: 'outside reader' })
    expect(asked).toEqual(['jina'])
  })
  test("a site Reach has its own route for: that route first (a video's words, a thread, a repository)", async () => {
    const asked: string[] = []
    let fetched = false
    const page = await readPage('https://www.youtube.com/watch?v=abc', {
      route: route('youtube', ['ytdlp', 'webfetch']),
      fetchImpl: (async () => { fetched = true; return new Response('') }),
      reach: async (_u, o) => (asked.push(o?.backend ?? 'auto'), { ok: true as const, backend: 'ytdlp', content: 'What is said in the talk. '.repeat(40) }),
    })
    expect(page).toMatchObject({ ok: true, via: 'Reach (ytdlp)' })
    expect(asked).toEqual(['ytdlp'])
    expect(fetched).toBe(false)
  })
  test('nothing works: a sentence saying why, never a throw; a short page that is simply short is kept', async () => {
    const none = await readPage('https://example.org/c', { route: route('web', ['webfetch', 'jina', 'browser']), fetchImpl: (async () => { throw new Error('offline') }), reach: async () => ({ ok: false as const, error: 'blocked by a bot check' }) })
    expect(none).toEqual({ ok: false, error: 'blocked by a bot check' })
    const short = await readPage('https://example.org/d', { route: route('web', ['webfetch', 'jina']), fetchImpl: html('<html><body><main><p>Closed on Mondays.</p></main></body></html>'), reach: async () => ({ ok: false as const, error: 'nothing more' }) })
    expect(short).toMatchObject({ ok: true, via: 'Golaam' })
    if (short.ok) expect(short.text).toContain('Closed on Mondays.')
  })
  // Board "Research, renovated", R3a: Golaam's own browser last, for a page the others could not read (Reddit and the like).
  test("a page every other way refused: Golaam's own browser, last; without one given (the page watch), never", async () => {
    const refused = { fetchImpl: (async () => new Response('', { status: 403 })) as unknown as FetchLike, reach: async () => ({ ok: false as const, error: 'blocked by a bot check' }) }
    const opened: string[] = []
    const browser = async (url: string) => (opened.push(url), { text: 'The thread, as the browser shows it. '.repeat(30) })
    const page = await readPage('https://www.reddit.com/r/batteries/x', { route: route('reddit', ['jina', 'webfetch', 'browser', 'redditjson']), ...refused, browser })
    expect(page).toMatchObject({ ok: true, via: "Golaam's browser" })
    expect(opened).toEqual(['https://www.reddit.com/r/batteries/x'])
    const quiet = await readPage('https://www.reddit.com/r/batteries/x', { route: route('reddit', ['jina', 'webfetch', 'browser']), ...refused })
    expect(quiet.ok).toBe(false)
    // A robot check in the browser too is not the page.
    const caught = await readPage('https://example.org/x', { route: route('web', ['webfetch', 'jina', 'browser']), ...refused, browser: async () => ({ text: 'Verify you are human' }) })
    expect(caught.ok).toBe(false)
    // Reddit's own wording, seen live 2026-10-15 in Golaam's browser on a fresh profile.
    const reddit = await readPage('https://www.reddit.com/r/x', { route: route('reddit', ['jina', 'webfetch', 'browser']), ...refused, browser: async () => ({ text: "Prove your humanity\n\nWe’re committed to safety and security. But not for bots. Complete the challenge below and let us know you’re a real person." }) })
    expect(reddit).toEqual({ ok: false, error: 'The page answered with a robot check.' })
  })
  test("the page watch's way: every word of the page, Golaam's fetch then the outside reader, whatever the site", async () => {
    const page = await readPage('https://www.reddit.com/r/x', { keepAll: true, route: route('reddit', ['jina', 'webfetch', 'browser', 'redditjson']), fetchImpl: html(ARTICLE), reach: async () => ({ ok: false as const, error: 'no' }) })
    expect(page).toMatchObject({ ok: true, via: 'Golaam' })
    if (page.ok) expect(page.text).toContain('Subscribe now')
  })
})
