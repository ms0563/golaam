import { describe, expect, test } from 'bun:test'
import { watchdogStep } from './watchdog.js'

const look = (over: Partial<Parameters<typeof watchdogStep>[0]> = {}) => ({ browserRunning: true, users: 0, shown: false, golaamUsing: false, ...over })

describe("the ChatGPT browser's watchdog", () => {
  test('stays while any Golaam uses ChatGPT, or while the window is on screen', () => {
    expect(watchdogStep(look({ users: 1 }), true)).toBe('wait')
    // Someone may be signing in.
    expect(watchdogStep(look({ shown: true }), true)).toBe('wait')
  })

  test('closes a hidden browser on the second empty look in a row, not the first', () => {
    expect(watchdogStep(look(), false)).toBe('wait-empty')
    expect(watchdogStep(look(), true)).toBe('close')
  })

  test('leaves the browser to Golaam while Golaam uses it, and stops only the tunnel', () => {
    // One browser (boards 23–24): the Browser tool's steps, or the user holding it.
    expect(watchdogStep(look({ golaamUsing: true }), false)).toBe('wait-empty')
    expect(watchdogStep(look({ golaamUsing: true }), true)).toBe('leave')
  })

  test('exits with the browser', () => {
    expect(watchdogStep(look({ browserRunning: false }), false)).toBe('exit')
  })
})
