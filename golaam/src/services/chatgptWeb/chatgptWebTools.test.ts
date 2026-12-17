import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type {
  BetaMessageParam,
  BetaMessageStreamParams,
} from '@anthropic-ai/sdk/resources/beta/messages/messages.mjs'
import { quoteWindowsArgument } from './browserHost.js'
import { bridgeToolsOf, toolResultsOf } from './conversation.js'
import { GOLAAM_CONNECTOR_TOOLS, toBridgeRequest } from './mcpServer.js'
import { conversationFingerprint, historyThroughLastAnswer } from './retainedChats.js'
import {
  type BridgeAnswer,
  ChatGptToolBridgeServer,
  ChatGptToolTurn,
  openTurnDigests,
  turnRegistrationPath,
} from './toolBridge.js'
import { connectorCommand, parseTunnelStatus } from './tunnel.js'
import {
  chatGptWebToolsEnabled,
  isOpenAiApiKey,
  isTunnelId,
  lastConnectorDiscovery,
  recordConnectorDiscovery,
  saveTunnelKey,
  writeTunnelSetup,
} from './tunnelSetup.js'

// Hermetic: a throwaway ChatGPT Web home, never the developer's real one.
let home: string
let previousHome: string | undefined
beforeEach(() => {
  previousHome = process.env.GOLAAM_CHATGPTWEB_HOME
  home = mkdtempSync(join(tmpdir(), 'golaam-chatgptweb-tools-'))
  process.env.GOLAAM_CHATGPTWEB_HOME = home
})
afterEach(() => {
  if (previousHome === undefined) delete process.env.GOLAAM_CHATGPTWEB_HOME
  else process.env.GOLAAM_CHATGPTWEB_HOME = previousHome
  rmSync(home, { recursive: true, force: true })
})

const READ = { name: 'Read', description: 'Reads a file', inputSchema: { type: 'object' } }
const FAST = { waitSliceMs: 50, observationGraceMs: 10 }
const text = (answer: BridgeAnswer) => (answer.content[0]?.type === 'text' ? answer.content[0].text : '')

describe('a tool turn, as the connector and Golaam see it', () => {
  test('ChatGPT lists the turn tools briefly, and gets one tool in full by name', async () => {
    const long = { name: 'Bash', description: `Runs a command. ${'Details. '.repeat(500)}`, inputSchema: { type: 'object' } }
    const turn = new ChatGptToolTurn([READ, long], FAST)
    const brief = await turn.handle({ op: 'inventory' })
    expect(brief.structuredContent).toMatchObject({
      total: 2,
      tools: [
        { name: 'Read', summary: 'Reads a file' },
        { name: 'Bash', summary: 'Runs a command.' },
      ],
    })
    expect(text(brief).length).toBeLessThan(500)
    const full = await turn.handle({ op: 'inventory', query: 'read' })
    expect(full.structuredContent).toMatchObject({ total: 1, tools: [{ name: 'Read', input_schema: { type: 'object' } }] })
  })

  test('a call reaches Golaam as a tool_use and its result goes back to the same connector call', async () => {
    const turn = new ChatGptToolTurn([READ], FAST)
    const pending = turn.handle({ op: 'call', tool: 'Read', arguments: { file_path: 'C:/a.txt' } })
    await turn.whenCallsArrive()
    const [call] = turn.takeCalls()
    expect(call).toMatchObject({ name: 'Read', input: { file_path: 'C:/a.txt' } })
    expect(turn.outstandingCallIds()).toEqual([call!.id])
    turn.resolve(call!.id, { content: [{ type: 'text', text: 'hello' }], isError: false })
    // The first connector call already answered "running" (the 50ms slice); the result waits for golaam_tool_wait.
    const first = await pending
    const settled = first.structuredContent?.status === 'running' ? await turn.handle({ op: 'wait', callId: call!.id }) : first
    expect(text(settled)).toBe('hello')
    expect(settled.isError).toBeUndefined()
  })

  test('a slow tool answers "running" instead of hitting the tunnel limit, and golaam_tool_wait collects it', async () => {
    const turn = new ChatGptToolTurn([READ], FAST)
    const first = await turn.handle({ op: 'call', tool: 'Read', arguments: {} })
    expect(first.structuredContent).toMatchObject({ status: 'running', tool: 'Read' })
    const callId = String(first.structuredContent!.call_id)
    const waiting = turn.handle({ op: 'wait', callId })
    const [call] = turn.takeCalls()
    turn.resolve(call!.id, { content: [{ type: 'text', text: 'late but whole' }], isError: false })
    expect(text(await waiting)).toBe('late but whole')
  })

  test('the completion fence holds while a call is out, and closes the tools once committed', async () => {
    const turn = new ChatGptToolTurn([READ], FAST)
    void turn.handle({ op: 'call', tool: 'Read', arguments: {} })
    await turn.whenCallsArrive()
    expect(await turn.completionFence.begin()).toBeUndefined()
    const [call] = turn.takeCalls()
    turn.resolve(call!.id, { content: [], isError: false })
    await new Promise(resolve => setTimeout(resolve, 80))
    const revision = await turn.completionFence.begin()
    expect(typeof revision).toBe('number')
    expect(await turn.completionFence.commit(revision!)).toBe(true)
    const late = await turn.handle({ op: 'call', tool: 'Read', arguments: {} })
    expect(late.structuredContent).toMatchObject({ code: 'golaam_turn_completed' })
  })

  test('an unknown tool is refused with a pointer to the inventory', async () => {
    const answer = await new ChatGptToolTurn([READ], FAST).handle({ op: 'call', tool: 'Nope', arguments: {} })
    expect(answer.isError).toBe(true)
    expect(text(answer)).toContain('golaam_tool_inventory')
  })

  test('retiring the turn fails its pending call and wakes Golaam', async () => {
    const turn = new ChatGptToolTurn([READ], { waitSliceMs: 5_000, observationGraceMs: 10 })
    const pending = turn.handle({ op: 'call', tool: 'Read', arguments: {} })
    await turn.whenCallsArrive()
    turn.retire(new Error('cancelled'))
    expect((await pending).structuredContent).toMatchObject({ code: 'golaam_turn_ended', message: 'cancelled' })
    await turn.whenCallsArrive()
  })
})

describe('the bridge server', () => {
  test('registers the turn by token digest, answers only that token, and unregisters', async () => {
    const server = new ChatGptToolBridgeServer(home)
    const turn = new ChatGptToolTurn([READ], FAST)
    await server.open(turn)
    const path = turnRegistrationPath(turn.token, home)
    const { port } = JSON.parse(readFileSync(path, 'utf8')) as { port: number }
    const post = (token: string) =>
      fetch(`http://127.0.0.1:${port}/v1/turn`, {
        method: 'POST',
        body: JSON.stringify({ token, request: { op: 'inventory' } }),
      }).then(response => response.json() as Promise<BridgeAnswer>)
    expect((await post(turn.token)).structuredContent).toMatchObject({ total: 1 })
    expect((await post('x'.repeat(43))).structuredContent).toMatchObject({ code: 'golaam_turn_ended' })
    // What the connector checks before calling a token "copied wrong" rather than "ended".
    expect(openTurnDigests(home)).toEqual([turn.digest])
    server.close(turn)
    expect(existsSync(path)).toBe(false)
    expect(openTurnDigests(home)).toEqual([])
  })

  test('a turn token is 22 characters: 128 random bits a small model can copy whole', () => {
    const tokens = [new ChatGptToolTurn([READ]).token, new ChatGptToolTurn([READ]).token]
    expect(tokens.map(token => token.length)).toEqual([22, 22])
    expect(tokens[0]).not.toBe(tokens[1])
  })
})

describe('the connector surface', () => {
  test('four fixed tools; only golaam_tool_call is marked as acting', () => {
    expect(GOLAAM_CONNECTOR_TOOLS.map(tool => tool.name)).toEqual([
      'golaam_tool_inventory',
      'golaam_tool_read',
      'golaam_tool_call',
      'golaam_tool_wait',
    ])
    expect(GOLAAM_CONNECTOR_TOOLS.map(tool => tool.annotations?.readOnlyHint)).toEqual([true, true, false, true])
  })

  test('calls are validated before they leave the connector', () => {
    const token = 't'.repeat(43)
    expect(toBridgeRequest('golaam_tool_call', { tool: 'Read', arguments: {} })).toHaveProperty('error')
    expect(toBridgeRequest('golaam_tool_call', { turn_token: token, tool: 'Read', arguments: '{"a":1}' })).toEqual({
      token,
      request: { op: 'call', tool: 'Read', arguments: { a: 1 } },
    })
    expect(toBridgeRequest('golaam_tool_wait', { turn_token: token })).toHaveProperty('error')
    expect(toBridgeRequest('golaam_tool_read', { turn_token: token, tool: 'Read', arguments: {} })).toEqual({
      token,
      request: { op: 'call', tool: 'Read', arguments: {}, readOnly: true },
    })
  })

  test('golaam_tool_read runs only tools that look, and the inventory says which they are', async () => {
    const bash = { name: 'Bash', description: 'Runs a command.', inputSchema: { type: 'object' } }
    const turn = new ChatGptToolTurn([READ, bash], FAST)
    const refused = await turn.handle({ op: 'call', tool: 'Bash', arguments: {}, readOnly: true })
    expect(refused.isError).toBe(true)
    expect(refused.structuredContent).toMatchObject({ code: 'golaam_not_read_only' })
    expect(turn.takeCalls()).toEqual([])
    const brief = await turn.handle({ op: 'inventory' })
    const tools = (brief.structuredContent as { tools: Array<Record<string, unknown>> }).tools
    expect(tools[0]).toMatchObject({ name: 'Read', read_only: true })
    expect(tools[1]).not.toHaveProperty('read_only')
  })
})

describe('retained chats match by history', () => {
  const user = (content: string): BetaMessageParam => ({ role: 'user', content })
  const said = (content: BetaMessageParam['content']): BetaMessageParam => ({ role: 'assistant', content })

  test('the same history fingerprints the same; any new or changed text does not', () => {
    const history = [user('hi'), said([{ type: 'text', text: 'Hello!' }])]
    expect(conversationFingerprint(history)).toBe(conversationFingerprint(structuredClone(history)))
    expect(conversationFingerprint(history)).not.toBe(conversationFingerprint([user('hi'), said('Hello?')]))
  })

  test('tool-result bodies and thinking do not count; tool-call ids do', () => {
    const withResult = (output: string, id = 'toolu_1'): BetaMessageParam[] => [
      said([
        { type: 'thinking', thinking: 'secret', signature: 's' },
        { type: 'tool_use', id, name: 'Read', input: {} },
      ] as BetaMessageParam['content']),
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: output }] },
    ]
    expect(conversationFingerprint(withResult('long output'))).toBe(conversationFingerprint(withResult('[cleared]')))
    expect(conversationFingerprint(withResult('x'))).not.toBe(conversationFingerprint(withResult('x', 'toolu_2')))
  })

  test('a chat holds history only through the last answer', () => {
    const history = [user('a'), said('b'), user('c')]
    expect(historyThroughLastAnswer(history)).toEqual([user('a'), said('b')])
    expect(historyThroughLastAnswer([user('a')])).toEqual([])
  })
})

describe('conversation ↔ bridge', () => {
  test("Golaam's tools become connector tools", () => {
    const params = {
      tools: [{ name: 'Read', description: 'Reads', input_schema: { type: 'object' } }, { type: 'web_search_20250305', name: 'web_search' }],
    } as unknown as BetaMessageStreamParams
    expect(bridgeToolsOf(params)).toEqual([{ name: 'Read', description: 'Reads', inputSchema: { type: 'object' } }])
  })

  test('tool results carry text and inline images; text beside them rides with the last', () => {
    const results = toolResultsOf({
      role: 'user',
      content: [
        { type: 'tool_result', tool_use_id: 'a', content: 'one' },
        {
          type: 'tool_result',
          tool_use_id: 'b',
          is_error: true,
          content: [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AAAA' } }],
        },
        { type: 'text', text: 'the user said no' },
      ],
    } as BetaMessageParam)!
    expect(results.get('a')).toEqual({ content: [{ type: 'text', text: 'one' }], isError: false })
    expect(results.get('b')).toEqual({
      content: [
        { type: 'image', data: 'AAAA', mimeType: 'image/png' },
        { type: 'text', text: 'the user said no' },
      ],
      isError: true,
    })
    expect(toolResultsOf({ role: 'user', content: 'plain question' })).toBeUndefined()
  })
})

describe('tunnel', () => {
  test('ids and keys are recognised by shape', () => {
    expect(isTunnelId(`tunnel_${'a1'.repeat(16)}`)).toBe(true)
    expect(isTunnelId('tunnel_nope')).toBe(false)
    expect(isOpenAiApiKey(`sk-proj-${'x'.repeat(40)}`)).toBe(true)
    expect(isOpenAiApiKey('hello')).toBe(false)
  })

  test('tools are on only once a tunnel and its key are both saved', () => {
    expect(chatGptWebToolsEnabled()).toBe(false)
    writeTunnelSetup({ version: 1, tunnelId: `tunnel_${'b2'.repeat(16)}`, toolsEnabled: true, connectedAt: '' })
    expect(chatGptWebToolsEnabled()).toBe(false)
    saveTunnelKey(`sk-${'k'.repeat(40)}`)
    expect(chatGptWebToolsEnabled()).toBe(true)
  })

  test('status is healthy only when running, healthy and ready — and never leaks ids or keys', () => {
    expect(parseTunnelStatus(JSON.stringify({ process_running: true, healthy: true, ready: true })).ok).toBe(true)
    const down = parseTunnelStatus(
      JSON.stringify({ process_running: false, remote_error: `bad key sk-${'z'.repeat(30)} for tunnel_${'c3'.repeat(16)}` }),
    )
    expect(down.ok).toBe(false)
    expect(down.detail).toContain('[key]')
    expect(down.detail).toContain('[tunnel-id]')
  })

  test('setup learns the plugin reached Golaam from the connector, not from the user', () => {
    expect(lastConnectorDiscovery()).toBeUndefined()
    recordConnectorDiscovery(undefined, 1_234)
    expect(lastConnectorDiscovery()).toBe(1_234)
  })

  // golaam-next: its own connector entry under Bun, never the old Golaam's build.
  test("the connector command is golaam-next's connector entry under Bun, for its own home", () => {
    const command = connectorCommand('C:\\Users\\A B\\.bun\\bin\\bun.exe', 'C:\\g\\golaam\\src\\services\\chatgptWeb\\mcp-main.ts', 'C:\\h')
    // L2 (2026-10-31): Windows quotes every word; macOS and Linux leave a plain word (--home) as it is.
    const home = process.platform === 'win32' ? '"--home"' : '--home'
    expect(command).toBe(`"C:\\\\Users\\\\A B\\\\.bun\\\\bin\\\\bun.exe" "C:\\\\g\\\\golaam\\\\src\\\\services\\\\chatgptWeb\\\\mcp-main.ts" ${home} "C:\\\\h"`)
    expect(command).not.toContain('--chatgptweb-mcp')
    // macOS and Linux paths: a path with a space is quoted, a plain one is not.
    if (process.platform !== 'win32') {
      expect(connectorCommand('/Users/A B/.bun/bin/bun', '/g/golaam/src/services/chatgptWeb/mcp-main.ts', '/h')).toBe('"/Users/A B/.bun/bin/bun" /g/golaam/src/services/chatgptWeb/mcp-main.ts --home /h')
    }
    // Started from something that is not Bun (Node, say): Bun by name.
    expect(connectorCommand('C:\\node\\node.exe', 'C:\\m.ts', 'C:\\h').startsWith(process.platform === 'win32' ? '"bun.exe" ' : 'bun ')).toBe(true)
    // By default, the entry beside tunnel.ts.
    expect(connectorCommand('bun', undefined, 'C:\\h')).toContain('mcp-main.ts')
  })
})

describe('starting the hidden browser on Windows', () => {
  test('arguments are quoted the way CommandLineToArgvW reads them back', () => {
    expect(quoteWindowsArgument('--no-first-run')).toBe('--no-first-run')
    expect(quoteWindowsArgument('--user-data-dir=C:\\A B\\p')).toBe('"--user-data-dir=C:\\A B\\p"')
    expect(quoteWindowsArgument('C:\\A B\\')).toBe('"C:\\A B\\\\"')
    expect(quoteWindowsArgument('say "hi"')).toBe('"say \\"hi\\""')
  })
})
