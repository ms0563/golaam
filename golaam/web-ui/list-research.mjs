#!/usr/bin/env bun
/**
 * Research jobs as JSON, and starting one — for the web UI's Reach section.
 *
 * Spawned rather than reimplemented: the server reads the same folders the
 * job code writes (src/commands/research/researchJob.ts), so there is one
 * reader of what has finished, not two that could disagree.
 *
 *   bun list-research.mjs                 list jobs
 *   bun list-research.mjs start "<topic>" start one, print the job
 */
import path from 'node:path'
import { listResearchJobs, startResearchJob, steerJob } from '../src/commands/research/researchJob.ts'

/** Keep me updated's two rhythms (board "After a research is done"): Mondays 08:00, the 1st at 08:00. */
const UPDATE_CRON = { week: '0 8 * * 1', month: '0 8 1 * *' }

async function main() {
  const [action, ...rest] = process.argv.slice(2)
  if (action === 'start') {
    // Same flag parsing as the worker: options may follow the topic.
    let maxRounds
    let engine
    let depth
    let kind
    let style
    let roadTarget = ''
    const links = []
    const narrow = {}
    const files = []
    // The model picked on the page (routes/research.mjs): used only before any chat (job.json, runsOnFor).
    const pick = {}
    const words = []
    for (let i = 0; i < rest.length; i++) {
      if (rest[i] === '--rounds' && rest[i + 1]) { maxRounds = Number(rest[++i]); continue }
      if (rest[i] === '--engine' && rest[i + 1]) { engine = rest[++i]; continue }
      if (rest[i] === '--depth' && rest[i + 1]) { depth = rest[++i]; continue }
      if (rest[i] === '--link' && rest[i + 1]) { links.push(rest[++i]); continue }
      if (rest[i] === '--last-year') { narrow.lastYear = true; continue }
      if (rest[i] === '--academic') { narrow.academic = true; continue }
      if (rest[i] === '--place' && rest[i + 1]) { narrow.place = rest[++i]; continue }
      if (rest[i] === '--kind' && rest[i + 1]) { kind = rest[++i]; continue }
      if (rest[i] === '--style' && rest[i + 1]) { style = rest[++i]; continue }
      if (rest[i] === '--file' && rest[i + 1]) { files.push(rest[++i]); continue }
      if (rest[i] === '--road-target' && rest[i + 1]) { roadTarget = rest[++i]; continue }
      if (rest[i] === '--provider' && rest[i + 1]) { pick.provider = rest[++i]; continue }
      if (rest[i] === '--model' && rest[i + 1]) { pick.model = rest[++i]; continue }
      words.push(rest[i])
    }
    const topic = words.join(' ').trim()
    if (!topic) throw new Error('a topic is required')
    const options = {
      ...(Number.isFinite(maxRounds) ? { maxRounds } : {}),
      ...(engine && engine !== 'auto' ? { engine } : {}),
      ...(depth === 'quick' || depth === 'proper' ? { depth } : {}),
      // Their own sources (board "Research with your own sources").
      ...(links.length ? { links } : {}),
      ...(files.length ? { files } : {}),
      // How it is narrowed (board "Narrow a research").
      ...(Object.keys(narrow).length ? { narrow } : {}),
      // A literature review and its reference style (board "Literature review").
      ...(kind === 'review' || kind === 'paper' ? { kind } : {}),
      ...(style ? { style } : {}),
      ...(pick.provider && pick.model ? { pick: { provider: pick.provider, model: pick.model } } : {}),
    }
    // A road (board "Applications", 3.1, step 2c): what the box understood, and the person's
    // study profile read here from its own file (routes/studies.mjs), never from the address.
    // Options (step 4) the same way: what the box understood, and the profile from its own file.
    // People to write to (board "Prepare", 3) the same way.
    if (kind === 'road' || kind === 'options' || kind === 'people') {
      const { getConfigHomeDir } = await import('../engines/home.ts')
      const { profileText, readYou } = await import('./routes/studies.mjs')
      options.kind = kind
      options.road = { target: roadTarget || topic, profile: profileText(readYou(getConfigHomeDir())) }
    }
    process.stdout.write(
      JSON.stringify({ ok: true, job: startResearchJob(topic, options) }),
    )
    return
  }
  // Save as PDF, Word or Markdown (board "Save as PDF, Word or Markdown"):
  // document <run folder> <pdf|docx|md> <look>. The route checked the run first.
  if (action === 'document') {
    const [dir, as, look] = rest
    const job = listResearchJobs(200).find(j => j.dir === dir && j.report)
    if (!job) {
      process.stdout.write(JSON.stringify({ ok: false, error: 'No such finished run.' }))
      return
    }
    const { saveAs } = await import('../src/services/documents/save.ts')
    process.stdout.write(JSON.stringify(await saveAs(job, as, look)))
    return
  }
  // Keep me updated (board "After a research is done"): updates <run folder> <week|month|off>,
  // one schedule per run, in Activity with the rest of the repeating work.
  if (action === 'updates') {
    const [dir, every] = rest
    const job = listResearchJobs(5000).find(j => j.dir === dir && j.report)
    if (!job) {
      process.stdout.write(JSON.stringify({ ok: false, error: 'No such finished run.' }))
      return
    }
    const { createSchedule, deleteSchedule, listSchedules, updateSchedule } = await import('../src/services/activity/schedules.ts')
    const existing = listSchedules().find(s => s.research?.dir === dir)
    if (every === 'off') {
      if (existing) deleteSchedule(existing.id)
      process.stdout.write(JSON.stringify({ ok: true, every: 'off' }))
      return
    }
    const cron = UPDATE_CRON[every]
    const made = existing
      ? updateSchedule(existing.id, { cron, enabled: true })
      : createSchedule({ kind: 'schedule', title: `Research: ${job.topic}`, cron, research: { dir, topic: job.topic }, cwd: dir, runsOn: {} })
    // The runner that starts what is due, made sure of as Activity does when it sets one up.
    if (!made.error) {
      const { ensureRunner } = await import('../src/services/activity/runner.ts')
      ensureRunner(process.env.GOLAAM_PROJECT_ROOT ?? path.resolve(import.meta.dir, '..'))
    }
    process.stdout.write(JSON.stringify(made.error ? { ok: false, error: made.error } : { ok: true, every }))
    return
  }
  // Follow a road (board "Applications", 3.1, step 2d): follow <run folder> on|off; step <run folder> <n> done|undone.
  // "Not for me" (board "Applications", 3.1, step 4): a found card hidden, or shown again, by name.
  if (action === 'dismiss') {
    const [dir, name, on] = rest
    // Options' cards, and people to write to (board "Prepare", 3), the same way.
    const job = listResearchJobs(5000).find(j => j.dir === dir && j.report && (j.kind === 'options' || j.kind === 'people'))
    if (!job) {
      process.stdout.write(JSON.stringify({ ok: false, error: 'Only a finished search for options or people has cards to set aside.' }))
      return
    }
    const { dismissOption } = await import('../src/commands/research/researchJob.ts')
    dismissOption(dir, String(name ?? ''), on === 'on')
    process.stdout.write(JSON.stringify({ ok: true }))
    return
  }
  // "Track it" (board "Applications", 3.1, step 4): a found card into Tracking, its deadline reminded as a
  // road's dated step is (a followed one-step road keeping the card: schedules.ts cardFollowSteps); or stop.
  if (action === 'track') {
    const [dir, name, on] = rest
    const job = listResearchJobs(5000).find(j => j.dir === dir && j.report && (j.kind === 'options' || j.kind === 'people'))
    // A person written to (board "Prepare", 3): one step, a reply from them, its follow-up reminded on the tenth day.
    const person = job?.kind === 'people' ? job.people?.people?.find(p => p.name === name) : undefined
    const card = person ? { name: person.name, kind: 'person', url: person.page || person.openalex } : job?.options?.cards?.find(c => c.name === name)
    if (!card) {
      process.stdout.write(JSON.stringify({ ok: false, error: 'No such card in a finished search for options or people.' }))
      return
    }
    const { createSchedule, deleteSchedule, listSchedules, cardFollowSteps, personFollowSteps } = await import('../src/services/activity/schedules.ts')
    const existing = listSchedules().find(s => s.road?.dir === dir && s.road.card?.name === name)
    if (on !== 'on') {
      if (existing) deleteSchedule(existing.id)
      process.stdout.write(JSON.stringify({ ok: true, tracked: false }))
      return
    }
    if (existing) {
      process.stdout.write(JSON.stringify({ ok: true, tracked: true }))
      return
    }
    const steps = person ? personFollowSteps(name, new Date().toLocaleDateString('en-CA')) : cardFollowSteps(card)
    const made = createSchedule({ kind: 'schedule', title: `Track: ${name}`, road: { dir, title: name, steps, card: { name, kind: card.kind ?? '', url: card.url ?? '' } }, cwd: dir, runsOn: {} })
    if (!made.error) {
      const { ensureRunner } = await import('../src/services/activity/runner.ts')
      ensureRunner(process.env.GOLAAM_PROJECT_ROOT ?? path.resolve(import.meta.dir, '..'))
    }
    process.stdout.write(JSON.stringify(made.error ? { ok: false, error: made.error } : { ok: true, tracked: true }))
    return
  }
  // Watch the page (board "Applications", 3.1, step 4d; A4b: only when asked): Activity's page watch on a
  // found card's own page, once a day, a notice (and the phone) when it changes; or stop.
  if (action === 'watch') {
    const [dir, name, on] = rest
    const job = listResearchJobs(5000).find(j => j.dir === dir && j.report && j.kind === 'options')
    const card = job?.options?.cards?.find(c => c.name === name)
    if (!card?.url) {
      process.stdout.write(JSON.stringify({ ok: false, error: 'No page to watch for that card.' }))
      return
    }
    const { createSchedule, deleteSchedule, listSchedules } = await import('../src/services/activity/schedules.ts')
    const existing = listSchedules().find(s => s.kind === 'watch' && s.url === new URL(card.url).href)
    if (on !== 'on') {
      if (existing) deleteSchedule(existing.id)
      process.stdout.write(JSON.stringify({ ok: true, watching: false }))
      return
    }
    if (existing) {
      process.stdout.write(JSON.stringify({ ok: true, watching: true }))
      return
    }
    const made = createSchedule({ kind: 'watch', title: `Watch: ${name}`, url: card.url, condition: 'change', everyMinutes: 24 * 60, cwd: dir, runsOn: {} })
    if (!made.error) {
      const { ensureRunner } = await import('../src/services/activity/runner.ts')
      ensureRunner(process.env.GOLAAM_PROJECT_ROOT ?? path.resolve(import.meta.dir, '..'))
    }
    process.stdout.write(JSON.stringify(made.error ? { ok: false, error: made.error } : { ok: true, watching: true }))
    return
  }
  if (action === 'step' && rest[3]) {
    // Board "Prepare": a tracked card's checklist, ticked as a road's steps are (its schedule, by the card's name).
    const [dir, n, b, name] = rest
    const { listSchedules, markRoadStep } = await import('../src/services/activity/schedules.ts')
    const tracked = listSchedules().find(s => s.road?.dir === dir && s.road.card?.name === name)
    if (!tracked) {
      process.stdout.write(JSON.stringify({ ok: false, error: 'Track it first.' }))
      return
    }
    const done = markRoadStep(tracked.id, Number(n), b === 'done')
    process.stdout.write(JSON.stringify(done.error ? { ok: false, error: done.error } : { ok: true }))
    return
  }
  if (action === 'follow' || action === 'step') {
    const [dir, a, b] = rest
    const job = listResearchJobs(5000).find(j => j.dir === dir && j.report && j.kind === 'road')
    if (!job?.road?.steps?.length) {
      process.stdout.write(JSON.stringify({ ok: false, error: 'Only a finished road with its steps can be followed.' }))
      return
    }
    const { createSchedule, deleteSchedule, listSchedules, markRoadStep, roadFollowSteps } = await import('../src/services/activity/schedules.ts')
    // A road's own follow, not a card tracked from a search (step 4: those keep their card).
    const existing = listSchedules().find(s => s.road?.dir === dir && !s.road.card)
    if (action === 'step') {
      if (!existing) {
        process.stdout.write(JSON.stringify({ ok: false, error: 'Follow the road first.' }))
        return
      }
      const done = markRoadStep(existing.id, Number(a), b === 'done')
      process.stdout.write(JSON.stringify(done.error ? { ok: false, error: done.error } : { ok: true }))
      return
    }
    if (a === 'off') {
      if (existing) deleteSchedule(existing.id)
      process.stdout.write(JSON.stringify({ ok: true, following: false }))
      return
    }
    if (existing) {
      process.stdout.write(JSON.stringify({ ok: true, following: true }))
      return
    }
    const title = job.road.title || job.topic
    // Each step by its place on the road; a dated next step is what is reminded (schedules.ts roadFollowSteps).
    const steps = roadFollowSteps(job.road)
    const made = createSchedule({ kind: 'schedule', title: `Road: ${title}`, road: { dir, title, steps }, cwd: dir, runsOn: {} })
    // The runner that sends the reminders, made sure of as Activity does when it sets one up.
    if (!made.error) {
      const { ensureRunner } = await import('../src/services/activity/runner.ts')
      ensureRunner(process.env.GOLAAM_PROJECT_ROOT ?? path.resolve(import.meta.dir, '..'))
    }
    process.stdout.write(JSON.stringify(made.error ? { ok: false, error: made.error } : { ok: true, following: true }))
    return
  }
  // Make ▾ (board "After a research is done"): make <run folder> <slides|spoken|phone|paper>.
  if (action === 'make') {
    const [dir, shape] = rest
    const job = listResearchJobs(5000).find(j => j.dir === dir && j.report)
    if (!job) {
      process.stdout.write(JSON.stringify({ ok: false, error: 'No such finished run.' }))
      return
    }
    if (shape === 'paper') {
      // A paper draft built on it: a run of its own, its outline for their OK first.
      const { paperFromReport } = await import('../src/commands/research/researchJob.ts')
      const { topic, options } = paperFromReport(job)
      const started = startResearchJob(topic, options)
      process.stdout.write(JSON.stringify({ ok: true, job: started, line: 'A paper draft from it is starting: its outline comes to you first.' }))
      return
    }
    const { makeShape } = await import('../src/services/documents/make.ts')
    process.stdout.write(JSON.stringify(await makeShape(job, shape)))
    return
  }
  // Dig deeper (board "After a research is done"): deeper <run folder> <section>.
  if (action === 'deeper') {
    const [dir, ...words] = rest
    const parent = listResearchJobs(5000).find(j => j.dir === dir && j.report)
    if (!parent) {
      process.stdout.write(JSON.stringify({ ok: false, error: 'No such finished run.' }))
      return
    }
    const { deeperOptions } = await import('../src/commands/research/researchJob.ts')
    const { topic, options } = deeperOptions(parent, words.join(' '))
    process.stdout.write(JSON.stringify({ ok: true, job: startResearchJob(topic, options) }))
    return
  }
  // The library (board "After a research is done"): search <words>.
  if (action === 'search') {
    const { searchReports } = await import('../src/commands/research/library.ts')
    // Every run, not only the newest the list shows; each match with what drawing it needs.
    const jobs = listResearchJobs(5000)
    const matches = searchReports(rest.join(' '), jobs).map(m => ({ ...jobs.find(j => j.dir === m.dir), snippet: m.snippet }))
    process.stdout.write(JSON.stringify({ ok: true, matches }))
    return
  }
  if (action === 'looks') {
    // The three built in, then the person's own (/add-template's research templates).
    const { LOOKS } = await import('../src/services/documents/looks.ts')
    const { ownLooks } = await import('../src/services/documents/templates.ts')
    process.stdout.write(JSON.stringify({ ok: true, looks: [...LOOKS, ...ownLooks()].map(({ id, name }) => ({ id, name })) }))
    return
  }
  // A note to a running run (board "Steer a research run"): steer <id> <action> [text].
  if (action === 'steer') {
    const [id, how, ...words] = rest
    process.stdout.write(JSON.stringify(steerJob(id, { action: how, text: words.join(' ') })))
    return
  }
  // Each run kept up to date says how often (board "After a research is done").
  const { listSchedules } = await import('../src/services/activity/schedules.ts')
  const schedules = listSchedules()
  const every = new Map(schedules.filter(s => s.research).map(s => [s.research.dir, Object.keys(UPDATE_CRON).find(k => UPDATE_CRON[k] === s.cron)]))
  // Each road followed: its schedule, the next reminder, the steps ticked done (board "Applications", 3.1, step 2d).
  const follows = new Map(schedules.filter(s => s.road && !s.road.card).map(s => [s.road.dir, { id: s.id, nextRunAt: s.nextRunAt ?? null, done: s.road.steps.filter(st => st.done).map(st => st.n) }]))
  // Each search's cards tracked (step 4), by name.
  const tracked = new Map()
  // And each one's checklist as ticked (board "Prepare"): { name: [step numbers done] }.
  const ticked = new Map()
  const trackIds = new Map()
  // A person written to (board "Prepare", 3): the day its follow-up is reminded.
  const trackBy = new Map()
  // And its documents (board "Prepare", 4): the folder /prepare writes them in, each drafted once its PDF is there.
  const { documentsOf } = await import('../src/skills/bundled/studies.ts')
  const { getJobSearchDir } = await import('../src/skills/bundled/jobSearch.ts')
  const documents = new Map()
  for (const s of schedules.filter(s => s.road?.card)) {
    tracked.set(s.road.dir, [...(tracked.get(s.road.dir) ?? []), s.road.card.name])
    ticked.set(s.road.dir, { ...(ticked.get(s.road.dir) ?? {}), [s.road.card.name]: s.road.steps.filter(st => st.done).map(st => st.n) })
    // Its schedule, for "Add to my calendar" (its dates as a calendar file).
    trackIds.set(s.road.dir, { ...(trackIds.get(s.road.dir) ?? {}), [s.road.card.name]: s.id })
    if (s.road.card.kind === 'person') trackBy.set(s.road.dir, { ...(trackBy.get(s.road.dir) ?? {}), [s.road.card.name]: s.road.steps.at(-1)?.by ?? '' })
    documents.set(s.road.dir, { ...(documents.get(s.road.dir) ?? {}), [s.road.card.name]: documentsOf(getJobSearchDir(), s.road.card.name) })
  }
  process.stdout.write(JSON.stringify({ ok: true, jobs: listResearchJobs().map(j => ({ ...j, ...(every.get(j.dir) ? { updates: every.get(j.dir) } : {}), ...(follows.get(j.dir) ? { follow: follows.get(j.dir) } : {}), ...(tracked.get(j.dir) ? { tracked: tracked.get(j.dir), ticked: ticked.get(j.dir), trackIds: trackIds.get(j.dir), documents: documents.get(j.dir), ...(trackBy.get(j.dir) ? { trackBy: trackBy.get(j.dir) } : {}) } : {}) })) }))
}

main().catch(error => {
  // Report failures as data so a section can keep its last known rows.
  process.stdout.write(
    JSON.stringify({ ok: false, jobs: [], error: String(error?.message ?? error) }),
  )
})
