// The approval dialog's price for a video. The CLI's own question states it,
// but the approval channel carries only the tool and its input, so the page
// works it out from the live video list; these pin how.
import { describe, expect, test } from 'bun:test'
import { videoCostText } from './engines.mjs'

const report = {
  next: { engine: 'openrouter', model: 'kling' },
  engines: [{
    id: 'openrouter',
    label: 'OpenRouter',
    models: [
      { id: 'kling', label: 'Kling', durations: [5, 10], perSecond: 0.05, pricing: '$0.05 per second' },
      { id: 'veo', label: 'Veo', durations: [4, 6, 8], perSecond: 0.03, pricing: '$0.03 per second' },
      { id: 'flat', label: 'Flat', durations: [5], pricing: '$0.50 per video' },
      { id: 'wan', label: 'Wan', durations: [5], perSecond: 0.08, perSecondFromImage: 0.1, pricing: '$0.08/s, $0.1/s from a picture' },
    ],
  }],
}

describe('a video’s price', () => {
  test('the saved choice when MakeVideo names none, at five seconds', () => {
    expect(videoCostText(report, {})).toBe('Paid: about $0.25 for 5 seconds with OpenRouter, Kling ($0.05 per second).')
  })

  test('the engine and model asked for, whatever the case of the engine’s name', () => {
    expect(videoCostText(report, { engine: 'OpenRouter', model: 'veo', seconds: 6 }))
      .toBe('Paid: about $0.18 for 6 seconds with OpenRouter, Veo ($0.03 per second).')
  })

  test('the nearest length the model makes; a tie goes to the shorter', () => {
    expect(videoCostText(report, { model: 'veo', seconds: 20 })).toContain('for 8 seconds')
    expect(videoCostText(report, { model: 'veo', seconds: 5 })).toContain('for 4 seconds')
    expect(videoCostText(report, { model: 'veo', seconds: 7.5 })).toContain('for 8 seconds')
  })

  test('with sound, or with no per-second price, it quotes the list’s own words', () => {
    expect(videoCostText(report, { audio: true })).toBe('Paid: $0.05 per second for 5 seconds with OpenRouter, Kling ($0.05 per second).')
    expect(videoCostText(report, { model: 'flat' })).toBe('Paid: $0.50 per video for 5 seconds with OpenRouter, Flat ($0.50 per video).')
  })

  test('a clip that starts from a picture is quoted at that model’s picture price', () => {
    expect(videoCostText(report, { model: 'wan', image: 'C:/photos/bottle.png' }))
      .toBe('Paid: about $0.50 for 5 seconds with OpenRouter, Wan ($0.08/s, $0.1/s from a picture).')
    // Without one, the plain per-second price stands.
    expect(videoCostText(report, { model: 'wan' })).toContain('about $0.40')
  })

  test('with no list yet, or a model it does not know, it still says the video is paid', () => {
    const general = 'Paid: every video engine charges per second of video.'
    expect(videoCostText(null, {})).toBe(general)
    expect(videoCostText(report, { model: 'nope' })).toBe(general)
    expect(videoCostText(report, { engine: 'fal' })).toBe(general)
  })
})

// Settings has no "Connections" tab (the old Golaam-Web's name): every hint that
// sent people there named a place they cannot find (break-it, first 8; 2026-12-03).
// Keys for pictures, videos and voices are chat keys (Cloudflare, Gemini, OpenRouter,
// Groq): Settings › Accounts & models, or /accounts in the terminal.
describe('hints name a place that exists', () => {
  const { readFileSync } = require('node:fs')
  const { join } = require('node:path')
  const golaam = join(import.meta.dir, '..', '..', '..')
  const files = [
    'web-ui/public/sections/engines.mjs',
    'web-ui/public/sections/browser-settings.mjs',
    'engines/pictureEngines.ts',
    'engines/videoEngines.ts',
    'engines/voiceEngines.ts',
    'skills/gmail-sync/SKILL.md',
    'skills/studio-setup/SKILL.md',
    'skills/studio-short/SKILL.md',
  ]
  test('no hint sends anyone to "Connections" or the old /login door', () => {
    const tabs = readFileSync(join(golaam, 'web-ui/public/index.html'), 'utf8')
    expect(tabs).not.toMatch(/class="settings-tab"[^>]*>Connections</)
    const stale = []
    for (const rel of files) {
      readFileSync(join(golaam, rel), 'utf8').split(/\r?\n/).forEach((line, i) => {
        if (/^\s*(\/\/|\/?\*)/.test(line)) return   // a note for builders, not shown
        if (/\bConnections\b|\/login →|Golaam-Web/.test(line)) stale.push(`${rel}:${i + 1}: ${line.trim()}`)
      })
    }
    expect(stale).toEqual([])
  })
})
