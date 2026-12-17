#!/usr/bin/env bun
// ─────────────────────────────────────────────────────────────────────────────
// Activity for Golaam-Web, through the CLI's own code.
// ─────────────────────────────────────────────────────────────────────────────
// Prints one JSON answer and exits. Same pattern as list-research.mjs: the
// dependency-free server cannot import TypeScript, and a second reading of
// what a run is would drift from the terminal's. src/services/activity/ is the
// one reader; this is only its doorway.
//
//   bun activity-cli.mjs today            what is going, and what ended today
//   bun activity-cli.mjs all              the last 30 days
//   bun activity-cli.mjs stop <id>        stop a task
//   bun activity-cli.mjs resume <id>      pick an interrupted task up
//   bun activity-cli.mjs answer           a review's answer, as JSON on stdin:
//        { taskId, reviewId, decision, content?, command?, alwaysAllow? }
//   bun activity-cli.mjs presence         Golaam-Web is open; start the runner if needed
//   bun activity-cli.mjs scheduled        schedules, watches, the heartbeat, and how Golaam runs them
//   bun activity-cli.mjs notices          what Golaam found with no chat open ("New")
//   bun activity-cli.mjs seen             notices seen, JSON on stdin: { ids? }
//   bun activity-cli.mjs undo             a look card's change undone, JSON on stdin: { id }
//   bun activity-cli.mjs jobs             the jobs you gave Golaam, JSON on stdin: { action: list|add|change|remove, n?, text? }
//   bun activity-cli.mjs follow           a followed matter closed or reopened, JSON on stdin: { id, action: close|reopen }
//   bun activity-cli.mjs desk             Golaam's desk (desk.ts), JSON on stdin:
//        { action: pending } | { action: told, ids, prompt } | { action: facts, prompts }
//   bun activity-cli.mjs mail             the mailbox the look reads, JSON on stdin:
//        { action: state|preset|save|remove, address?, host?, port?, password? } (never the password back)
//   bun activity-cli.mjs schedule         one schedule, JSON on stdin:
//        { id, action: run|pause|resume|remove|change, patch? }
//   bun activity-cli.mjs heartbeat        JSON on stdin: { enabled?, everyMinutes?, activeHours?, checklist? }
//   bun activity-cli.mjs runmode <mode>   open | computer
//   bun activity-cli.mjs telegram         Golaam on your phone, JSON on stdin:
//        { action: status|connect|pair|forget|disconnect|sends, token?, sends? }
//   bun activity-cli.mjs file             a file a task made (board 13), JSON on stdin:
//        { taskId, path, action: info|reveal|open }
// ─────────────────────────────────────────────────────────────────────────────
import path from 'path'

const { listActivity, activityToday, forgetChat, stopRun } = await import('../src/services/activity/activity.ts')
const { answerReview, resumeTask } = await import('../src/services/activity/tasks.ts')

const [op = 'today', id = ''] = process.argv.slice(2)
const out = value => console.log(JSON.stringify(value))
const root = process.env.GOLAAM_PROJECT_ROOT ?? path.resolve(import.meta.dir, '..')
const schedules = () => import('../src/services/activity/schedules.ts')
const runner = () => import('../src/services/activity/runner.ts')
const notices = () => import('../src/services/activity/notices.ts')

try {
  if (op === 'today') {
    const everything = await listActivity()
    const today = activityToday(everything)
    // The card's "New" and "Coming up" (board 6), in the same read as the rest:
    // notices from the last day (unseen ones stand out), and the next runs.
    const now = Date.now()
    const { listNotices } = await notices()
    const { listSchedules } = await schedules()
    const recent = listNotices({ now }).filter(n => !n.seen || now - n.at < 24 * 60 * 60_000).slice(0, 5)
    const all = listSchedules(now)
    // Schedules by their next run, then watches (they have no next run, only how often).
    const coming = [
      ...all.filter(s => s.enabled && s.kind === 'schedule' && s.nextRunAt).sort((a, b) => a.nextRunAt - b.nextRunAt)
        .map(s => ({ id: s.id, title: s.title, nextRunAt: s.nextRunAt })),
      ...all.filter(s => s.enabled && s.kind === 'watch').map(s => ({ id: s.id, title: s.title, every: s.when.toLowerCase() })),
    ].slice(0, 3)
    // A quiet card (board 15): the last two things done, any day, and the heartbeat.
    const last = everything.filter(i => ['done', 'failed', 'stopped', 'interrupted'].includes(i.status) && i.ended)
      .sort((a, b) => b.ended - a.ended).slice(0, 2)
      .map(i => ({ id: i.id, kind: i.kind, title: i.title, status: i.status, ended: i.ended, ...(i.messages ? { messages: i.messages } : {}), ...(i.chatGone ? { chatGone: true } : {}) }))
    const beat = all.find(s => s.kind === 'heartbeat')
    const said = beat?.state.runs?.[0]?.at ?? 0
    const heartbeat = beat?.enabled ? { lastRunAt: beat.state.lastRunAt, quiet: Boolean(beat.state.lastRunAt && beat.state.lastRunAt > said) } : null
    out({ ok: true, items: today.items, counts: today.counts, notices: recent, coming, last, heartbeat })
  } else if (op === 'all') {
    out({ ok: true, items: await listActivity() })
  } else if (op === 'stop') {
    // A task, or a running research run (board "Steer a research run"): one stop.
    out(stopRun(id) ? { ok: true } : { ok: false, error: 'That is not running.' })
  } else if (op === 'forget-chat') {
    const forgot = forgetChat(id)
    out('error' in forgot ? { ok: false, error: forgot.error } : { ok: true })
  } else if (op === 'resume') {
    const resumed = resumeTask(id)
    out('error' in resumed ? { ok: false, error: resumed.error } : { ok: true })
  } else if (op === 'answer') {
    const body = JSON.parse(await Bun.stdin.text())
    const str = v => (typeof v === 'string' ? v : undefined)
    const answered = answerReview(String(body.taskId ?? ''), String(body.reviewId ?? ''), {
      decision: body.decision === 'approve' ? 'approve' : 'decline',
      content: str(body.content),
      command: str(body.command),
      alwaysAllow: body.alwaysAllow === true,
    })
    out('error' in answered ? { ok: false, error: answered.error } : { ok: true })
  } else if (op === 'presence') {
    // Golaam-Web opened: it counts as an open Golaam, and the runner is started if needed.
    const { ensureRunner, touchPresence } = await import('../src/services/activity/runner.ts')
    touchPresence()
    out({ ok: true, started: ensureRunner(root) })
  } else if (op === 'scheduled') {
    const { getSchedule, heartbeatChecklist, HEARTBEAT_DEFAULTS, HEARTBEAT_ID, listSchedules, newsWords } = await schedules()
    const { getActivitySettings } = await runner()
    // Your list, or Golaam's starting list until you save one.
    const checklist = heartbeatChecklist()
    const hb = getSchedule(HEARTBEAT_ID)
    out({
      ok: true,
      // A tracked card's news from the look, in Tracking's words (routes/tracking.mjs reads newsLabel).
      items: listSchedules().filter(s => s.id !== HEARTBEAT_ID).map(s => (s.road?.news ? { ...s, road: { ...s.road, newsLabel: newsWords(s.road.news) } } : s)),
      heartbeat: { ...HEARTBEAT_DEFAULTS, ...(hb ? { enabled: hb.enabled, everyMinutes: hb.everyMinutes, activeHours: hb.activeHours, briefing: hb.briefing ?? HEARTBEAT_DEFAULTS.briefing } : {}), schedule: hb, checklist },
      runMode: getActivitySettings().runMode,
    })
  } else if (op === 'notices') {
    out({ ok: true, items: (await notices()).listNotices() })
  } else if (op === 'seen') {
    const body = JSON.parse((await Bun.stdin.text()) || '{}')
    const ids = Array.isArray(body.ids) ? body.ids.filter(i => typeof i === 'string') : undefined
    out({ ok: true, marked: (await notices()).markNoticesSeen(ids) })
  } else if (op === 'tell') {
    // What a channel has not told yet (activity/tell.ts, the phone's road), in a desktop notification's words.
    const { CHANNELS, untold } = await import('../src/services/activity/tell.ts')
    const { desktopNotice } = await import('../src/services/telegram/format.ts')
    if (!CHANNELS.includes(id)) out({ ok: false, error: 'No such channel.' })
    else out({ ok: true, items: untold(id).map(item => ({ kind: item.kind, id: item.id, ...desktopNotice(item) })) })
  } else if (op === 'told') {
    const { CHANNELS, markTold } = await import('../src/services/activity/tell.ts')
    const body = JSON.parse((await Bun.stdin.text()) || '{}')
    const items = (Array.isArray(body.items) ? body.items : []).filter(i => ['review', 'notice', 'finished'].includes(i?.kind) && typeof i?.id === 'string')
    if (!CHANNELS.includes(id)) out({ ok: false, error: 'No such channel.' })
    else { markTold(id, items); out({ ok: true, told: items.length }) }
  } else if (op === 'undo') {
    const body = JSON.parse((await Bun.stdin.text()) || '{}')
    const undone = (await schedules()).undoLook(String(body.id ?? ''))
    // Its facts under Golaam's message say so too.
    if (!('error' in undone)) (await import('../src/services/activity/desk.ts')).markDeskUndone(String(body.id))
    out('error' in undone ? { ok: false, error: undone.error } : { ok: true })
  } else if (op === 'trail-undo') {
    // A run's change undone (board "What Golaam did while you were away", 5.1), in the memory it used.
    const body = JSON.parse((await Bun.stdin.text()) || '{}')
    const { getTask } = await import('../src/services/activity/tasks.ts')
    const task = getTask(String(body.taskId ?? ''))
    if (!task) out({ ok: false, error: 'No such task.' })
    else {
      const { undoAll, undoStep } = await import('../src/services/activity/trail.ts')
      const { createMemoryStore } = await import('../memory/store.mjs')
      const memoryStore = home => createMemoryStore({ home })
      out(body.all ? await undoAll(task.dir, { memoryStore }) : await undoStep(task.dir, Number(body.n) || 0, { force: body.force === true, memoryStore }))
    }
  } else if (op === 'jobs') {
    // The jobs you gave Golaam (board "One Golaam", step 2): the look's own list, one job a line.
    const body = JSON.parse((await Bun.stdin.text()) || '{}')
    const { addJob, changeJob, listJobs, removeJob } = await schedules()
    const n = Number(body.n)
    const done = body.action === 'add' ? addJob(String(body.text ?? ''))
      : body.action === 'change' ? changeJob(n, String(body.text ?? ''))
      : body.action === 'remove' ? removeJob(Number.isInteger(n) && n > 0 ? n : String(body.text ?? ''))
      : { jobs: listJobs() }
    out(done.jobs ? { ok: true, jobs: done.jobs } : { ok: false, error: done.error })
  } else if (op === 'follow') {
    // A followed matter or tracked card closed, or opened again (board "One Golaam", step 2).
    const body = JSON.parse((await Bun.stdin.text()) || '{}')
    const { closeMatter } = await schedules()
    const done = closeMatter(String(body.id ?? ''), { reopen: body.action === 'reopen' })
    if (done.schedule && body.action === 'reopen') (await runner()).ensureRunner(root)
    out(done.schedule ? { ok: true } : { ok: false, error: done.error })
  } else if (op === 'desk') {
    // Golaam's desk (src/services/activity/desk.ts; routes/reports.mjs tells them in Golaam's chat).
    const body = JSON.parse((await Bun.stdin.text()) || '{}')
    const desk = await import('../src/services/activity/desk.ts')
    const { getSchedule } = await schedules()
    // A bot's routine is told by that bot in its own chat, never at Golaam's desk.
    const isBotRoutine = id => Boolean(getSchedule(id)?.runsOn?.GOLAAM_TASK_BOT)
    if (body.action === 'told') {
      const ids = new Set(Array.isArray(body.ids) ? body.ids : [])
      const told = desk.pendingForDesk({ isBotRoutine }).filter(n => ids.has(n.id))
      const prompt = typeof body.prompt === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(body.prompt) ? body.prompt : ''
      out(prompt ? { ok: true, facts: desk.markTold(told, prompt) } : { ok: false, error: 'Which message?' })
    } else if (body.action === 'facts') {
      const prompts = (Array.isArray(body.prompts) ? body.prompts : []).filter(p => typeof p === 'string').slice(0, 500)
      out({ ok: true, facts: desk.deskFacts(prompts) })
    } else {
      const pending = desk.pendingForDesk({ isBotRoutine })
      out({ ok: true, notices: pending, message: pending.length ? desk.deskMessage(pending) : '' })
    }
  } else if (op === 'mail') {
    // Your mail (src/services/mail/account.ts): saved only once it signs in; read by the look and every chat's Mail.
    const body = JSON.parse((await Bun.stdin.text()) || '{}')
    const { mailView, presetsFor, removeAccount, saveAccount } = await import('../src/services/mail/account.ts')
    const { getConfigHomeDir } = await import('../engines/home.ts')
    const home = getConfigHomeDir()
    if (body.action === 'preset') {
      // The usual reading and sending servers for an address (account.ts presetsFor): shown while you type, so the page holds no table of its own.
      out({ ok: true, ...presetsFor(String(body.address ?? '')) })
    } else if (body.action === 'save') {
      const saved = await saveAccount(home, { address: body.address, host: body.host, port: body.port, smtpHost: body.smtpHost, smtpPort: body.smtpPort, password: body.password })
      out(saved.ok ? { ok: true, ...(await mailView(home)), messages: saved.messages } : { ok: false, error: saved.error })
    } else if (body.action === 'remove') {
      await removeAccount(home)
      out({ ok: true, ...(await mailView(home)) })
    } else {
      out({ ok: true, ...(await mailView(home)) })
    }
  } else if (op === 'schedule') {
    const body = JSON.parse(await Bun.stdin.text())
    const { deleteSchedule, getSchedule, HEARTBEAT_ID, runScheduleNow, updateSchedule } = await schedules()
    const { ensureRunner } = await runner()
    const s = getSchedule(String(body.id ?? ''))
    if (!s) {
      out({ ok: false, error: 'Nothing scheduled with that id.' })
    } else if (body.action === 'run') {
      runScheduleNow(s.id)
      ensureRunner(root)
      out({ ok: true })
    } else if (body.action === 'pause' || body.action === 'resume') {
      updateSchedule(s.id, { enabled: body.action === 'resume' })
      if (body.action === 'resume') ensureRunner(root)
      out({ ok: true })
    } else if (body.action === 'remove' && s.id !== HEARTBEAT_ID) {
      out({ ok: deleteSchedule(s.id) })
    } else if (body.action === 'change') {
      // Only what the Change form edits; never its kind, folder or model.
      const p = body.patch ?? {}
      const patch = {}
      for (const k of ['title', 'prompt', 'cron', 'value']) if (typeof p[k] === 'string') patch[k] = p[k]
      if (typeof p.everyMinutes === 'number') patch.everyMinutes = p.everyMinutes
      if (p.onMissed === 'once' || p.onMissed === 'skip') patch.onMissed = p.onMissed
      if (Array.isArray(p.allow)) patch.allow = p.allow.filter(d => typeof d === 'string' && path.isAbsolute(d))
      const changed = updateSchedule(s.id, patch)
      out(changed.error ? { ok: false, error: changed.error } : { ok: true, schedule: changed.schedule })
    } else {
      out({ ok: false, error: `Unknown action: ${body.action}` })
    }
  } else if (op === 'heartbeat') {
    const body = JSON.parse(await Bun.stdin.text())
    const { setHeartbeat } = await schedules()
    const { ensureRunner } = await runner()
    const hours = body.activeHours
    const hhmm = v => typeof v === 'string' && /^([01]\d|2[0-4]):[0-5]\d$/.test(v)
    const hb = setHeartbeat({
      enabled: typeof body.enabled === 'boolean' ? body.enabled : undefined,
      everyMinutes: typeof body.everyMinutes === 'number' ? body.everyMinutes : undefined,
      activeHours: hours && hhmm(hours.start) && hhmm(hours.end) ? { start: hours.start, end: hours.end } : undefined,
      checklist: typeof body.checklist === 'string' ? body.checklist.slice(0, 20_000) : undefined,
      briefing: body.briefing && typeof body.briefing.enabled === 'boolean' && hhmm(body.briefing.at) ? { enabled: body.briefing.enabled, at: body.briefing.at } : undefined,
    })
    if (hb.enabled) ensureRunner(root)
    out({ ok: true, heartbeat: hb })
  } else if (op === 'runmode') {
    if (id !== 'open' && id !== 'computer') {
      out({ ok: false, error: 'open or computer' })
    } else {
      const set = (await runner()).setRunMode(id, root)
      out('error' in set ? { ok: false, error: set.error } : { ok: true, runMode: id })
    }
  } else if (op === 'tool') {
    // golaam-next: Delegate or Schedule for Claude on the plan, whose own program
    // cannot reach OpenCode's tools (routes/claude-plan.mjs /api/engine/claude/tool).
    // JSON on stdin: { name, args, where: { cwd, runsOn, origin } }.
    const body = JSON.parse((await Bun.stdin.text()) || '{}')
    const { runTool } = await import('../src/services/activity/tools.ts')
    out(await runTool(body, root))
  } else if (op === 'reports') {
    // golaam-next: tasks these chats handed off that ended and were not told
    // yet (routes/reports.mjs tells each chat). Each is marked told as it is
    // taken, so no chat is told twice. JSON on stdin: { sessions: [OpenCode session ids] }.
    const body = JSON.parse((await Bun.stdin.text()) || '{}')
    const { finishedUnreported, getTask, markReported } = await import('../src/services/activity/tasks.ts')
    const finished = []
    for (const sessionId of Array.isArray(body.sessions) ? body.sessions : []) {
      for (const taskId of finishedUnreported(String(sessionId))) {
        const task = getTask(taskId)
        if (!task || task.reported) continue
        markReported(taskId)
        finished.push({ sessionId, id: task.id, title: task.title, status: task.status, result: task.result ?? null, error: task.error ?? null })
      }
    }
    out({ ok: true, finished })
  } else if (op === 'file') {
    // Only a file the task saved with an approval: a path from a request never
    // reaches anything else (tasks.madeFile).
    const body = JSON.parse((await Bun.stdin.text()) || '{}')
    const { madeFile } = await import('../src/services/activity/tasks.ts')
    const abs = madeFile(String(body.taskId ?? ''), String(body.path ?? ''))
    const ext = path.extname(abs ?? '').toLowerCase()
    // How Open and Show in folder work, and what Open never hands over: one way, shared with /files.
    const { TEXT_EXT: TEXT, IMAGE_EXT: IMAGE, SAFE_OPEN, openOnComputer } = await import('./routes/open-on-computer.mjs')
    if (!abs) {
      out({ ok: false, error: 'That file is not one this task made, or it is no longer there.' })
    } else if (body.action === 'reveal' || body.action === 'open') {
      out(await openOnComputer(abs, { reveal: body.action === 'reveal' }))
    } else {
      const { statSync, readFileSync } = await import('fs')
      const stat = statSync(abs)
      const kind = TEXT.has(ext) ? (ext === '.md' || ext === '.markdown' ? 'markdown' : 'text') : IMAGE.has(ext) ? 'image' : ext === '.pdf' ? 'pdf' : 'other'
      const LIMIT = 200_000
      const text = kind === 'text' || kind === 'markdown' ? readFileSync(abs, 'utf8').slice(0, LIMIT) : undefined
      out({ ok: true, path: abs, name: path.basename(abs), dir: path.dirname(abs), size: stat.size, modified: stat.mtimeMs, kind, text, truncated: kind !== 'other' && stat.size > LIMIT && text !== undefined, canOpen: SAFE_OPEN.has(ext) })
    }
  } else if (op === 'telegram') {
    // The token comes in on stdin, never on a command line another program could read.
    const body = JSON.parse((await Bun.stdin.text()) || '{}')
    const tg = await import('../src/services/telegram/telegram.ts')
    const { ensureRunner } = await runner()
    if (body.action === 'connect') {
      const connected = await tg.connectTelegram(String(body.token ?? ''))
      if (connected.error) out({ ok: false, error: connected.error })
      else {
        ensureRunner(root)
        out({ ok: true, status: connected.status })
      }
    } else if (body.action === 'pair') {
      ensureRunner(root)
      out({ ok: true, status: tg.newPairing() })
    } else if (body.action === 'forget') {
      out({ ok: true, status: tg.forgetPhone() })
    } else if (body.action === 'disconnect') {
      out({ ok: true, status: await tg.disconnectTelegram() })
    } else if (body.action === 'sends') {
      out({ ok: true, status: tg.setSends(body.sends ?? {}) })
    } else if (body.action === 'send') {
      // Studio's Send to my phone (slice 4e): one file, Golaam's own, the words with it.
      const sent = await tg.sendFileToPhone(String(body.path ?? ''), String(body.caption ?? ''))
      out(sent.ok ? { ok: true } : { ok: false, error: sent.error })
    } else {
      out({ ok: true, status: tg.telegramStatus() })
    }
  } else {
    out({ ok: false, error: `Unknown request: ${op}` })
  }
} catch (error) {
  out({ ok: false, error: `Activity could not be read: ${error?.message ?? error}` })
}
