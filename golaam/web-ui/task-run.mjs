#!/usr/bin/env bun
// ─────────────────────────────────────────────────────────────────────────────
// The worker for one background task: `bun task-run.mjs <task folder>`
// ─────────────────────────────────────────────────────────────────────────────
// Started detached by src/services/activity/tasks.ts (startWorker), so it
// outlives the chat and Golaam-Web. The folder is the only shared state: this
// writes the task's progress, last words, result or error, and status into it.
//
// golaam-next: the work is OpenCode, started here through the SAME engine
// module the chats use (routes/opencode.mjs, set up by routes/engine-config.mjs:
// Golaam's plugins, the Plugins services, Claude on the plan, ChatGPT Web), in
// the task's folder, on the provider and model it was given, never in Bypass
// (worker-engine.mjs, shared with research-run.mjs).
// What a chat would ask becomes a review file in the folder (tasks.ts
// askReview), answered from any surface; a refusal, with its reason, reaches
// the model as OpenCode's feedback.
//
// A message from the phone (a task with a `conversation`) keeps this worker up
// after answering, for WARM_IDLE_MS: the chat's next message is handed to it
// (tasks.ts, handToWarm) and answered in the same OpenCode session without
// starting anything again. Each message is still its own task folder.
//
// When it ends it starts the next waiting task, so the queue moves without
// anything else running.
// ─────────────────────────────────────────────────────────────────────────────
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'

let dir = process.argv[2]
const root = process.env.GOLAAM_PROJECT_ROOT ?? path.resolve(import.meta.dir, '..')
const repoRoot = path.resolve(root, '..')
const tasks = await import('../src/services/activity/tasks.ts')
const { askReview, claimWarmHandoff, conversationPrompt, conversationSystem, describeTool, readTask, taskFiles, taskPrompt, warmFiles, warmKey, RESUME_PROMPT, startNextTasks, WARM_IDLE_MS } = tasks
const { getConfigHomeDir } = await import('../engines/home.ts')
const { runsOnFor, startWorkerEngine } = await import('./worker-engine.mjs')
const { reviewAnswer, taskRecorder } = await import('./routes/task-events.mjs')
const { readSessionModel, recordSessionModel } = await import('./routes/last-model.mjs')

let task = readTask(dir)
if (!task) process.exit(1)
const home = getConfigHomeDir()

// A chat's message keeps its worker warm for the next one; an interrupted
// task picked up again, and any other task, answers once and goes.
const channel = task.conversation && !task.resume ? task.conversation.channel : null

// An interrupted task goes back to its own conversation; a Telegram message
// continues that chat's.
const resumeId = task.resume ? taskFiles.sessionOf(dir) : task.conversation?.resumeSession

// Where a turn's time goes, in timing.json: whether a slow phone reply was
// starting up, OpenCode, or the model.
let marks = { created: task.created, worker: Date.now() }
const mark = name => {
  if (marks[name]) return
  marks[name] = Date.now()
  try { writeFileSync(path.join(dir, 'timing.json'), JSON.stringify(marks)) } catch { /* only a measurement */ }
}

// ---------- the reviews: what a chat would ask, as files ----------

/** The engine's question, answered by a review in the task's folder (routes/task-events.mjs). */
async function ask(_chatId, card) {
  // Golaam's browser (boards 18, H1): the site, what it will do and why, and the ringed picture.
  const shown = card.toolName === 'Browser' ? (await import('../src/services/browser/browserTool.ts')).browserShown(card.input ?? {}) : undefined
  return reviewAnswer(await askReview(dir, { toolName: card.toolName, input: card.input ?? {}, ...(shown ? { shown } : {}) }), card)
}

// ---------- OpenCode, as the chats have it ----------

const env = { ...process.env, ...task.runsOn, GOLAAM_TASK_DIR: dir, GOLAAM_PROJECT_ROOT: root, GOLAAM_CONFIG_DIR: home }
if (task.conversation) env.GOLAAM_TASK_CONVERSATION = task.conversation.channel
const engineLog = []
const worker = await startWorkerEngine({
  repoRoot,
  home,
  env,
  directory: () => task.cwd,
  log: line => { engineLog.push(String(line)); if (engineLog.length > 40) engineLog.shift() },
  ask,
  // A phone chat's own model, for the tools it calls (routes/last-model.mjs).
  // A routine's session is its bot's, noted before the message (its own memory).
  onTurnStart: async ({ sessionID, provider, model, owner }) => {
    recordSessionModel(home, sessionID, provider, model)
    if (owner && botTurn) await botTurn.store.recordSession(sessionID, owner)
  },
  // A phone chat may hand work off and set up schedules, as any chat (tools.ts canDelegate).
  claudeRoutes: task.conversation ? {
    // The work is the phone's: its results go back to the phone (origin channel).
    runTool: payload => import('../src/services/activity/tools.ts').then(m => m.runTool({ ...payload, where: { ...payload.where, origin: { ...payload.where?.origin, channel: 'telegram' } } }, root)),
    sessionModel: sessionID => readSessionModel(home, sessionID),
  } : {},
})
const { engine } = worker
const { createFallback, runWithFallback } = await import('./routes/fallback.mjs')
const fallback = createFallback({ home })
const providerName = async id => (await engine.providers().catch(() => [])).find(p => p.id === id)?.name ?? id

// ---------- a bot's routine (golaam/bots: Hermes' Routines) ----------
// A schedule whose runsOn names a bot (GOLAAM_TASK_BOT) runs AS that bot: its
// persona and protocol, what it may not use, its own memory (the session is
// noted as the bot's before the message), and its model when it has one.
const botName = task.runsOn?.GOLAAM_TASK_BOT || null
const botTurn = botName ? await (async () => {
  const { createBotStore } = await import('../bots/store.mjs')
  const { persona } = await import('../bots/talk.mjs')
  const store = createBotStore({ home })
  const bot = await store.get(botName)
  if (!bot) return null
  return { store, bot, system: persona(bot, await store.list()), deny: bot.off, owner: { bot: bot.name, kind: 'routine' } }
})() : null

/** What it runs on (worker-engine.mjs runsOnFor): the task's own, else the bot's, else the last model used. */
const runsOn = () => (!task.runsOn?.GOLAAM_ENGINE_PROVIDER && botTurn?.bot.model ? botTurn.bot.model : runsOnFor(home, task.runsOn))
const provider = () => runsOn().provider ?? undefined
const model = () => runsOn().model ?? undefined

// ---------- one turn ----------

const CHAT = 'task'
let stopping = false
let turnAbort = null

/** The engine's page events, as the folder's files (routes/task-events.mjs), for the folder in use. */
const sendFor = () => taskRecorder({
  files: { lastText: text => taskFiles.lastText(dir, text), doing: text => taskFiles.doing(dir, text), progress: p => taskFiles.progress(dir, p) },
  describeTool,
  onFirstReply: () => mark('firstReply'),
})

/** Run the folder's message; write how it ended. True when it answered. */
async function turn(message, { resume } = {}) {
  turnAbort = new AbortController()
  const send = sendFor()
  let result
  try {
    mark('ready')
    // A model that fails: the user's backups (routes/fallback.mjs), never a question: nobody watches a task.
    result = await runWithFallback({ engine, fallback, names: providerName, send, args: {
      chatId: CHAT,
      cwd: task.cwd,
      provider: provider(),
      model: model(),
      message,
      signal: turnAbort.signal,
      send,
      mode: 'default',
      ...(resume ? { resume } : {}),
      ...(task.conversation || botTurn ? { system: [botTurn?.system, task.conversation ? conversationSystem : null].filter(Boolean).join('\n\n') } : {}),
      ...(botTurn ? { deny: botTurn.deny, owner: botTurn.owner } : {}),
      ...(task.runsOn?.GOLAAM_EFFORT_LEVEL ? { variant: task.runsOn.GOLAAM_EFFORT_LEVEL } : {}),
    } })
  } catch (err) {
    result = { isError: true, error: err.message }
  }
  mark('done')
  const session = engine.sessionFor(CHAT)
  if (session) taskFiles.session(dir, session)
  if (stopping) {
    taskFiles.status(dir, 'stopped')
    return false
  }
  const text = String(result?.result ?? '').trim()
  if (text) taskFiles.lastText(dir, text)
  if (result?.isError) {
    const why = result.error || engineLog.filter(l => /error|fail/i.test(l)).pop() || 'The task ended with an error.'
    taskFiles.fail(dir, String(why).slice(0, 600))
    return false
  }
  taskFiles.finish(dir, text || 'Finished.')
  return true
}

// ---------- the warm worker's own file ----------

const key = warmKey(task)
let busy = true
let lastUsed = Date.now()
let closing = false
const writeWarm = () => {
  if (!channel || closing) return
  try { writeFileSync(warmFiles.state(channel), JSON.stringify({ pid: process.pid, key, session: engine.sessionFor(CHAT) ?? resumeId, busy, since: lastUsed })) } catch { /* the next message starts cold */ }
}
const dropWarm = () => {
  if (!channel) return
  try {
    const state = JSON.parse(readFileSync(warmFiles.state(channel), 'utf8'))
    if (state.pid === process.pid) rmSync(warmFiles.state(channel), { force: true })
  } catch { /* not ours, or gone */ }
}
if (channel) {
  mkdirSync(warmFiles.dir(), { recursive: true })
  // A request to go meant for a worker before this one.
  rmSync(warmFiles.quit(channel), { force: true })
  writeFileSync(warmFiles.current(channel), dir)
  writeWarm()
}

// Stop, asked for by any surface through the folder: the turn is aborted.
const stopWatch = setInterval(() => {
  if (stopping || !busy || !taskFiles.stopRequested(dir)) return
  stopping = true
  dropWarm()
  turnAbort?.abort()
}, 1000)

/** Go: OpenCode and the small server stop, the next waiting task starts. */
function end() {
  clearInterval(stopWatch)
  dropWarm()
  worker.close()
  try { startNextTasks() } catch { /* the next reader will */ }
  process.exit(0)
}

// ---------- the heartbeat's look (src/services/activity/look.ts) ----------
// Golaam's code reads (new mail, read only; what you track; your list) and the
// model only judges, in talk calls with no tools at all: "only reads" holds by
// construction, on every model (board "Dots, Bots and Muse", piece 1).
async function runLookTask() {
  const look = await import('../src/services/activity/look.ts')
  const { heartbeatChecklist, listSchedules, lookTold } = await import('../src/services/activity/schedules.ts')
  const { listTasks } = tasks
  const { readAccount, readPassword } = await import('../src/services/mail/account.ts')
  const { newMail, readMail } = await import('../src/services/mail/imap.ts')
  const { documentsOf } = await import('../src/skills/bundled/studies.ts')
  const { getJobSearchDir } = await import('../src/skills/bundled/jobSearch.ts')
  const now = Date.now()
  const account = readAccount(home)
  const password = account ? await readPassword(home) : ''
  // Your list, or Golaam's starting list until you save one (schedules.ts heartbeatChecklist).
  const checklist = heartbeatChecklist()
  const drafted = name => documentsOf(getJobSearchDir(), name).kinds.filter(k => k.drafted).map(k => k.file)
  const waiting = listTasks(now).flatMap(t => t.reviews.map(r => `${t.title}: ${r.title}`))
  turnAbort = new AbortController()
  const result = await look.runLook({
    home,
    now,
    talk: ({ system, message }) => engine.talk({ cwd: dir, provider: provider(), model: model(), system, message, signal: turnAbort.signal }),
    mail: account && password ? { account, password } : null,
    newMail,
    readMail,
    tracked: look.trackedFrom(listSchedules(now), drafted),
    checklist,
    waiting,
    told: lookTold(now),
    doing: words => taskFiles.doing(dir, words),
  })
  look.writeLookResult(dir, { cards: result.cards, ...(result.mailError ? { mailError: result.mailError } : {}) })
  taskFiles.finish(dir, result.cards.length ? result.cards.map(c => `- ${c.title}`).join('\n') : 'NO_REPLY')
}

if (task.look) {
  mark('launched')
  try {
    await runLookTask()
  } catch (err) {
    if (stopping) taskFiles.status(dir, 'stopped')
    else taskFiles.fail(dir, String(err?.message ?? err).slice(0, 600))
  }
  end()
}

mark('launched')
const first =task.resume && resumeId ? RESUME_PROMPT : task.conversation ? conversationPrompt(task) : taskPrompt(task)
const answered = await turn(first, { resume: resumeId })
if (!channel || !answered || stopping) end()

// ---------- the chat's next message, or going ----------

busy = false
lastUsed = Date.now()
writeWarm()

/** The chat's next message, handed over: its folder is where this writes now. */
async function takeOver(next) {
  dir = next
  task = readTask(dir)
  if (!task) return
  const now = Date.now()
  marks = { created: task.created, worker: now, launched: now }
  writeFileSync(warmFiles.current(channel), dir)
  const session = engine.sessionFor(CHAT)
  if (session) taskFiles.session(dir, session)
  busy = true
  lastUsed = now
  writeWarm()
  const ok = await turn(conversationPrompt(task))
  if (!ok || stopping) end()
  busy = false
  lastUsed = Date.now()
  writeWarm()
}

for (;;) {
  await new Promise(resolve => setTimeout(resolve, 400))
  if (closing || busy) continue
  if (existsSync(warmFiles.quit(channel))) {
    rmSync(warmFiles.quit(channel), { force: true })
    break
  }
  const next = claimWarmHandoff(channel, `w${process.pid}`)
  if (next) {
    await takeOver(next)
    continue
  }
  if (Date.now() - lastUsed > WARM_IDLE_MS) break
}

// Going: no longer offered, and a message handed over just before the file went is still taken.
closing = true
dropWarm()
await new Promise(resolve => setTimeout(resolve, 1500))
const late = claimWarmHandoff(channel, `w${process.pid}`)
if (late) {
  closing = false
  await takeOver(late)
}
end()
