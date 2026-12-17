import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { Database } from 'bun:sqlite'
import { dirname, join } from 'path'
import { openCodeDatabasePath } from '../../utils/transcriptView.ts'
import { addNotice } from '../activity/notices.js'
import { askReview, createTask, getTask, getTasksDir, taskFiles } from '../activity/tasks.js'
import {
  sendFileToPhone,
  chunks,
  connectTelegram,
  deliver,
  handleUpdate,
  normalizeCode,
  pairingCode,
  readConfig,
  readRuntime,
  startChatTurn,
  telegramStatus,
  writeConfig,
  type Deps,
  type TelegramConfig,
  type TelegramRuntime,
  type TgUpdate,
} from './telegram.js'
import { when } from './format.js'

let home: string
const saved: Record<string, string | undefined> = {}
beforeAll(() => {
  for (const k of ['GOLAAM_CONFIG_DIR', 'GOLAAM_WORKSPACE_DIR', 'TELEGRAM_BOT_TOKEN']) saved[k] = process.env[k]
  home = mkdtempSync(join(tmpdir(), 'golaam-telegram-'))
  process.env.GOLAAM_CONFIG_DIR = home
  process.env.GOLAAM_WORKSPACE_DIR = join(home, 'ws')
  process.env.TELEGRAM_BOT_TOKEN = '123456:' + 'A'.repeat(35)
  if (!getTasksDir().startsWith(home)) throw new Error('not inside the test home')
})
beforeEach(() => {
  rmSync(join(home, 'activity'), { recursive: true, force: true })
  rmSync(join(home, 'telegram'), { recursive: true, force: true })
})
afterAll(() => {
  for (const [k, v] of Object.entries(saved)) {
    if (v === undefined) delete process.env[k]
    else process.env[k] = v
  }
  rmSync(home, { recursive: true, force: true })
})

/** A Telegram that records what it was asked, and answers like the real one. */
function fakeTelegram(answers: Record<string, unknown> = {}) {
  const calls: { method: string; body: Record<string, any> }[] = []
  let id = 100
  const call = async (method: string, body: Record<string, any> = {}) => {
    calls.push({ method, body })
    if (method in answers) {
      const a = answers[method]
      if (a instanceof Error) throw a
      return a
    }
    if (method === 'sendMessage') return { message_id: ++id }
    return true
  }
  return { call, calls, sent: () => calls.filter(c => c.method === 'sendMessage').map(c => c.body.text as string) }
}

// Board "Steer a research run": a research stopped on the computer is said so on the phone, and no longer followed.
describe('research followed from the phone', () => {
  test('stopped: "Research stopped", once', async () => {
    const { createLocalResearchJob, stopJob } = await import('../../commands/research/researchJob.ts')
    const job = createLocalResearchJob('green tea')
    stopJob(job.dir)
    const tg = fakeTelegram()
    const runtime: TelegramRuntime = { ...readRuntime(), research: [job.id] }
    await deliver(paired(), runtime, deps(tg))
    expect(tg.sent()).toEqual(['<b>Research stopped</b> green tea'])
    expect(runtime.research).toBeUndefined()
  })

  // Board "Paper draft": its outline waits for the person; the phone is told once, and the run still followed.
  test('a paper draft waiting for its outline: "Outline ready", once', async () => {
    const { createLocalResearchJob, writeLive } = await import('../../commands/research/researchJob.ts')
    const job = createLocalResearchJob('battery ageing')
    writeLive(job.dir, { depth: 'proper', round: 1, of: 8, sources: [], kind: 'paper', outline: { title: 'T', sections: [{ title: 'A', covers: '', papers: [] }] }, waiting: true })
    const tg = fakeTelegram()
    const runtime: TelegramRuntime = { ...readRuntime(), research: [job.id] }
    await deliver(paired(), runtime, deps(tg))
    await deliver(paired(), runtime, deps(tg))
    expect(tg.sent()).toEqual(['<b>Outline ready</b> battery ageing\nApprove it in Golaam on the computer: its card in Research, or /activity in the terminal.'])
    expect(runtime.research).toEqual([job.id])
  })
})

// Board "Applications: find, check, track" (3.1, step 2d): a road's reminder on the phone; Done ticks the
// step (no more reminders), Remind me in 3 days asks again then.
describe("a road's reminders on the phone", () => {
  test('Done ticks the step; Remind me in 3 days; a road no longer followed is said', async () => {
    const { createSchedule, getSchedule } = await import('../activity/schedules.js')
    const s = createSchedule({ kind: 'schedule', title: 'Road: Your road to MIT', road: { dir: join(home, 'run'), title: 'Your road to MIT', steps: [{ n: 1, title: 'Tests', text: 'Register for the SAT', by: '2027-09-05' }] }, cwd: join(home, 'ws'), runsOn: {} }).schedule!
    const tg = fakeTelegram()
    const now = Date.UTC(2027, 7, 1, 12)
    const tap = (data: string, update_id: number) => handleUpdate({ update_id, callback_query: { id: `cb${update_id}`, from: me, data, message: { message_id: 101, chat: { id: 1001, type: 'private' }, text: '7 days left' } } }, paired(), readRuntime(), deps(tg, now))
    await tap(`sz:${s.id}:1`, 40)
    expect(getSchedule(s.id)!.state.snoozed).toEqual({ '1': now + 3 * 86_400_000 })
    expect(tg.calls.find(c => c.method === 'answerCallbackQuery')!.body.text).toBe('I will remind you in 3 days')
    await tap(`dn:${s.id}:1`, 41)
    expect(getSchedule(s.id)!.road!.steps[0]!.done).toBe(true)
    expect(tg.calls.filter(c => c.method === 'answerCallbackQuery').at(-1)!.body.text).toBe('Ticked: done')
    await tap('dn:s_zzzz_000000:1', 42)
    expect(tg.calls.filter(c => c.method === 'answerCallbackQuery').at(-1)!.body.text).toBe('It is no longer followed')
  })
})

function fakeStart(dir: string) {
  writeFileSync(join(dir, 'pid'), String(process.pid))
  taskFiles.status(dir, 'running')
}

const me = { id: 1, first_name: 'Ada' }
const stranger = { id: 2, first_name: 'Someone' }
const msg = (from: typeof me, text: string, update_id = 1): TgUpdate => ({ update_id, message: { message_id: update_id, chat: { id: from.id + 1000, type: 'private' }, from, text } })
const paired = (): TelegramConfig => ({ bot: { id: 9, username: 'GolaamBot', name: 'Golaam' }, owner: { id: me.id, chatId: 1001, name: 'Ada', pairedAt: 1000 }, sends: { new: true, needsYou: true, finished: true, chat: true } })
const deps = (tg: ReturnType<typeof fakeTelegram>, now = Date.now()): Deps => ({ call: tg.call, now, startTask: fakeStart, glance: async () => ({ items: [], coming: [] }) })

describe('pairing (OpenClaw’s rules)', () => {
  test('8 characters, none of 0 O 1 I', () => {
    for (let i = 0; i < 200; i++) expect(pairingCode()).toMatch(/^[A-HJ-NP-Z2-9]{8}$/)
  })
  test('the code however it is typed or sent', () => {
    expect(normalizeCode('/start K7PX3QMA')).toBe('K7PX3QMA')
    expect(normalizeCode('k7px 3qma')).toBe('K7PX3QMA')
    expect(normalizeCode('K7PX-3QMA')).toBe('K7PX3QMA')
  })

  test('connecting checks the token with Telegram, keeps it, and starts a pairing', async () => {
    const tg = fakeTelegram({ getMe: { id: 9, is_bot: true, username: 'GolaamBot', first_name: 'Golaam' } })
    let kept = ''
    const { status } = await connectTelegram('123456:' + 'B'.repeat(35), { call: tg.call, saveToken: t => (kept = t), now: 5000 })
    expect(kept).toBe('123456:' + 'B'.repeat(35))
    expect(status).toMatchObject({ connected: true, bot: { username: 'GolaamBot' } })
    expect(status!.pairing!.link).toBe(`https://t.me/GolaamBot?start=${status!.pairing!.code}`)
    expect(status!.pairing!.expires).toBe(5000 + 60 * 60_000)
  })

  test('a wrong token is said plainly', async () => {
    expect((await connectTelegram('nonsense')).error).toMatch(/does not look like a bot token/)
    const { TelegramError } = await import('./telegram.js')
    const tg = fakeTelegram({ getMe: new TelegramError('Unauthorized', 401) })
    expect((await connectTelegram('123456:' + 'C'.repeat(35), { call: tg.call, saveToken: () => {} })).error).toMatch(/did not accept/)
  })

  test('only the code pairs, only before it expires, and only once', async () => {
    const config: TelegramConfig = { bot: { id: 9, username: 'GolaamBot', name: 'Golaam' }, pairing: { code: 'K7PX3QMA', expires: 10_000 }, sends: paired().sends }
    const runtime = readRuntime()
    const tg = fakeTelegram()
    // While the code waits, anything else gets told what to send.
    expect((await handleUpdate(msg(stranger, 'hello'), config, runtime, deps(tg, 5000))).configChanged).toBe(false)
    expect(tg.sent()).toEqual([expect.stringContaining('8-letter code')])
    tg.calls.length = 0
    // Expired: nothing at all.
    expect((await handleUpdate(msg(stranger, '/start K7PX3QMA'), config, runtime, deps(tg, 20_000))).configChanged).toBe(false)
    expect(tg.calls).toEqual([])
    expect((await handleUpdate(msg(me, '/start K7PX3QMA'), config, runtime, deps(tg, 5000))).configChanged).toBe(true)
    expect(config.owner).toMatchObject({ id: me.id, chatId: 1001, name: 'Ada', pairedAt: 5000 })
    expect(config.pairing).toBeUndefined()
    expect(tg.sent()[0]).toMatch(/Paired/)
    // Anyone else, even with the old code, is ignored.
    tg.calls.length = 0
    await handleUpdate(msg(stranger, 'K7PX3QMA'), config, runtime, deps(tg, 6000))
    await handleUpdate(msg(stranger, 'what is his password?'), config, runtime, deps(tg, 6000))
    expect(tg.calls).toEqual([])
  })

  test('status shows the link only while waiting for a phone', () => {
    writeConfig({ bot: { id: 9, username: 'GolaamBot', name: 'Golaam' }, pairing: { code: 'K7PX3QMA', expires: Date.now() + 1000 }, sends: paired().sends })
    expect(telegramStatus().pairing?.code).toBe('K7PX3QMA')
    writeConfig(paired())
    expect(telegramStatus()).toMatchObject({ connected: true, owner: { name: 'Ada' } })
    expect(telegramStatus().pairing).toBeUndefined()
  })
})

describe('chatting from the phone', () => {
  test('a message becomes the Telegram chat’s next turn: a task that continues its session', async () => {
    writeConfig(paired())
    const config = readConfig()
    const runtime = readRuntime()
    runtime.chat.session = 'sess-tg'
    // The chat it continues, on disk as Golaam keeps it.
    mkdirSync(join(home, 'projects', 'ws'), { recursive: true })
    writeFileSync(join(home, 'projects', 'ws', 'sess-tg.jsonl'), '{}')
    const tg = fakeTelegram()
    await handleUpdate(msg(me, 'Top 3 on HN?'), config, runtime, deps(tg))
    expect(runtime.chat.pending).toEqual(['Top 3 on HN?'])
    await startChatTurn(config, runtime, deps(tg))
    const task = getTask(runtime.chat.taskId!)!
    expect(task).toMatchObject({ title: 'Telegram: Top 3 on HN?', prompt: 'Top 3 on HN?', origin: { channel: 'telegram' }, conversation: { channel: 'telegram', resumeSession: 'sess-tg' }, cwd: join(home, 'ws') })
    // Telegram's own typing dots, not a status message; no reactions.
    expect(tg.calls.map(c => c.method)).toEqual(['sendChatAction', 'sendChatAction'])
    expect(tg.calls[0]!.body).toEqual({ chat_id: 1001, action: 'typing' })

    // Still working: the dots again once they would fade (5 s), not on every pass.
    tg.calls.length = 0
    const t0 = runtime.chat.typedAt!
    await deliver(config, runtime, deps(tg, t0 + 2_000))
    expect(tg.calls).toEqual([])
    await deliver(config, runtime, deps(tg, t0 + 4_500))
    expect(tg.calls.map(c => c.method)).toEqual(['sendChatAction'])

    // It ends: the answer comes, and the chat keeps the session.
    taskFiles.session(task.dir, 'sess-tg-2')
    taskFiles.finish(task.dir, '1. A\n2. B\n3. C')
    tg.calls.length = 0
    await deliver(config, runtime, deps(tg))
    expect(tg.calls.map(c => c.method)).toEqual(['sendMessage'])
    expect(tg.calls[0]!.body).toMatchObject({ text: '1. A\n2. B\n3. C', parse_mode: 'HTML' })
    expect(runtime.chat).toMatchObject({ session: 'sess-tg-2', taskId: undefined })
    // Its end is not sent again as finished work.
    tg.calls.length = 0
    await deliver(config, runtime, deps(tg))
    expect(tg.calls).toEqual([])
  })

  test('its chat deleted in Golaam: the next message starts a fresh one, and says so (board 26)', async () => {
    writeConfig(paired())
    const config = readConfig()
    const runtime = readRuntime()
    runtime.chat.session = 'sess-deleted'
    runtime.chat.thread = 'c_old'
    // golaam-next: chats are rows in OpenCode's database; a throwaway one without this chat.
    const file = openCodeDatabasePath()
    mkdirSync(dirname(file), { recursive: true })
    const db = new Database(file)
    db.run('CREATE TABLE IF NOT EXISTS session (id TEXT PRIMARY KEY)')
    db.close()
    const tg = fakeTelegram()
    await handleUpdate(msg(me, 'Still there?'), config, runtime, deps(tg))
    await startChatTurn(config, runtime, deps(tg))
    const task = getTask(runtime.chat.taskId!)!
    expect(task.conversation?.resumeSession).toBeUndefined()
    expect(task.conversation?.thread).not.toBe('c_old')
    expect(tg.calls.filter(c => c.method === 'sendMessage').map(c => (c.body as { text: string }).text)).toEqual(['That chat was deleted in Golaam, so this is a fresh one.'])
  })

  test('one turn at a time: what arrives meanwhile waits, then goes together', async () => {
    writeConfig(paired())
    const config = readConfig()
    const runtime = readRuntime()
    const tg = fakeTelegram()
    await handleUpdate(msg(me, 'first'), config, runtime, deps(tg))
    await startChatTurn(config, runtime, deps(tg))
    await handleUpdate(msg(me, 'second', 2), config, runtime, deps(tg))
    await handleUpdate(msg(me, 'third', 3), config, runtime, deps(tg))
    await startChatTurn(config, runtime, deps(tg))
    expect(runtime.chat.pending).toEqual(['second', 'third'])
    taskFiles.finish(getTask(runtime.chat.taskId!)!.dir, 'ok')
    await deliver(config, runtime, deps(tg))
    await startChatTurn(config, runtime, deps(tg))
    expect(getTask(runtime.chat.taskId!)!.prompt).toBe('second\n\nthird')
  })

  test('/new, /stop and /activity', async () => {
    writeConfig(paired())
    const config = readConfig()
    const runtime = readRuntime()
    runtime.chat.session = 'old'
    const tg = fakeTelegram()
    await handleUpdate(msg(me, '/new'), config, runtime, deps(tg))
    expect(runtime.chat.session).toBeUndefined()
    await handleUpdate(msg(me, '/stop'), config, runtime, deps(tg))
    expect(tg.sent().at(-1)).toBe('<i>Nothing is running from here.</i>')
    await handleUpdate(msg(me, '/activity'), config, runtime, deps(tg))
    expect(tg.sent().at(-1)).toContain('Nothing going, and nothing finished today.')
    expect(runtime.chat.pending).toEqual([])
  })

  test('Golaam’s own commands go to the chat as typed, each as a turn of its own', async () => {
    writeConfig(paired())
    const config = readConfig()
    const runtime = readRuntime()
    const tg = fakeTelegram()
    await handleUpdate(msg(me, 'hello'), config, runtime, deps(tg))
    await handleUpdate(msg(me, '/studio_caption@GolaamBot soft, for Instagram', 2), config, runtime, deps(tg))
    await handleUpdate(msg(me, 'and then?', 3), config, runtime, deps(tg))
    expect(runtime.chat.pending).toEqual(['hello', '/studio-caption soft, for Instagram', 'and then?'])
    await startChatTurn(config, runtime, deps(tg))
    expect(getTask(runtime.chat.taskId!)!.prompt).toBe('hello')
    for (const expected of ['/studio-caption soft, for Instagram', 'and then?']) {
      taskFiles.finish(getTask(runtime.chat.taskId!)!.dir, 'ok')
      await deliver(config, runtime, deps(tg))
      await startChatTurn(config, runtime, deps(tg))
      expect(getTask(runtime.chat.taskId!)!.prompt).toBe(expected)
    }
    // Sent without the phone's mark, so the chat reads it as a command.
    const { conversationPrompt } = await import('../activity/tasks.js')
    expect(conversationPrompt({ prompt: '/compact' })).toBe('/compact')
    expect(conversationPrompt({ prompt: 'hi' })).toMatch(/^<!-- golaam: from=telegram -->\nhi$/)
  })

  test('what changes Golaam itself stays on the computer; unknown commands say so', async () => {
    writeConfig(paired())
    const config = readConfig()
    const runtime = readRuntime()
    const tg = fakeTelegram()
    await handleUpdate(msg(me, '/permissions'), config, runtime, deps(tg))
    expect(tg.sent().at(-1)).toContain('<b>/permissions</b> is only at the computer.')
    await handleUpdate(msg(me, '/update_config'), config, runtime, deps(tg))
    expect(tg.sent().at(-1)).toContain('<b>/update-config</b> is only at the computer.')
    await handleUpdate(msg(me, '/review'), config, runtime, deps(tg))
    expect(tg.sent().at(-1)).toContain('is not on the phone')
    expect(runtime.chat.pending).toEqual([])
  })

  test('/effort: buttons, and the choice rides on the next turns', async () => {
    writeConfig(paired())
    const config = readConfig()
    const runtime = readRuntime()
    const tg = fakeTelegram()
    await handleUpdate(msg(me, '/effort'), config, runtime, deps(tg))
    const buttons = tg.calls.at(-1)!.body.reply_markup.inline_keyboard.flat()
    expect(buttons.map((b: { text: string }) => b.text)).toEqual(['Low', 'Medium', 'High', 'Max'])
    await handleUpdate({ update_id: 5, callback_query: { id: 'cb', from: me, data: buttons[2].callback_data, message: { message_id: 101, chat: { id: 1001, type: 'private' }, text: 'Effort' } } }, config, runtime, deps(tg))
    expect(tg.sent().at(-1)).toBe('Effort: <b>High</b>.')
    expect(readConfig().phone).toEqual({ effort: 'high' })
    expect(runtime.pick).toBeUndefined()
    await handleUpdate(msg(me, 'think hard', 6), config, runtime, deps(tg))
    await startChatTurn(config, runtime, deps(tg))
    expect(getTask(runtime.chat.taskId!)!.runsOn).toEqual({ GOLAAM_EFFORT_LEVEL: 'high' })
  })

  test('a photo with its question: saved, then read as an attachment', async () => {
    writeConfig(paired())
    const config = readConfig()
    const runtime = readRuntime()
    const tg = fakeTelegram()
    const got: string[] = []
    const d: Deps = { ...deps(tg), download: async (file, name) => (got.push(`${file.file_id} ${name}`), { path: join(home, 'attachments', 'telegram', 'x-photo.jpg') }) }
    await handleUpdate({ update_id: 7, message: { message_id: 7, chat: { id: 1001, type: 'private' }, from: me, caption: 'What plant is this?', photo: [{ file_id: 'small' }, { file_id: 'big' }] } }, config, runtime, d)
    expect(got).toEqual(['big photo-7.jpg'])
    expect(runtime.chat.pending).toEqual([`The user attached these file(s) — use the Read tool to view their contents:\n${join(home, 'attachments', 'telegram', 'x-photo.jpg')}\n\nWhat plant is this?`])
    // Too big, or not handed over: said, and nothing is sent to the chat.
    runtime.chat.pending = []
    const refused: Deps = { ...deps(tg), download: async () => ({ error: 'That file is over 20 MB.' }) }
    await handleUpdate({ update_id: 8, message: { message_id: 8, chat: { id: 1001, type: 'private' }, from: me, document: { file_id: 'd', file_name: 'big.zip' } } }, config, runtime, refused)
    expect(tg.sent().at(-1)).toBe('<i>That file is over 20 MB.</i>')
    expect(runtime.chat.pending).toEqual([])
  })

  test('the runtime keeps what connecting set up, so the bot is not set up on every pass', async () => {
    writeConfig(paired())
    const { writeRuntime } = await import('./telegram.js')
    writeRuntime({ ...readRuntime(), setupVersion: 2, picture: true })
    expect(readRuntime()).toMatchObject({ setupVersion: 2, picture: true })
  })

  test('chatting can be turned off', async () => {
    writeConfig({ ...paired(), sends: { ...paired().sends, chat: false } })
    const config = readConfig()
    const runtime = readRuntime()
    const tg = fakeTelegram()
    await handleUpdate(msg(me, 'hi'), config, runtime, deps(tg))
    expect(runtime.chat.pending).toEqual([])
    expect(tg.sent().at(-1)).toMatch(/turned off/)
  })
})

describe('what reaches the phone', () => {
  // Board "Mail at the desk": an email from the phone chat comes with its words, and Send / Keep as a draft.
  test('an email to send: who, the subject and its words; Send and Keep as a draft answer the same review file', async () => {
    writeConfig(paired())
    const config = readConfig()
    const runtime = readRuntime()
    const { task } = createTask({ title: 'Telegram: write to Sarah', prompt: 'x', cwd: join(home, 'ws'), runsOn: {}, origin: {} }, fakeStart)
    const pending = askReview(task!.dir, { toolName: 'SendEmail', input: { from: 'ana@gmail.com', to: ['sarah.khan@khanlee.example'], cc: [], subject: 'Re: Deposit', text: 'Dear Ms Khan,\nI would settle at £750.' } }, { pollMs: 5 })
    await new Promise(r => setTimeout(r, 20))
    const tg = fakeTelegram()
    await deliver(config, runtime, deps(tg))
    const sent = tg.calls.find(c => c.method === 'sendMessage')!
    expect(sent.body.text).toContain('Send an email to sarah.khan@khanlee.example')
    expect(sent.body.text).toContain('Subject: Re: Deposit')
    expect(sent.body.text).toContain('I would settle at £750.')
    expect(sent.body.text).not.toContain('Attached')
    // Board 7: the no on the left, the yes on the right.
    const [keep, send] = sent.body.reply_markup.inline_keyboard[0]
    expect([keep.text, send.text]).toEqual(['Keep as a draft', 'Send'])
    expect(send.callback_data).toMatch(/^a:r_/)
    expect(keep.callback_data).toMatch(/^d:r_/)
    await handleUpdate({ update_id: 19, callback_query: { id: 'cb', from: me, data: keep.callback_data, message: { message_id: 101, chat: { id: 1001, type: 'private' } } } }, config, runtime, deps(tg))
    expect(await pending).toMatchObject({ behavior: 'deny' })
  })

  test('a review, with buttons that answer the same review file', async () => {
    writeConfig(paired())
    const config = readConfig()
    const runtime = readRuntime()
    const { task } = createTask({ title: 'Draft applications', prompt: 'x', cwd: join(home, 'ws'), runsOn: {}, origin: {} }, fakeStart)
    const pending = askReview(task!.dir, { toolName: 'Write', input: { file_path: join(home, 'ws', 'acme.md'), content: 'Dear Acme team,' } }, { pollMs: 5 })
    await new Promise(r => setTimeout(r, 20))
    const tg = fakeTelegram()
    await deliver(config, runtime, deps(tg))
    const sent = tg.calls.find(c => c.method === 'sendMessage')!
    expect(sent.body.text).toContain('One last look')
    expect(sent.body.text).toContain('Dear Acme team,')
    // Board 7: the no on the left, the yes on the right named by what it does; the task's brief, as the AI's.
    const [decline, approve] = sent.body.reply_markup.inline_keyboard[0]
    expect([decline.text, approve.text]).toEqual(['Don’t proceed', 'Save it'])
    expect(approve.callback_data).toMatch(/^a:r_/)
    expect(sent.body.text).toContain('The task</i> “x”')
    expect(decline.callback_data).toMatch(/^d:r_/)
    // Sent once.
    tg.calls.length = 0
    await deliver(config, runtime, deps(tg))
    expect(tg.calls).toEqual([])
    // Tapped on the phone.
    await handleUpdate({ update_id: 9, callback_query: { id: 'cb', from: me, data: approve.callback_data, message: { message_id: 101, chat: { id: 1001, type: 'private' } } } }, config, runtime, deps(tg))
    expect(await pending).toMatchObject({ behavior: 'allow' })
    expect(tg.calls.find(c => c.method === 'editMessageText')!.body.text).toContain('Approved')
    // A stranger's tap does nothing.
    tg.calls.length = 0
    await handleUpdate({ update_id: 10, callback_query: { id: 'cb2', from: stranger, data: approve.callback_data } }, config, runtime, deps(tg))
    expect(tg.calls).toEqual([])
  })

  test('answered in Golaam instead: the phone’s buttons go', async () => {
    writeConfig(paired())
    const config = readConfig()
    const runtime = readRuntime()
    const { task } = createTask({ title: 'Draft', prompt: 'x', cwd: join(home, 'ws'), runsOn: {}, origin: {} }, fakeStart)
    void askReview(task!.dir, { toolName: 'Bash', input: { command: 'ls' } }, { pollMs: 5 })
    await new Promise(r => setTimeout(r, 20))
    const tg = fakeTelegram()
    await deliver(config, runtime, deps(tg))
    const { answerReview } = await import('../activity/tasks.js')
    answerReview(task!.id, getTask(task!.id)!.reviews[0]!.id, { decision: 'decline' })
    tg.calls.length = 0
    await deliver(config, runtime, deps(tg))
    expect(tg.calls.map(c => c.method)).toEqual(['editMessageText'])
    expect(tg.calls[0]!.body.text).toContain('Not done')
    expect(Object.keys(runtime.sent.reviews)).toEqual([])
  })

  test('New: notices since pairing, each once; and it can be turned off', async () => {
    writeConfig(paired())
    const config = readConfig()
    const runtime = readRuntime()
    addNotice({ kind: 'watch', title: 'Before pairing', detail: 'x', at: 500 })
    addNotice({ kind: 'watch', title: 'The ThinkPad T14 is $949', detail: 'bestbuy.ca · https://bestbuy.ca/x' })
    const tg = fakeTelegram()
    await deliver(config, runtime, deps(tg))
    expect(tg.sent()).toEqual(['<b>The ThinkPad T14 is $949</b>\n<i>bestbuy.ca</i>'])
    await deliver(config, runtime, deps(tg))
    expect(tg.sent().length).toBe(1)
    config.sends.new = false
    addNotice({ kind: 'heartbeat', title: 'Golaam noticed', detail: 'y' })
    await deliver(config, runtime, deps(tg))
    expect(tg.sent().length).toBe(1)
  })

  test('work it finished, once; not a schedule’s run (that is a notice)', async () => {
    writeConfig(paired())
    const config = readConfig()
    const runtime = readRuntime()
    const a = createTask({ title: 'Four step files', prompt: 'x', cwd: join(home, 'ws'), runsOn: {}, origin: {} }, fakeStart).task!
    const b = createTask({ title: 'Scheduled run', prompt: 'x', cwd: join(home, 'ws'), runsOn: {}, origin: { scheduleId: 's_x_000000' } }, fakeStart).task!
    taskFiles.finish(a.dir, '## Wrote four files\nMore.')
    taskFiles.finish(b.dir, 'Done.')
    const tg = fakeTelegram()
    await deliver(config, runtime, deps(tg))
    expect(tg.sent()).toEqual([`<b>Four step files</b> <i>done at ${when(getTask(a.id)!.ended)}</i>\n<i>Wrote four files</i>`])
    expect(tg.calls[0]!.body.reply_markup.inline_keyboard[0][0]).toEqual({ text: 'Read it', callback_data: `rd:${a.id}` })
    await deliver(config, runtime, deps(tg))
    expect(tg.sent().length).toBe(1)
  })

  test('nothing is sent before a phone is paired', async () => {
    const config: TelegramConfig = { bot: { id: 9, username: 'GolaamBot', name: 'Golaam' }, sends: paired().sends }
    addNotice({ kind: 'watch', title: 'x', detail: 'y' })
    const tg = fakeTelegram()
    await deliver(config, readRuntime() as TelegramRuntime, deps(tg))
    expect(tg.calls).toEqual([])
  })
})

test('long answers are split where Telegram allows', () => {
  const long = Array.from({ length: 300 }, (_, i) => `line ${i} ${'x'.repeat(20)}`).join('\n')
  const parts = chunks(long, 1000)
  expect(parts.every(p => p.length <= 1000)).toBe(true)
  expect(parts.join('\n')).toBe(long)
})

describe('Golaam’s browser acting, on the phone (board 18)', () => {
  test('the review comes as the page’s picture with the question under it; answering edits its caption', async () => {
    writeConfig(paired())
    const config = readConfig()
    const runtime = readRuntime()
    const { task } = createTask({ title: 'Apply to 3 jobs', prompt: 'x', cwd: join(home, 'ws'), runsOn: {}, origin: {} }, fakeStart)
    const shot = join(home, 'shot.jpg')
    writeFileSync(shot, 'jpeg')
    const pending = askReview(task!.dir, { toolName: 'Browser', input: { action: 'click', ref: 'e9', step: 'Submit an application' }, shown: { where: 'jobs.bdjobs.com', detail: 'Click “Submit application” on jobs.bdjobs.com.', pictureFrom: shot } }, { pollMs: 5 })
    await new Promise(r => setTimeout(r, 20))
    const tg = fakeTelegram()
    const uploads: { method: string; fields: Record<string, string | number>; file: { path: string } }[] = []
    const d: Deps = { ...deps(tg), upload: async (method, fields, file) => (uploads.push({ method, fields, file }), { message_id: 555 }) }
    await deliver(config, runtime, d)
    expect(uploads.map(u => u.method)).toEqual(['sendPhoto'])
    expect(String(uploads[0]!.fields.caption)).toContain('One last look')
    expect(String(uploads[0]!.fields.caption)).toContain('Submit an application')
    expect(String(uploads[0]!.fields.caption)).toContain('jobs.bdjobs.com')
    expect(JSON.parse(String(uploads[0]!.fields.reply_markup)).inline_keyboard[0].map((b: { text: string }) => b.text)).toEqual(['Don’t proceed', 'Do it'])
    expect(uploads[0]!.file.path.endsWith('.jpg')).toBe(true)
    expect(tg.sent()).toEqual([])
    // Tapped: the caption says so; the text of a photo cannot be edited as text.
    const reviewId = Object.keys(runtime.sent.reviews)[0]!
    await handleUpdate({ update_id: 30, callback_query: { id: 'cb', from: me, data: `a:${reviewId}`, message: { message_id: 555, chat: { id: 1001, type: 'private' } } } }, config, runtime, d)
    expect(await pending).toMatchObject({ behavior: 'allow' })
    const edited = tg.calls.find(c => c.method === 'editMessageCaption')!
    expect(edited.body).toMatchObject({ message_id: 555 })
    expect(edited.body.caption).toContain('Approved')
    expect(tg.calls.some(c => c.method === 'editMessageText')).toBe(false)
  })
})

// Slice 4e: Studio's Ready to post sends a file to the paired phone, through
// this one door. Only Golaam's own files; the Bot API's 50 MB limit said plainly.
describe('a file sent to your phone from the page', () => {
  test('a video goes as a video with its words; a picture as a photo; anything else as a file', async () => {
    writeConfig(paired())
    const sent: [string, Record<string, unknown>, string][] = []
    const upload = async (method: string, fields: Record<string, string | number>, file: { field: string; path: string }) => { sent.push([method, fields, file.field]); return {} }
    const film = join(home, 'studio', 'clip.mp4')
    mkdirSync(dirname(film), { recursive: true })
    writeFileSync(film, 'v')
    writeFileSync(join(home, 'studio', 'cover.png'), 'p')
    writeFileSync(join(home, 'studio', 'notes.srt'), 's')
    expect(await sendFileToPhone(film, 'Short words.', { upload, token: 't' })).toEqual({ ok: true })
    await sendFileToPhone(join(home, 'studio', 'cover.png'), '', { upload, token: 't' })
    await sendFileToPhone(join(home, 'studio', 'notes.srt'), '', { upload, token: 't' })
    expect(sent.map(([m, f, field]) => [m, f.chat_id, f.caption ?? null, field])).toEqual([
      ['sendVideo', 1001, 'Short words.', 'video'], ['sendPhoto', 1001, null, 'photo'], ['sendDocument', 1001, null, 'document'],
    ])
  })

  test('no phone paired, a file outside Golaam\'s folders, or one too big: refused in words, nothing sent', async () => {
    const upload = async () => { throw new Error('should not send') }
    writeConfig({ sends: paired().sends })
    const film = join(home, 'studio', 'clip.mp4')
    mkdirSync(dirname(film), { recursive: true })
    writeFileSync(film, 'v')
    expect((await sendFileToPhone(film, '', { upload, token: 't' })).error).toContain('Settings › Your phone')
    writeConfig(paired())
    const outside = join(tmpdir(), `gn-outside-${Date.now()}.mp4`)
    writeFileSync(outside, 'v')
    try { expect((await sendFileToPhone(outside, '', { upload, token: 't' })).error).toContain("Golaam's own folders") } finally { rmSync(outside, { force: true }) }
    expect((await sendFileToPhone(film, '', { upload, token: 't', size: () => 60 * 1024 * 1024 })).error).toContain('50 MB')
  })
})
