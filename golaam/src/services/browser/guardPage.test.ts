// Security M5: "public addresses only" holds after a redirect, a click, a
// page's own script and a frame from another site, not only when a page is
// opened. A real headless Chromium (the machine's Edge, Chrome or Chromium)
// against a server on 127.0.0.1; every name lookup but *.test is refused, so
// nothing leaves this computer. "priv.test" stands in for the router: the
// check given to guardPage calls it private, the rest public.
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { existsSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright-core'
import { findChatGptWebBrowser } from '../chatgptWeb/browserHost.js'
import { guardPage } from './golaamBrowser.js'

/** A Chromium to run: GOLAAM_TEST_BROWSER, else the one Golaam would use, else a cloud session's. */
function testBrowser(): string | undefined {
  if (process.env.GOLAAM_TEST_BROWSER) return process.env.GOLAAM_TEST_BROWSER
  try {
    const found = findChatGptWebBrowser()?.path
    if (found) return found
  } catch { /* GOLAAM_CHATGPTWEB_BROWSER points nowhere */ }
  return existsSync('/opt/pw-browsers/chromium') ? '/opt/pw-browsers/chromium' : undefined
}
const executablePath = testBrowser()
// A real browser: starting it and loading pages takes seconds, not milliseconds.
setDefaultTimeout(30_000)

const reached: string[] = []
let server: Server
let port = 0
const at = (host: string, path = '/') => `http://${host}.test:${port}${path}`
const isPublic = async (url: string) => !new URL(url).hostname.startsWith('priv.')

let browser: Browser
let context: BrowserContext

describe.skipIf(!executablePath)('a Golaam page reaches only public addresses, redirects included (security M5)', () => {
  beforeAll(async () => {
    server = createServer((request, response) => {
      const host = (request.headers.host ?? '').split(':')[0]!
      const path = request.url ?? '/'
      if (host.startsWith('priv.')) {
        reached.push(path)
        response.setHeader('content-type', 'text/html')
        return void response.end('<title>router</title>router settings')
      }
      // /r/<x>: a public address that redirects to the private one.
      if (path.startsWith('/r/')) {
        response.writeHead(302, { location: at('priv', path.slice(2)) })
        return void response.end()
      }
      response.setHeader('content-type', 'text/html')
      if (path === '/worker.js') {
        response.setHeader('content-type', 'text/javascript')
        return void response.end(`fetch('/r/worker-fetch').catch(() => {})`)
      }
      if (host.startsWith('other.')) return void response.end(`<a id="link" href="/r/frame-link">next</a>`)
      response.end(`<title>public</title>
        <img src="/r/image"><a id="link" href="/r/link">next</a>
        <iframe id="other" src="${at('other', '/frame')}"></iframe>
        <iframe src="${at('other', '/r/frame-src')}"></iframe>
        <script>fetch('/r/fetch').catch(() => {}); new Worker('/worker.js')</script>`)
    })
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
    port = (server.address() as AddressInfo).port
    browser = await chromium.launch({
      executablePath,
      args: ['--host-resolver-rules=MAP *.test 127.0.0.1, MAP * ~NOTFOUND', '--site-per-process'],
    })
  })
  afterAll(async () => {
    await browser?.close()
    server?.close()
  })

  async function guarded(): Promise<Page> {
    context = await browser.newContext()
    const page = await context.newPage()
    await guardPage(context, page, isPublic)
    return page
  }
  const settle = (page: Page) => page.waitForTimeout(600)

  test('opening an address that redirects to a private one is refused', async () => {
    reached.length = 0
    const page = await guarded()
    await expect(page.goto(at('pub', '/r/opened'))).rejects.toThrow(/ERR_BLOCKED_BY_CLIENT/)
    expect(reached).toEqual([])
    await context.close()
  })

  test("a page's images, requests, workers and frames that redirect never reach it", async () => {
    reached.length = 0
    const page = await guarded()
    await page.goto(at('pub'))
    await settle(page)
    expect(reached).toEqual([])
    expect(page.frames().some(frame => frame.url().includes('priv.test'))).toBe(false)
    await context.close()
  })

  test('a click, a script and a click inside another site’s frame that redirect stay off it', async () => {
    reached.length = 0
    const page = await guarded()
    await page.goto(at('pub'))
    await settle(page)
    await page.frame({ url: /other\.test.*\/frame$/ })!.click('#link')
    await settle(page)
    await page.click('#link')
    await settle(page)
    expect(page.url()).not.toContain('priv.test')
    await page.goto(at('pub', '/')).catch(() => {})
    await page.evaluate(() => { location.href = '/r/script' })
    await settle(page)
    expect(page.url()).not.toContain('priv.test')
    // Another site at the top first: its new process is watched too.
    await page.goto(at('other', '/frame'))
    await page.click('#link')
    await settle(page)
    expect(page.url()).not.toContain('priv.test')
    expect(reached).toEqual([])
    await context.close()
  })

  test('a window it opens that lands on a private address is closed', async () => {
    const page = await guarded()
    await page.goto(at('pub'))
    const [popup] = await Promise.all([
      page.waitForEvent('popup'),
      page.evaluate(url => void window.open(url), at('pub', '/r/popup')),
    ])
    // As adopt() does: the window is guarded when it appears, after its first load.
    await guardPage(context, popup, isPublic)
    await popup.waitForEvent('close', { timeout: 5_000 }).catch(() => {})
    expect(popup.isClosed() || !popup.url().includes('priv.test')).toBe(true)
    await context.close()
  })
})
