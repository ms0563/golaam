import { describe, expect, test } from 'bun:test'
import { unmarkdown } from './modelJson.mjs'

describe("a model's JSON answer, as it may come back (modelJson.mjs)", () => {
  test("ChatGPT Web's Markdown escapes are undone", () => {
    expect(JSON.parse(unmarkdown(String.raw`{"choices": \[ "a", "b" \], "job\_query": "x \*y\*"}`))).toEqual({ choices: ['a', 'b'], job_query: 'x *y*' })
  })

  test("valid JSON is left exactly as it was, JSON's own escapes and all", () => {
    const valid = JSON.stringify({ path: String.raw`C:\new\[x]`, said: 'he said "hi"\nthen left\t.', url: 'https://a.example/b', u: 'é' })
    expect(unmarkdown(valid)).toBe(valid)
    expect(JSON.parse(unmarkdown(valid)).path).toBe(String.raw`C:\new\[x]`)
  })

  test('nothing is nothing', () => {
    expect(unmarkdown(undefined)).toBe('')
    expect(unmarkdown('')).toBe('')
  })
})
