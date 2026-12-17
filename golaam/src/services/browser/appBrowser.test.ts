import { describe, expect, test } from 'bun:test'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { APP_FILE, createDoor, guardContext, readAppBrowser } from './appBrowser.mjs'

// Decision 0002: with the Golaam app open, its own Chromium is Golaam's browser. The app's
// window (Golaam's page, with its token) shares the DevTools connection with the browser's
// tabs, so Golaam's code may only ever see the tabs the app names (measured: probe2).

const dirWith = (content?: string) => {
  const dir = mkdtempSync(join(tmpdir(), 'gn-appbrowser-'))
  if (content !== undefined) writeFileSync(join(dir, APP_FILE), content)
  return dir
}
const good = JSON.stringify({ devtools: 51000, door: 51001, secret: 's3cret-0123456789abcdef', pid: 4242 })

describe('the app is the browser only while it is open', () => {
  test('no app file: no app', () => {
    expect(readAppBrowser(dirWith())).toBeUndefined()
  })
  test('the app named in the file is running: its browser', () => {
    expect(readAppBrowser(dirWith(good), { alive: pid => pid === 4242 })).toEqual({ devtools: 51000, door: 51001, secret: 's3cret-0123456789abcdef', pid: 4242 })
  })
  test('the app has gone (a crash left the file): no app', () => {
    expect(readAppBrowser(dirWith(good), { alive: () => false })).toBeUndefined()
  })
  test('a file that is not the app\'s: no app', () => {
    for (const bad of ['{', '[]', JSON.stringify({ devtools: 'x', door: 1, secret: 'abc', pid: 1 }), JSON.stringify({ devtools: 70000, door: 51001, secret: 's3cret-0123456789abcdef', pid: 4242 }), JSON.stringify({ devtools: 51000, door: 51001, secret: '', pid: 4242 })]) {
      expect(readAppBrowser(dirWith(bad), { alive: () => true })).toBeUndefined()
    }
  })
})

describe('the door: Golaam asks the app for tabs, with the app\'s secret', () => {
  test('the views, a new tab and closing one, each on 127.0.0.1 with the secret', async () => {
    const calls: { url: string; method: string; secret: string | null; body?: string }[] = []
    const fetchImpl = (async (url: string, init: RequestInit = {}) => {
      calls.push({ url, method: init.method ?? 'GET', secret: new Headers(init.headers).get('x-golaam-app'), body: init.body as string | undefined })
      const answer = url.endsWith('/views') ? { views: ['T1'] } : { targetId: 'T2' }
      return new Response(JSON.stringify(answer), { status: 200 })
    }) as unknown as typeof fetch
    const door = createDoor({ devtools: 51000, door: 51001, secret: 'abc', pid: 1 }, { fetchImpl })
    expect(await door.views()).toEqual(['T1'])
    expect(await door.newTab({ url: 'https://example.com/', hidden: true })).toBe('T2')
    await door.closeTab('T2')
    expect(calls.map(c => `${c.method} ${c.url}`)).toEqual([
      'GET http://127.0.0.1:51001/views',
      'POST http://127.0.0.1:51001/tabs',
      'DELETE http://127.0.0.1:51001/tabs/T2',
    ])
    expect(calls.every(c => c.secret === 'abc')).toBe(true)
    expect(JSON.parse(calls[1].body ?? '{}')).toEqual({ url: 'https://example.com/', hidden: true })
  })
  test('downloads: Golaam names the folder (its downloadsDir), the app saves there', async () => {
    const calls: { url: string; method: string; body?: string }[] = []
    const fetchImpl = (async (url: string, init: RequestInit = {}) => {
      calls.push({ url, method: init.method ?? 'GET', body: init.body as string | undefined })
      return new Response('{"ok":true}', { status: 200 })
    }) as unknown as typeof fetch
    await createDoor({ devtools: 1, door: 51001, secret: 'abc', pid: 1 }, { fetchImpl }).downloadsTo('C:/work/downloads')
    expect(calls).toEqual([{ url: 'http://127.0.0.1:51001/downloads', method: 'POST', body: JSON.stringify({ dir: 'C:/work/downloads' }) }])
  })
  test('a site\'s cookies: asked of the app, names only', async () => {
    const calls: { url: string; body?: string }[] = []
    const fetchImpl = (async (url: string, init: RequestInit = {}) => {
      calls.push({ url, body: init.body as string | undefined })
      return new Response(JSON.stringify({ cookies: [{ name: '__Secure-next-auth.session-token', domain: '.chatgpt.com', path: '/', expires: -1, httpOnly: true, secure: true }, null] }), { status: 200 })
    }) as unknown as typeof fetch
    const door = createDoor({ devtools: 1, door: 51001, secret: 'abc', pid: 1 }, { fetchImpl })
    expect((await door.cookies('https://chatgpt.com')).map(c => c.name)).toEqual(['__Secure-next-auth.session-token'])
    expect(calls).toEqual([{ url: 'http://127.0.0.1:51001/cookies', body: JSON.stringify({ urls: ['https://chatgpt.com'] }) }])
  })
  test('the sign-ins of the browser before the app: carried to the app in one request, a minute allowed', async () => {
    const calls: { url: string; body?: string; timed: boolean }[] = []
    const fetchImpl = (async (url: string, init: RequestInit = {}) => {
      calls.push({ url, body: init.body as string | undefined, timed: Boolean(init.signal) })
      return new Response('{"ok":true,"set":2,"refused":1}', { status: 200 })
    }) as unknown as typeof fetch
    const door = createDoor({ devtools: 1, door: 51001, secret: 'abc', pid: 1 }, { fetchImpl })
    const cookies = [{ name: 'a', value: '1', domain: '.github.com' }, { name: 'b', value: '2', domain: 'chatgpt.com' }, { name: 'c' }]
    expect(await door.setCookies(cookies)).toEqual({ set: 2, refused: 1 })
    expect(calls).toEqual([{ url: 'http://127.0.0.1:51001/cookies/set', body: JSON.stringify({ cookies }), timed: true }])
  })
  test('signing out and forgetting: the app clears its own storage (measured: clearCookies over DevTools left the cookie)', async () => {
    const calls: { url: string; body?: string }[] = []
    const fetchImpl = (async (url: string, init: RequestInit = {}) => {
      calls.push({ url, body: init.body as string | undefined })
      return new Response('{"ok":true,"cleared":2}', { status: 200 })
    }) as unknown as typeof fetch
    const door = createDoor({ devtools: 1, door: 51001, secret: 'abc', pid: 1 }, { fetchImpl })
    await door.clearCookies({ domain: /(^|\.)example\.com$/i })
    await door.clearCookies({ domain: 'chatgpt.com' })
    await door.clearCookies()
    await door.forget()
    expect(calls).toEqual([
      { url: 'http://127.0.0.1:51001/cookies/clear', body: JSON.stringify({ domain: { source: '(^|\\.)example\\.com$', flags: 'i' } }) },
      { url: 'http://127.0.0.1:51001/cookies/clear', body: JSON.stringify({ domain: 'chatgpt.com' }) },
      { url: 'http://127.0.0.1:51001/cookies/clear', body: JSON.stringify({ domain: null }) },
      { url: 'http://127.0.0.1:51001/forget', body: undefined },
    ])
  })
  test('a door that refuses is an error, never an empty list taken as "no tabs"', async () => {
    const door = createDoor({ devtools: 1, door: 2, secret: 'abc', pid: 1 }, { fetchImpl: (async () => new Response('no', { status: 403 })) as unknown as typeof fetch })
    await expect(door.views()).rejects.toThrow()
  })
})

describe('the guard: Golaam sees only the app\'s browser tabs', () => {
  const page = (name: string) => ({ name })
  const setup = (views: string[]) => {
    const appWindow = page('app window: Golaam\'s page with its token')
    const tab = page('a browser tab')
    const all = [appWindow, tab]
    const target = new Map<object, string>([[appWindow, 'W1'], [tab, 'T1']])
    const context = {
      pages: () => [...all],
      cookies: async () => { throw new Error('DevTools sees none of the app\'s cookies') },
      browser: () => 'the browser',
      newPage: async () => { throw new Error('Target.createTarget: Not supported') },
    }
    let made = 0
    const door = {
      views: async () => [...views],
      newTab: async () => { const p = page(`new tab ${++made}`); all.push(p); target.set(p, `N${made}`); views.push(`N${made}`); return `N${made}` },
      closeTab: async () => {},
      downloadsTo: async () => {},
      cookies: async (urls?: string | string[]) => [{ name: `session for ${urls}`, domain: 'chatgpt.com', path: '/', expires: -1, httpOnly: true, secure: true }],
      clearCookies: async () => {},
      setCookies: async () => ({ set: 0, refused: 0 }),
      forget: async () => {},
    }
    const guarded = guardContext(context as never, door, { targetIdOf: async (_c, p) => target.get(p as object) ?? '' })
    return { guarded, appWindow, tab }
  }

  test('before it has checked, it shows nothing (fails closed)', () => {
    const { guarded } = setup(['T1'])
    expect(guarded.pages()).toEqual([])
  })
  test('after a check, only the tabs the app names; never the app\'s own window', async () => {
    const { guarded, tab } = setup(['T1'])
    await guarded.refresh()
    expect(guarded.pages()).toEqual([tab] as never)
  })
  test('a new tab is asked of the app, and comes back checked', async () => {
    const { guarded } = setup(['T1'])
    const made = await guarded.newPage()
    expect((made as unknown as { name: string }).name).toBe('new tab 1')
    expect(guarded.pages().map(p => (p as unknown as { name: string }).name)).toContain('new tab 1')
  })
  // The user, 2026-11-10: "the theme turns light by itself while I'm using ChatGPT Web in the app".
  // Measured (a plain DevTools socket on Golaam's window): the app alone: dark; playwright attached as Golaam
  // attached: LIGHT; detached: dark; attached with noDefaults: dark. Playwright gives every page of a browser
  // it attaches to an emulated light colour scheme and "always focused", and in the app Golaam's own window
  // is one of those pages. With noDefaults it leaves pages alone; a tab Golaam opens (ChatGPT's hidden ones,
  // the Browser tool's) still gets "behaves as focused", as it always had.
  test('Golaam attaches to the app without playwright\'s defaults, so its own window keeps the system\'s theme', () => {
    const host = readFileSync(new URL('../chatgptWeb/browserHost.ts', import.meta.url), 'utf8')
    const attach = host.slice(host.indexOf('private async attachToApp('), host.indexOf('private async attachToApp(') + 900)
    expect(attach).toMatch(/connectOverCDP\(`http:\/\/127\.0\.0\.1:\$\{info\.devtools\}`, \{ timeout: ATTACH_TIMEOUT_MS, noDefaults: true \}\)/)
  })
  test('a tab Golaam opens behaves as focused; the app\'s own window and the tabs it did not open are never touched', async () => {
    const sent: [string, string, unknown][] = []
    const page = (name: string) => ({ name })
    const appWindow = page('app window')
    const all = [appWindow]
    const target = new Map<object, string>([[appWindow, 'W1']])
    const views: string[] = []
    const context = {
      pages: () => [...all],
      newCDPSession: async (p: { name: string }) => ({ send: async (method: string, params: unknown) => { sent.push([p.name, method, params]) }, detach: async () => { sent.push([p.name, 'detach', undefined]) } }),
    }
    const door = { views: async () => [...views], newTab: async () => { const p = page('new tab'); all.push(p); target.set(p, 'N1'); views.push('N1'); return 'N1' } }
    const guarded = guardContext(context as never, door as never, { targetIdOf: async (_c, p) => target.get(p as object) ?? '' })
    await guarded.refresh()
    const made = await guarded.newPage()
    expect((made as unknown as { name: string }).name).toBe('new tab')
    // Its session stays open: the setting lasts only as long as the session that made it.
    expect(sent).toEqual([['new tab', 'Emulation.setFocusEmulationEnabled', { enabled: true }]])
  })
  test('a tab that cannot take the setting still opens', async () => {
    const { guarded } = setup(['T1'])
    expect((await guarded.newPage() as unknown as { name: string }).name).toBe('new tab 1')
  })
  test('clearing cookies goes to the app, whoever asks (every sign-out in Golaam)', async () => {
    const { guarded } = setup(['T1'])
    const asked: unknown[] = []
    const door = { views: async () => ['T1'], newTab: async () => '', closeTab: async () => {}, downloadsTo: async () => {}, cookies: async () => [], clearCookies: async (o: unknown) => { asked.push(o) }, setCookies: async () => ({ set: 0, refused: 0 }), forget: async () => {} }
    const viaApp = guardContext({ pages: () => [], clearCookies: async () => { throw new Error('DevTools would leave the cookie') } } as never, door)
    await viaApp.clearCookies({ domain: /example/ })
    expect(asked).toEqual([{ domain: /example/ }])
    expect(guarded).toBeTruthy()
  })
  // Measured 2026-11-04: a page in the app set a cookie; context.cookies() over DevTools saw none, so
  // ChatGPT Web's "signed in yet?" (hasSessionCookie) could never say yes in the app.
  test('reading cookies asks the app (names only); adding them is refused, never put where the app does not look', async () => {
    const { guarded } = setup(['T1'])
    expect((await guarded.cookies('https://chatgpt.com')).map(c => c.name)).toEqual(['session for https://chatgpt.com'])
    await expect(guarded.addCookies([])).rejects.toThrow('keeps its own cookies')
  })
  test('everything else is the browser\'s own', () => {
    const { guarded } = setup(['T1'])
    expect((guarded as unknown as { browser(): string }).browser()).toBe('the browser')
  })
})
