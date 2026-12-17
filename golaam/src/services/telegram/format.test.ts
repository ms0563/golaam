import { describe, expect, test } from 'bun:test'
import { homedir } from 'os'
import { join } from 'path'
import { activityMessage, bar, filesToSend, finishedMessage, markdownToHtml, noticeMessage, reviewMessage, reviewOutcome, scheduledMessage, shortPath } from './format.js'

describe('Golaam’s answers, as Telegram shows formatting', () => {
  test('headings, bold, italics, lists, code and links', () => {
    expect(markdownToHtml('## Top 3\n\n- **Claude** finds *enzymes*\n- `SQLite` 4.0\n\n[HN](https://news.ycombinator.com)')).toBe(
      '<b>Top 3</b>\n\n• <b>Claude</b> finds <i>enzymes</i>\n• <code>SQLite</code> 4.0\n\n<a href="https://news.ycombinator.com">HN</a>',
    )
  })
  test('anything that is not formatting is escaped, even inside code', () => {
    expect(markdownToHtml('a < b & c > d')).toBe('a &lt; b &amp; c &gt; d')
    expect(markdownToHtml('```\n<script>x</script>\n```')).toBe('<pre>&lt;script&gt;x&lt;/script&gt;</pre>')
  })
  test('snake_case and 2*3 are not read as italics', () => {
    expect(markdownToHtml('use file_name_here and 2*3*4')).toBe('use file_name_here and 2*3*4')
  })
  test('a closing Sources part folds away', () => {
    expect(markdownToHtml('Answer.\n\nSources:\n- news.ycombinator.com\n- anthropic.com')).toBe(
      'Answer.\n\n<blockquote expandable><i>Sources</i>\n• news.ycombinator.com\n• anthropic.com</blockquote>',
    )
  })
  test('quotes become quote blocks', () => {
    expect(markdownToHtml('> He said\n> so\n\nThen')).toBe('<blockquote>He said\nso</blockquote>\n\nThen')
  })
})

describe('the bar', () => {
  test('▰▰▰▱▱▱▱▱', () => {
    expect(bar(3, 8)).toBe('▰▰▰▱▱▱▱▱')
    expect(bar(3, 5)).toBe('▰▰▰▰▰▱▱▱')
    expect(bar(0, 0)).toBe('▱▱▱▱▱▱▱▱')
  })
})

describe('the messages, as board 10 (redrawn) draws them: no emoji', () => {
  const now = new Date(2026, 8, 23, 20, 12).getTime()
  const RULE = '──────────'
  const EMOJI = /\p{Extended_Pictographic}/u
  test('/activity: each item on its lines, a rule between, its own buttons', () => {
    const { text, buttons } = activityMessage([
      { id: 't_a_000001', kind: 'task', title: 'Drafting applications', status: 'needs_you', progress: { done: 2, total: 5, current: 'Ranking' }, doing: 'Ranking 40 postings', reviews: [{ id: 'r_x_000000', title: 'Save a new file', where: join(homedir(), 'Golaam', 'applications', 'acme.md') }], canStop: true },
      { id: 't_b_000002', kind: 'task', title: 'Four step files', status: 'done', ended: new Date(2026, 8, 23, 19, 12).getTime(), result: '## Wrote step1–4.md', reviews: [], canStop: false },
    ], [{ title: 'Check new postings', nextRunAt: new Date(2026, 8, 28, 8).getTime() }], now)
    expect(text.startsWith(`<b>Activity</b> <i>today</i>\n${RULE}\n`)).toBe(true)
    expect(text).toContain('<b>Drafting applications</b>\n▰▰▰▱▱▱▱▱ <i>step 3 of 5</i>\n<i>Ranking 40 postings</i>')
    expect(text).toContain('<b>Needs you</b> — save a new file <code>acme.md</code>')
    expect(text).toContain('<b>Four step files</b> <i>done at 7:12 PM</i>\n<i>Wrote step1–4.md</i>')
    expect(text).toContain('<i>Coming up: Check new postings, Mon 8:00 AM</i>')
    expect(buttons).toEqual([[{ text: 'Review', callback_data: 'rv:all' }], [{ text: 'Stop drafting applications', callback_data: 'st:t_a_000001' }]])
    expect(EMOJI.test(text + JSON.stringify(buttons))).toBe(false)
  })
  test('/activity with nothing to show', () => {
    expect(activityMessage([], [], now).text).toContain('Nothing going, and nothing finished today.')
  })
  test('/scheduled', () => {
    const { text, buttons } = scheduledMessage([{ id: 's_a_000001', kind: 'schedule', title: 'Morning postings', enabled: true, when: 'Weekdays at 8:00 AM', nextRunAt: new Date(2026, 8, 28, 8).getTime() }, { id: 's_heartbeat', kind: 'heartbeat', title: 'Heartbeat', enabled: false, when: '' }], now)
    expect(text).toContain('<b>Morning postings</b>\n<i>schedule · Weekdays at 8:00 AM, next Mon 8:00 AM</i>')
    expect(text).toContain('<b>Heartbeat</b>\n<i>heartbeat · paused</i>')
    expect(buttons).toEqual([[{ text: 'Run now: Morning postings', callback_data: 'rn:s_a_000001' }]])
    expect(EMOJI.test(text)).toBe(false)
  })
  test('One last look: the file, where it came from, the first lines folded', () => {
    const text = reviewMessage({ title: 'Telegram: draft it' }, { title: 'Save a new file', where: join(homedir(), 'Golaam', 'acme.md'), toolName: 'Write', input: { content: 'Dear Acme team,\nI am writing…' }, expires: new Date(2026, 8, 24, 21, 42).getTime() }, now)
    expect(text).toBe('<b>One last look</b>\nSave a new file\n<code>~/Golaam/acme.md</code>\n<i>from</i> <b>draft it</b>\n<blockquote expandable>Dear Acme team,\nI am writing…</blockquote>\n<i>Waits until Thu 9:42 PM</i>')
  })
  // Board 7: what it is for, as the person's own words only when they are theirs.
  test('One last look: "You asked" for the person\'s own message, "The task" for a brief the AI wrote', () => {
    const review = { title: 'Run a command', where: '', toolName: 'Bash', input: { command: 'ls' }, expires: new Date(2026, 8, 24, 21, 42).getTime() }
    expect(reviewMessage({ title: 'Telegram: tidy' }, review, now, { asked: 'tidy my <downloads>', yours: true })).toContain('<i>from</i> <b>tidy</b>\n<i>You asked</i> “tidy my &lt;downloads&gt;”\n')
    expect(reviewMessage({ title: 'Tidy' }, review, now, { asked: 'Sort the files in ~/Downloads by type', yours: false })).toContain('<i>The task</i> “Sort the files in ~/Downloads by type”')
    expect(reviewMessage({ title: 'Tidy' }, review, now, { asked: '', yours: false })).not.toContain('The task')
  })
  test('an email with a file attached (board 5.2): the file named under its subject', () => {
    const text = reviewMessage({ title: 'Telegram: send the form' }, { title: 'Send an email to sarah@x.example', where: '', toolName: 'SendEmail', input: { subject: 'Re: Deposit form', text: 'Attached.', attachments: [{ filename: 'deposit-form (filled).pdf', size: 188416, pages: 2 }] }, expires: new Date(2026, 8, 24, 21, 42).getTime() }, now)
    expect(text).toContain('<blockquote expandable>Subject: Re: Deposit form\nAttached: deposit-form (filled).pdf · 2 pages · 184 KB\n\nAttached.</blockquote>')
  })
  test('what a review says once answered', () => {
    expect(reviewOutcome('approve', 'phone')).toBe('<b>Approved</b> — it carries on.')
    expect(reviewOutcome('approve', 'golaam')).toBe('<b>Approved</b> in Golaam — it carries on.')
    expect(reviewOutcome('decline', 'phone')).toBe('<b>Not done</b> — it carries on without it.')
  })
  test('a watch that found it: open the page, or stop watching', () => {
    const { text, buttons } = noticeMessage({ kind: 'watch', title: 'The ThinkPad T14 is $949', detail: 'bestbuy.ca · https://bestbuy.ca/x', scheduleId: 's_w_000001' }, { url: 'https://bestbuy.ca/x' })
    expect(text).toBe('<b>The ThinkPad T14 is $949</b>\n<i>bestbuy.ca</i>')
    expect(buttons).toEqual([[{ text: 'Open the page', url: 'https://bestbuy.ca/x' }, { text: 'Stop watching', callback_data: 'pw:s_w_000001' }]])
  })
  test('a road\'s reminder (board "Applications", 3.1, step 2d): Done, or remind me in 3 days', () => {
    const { text, buttons } = noticeMessage({ kind: 'road', title: '7 days left: Register for the SAT', detail: 'Your road to MIT · by 2026-09-05', scheduleId: 's_a_000001', step: 2 })
    expect(text).toBe('<b>7 days left: Register for the SAT</b>\n<i>Your road to MIT · by 2026-09-05</i>')
    expect(buttons).toEqual([[{ text: 'Done', callback_data: 'dn:s_a_000001:2' }, { text: 'Remind me in 3 days', callback_data: 'sz:s_a_000001:2' }]])
  })
  test('finished work, its files one tap away, and work that did not finish', () => {
    expect(finishedMessage({ id: 't_a_000001', title: 'Report', status: 'done', result: '# Done it\nmore' })).toEqual({ text: '<b>Report</b> <i>done</i>\n<i>Done it</i>', buttons: [[{ text: 'Read it', callback_data: 'rd:t_a_000001' }]] })
    expect(finishedMessage({ id: 't_a_000001', title: 'Report', status: 'done', result: 'x' }, 2).buttons![0]![1]).toEqual({ text: 'Send me the 2 files', callback_data: 'sf:t_a_000001' })
    expect(finishedMessage({ id: 't_a_000001', title: 'Report', status: 'failed', error: 'No network' }).text).toBe('<b>Report</b> <i>did not finish</i>\n<i>No network</i>')
  })
  test('paths from ~', () => {
    expect(shortPath(join(homedir(), 'Golaam', 'x.md'))).toBe('~/Golaam/x.md')
    expect(shortPath('/etc/x')).toBe('/etc/x')
  })
})

describe('files that may go to the phone', () => {
  const home = homedir()
  const ws = join(home, 'Golaam')
  const exists = () => true
  test('pictures and documents inside the task’s folder or Golaam’s, nothing else', () => {
    const text = `Saved ${join(ws, 'poster.png')} and ${join(ws, 'letter.pdf')}. Also ${join(home, '.ssh', 'id_rsa')} and ${join(home, 'Desktop', 'secret.png')} and ~/Golaam/notes.md`
    expect(filesToSend(text, [ws, join(home, '.golaam')], exists)).toEqual([
      { path: join(ws, 'poster.png'), photo: true },
      { path: join(ws, 'letter.pdf'), photo: false },
      { path: join(home, 'Golaam', 'notes.md'), photo: false },
    ])
  })
  test('one file named two ways goes once (a Markdown link names it twice)', () => {
    const text = `Found it: [C:\\Users\\me\\Golaam\\UNGA.txt](<C:/Users/me/Golaam/UNGA.txt>)`
    expect(filesToSend(text, ['C:\\Users\\me\\Golaam'], exists, 'win32')).toEqual([
      { path: 'C:\\Users\\me\\Golaam\\UNGA.txt', photo: false },
    ])
  })
  test('only files that are there', () => {
    expect(filesToSend(join(ws, 'gone.png'), [ws], () => false)).toEqual([])
  })
})

describe('a skill to keep, on the phone (board 5.4)', () => {
  test('its name, when it is used, and every word, folded', () => {
    const text = reviewMessage({ title: 'Telegram: write it' }, { title: 'Learn how you like it done: Cover letters', where: '', toolName: 'LearnSkill', input: { title: 'Cover letters', when: 'when writing a cover letter', text: 'Under 250 words.' }, expires: new Date(2026, 8, 24, 21, 42).getTime() }, Date.now())
    expect(text).toContain('Learn how you like it done: Cover letters')
    expect(text).toContain('<blockquote expandable>Cover letters · when writing a cover letter\n\nUnder 250 words.</blockquote>')
  })
})
