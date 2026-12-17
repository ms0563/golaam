import { describe, expect, test } from 'bun:test'
import { BrowserRefusal, signedInSite, type ActAsk } from './golaamBrowser.js'
import { BROWSER_DESCRIPTION, browserPermission, browserShown, realReasons } from './browserTool.js'

const ASK: ActAsk = { tab: 'ab12', host: 'shop.example', action: 'click', element: 'Place order', kind: 'button', at: 1 }
const prepare = (more: Partial<ActAsk> = {}) => async () => ({ ...ASK, ...more })

describe('a step for real (board H1)', () => {
  test('its reasons: the model’s words, a form that sends, a page that takes card details', () => {
    expect(realReasons(ASK, '  places the order for £45.90 ')).toEqual(['Golaam says: places the order for £45.90'])
    expect(realReasons({ ...ASK, sendsForm: true, cardFields: true }, undefined)).toEqual([
      'It sends this page’s form to shop.example',
      'This page takes card details',
    ])
    expect(realReasons(ASK, '   ')).toEqual([])
    expect(realReasons(ASK, 'x'.repeat(400))[0].length).toBeLessThan(200)
  })

  test('asked even on a site the user said “Always on this site” for', async () => {
    const allowed = () => true
    expect(await browserPermission({ action: 'click', ref: 'e3' }, { prepare: prepare(), allowed })).toEqual({ behavior: 'allow' })
    expect(await browserPermission({ action: 'click', ref: 'e3', for_real: 'places the order' }, { prepare: prepare(), allowed })).toEqual({
      behavior: 'ask',
      question: 'Click “Place order” on shop.example?',
      what: 'click “Place order”',
      host: 'shop.example',
      real: ['Golaam says: places the order'],
    })
    const sends = await browserPermission({ action: 'click', ref: 'e3' }, { prepare: prepare({ sendsForm: true }), allowed })
    expect(sends).toMatchObject({ behavior: 'ask', real: ['It sends this page’s form to shop.example'] })
  })

  test('an ordinary step asks as before, with no reasons', async () => {
    expect(await browserPermission({ action: 'click', ref: 'e3' }, { prepare: prepare(), allowed: () => false })).toEqual({
      behavior: 'ask', question: 'Click “Place order” on shop.example?', what: 'click “Place order”', host: 'shop.example', real: [],
    })
  })

  test('reading never asks; a password or card field is refused', async () => {
    expect(await browserPermission({ action: 'open', url: 'https://shop.example', for_real: 'nothing' }, { prepare: prepare(), allowed: () => false })).toEqual({ behavior: 'allow' })
    const refuse = (message: string) => async () => { throw new BrowserRefusal(message) }
    expect(await browserPermission({ action: 'type', ref: 'e1', text: '4242' }, { prepare: refuse('That is a card details field. Golaam never types card details.'), allowed: () => true })).toEqual({ behavior: 'deny', message: 'That is a card details field. Golaam never types card details.' })
    expect(await browserPermission({ action: 'type', ref: 'e1', text: 'x' }, { prepare: refuse('That is a password field.'), allowed: () => true })).toMatchObject({ behavior: 'deny' })
  })

  test('a background task’s One last look: the site, what it will do and why, the ringed picture', () => {
    const ask = { ...ASK, sendsForm: true }
    expect(browserShown({ action: 'click', real: ['Golaam says: places the order', 'It sends this page’s form to shop.example'] }, ask, tab => `/shots/${tab}.jpg`)).toEqual({
      where: 'shop.example',
      detail: 'Click “Place order” on shop.example? · Golaam says: places the order · It sends this page’s form to shop.example',
      pictureFrom: '/shots/ab12.jpg',
    })
    expect(browserShown({ action: 'click' }, null, () => 'x')).toBeUndefined()
  })

  test('the model is told to say so, and to send email with Mail', () => {
    expect(BROWSER_DESCRIPTION).toContain('for_real')
    expect(BROWSER_DESCRIPTION).toMatch(/Mail/)
  })
})

// Security review H2: Golaam's "for real" check sees old-style forms and the AI's own words, not a
// modern site's JavaScript buttons (Send, Transfer, Delete). So a click on a site you are signed in to
// is marked, and asks even in Bypass (plugins/browser.mjs, opencode-modes.mjs, Claude on the plan).
describe('a step on a site you are signed in to (security H2)', () => {
  test('marked signed in; "Always on this site" still goes through', async () => {
    const signedIn = (host: string) => host === 'shop.example'
    expect(await browserPermission({ action: 'click', ref: 'e3' }, { prepare: prepare(), allowed: () => false, signedIn })).toEqual({
      behavior: 'ask', question: 'Click “Place order” on shop.example?', what: 'click “Place order”', host: 'shop.example', real: [], signedIn: true,
    })
    expect(await browserPermission({ action: 'click', ref: 'e3' }, { prepare: prepare(), allowed: () => true, signedIn })).toEqual({ behavior: 'allow' })
    expect(await browserPermission({ action: 'click', ref: 'e3' }, { prepare: prepare(), allowed: () => false, signedIn: () => false })).not.toHaveProperty('signedIn')
  })
  test('which sites count: the one signed in to, its subdomains, and its family (accounts.google.com → mail.google.com)', () => {
    const sites = ['accounts.google.com', 'github.com', 'bbc.co.uk', 'login.example.co.uk']
    for (const host of ['mail.google.com', 'accounts.google.com', 'google.com', 'github.com', 'gist.github.com', 'news.bbc.co.uk', 'shop.example.co.uk', 'WWW.GitHub.com']) {
      expect(signedInSite(host, sites)).toBe(true)
    }
    for (const host of ['evil-github.com', 'github.com.evil.example', 'example.com', 'other.co.uk', 'co.uk', 'google.evil.example', '']) {
      expect(signedInSite(host, sites)).toBe(false)
    }
  })
})
