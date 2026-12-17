import { describe, expect, test } from 'bun:test'
import { createListener, joinText, noDictationHint, speechErrorText, speechRecognizer } from './dictation.mjs'

// A stand-in for the browser's SpeechRecognition: the test plays the events.
class FakeRecognition {
  static last = null
  constructor() { FakeRecognition.last = this; this.started = false; this.stopped = false }
  start() { this.started = true }
  stop() { this.stopped = true; this.onend?.() }
  say(resultIndex, results) {
    const list = results.map(([text, isFinal]) => Object.assign([{ transcript: text }], { isFinal }))
    this.onresult?.({ resultIndex, results: list })
  }
}

describe("dictation is the browser's own (board 4)", () => {
  test('Edge and Chrome have it (either name); Firefox has none', () => {
    expect(speechRecognizer({ SpeechRecognition: FakeRecognition })).toBe(FakeRecognition)
    expect(speechRecognizer({ webkitSpeechRecognition: FakeRecognition })).toBe(FakeRecognition)
    expect(speechRecognizer({})).toBeNull()
  })

  test("it listens in the browser's language, continuously, words as they come", () => {
    createListener({ Recognition: FakeRecognition, lang: 'fa-IR' })
    expect(FakeRecognition.last).toMatchObject({ lang: 'fa-IR', continuous: true, interimResults: true })
    createListener({ Recognition: FakeRecognition })
    expect(FakeRecognition.last.lang).toBeUndefined()
  })

  test('grey words while heard, white once settled, and what was heard when it stops', () => {
    const updates = []
    let done = null
    const l = createListener({ Recognition: FakeRecognition, onUpdate: u => updates.push(u), onDone: t => { done = t } })
    l.start()
    const rec = FakeRecognition.last
    rec.say(0, [['Plan the', false]])
    rec.say(0, [['Plan the launch', true]])
    rec.say(1, [['Plan the launch', true], ['for Fri', false]])
    expect(updates).toEqual([
      { final: '', interim: 'Plan the' },
      { final: 'Plan the launch', interim: '' },
      { final: 'Plan the launch', interim: 'for Fri' },
    ])
    l.stop()
    expect(done).toBe('Plan the launch for Fri')
  })

  test('it ends once, even if the browser ends it too', () => {
    let ends = 0
    const l = createListener({ Recognition: FakeRecognition, onDone: () => ends++ })
    l.start()
    l.stop()
    FakeRecognition.last.onend()
    expect(ends).toBe(1)
  })

  test('added to the draft, never replacing it', () => {
    expect(joinText('Hello', 'world')).toBe('Hello world')
    expect(joinText('Hello ', 'world')).toBe('Hello world')
    expect(joinText('', ' world ')).toBe('world')
    expect(joinText('Keep me', '')).toBe('Keep me')
  })

  test('a failure says what to do; stopping it ourselves says nothing', () => {
    expect(speechErrorText('not-allowed')).toMatch(/permission was denied/)
    expect(speechErrorText('network')).toMatch(/could not be reached/)
    expect(speechErrorText('aborted')).toBeNull()
  })

  test("without it, the computer's own dictation is named", () => {
    expect(noDictationHint('Win32')).toMatch(/Win\+H/)
    expect(noDictationHint('macOS')).toMatch(/dictation key/)
    expect(noDictationHint('Linux x86_64')).toMatch(/Edge and Chrome/)
  })
})
