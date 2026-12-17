import { describe, expect, test } from 'bun:test'
import { noticeDetail, summaryParts } from './activity.mjs'
import { cronToForm, everyText, formToCron, HEARTBEAT_EVERY, HEARTBEAT_TITLE, hostOf, lastLine, mayText, readsYourMail, missedText, modelName, scheduleCardHtml, whenLine } from './scheduled.mjs'

const now = new Date(2026, 8, 23, 20, 0).getTime()
const at = (d, h, m = 0) => new Date(2026, 8, d, h, m).getTime()

describe('a schedule in words, as board 5 writes it', () => {
  const morning = { id: 's_1', kind: 'schedule', title: 'Check new job postings', enabled: true, when: 'Every weekday at 8:00 AM', nextRunAt: at(28, 8), onMissed: 'once', allow: ['C:\\Users\\a\\Golaam\\applications'], state: { runs: [{ at: at(23, 8), summary: '3 new postings, drafted 1' }] } }

  test('when, and when next', () => {
    expect(whenLine(morning, now)).toMatch(/^Every weekday at 8:00 AM · next Mon 8:00/)
    expect(whenLine({ ...morning, enabled: false }, now)).toBe('Every weekday at 8:00 AM · paused')
    expect(whenLine({ ...morning, running: true }, now)).toBe('Every weekday at 8:00 AM · running now')
  })
  // Step 7 (U7): a one-time reminder's words carry its time; once run, it is not "paused".
  test('one time only: its own words, no "next", never "paused"', () => {
    const once = { ...morning, once: true, when: 'Once · Fri, Nov 6, 9:00 AM' }
    expect(whenLine(once, now)).toBe('Once · Fri, Nov 6, 9:00 AM')
    expect(whenLine({ ...once, enabled: false, when: 'Once · ran Fri, Nov 6, 9:00 AM' }, now)).toBe('Once · ran Fri, Nov 6, 9:00 AM')
    expect(whenLine({ ...once, running: true }, now)).toBe('Once · Fri, Nov 6, 9:00 AM · running now')
  })

  test('what happened last', () => {
    expect(lastLine(morning, now)).toMatch(/^Last: 8:00 AM · 3 new postings, drafted 1$/)
    expect(lastLine({ ...morning, state: { runs: [] } }, now)).toBe('Not run yet')
  })

  test('what it may do on its own, and when the computer was off', () => {
    expect(mayText(morning, 'C:\\Users\\a')).toBe('Read web pages. Save files in ~/Golaam/applications. Anything else asks you first, in One last look.')
    expect(mayText({ ...morning, allow: [] }, '')).toBe('Read web pages. Anything else asks you first, in One last look.')
    expect(missedText(morning)).toBe('Run once when it is back, not once for every missed day.')
    expect(missedText({ ...morning, onMissed: 'skip' })).toBe('Skip it, and wait for the next time.')
  })

  test('the model it runs on', () => {
    expect(modelName({ ANTHROPIC_MODEL: 'claude-opus-5' })).toBe('Claude Opus 5')
    expect(modelName({ ANTHROPIC_MODEL: 'claude-sonnet-4-5-20250929' })).toBe('Claude Sonnet 4.5')
    expect(modelName({ OLLAMA_MODEL: 'qwen2.5:7b' })).toBe('qwen2.5:7b')
    expect(modelName({})).toBe('')
  })
})

describe('a watch and the heartbeat', () => {
  const watch = { id: 's_2', kind: 'watch', title: 'ThinkPad T14 under $1,000', enabled: true, url: 'https://www.bestbuy.ca/x', condition: 'price_below', value: '1000', everyMinutes: 30, state: { runs: [], watch: { lastCheckedAt: at(23, 19, 40), matched: false } } }

  test('no model, and what the last look found', () => {
    expect(whenLine(watch, now)).toBe('Checks bestbuy.ca every 30 min · no model used')
    expect(lastLine(watch, now)).toMatch(/^Last check 7:40 PM · not yet$/)
    expect(lastLine({ ...watch, state: { watch: { lastCheckedAt: at(23, 19, 40), error: 'Timed out.' } } }, now)).toMatch(/could not read the page/)
    expect(mayText(watch)).toMatch(/uses no model/)
    expect(everyText(15)).toBe('every 15 min')
    expect(everyText(120)).toBe('every 2 hours')
    expect(hostOf('https://www.bestbuy.ca/x')).toBe('bestbuy.ca')
  })

  test('the heartbeat counts its quiet checks, and says when it last spoke up', () => {
    const hb = { id: 's_heartbeat', kind: 'heartbeat', title: 'Heartbeat', enabled: true, when: 'Every hour, 08:00 to 22:00', state: { quiet: { day: '2026-9-23', count: 14 }, runs: [{ at: at(23, 15), summary: 'Nothing needed you.', quiet: true }, { at: at(23, 14, 10), summary: 'Your 3 PM call moved' }] } }
    expect(whenLine(hb, now)).toBe('Every hour, 08:00 to 22:00 · 14 quiet checks today')
    expect(lastLine(hb, now)).toMatch(/^Last spoke up: 2:10 PM · “Your 3 PM call moved”$/)
    expect(whenLine({ ...hb, enabled: false }, now)).toMatch(/^Off/)
  })

  test('the chat card says scheduled, watching, paused or removed', () => {
    expect(scheduleCardHtml(watch, now)).toContain('>watching<')
    expect(scheduleCardHtml({ ...watch, kind: 'schedule', when: 'Every day at 8:00 AM' }, now)).toContain('>scheduled<')
    expect(scheduleCardHtml({ ...watch, enabled: false }, now)).toContain('>paused<')
    expect(scheduleCardHtml({ ...watch, removed: true }, now)).toContain('>removed<')
  })
})

describe('Change: repeat in words, and back to the same cron', () => {
  test.each([
    ['0 8 * * 1-5', 'weekday'],
    ['30 7 * * *', 'day'],
    ['0 9 * * 1', 'week'],
    ['0 * * * *', 'hour'],
    ['*/15 9-17 * * *', 'custom'],
  ])('%s is %s, and back', (cron, repeat) => {
    const form = cronToForm(cron)
    expect(form.repeat).toBe(repeat)
    expect(formToCron(form)).toBe(cron)
  })
})

describe('the card: New, and "1 new"', () => {
  test('unseen notices are counted', () => {
    const parts = summaryParts({ items: [], counts: { working: 0, needsYou: 0 }, notices: [{ seen: false }, { seen: true }] })
    expect(parts).toEqual([{ text: '1 new', accent: true }])
  })
  test('a watch says where; the heartbeat says what', () => {
    expect(noticeDetail({ kind: 'watch', detail: 'bestbuy.ca · https://www.bestbuy.ca/x', at: at(23, 21, 40) }, now)).toMatch(/^bestbuy\.ca · Wed 9:40 PM$|^bestbuy\.ca · 9:40 PM$/)
    expect(noticeDetail({ kind: 'heartbeat', detail: 'Your 3 PM call moved to 4 PM.\nMore.', at: at(23, 14, 10) }, now)).toMatch(/^Your 3 PM call moved to 4 PM\. · 2:10 PM$/)
  })
})

describe('Settings › Background, the look (board "One Golaam", step 1)', () => {
  test('every 3 hours is a choice: its own default showed as "Every 30 min" when it was not one', () => {
    expect(HEARTBEAT_EVERY).toContain(180);
    expect(everyText(180)).toBe('every 3 hours');
  });

  // Board "Mail at the desk" (M2a): the mailbox is set in Settings › Your mail; Background says which one the look reads.
  test('Background says which mailbox the look reads, and where to change it', () => {
    const html = readsYourMail({ account: { address: 'ana@gmail.com', host: 'imap.gmail.com', port: 993 }, passwordSet: true });
    expect(html).toContain('Reads Your mail');
    expect(html).toContain('ana@gmail.com');
    expect(html).toContain('<button type="button" class="btn sm" data-open-settings="mail">Change in Your mail</button>');
    const unset = readsYourMail({ account: null, passwordSet: false });
    expect(unset).toContain('Your mail is not set');
    expect(unset).toContain('data-open-settings="mail">Set it in Your mail</button>');
  });

  test('its name and what it may do on its own: reads, never acts', () => {
    expect(HEARTBEAT_TITLE).toBe('Golaam keeps an eye out');
    expect(mayText({ kind: 'heartbeat', allow: [] }, 'C:/h')).toContain('never sends, replies, moves or deletes anything');
  });
});
