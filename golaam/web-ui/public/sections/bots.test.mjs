import { describe, expect, test } from 'bun:test'
import { botLabel, faceHtml, isDark, modelFromOption, previewHtml, sinceText } from './bots.mjs'

describe("a bot's face (Hermes' shapes and colours)", () => {
  test('a shape in its colour, with two eyes; light eyes on a dark body', () => {
    const html = faceHtml({ name: 'reya', face: { shape: 'hexagon', color: '#38bdf8' } }, { size: 40 })
    expect(html).toContain('fill="#38bdf8"')
    expect(html).toContain('M20 2 L36 11')
    expect(html.match(/<ellipse/g)).toHaveLength(2)
    expect(html).toContain('fill="#16110c"')
    expect(isDark('#3b40c8')).toBe(true)
    expect(faceHtml({ name: 'kit', face: { shape: 'circle', color: '#3b40c8' } })).toContain('fill="#f5f5f4"')
  })

  test('its eyes scan while it works; a picture face is its image, with the token', () => {
    expect(faceHtml({ name: 'kit', face: { shape: 'pill', color: '#ef4444' } }, { working: true })).toContain('class="bot-face working"')
    const img = faceHtml({ name: 'noor', face: { image: true }, lastAt: 5 }, { token: 't0k' })
    expect(img).toContain('src="/api/bots/noor/face?token=t0k&v=5"')
  })

  test('an unknown shape or a colour that is not one falls back, never breaks the markup', () => {
    const html = faceHtml({ name: 'x', face: { shape: 'star', color: 'red"><script>' } })
    expect(html).toContain('<circle')
    expect(html).not.toContain('<script>')
  })
})

describe('a roster row', () => {
  test('how long ago, in words', () => {
    const now = 10 * 86_400_000
    expect(sinceText(now - 20_000, now)).toBe('now')
    expect(sinceText(now - 12 * 60_000, now)).toBe('12 min')
    expect(sinceText(now - 3 * 3_600_000, now)).toBe('3 h')
    expect(sinceText(now - 30 * 3_600_000, now)).toBe('yesterday')
    expect(sinceText(null)).toBe('')
  })

  test('the last words; "from Reya:" when another bot wrote them; escaped', () => {
    expect(previewHtml({ lastText: 'Tests pass.' })).toBe('Tests pass.')
    expect(previewHtml({ lastText: 'Can you add it?', lastFrom: 'reya' })).toBe('<span class="bot-from">from Reya:</span> Can you add it?')
    expect(previewHtml({ lastText: '<b>x</b>' })).toBe('&lt;b&gt;x&lt;/b&gt;')
    expect(botLabel({ name: 'kit' })).toBe('Kit')
  })
})

test('a model option reads back whole: a model id may have colons and slashes', () => {
  expect(modelFromOption('fakevendor::fake-1')).toEqual({ provider: 'fakevendor', model: 'fake-1' })
  expect(modelFromOption('openrouter::nvidia/nemotron-3:free')).toEqual({ provider: 'openrouter', model: 'nvidia/nemotron-3:free' })
  expect(modelFromOption('')).toBeNull()
})

test("Golaam's face is its orb, the one every answer and the Activity card wear; it breathes while working", () => {
  const orb = faceHtml({ name: 'golaam', isDefault: true, face: { shape: 'triangle', color: '#8b5cf6' } }, { size: 38 })
  expect(orb).toContain('class="bot-face bot-orb activity-orb"')
  expect(orb).toContain('width:38px;height:38px')
  expect(orb).not.toContain('<svg')
  expect(faceHtml({ name: 'golaam', isDefault: true }, { working: true })).toContain('activity-orb is-live')
})
