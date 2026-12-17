import { describe, expect, test } from 'bun:test'
import { desktopNotice } from '../telegram/format.js'
import { markTold, untold, whatToTell, type Told } from './tell.js'

// One road for what Golaam tells you away from the page (decision 0003, point 3): the phone and the
// Golaam app's notifications read the same; each keeps its own record of what it told.

const task = (over: Record<string, unknown>) => ({ id: 't1', title: 'Write the summary', status: 'running', reviews: [], decisions: [], origin: {}, ...over }) as never
const review = (id: string, created: number) => ({ id, created, title: 'Send this email?' })
const notice = (id: string, at: number, seen = false) => ({ id, at, seen, kind: 'road', title: 'Tomorrow: the visa form', detail: 'Applications · by Nov 6' }) as never
const nothingTold: Told = { reviews: () => false, notices: () => false, tasks: () => false }

describe('what to tell', () => {
  test('a yes waiting, what was noticed, work that ended: reviews first, then notices oldest first, then finished work', () => {
    const { tell, waiting } = whatToTell({
      since: 100,
      now: 1_000,
      told: nothingTold,
      tasks: [task({ id: 'a', reviews: [review('r1', 200)] }), task({ id: 'b', status: 'done', ended: 300 })],
      notices: [notice('n2', 500), notice('n1', 400)],
    })
    expect(tell.map(t => `${t.kind}:${t.id}`)).toEqual(['review:r1', 'notice:n1', 'notice:n2', 'finished:b'])
    expect([...waiting]).toEqual(['r1'])
  })

  test('only what came after the channel started, and never twice', () => {
    const { tell } = whatToTell({
      since: 250,
      told: { reviews: id => id === 'r2', notices: () => false, tasks: () => false },
      tasks: [task({ reviews: [review('r1', 200), review('r2', 300), review('r3', 300)] })],
      notices: [notice('old', 100)],
    })
    expect(tell.map(t => t.id)).toEqual(['r3'])
  })

  test('as the phone always did: a phone chat\'s own yes even with "needs you" off; a schedule\'s run or a phone chat never as finished work', () => {
    const { tell } = whatToTell({
      since: 0,
      kinds: { needsYou: false, new: true, finished: true },
      told: nothingTold,
      tasks: [
        task({ id: 'chat', conversation: { channel: 'telegram' }, reviews: [review('rc', 1)], status: 'done', ended: 5 }),
        task({ id: 'handed', reviews: [review('rh', 1)] }),
        task({ id: 'sched', origin: { scheduleId: 's1' }, status: 'done', ended: 5 }),
      ],
      notices: [],
    })
    expect(tell.map(t => t.id)).toEqual(['rc'])
  })

  test('a kind switched off is not told', () => {
    const { tell } = whatToTell({ since: 0, kinds: { needsYou: true, new: false, finished: false }, told: nothingTold, tasks: [task({ status: 'done', ended: 5 })], notices: [notice('n', 5)] })
    expect(tell).toEqual([])
  })
})

describe('the Golaam app\'s own record', () => {
  test('the first time it asks it starts from now: nothing from before floods in', () => {
    const lists = { tasks: [task({ id: 'before', status: 'done', ended: 1_000 })], notices: [notice('n0', 1_000)] }
    expect(untold('app', 2_000, lists)).toEqual([])
  })

  test('told once, never again; something new still comes', () => {
    const lists = { tasks: [task({ id: 'after', status: 'done', ended: 5_000 })], notices: [notice('n1', 5_000)] }
    const first = untold('app', 6_000, lists)
    expect(first.map(t => t.id)).toEqual(['n1', 'after'])
    markTold('app', first)
    expect(untold('app', 7_000, lists)).toEqual([])
    expect(untold('app', 8_000, { ...lists, notices: [notice('n2', 7_500), notice('n1', 5_000)] }).map(t => t.id)).toEqual(['n2'])
  })
})

describe('as a desktop notification says it (board 8a)', () => {
  test('a yes waiting: One last look, what and from where; it opens the card in Activity', () => {
    expect(desktopNotice({ kind: 'review', task: { title: 'Telegram: Mail Ana' }, review: { title: 'Send this email? To Ana · Dinner' } })).toEqual({
      title: 'One last look', body: 'Send this email? To Ana · Dinner\nfrom Mail Ana', open: 'activity',
    })
  })
  test('a notice in its own words; it opens Golaam\'s chat', () => {
    expect(desktopNotice({ kind: 'notice', notice: { title: 'Tomorrow: the visa form', detail: 'Applications · by Nov 6' } })).toEqual({
      title: 'Tomorrow: the visa form', body: 'Applications · by Nov 6', open: 'golaam',
    })
  })
  test('finished work: how it ended, when, and its first line', () => {
    const at = new Date(2026, 10, 4, 10, 42).getTime()
    const told = desktopNotice({ kind: 'finished', task: { title: 'The summary', status: 'done', result: '# The summary\nThree points.', ended: at } }, at + 60_000)
    expect(told.title).toBe('The summary')
    expect(told.body).toMatch(/^done at 10:42.* · The summary$/)
    expect(told.open).toBe('activity')
  })
})
