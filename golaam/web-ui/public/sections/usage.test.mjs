// The plan-usage strip's words and rows: what a reset time reads as, what the
// bar says in two words, and the card's rows. The drawing is covered by the
// page probes.
import { describe, expect, test } from 'bun:test'
import { describeReset, shortBucketLabel, shortUsageNote, usageRowsHtml } from './usage.mjs'

const inMinutes = m => new Date(Date.now() + m * 60_000 + 20_000).toISOString()

describe('when a limit resets', () => {
  test('a countdown under a day, the way a person would say it', () => {
    expect(describeReset(inMinutes(30))).toBe('Resets in 30 min')
    expect(describeReset(inMinutes(4 * 60 + 46))).toBe('Resets in 4 hr 46 min')
    expect(describeReset(inMinutes(5 * 60))).toBe('Resets in 5 hr')
  })

  test('beyond a day, a day and a time rather than "in 37 hr"', () => {
    const said = describeReset(inMinutes(37 * 60))
    expect(said.startsWith('Resets ')).toBe(true)
    expect(said).not.toContain(' in ')
  })

  test('already past, or no usable time at all', () => {
    expect(describeReset(new Date(Date.now() - 60_000).toISOString())).toBe('Resets shortly')
    expect(describeReset('not a date')).toBe('')
    expect(describeReset(undefined)).toBe('')
  })
})

describe('the bar, in two words', () => {
  test("a provider's note, shortened", () => {
    expect(shortUsageNote(undefined)).toBe('no usage limits')
    expect(shortUsageNote('Usage is unavailable until the token refreshes.')).toBe('usage unavailable')
    expect(shortUsageNote('NVIDIA does not publish a quota.')).toBe('no usage limits')
    expect(shortUsageNote('Balance $4.20')).toBe('usage')
  })

  test('a bucket label, shortened', () => {
    expect(shortBucketLabel('5-hour limit')).toBe('5h')
    expect(shortBucketLabel('Weekly · all models')).toBe('week')
    expect(shortBucketLabel('Daily requests')).toBe('day')
    expect(shortBucketLabel('Monthly credit')).toBe('month')
    expect(shortBucketLabel('Balance')).toBe('balance')
  })
})

describe("the card's rows", () => {
  test('a bar only where there is a percentage; a hint and a reset under it', () => {
    const html = usageRowsHtml([
      { label: '5-hour limit', percent: 91, used: 91, limit: 100, unit: '%', resetsAt: inMinutes(30), hint: 'Resets on its own' },
      { label: 'Balance', used: 4.2, unit: 'usd' },
    ])
    const rows = html.split('<div class="up-row">').slice(1)
    expect(rows).toHaveLength(2)
    expect(rows[0]).toContain('<div class="up-bar hot"><i style="width:91%"></i></div>')
    expect(rows[0]).toContain('Resets on its own')
    expect(rows[0]).toContain('Resets in 30 min')
    expect(rows[1]).not.toContain('up-bar')
  })

  test("a label is shown as text, never as markup", () => {
    const html = usageRowsHtml([{ label: '<img src=x onerror=alert(1)>', percent: 10 }])
    expect(html).not.toContain('<img')
    expect(html).toContain('&lt;img')
  })
})
