// ─────────────────────────────────────────────────────────────────────────────
// Five-field cron for golaam-next's schedules: parse, next run, in words
// ─────────────────────────────────────────────────────────────────────────────
// Written for golaam-next (2026-10-01). The old Golaam's utils/cron.ts came
// with the Claude Code base it was forked from (all rights reserved), so it is
// not copied; this is golaam-next's own, with the same three entry points the
// ported schedules.ts calls.
//
//   minute hour day-of-month month day-of-week     (local time)
//   each field: *  N  N-M  */S  N-M/S  and lists of those, comma-separated
//   day-of-week 0-7, where 0 and 7 are Sunday
// When both day fields are restricted, a day matches either (classic cron).
// ─────────────────────────────────────────────────────────────────────────────

export type CronFields = {
  minute: number[]
  hour: number[]
  dayOfMonth: number[]
  month: number[]
  dayOfWeek: number[]
  /** Whether the day fields were given (not "*"): the either-or rule needs it. */
  domRestricted: boolean
  dowRestricted: boolean
}

const RANGES: Array<[number, number]> = [[0, 59], [0, 23], [1, 31], [1, 12], [0, 7]]

function parseField(text: string, [min, max]: [number, number]): number[] | null {
  const values = new Set<number>()
  for (const part of text.split(',')) {
    const m = /^(\*|\d+(?:-\d+)?)(?:\/(\d+))?$/.exec(part.trim())
    if (!m) return null
    let from = min
    let to = max
    if (m[1] !== '*') {
      const [a, b] = m[1]!.split('-').map(Number)
      from = a!
      to = b ?? (m[2] ? max : a!)
    }
    const step = m[2] ? Number(m[2]) : 1
    if (!Number.isInteger(from) || !Number.isInteger(to) || step < 1 || from < min || to > max || from > to) return null
    for (let v = from; v <= to; v += step) values.add(v)
  }
  return [...values].sort((x, y) => x - y)
}

/** The fields of a 5-field cron, or null when it is not one. */
export function parseCronExpression(expression: string): CronFields | null {
  const parts = String(expression ?? '').trim().split(/\s+/)
  if (parts.length !== 5) return null
  const fields = parts.map((part, i) => parseField(part, RANGES[i]!))
  if (fields.some(f => !f || f.length === 0)) return null
  const [minute, hour, dayOfMonth, month, dowRaw] = fields as number[][]
  const dayOfWeek = [...new Set(dowRaw!.map(d => (d === 7 ? 0 : d)))].sort((x, y) => x - y)
  return { minute: minute!, hour: hour!, dayOfMonth: dayOfMonth!, month: month!, dayOfWeek, domRestricted: parts[2] !== '*', dowRestricted: parts[4] !== '*' }
}

function dayMatches(fields: CronFields, date: Date): boolean {
  const dom = fields.dayOfMonth.includes(date.getDate())
  const dow = fields.dayOfWeek.includes(date.getDay())
  if (fields.domRestricted && fields.dowRestricted) return dom || dow
  if (fields.domRestricted) return dom
  if (fields.dowRestricted) return dow
  return true
}

/**
 * The first minute strictly after `from` that the cron names, in local time;
 * null if none within about five years (a 31 February, say).
 */
export function computeNextCronRun(fields: CronFields, from: Date): Date | null {
  const at = new Date(from.getTime())
  at.setSeconds(0, 0)
  at.setMinutes(at.getMinutes() + 1)
  const limit = from.getTime() + 5 * 366 * 24 * 60 * 60_000
  while (at.getTime() <= limit) {
    if (!fields.month.includes(at.getMonth() + 1)) {
      at.setMonth(at.getMonth() + 1, 1)
      at.setHours(0, 0, 0, 0)
      continue
    }
    if (!dayMatches(fields, at)) {
      at.setDate(at.getDate() + 1)
      at.setHours(0, 0, 0, 0)
      continue
    }
    if (!fields.hour.includes(at.getHours())) {
      at.setHours(at.getHours() + 1, 0, 0, 0)
      continue
    }
    if (!fields.minute.includes(at.getMinutes())) {
      at.setMinutes(at.getMinutes() + 1, 0, 0)
      continue
    }
    return at
  }
  return null
}

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const pad = (n: number) => String(n).padStart(2, '0')

/**
 * A cron in words, for the Scheduled list: the common shapes said plainly
 * ("Every day at 08:00", "Weekdays at 08:00", "Every 15 minutes"), anything
 * else as the cron itself. Times are 24-hour, local.
 */
export function cronToHuman(expression: string): string {
  const f = parseCronExpression(expression)
  if (!f) return expression
  const [m, h, dom, mon, dow] = expression.trim().split(/\s+/)
  const everyDay = dom === '*' && mon === '*'
  const step = (field: string) => /^\*\/(\d+)$/.exec(field)?.[1]
  if (everyDay && dow === '*' && h === '*' && step(m!)) return `Every ${step(m!)} minutes`
  if (everyDay && dow === '*' && h === '*' && m === '*') return 'Every minute'
  if (everyDay && dow === '*' && /^\d+$/.test(m!) && h === '*') return `Every hour at :${pad(Number(m))}`
  if (everyDay && dow === '*' && /^\d+$/.test(m!) && step(h!)) return `Every ${step(h!)} hours at :${pad(Number(m))}`
  if (!/^\d+$/.test(m!) || !/^\d+$/.test(h!) || mon !== '*') return expression
  const time = `${pad(Number(h))}:${pad(Number(m))}`
  if (dom === '*' && dow === '*') return `Every day at ${time}`
  if (dom === '*' && f.dayOfWeek.join(',') === '1,2,3,4,5') return `Weekdays at ${time}`
  if (dom === '*' && f.dayOfWeek.join(',') === '0,6') return `Weekends at ${time}`
  if (dom === '*') return `${f.dayOfWeek.map(d => DAYS[d]).join(', ')} at ${time}`
  if (dow === '*' && /^\d+$/.test(dom!)) return `Day ${Number(dom)} of every month at ${time}`
  return expression
}
