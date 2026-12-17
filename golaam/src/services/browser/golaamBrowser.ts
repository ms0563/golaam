/**
 * Golaam's own browser (step 5, boards 16–19): the Browser tool's pages.
 *
 * One browser for Golaam (boards 23–24): these pages, and ChatGPT Web's,
 * which answers through it (chatgptWeb/browserHost.ts, getSharedBrowser). A
 * real Chrome/Edge/Brave, started detached on a profile of its own, kept
 * off-screen, shared by every Golaam process through DevToolsActivePort. Not
 * headless: sites treat headless as a robot (ChatGPT Web measured it, and
 * OpenClaw runs its agent browser the same way). Its profile is its own,
 * never the user's everyday one; the sites the user signs in to there,
 * ChatGPT included, are listed in Settings → Browser.
 *
 * What the model gets, after OpenClaw's browser tool: a page as a list of its
 * elements with references (Playwright's own AI snapshot, trimmed to what can
 * be used, or to lines matching a query), its readable text, a picture, tabs.
 * After OpenMuse's worker: only the public internet. A page, or anything it
 * loads, that would reach this computer, the home network or Golaam itself is
 * blocked, so nothing read on the web can use the browser to get at them.
 *
 * Every step leaves a picture of the page in shots/<tab>.jpg for the chat's
 * card (Golaam-Web, board 16).
 *
 *     ~/.golaam-next/browser/profile/        the browser's profile (cookies: sites you signed in to)
 *     ~/.golaam-next/browser/shots/<tab>.jpg the page as it looks now
 *     ~/.golaam-next/browser/control.json    you have taken control; Golaam waits (board 17)
 *     ~/.golaam-next/browser/sites.json      “Always on this site”
 *     ~/.golaam-next/browser/signins.json    sites you signed in to yourself (board 19)
 *     ~/.golaam-next/browser/used            when a step last used it: it closes after 30 idle minutes
 *     ~/.golaam-next/browser/tabs.json       the tabs that are Golaam's: others may share the browser
 */
import { spawn } from 'node:child_process'
import { lookup } from 'node:dns/promises'
import { isIP } from 'node:net'
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { BrowserContext, CDPSession, Frame, Page, Route } from 'playwright-core'
import { getConfigHomeDir } from '../../../engines/home.ts'
import { ChatGptWebBrowserHost, findChatGptWebBrowser, getSharedBrowser, readProfileCookies, startedClean } from '../chatgptWeb/browserHost.js'
import { clearChatGptWebAccount } from '../chatgptWeb/accountState.js'
import { getConfigDir as getChatGptWebHome } from '../chatgptWeb/upstream/config.js'
import { liveUsers } from '../chatgptWeb/usage.js'
import { browserClean, browserMode, browserProfileDir, controlPath, getBrowserDir, golaamUsingBrowser, IDLE_CLOSE_MS, inControl, noteBackgroundUse, profileState, settingsPath, usedPath, writeBrowserSettings, type BrowserMode } from './browserFiles.js'
import { MAX_OWN_TABS, tabsToClose } from './browserRules.mjs'
import { createDoor, readAppBrowser } from './appBrowser.mjs'

export { browserMode, getBrowserDir, IDLE_CLOSE_MS, inControl, type BrowserMode }
export const shotPath = (tab: string) => join(getBrowserDir(), 'shots', `${tab}.jpg`)
const currentPath = () => join(getBrowserDir(), 'current.json')
const tabsPath = () => join(getBrowserDir(), 'tabs.json')

// ---------- how it shows (boards 20–22) ----------
//
// Inside Golaam (browserFiles.ts) or in its own window. Either way a real
// window: on a Mac too, where "inside" keeps it out of sight and its Dock icon
// shows, because a headless browser gets sites' robot checks (chatgpt.com
// answers it with Cloudflare's "Just a moment…"; see chatgptWeb/browserHost.ts).

/** Changed in Settings: a running browser is closed, so the next start shows the new way. */
export async function setBrowserMode(mode: BrowserMode): Promise<void> {
  if (mode === browserMode()) return
  // The other choices (a clean browser) stay as they were.
  writeBrowserSettings({ mode })
  rmSync(controlPath(), { force: true })
  const host = getGolaamBrowser()
  if (await host.isRunning()) await host.shutdown().catch(() => {})
}

/**
 * A clean browser, or the user's browser's own extensions and account (board
 * 19). It takes effect when the browser next starts: a running one is closed
 * now only when nothing is using it, a ChatGPT Web answer included, never
 * from under someone.
 */
export async function setBrowserClean(clean: boolean): Promise<'restarts now' | 'next start'> {
  writeBrowserSettings({ clean })
  const host = getGolaamBrowser()
  if (!(await host.isRunning())) return 'next start'
  if (golaamUsingBrowser() || liveUsers(getChatGptWebHome()).length > 0) return 'next start'
  await host.shutdown().catch(() => {})
  return 'restarts now'
}

/** One per process: every step in it shares one DevTools connection. */
export function getGolaamBrowser(): ChatGptWebBrowserHost {
  return getSharedBrowser()
}

// ---------- Golaam's own tabs ----------
//
// The browser is shared: other pages may be open in it that are not the
// Browser tool's. Steps see and touch only the tabs Golaam opened (and the
// pages those opened), listed in tabs.json because every Golaam process —
// the terminal, each Golaam-Web worker — shares them.

/** The tabs Golaam's steps may use, by the short id every process sees. */
export function ownTabIds(file = tabsPath()): Set<string> {
  try {
    const tabs = (JSON.parse(readFileSync(file, 'utf8')) as { tabs?: unknown }).tabs
    return new Set(Array.isArray(tabs) ? tabs.filter((t): t is string => typeof t === 'string') : [])
  } catch {
    return new Set()
  }
}

/** Add a tab to Golaam's, or take one away (closed, or gone with the browser). */
export function markOwnTab(tab: string, own: boolean, file = tabsPath()): void {
  const tabs = ownTabIds(file)
  if (own === tabs.has(tab)) return
  if (own) tabs.add(tab)
  else tabs.delete(tab)
  try {
    mkdirSync(join(file, '..'), { recursive: true })
    writeFileSync(file, JSON.stringify({ tabs: [...tabs] }))
  } catch { /* the tab stays as it was listed */ }
}

/** Whether there is a Chromium browser to use at all. */
export function browserAvailable(): boolean {
  try {
    return Boolean(findChatGptWebBrowser())
  } catch {
    return false
  }
}

// ---------- only the public internet ----------

/** An address on this computer, the home network, or otherwise not the public internet. */
export function isPrivateAddress(ip: string): boolean {
  const v4 = ip.startsWith('::ffff:') ? ip.slice(7) : ip
  if (isIP(v4) === 4) {
    const [a, b] = v4.split('.').map(Number) as [number, number]
    return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254)
      || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 198 && (b === 18 || b === 19)) || a >= 224
  }
  const v6 = ip.toLowerCase()
  return v6 === '::' || v6 === '::1' || v6.startsWith('fc') || v6.startsWith('fd') || v6.startsWith('fe8') || v6.startsWith('fe9')
    || v6.startsWith('fea') || v6.startsWith('feb') || v6.startsWith('ff')
}

const verdicts = new Map<string, Promise<boolean>>()
/** Whether a page's address may be loaded: http(s) to a public host. Hosts are looked up once per process. */
export function isPublicUrl(url: string, resolve: (host: string) => Promise<string[]> = defaultResolve): Promise<boolean> {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return Promise.resolve(false)
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return Promise.resolve(false)
  const hostname = parsed.hostname.replace(/^\[|\]$/g, '').toLowerCase()
  if (!hostname || hostname === 'localhost' || hostname.endsWith('.localhost') || hostname.endsWith('.local')) return Promise.resolve(false)
  if (isIP(hostname)) return Promise.resolve(!isPrivateAddress(hostname))
  let verdict = verdicts.get(hostname)
  if (!verdict) {
    verdict = resolve(hostname).then(ips => ips.length > 0 && ips.every(ip => !isPrivateAddress(ip)), () => false)
    verdicts.set(hostname, verdict)
  }
  return verdict
}
async function defaultResolve(hostname: string): Promise<string[]> {
  return (await lookup(hostname, { all: true })).map(a => a.address)
}

type PublicCheck = (url: string) => Promise<boolean>
/** Whether one request may go: only http(s) leaves the browser, and only to a public host (data: and blob: stay in the page). */
async function mayLoad(url: string, isPublic: PublicCheck): Promise<boolean> {
  return !/^https?:/i.test(url) || (await isPublic(url))
}

/**
 * Everything one of Golaam's pages loads goes through the check, scripts'
 * requests included (OpenMuse's rule). Per page, not for the whole browser:
 * other pages share it (ChatGPT Web's), and routing theirs through this
 * process would stall them whenever it is busy.
 *
 * A page route sees only the FIRST address of a request: Playwright follows
 * every redirect without asking (security M5, measured: a public page's link,
 * image, script, frame or own `location =` that redirected to a private
 * address loaded it, and the tab stayed there). So each page, and each frame
 * Chromium runs apart from it, also has a DevTools watcher of its own
 * (guardHops) that Chromium asks at every hop; a request waits here until its
 * frame's watcher is in place.
 */
function guardRoute(context: BrowserContext, isPublic: PublicCheck) {
  return async (route: Route): Promise<void> => {
    const request = route.request()
    if (!(await mayLoad(request.url(), isPublic))) return void (await route.abort('blockedbyclient').catch(() => {}))
    let frame: Frame | undefined
    try {
      frame = request.frame()
    } catch { /* a service worker's request: no frame */ }
    if (frame) await guardHops(context, frame, isPublic).catch(() => {})
    await route.continue().catch(() => {})
  }
}

/**
 * Every redirect hop of a frame's requests checked (security M5): Chromium
 * pauses each hop for a DevTools session that asks it to (Fetch), Playwright's
 * own included, which lets them all go. The page has one session; a frame from
 * another site runs in its own process with its own session, so it gets its
 * own watcher; a frame inside its parent's process is the parent's.
 *
 * One gap stays, measured: Chromium fixes who watches a request when it
 * starts, so the first requests of another site's frame, already going when
 * its watcher attaches, are followed past their first address unwatched. They
 * are blind (nothing comes back to the page or the model), as are the tab's
 * own icon and a popup's first load (guardPage closes a tab that lands on a
 * private address).
 */
const hopGuards = new WeakMap<Frame, Promise<CDPSession | undefined>>()
function guardHops(context: BrowserContext, frame: Frame, isPublic: PublicCheck): Promise<CDPSession | undefined> {
  let guard = hopGuards.get(frame)
  if (guard) return guard
  guard = (async () => {
    const parent = frame.parentFrame()
    let session: CDPSession
    if (!parent) session = await context.newCDPSession(frame.page())
    else {
      try {
        session = await context.newCDPSession(frame)
      } catch {
        // In its parent's process: the parent's watcher sees its requests.
        await guardHops(context, parent, isPublic)
        return undefined
      }
    }
    session.on('Fetch.requestPaused', event => void (async () => {
      const { requestId, request } = event as { requestId: string; request: { url: string } }
      if (await mayLoad(request.url, isPublic)) await session.send('Fetch.continueRequest', { requestId })
      else await session.send('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' })
    })().catch(() => { /* the frame is gone: Chromium lets its requests go with it */ }))
    await session.send('Fetch.enable', { patterns: [{ urlPattern: '*' }] })
    return session
  })()
  hopGuards.set(frame, guard)
  guard.catch(() => hopGuards.delete(frame))
  return guard
}

/**
 * A page of Golaam's guarded: its requests and every redirect hop public only
 * (guardRoute, guardHops), and the tab closed if it ever shows a private
 * address all the same (a popup's first load comes before its guard).
 */
export async function guardPage(context: BrowserContext, page: Page, isPublic: PublicCheck = isPublicUrl): Promise<void> {
  const closeIfPrivate = async () => {
    const at = page.url()
    if (/^https?:/i.test(at) && !(await isPublic(at))) await page.close().catch(() => {})
  }
  page.on('framenavigated', frame => {
    if (frame === page.mainFrame()) return void closeIfPrivate().catch(() => {})
    // A frame on a new page may be in another process now: its watcher is found
    // again at once, before anything there is clicked (a request also waits for it).
    const old = hopGuards.get(frame)
    hopGuards.delete(frame)
    void old?.then(session => session?.detach()).catch(() => {})
    void guardHops(context, frame, isPublic).catch(() => {})
  })
  await guardHops(context, page.mainFrame(), isPublic)
  await page.route('**/*', guardRoute(context, isPublic))
  await closeIfPrivate()
}

/** Downloads go to the workspace's downloads folder (board 19), once per connection. */
const downloading = new WeakSet<BrowserContext>()
async function downloadsTo(context: BrowserContext): Promise<void> {
  if (downloading.has(context)) return
  downloading.add(context)
  const browser = context.browser()
  if (!browser) return
  const dir = downloadsDir()
  mkdirSync(dir, { recursive: true })
  const session = await browser.newBrowserCDPSession()
  await session.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: dir }).catch(() => {})
  await session.detach().catch(() => {})
  // The Golaam app's browser is told through its door (the same folder, Golaam's choice).
  await getGolaamBrowser().downloadsTo(dir).catch(() => {})
}

// ---------- pages ----------

export class BrowserError extends Error {}
/** A step Golaam never does, whatever anyone says: typing a password or card details. */
export class BrowserRefusal extends BrowserError {}

const TAB_IDS = new WeakMap<Page, string>()
/** A tab's short id: the start of its DevTools target id, the same in every Golaam process. */
async function tabId(context: BrowserContext, page: Page): Promise<string> {
  const known = TAB_IDS.get(page)
  if (known) return known
  const session = await context.newCDPSession(page)
  try {
    const { targetInfo } = (await session.send('Target.getTargetInfo')) as { targetInfo: { targetId: string } }
    const id = targetInfo.targetId.slice(0, 8).toLowerCase()
    TAB_IDS.set(page, id)
    return id
  } finally {
    await session.detach().catch(() => {})
  }
}

let current: Page | undefined

export type PageState = { tab: string; url: string; title: string }

/** The browser's context, once the user has given it back. */
async function browserContext(): Promise<BrowserContext> {
  await waitForUser()
  const context = await getGolaamBrowser().context()
  await downloadsTo(context)
  return context
}

/**
 * One of Golaam's tabs, in this process: listed as Golaam's, guarded, not
 * stopped by dialogs, and the windows it opens made Golaam's too. A page is
 * adopted once per process: each has its own DevTools connection.
 */
const adopted = new WeakSet<Page>()
/** Pages in a step the user said yes to for real, and the "Are you sure?" a page was told no. */
const confirming = new WeakSet<Page>()
const refusedConfirm = new WeakMap<Page, string>()
async function adopt(context: BrowserContext, page: Page): Promise<Page> {
  markOwnTab(await tabId(context, page), true)
  if (ownTabIds().size > MAX_OWN_TABS) await trimOwnTabs(context, page).catch(() => {})
  if (adopted.has(page)) return page
  adopted.add(page)
  // An alert or a "leave this page?" would stop every step after it.
  // A site's own "Are you sure?" is answered no, except during a step the
  // user said yes to for real (board H1); a no is told to the model.
  page.on('dialog', dialog => {
    if (dialog.type() === 'confirm' && confirming.has(page)) return void dialog.accept().catch(() => {})
    if (dialog.type() === 'confirm') refusedConfirm.set(page, dialog.message().replace(/\s+/g, ' ').trim().slice(0, 200))
    void dialog.dismiss().catch(() => {})
  })
  page.on('close', () => void tabId(context, page).then(id => markOwnTab(id, false), () => {}))
  // A window it opens is Golaam's too; its first load came before its guard (guardPage closes it if that went somewhere private).
  page.on('popup', popup => void adopt(context, popup).catch(() => popup.close().catch(() => {})))
  await guardPage(context, page)
  return page
}

/**
 * Golaam's tabs past MAX_OWN_TABS closed, oldest first (browserRules.mjs, the
 * rule Golaam-Web's panel keeps too): never the page being adopted, the one
 * Golaam is on, or a sign-in in progress. A listed tab already gone is only
 * taken off the list.
 */
async function trimOwnTabs(context: BrowserContext, keepPage: Page): Promise<void> {
  const keep = new Set([await tabId(context, keepPage)])
  if (current && !current.isClosed()) keep.add(await tabId(context, current))
  try {
    const signIn = (JSON.parse(readFileSync(signInTabPath(), 'utf8')) as { tab?: string }).tab
    if (signIn) keep.add(signIn)
  } catch { /* no sign-in going */ }
  const extra = new Set(tabsToClose([...ownTabIds()], keep))
  if (!extra.size) return
  for (const page of context.pages()) {
    const id = await tabId(context, page)
    if (extra.has(id)) await page.close().catch(() => {})
  }
  for (const tab of extra) markOwnTab(tab, false)
}

/** Golaam's own open tabs, in the browser's order. */
async function ownPages(context: BrowserContext): Promise<Page[]> {
  const own = ownTabIds()
  const pages: Page[] = []
  for (const page of context.pages()) if (own.has(await tabId(context, page))) pages.push(page)
  return pages
}

/** The tab to act on: the one named, else the one used last, else a new one. Only ever one of Golaam's. */
async function pageFor(context: BrowserContext, tab?: string, fresh = false): Promise<Page> {
  if (tab) {
    for (const page of await ownPages(context)) if ((await tabId(context, page)) === tab.toLowerCase()) return (current = await adopt(context, page))
    throw new BrowserError(`No tab ${tab}. Use action "tabs" to list them.`)
  }
  if (!fresh && current && !current.isClosed()) return current
  // A blank tab of Golaam's is used before a new one is made. Never another
  // blank one: a page someone else just opened is blank for a moment too.
  const blank = fresh ? undefined : (await ownPages(context)).find(p => p.url() === 'about:blank')
  current = await adopt(context, blank ?? (await context.newPage()))
  return current
}

/** Where the page is now, and a picture of it for the chat's card. */
async function state(context: BrowserContext, page: Page): Promise<PageState> {
  const tab = await tabId(context, page)
  try {
    mkdirSync(join(getBrowserDir(), 'shots'), { recursive: true })
    writeFileSync(shotPath(tab), await page.screenshot({ type: 'jpeg', quality: 60, scale: 'css', timeout: 8_000 }))
  } catch { /* the card keeps its last picture */ }
  noteUse()
  // The tab Golaam is on: the one Golaam-Web's live view follows (boards 20–21).
  try {
    writeFileSync(currentPath(), JSON.stringify({ tab }))
  } catch { /* the view keeps the tab it had */ }
  return { tab, url: page.url(), title: (await page.title().catch(() => '')).slice(0, 200) }
}

/** "jobs.bdjobs.com" → "https://jobs.bdjobs.com/"; a scheme is added when there is none. */
export function normalizeUrl(input: string): string {
  const trimmed = input.trim()
  return /^[a-z][a-z0-9+.-]*:/i.test(trimmed) ? trimmed : `https://${trimmed}`
}

export async function openPage(url: string, options: { tab?: string; newTab?: boolean } = {}): Promise<PageState> {
  const target = normalizeUrl(url)
  if (!(await isPublicUrl(target))) throw new BrowserError(`Not opened: ${target} is not a public web address. Golaam's browser never opens this computer, the home network, or Golaam itself.`)
  const context = await browserContext()
  const page = await pageFor(context, options.tab, options.newTab)
  try {
    await page.goto(target, { waitUntil: 'domcontentloaded', timeout: 30_000 })
  } catch (error) {
    throw new BrowserError(`The page did not load: ${(error as Error).message.split('\n')[0]}`)
  }
  // A moment for what the page draws after it loads; never long.
  await page.waitForLoadState('networkidle', { timeout: 3_000 }).catch(() => {})
  return state(context, page)
}

export async function goBack(tab?: string): Promise<PageState> {
  const context = await browserContext()
  const page = await pageFor(context, tab)
  await page.goBack({ waitUntil: 'domcontentloaded', timeout: 20_000 }).catch(() => null)
  return state(context, page)
}

// ---------- reading ----------

const INTERACTIVE = new Set(['link', 'button', 'textbox', 'searchbox', 'checkbox', 'radio', 'combobox', 'listbox', 'option', 'menuitem', 'menuitemcheckbox', 'menuitemradio', 'tab', 'switch', 'slider', 'spinbutton', 'heading'])

/**
 * Playwright's AI snapshot, trimmed as OpenClaw trims its own: one line per
 * element that can be used (and headings, to know where one is), with its
 * reference and, for a link, where it goes. `query` keeps the lines holding
 * every word of it. A real page is tens of thousands of characters untrimmed.
 */
export function compactSnapshot(raw: string, options: { query?: string; full?: boolean; maxChars?: number } = {}): string {
  const lines = raw.split('\n')
  let out: string[]
  if (options.full) {
    out = lines
  } else {
    out = []
    for (let i = 0; i < lines.length; i++) {
      const m = /^\s*- (\w+)(?: "((?:[^"\\]|\\.)*)")?(.*?)\[ref=(e\d+)\]/.exec(lines[i]!)
      if (!m || !INTERACTIVE.has(m[1]!)) continue
      const [, role, name = '', , ref] = m
      // A link's address is its next line, one level in.
      const url = role === 'link' ? /^\s*- \/url: (.+)$/.exec(lines[i + 1] ?? '')?.[1]?.replace(/^"(.*)"$/, '$1') : undefined
      // What a field holds follows the colon, once the name and [flags] are out of the way.
      const value = /: (.+)$/.exec(lines[i]!.replace(/"(?:[^"\\]|\\.)*"/, '').replace(/\[[^\]]*\]/g, ''))?.[1]
      if (!name && !url && !value && role !== 'textbox' && role !== 'searchbox' && role !== 'combobox') continue
      out.push(`[${ref}] ${role}${name ? ` "${name}"` : ''}${value && role !== 'link' ? ` = ${value.trim()}` : ''}${url ? ` → ${url}` : ''}`)
    }
  }
  if (options.query?.trim()) {
    const words = options.query.toLowerCase().split(/\s+/).filter(Boolean)
    out = out.filter(line => words.every(w => line.toLowerCase().includes(w)))
  }
  const max = options.maxChars ?? (options.full ? 40_000 : 12_000)
  let text = ''
  let shown = 0
  for (const line of out) {
    if (text.length + line.length + 1 > max) break
    text += `${line}\n`
    shown++
  }
  if (shown < out.length) text += `… ${out.length - shown} more; narrow it with query, or read the page's text.\n`
  return text || (options.query ? `Nothing on the page matches "${options.query}".\n` : 'Nothing on this page can be clicked or typed into.\n')
}

export async function snapshot(options: { tab?: string; query?: string; full?: boolean } = {}): Promise<PageState & { snapshot: string }> {
  const context = await browserContext()
  const page = await pageFor(context, options.tab)
  const raw = await page.ariaSnapshot({ mode: 'ai' } as never)
  return { ...(await state(context, page)), snapshot: compactSnapshot(String(raw), options) }
}

/** The page's readable text: its article or main part when it has one (OpenClaw), else the whole body. */
export async function pageText(options: { tab?: string; maxChars?: number } = {}): Promise<PageState & { text: string; truncated: boolean }> {
  const context = await browserContext()
  const page = await pageFor(context, options.tab)
  const max = Math.min(options.maxChars ?? 30_000, 60_000)
  const text = await page.evaluate(() => {
    const root = document.querySelector('article') ?? document.querySelector('main') ?? document.body
    return (root as HTMLElement | null)?.innerText ?? ''
  })
  return { ...(await state(context, page)), text: text.slice(0, max), truncated: text.length > max }
}

export async function screenshot(options: { tab?: string } = {}): Promise<PageState & { base64: string }> {
  const context = await browserContext()
  const page = await pageFor(context, options.tab)
  const at = await state(context, page)
  const file = shotPath(at.tab)
  if (!existsSync(file)) throw new BrowserError('The page could not be pictured.')
  return { ...at, base64: readFileSync(file).toString('base64') }
}

export async function listTabs(): Promise<(PageState & { current: boolean })[]> {
  const context = await browserContext()
  const tabs = []
  const pages = await ownPages(context)
  // Golaam's list forgets tabs that are no longer open (a browser restarted gives new ids).
  const open = new Set(await Promise.all(context.pages().map(page => tabId(context, page))))
  for (const id of ownTabIds()) if (!open.has(id)) markOwnTab(id, false)
  for (const page of pages) {
    tabs.push({ tab: await tabId(context, page), url: page.url(), title: (await page.title().catch(() => '')).slice(0, 120), current: page === current })
  }
  return tabs
}

export async function closeTab(tab?: string): Promise<void> {
  const context = await browserContext()
  const page = await pageFor(context, tab)
  const id = await tabId(context, page)
  // The window stays: closing its last tab would close the browser.
  if (context.pages().length === 1) await page.goto('about:blank').catch(() => {})
  else await page.close()
  if (page === current) current = undefined
  rmSync(shotPath(id), { force: true })
}

// ---------- acting: click, type, choose, press (board 16, step 5b) ----------
//
// Reading never asks. Acting asks as the chat's mode says, with the element
// ringed in the card's picture, unless the user said "Always on this site".
// Before asking, prepareAct() finds the element (its reference comes from the
// last snapshot of that tab), rings it in the picture, and writes ask.json:
// what the question in the chat says. A password field is never typed into.

export type ActAction = 'click' | 'type' | 'select' | 'press'
export type ActInput = {
  action: ActAction; ref?: string; text?: string; option?: string; key?: string; submit?: boolean; tab?: string
  /** The user said yes to this step for real (board H1): the site's own "Are you sure?" after it is answered yes. */
  confirmed?: boolean
}
/** What the chat's question says (and a background task's One last look, step 5d). */
export type ActAsk = {
  tab: string; host: string; action: ActAction; element: string; kind: 'button' | 'link' | 'field' | 'choice'
  text?: string; option?: string; key?: string; at: number
  /** Where the element is in the picture, 0–100 down it: the card centres its picture there. */
  at_y?: number
  /** Board H1, read from the page: the step sends the page's form to the site; the page takes card details. */
  sendsForm?: boolean
  cardFields?: boolean
}

/**
 * The element a step acts on, read inside the page (board H1): its name and
 * kind, a password or card-details field, and whether the step sends its form
 * to the site. "Sends" is HTTP's own word for a change: a form whose method
 * is POST. A search (GET) only asks for results. A form has three doors
 * (OpenBot's finding): its send button clicked, Enter in one of its fields
 * (the browser's implicit submission: the form has a send button, or one
 * field only; never in a text area), and Enter or Space on the send button.
 * Self-contained, as the browser runs it on its own; any language.
 */
export function actFacts(el: Element | null, { action, key }: { action: string; key: string | null }) {
  const e = el as HTMLInputElement | null
  const lower = (x: Element, attr: string) => (x.getAttribute(attr) || '').toLowerCase()
  const tag = e ? e.tagName.toLowerCase() : ''
  const name = e ? String(e.getAttribute('aria-label') || e.labels?.[0]?.innerText || e.innerText || e.textContent || e.placeholder || e.value || e.title || e.getAttribute('name') || '').trim().replace(/\s+/g, ' ').slice(0, 80) : ''
  const card = (x: Element) => /(^|\s)cc-/.test(lower(x, 'autocomplete'))
  const doc = e ? e.ownerDocument : null
  const form = e ? ((e as HTMLInputElement).form || e.closest('form')) : null
  const isSender = (x: Element) => {
    const t = x.tagName.toLowerCase()
    const type = lower(x, 'type')
    return (t === 'button' && (type === '' || type === 'submit')) || (t === 'input' && (type === 'submit' || type === 'image'))
  }
  const posts = (sender: Element | null) => ((sender && lower(sender, 'formmethod')) || (form && lower(form, 'method')) || 'get') === 'post'
  const controls = form ? Array.from(form.querySelectorAll('input, button')) : []
  const NOT_TEXT = ['hidden', 'button', 'submit', 'image', 'reset', 'checkbox', 'radio', 'file', 'range', 'color']
  const textFields = controls.filter(x => x.tagName.toLowerCase() === 'input' && !NOT_TEXT.includes(lower(x, 'type')))
  const sender = controls.find(isSender) || null
  const enter = action === 'type+submit' || (action === 'press' && key === 'Enter')
  const presses = action === 'click' || (action === 'press' && (key === 'Enter' || key === 'Space'))
  let sendsForm = false
  if (form && e) {
    if (presses && isSender(e)) sendsForm = posts(e)
    else if (enter && textFields.includes(e)) sendsForm = sender ? posts(sender) : textFields.length === 1 && posts(null)
  }
  return {
    name,
    tag,
    role: e ? e.getAttribute('role') ?? '' : '',
    password: !!e && (e.type === 'password' || lower(e, 'type') === 'password' || /password/.test(lower(e, 'autocomplete'))),
    cardField: !!e && card(e),
    cardFieldsOnPage: !!doc && Array.from(doc.querySelectorAll('[autocomplete]')).some(card),
    sendsForm,
  }
}

const askPath = () => join(getBrowserDir(), 'ask.json')
const sitesPath = () => join(getBrowserDir(), 'sites.json')

/** Keys a step may press, after OpenMuse's list: moving and confirming, nothing that reaches the browser itself. */
export const KEYS = /^(Enter|Tab|Escape|Backspace|Delete|ArrowUp|ArrowDown|ArrowLeft|ArrowRight|Home|End|PageUp|PageDown|Space|Shift\+Tab)$/

export function allowedSites(): string[] {
  try {
    const sites = (JSON.parse(readFileSync(sitesPath(), 'utf8')) as { allowed?: unknown }).allowed
    return Array.isArray(sites) ? sites.filter((s): s is string => typeof s === 'string') : []
  } catch {
    return []
  }
}

/** "Always on this site": acting there stops asking. */
export function allowSite(host: string): void {
  const clean = host.trim().toLowerCase()
  if (!/^[a-z0-9.-]+$/.test(clean)) return
  mkdirSync(getBrowserDir(), { recursive: true })
  writeFileSync(sitesPath(), JSON.stringify({ allowed: [...new Set([...allowedSites(), clean])].sort() }, null, 2))
}

/** The list without a site: exactly that entry, so its subdomains' own entries stay. */
export function withoutSite(sites: string[], host: string): string[] {
  const clean = host.trim().toLowerCase()
  return sites.filter(s => s !== clean)
}

/** "Ask again" in Settings → Browser (board 11A): the undo of "Always on this site". */
export function disallowSite(host: string): void {
  const before = allowedSites()
  const after = withoutSite(before, host)
  if (after.length === before.length) return
  writeFileSync(sitesPath(), JSON.stringify({ allowed: after }, null, 2))
}

export function siteAllowed(host: string, sites = allowedSites()): boolean {
  const h = host.toLowerCase()
  return sites.some(s => h === s || h.endsWith(`.${s}`))
}

/**
 * A site's family, for signedInSite: a sign-in on accounts.google.com counts on mail.google.com. A
 * site of three or more labels stands for its parent, unless that parent is a shared ending like
 * co.uk, com.au or ac.bd (two labels, the first short), which strangers share.
 */
function siteFamily(site: string): string {
  const labels = site.split('.')
  if (labels.length < 3) return site
  const parent = labels.slice(1)
  if (parent.length === 2 && parent[0].length <= 3) return site
  return parent.join('.')
}

/**
 * Whether Golaam's browser is signed in to the site of `host` (security review H2): the sites in
 * signins.json, their subdomains and their family. Where Golaam can act as you, a click asks even in
 * Bypass (browserTool.ts browserPermission).
 */
export function signedInSite(host: string, sites: string[] = Object.keys(signIns())): boolean {
  const h = host.trim().toLowerCase().replace(/^www\./, '')
  if (!h) return false
  return sites.some(raw => {
    const site = String(raw).trim().toLowerCase().replace(/^www\./, '')
    if (!site) return false
    const family = siteFamily(site)
    return h === site || h.endsWith(`.${site}`) || h === family || h.endsWith(`.${family}`)
  })
}

export function readAsk(): ActAsk | null {
  try {
    return JSON.parse(readFileSync(askPath(), 'utf8')) as ActAsk
  } catch {
    return null
  }
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname
  } catch {
    return ''
  }
}

/** The element a reference names, in the tab: one, or an error that says what to do. */
async function element(page: Page, ref: string | undefined) {
  if (!ref || !/^e\d+$/.test(ref)) throw new BrowserError('Which element? Give its reference from a snapshot, like e12.')
  const locator = page.locator(`aria-ref=${ref}`)
  if ((await locator.count().catch(() => 0)) !== 1) throw new BrowserError(`${ref} is not on the page any more. Take a new snapshot and use its references.`)
  return locator
}

/**
 * Ready a step that acts: what it would do, in words, and the element ringed
 * in the card's picture. Refuses a password field outright.
 */
/** Card details anywhere on the page, its frames too: a checkout often keeps them in its payment provider's frame. */
async function cardFieldsAnywhere(page: Page): Promise<boolean> {
  for (const frame of page.frames()) {
    const has = await frame.evaluate(() => Array.from(document.querySelectorAll('[autocomplete]')).some(x => /(^|\s)cc-/.test((x.getAttribute('autocomplete') || '').toLowerCase()))).catch(() => false)
    if (has) return true
  }
  return false
}

export async function prepareAct(input: ActInput): Promise<ActAsk> {
  const context = await browserContext()
  const page = await pageFor(context, input.tab)
  const host = hostOf(page.url())
  let ask: ActAsk
  if (input.action === 'press') {
    if (!input.key || !KEYS.test(input.key)) throw new BrowserError('That key cannot be pressed here. Enter, Tab, Escape, the arrows, Home/End, PageUp/PageDown, Space, Backspace and Delete can.')
    // A key goes to what has the focus: Enter there may send its form (board H1).
    const focused = await page.evaluateHandle(() => document.activeElement)
    const facts = await focused.evaluate(actFacts, { action: 'press', key: input.key }).catch(() => null)
    await focused.dispose().catch(() => {})
    await state(context, page)
    ask = { tab: await tabId(context, page), host, action: 'press', element: input.key, kind: 'button', key: input.key, at: Date.now(), sendsForm: Boolean(facts?.sendsForm), cardFields: Boolean(facts?.cardFieldsOnPage) || (await cardFieldsAnywhere(page)) }
  } else {
    const target = await element(page, input.ref)
    const info = await target.evaluate(actFacts, { action: input.action === 'type' && input.submit ? 'type+submit' : input.action, key: null })
    if (info.password) throw new BrowserRefusal('That is a password field. Golaam never types passwords: ask the user to sign in themselves, in Golaam’s browser.')
    // Card details, like passwords (board H2): never through the model.
    if (info.cardField && (input.action === 'type' || input.action === 'select')) throw new BrowserRefusal('That is a card details field. Golaam never types card details: hand the page to the user (hand_over) so they type them themselves.')
    const kind = info.tag === 'a' || info.role === 'link' ? 'link'
      : info.tag === 'select' || input.action === 'select' ? 'choice'
        : info.tag === 'input' || info.tag === 'textarea' || info.role === 'textbox' || info.role === 'combobox' || input.action === 'type' ? 'field' : 'button'
    // The ring, for the picture only: a layer of its own over the page, where
    // the element is. Not the element's own outline: sites hide those (a
    // Wikipedia search box showed none), and a parent's overflow can clip it.
    await target.scrollIntoViewIfNeeded({ timeout: 5_000 }).catch(() => {})
    const box = await target.boundingBox().catch(() => null)
    const view = page.viewportSize() ?? (await page.evaluate(() => ({ width: innerWidth, height: innerHeight })))
    if (box) {
      await page.evaluate(({ x, y, width, height }) => {
        const ring = document.createElement('div')
        ring.id = 'golaam-ring'
        // Thick: the card shows the page at under half its size.
        ring.style.cssText = `position:fixed;left:${x - 6}px;top:${y - 6}px;width:${width + 12}px;height:${height + 12}px;border:5px solid #c97a3a;border-radius:8px;box-sizing:border-box;pointer-events:none;z-index:2147483647`
        document.documentElement.appendChild(ring)
      }, box).catch(() => {})
    }
    await state(context, page)
    await page.evaluate(() => document.getElementById('golaam-ring')?.remove()).catch(() => {})
    const atY = box && view.height ? Math.max(0, Math.min(100, Math.round(((box.y + box.height / 2) / view.height) * 100))) : undefined
    ask = { tab: await tabId(context, page), host, action: input.action, element: info.name || info.tag, kind, text: input.text, option: input.option, at: Date.now(), ...(atY !== undefined ? { at_y: atY } : {}), sendsForm: info.sendsForm, cardFields: info.cardFieldsOnPage || (await cardFieldsAnywhere(page)) }
  }
  mkdirSync(getBrowserDir(), { recursive: true })
  writeFileSync(askPath(), JSON.stringify(ask))
  return ask
}

/** What a step does, in words: "click “Apply now”" (the terminal's card: "Golaam wants to click …"). */
export function actWords(ask: Pick<ActAsk, 'action' | 'element' | 'text' | 'option' | 'key'>): string {
  if (ask.action === 'type') return `type “${ask.text ?? ''}” into “${ask.element}”`
  if (ask.action === 'select') return `choose “${ask.option ?? ''}” in “${ask.element}”`
  if (ask.action === 'press') return `press ${ask.key}`
  return `click “${ask.element}”`
}

/** The question, in words: "Click “Apply now” on jobs.bdjobs.com?" */
export function askText(ask: Pick<ActAsk, 'action' | 'element' | 'host' | 'text' | 'option' | 'key'>): string {
  const words = actWords(ask)
  return `${words[0].toUpperCase()}${words.slice(1)}${ask.host ? ` on ${ask.host}` : ''}?`
}

/** Do it, then the page as it is after (OpenClaw returns the new state with every act). */
export async function act(input: ActInput): Promise<PageState & { snapshot: string; refusedConfirm?: string }> {
  const context = await browserContext()
  const page = await pageFor(context, input.tab)
  refusedConfirm.delete(page)
  if (input.confirmed) confirming.add(page)
  try {
    if (input.action === 'press') {
      if (!input.key || !KEYS.test(input.key)) throw new BrowserError('That key cannot be pressed here.')
      await page.keyboard.press(input.key === 'Space' ? ' ' : input.key)
    } else {
      const target = await element(page, input.ref)
      if (input.action === 'click') {
        await target.click({ timeout: 8_000 })
      } else if (input.action === 'type') {
        const field = await target.evaluate(actFacts, { action: 'type', key: null }).catch(() => null)
        if (field?.password) throw new BrowserRefusal('That is a password field. Golaam never types passwords.')
        if (field?.cardField) throw new BrowserRefusal('That is a card details field. Golaam never types card details.')
        await target.fill(input.text ?? '', { timeout: 8_000 })
        if (input.submit) await target.press('Enter')
      } else if (input.action === 'select') {
        await target.selectOption({ label: input.option ?? '' }, { timeout: 8_000 }).catch(() => target.selectOption(input.option ?? '', { timeout: 8_000 }))
      }
    }
    rmSync(askPath(), { force: true })
    // What it set off: a new page, or what the page draws in answer.
    await page.waitForLoadState('domcontentloaded', { timeout: 10_000 }).catch(() => {})
    await page.waitForLoadState('networkidle', { timeout: 3_000 }).catch(() => {})
  } finally {
    confirming.delete(page)
  }
  const raw = await page.ariaSnapshot({ mode: 'ai' } as never)
  const refused = refusedConfirm.get(page)
  refusedConfirm.delete(page)
  return { ...(await state(context, page)), snapshot: compactSnapshot(String(raw)), ...(refused !== undefined ? { refusedConfirm: refused } : {}) }
}

/** Scrolling moves the view and changes nothing: it never asks. */
export async function scroll(options: { tab?: string; direction?: 'down' | 'up' } = {}): Promise<PageState & { snapshot: string }> {
  const context = await browserContext()
  const page = await pageFor(context, options.tab)
  await page.mouse.wheel(0, options.direction === 'up' ? -700 : 700)
  await page.waitForTimeout(400)
  const raw = await page.ariaSnapshot({ mode: 'ai' } as never)
  return { ...(await state(context, page)), snapshot: compactSnapshot(String(raw)) }
}

// ---------- Take control (boards 16–17, step 5c) ----------
//
// The window comes on screen and Golaam's steps wait. A small keeper process
// (web-ui/browser-cli.mjs keep) holds the browser while the user has it: it
// puts board 17's strip on every page ("You're in control…", Give back to
// Golaam) and, when the strip's button or the chat's is pressed, takes the
// strip away, sends the window off-screen, and ends.

type Control = { since: number; keeper?: number }
const signinsPath = () => join(getBrowserDir(), 'signins.json')
/** How long a step waits for the user to give the browser back. */
const WAIT_FOR_USER_MS = 20 * 60_000

function readControl(): Control | null {
  try {
    return JSON.parse(readFileSync(controlPath(), 'utf8')) as Control
  } catch {
    return null
  }
}

function alive(pid: number | undefined): boolean {
  if (!pid) return false
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

/** The window on screen, for the user, with its strip; Golaam's steps wait until it is given back. */
export async function takeControl(): Promise<void> {
  mkdirSync(getBrowserDir(), { recursive: true })
  const before = readControl()
  writeFileSync(controlPath(), JSON.stringify({ since: before?.since ?? Date.now(), keeper: before?.keeper }))
  // Inside Golaam (board 21): the view beside the chat is handed over; no window comes up.
  if (browserMode() === 'inside') return
  const host = getGolaamBrowser()
  await host.show()
  // The page Golaam was on comes forward, not whichever tab is last.
  const context = await host.context().catch(() => null)
  const front = current && !current.isClosed() ? current : context ? (await ownPages(context)).filter(p => p.url() !== 'about:blank').at(-1) : undefined
  await front?.bringToFront().catch(() => {})
  if (alive(before?.keeper)) return
  // golaam-next: the keeper is golaam/web-ui/browser-cli.mjs, found from this file.
  const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..')
  const child = spawn(process.platform === 'win32' ? 'bun.exe' : 'bun', ['run', join(root, 'web-ui', 'browser-cli.mjs'), 'keep'], {
    cwd: root,
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
  })
  child.unref()
  writeFileSync(controlPath(), JSON.stringify({ since: before?.since ?? Date.now(), keeper: child.pid }))
}

/** Given back: the window off-screen, the strip gone (its keeper sees the file go), the site noted as signed in to. */
export async function giveBack(onPage?: string): Promise<void> {
  const host = getGolaamBrowser()
  if (onPage) noteSignIn(onPage)
  else if (await host.isRunning()) {
    const context = await host.attach().catch(() => null)
    const front = context ? (await ownPages(context)).filter(p => p.url() !== 'about:blank').at(-1) : undefined
    if (front) noteSignIn(front.url())
  }
  rmSync(controlPath(), { force: true })
  if (browserMode() === 'window') await host.hide()
}

// ---------- signing in to ChatGPT, inside Golaam (board 23) ----------

const signInTabPath = () => join(getBrowserDir(), 'signin.json')

/**
 * Open a sign-in page in a tab of Golaam's and hand the browser to the user,
 * for Golaam-Web's live view beside the page they are on. It does not wait
 * for a step that is going: signing in is what the user came to do.
 */
export async function openForSignIn(url: string): Promise<PageState> {
  const context = await getGolaamBrowser().context()
  const page = await pageFor(context, undefined, true)
  try {
    await page.goto(normalizeUrl(url), { waitUntil: 'domcontentloaded', timeout: 30_000 })
  } catch (error) {
    throw new BrowserError(`The sign-in page did not load: ${(error as Error).message.split('\n')[0]}`)
  }
  const at = await state(context, page)
  mkdirSync(getBrowserDir(), { recursive: true })
  writeFileSync(signInTabPath(), JSON.stringify({ tab: at.tab }))
  await takeControl()
  return at
}

/** Signed in, or cancelled: the browser given back and the sign-in tab closed. */
export async function endSignIn(): Promise<void> {
  let tab: string | undefined
  try {
    tab = (JSON.parse(readFileSync(signInTabPath(), 'utf8')) as { tab?: string }).tab
  } catch {
    return
  }
  rmSync(signInTabPath(), { force: true })
  rmSync(controlPath(), { force: true })
  if (browserMode() === 'window') await getGolaamBrowser().hide().catch(() => {})
  if (!tab || !(await getGolaamBrowser().isRunning())) return
  const context = await getGolaamBrowser().attach()
  for (const page of await ownPages(context)) {
    if ((await tabId(context, page)) !== tab) continue
    // The window stays: closing its last tab would close the browser.
    if (context.pages().length === 1) await page.goto('about:blank').catch(() => {})
    else await page.close().catch(() => {})
    rmSync(shotPath(tab), { force: true })
  }
}

/** Where the user signed in themselves (board 19's "Signed in on"): the page they gave back on. */
export function noteSignIn(url: string, now = Date.now()): void {
  const site = hostOf(url).replace(/^www\./, '')
  if (!site) return
  const all = signIns()
  all[site] = now
  mkdirSync(getBrowserDir(), { recursive: true })
  writeFileSync(signinsPath(), JSON.stringify(all, null, 2))
}

export function signIns(): Record<string, number> {
  try {
    return JSON.parse(readFileSync(signinsPath(), 'utf8')) as Record<string, number>
  } catch {
    return {}
  }
}

/** When the Golaam app first became Golaam's browser (it writes browser/app-since.json at its first start). */
export function appSince(): number | undefined {
  try {
    const at = (JSON.parse(readFileSync(join(getBrowserDir(), 'app-since.json'), 'utf8')) as { at?: unknown }).at
    return typeof at === 'number' ? at : undefined
  } catch {
    return undefined
  }
}

/**
 * Board "App browser panel" 5: the sites signed in to before the app came, newest first. Their sign-ins
 * are carried in at its first start (carryIntoApp), which notes each that came over afresh; what is left
 * is signed in to again by hand. Signing in again notes the site afresh, and it leaves this list.
 */
export function signInAgain(all = signIns(), since = appSince()): string[] {
  if (!since) return []
  return Object.entries(all).filter(([, at]) => at < since).sort((a, b) => b[1] - a[1]).map(([site]) => site)
}

/** A step waits while the user has the browser, as board 17 says: "Golaam does nothing until you give it back." */
async function waitForUser(): Promise<void> {
  const until = Date.now() + WAIT_FOR_USER_MS
  while (inControl()) {
    if (Date.now() > until) throw new BrowserError('The user still has Golaam’s browser. Ask them to give it back, then try again.')
    await new Promise(resolve => setTimeout(resolve, 1_000))
  }
}

/**
 * Hand the browser to the user (board 17): a site needs them, to sign in once
 * or for a choice only they can make. Opens the page, gives them the window,
 * and returns when they give it back.
 */
export async function handOver(url?: string): Promise<PageState & { snapshot: string }> {
  if (url) await openPage(url)
  await takeControl()
  await waitForUser()
  return snapshot()
}

/** The strip, as a script for every page while the user has the browser. Needs the keeper's binding, so it never shows without one. */
export const STRIP_SCRIPT = `(() => {
  const draw = () => {
    if (typeof window.__golaamGiveBack !== 'function' || document.getElementById('golaam-strip')) return;
    const bar = document.createElement('div');
    bar.id = 'golaam-strip';
    bar.setAttribute('style', 'position:fixed;left:0;right:0;top:0;height:40px;z-index:2147483647;display:flex;align-items:center;gap:10px;padding:0 14px;box-sizing:border-box;background:#221812;border-bottom:1px solid #6a3a17;color:#e7e9ee;font:13px "Segoe UI",system-ui,sans-serif;');
    bar.innerHTML = '<span style="color:#e2a36c;font-size:15px">&#9995;</span><span style="flex:1"><b>You\\u2019re in control.</b> <span style="color:#9aa0ad">Golaam waits. Your password stays in this window.</span></span>';
    const button = document.createElement('button');
    button.textContent = 'Give back to Golaam';
    button.setAttribute('style', 'height:28px;border-radius:8px;border:1px solid #c97a3a;background:#c97a3a;color:#16110c;font:600 12.5px "Segoe UI",system-ui,sans-serif;padding:0 12px;cursor:pointer;');
    button.addEventListener('click', () => { button.disabled = true; window.__golaamGiveBack(); });
    bar.appendChild(button);
    document.documentElement.appendChild(bar);
    // Above the page, as board 17 draws it, not over it.
    const root = document.documentElement;
    root.dataset.golaamPad = root.style.paddingTop;
    root.style.paddingTop = '40px';
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', draw); else draw();
})();`

/**
 * The keeper: while the user has the browser, every page shows the strip, and
 * its button gives the browser back. Ends when control is given back from
 * anywhere, or the browser goes.
 */
export async function keepControl(): Promise<void> {
  const host = getGolaamBrowser()
  // attach(), not context(): that would put the window the user is using out of sight.
  const context = await host.attach()
  // On Golaam's pages only: others share the browser (ChatGPT Web's).
  const strip = async (page: Page) => {
    // The page the button was pressed on is the one the user signed in to, if anything.
    await page.exposeBinding('__golaamGiveBack', async source => { await giveBack(source.page.url()) }).catch(() => {})
    await page.addInitScript(STRIP_SCRIPT).catch(() => {})
    await page.evaluate(STRIP_SCRIPT).catch(() => {})
  }
  const striped = new Set<Page>()
  const stripOwn = async () => {
    for (const page of await ownPages(context)) {
      if (striped.has(page)) continue
      striped.add(page)
      // Adopted here too, so a window it opens while the user has it is Golaam's.
      await adopt(context, page).catch(() => page)
      await strip(page)
    }
  }
  await stripOwn()
  while (inControl() && (await host.isRunning())) {
    await new Promise(resolve => setTimeout(resolve, 500))
    // A page the user opened from one of Golaam's while they have it (a sign-in's pop-up, say).
    await stripOwn().catch(() => {})
  }
  for (const page of striped) {
    await page.evaluate(() => {
      document.getElementById('golaam-strip')?.remove()
      const root = document.documentElement
      if (root.dataset.golaamPad !== undefined) {
        root.style.paddingTop = root.dataset.golaamPad
        delete root.dataset.golaamPad
      }
    }).catch(() => {})
  }
  await host.disconnect()
}

// ---------- housekeeping (board 19) ----------

/** Noted after every step, for closing the browser when unused. */
export function noteUse(now = Date.now()): void {
  try {
    mkdirSync(getBrowserDir(), { recursive: true })
    writeFileSync(usedPath(), String(now))
    // A background task's worker (task-run.mjs): Golaam may close while it works.
    if (process.env.GOLAAM_TASK_DIR) noteBackgroundUse(now)
  } catch { /* only a measurement */ }
}

/**
 * Close the browser after IDLE_CLOSE_MS unused, never while the user has it
 * or while ChatGPT Web, which answers through it, has a user (its watchdog
 * asks this side the same before it closes). True when it closed.
 */
export async function closeIfIdle(now = Date.now()): Promise<boolean> {
  if (golaamUsingBrowser(now)) return false
  if (liveUsers(getChatGptWebHome()).length > 0) return false
  const host = getGolaamBrowser()
  if (!(await host.isRunning())) return false
  if (!existsSync(usedPath())) {
    // Never used by a step: started by ChatGPT Web, by hand, or for signing
    // in. Its thirty minutes start now.
    noteUse(now)
    return false
  }
  await host.shutdown()
  return true
}

/** Where downloads go (board 19): the default workspace's downloads folder, as Golaam-Web's workspaces.mjs picks it. */
export function downloadsDir(env = process.env): string {
  const preferred = env.GOLAAM_WORKSPACE_DIR ?? (env.GOLAAM_CONFIG_DIR ? join(env.GOLAAM_CONFIG_DIR, 'workspace') : join(homedir(), 'Golaam'))
  let workspace = preferred
  try {
    if (!statSync(preferred).isDirectory()) workspace = join(getConfigHomeDir(), 'workspace')
  } catch {
    workspace = existsSync(join(getConfigHomeDir(), 'workspace')) ? join(getConfigHomeDir(), 'workspace') : preferred
  }
  return join(workspace, 'downloads')
}

// ---------- Settings → Browser (board 19) ----------

export type BrowserInfo = {
  name: string | null
  version?: string
  running: boolean
  inControl: boolean
  signIns: { site: string; at: number }[]
  /** "Always on this site": where it clicks and types without asking in a chat. */
  alwaysSites: string[]
  downloads: string
  idleMinutes: number
  mode: BrowserMode
  /** A clean browser chosen (board 19). */
  clean: boolean
  /** What the browser has now: started clean, a browser account on its profile, extensions installed in it. */
  now: { startedClean: boolean; signedIn: boolean; extensions: number }
  /** The Golaam app's own browser (decision 0002). */
  app?: boolean
  /** In the app: the sites signed in to before it came, to sign in to again (board 5; signInAgain). */
  signInAgain?: string[]
}

/** What Settings shows: which browser, whether it runs, the sites the user signed in to, where downloads go. */
export async function browserInfo(): Promise<BrowserInfo> {
  // In the Golaam app, Golaam's browser is the app's own (decision 0002), not the Edge installed here.
  const app = Boolean(readAppBrowser(getBrowserDir()))
  let name: string | null = app ? 'The Golaam app’s browser' : null
  if (!app) {
    try {
      name = findChatGptWebBrowser()?.name ?? null
    } catch { /* none */ }
  }
  const host = getGolaamBrowser()
  const endpoint = await host.liveEndpoint()
  let version: string | undefined
  if (endpoint) {
    try {
      const about = (await (await fetch(`${endpoint}/json/version`, { signal: AbortSignal.timeout(2_000) })).json()) as { Browser?: string }
      version = /\/(\d+)\./.exec(about.Browser ?? '')?.[1]
    } catch { /* the name alone */ }
  }
  return {
    name,
    version,
    running: Boolean(endpoint),
    inControl: inControl(),
    signIns: Object.entries(signIns()).map(([site, at]) => ({ site, at })).sort((a, b) => b.at - a.at),
    alwaysSites: allowedSites(),
    downloads: downloadsDir(),
    idleMinutes: IDLE_CLOSE_MS / 60_000,
    mode: browserMode(),
    clean: browserClean(),
    // The app's browser has no extensions, sync or account of its own: it is clean as it comes.
    now: app ? { startedClean: true, signedIn: false, extensions: 0 } : { startedClean: Boolean(endpoint) && startedClean(browserProfileDir()), ...profileState() },
    app,
    signInAgain: app ? signInAgain() : [],
  }
}

/** The cookies of a site the user signed in to: its own, and its parent domain's (auth.example.com signs in for example.com). */
export function siteCookieDomains(site: string): RegExp {
  const labels = site.toLowerCase().split('.')
  const parent = labels.length > 2 ? labels.slice(1).join('.') : site
  const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return new RegExp(`(^|\\.)(${esc(site.toLowerCase())}|${esc(parent)})$`)
}

/** The sites signed in to whose cookies came over (their own, or their parent domain's: siteCookieDomains). */
export function sitesCarried(sites: string[], cookies: { domain: string }[]): string[] {
  return sites.filter(site => {
    const domains = siteCookieDomains(site)
    return cookies.some(cookie => domains.test(String(cookie.domain ?? '').replace(/^\./, '').toLowerCase()))
  })
}

const carriedPath = () => join(getBrowserDir(), 'app-carried.json')

/**
 * The Golaam app's first start (the user's choice, 2026-11-04: "Bring them over"): the sign-ins of
 * Golaam's browser before it (its own Edge profile, never the person's everyday browser) carried once into
 * the app's own, the way a clean profile's are (readProfileCookies, the one road). On this computer only,
 * nothing printed. The sites whose sign-ins came over are noted afresh, so Settings › Browser's "Sign in
 * again" keeps only one that did not.
 */
export async function carryIntoApp(): Promise<{ ok: true; already?: boolean; set?: number; refused?: number; sites?: string[] } | { ok: false; error: string }> {
  const app = readAppBrowser(getBrowserDir())
  if (!app) return { ok: false, error: 'The Golaam app is not open.' }
  if (existsSync(carriedPath())) return { ok: true, already: true }
  const before = Object.keys(signIns())
  const cookies = existsSync(browserProfileDir()) ? await readProfileCookies(browserProfileDir(), { name: "Golaam's browser (before the app)", clean: () => browserClean() }) : []
  const { set, refused } = cookies.length ? await createDoor(app).setCookies(cookies) : { set: 0, refused: 0 }
  const sites = sitesCarried(before, cookies)
  for (const site of sites) noteSignIn(`https://${site}/`)
  mkdirSync(getBrowserDir(), { recursive: true })
  writeFileSync(carriedPath(), JSON.stringify({ at: Date.now(), cookies: cookies.length, set, refused, sites }, null, 2))
  return { ok: true, set, refused, sites }
}

/** ChatGPT Web's sign-in, as Settings → Browser lists it (board 24). */
export const CHATGPT_SITE = 'chatgpt.com'

/**
 * Sign out of one site: its cookies go, and it leaves the list. ChatGPT's
 * sign-in is its session on chatgpt.com and the account on openai.com, and
 * ChatGPT Web forgets which models the account had: signed out everywhere,
 * and nothing else is touched.
 */
export async function signOut(site: string): Promise<void> {
  const all = signIns()
  delete all[site]
  mkdirSync(getBrowserDir(), { recursive: true })
  writeFileSync(signinsPath(), JSON.stringify(all, null, 2))
  if (site === CHATGPT_SITE) clearChatGptWebAccount()
  const host = getGolaamBrowser()
  if (!(await host.isRunning())) {
    // The cookies live in the profile: the browser is started, out of sight, to clear them.
    await host.context()
  }
  const context = await host.attach()
  await context.clearCookies({ domain: siteCookieDomains(site) })
  if (site === CHATGPT_SITE) await context.clearCookies({ domain: siteCookieDomains('openai.com') })
}

/**
 * "Forget every sign-in and site data": the browser closed and its profile
 * gone, ChatGPT Web's sign-in with it (board 24). "Always on this site" stays.
 */
export async function forgetAll(): Promise<void> {
  clearChatGptWebAccount()
  // The Golaam app's browser keeps its sign-ins in the app's own storage: the app empties it.
  const app = readAppBrowser(getBrowserDir())
  if (app) await createDoor(app).forget()
  const host = getGolaamBrowser()
  if (await host.isRunning()) {
    await host.shutdown()
    const until = Date.now() + 15_000
    while (Date.now() < until && (await host.isRunning())) await new Promise(resolve => setTimeout(resolve, 300))
    // The profile's files are let go a moment after the browser goes.
    await new Promise(resolve => setTimeout(resolve, 800))
  }
  rmSync(browserProfileDir(), { recursive: true, force: true })
  rmSync(join(getBrowserDir(), 'shots'), { recursive: true, force: true })
  for (const name of ['signins.json', 'ask.json', 'control.json', 'used', 'tabs.json', 'current.json']) rmSync(join(getBrowserDir(), name), { force: true })
}
