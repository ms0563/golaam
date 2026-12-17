// ─────────────────────────────────────────────────────────────────────────────
// Golaam's browser when the Golaam app is open (decision 0002)
// ─────────────────────────────────────────────────────────────────────────────
// With the app open, its own Chromium is Golaam's browser: real tabs shown in
// the app's window, driven the way Golaam drives any browser (Playwright over
// the DevTools protocol). The app says where it is in <browser>/app.json:
//   { devtools: <DevTools port>, door: <the app's tab door>, secret, pid }
//
// Two things a plain Chromium does not need:
// - The guard. The app's own window (Golaam's page, with its token) is on the
//   same DevTools connection as the browser's tabs (measured: probe2; a
//   separate partition does not separate them, nor does devTools: false), so
//   Golaam's code sees only the tabs the app names, and a page not yet checked
//   is not shown at all.
// - The door. Electron does not open a tab over DevTools
//   ("Target.createTarget: Not supported"), so a new tab is asked of the app.
//
// Plain JavaScript on purpose, like browserRules.mjs: Golaam-Web's server
// (browser-live.mjs) and the browser code (browserHost.ts) read the one file
// the same way.
// ─────────────────────────────────────────────────────────────────────────────

import { readFileSync } from 'node:fs'
import { join } from 'node:path'

export const APP_FILE = 'app.json'

const isPort = n => Number.isInteger(n) && n > 0 && n < 65_536

/** Whether a process is running (EPERM: it is, someone else's). */
export function pidAlive(pid) {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return error?.code === 'EPERM'
  }
}

/**
 * The app's browser, read from <browserDir>/app.json, while the app that
 * wrote it is running; undefined otherwise (no app, a file a crash left, or a
 * file that is not the app's).
 */
export function readAppBrowser(browserDir, { alive = pidAlive } = {}) {
  let info
  try {
    info = JSON.parse(readFileSync(join(browserDir, APP_FILE), 'utf8'))
  } catch {
    return undefined
  }
  if (!info || typeof info !== 'object' || Array.isArray(info)) return undefined
  const { devtools, door, secret, pid } = info
  if (!isPort(devtools) || !isPort(door) || typeof secret !== 'string' || secret.length < 16 || !Number.isInteger(pid) || pid <= 0) return undefined
  if (!alive(pid)) return undefined
  return { devtools, door, secret, pid }
}

/** The app's tab door: which tabs are the browser's, a new one, closing one. Only on 127.0.0.1, with the app's secret. */
export function createDoor(info, { fetchImpl = fetch } = {}) {
  const base = `http://127.0.0.1:${info.door}`
  const call = async (method, path, body, timeoutMs = 10_000) => {
    const response = await fetchImpl(`${base}${path}`, {
      method,
      headers: { 'x-golaam-app': info.secret, ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(timeoutMs),
    })
    if (!response.ok) throw new Error(`The Golaam app refused ${method} ${path} (${response.status}).`)
    return response.json()
  }
  return {
    async views() {
      const { views } = await call('GET', '/views')
      if (!Array.isArray(views)) throw new Error('The Golaam app did not list its tabs.')
      return views.filter(v => typeof v === 'string')
    },
    async newTab({ url = 'about:blank', hidden = false } = {}) {
      const { targetId } = await call('POST', '/tabs', { url, hidden })
      if (typeof targetId !== 'string' || !targetId) throw new Error('The Golaam app did not open a tab.')
      return targetId
    },
    async closeTab(targetId) {
      await call('DELETE', `/tabs/${encodeURIComponent(targetId)}`)
    },
    /** Where the browser saves downloads: the app's browser does not take DevTools' word for it (measured). */
    async downloadsTo(dir) {
      await call('POST', '/downloads', { dir })
    },
    /**
     * A site's cookies, as the app's own storage has them (over DevTools none are seen, measured):
     * names, never values, for "is ChatGPT signed in yet?". `urls`: one or a list, as Playwright takes them.
     */
    async cookies(urls = []) {
      const { cookies } = await call('POST', '/cookies', { urls: [].concat(urls) })
      if (!Array.isArray(cookies)) throw new Error('The Golaam app did not list its cookies.')
      return cookies.filter(c => c && typeof c.name === 'string')
    },
    /**
     * A site's cookies cleared (signing out), in the app's own storage: over DevTools they stay
     * (measured). The domain as Playwright takes it: a name, a RegExp (sent as its source and flags), or none for all.
     */
    async clearCookies({ domain = null } = {}) {
      const wire = domain instanceof RegExp ? { source: domain.source, flags: domain.flags } : domain
      await call('POST', '/cookies/clear', { domain: wire })
    },
    /**
     * The sign-ins of Golaam's browser before the app, carried into the app's own storage once (the user's
     * choice, 2026-11-04). What it took, and what it refused.
     */
    async setCookies(cookies) {
      const { set, refused } = await call('POST', '/cookies/set', { cookies }, 60_000)
      return { set: Number(set) || 0, refused: Number(refused) || 0 }
    },
    /** Every sign-in and site data of the app's browser gone (Settings › Browser, Forget). */
    async forget() {
      await call('POST', '/forget')
    },
  }
}

/** A page's DevTools target id. */
export async function targetIdOf(context, page) {
  const session = await context.newCDPSession(page)
  try {
    const { targetInfo } = await session.send('Target.getTargetInfo')
    return targetInfo.targetId
  } finally {
    await session.detach().catch(() => {})
  }
}

/**
 * A tab Golaam opened behaves as focused, as playwright made every page before Golaam attached to the app
 * with noDefaults (browserHost.ts attachToApp): ChatGPT's tabs wait out of sight and must run as if looked
 * at. Only the tabs Golaam opens: never the app's own window. The session is left open on purpose: the
 * setting lasts only as long as the session that made it, and goes with the tab.
 */
export async function keepFocused(context, page) {
  const session = await context.newCDPSession(page)
  await session.send('Emulation.setFocusEmulationEnabled', { enabled: true })
}

/**
 * The browsing context as Golaam's code sees it with the app as the browser:
 * pages() lists only the tabs the app names (checked by refresh(), which the
 * host runs before handing the context out; a page not yet checked is left
 * out), newPage() asks the app's door. Everything else is the context's own.
 */
export function guardContext(context, door, { targetIdOf: idOf = targetIdOf, focus = keepFocused } = {}) {
  const allowed = new WeakSet()

  async function refresh() {
    const views = new Set(await door.views())
    await Promise.all(context.pages().map(async page => {
      const id = await idOf(context, page).catch(() => '')
      if (id && views.has(id)) allowed.add(page)
      else allowed.delete(page)
    }))
  }

  async function newPage({ hidden = false } = {}) {
    const targetId = await door.newTab({ url: 'about:blank', hidden })
    const deadline = Date.now() + 10_000
    while (Date.now() < deadline) {
      for (const page of context.pages()) {
        if (allowed.has(page)) continue
        if ((await idOf(context, page).catch(() => '')) === targetId) {
          allowed.add(page)
          // A tab that cannot take the setting still opens.
          await focus(context, page).catch(() => {})
          return page
        }
      }
      await new Promise(resolve => setTimeout(resolve, 50))
    }
    throw new Error('The Golaam app opened a tab, but it could not be reached.')
  }

  return new Proxy(context, {
    get(target, prop) {
      if (prop === 'pages') return () => target.pages().filter(page => allowed.has(page))
      if (prop === 'newPage') return () => newPage()
      if (prop === 'newHiddenPage') return () => newPage({ hidden: true })
      // Signing out of a site, whoever asks: the app's storage, where DevTools does not reach.
      if (prop === 'clearCookies') return options => door.clearCookies(options)
      // Reading them too (names only); writing them is refused rather than landing where the app never looks.
      if (prop === 'cookies') return urls => door.cookies(urls)
      if (prop === 'addCookies') return async () => { throw new Error('The Golaam app keeps its own cookies: none are added over DevTools.') }
      if (prop === 'refresh') return refresh
      const value = Reflect.get(target, prop, target)
      return typeof value === 'function' ? value.bind(target) : value
    },
  })
}
