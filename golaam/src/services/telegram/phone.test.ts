import { describe, expect, test } from 'bun:test'
import { browseModels, COMPUTER_ONLY, type ModelBrowse, modelLabel, modelMakers, modelView, parseCommand, PHONE_COMMANDS, type PhonePick, runsOnFor } from './phone.js'
import type { Button } from './format.js'

describe('the phone’s commands (board 14)', () => {
  test('every name is one Telegram accepts, and none is also computer-only', () => {
    for (const c of PHONE_COMMANDS) {
      expect(c.name).toMatch(/^[a-z0-9_]{1,32}$/)
      expect(c.description.length).toBeLessThanOrEqual(256)
      expect(COMPUTER_ONLY.has(c.name.replace(/_/g, '-'))).toBe(false)
    }
    expect(new Set(PHONE_COMMANDS.map(c => c.name)).size).toBe(PHONE_COMMANDS.length)
  })
  test('what the phone types, as Golaam’s command', () => {
    expect(parseCommand('/studio_caption@GolaamBot soft, warm')).toEqual({ name: 'studio_caption', golaam: 'studio-caption', args: 'soft, warm' })
    expect(parseCommand('/Reach-Doctor')).toEqual({ name: 'reach_doctor', golaam: 'reach-doctor', args: '' })
    expect(parseCommand('/rename Flat\nhunting')).toMatchObject({ args: 'Flat\nhunting' })
    expect(parseCommand('hello')).toBeNull()
  })
})

describe('the phone chat’s choices, as a turn’s variables', () => {
  test('the same variables Golaam-Web’s chats set', () => {
    // golaam-next: OpenCode's provider and model, read by task-run.mjs; none chosen, nothing (the last chatted model).
    expect(runsOnFor({})).toEqual({})
    expect(runsOnFor({ provider: 'claude-plan', model: 'claude-opus-5-5', effort: 'high' })).toEqual({ GOLAAM_ENGINE_PROVIDER: 'claude-plan', GOLAAM_ENGINE_MODEL: 'claude-opus-5-5', GOLAAM_EFFORT_LEVEL: 'high' })
    expect(runsOnFor({ provider: 'chatgpt-web' })).toEqual({ GOLAAM_ENGINE_PROVIDER: 'chatgpt-web' })
    expect(runsOnFor({ model: 'orphan-model' })).toEqual({})
  })
  test('model names a phone can read', () => {
    expect(modelLabel('claude-opus-5')).toBe('Claude Opus 5')
    expect(modelLabel('claude-sonnet-4-5-20250929')).toBe('Claude Sonnet 4.5')
    expect(modelLabel('gpt-5')).toBe('gpt-5')
  })
})

describe('/model: every model, a page at a time (board 25 B)', () => {
  const copilot = ['copilot-search-a', 'copilot-search-b', 'copilot-search-c', 'exec-agent-a', 'exec-agent-b', 'exec-agent-c', 'gpt-4o-mini-2024-07-18', 'gpt-4o-2024-11-20', 'gpt-4o-2024-08-06', 'gpt-4.1-2025-04-14', 'gpt-3.5-turbo-0613', 'gpt-4o-2024-05-13', 'gpt-4-o-preview', 'gpt-4.1', 'gpt-4o-mini', 'gpt-4o']
  const router = [
    ...Array.from({ length: 12 }, (_, i) => `openai/gpt-${i}`),
    ...Array.from({ length: 9 }, (_, i) => `google/gemini-${i}`),
    ...Array.from({ length: 3 }, (_, i) => `nvidia/nemotron-${i}`),
    ...['qwen', 'z-ai', 'deepseek', 'x-ai', 'cohere', 'tencent', 'minimax', 'meta-llama'].map(m => `${m}/one`),
  ]
  const pickOf = (ids: string[], browse: Partial<ModelBrowse> = {}): PhonePick => ({
    kind: 'model',
    options: ids.map(v => ({ value: v, label: modelLabel(v) })),
    browse: { provider: 'Test', page: 0, makerPage: 0, ...browse },
  })
  const press = (pick: PhonePick, data: string) => {
    const next = browseModels(pick, data)
    if (!next || next === 'stale') throw new Error(`not a page button: ${data}`)
    return next
  }
  const all = (view: { buttons: Button[][] }) => view.buttons.flat().map(b => ({ text: b.text, callback_data: b.callback_data ?? '' }))

  test('a short list goes straight to pages of eight; More turns the page', () => {
    const pick = pickOf(copilot, { current: 'gpt-4.1-2025-04-14' })
    const first = modelView(pick)
    expect(first.text).toContain('16 models · page 1 of 2')
    expect(first.text).toContain('Now:')
    expect(first.buttons.slice(0, 4).every(r => r.length === 2)).toBe(true)
    expect(first.buttons.at(-1)!.map(b => b.text)).toEqual(['‹ Back', '1 / 2', 'More ›'])
    const second = modelView(press(pick, 'pg:1'))
    expect(second.text).toContain('page 2 of 2')
    expect(second.buttons.at(-1)!.map(b => b.text)).toEqual(['‹ Back', '2 / 2'])
    expect(all(second).find(b => b.text.startsWith('• '))?.text).toBe('• gpt-4.1-2025-04-14')
  })

  test('a big list by maker opens on its makers, most models first; yours has the dot', () => {
    const view = modelView(pickOf(router, { current: 'nvidia/nemotron-1' }))
    expect(view.text).toContain(`${router.length} models. Who makes it?`)
    const makers = all(view).map(b => b.text)
    expect(makers.slice(0, 3)).toEqual(['OpenAI 12', 'Google 9', '• NVIDIA 3'])
    expect(makers.at(-1)).toBe('More ›')
    expect(view.buttons.every(r => r.length <= 3)).toBe(true)
  })

  test('a maker shows its own models without the maker in front; ‹ Makers goes back', () => {
    const pick = press(pickOf(router), 'mk:1')
    const view = modelView(pick)
    expect(view.text).toContain('Google')
    expect(view.text).toContain('9 models · page 1 of 2')
    expect(all(view)[0]!.text).toBe('gemini-0')
    expect(view.buttons.at(-1)![0]!.text).toBe('‹ Makers')
    expect(modelView(press(pick, 'mk:all')).text).toContain('Who makes it?')
  })

  test('every model can be reached, and each button names the model it picks', () => {
    for (const ids of [copilot, router]) {
      const pick = pickOf(ids)
      const reached = new Set<number>()
      const visit = (p: PhonePick) => {
        for (let page = 0; ; page++) {
          const view = modelView({ ...p, browse: { ...p.browse!, page } })
          const picks = all(view).filter(b => b.callback_data.startsWith('pk:'))
          for (const b of picks) {
            const i = Number(b.callback_data.slice(3))
            reached.add(i)
            expect(ids[i]!.endsWith(b.text.replace(/^• /, ''))).toBe(true)
          }
          if (!all(view).some(b => b.callback_data === `pg:${page + 1}`)) break
        }
      }
      if (ids === router) {
        for (let m = 0; m < modelMakers(ids).length; m++) visit(press(pick, `mk:${m}`))
      } else visit(pick)
      expect(reached.size).toBe(ids.length)
      for (const b of all(modelView(pick))) expect(Buffer.byteLength(b.callback_data)).toBeLessThanOrEqual(64)
    }
  })

  test('/model and part of a name finds it, from any list', () => {
    const view = modelView(pickOf(copilot, { query: 'MINI' }))
    expect(view.text).toContain('<b>2 models</b>')
    expect(all(view).map(b => b.text)).toEqual(['gpt-4o-mini-2024-07-18', 'gpt-4o-mini'])
    const none = modelView(pickOf(router, { query: 'llama-9' }))
    expect(none.text).toContain('No model with')
    expect(none.buttons).toEqual([])
  })

  test('only its own buttons; an old message says so', () => {
    expect(browseModels(pickOf(copilot), 'pk:3')).toBeUndefined()
    expect(browseModels(undefined, 'pg:1')).toBe('stale')
    expect(browseModels({ kind: 'effort', options: [] }, 'pg:1')).toBe('stale')
  })
})

test('later pages of makers get their own row to turn back', () => {
  const ids = Array.from({ length: 30 }, (_, i) => `maker${String(i).padStart(2, '0')}/model`)
  const pick: PhonePick = { kind: 'model', options: ids.map(v => ({ value: v, label: v })), browse: { provider: 'Test', page: 0, makerPage: 1, maker: undefined } }
  const view = modelView(pick)
  expect(view.buttons.slice(0, -1).flat().map(b => b.callback_data)).toEqual(['mk:8', 'mk:9', 'mk:10', 'mk:11', 'mk:12', 'mk:13', 'mk:14', 'mk:15'])
  expect(view.buttons.at(-1)!.map(b => b.text)).toEqual(['‹ Back', '2 / 4', 'More ›'])
})
