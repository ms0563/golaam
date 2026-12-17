import { describe, expect, test } from 'bun:test'
import { computeNextCronRun, cronToHuman, parseCronExpression } from './cron.ts'

const at = (y: number, mo: number, d: number, h = 0, mi = 0) => new Date(y, mo - 1, d, h, mi)

describe('parsing a 5-field cron', () => {
  test('wildcards, numbers, ranges, steps and lists', () => {
    const f = parseCronExpression('*/15 8-17 * * 1-5')!
    expect(f.minute).toEqual([0, 15, 30, 45])
    expect(f.hour).toEqual([8, 9, 10, 11, 12, 13, 14, 15, 16, 17])
    expect(f.dayOfWeek).toEqual([1, 2, 3, 4, 5])
    expect(parseCronExpression('0 9 1,15 * *')!.dayOfMonth).toEqual([1, 15])
    expect(parseCronExpression('0 0 * * 7')!.dayOfWeek).toEqual([0])
    expect(parseCronExpression('0 0 * * 1-7/2')!.dayOfWeek).toEqual([0, 1, 3, 5])
  })
  test('anything else is refused', () => {
    for (const bad of ['', '* * * *', '* * * * * *', '60 * * * *', '* 24 * * *', '* * 0 * *', '* * * 13 *', '5-1 * * * *', '*/0 * * * *', 'a * * * *', '@daily'])
      expect(parseCronExpression(bad)).toBeNull()
  })
})

describe('the next run', () => {
  test('strictly after the given minute', () => {
    const f = parseCronExpression('0 8 * * *')!
    expect(computeNextCronRun(f, at(2026, 10, 1, 7, 59))).toEqual(at(2026, 10, 1, 8, 0))
    expect(computeNextCronRun(f, at(2026, 10, 1, 8, 0))).toEqual(at(2026, 10, 2, 8, 0))
  })
  test('weekdays skip the weekend (1 Oct 2026 is a Thursday)', () => {
    const f = parseCronExpression('30 9 * * 1-5')!
    expect(computeNextCronRun(f, at(2026, 10, 2, 10, 0))).toEqual(at(2026, 10, 5, 9, 30))
  })
  test('month ends and leap days', () => {
    expect(computeNextCronRun(parseCronExpression('0 0 31 * *')!, at(2026, 9, 1))).toEqual(at(2026, 10, 31))
    expect(computeNextCronRun(parseCronExpression('0 12 29 2 *')!, at(2026, 3, 1))).toEqual(at(2028, 2, 29, 12, 0))
    expect(computeNextCronRun(parseCronExpression('0 0 31 2 *')!, at(2026, 1, 1))).toBeNull()
  })
  test('both day fields given: either one matches, as cron does', () => {
    const f = parseCronExpression('0 6 13 * 5')!
    // Friday 2 Oct 2026 comes before the 13th.
    expect(computeNextCronRun(f, at(2026, 10, 1))).toEqual(at(2026, 10, 2, 6, 0))
  })
})

describe('in words', () => {
  test('the common shapes, plainly; the rest as the cron', () => {
    expect(cronToHuman('0 8 * * *')).toBe('Every day at 08:00')
    expect(cronToHuman('0 8 * * 1-5')).toBe('Weekdays at 08:00')
    expect(cronToHuman('30 10 * * 0,6')).toBe('Weekends at 10:30')
    expect(cronToHuman('0 18 * * 1,3')).toBe('Monday, Wednesday at 18:00')
    expect(cronToHuman('*/15 * * * *')).toBe('Every 15 minutes')
    expect(cronToHuman('5 * * * *')).toBe('Every hour at :05')
    expect(cronToHuman('0 */2 * * *')).toBe('Every 2 hours at :00')
    expect(cronToHuman('0 9 1 * *')).toBe('Day 1 of every month at 09:00')
    expect(cronToHuman('0 9 1 1 *')).toBe('0 9 1 1 *')
    expect(cronToHuman('nonsense')).toBe('nonsense')
  })
})
