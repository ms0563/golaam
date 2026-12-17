import { describe, expect, test } from 'bun:test'
import { CONTROL_LAPSE_MS, controlLapsed, MAX_OWN_TABS, tabsToClose } from './browserRules.mjs'

describe('control lapses when no panel shows it', () => {
  // It stuck from 11:02 pm to the next morning, so the browser never closed.
  test('kept inside the lapse, gone after it', () => {
    const now = 10_000_000
    expect(controlLapsed(now - 60_000, now)).toBe(false)
    expect(controlLapsed(now - CONTROL_LAPSE_MS + 1, now)).toBe(false)
    expect(controlLapsed(now - CONTROL_LAPSE_MS - 1, now)).toBe(true)
  })
})

describe('at most eight of Golaam’s own tabs (OpenClaw’s default)', () => {
  const tabs = (n: number) => Array.from({ length: n }, (_, i) => `t${i}`)

  test('eight or fewer: nothing closes', () => {
    expect(MAX_OWN_TABS).toBe(8)
    expect(tabsToClose(tabs(8))).toEqual([])
  })

  test('past eight: the oldest close, as many as it is over', () => {
    // The user's browser: 13 Google sign-in tabs of Golaam's, one per click.
    expect(tabsToClose(tabs(13))).toEqual(['t0', 't1', 't2', 't3', 't4'])
  })

  test('the tab Golaam is on, the new one and a sign-in never close', () => {
    expect(tabsToClose(tabs(10), new Set(['t0', 't9']))).toEqual(['t1', 't2'])
  })
})
