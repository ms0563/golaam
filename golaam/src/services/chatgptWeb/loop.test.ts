import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { saidOnce } from './statusText.js'

// The user, 2026-11-10 (ChatGPT Web, Thinking, medium): "Trying again, try 3" for more than 6 minutes, with
// "ChatGPT browser DOM observation did not respond within 5000ms", each try starting the answer over; its
// thinking showed "Searching 10 websites Searching 10 websites" and "Thinking Thinking".
const read = (file: string) => readFileSync(new URL(file, import.meta.url), 'utf8').replace(/\r\n/g, '\n')

describe('a page read that stalls for a moment does not fail an answer that is still being written', () => {
  // The reference reconnects to its launcher's page when a 5-second read stalls. Golaam's turn owns an
  // ordinary tab and has no launcher, so its patch failed the whole turn at the FIRST stall (5b3f9a2f3f).
  // Now a stalled read is waited out as the loop already waits out its other read faults: 8 in a row
  // (MAX_CHATGPT_INTERNAL_OBSERVATION_FAULTS), any good read starting the count again.
  const tolerant = 'if (!(error instanceof TypeError || error instanceof ChatGptBrowserObservationTimeoutError) || observedThisIteration) throw error;'

  test('the answer loop counts a stalled read among the faults it waits out', () => {
    const worker = read('./upstream/browser-worker.ts')
    expect(worker).toContain(tolerant)
    expect(worker).not.toContain('if (!(error instanceof TypeError) || observedThisIteration) throw error;')
    // The count and its limit are the loop's own.
    expect(worker).toMatch(/export const MAX_CHATGPT_INTERNAL_OBSERVATION_FAULTS = 8;/)
    const at = worker.indexOf(tolerant)
    expect(worker.slice(at, at + 400)).toContain('internalObservationFaults += 1;')
  })

  test('the next sync from upstream makes the same change (the patch is in the sync script)', () => {
    expect(read('../../../scripts/sync-chatgptweb-upstream.mjs')).toContain(tolerant)
  })
})

describe('a status row from ChatGPT\'s page is said once', () => {
  test('a row that is one phrase twice over becomes the phrase', () => {
    expect(saidOnce('Searching 10 websites Searching 10 websites')).toBe('Searching 10 websites')
    expect(saidOnce('Thinking Thinking')).toBe('Thinking')
    expect(saidOnce('Thinking\nThinking\n')).toBe('Thinking\n')
    expect(saidOnce('অনুসন্ধান করছে অনুসন্ধান করছে')).toBe('অনুসন্ধান করছে')
  })
  test('anything else is left exactly as it came', () => {
    for (const text of ['Thinking', 'Searching 10 websites', 'Reading the page, then reading the notes', 'no no', 'a b a c', '', 'Thought for 6s\n']) {
      expect(saidOnce(text)).toBe(text === 'no no' ? 'no' : text)
    }
  })
  test('the provider passes every status row through it, never the answer', () => {
    const provider = read('./provider.ts')
    expect(provider).toMatch(/this\.send\(\{ kind: 'thinking', text: continuation \? text : `\$\{saidOnce\(text\)\}\\n` \}\)/)
  })
})
