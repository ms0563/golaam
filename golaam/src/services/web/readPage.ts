// ─────────────────────────────────────────────────────────────────────────────
// Reading one web page, the way Reach lists for its site
// (board "Research, renovated", E; R3a: Golaam's own fetch first)
// ─────────────────────────────────────────────────────────────────────────────
// Reach knows, per site, the routes that read it and their order
// (skills/reach/helpers/channels.py; reach.ts reachRoute asks it): an ordinary
// page is ["webfetch", "jina", "browser"], a YouTube video ["ytdlp", ...], a
// Reddit thread, a repository, a feed their own. This walks that list:
//   webfetch  Golaam's own request, the article's text (menus, footers and
//             scripts left out), so the page passes through nobody else
//   browser   Golaam's own browser: not yet (the engine's later step)
//   the rest  fetch.py (reach.ts reachRead): jina is the outside reader
//             (r.jina.ai), the others read a site's own data
// The first route that gives readable text wins; a page that only says "verify
// you are human" is not read. Research reads through this; so does a page
// watch (keepAll: every word of the page, Golaam's fetch then the outside
// reader, as it always did). A failure is a sentence, never a throw.
// ─────────────────────────────────────────────────────────────────────────────
import { createDocument } from '@mixmark-io/domino'
import TurndownService from 'turndown'
import { reachRead, reachRoute, type ReachResult, type ReachRoute } from '../reach/reach.ts'

/** What a page is fetched with: fetch, or a stand-in for it in a test. */
export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>

export type PageRead = { ok: true; text: string; via: string } | { ok: false; error: string }
type Reach = (url: string, options?: { backend?: string; signal?: AbortSignal }) => Promise<ReachResult>

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126 Safari/537.36 Golaam'

/** A body that is a block page, not the page: its words prove nothing about the topic. */
const BLOCKED = ['you have been blocked', "you've been blocked", 'returned error 403', 'returned error 401', 'enable javascript and cookies', 'verify you are human', 'access denied', 'just a moment...', 'requiring captcha', 'complete the captcha', 'are you a robot', 'unusual traffic from your', 'prove your humanity', 'complete the challenge below']
export const isBlocked = (text: string) => {
  const low = text.slice(0, 2000).toLowerCase()
  return BLOCKED.some(marker => low.includes(marker))
}

/** Every word of a page, tags gone (a page watch's reading, unchanged). */
export function allText(html: string): string {
  return html
    .replace(/<(script|style|noscript|svg)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim()
}

const turndown = new TurndownService({ headingStyle: 'atx', codeBlockStyle: 'fenced', bulletListMarker: '-' })
turndown.remove(['script', 'style', 'noscript', 'button', 'iframe', 'svg', 'form'] as never)
// A picture is its markup only ("![a chart](/x.png)"): nothing to read, so nothing written.
turndown.addRule('noPictures', { filter: 'img', replacement: () => '' })
// A link is read by its words: its address is not reading, and on a wiki page it is most of the text.
turndown.addRule('linkWords', { filter: 'a', replacement: (content) => content })

/** Inside the article, a block that is mostly links (a language list, related pages, a site's map) is not read. */
function dropLinkLists(root: Element) {
  const letters = (el: Element) => el.textContent?.replace(/\s+/g, '').length ?? 0
  for (const el of Array.from(root.querySelectorAll('ul, ol, dl, div, table, section'))) {
    const all = letters(el)
    if (all < 50) continue
    const linked = Array.from(el.querySelectorAll('a')).reduce((n, a) => n + letters(a), 0)
    if (linked >= all * 0.7) el.remove()
  }
}

/**
 * A page with no article or main: the block that holds most of its paragraphs
 * (half of them at least), so the menus and sidebars around it stay out.
 */
function densest(doc: Document): Element | null {
  const totals = new Map<Element, number>()
  let all = 0
  for (const p of Array.from(doc.querySelectorAll('p'))) {
    const n = p.textContent?.trim().length ?? 0
    all += n
    if (p.parentElement) totals.set(p.parentElement, (totals.get(p.parentElement) ?? 0) + n)
  }
  let best: Element | null = null
  let most = 0
  for (const [el, n] of totals) if (n > most) [best, most] = [el, n]
  return best && most >= 200 && most >= all * 0.5 ? best : null
}

/** The article of a page as markdown: its own headings and lists; the menus, footers and asides around it left out. */
export function articleText(html: string): string {
  const doc = createDocument(html)
  for (const el of Array.from(doc.querySelectorAll('script, style, noscript, svg, template, iframe, form, nav, aside'))) el.remove()
  // A page's header and footer go; an article's own header (its title, its date) stays.
  for (const el of Array.from(doc.querySelectorAll('header, footer'))) if (!el.parentElement?.closest('article, main')) el.remove()
  const root = doc.querySelector('article') ?? doc.querySelector('main') ?? doc.querySelector('[role="main"]') ?? densest(doc as unknown as Document) ?? doc.body
  if (!root) return ''
  dropLinkLists(root)
  return turndown.turndown(root.innerHTML).replace(/\n{3,}/g, '\n\n').trim()
}

async function plainFetch(url: string, { signal, keepAll, fetchImpl }: { signal?: AbortSignal; keepAll: boolean; fetchImpl: FetchLike }): Promise<{ text?: string; error?: string }> {
  try {
    const timeout = AbortSignal.timeout(20_000)
    const res = await fetchImpl(url, {
      headers: { 'user-agent': UA, accept: 'text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.8' },
      redirect: 'follow',
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    })
    if (!res.ok) return { error: `The page answered ${res.status}.` }
    const type = res.headers.get('content-type') ?? ''
    // A PDF or another file the outside reader turns into text; this request cannot.
    if (/pdf|octet-stream|msword|officedocument/i.test(type)) return { error: 'A document, not a page.' }
    const body = await res.text()
    if (!/html/i.test(type)) return { text: body.replace(/\s+\n/g, '\n').trim() }
    return { text: keepAll ? allText(body) : articleText(body) }
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) }
  }
}

const minutes = (seconds: unknown) => (typeof seconds === 'number' && seconds > 0 ? `${Math.max(1, Math.round(seconds / 60))} min` : '')
const day = (yyyymmdd: unknown) => (typeof yyyymmdd === 'string' && /^\d{8}$/.test(yyyymmdd) ? `${yyyymmdd.slice(0, 4)}-${yyyymmdd.slice(4, 6)}-${yyyymmdd.slice(6)}` : '')

/** A video as text: its title, who made it, when, how long, its description, and what is said in it. */
function videoText(v: Record<string, unknown>): string {
  const by = [v.uploader, day(v.upload_date), minutes(v.duration)].filter(Boolean).join(' · ')
  return [`# ${v.title ?? 'A video'}`, by, '', String(v.description ?? '').trim(), '', '## What is said', String(v.transcript ?? '').trim()].join('\n').trim()
}

/** A site's own facts (a repository's, a discussion's) as plain lines: "stars: 31600". */
function factsText(o: Record<string, unknown>): string {
  return Object.entries(o)
    .filter(([k, v]) => k !== 'backend' && v !== null && v !== undefined && v !== '')
    .map(([k, v]) => `${k}: ${typeof v === 'object' ? JSON.stringify(v).slice(0, 400) : String(v)}`)
    .join('\n')
}

/** A page read in a real browser: its text, or why not. */
export type BrowserRead = (url: string, signal?: AbortSignal) => Promise<{ text?: string; error?: string }>

/**
 * A page in Golaam's own browser (services/browser/golaamBrowser.ts: a real
 * Chrome, Edge or Brave on a profile of its own, shared by every Golaam
 * process; reading never asks): opened in a tab of its own, its text taken,
 * the tab closed. Last, for a page the other ways could not read (board
 * "Research, renovated", R3a), such as one behind a robot check or a sign-in
 * the person made in that browser.
 */
export const browserText: BrowserRead = async (url, signal) => {
  const b = await import('../browser/golaamBrowser.ts')
  if (!b.browserAvailable()) return { error: "No Chrome, Edge or Brave on this computer for Golaam's browser." }
  let tab: string | undefined
  try {
    tab = (await b.openPage(url, { newTab: true })).tab
    if (signal?.aborted) return { error: 'Stopped.' }
    return { text: (await b.pageText({ tab, maxChars: 60_000 })).text }
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) }
  } finally {
    if (tab) await b.closeTab(tab).catch(() => {})
  }
}

/**
 * One page's readable text, by the route Reach lists for its site. `keepAll`:
 * a page watch's way (every word; Golaam's fetch, then the outside reader).
 * `browser`: Golaam's own browser where the route lists it, last (research gives it; the page watch does not).
 */
export async function readPage(
  url: string,
  {
    signal,
    keepAll = false,
    minChars = keepAll ? 200 : 400,
    fetchImpl = fetch,
    reach = reachRead as Reach,
    route = (u: string) => reachRoute(u),
    browser,
  }: { signal?: AbortSignal; keepAll?: boolean; minChars?: number; fetchImpl?: FetchLike; reach?: Reach; route?: (url: string) => Promise<ReachRoute>; browser?: BrowserRead } = {},
): Promise<PageRead> {
  const order = keepAll ? ['webfetch', 'jina'] : ((await route(url).catch(() => null))?.backends ?? ['webfetch', 'jina'])
  let short: { text: string; via: string } | null = null
  // A site's own facts (a repository's stars, a discussion's author) are kept, and its text still read after them.
  let facts: { text: string; via: string } | null = null
  const withFacts = (page: { text: string; via: string }) => (facts && facts.via !== page.via ? { text: `${facts.text}\n\n${page.text}`, via: `${facts.via} + ${page.via}` } : page)
  let lastError = ''
  for (const backend of order) {
    if (signal?.aborted) break
    // Golaam's own browser, where its route lists it and the caller gave it (R3a).
    if (backend === 'browser') {
      if (!browser) continue
      const got = await browser(url, signal)
      if (got.error) { lastError = got.error; continue }
      const text = (got.text ?? '').trim()
      if (isBlocked(text)) { lastError = 'The page answered with a robot check.'; continue }
      if (text.length >= minChars) return { ok: true, ...withFacts({ text, via: "Golaam's browser" }) }
      if (text) short ??= { text, via: "Golaam's browser" }
      continue
    }
    if (backend === 'webfetch') {
      const got = await plainFetch(url, { signal, keepAll, fetchImpl })
      if (got.error) { lastError = got.error; continue }
      const text = got.text ?? ''
      if (isBlocked(text)) { lastError = 'The page answered with a robot check.'; continue }
      if (text.length >= minChars) return { ok: true, ...withFacts({ text, via: 'Golaam' }) }
      // A page that is simply short: kept, in case nothing reads more of it.
      if (text.trim()) short ??= { text, via: 'Golaam' }
      continue
    }
    const got = await reach(url, { backend, signal })
    if (!got.ok) { lastError = got.error; continue }
    const via = backend === 'jina' ? 'outside reader' : `Reach (${backend})`
    let text = got.content.trim()
    // The outside reader renders a site's error page too, and says so: that is not the page.
    const failed = /target url returned error (\d{3})(?::[ \t]*([^\n]+))?/i.exec(text.slice(0, 2000))
    if (failed) { lastError = `The page answered ${failed[1]}${failed[2] ? ` (${failed[2].trim()})` : ''}.`; continue }
    if (isBlocked(text)) { lastError = 'The page answered with a robot check.'; continue }
    // A site's own data comes as fields: a video is read by its words; other fields are facts to keep.
    if (text.startsWith('{')) {
      let data: Record<string, unknown> | null = null
      try { data = JSON.parse(text) } catch { /* plain text after all */ }
      if (data && typeof data.transcript === 'string' && data.transcript.trim()) text = videoText(data)
      else if (data) { facts ??= { text: factsText(data), via }; continue }
    }
    if (text.length >= minChars) return { ok: true, ...withFacts({ text, via }) }
    if (text) short ??= { text, via }
  }
  if (short) return { ok: true, ...withFacts(short) }
  if (facts) return { ok: true, ...facts }
  return { ok: false, error: lastError || 'The page could not be read.' }
}
