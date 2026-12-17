import { describe, expect, test } from 'bun:test'
import { compactSnapshot, isPrivateAddress, isPublicUrl, normalizeUrl, signInAgain, sitesCarried } from './golaamBrowser.js'

describe('only the public internet (OpenMuse’s rule)', () => {
  test('this computer, the home network and other private addresses', () => {
    for (const ip of ['127.0.0.1', '10.1.2.3', '192.168.0.1', '172.16.5.4', '169.254.1.1', '100.64.0.1', '0.0.0.0', '::1', 'fd00::1', 'fe80::1', '::ffff:192.168.1.1'])
      expect(isPrivateAddress(ip)).toBe(true)
    for (const ip of ['8.8.8.8', '104.16.1.1', '172.32.0.1', '2606:4700::1111']) expect(isPrivateAddress(ip)).toBe(false)
  })
  test('addresses: public http(s) only, a name that resolves privately is not', async () => {
    const resolve = async (host: string) => (host === 'sneaky.example' ? ['192.168.1.10'] : ['93.184.216.34'])
    expect(await isPublicUrl('https://jobs.bdjobs.com/x', resolve)).toBe(true)
    expect(await isPublicUrl('http://localhost:3737', resolve)).toBe(false)
    expect(await isPublicUrl('http://router.local', resolve)).toBe(false)
    expect(await isPublicUrl('http://192.168.0.1', resolve)).toBe(false)
    expect(await isPublicUrl('https://sneaky.example/', resolve)).toBe(false)
    expect(await isPublicUrl('file:///C:/Users/x', resolve)).toBe(false)
    expect(await isPublicUrl('not a url', resolve)).toBe(false)
  })
  test('an address without a scheme is https', () => {
    expect(normalizeUrl(' jobs.bdjobs.com ')).toBe('https://jobs.bdjobs.com')
    expect(normalizeUrl('http://x.test')).toBe('http://x.test')
  })
})

describe('the page, trimmed (OpenClaw’s way)', () => {
  const raw = [
    '- banner [ref=e1]:',
    '  - link [ref=e2] [cursor=pointer]:',
    '    - /url: https://news.ycombinator.com',
    '  - link "Show HN: a 4 kB browser" [ref=e3] [cursor=pointer]:',
    '    - /url: "item?id=1"',
    '  - generic [ref=e4]: 812 points',
    '  - textbox "Search" [ref=e5]: junior data analyst',
    '  - button "Search" [ref=e6] [cursor=pointer]',
    '  - heading "Top stories" [level=2] [ref=e7]',
    '  - button [ref=e8]',
  ].join('\n')
  test('one line per usable element, with its reference, and where links go', () => {
    expect(compactSnapshot(raw)).toBe([
      '[e2] link → https://news.ycombinator.com',
      '[e3] link "Show HN: a 4 kB browser" → item?id=1',
      '[e5] textbox "Search" = junior data analyst',
      '[e6] button "Search"',
      '[e7] heading "Top stories"',
      '',
    ].join('\n'))
  })
  test('query keeps lines with every word; full keeps everything', () => {
    expect(compactSnapshot(raw, { query: 'search button' })).toBe('[e6] button "Search"\n')
    expect(compactSnapshot(raw, { query: 'nothing here' })).toContain('Nothing on the page matches')
    expect(compactSnapshot(raw, { full: true })).toContain('generic [ref=e4]: 812 points')
  })
  test('too long: cut, and says how much more', () => {
    const many = Array.from({ length: 50 }, (_, i) => `- link "Story ${i}" [ref=e${i}]:\n  - /url: s${i}`).join('\n')
    const cut = compactSnapshot(many, { maxChars: 200 })
    expect(cut.length).toBeLessThan(300)
    expect(cut).toMatch(/… \d+ more; narrow it with query/)
  })
})

describe('acting asks (board 16)', () => {
  test('the question, in words', async () => {
    const { askText } = await import('./golaamBrowser.js')
    expect(askText({ action: 'click', element: 'Apply now', host: 'jobs.bdjobs.com' })).toBe('Click “Apply now” on jobs.bdjobs.com?')
    expect(askText({ action: 'type', element: 'Search', host: 'en.wikipedia.org', text: 'Dhaka' })).toBe('Type “Dhaka” into “Search” on en.wikipedia.org?')
    expect(askText({ action: 'select', element: 'Country', host: 'x.test', option: 'Bangladesh' })).toBe('Choose “Bangladesh” in “Country” on x.test?')
    expect(askText({ action: 'press', element: 'Enter', host: 'x.test', key: 'Enter' })).toBe('Press Enter on x.test?')
  })
  test('“Always on this site” covers the site and its subdomains, nothing else', async () => {
    const { siteAllowed } = await import('./golaamBrowser.js')
    expect(siteAllowed('jobs.bdjobs.com', ['bdjobs.com'])).toBe(true)
    expect(siteAllowed('bdjobs.com', ['bdjobs.com'])).toBe(true)
    expect(siteAllowed('evilbdjobs.com', ['bdjobs.com'])).toBe(false)
    expect(siteAllowed('bdjobs.com', ['jobs.bdjobs.com'])).toBe(false)
  })
  test('“Ask again” takes back exactly that site, in any case, and leaves the rest', async () => {
    const { withoutSite, siteAllowed } = await import('./golaamBrowser.js')
    const sites = ['bdjobs.com', 'github.com', 'jobs.example.com']
    expect(withoutSite(sites, ' GitHub.com ')).toEqual(['bdjobs.com', 'jobs.example.com'])
    expect(siteAllowed('gist.github.com', withoutSite(sites, 'github.com'))).toBe(false)
    // A parent's entry is not a subdomain's: removing example.com keeps jobs.example.com.
    expect(withoutSite(sites, 'example.com')).toEqual(sites)
  })
  test('only keys that move or confirm', async () => {
    const { KEYS } = await import('./golaamBrowser.js')
    for (const k of ['Enter', 'Tab', 'Escape', 'ArrowDown', 'PageDown', 'Space']) expect(KEYS.test(k)).toBe(true)
    for (const k of ['Control+w', 'F12', 'Alt+F4', 'Meta+l']) expect(KEYS.test(k)).toBe(false)
  })
  test('what a step does, in words, for the cards', async () => {
    const { actWords } = await import('./golaamBrowser.js')
    expect(actWords({ action: 'click', element: 'Place order' })).toBe('click “Place order”')
    expect(actWords({ action: 'type', element: 'Comment', text: 'hello' })).toBe('type “hello” into “Comment”')
    expect(actWords({ action: 'select', element: 'Country', option: 'UK' })).toBe('choose “UK” in “Country”')
    expect(actWords({ action: 'press', element: 'Enter', key: 'Enter' })).toBe('press Enter')
  })
})

describe('a step for real, read from the page itself (board H1)', () => {
  // The page as a browser builds it (Turndown's DOM): the same checks run inside Golaam's browser.
  const page = async (html: string) => {
    const domino = (await import('@mixmark-io/domino')).default as unknown as { createWindow: (html: string) => { document: Document } }
    return domino.createWindow(`<!doctype html><body>${html}`).document
  }
  const facts = async (html: string, action: string, key?: string) => {
    const { actFacts } = await import('./golaamBrowser.js')
    const doc = await page(html)
    return actFacts(doc.getElementById('t'), { action, key: key ?? null })
  }

  test('a button that sends its form to the site', async () => {
    expect((await facts('<form method="post"><input name="q"><button id="t">Place order</button></form>', 'click')).sendsForm).toBe(true)
    expect((await facts('<form method="POST"><input id="t" type="submit" value="Pay"></form>', 'click')).sendsForm).toBe(true)
    // The button's own method wins over its form's.
    expect((await facts('<form><button id="t" formmethod="post">Send</button></form>', 'click')).sendsForm).toBe(true)
  })

  test('a search only asks for results: not for real', async () => {
    expect((await facts('<form action="/search"><input id="t" name="q"></form>', 'press', 'Enter')).sendsForm).toBe(false)
    expect((await facts('<form method="get"><input name="q"><button id="t">Search</button></form>', 'click')).sendsForm).toBe(false)
  })

  test('buttons and links that send nothing', async () => {
    expect((await facts('<form method="post"><button id="t" type="button">More</button></form>', 'click')).sendsForm).toBe(false)
    expect((await facts('<a id="t" href="/item/1/delete">Delete</a>', 'click')).sendsForm).toBe(false)
    expect((await facts('<form method="post"><input id="t" type="checkbox"></form>', 'click')).sendsForm).toBe(false)
  })

  test('Enter, the form’s second door: in a field it sends the form, in a text area it is a new line', async () => {
    // One field and no button: Enter sends it (implicit submission).
    expect((await facts('<form method="post"><input id="t" name="c"></form>', 'press', 'Enter')).sendsForm).toBe(true)
    // A form with a send button: Enter in any of its fields sends it.
    expect((await facts('<form method="post"><input id="t"><input><button>Send</button></form>', 'type+submit')).sendsForm).toBe(true)
    // Two fields and no send button: Enter does nothing.
    expect((await facts('<form method="post"><input id="t"><input></form>', 'press', 'Enter')).sendsForm).toBe(false)
    expect((await facts('<form method="post"><textarea id="t"></textarea><button>Send</button></form>', 'type+submit')).sendsForm).toBe(false)
    // Typing alone sends nothing.
    expect((await facts('<form method="post"><input id="t"><button>Send</button></form>', 'type')).sendsForm).toBe(false)
  })

  test('Enter or Space on the send button presses it, the third door', async () => {
    expect((await facts('<form method="post"><button id="t">Send</button></form>', 'press', 'Enter')).sendsForm).toBe(true)
    expect((await facts('<form method="post"><button id="t">Send</button></form>', 'press', 'Space')).sendsForm).toBe(true)
    expect((await facts('<form method="post"><button id="t">Send</button></form>', 'press', 'Tab')).sendsForm).toBe(false)
  })

  test('card details: the page that takes them, and the field itself', async () => {
    const checkout = '<form method="post"><input id="n" autocomplete="cc-number"><input autocomplete="billing cc-csc"><button id="t">Pay</button></form>'
    expect(await facts(checkout, 'click')).toMatchObject({ cardFieldsOnPage: true, cardField: false })
    const { actFacts } = await import('./golaamBrowser.js')
    const doc = await page(checkout)
    expect(actFacts(doc.getElementById('n'), { action: 'type', key: null })).toMatchObject({ cardFieldsOnPage: true, cardField: true })
    expect((await facts('<form method="post"><input id="t" autocomplete="email"></form>', 'type')).cardFieldsOnPage).toBe(false)
  })

  test('the element’s name, kind and password field, as before', async () => {
    expect(await facts('<form method="post"><input id="t" type="password" autocomplete="current-password"></form>', 'type')).toMatchObject({ password: true, tag: 'input' })
    expect(await facts('<button id="t" aria-label="Close  dialog">x</button>', 'click')).toMatchObject({ name: 'Close dialog', tag: 'button', password: false })
  })
})

describe('Settings → Browser (board 19)', () => {
  test('signing out of a site clears its cookies and its parent domain’s, nothing wider', async () => {
    const { siteCookieDomains } = await import('./golaamBrowser.js')
    const re = siteCookieDomains('auth.wikimedia.org')
    for (const d of ['auth.wikimedia.org', '.wikimedia.org', 'wikimedia.org', 'login.wikimedia.org']) expect(re.test(d)).toBe(true)
    for (const d of ['wikipedia.org', 'evilwikimedia.org', 'org']) expect(re.test(d)).toBe(false)
    expect(siteCookieDomains('linkedin.com').test('.linkedin.com')).toBe(true)
    expect(siteCookieDomains('linkedin.com').test('com')).toBe(false)
  })
})

describe('Golaam’s own tabs, in a browser others share', () => {
  test('only tabs Golaam listed are its own; closing one takes it off', async () => {
    const { mkdtempSync, rmSync } = await import('node:fs')
    const { tmpdir } = await import('node:os')
    const { join } = await import('node:path')
    const { markOwnTab, ownTabIds } = await import('./golaamBrowser.js')
    const dir = mkdtempSync(join(tmpdir(), 'golaam-tabs-'))
    const file = join(dir, 'browser', 'tabs.json')
    try {
      expect([...ownTabIds(file)]).toEqual([])
      markOwnTab('a1b2c3d4', true, file)
      markOwnTab('e5f60718', true, file)
      markOwnTab('a1b2c3d4', true, file)
      expect([...ownTabIds(file)].sort()).toEqual(['a1b2c3d4', 'e5f60718'])
      markOwnTab('a1b2c3d4', false, file)
      expect([...ownTabIds(file)]).toEqual(['e5f60718'])
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

// Board "App browser panel" 5: the app's browser starts without the sign-ins of the one before it.
describe('sign in again, in the app', () => {
  const all = { 'github.com': 100, 'chatgpt.com': 300, 'mail.example.com': 200, 'news.example.org': 900 }
  test('the sites signed in to before the app came, newest first', () => {
    expect(signInAgain(all, 500)).toEqual(['chatgpt.com', 'mail.example.com', 'github.com'])
  })
  test('signed in again in the app (noted afresh, after it came): no longer listed', () => {
    expect(signInAgain({ ...all, 'github.com': 600 }, 500)).toEqual(['chatgpt.com', 'mail.example.com'])
  })
  test('the app never came (no first start noted): nothing to sign in to again', () => {
    expect(signInAgain(all, undefined)).toEqual([])
  })
})

// The app's first start carries the sign-ins of Golaam's browser before it (the user's choice, 2026-11-04).
describe('which sign-ins came over', () => {
  test('a site counts when its own cookies, or its parent domain\'s, came; never a look-alike', () => {
    const cookies = [{ domain: '.github.com' }, { domain: 'chatgpt.com' }, { domain: 'auth.example.org' }, { domain: '.notgithub.com' }]
    expect(sitesCarried(['github.com', 'chatgpt.com', 'mail.example.org', 'gitlab.com'], cookies)).toEqual(['github.com', 'chatgpt.com', 'mail.example.org'])
  })
  test('nothing came: nothing counts', () => {
    expect(sitesCarried(['github.com'], [])).toEqual([])
  })
})
