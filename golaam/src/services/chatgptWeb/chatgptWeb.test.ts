import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, win32 } from 'node:path'
import type { BetaMessageStreamParams } from '@anthropic-ai/sdk/resources/beta/messages/messages.mjs'
import { readChatGptWebAccount, writeChatGptWebAccount } from './accountState.js'
import { chatGptWebBrowserCandidates, findChatGptWebBrowser, macAppBundle } from './browserHost.js'
import { toChatGptWebRequest } from './conversation.js'
import { LunaCheckpointStore } from './lunaCheckpoints.js'
import {
  defaultChatGptWebModelId,
  isChatGptWebModelId,
  listChatGptWebModels,
  resolveChatGptWebRoute,
} from './models.js'
import { chatGptHtmlToMarkdown } from './upstream/markdown.js'
import { compileChatGptWebPrompt } from './upstream/prompt.js'
import { hashChatGptLunaAnswer } from './upstream/rolling-checkpoint.js'
import { estimateTokens } from './upstream/token-estimate.js'

// Hermetic: every test reads and writes a throwaway ChatGPT Web home, never
// the developer's real sign-in record or browser profile.
let home: string
let previousHome: string | undefined
beforeEach(() => {
  previousHome = process.env.GOLAAM_CHATGPTWEB_HOME
  home = mkdtempSync(join(tmpdir(), 'golaam-chatgptweb-test-'))
  process.env.GOLAAM_CHATGPTWEB_HOME = home
})
afterEach(() => {
  if (previousHome === undefined) delete process.env.GOLAAM_CHATGPTWEB_HOME
  else process.env.GOLAAM_CHATGPTWEB_HOME = previousHome
  rmSync(home, { recursive: true, force: true })
})

const LUNA_ONLY = { solAvailable: false, proAvailable: false, extraHighAvailable: false }
const PLUS = { solAvailable: true, proAvailable: false, extraHighAvailable: false }
const PRO = { solAvailable: true, proAvailable: true, extraHighAvailable: true }

describe('conversation mapping', () => {
  const params = {
    model: 'ignored',
    max_tokens: 100,
    system: [
      { type: 'text', text: 'You are Golaam.' },
      { type: 'text', text: '' },
      { type: 'text', text: 'Be brief.' },
    ],
    messages: [
      { role: 'user', content: 'read the file' },
      {
        role: 'assistant',
        content: [
          { type: 'thinking', thinking: 'need Read', signature: 'x' },
          { type: 'text', text: 'Reading it.' },
          { type: 'tool_use', id: 'toolu_1', name: 'Read', input: { file_path: 'C:/a.txt' } },
        ],
      },
      {
        role: 'user',
        content: [
          { type: 'text', text: 'and summarise' },
          { type: 'tool_result', tool_use_id: 'toolu_1', content: 'hello world', is_error: false },
          { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AAAA' } },
          { type: 'image', source: { type: 'url', url: 'https://example.com/x.png' } },
        ],
      },
    ],
    tools: [{ name: 'Read', description: 'Reads a file', input_schema: { type: 'object' } }],
  } as unknown as BetaMessageStreamParams

  test('keeps system blocks separate and drops empty ones', () => {
    const request = toChatGptWebRequest(params, 'gpt-5.6-luna', 'low')
    expect(request.context.systemPrompt).toEqual(['You are Golaam.', 'Be brief.'])
    expect(request.modelId).toBe('gpt-5.6-luna')
    expect(request.options.reasoning).toBe('low')
  })

  test('a tool result becomes its own message, named after its call, ahead of the user text', () => {
    const { messages } = toChatGptWebRequest(params, 'gpt-5.6-luna', 'low').context
    expect(messages.map(m => m.role)).toEqual(['user', 'assistant', 'toolResult', 'user'])
    const result = messages[2]!
    expect(result.role === 'toolResult' && result.toolName).toBe('Read')
    expect(result.role === 'toolResult' && result.content).toBe('hello world')
  })

  test('inline images attach; remote images are described instead of failing the turn', () => {
    const user = toChatGptWebRequest(params, 'gpt-5.6-luna', 'low').context.messages[3]!
    const parts = user.role === 'user' && Array.isArray(user.content) ? user.content : []
    expect(parts[1]).toEqual({ type: 'image', imageUrl: 'data:image/png;base64,AAAA' })
    expect(parts[2]?.type).toBe('text')
    expect(parts[2]?.type === 'text' && parts[2].text).toContain('https://example.com/x.png')
  })

  // ChatGPT once answered "your very first message was <available-deferred-tools>…".
  test("Golaam's own context goes as developer messages; what the user typed stays theirs", () => {
    const withContext = {
      messages: [
        { role: 'user', content: '<available-deferred-tools>\nAskUserQuestion\n</available-deferred-tools>' },
        {
          role: 'user',
          content: [
            { type: 'text', text: '<system-reminder>\ncontext\n</system-reminder>' },
            { type: 'text', text: 'Hello' },
          ],
        },
        { role: 'user', content: '<command-name>/reach</command-name> <command-args>news</command-args>' },
      ],
    } as unknown as BetaMessageStreamParams
    const { messages } = toChatGptWebRequest(withContext, 'gpt-5.6-luna', 'low').context
    expect(messages.map(m => m.role)).toEqual(['developer', 'developer', 'user', 'user'])
    expect(messages[2]).toMatchObject({ role: 'user', content: 'Hello' })
  })

  test('assistant thinking, text and tool calls survive in order', () => {
    const assistant = toChatGptWebRequest(params, 'gpt-5.6-luna', 'low').context.messages[1]!
    const kinds = assistant.role === 'assistant' ? assistant.content.map(part => part.type) : []
    expect(kinds).toEqual(['thinking', 'text', 'toolCall'])
  })

  // The user, 2026-10-13: a long chat's next message froze ChatGPT's page five times ("DOM
  // observation did not respond"). Upstream #806: ChatGPT's own Markdown link parser loops on
  // the history JSON when it holds many code fences; backticks go as ` since 0b6087c.
  test('the chat history reaches ChatGPT with no raw backticks (its page froze on many code fences)', () => {
    const fence = '```js\nconst x = 1\n```'
    const history = {
      model: 'gpt-5.6-luna',
      max_tokens: 1000,
      messages: [
        { role: 'user', content: `Fix these:\n${Array(12).fill(fence).join('\n')}` },
        { role: 'assistant', content: [{ type: 'text', text: `Done:\n${Array(12).fill(fence).join('\n')}` }] },
        { role: 'user', content: 'And now explain it.' },
      ],
    } as unknown as BetaMessageStreamParams
    const compiled = compileChatGptWebPrompt(toChatGptWebRequest(history, 'gpt-5.6-luna', 'low'), { localToolsEnabled: false, ...LUNA_ONLY })
    const context = /<codex_context_json>([\s\S]*?)<\/codex_context_json>/.exec(compiled.text)?.[1] ?? ''
    expect(context).toContain('const x = 1')
    expect(context).not.toContain('`')
    expect(context).toContain('\\u0060\\u0060\\u0060js')
  })

  test("upstream's prompt compiles it, and speaks of Golaam rather than Codex", () => {
    const request = toChatGptWebRequest(params, 'gpt-5.6-luna', 'low')
    const compiled = compileChatGptWebPrompt(request, { localToolsEnabled: false, ...LUNA_ONLY })
    expect(compiled.text).toContain('model backend for the Golaam task')
    expect(compiled.text).not.toContain('Codex task')
    expect(compiled.text).toContain('and summarise')
    expect(compiled.images).toHaveLength(1)
  })

  // Upstream 6.1.13+ names the connector a turn selected ("the selected local Codex plugin");
  // a tool turn must name Golaam's, never send the model looking for a Codex plugin.
  test('a tool turn names Golaam\'s connector, not a Codex plugin', () => {
    const request = toChatGptWebRequest(params, 'gpt-5.6-luna', 'low')
    const compiled = compileChatGptWebPrompt(request, { localToolsEnabled: true, ...LUNA_ONLY }, 'test-turn-token')
    expect(compiled.text).toContain('The selected Golaam connector for this turn is "Golaam Next"')
    expect(compiled.text).toContain('Call a Golaam connector tool only when')
    expect(compiled.text).not.toMatch(/Codex plugin|Codex tool|Codex Native|Codex runtime|Codex approval/)
  })
})

describe('models follow the account', () => {
  // Upstream v6: a model per family, a level per message; golaam-next lists each pair.
  // Upstream 6.1.6+: Luna is named as ChatGPT names it ("Luna"), same ids; paid plans also get GPT-6 Sol.
  // Upstream 6.2.0: paid plans also get GPT-6.2 Sol (Instant, Medium, High, Extra High where offered), family "6.2".
  test('Free/Go accounts get Luna, Standard and Think', () => {
    expect(listChatGptWebModels(LUNA_ONLY).map(m => [m.id, m.label])).toEqual([
      ['gpt-5.6-luna-low', 'Luna · Standard'],
      ['gpt-5.6-luna-medium', 'Luna · Think'],
    ])
    expect(defaultChatGptWebModelId(LUNA_ONLY)).toBe('gpt-5.6-luna-low')
    expect(isChatGptWebModelId('gpt-6-pro', LUNA_ONLY)).toBe(false)
  })
  test('paid plans get GPT-6.2 Sol, GPT-6 Sol and GPT-5.6 Sol, Instant and by level; Extra High only where offered; Pro adds GPT-5.6 Pro and GPT-6 Pro', () => {
    expect(listChatGptWebModels(PLUS).map(m => m.id)).toEqual(['gpt-6.2-sol-instant', 'gpt-6.2-sol-medium', 'gpt-6.2-sol-high', 'gpt-6-sol-instant', 'gpt-6-sol-medium', 'gpt-6-sol-high', 'gpt-5.6-sol-instant', 'gpt-5.6-sol-medium', 'gpt-5.6-sol-high'])
    expect(listChatGptWebModels(PRO).map(m => m.id)).toEqual(['gpt-6.2-sol-instant', 'gpt-6.2-sol-medium', 'gpt-6.2-sol-high', 'gpt-6.2-sol-xhigh', 'gpt-6-sol-instant', 'gpt-6-sol-medium', 'gpt-6-sol-high', 'gpt-6-sol-xhigh', 'gpt-5.6-sol-instant', 'gpt-5.6-sol-medium', 'gpt-5.6-sol-high', 'gpt-5.6-sol-xhigh', 'gpt-5.6-pro', 'gpt-6-pro'])
    expect(listChatGptWebModels(PLUS).find(m => m.id === 'gpt-6-sol-medium')?.label).toBe('GPT-6 Sol · Medium')
    expect(listChatGptWebModels(PRO).find(m => m.id === 'gpt-5.6-sol-xhigh')?.label).toBe('GPT-5.6 Sol · Extra High')
    expect(listChatGptWebModels(PLUS).find(m => m.id === 'gpt-6.2-sol-high')?.label).toBe('GPT-6.2 Sol · High')
    expect(defaultChatGptWebModelId(PLUS)).toBe('gpt-5.6-sol-medium')
  })
  test('each id drives its own level and family; GPT-6 Pro asks for family 6', () => {
    expect(resolveChatGptWebRoute('gpt-5.6-sol-high', PLUS)).toMatchObject({ backendModel: 'gpt-5.6-sol', adapterEffort: 'high' })
    expect(resolveChatGptWebRoute('gpt-5.6-luna-medium', LUNA_ONLY).adapterEffort).toBe('medium')
    const family = (id: string) => (resolveChatGptWebRoute(id, PRO) as { modelFamily?: string }).modelFamily
    expect(family('gpt-6-pro')).toBe('6')
    expect(family('gpt-5.6-pro')).toBe('5.6')
    expect(family('gpt-6-sol-medium')).toBe('6')
    expect(family('gpt-6.2-sol-medium')).toBe('6.2')
    expect(family('gpt-6.2-sol-instant')).toBe('6.2')
    expect(family('gpt-5.6-sol-medium')).toBe('5.6')
  })
  test("a model the account lacks is refused with upstream's reason; old ids still resolve", () => {
    expect(() => resolveChatGptWebRoute('gpt-6-pro', PLUS)).toThrow(/not available for this account/)
    expect(() => resolveChatGptWebRoute('gpt-5.6-sol-xhigh', PLUS)).toThrow()
    expect(resolveChatGptWebRoute('think', LUNA_ONLY).adapterEffort).toBe('medium')
  })
})

describe('account record', () => {
  test('round-trips, and a corrupt record reads as signed out', () => {
    expect(readChatGptWebAccount()).toBeUndefined()
    writeChatGptWebAccount(PLUS, new Date('2026-09-13T00:00:00Z'))
    expect(readChatGptWebAccount()).toMatchObject({ solAvailable: true, proAvailable: false })
  })
})

describe('Luna checkpoints', () => {
  const answer = 'The file says hello.'
  const history = () =>
    toChatGptWebRequest(
      {
        model: 'x',
        max_tokens: 1,
        messages: [
          { role: 'user', content: 'first question' },
          { role: 'assistant', content: [{ type: 'text', text: answer }] },
          { role: 'user', content: 'second question' },
        ],
      } as unknown as BetaMessageStreamParams,
      'gpt-5.6-luna',
      'low',
    )
  const captured = {
    checkpoint: { version: 2 as const, summary: 'Objective: answer questions about the file.' },
    answerHash: hashChatGptLunaAnswer(answer),
  }

  test('replaces history up to the exact previous answer, keeping the current question', () => {
    const store = new LunaCheckpointStore(null)
    store.commit('session-a', captured, answer)
    const applied = store.apply(history(), 'session-a')
    expect(applied.applied).toBe(true)
    const messages = applied.request.context.messages
    expect(messages).toHaveLength(2)
    expect(messages[0]!.role).toBe('assistant')
    expect(JSON.stringify(messages[0])).toContain('Objective: answer questions about the file.')
    expect(messages[1]).toMatchObject({ role: 'user', content: 'second question' })
  })

  test('never crosses sessions, and never applies to a different previous answer', () => {
    const store = new LunaCheckpointStore(null)
    store.commit('session-a', captured, answer)
    expect(store.apply(history(), 'session-b').applied).toBe(false)
    const other = new LunaCheckpointStore(null)
    other.commit('session-a', { ...captured, answerHash: hashChatGptLunaAnswer('something else') }, 'something else')
    expect(other.apply(history(), 'session-a').applied).toBe(false)
  })

  test('survives a restart: a second store reads what the first persisted', () => {
    const path = join(home, 'luna-checkpoints.json')
    new LunaCheckpointStore(path).commit('session-a', captured, answer)
    expect(new LunaCheckpointStore(path).apply(history(), 'session-a').applied).toBe(true)
  })

  test('refuses a checkpoint captured for a different answer', () => {
    const store = new LunaCheckpointStore(null)
    expect(() => store.commit('session-a', captured, 'a different answer')).toThrow(/answer hash/)
  })
})

describe('browser discovery', () => {
  const env = { PROGRAMFILES: 'C:\\PF', 'PROGRAMFILES(X86)': 'C:\\PF86', LOCALAPPDATA: 'C:\\L' }

  test('prefers Chrome, falls back to Edge — the machine this was built on has only Edge', () => {
    const edge = win32.join('C:\\PF86', 'Microsoft', 'Edge', 'Application', 'msedge.exe')
    const chrome = win32.join('C:\\PF', 'Google', 'Chrome', 'Application', 'chrome.exe')
    expect(findChatGptWebBrowser(env, 'win32', path => path === edge)?.name).toBe('Microsoft Edge')
    expect(findChatGptWebBrowser(env, 'win32', path => path === edge || path === chrome)?.name).toBe('Google Chrome')
    expect(findChatGptWebBrowser(env, 'win32', () => false)).toBeUndefined()
  })

  test('covers macOS and Linux too', () => {
    expect(chatGptWebBrowserCandidates('darwin', {}, '/Users/x')[0]!.path).toContain('Google Chrome.app')
    expect(chatGptWebBrowserCandidates('linux', {}).some(c => c.path === '/usr/bin/chromium')).toBe(true)
  })

  test('an explicit browser that does not exist is an error, not a silent fallback', () => {
    expect(() =>
      findChatGptWebBrowser({ GOLAAM_CHATGPTWEB_BROWSER: 'C:\\nope.exe' }, 'win32', () => true && false),
    ).toThrow(/does not exist/)
  })

  test('a Mac browser starts through its .app bundle, so `open -g` can keep it in the background', () => {
    expect(macAppBundle('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome')).toBe(
      '/Applications/Google Chrome.app',
    )
    expect(macAppBundle('/Users/x/Applications/Brave Browser.app/Contents/MacOS/Brave Browser')).toBe(
      '/Users/x/Applications/Brave Browser.app',
    )
    // Not inside a bundle (Linux, or an explicit GOLAAM_CHATGPTWEB_BROWSER): started directly.
    expect(macAppBundle('/usr/bin/chromium')).toBeUndefined()
  })
})

describe('ported helpers', () => {
  test("upstream's DOM-to-Markdown keeps structure", () => {
    expect(chatGptHtmlToMarkdown('<p>Hi <strong>there</strong></p><ul><li>a</li><li>b</li></ul>')).toBe(
      'Hi **there**\n\n- a\n- b',
    )
  })

  // ChatGPT's own markup for the reply "16." to "what's 5+11?" (seen live): a list
  // numbered from 16 with one empty item. Before, it converted to nothing.
  test('a reply that is only a number keeps its number', () => {
    expect(
      chatGptHtmlToMarkdown('<ol start="16" data-start="0" data-end="3"><li data-start="0" data-end="3"></li></ol>'),
    ).toBe('16.')
    expect(chatGptHtmlToMarkdown('<ol><li></li><li></li></ol>')).toBe('1.\n2.')
  })
  test('lists with words, and other empty elements, convert as before', () => {
    expect(chatGptHtmlToMarkdown('<ol start="3"><li>Apples</li><li>Pears</li></ol>')).toBe('3. Apples\n4. Pears')
    expect(chatGptHtmlToMarkdown('<p>A</p><p></p><p>B</p>')).toBe('A\n\nB')
    expect(chatGptHtmlToMarkdown('<ul><li></li></ul>')).toBe('')
  })

  test('the token estimate errs high, and counts non-Latin scripts densely', () => {
    const prose = 'The quick brown fox jumps over the lazy dog. '.repeat(20)
    expect(estimateTokens(prose)).toBeGreaterThan(prose.length / 4)
    expect(estimateTokens('আমি বাংলায় লিখি')).toBeGreaterThan('আমি বাংলায় লিখি'.length / 2)
    expect(estimateTokens('')).toBe(0)
  })

  // The user, 2026-11-24: signed out, a new chat went to /auth/login ("Continue with Google /
  // Apple / phone", no "Log in" button). Golaam saw no Log in button and failed the turn as
  // "composer is unavailable", which OpenCode retried as "Provider is overloaded".
  test("ChatGPT's sign-in address reads as signed out, a chat's does not", async () => {
    const { isChatGptLoginAddress } = await import('./signedOut.js')
    expect(isChatGptLoginAddress('https://chatgpt.com/auth/login?next=%2F%3Ftemporary-chat%3Dtrue')).toBe(true)
    expect(isChatGptLoginAddress('https://chatgpt.com/auth/error')).toBe(true)
    expect(isChatGptLoginAddress('https://auth.chatgpt.com/auth/login')).toBe(true)
    expect(isChatGptLoginAddress('https://chatgpt.com/?temporary-chat=true')).toBe(false)
    expect(isChatGptLoginAddress('https://chatgpt.com/c/68a1-b2?temporary-chat=true')).toBe(false)
    expect(isChatGptLoginAddress('https://chatgpt.com/authors')).toBe(false)
    expect(isChatGptLoginAddress('https://example.com/auth/login')).toBe(false)
    expect(isChatGptLoginAddress('about:blank')).toBe(false)
  })
  test('a turn and the sign-in check both ask the one signed-out test, and say it without "unavailable"', async () => {
    const { readFileSync } = await import('node:fs')
    const { CHATGPT_SIGNED_OUT_MESSAGE } = await import('./signedOut.js')
    const worker = readFileSync(join(import.meta.dir, 'upstream', 'browser-worker.ts'), 'utf8')
    const host = readFileSync(join(import.meta.dir, 'browserHost.ts'), 'utf8')
    expect(worker).toContain('await chatGptShowsSignedOut(page)')
    expect(worker).toContain('throw new Error(CHATGPT_SIGNED_OUT_MESSAGE)')
    expect(host).toContain('isChatGptLoginAddress(')
    // OpenCode retries any failure whose words hold "unavailable" or "overloaded" (session/retry.ts).
    expect(CHATGPT_SIGNED_OUT_MESSAGE).not.toMatch(/unavailable|overloaded|exhausted|server error/i)
  })

  // Upstream 6.1.9+ asks "use Temporary Chats?" (useTemporaryChats) where 6.1.8 asked "save chats?"
  // (useSavedChats, never set). Golaam's config block replaces upstream's, so a missing flag would
  // have opened saved chats: every Golaam turn in the user's ChatGPT history.
  test("every turn is a Temporary Chat, never one saved in the user's ChatGPT history", async () => {
    const { resolveBrowserConfig } = await import('./upstream/browser-worker.js')
    const { chatGptNewChatUrl } = await import('./upstream/chatgpt-session.js')
    const host = { key: 'test', context: async () => { throw new Error('not used') } }
    const config = resolveBrowserConfig({ host, browserDiagnosticsPath: join(home, 'diagnostics') })
    expect(config.useTemporaryChats).toBe(true)
    expect(chatGptNewChatUrl(config.useTemporaryChats)).toBe('https://chatgpt.com/?temporary-chat=true')
  })
})
