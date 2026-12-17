// Tests for the parts of Settings' Connect pages that need no page: what a row
// says, what the @ menu offers, the status bar's card, and how a failed
// request reads. The drawing itself is covered by the page probes.
import { afterEach, describe, expect, test } from 'bun:test'
import {
  modelOfMenu,
  statusWords,
  updateWords,
  whereIcon,
  whereWords,
  checkedWords,
  checkLine,
  connectionHealth,
  keyAlsoUsedBy,
  keyPlaceholder,
  mentionablesFrom,
  otherServiceFacts,
  otherServiceReady,
  postConnections,
  providerDeletedText,
  signInStep,
  webSignInText,
} from './connections.mjs'

const notion = { id: 'notion', label: 'Notion', purpose: 'Your notes', connected: true }
const gmail = { id: 'gmail', label: 'Gmail', purpose: 'Your mail', connected: false }
const higgsfield = { name: 'higgsfield', kind: 'web', where: 'mcp.higgsfield.ai', scope: 'user', signedIn: true, needsSignIn: true }
const locked = { name: 'locked', kind: 'web', where: 'example.com', scope: 'user', signedIn: false, needsSignIn: true }
const open = { name: 'open', kind: 'web', where: 'example.org', scope: 'user', signedIn: false, needsSignIn: false }
const program = { name: 'files', kind: 'program', where: 'npx', scope: 'project', signedIn: false, needsSignIn: false }

describe('servers added here or with golaam mcp add', () => {
  test('ready means a program, a server signed in to, or one that asks for no sign-in', () => {
    expect([higgsfield, locked, open, program].map(otherServiceReady)).toEqual([true, false, true, true])
  })

  test('each row says where it runs, its sign-in, and settings other than your own', () => {
    expect(otherServiceFacts(higgsfield)).toBe('mcp.higgsfield.ai · signed in')
    expect(otherServiceFacts(locked)).toBe('example.com')
    expect(otherServiceFacts(open)).toBe('example.org · no sign-in needed')
    expect(otherServiceFacts(program)).toBe('runs npx on this computer · project settings')
  })
})

describe('the @ menu', () => {
  test('offers connected services and ready servers, never one still waiting for a sign-in', () => {
    expect(mentionablesFrom([notion, gmail], [higgsfield, locked, program])).toEqual([
      { name: 'notion', description: 'Your notes' },
      { name: 'higgsfield', description: 'mcp.higgsfield.ai' },
      { name: 'files', description: 'runs on this computer' },
    ])
    expect(mentionablesFrom([])).toEqual([])
  })
})

describe("the status bar's card: does it all work (board 6)", () => {
  const ok = {
    accounts: [
      { id: 'claude', label: 'Claude (Anthropic)', connected: true },
      { id: 'chatgpt', label: 'ChatGPT', connected: false },
      { id: 'copilot', label: 'GitHub Copilot', connected: true },
      { id: 'local', label: 'Local models (Ollama)', connected: true },
    ],
    services: [
      { id: 'notion', label: 'Notion', added: false, signedIn: false, connected: false },
      { id: 'gmail', label: 'Gmail', added: false, signedIn: false, connected: false },
    ],
    otherServices: [higgsfield],
    keys: [
      { id: 'nvidia', label: 'NVIDIA NIM', group: 'Chat models', connected: true },
      { id: 'openai', label: 'OpenAI Platform API', group: 'Chat models', connected: false },
      { id: 'picture:cloudflare', group: 'Pictures', connected: true },
      { id: 'picture:fal', group: 'Pictures', connected: false },
      { id: 'serper', group: 'Web search', connected: true },
    ],
  }
  const telegramOk = { connected: true, owner: { name: 'Ada' } }

  test('all well: "Connected", and a row per page of Connect, each going to its page', () => {
    const health = connectionHealth(ok, { telegram: telegramOk, addons: 7, provider: 'anthropic' })
    expect(health).toMatchObject({ title: 'All connected', label: 'Connected', needs: [] })
    expect(health.rows).toEqual([
      { tab: 'accounts', name: 'Accounts & models', detail: '3 accounts · 1 chat key', state: 'ok' },
      { tab: 'phone', name: 'Your phone', detail: 'Telegram · online', state: 'ok' },
      { tab: 'plugins', name: 'Plugins', detail: '1 added · Notion, Gmail not connected', state: 'ok' },
      { tab: 'keys', name: 'Keys', detail: '2 of 3 saved', state: 'ok' },
      { tab: 'addons', name: 'Play add-ons', detail: '7 installed', state: 'ok' },
    ])
  })

  test('Telegram failing comes first, in its own words, with the page that fixes it', () => {
    const error = 'Telegram no longer accepts the bot’s token. Connect it again in Settings → Your phone.'
    const health = connectionHealth(ok, { telegram: { ...telegramOk, error }, addons: 7, provider: 'anthropic' })
    expect(health.title).toBe('1 needs you')
    expect(health.label).toBe('1 needs you')
    expect(health.needs).toEqual([{ title: 'Telegram is offline', text: error, tab: 'phone', action: 'Open Your phone' }])
    expect(health.rows[1]).toMatchObject({ detail: 'Telegram · offline', state: 'bad' })
  })

  test('the provider picked at the top cannot answer: signed out, or a key missing', () => {
    expect(connectionHealth(ok, { provider: 'chatgptweb' }).needs[0]).toEqual({
      title: 'ChatGPT can’t answer', text: 'It answers your chats. Sign in again on Accounts & models.', tab: 'accounts', action: 'Open Accounts & models',
    })
    expect(connectionHealth(ok, { provider: 'cloud:openai' }).needs[0]).toMatchObject({ title: 'OpenAI Platform API has no key', tab: 'accounts' })
    const claudeOut = { ...ok, accounts: ok.accounts.map(a => (a.id === 'claude' ? { ...a, connected: false } : a)) }
    expect(connectionHealth(claudeOut, { provider: 'anthropic' }).needs[0].text).toBe('It answers your chats. Sign in from the terminal, with /login.')
    // One not picked is not a problem: nothing asks it anything.
    expect(connectionHealth(ok, { provider: 'copilot' }).needs).toEqual([])
    expect(connectionHealth(ok, { provider: 'cloud:nvidia' }).needs).toEqual([])
  })

  test('a plugin you added that waits for its sign-in needs you, one each; Notion and Gmail not added do not', () => {
    const waiting = { ...ok, otherServices: [locked, { ...locked, name: 'elevenlabs' }], services: [{ ...ok.services[0], added: true, signedIn: false }, ok.services[1]] }
    const health = connectionHealth(waiting, { telegram: telegramOk, addons: 7, provider: 'anthropic' })
    expect(health.title).toBe('3 need you')
    expect(health.needs.map(n => n.title)).toEqual(['Notion needs you to sign in', 'locked needs you to sign in', 'elevenlabs needs you to sign in'])
    expect(health.needs.every(n => n.tab === 'plugins')).toBe(true)
    expect(health.rows[2]).toMatchObject({ detail: '3 added · Gmail not connected', state: 'bad' })
  })

  test('not set up is a hollow dot, never a problem; what could not be read says less, not something wrong', () => {
    const bare = { accounts: [], services: [], otherServices: [], keys: [] }
    const health = connectionHealth(bare, { telegram: { connected: false }, addons: 0 })
    expect(health.needs).toEqual([])
    expect(health.rows.map(r => [r.detail, r.state])).toEqual([
      ['0 accounts · 0 chat keys', 'off'], ['Not set up', 'off'], ['None added', 'off'], ['0 of 0 saved', 'off'], ['0 installed', 'off'],
    ])
    const unread = connectionHealth(ok, {})
    expect(unread.rows[1]).toMatchObject({ detail: 'Telegram', state: 'off' })
    expect(unread.rows[4]).toMatchObject({ detail: '', state: 'off' })
    expect(connectionHealth(ok, { telegram: { connected: true } }).rows[1]).toMatchObject({ detail: 'Telegram · not paired yet', state: 'off' })
  })
})

describe('removing a key', () => {
  test('names every other row that one key serves, and none that only shares a name', () => {
    const rows = [
      { id: 'gemini', label: 'Gemini', group: 'Chat models', keys: [{ name: 'GEMINI_API_KEY', set: true }] },
      { id: 'gemini-pictures', label: 'Gemini', group: 'Pictures', keys: [{ name: 'GEMINI_API_KEY', set: true }] },
      { id: 'unset', label: 'Other', group: 'Pictures', keys: [{ name: 'GEMINI_API_KEY', set: false }] },
      { id: 'groq', label: 'Groq', group: 'Chat models', keys: [{ name: 'GROQ_API_KEY', set: true }] },
    ]
    expect(keyAlsoUsedBy(rows, rows[0], ['GEMINI_API_KEY'])).toEqual(['Gemini (Pictures)'])
    expect(keyAlsoUsedBy(rows, rows[3], ['GROQ_API_KEY'])).toEqual([])
  })
})

describe('deleting a provider', () => {
  const entry = { id: 'cloudflare', label: 'Cloudflare', keys: [{ name: 'CLOUDFLARE_API_KEY', set: true }] }

  test('says when its key stays because something else reads it', () => {
    expect(providerDeletedText(entry, { ok: true, keyRemoved: false })).toBe('Deleted Cloudflare. Its key stays: something else uses it.')
    expect(providerDeletedText(entry, { ok: true, keyRemoved: true })).toBe('Deleted Cloudflare.')
  })

  test('says when the terminal was using it', () => {
    expect(providerDeletedText({ ...entry, keys: [] }, { ok: true, switchedToLocal: true }))
      .toBe('Deleted Cloudflare. The terminal was using it, so it now answers with local models.')
  })

  test("a failure shows the server's reason, or says what could not be done", () => {
    expect(providerDeletedText(entry, { ok: false, error: 'Not a custom provider.' })).toBe('Not a custom provider.')
    expect(providerDeletedText(entry, { ok: false })).toBe('Could not delete Cloudflare.')
  })
})

test('sign-in messages lose the terminal commands, which point nowhere on the page', () => {
  expect(webSignInText('Signed in to Copilot.\nRun `/model` to pick one.')).toBe('Signed in to Copilot.')
  expect(webSignInText(undefined)).toBe('')
})

describe('requests to the Connections routes', () => {
  const realFetch = globalThis.fetch
  afterEach(() => { globalThis.fetch = realFetch })
  const answer = (status, body) => async () => new Response(body, { status })

  test('send JSON, and hand back what the server says', async () => {
    let sent
    globalThis.fetch = async (url, init) => {
      sent = { url, method: init.method, type: init.headers['Content-Type'], body: JSON.parse(init.body) }
      return new Response('{"ok":true,"label":"Fireworks"}')
    }
    expect(await postConnections('/api/connections/provider', { action: 'add', name: 'fireworks' })).toEqual({ ok: true, label: 'Fireworks' })
    expect(sent).toEqual({ url: '/api/connections/provider', method: 'POST', type: 'application/json', body: { action: 'add', name: 'fireworks' } })
    expect(await signInStep('copilot', 'check')).toEqual({ ok: true, label: 'Fireworks' })
    expect(sent.body).toEqual({ account: 'copilot', step: 'check' })
  })

  test('a server that is gone, one started before an update, and one that says nothing each read plainly', async () => {
    for (const call of [() => postConnections('/api/connections/service', {}), () => signInStep('chatgpt', 'start')]) {
      globalThis.fetch = async () => { throw new TypeError('Failed to fetch') }
      expect((await call()).error).toMatch(/^Golaam-Web did not answer\./)
      globalThis.fetch = answer(404, 'Not found')
      expect((await call()).error).toMatch(/^Golaam-Web is still running the version from before this update\. Restart it/)
      globalThis.fetch = answer(500, 'oops')
      expect(await call()).toEqual({ ok: false, error: 'Golaam-Web answered 500 without saying why. Try again.' })
    }
  })
})

describe("the health card knows golaam-next's providers", () => {
  const data = (accounts, keys = []) => ({ accounts, keys, services: [], otherServices: [] });
  test('a signed-out Copilot or ChatGPT Web, picked in the menu, needs you', () => {
    const accounts = [{ id: 'copilot', label: 'GitHub Copilot', connected: false }, { id: 'chatgpt', label: 'ChatGPT Web', connected: false }];
    expect(connectionHealth(data(accounts), { provider: 'github-copilot' }).needs[0].title).toBe('GitHub Copilot can’t answer');
    expect(connectionHealth(data(accounts), { provider: 'chatgpt-web' }).needs[0].title).toBe('ChatGPT Web can’t answer');
  });

  test('a chat key row feeds its provider; OpenAI answers by a sign-in or a key, so either one is enough', () => {
    const plan = connected => ({ id: 'chatgpt-plan', label: 'ChatGPT Plus/Pro', connected });
    const key = connected => ({ id: 'openai', provider: 'openai', label: 'OpenAI Platform API', group: 'Chat models', keys: [], connected });
    expect(connectionHealth(data([plan(false)], [key(true)]), { provider: 'openai' }).needs).toEqual([]);
    expect(connectionHealth(data([plan(true)], [key(false)]), { provider: 'openai' }).needs).toEqual([]);
    expect(connectionHealth(data([plan(false)], [key(false)]), { provider: 'openai' }).needs.map(n => n.title)).toEqual(['ChatGPT Plus/Pro can’t answer', 'OpenAI Platform API has no key']);
    const nvidia = { id: 'nvidia', provider: 'nvidia', label: 'NVIDIA NIM', group: 'Chat models', keys: [], connected: false };
    expect(connectionHealth(data([], [nvidia]), { provider: 'nvidia' }).needs[0].title).toBe('NVIDIA NIM has no key');
  });
});

// Board E "Ready means it answers": what Check now found, on the card and each row.
describe('what Check now found', () => {
  const at = new Date(2026, 9, 28, 9, 41).getTime()
  const data = { accounts: [], services: [], otherServices: [], keys: [
    { id: 'nvidia', label: 'NVIDIA NIM', group: 'Chat models', connected: true, provider: 'nvidia' },
    { id: 'openrouter', label: 'OpenRouter', group: 'Chat models', connected: true, provider: 'openrouter' },
  ] }
  const checks = { at, results: {
    nvidia: { name: 'NVIDIA', ok: true, at, ms: 1200 },
    openrouter: { name: 'OpenRouter', ok: false, at, words: 'key refused' },
  } }
  test('a provider that did not answer needs you, and Accounts & models says which', () => {
    const health = connectionHealth(data, { provider: 'nvidia', checks })
    expect(health.title).toBe('1 needs you')
    expect(health.needs[0]).toMatchObject({ title: 'OpenRouter: key refused', tab: 'accounts', action: 'Open Accounts & models' })
    expect(health.rows[0]).toMatchObject({ detail: '0 accounts · 2 chat keys · OpenRouter: key refused', state: 'bad' })
  })
  test('the head: when it was checked, or not yet', () => {
    expect(checkedWords(checks)).toBe('Checked 09:41.')
    expect(checkedWords({ at: 0, results: {} })).toBe('Not checked yet.')
  })
  test('a row: answered when and how fast, or why not', () => {
    expect(checkLine(checks.results.nvidia)).toBe('answered 09:41 · 1.2 s')
    expect(checkLine(checks.results.openrouter)).toBe('key refused at 09:41')
    expect(checkLine(undefined)).toBe('')
  })
})

// Found live (board E): busy providers are not broken; a setup problem is said in its own words.
test('slow does not need you; a problem the provider names is shown in its words', () => {
  const at = new Date(2026, 9, 28, 11, 20).getTime()
  const data = { accounts: [], services: [], otherServices: [], keys: [{ id: 'g', label: 'Google', group: 'Chat models', connected: true, provider: 'google' }] }
  const checks = { at, results: {
    google: { name: 'Google', ok: false, at, kind: 'slow', words: 'slow: no answer in time' },
    gw: { name: 'Cloudflare AI Gateway', ok: false, at, kind: 'other', words: 'did not answer', message: 'CLOUDFLARE_GATEWAY_ID missing.' },
  } }
  const health = connectionHealth(data, { checks })
  expect(health.needs.map(n => n.title)).toEqual(['Cloudflare AI Gateway: did not answer'])
  expect(health.needs[0].text).toBe('It said: CLOUDFLARE_GATEWAY_ID missing. Fix it on Accounts & models.')
  expect(checkLine(checks.results.google)).toBe('slow: no answer in time at 11:20')
})

// Board "Where Golaam is working" v2: the button and the card's head say where Golaam works.
describe('where Golaam is working', () => {
  const calm = { label: 'Connected', title: 'All connected', needs: [] }
  test('online: "Online" in place of "Connected", and the model it thinks with', () => {
    const where = whereWords({ where: 'online', internet: 'online' }, { model: 'Nemotron Ultra' })
    expect(where).toMatchObject({ place: 'online', label: 'Online', title: 'Golaam is working online', line: 'It thinks with Nemotron Ultra, through the internet.' })
    expect(statusWords(calm, where)).toEqual({ label: 'Online', title: 'Golaam is working online', bad: false, needs: [] })
  })
  test('not known yet is online, never offline', () => {
    expect(whereWords({ where: 'online', internet: 'unknown' }).place).toBe('online')
  })
  test('on this computer: no internet needed; with none, says what waits, and stays calm', () => {
    expect(whereWords({ where: 'local', internet: 'online' }, { model: 'qwen3' }).line).toBe('It thinks with qwen3, here. No internet needed.')
    const off = whereWords({ where: 'local', internet: 'offline' }, { model: 'qwen3' })
    expect(off.line).toBe('It thinks with qwen3, here. No internet right now: web search, plugins and your phone wait for it.')
    expect(statusWords(calm, off)).toEqual({ label: 'On this computer', title: 'Golaam is working on this computer', bad: false, needs: [] })
  })
  test("online with no internet: Offline, can't work, and one step to this computer", () => {
    const ready = whereWords({ where: 'online', internet: 'offline' }, { localReady: true })
    expect(ready.need).toMatchObject({ title: 'No internet', action: 'Work on this computer', run: 'use-local' })
    expect(whereWords({ where: 'online', internet: 'offline' }).need).toMatchObject({ action: 'Set up Golaam on this computer', run: 'setup-local' })
    const words = statusWords({ label: '1 needs you', title: '1 needs you', needs: [{ title: 'Telegram is offline' }] }, ready)
    expect(words.label).toBe('Offline')
    expect(words.title).toBe('Golaam can’t work right now')
    expect(words.bad).toBe(true)
    expect(words.needs.map(n => n.title)).toEqual(['No internet', 'Telegram is offline'])
  })
  test('what needs you still shows as before; unknown where keeps the card as it was', () => {
    const needs = { label: '1 needs you', title: '1 needs you', needs: [{ title: 'x' }] }
    expect(statusWords(needs, whereWords({ where: 'online', internet: 'online' }))).toMatchObject({ label: '1 needs you', title: '1 needs you', bad: true })
    expect(statusWords(calm, null)).toEqual({ label: 'Connected', title: 'All connected', bad: false, needs: [] })
  })
  test('a newer Golaam: its row first after no internet, Update now; the button says Update ready, its dot stays calm', () => {
    expect(updateWords(null)).toBe(null)
    expect(updateWords({ available: false })).toBe(null)
    const win = updateWords({ available: true, closes: true, latest: { date: '2026-12-16' } })
    expect(win).toEqual({ title: 'A new Golaam is out (made 2026-12-16)', text: 'Golaam closes, updates and opens again: a few minutes. Your chats and settings stay.', action: 'Update now', run: 'update' })
    expect(updateWords({ available: true, closes: false, latest: {} }).text).toBe('Golaam updates and restarts by itself: a few minutes. Your chats and settings stay.')
    const where = whereWords({ where: 'online', internet: 'online' })
    expect(statusWords(calm, where, win)).toEqual({ label: 'Update ready', title: 'Golaam is working online', bad: false, needs: [win] })
    expect(statusWords(calm, null, win).title).toBe('A new Golaam is out (made 2026-12-16)')
    // What needs you still leads the button; the update row waits below no internet.
    expect(statusWords({ label: '1 needs you', title: '1 needs you', needs: [{ title: 'x' }] }, where, win)).toMatchObject({ label: '1 needs you', bad: true, needs: [win, { title: 'x' }] })
    const off = whereWords({ where: 'online', internet: 'offline' }, { localReady: true })
    expect(statusWords(calm, off, win).needs.map(n => n.title)).toEqual(['No internet', 'A new Golaam is out (made 2026-12-16)'])
    expect(statusWords(calm, off, win).label).toBe('Offline')
  })
  test('updating: the row says so, with no button', () => {
    const now = updateWords({ updating: true, closes: true })
    expect(now).toEqual({ title: 'Updating Golaam', text: 'Golaam closes now and opens again in a few minutes. Your chats and settings stay.', action: '', run: '' })
    expect(statusWords(calm, null, now).label).toBe('Updating')
  })
  // 2026-12-16, the first Mac: the update stopped, and the card said "Updating" for ever.
  test('an update that did not finish: the row says why, and Update now tries again', () => {
    const failed = updateWords({ available: true, updating: false, closes: false, failed: 'The update did not finish: x. This Golaam is unchanged.' })
    expect(failed).toEqual({ title: 'The update did not finish', text: 'The update did not finish: x. This Golaam is unchanged.', action: 'Update now', run: 'update' })
    expect(statusWords(calm, null, failed).label).toBe('Update ready')
  })
  test('an icon for each place, none for an unknown one', () => {
    for (const place of ['online', 'local', 'offline']) expect(whereIcon(place)).toContain('<svg')
    expect(whereIcon('elsewhere')).toBe('')
  })
})

// Found live 2026-12-15: the card said "It thinks with (not connected)" while the menu showed its placeholder.
describe('the model the card names', () => {
  test("the top menu's pick; nothing while it shows loading… or (no models)", () => {
    expect(modelOfMenu({ value: 'qwen2.5:7b', label: 'qwen2.5:7b' })).toEqual({ value: 'qwen2.5:7b', label: 'qwen2.5:7b' })
    expect(modelOfMenu({ disabled: true, value: '', label: 'loading…' })).toEqual({ value: '', label: '' })
    expect(modelOfMenu({ disabled: true, value: '(not connected)', label: '(not connected)' })).toEqual({ value: '', label: '' })
    expect(whereWords({ where: 'online', internet: 'online' }, { model: modelOfMenu({ disabled: true, value: 'x', label: '(no models)' }).label }).line).toBe('It thinks online, through the internet.')
  })
})

describe('keyPlaceholder: a key box never says keep a key that cannot answer (rehearsal, 15 Dec)', () => {
  const saved = { name: 'GEMINI_API_KEY', set: true }
  test('a new key: paste it here', () => {
    expect(keyPlaceholder({ name: 'GEMINI_API_KEY', set: false }, {})).toBe('paste it here')
  })
  test('a saved key that can answer: leave empty to keep it', () => {
    expect(keyPlaceholder(saved, { refused: false })).toBe('saved already: leave empty to keep it')
  })
  test('a key the service refused: paste it here', () => {
    expect(keyPlaceholder(saved, { refused: true })).toBe('paste it here')
  })
  test('the first setup right after a failed check: paste it here', () => {
    expect(keyPlaceholder(saved, {}, { again: true })).toBe('paste it here')
  })
})
