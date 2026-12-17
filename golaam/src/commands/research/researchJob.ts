import type { LiveSource, ResearchDepth, ResearchKind, ResearchProgress, Steering } from './ResearchOrchestrator.ts'
import { cleanOutline, type Outline } from './paperDraft.ts'
import type { Road } from './road.ts'
import type { Options } from './options.ts'
import type { People } from './people.ts'
// @ts-ignore the page's own module, plain JavaScript: the study profile (board "Applications", 3.1)
import { profileText, readYou } from '../../../web-ui/routes/studies.mjs'
import { startDetached } from '../../utils/bunCommand.ts'
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  statSync,
  readdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from 'fs'
import { basename, dirname, extname, join } from 'path'
import { fileURLToPath } from 'url'
import { getConfigHomeDir } from '../../../engines/home.ts'
// @ts-ignore the page's own file name for a report, plain JavaScript
import { saveName } from '../../../web-ui/public/sections/report-reader.mjs'

/**
 * A research run as a DIRECTORY, so it outlives whatever asked for it.
 *
 * The same contract render.py established, for the same reason. A run takes
 * minutes: `/research` is `local-jsx` precisely so it can drive the pipeline
 * and print progress, and that choice made it terminal-only — an Ink component
 * has nothing to draw over HTTP, so the web UI offered nothing at all.
 *
 * More importantly the run was owned by the thing displaying it. In the browser
 * `web-ui/server.js` kills the CLI worker on Stop and on any change of
 * provider, model or permission mode; in the terminal, Esc aborts. A long job
 * should survive all of those, which means nothing may own it but the disk:
 *
 *     <reach dir>/research/<job-id>/
 *         job.json     the topic, when it started, the model
 *         progress.txt one JSON line per stage, appended
 *         report.md    appears on success
 *         error.txt    appears on failure
 *         status       queued | running | done | failed
 *         pid          the detached process, for liveness
 *
 * Both surfaces READ that folder — the terminal on request, the web UI on a
 * poll — so neither reimplements the other's knowledge.
 *
 * Unlike renders, the worker here is not a Python script but Golaam itself:
 * `golaam -p "/research <topic>"` in a detached process. The pipeline is
 * TypeScript inside the CLI, and shelling out to the CLI is the only way to
 * run it without a second implementation.
 */

export type JobStatus = 'queued' | 'running' | 'done' | 'failed' | 'stopped'

export type ResearchJob = {
  id: string
  dir: string
  topic: string
  status: JobStatus
  started?: number
  /** Last stage line the run wrote, for a one-line progress summary. */
  stage?: string
  report?: string
  error?: string
  /** What wrote it: "provider/model" (golaam-next's worker notes it). */
  model?: string
  /** While it runs: what its live card shows (live.json). */
  live?: ResearchLive
  /** While it runs: how the person steers it (steer.json). */
  steer?: Steering
  /** What it made, when not a report (board "After a research is done": the library filters by it). */
  kind?: RunKind
  /** A deeper run: the run and section it digs into (board "After a research is done", A3a). */
  from?: DeeperFrom
  /** An original: its deeper runs (linkDeeper, within one listing). */
  deeper?: { dir: string; section: string }[]
  /** A road's steps (board "Applications", 3.1, step 2c): road.json, every quote checked when written. */
  road?: Road
  /** Options found (step 4): options.json, every check done when written (options.ts). */
  options?: Options
  /** People to write to (board "Prepare", 3): people.json, from their own papers (people.ts). */
  people?: People
  /** The cards the person said are not for them, by name (dismissed.json). */
  dismissed?: string[]
}
export type DeeperFrom = { dir: string; id: string; topic: string; section: string }

export function getResearchDir(): string {
  return join(getConfigHomeDir(), 'reach', 'research')
}

/** `2026-08-22-041530` — sorts chronologically as a string, which is why. */
export function newJobId(): string {
  const d = new Date()
  const p = (n: number) => String(n).padStart(2, '0')
  return (
    `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}-` +
    `${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`
  )
}

/**
 * What a running run's live card shows (board "Research live card"): its depth,
 * its round, and each source with its state, newest first. Kept in live.json
 * beside progress.txt, written by the run (research-run.mjs), read with it.
 */
/** What a run made, when not a report: one list (the library filters by it). */
export const RUN_KINDS = ['review', 'paper', 'road', 'options', 'people'] as const
export type RunKind = (typeof RUN_KINDS)[number]
export const isRunKind = (k: unknown): k is RunKind => RUN_KINDS.includes(k as RunKind)
/** The kinds made for one person (a road, options, people): what they are after and their profile ride in job.json. */
export const usesProfile = (k: unknown): k is 'road' | 'options' | 'people' => k === 'road' || k === 'options' || k === 'people'

export type ResearchLive = { depth: ResearchDepth; round: number; of: number; sources: (LiveSource & { at: number })[]; asked?: string[]; narrow?: { lastYear?: boolean; academic?: boolean; place?: string }; kind?: ResearchKind
  /** A literature review's or a paper draft's reference style. */
  style?: string
  /** A paper draft (board "Paper draft"): its outline, waiting for the person; then each section as it is written. */
  outline?: Outline
  /** Each section's papers by first author and year. */
  from?: string[][]
  waiting?: boolean
  sections?: LiveSection[]
}
export type LiveSection = { n: number; of: number; title: string; state: 'writing' | 'done'; words?: number; cited?: number }

/** A progress event applied to the live card; any other leaves it as it was. */
export function applyLive(live: ResearchLive | undefined, p: ResearchProgress | { stage: string }): ResearchLive {
  const next: ResearchLive = live ? { ...live, sources: [...live.sources] } : { depth: 'quick', round: 1, of: 1, sources: [] }
  if (p.stage === 'round') {
    const r = p as Extract<ResearchProgress, { stage: 'round' }>
    return { ...next, depth: r.depth, round: r.round, of: r.of, ...(r.narrow ? { narrow: r.narrow } : {}), ...(r.kind ? { kind: r.kind } : {}), ...(r.style ? { style: r.style } : {}) }
  }
  if (p.stage === 'outline') {
    const o = p as Extract<ResearchProgress, { stage: 'outline' }>
    return { ...next, outline: o.outline, ...(o.from ? { from: o.from } : {}), waiting: !o.approved }
  }
  if (p.stage === 'section') {
    const { n, of, title, state, words, cited } = p as Extract<ResearchProgress, { stage: 'section' }>
    const sections = [...(next.sections ?? [])]
    sections[n - 1] = { n, of, title, state, ...(words ? { words } : {}), ...(cited !== undefined ? { cited } : {}) }
    return { ...next, waiting: false, sections }
  }
  if (p.stage === 'asked') {
    const text = (p as Extract<ResearchProgress, { stage: 'asked' }>).text
    return { ...next, asked: [...(next.asked ?? []), text] }
  }
  if (p.stage === 'source') {
    const s = (p as Extract<ResearchProgress, { stage: 'source' }>).source
    const at = next.sources.reduce((most, x) => Math.max(most, x.at), 0) + 1
    const i = next.sources.findIndex(x => x.url === s.url)
    const merged = { ...(i >= 0 ? next.sources[i] : {}), ...s, at }
    if (i >= 0) next.sources[i] = merged
    else next.sources.push(merged)
    next.sources.sort((a, b) => b.at - a.at)
  }
  return next
}

/** The live card, written whole each time it changes (a reader never sees half of it). */
export function writeLive(dir: string, live: ResearchLive): void {
  try {
    writeAtomic(join(dir, 'live.json'), JSON.stringify(live))
  } catch {
    // Only what the card shows; never fail a run over it.
  }
}

// ── Steering a running run (board "Steer a research run") ──

export type SteerAction = 'more' | 'skip' | 'write' | 'stop' | 'outline'
const STEER_ACTIONS: readonly string[] = ['more', 'skip', 'write', 'stop', 'outline']
/** A run's id: the time to the second, "-2", "-3"… when two start in one second. */
const RUN_ID = /^\d{4}-\d{2}-\d{2}-\d{6}(-\d+)?$/
const SITE = /^[a-z0-9-]+(\.[a-z0-9-]+)+$/

/** How the person steers a run, from the notes in its folder (steer.json), in the order they came. */
export function readSteer(dir: string): Steering {
  const out: Steering = { more: [], skip: [], write: false, stop: false }
  let list: unknown = []
  try {
    list = JSON.parse(read(join(dir, 'steer.json'), '[]'))
  } catch {
    // A half-written note is read next time.
  }
  for (const r of Array.isArray(list) ? (list as { action?: string; text?: unknown; at?: unknown }[]) : []) {
    const at = typeof r?.at === 'number' ? r.at : 0
    if (r?.action === 'more' && typeof r.text === 'string' && !out.more.includes(r.text)) out.more.push(r.text)
    else if (r?.action === 'skip' && typeof r.text === 'string' && !out.skip.includes(r.text)) out.skip.push(r.text)
    else if (r?.action === 'write') {
      out.write = true
      out.writeAt = at
    } else if (r?.action === 'stop') out.stop = true
    else if (r?.action === 'outline' && typeof r.text === 'string') {
      // A paper draft's outline, approved (board "Paper draft"): the latest one counts.
      try {
        const outline = cleanOutline(JSON.parse(r.text))
        if (outline) {
          out.outline = outline
          out.outlineAt = at
        }
      } catch {
        // Checked when it was sent; a damaged one is passed over.
      }
    }
  }
  return out
}

/**
 * One note to a running run, from the page, the terminal or Activity's Stop:
 * what else to look at, a site to skip, write now, stop. Kept in its folder;
 * the run reads it between its steps (as a task reads its stop file).
 */
export function steerJob(id: string, { action, text }: { action: SteerAction; text?: string }): { ok: true } | { ok: false; error: string } {
  if (!STEER_ACTIONS.includes(action)) return { ok: false, error: 'No such way to steer it.' }
  if (typeof id !== 'string' || !RUN_ID.test(id)) return { ok: false, error: 'No such research run.' }
  const dir = join(getResearchDir(), id)
  const job = existsSync(dir) ? readJob(dir) : null
  if (!job) return { ok: false, error: 'No such research run.' }
  if (job.status !== 'running') return { ok: false, error: 'That run is not running.' }
  let value: string | undefined
  if (action === 'more') {
    value = String(text ?? '').trim().slice(0, 300)
    if (!value) return { ok: false, error: 'Say what else it should look at.' }
  }
  if (action === 'skip') {
    value = String(text ?? '').trim().toLowerCase().replace(/^www\./, '')
    if (value.length > 200 || !SITE.test(value)) return { ok: false, error: 'That is not a site.' }
  }
  // A paper draft's outline as the person approved it (board "Paper draft"): words only, checked here.
  if (action === 'outline') {
    let outline: Outline | null = null
    try {
      outline = String(text ?? '').length <= 20_000 ? cleanOutline(JSON.parse(String(text ?? ''))) : null
    } catch {
      outline = null
    }
    if (!outline) return { ok: false, error: 'That is not an outline.' }
    value = JSON.stringify(outline)
  }
  const path = join(dir, 'steer.json')
  let list: unknown[] = []
  try {
    const was = JSON.parse(read(path, '[]'))
    if (Array.isArray(was)) list = was
  } catch {
    // Started again from this note.
  }
  // Each note later than the one before, so "write it now" and an outline keep their order.
  const last = list.reduce<number>((most, r) => Math.max(most, typeof (r as { at?: unknown })?.at === 'number' ? ((r as { at: number }).at) : 0), 0)
  list.push({ action, ...(value !== undefined ? { text: value } : {}), at: Math.max(Date.now(), last + 1) })
  writeAtomic(path, JSON.stringify(list))
  return { ok: true }
}

/** Stopped by the person: no report (T2a); what it read stays in its live card. */
export function stopJob(dir: string): void {
  writeAtomic(join(dir, 'status'), 'stopped')
}

/**
 * A new run's folder, made here and never shared. The id is the time to the
 * second, so a run started in the same second gets "-2", "-3"… (seen live
 * 2026-10-15: two runs 0.8 s apart wrote one folder, the second over the
 * first). mkdir without `recursive` fails on a folder that exists, so two
 * processes (the page and Telegram) cannot both take the same one.
 */
function newJobFolder(): { id: string; dir: string } {
  const root = getResearchDir()
  mkdirSync(root, { recursive: true })
  const base = newJobId()
  for (let n = 1; ; n++) {
    const id = n === 1 ? base : `${base}-${n}`
    const dir = join(root, id)
    try {
      mkdirSync(dir)
      return { id, dir }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
    }
  }
}

/**
 * Write atomically: both surfaces poll this folder while the run writes it, and
 * a reader that catches a half-written status sees neither value.
 */
function writeAtomic(path: string, text: string): void {
  const tmp = `${path}.tmp`
  writeFileSync(tmp, text, 'utf8')
  renameSync(tmp, path)
}

function read(path: string, fallback = ''): string {
  try {
    return readFileSync(path, 'utf8').trim()
  } catch {
    return fallback
  }
}

/**
 * Is this pid still running?
 *
 * Signal 0 asks the system without sending anything, on Windows too (Bun and
 * Node answer it there from the process's exit code; browserFiles.ts and
 * appBrowser.mjs ask Windows this way). It once started the tasklist program
 * on Windows: a second or more on a busy machine, for every task read, so the
 * page, the runner and each tick of the schedules waited on it (break-it M17).
 * EPERM: it runs, as someone else's. Anything else counts as NOT alive: a job
 * whose process vanished must stop claiming to be running, or a crashed run
 * shows a spinner forever.
 */
export function pidAlive(pid: number): boolean {
  if (!pid || pid <= 0) return false
  try {
    process.kill(pid, 0)
    return true
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'EPERM'
  }
}

/**
 * Start a run, detached, and return its job directory.
 *
 * The child is NOT a child in any meaningful sense: DETACHED_PROCESS on
 * Windows and start_new_session on POSIX, then unref, so killing Golaam leaves
 * it running. stdin is closed because nothing is attached to answer a prompt.
 */
/**
 * The repository root — where node_modules and web-ui/ live.
 *
 * GOLAAM_PROJECT_ROOT when set (the launchers export it), else the cwd. The
 * runner needs it because it imports from src/, so it must be spawned where
 * those imports resolve.
 */
function projectRoot(): string {
  // golaam-next: from this file's own place (golaam/), as tasks.ts finds its worker.
  return process.env.GOLAAM_PROJECT_ROOT ?? join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..')
}

function webUiDir(): string {
  return join(projectRoot(), 'web-ui')
}

/** What the user chose in the UI. Both are optional; the pipeline has defaults. */
/** depth: Quick (the default) or Proper (board "Research, renovated", E); links and files: their own (board "Research with your own sources"). */
export type ResearchOptions = { basedOn?: { dir: string; id: string; topic: string }; update?: { previous: string; since: string }; from?: DeeperFrom; maxRounds?: number; engine?: string; depth?: 'quick' | 'proper'; links?: string[]; files?: string[]; narrow?: { lastYear?: boolean; academic?: boolean; place?: string }; kind?: ResearchKind; style?: string; road?: { target: string; profile: string }; pick?: { provider: string; model: string } }

/** The kinds of file the chat's document reader reads (plugins/documents.mjs), and plain text. */
const OWN_TYPES = new Set(['.pdf', '.docx', '.pptx', '.xlsx', '.txt', '.md', '.markdown', '.csv'])

/** Their own sources as the run keeps them: http(s) links, and copies of their files in its folder. */
export type OwnRecord = { links: string[]; files: { name: string; path: string }[] }

/**
 * Their own links and files for a new run (board "Research with your own
 * sources"): good http(s) links (20 at most), and each file copied into the
 * run's own folder (own/), so deleting the run deletes it too. A file that is
 * not there, or of a kind it cannot read, is left out.
 */
export function prepareOwn(dir: string, { links = [], files = [] }: { links?: string[]; files?: string[] }): OwnRecord {
  const kept: string[] = []
  for (const link of links) {
    try {
      const u = new URL(String(link).trim())
      if ((u.protocol === 'http:' || u.protocol === 'https:') && !kept.includes(u.href) && kept.length < 20) kept.push(u.href)
    } catch {
      // Not a link.
    }
  }
  const copied: OwnRecord['files'] = []
  const ownDir = join(dir, 'own')
  for (const file of files.slice(0, 20)) {
    const ext = extname(file).toLowerCase()
    if (!OWN_TYPES.has(ext)) continue
    try {
      if (!statSync(file).isFile()) continue
    } catch {
      continue
    }
    mkdirSync(ownDir, { recursive: true })
    const base = basename(file, extname(file)).replace(/[^\w.-]+/g, '_') || 'file'
    let name = `${base}${ext}`
    for (let n = 2; existsSync(join(ownDir, name)); n++) name = `${base}-${n}${ext}`
    copyFileSync(file, join(ownDir, name))
    copied.push({ name, path: join(ownDir, name) })
  }
  return { links: kept, files: copied }
}

// ── Digging deeper (board "After a research is done", A3a): a run of its own, linked both ways ──

/** The deeper run's question and settings: the section, the original's kind (a review stays one), style and filters; Proper. */
export function deeperOptions(parent: ResearchJob, section: string): { topic: string; options: ResearchOptions } {
  let meta: Record<string, any> = {}
  try {
    meta = JSON.parse(read(join(parent.dir, 'job.json'), '{}'))
  } catch {
    // The original's settings unknown: a report, then.
  }
  const s = section.replace(/\s+/g, ' ').trim().slice(0, 120)
  const review = meta.kind === 'review'
  return {
    topic: `${s} (from: ${parent.topic})`,
    options: {
      depth: 'proper',
      ...(review ? { kind: 'review' as const } : {}),
      ...(review && typeof meta.style === 'string' ? { style: meta.style } : {}),
      ...(meta.narrow && typeof meta.narrow === 'object' ? { narrow: meta.narrow } : {}),
      from: { dir: parent.dir, id: parent.id, topic: parent.topic, section: s },
    },
  }
}

/** A paper draft built on a finished report (board "After a research is done", Make ▾): the same question; the report as theirs. */
export function paperFromReport(report: ResearchJob): { topic: string; options: ResearchOptions } {
  let meta: Record<string, any> = {}
  try {
    meta = JSON.parse(read(join(report.dir, 'job.json'), '{}'))
  } catch {
    // Its settings unknown: the paper's own defaults.
  }
  return {
    topic: report.topic,
    options: {
      kind: 'paper',
      depth: 'proper',
      ...(typeof meta.style === 'string' ? { style: meta.style } : {}),
      ...(meta.narrow && typeof meta.narrow === 'object' ? { narrow: meta.narrow } : {}),
      basedOn: { dir: report.dir, id: report.id, topic: report.topic },
    },
  }
}

/** The original's report in the deeper run's folder, as theirs, named after the original. */
export function prepareDeeper(dir: string, parent: ResearchJob): { links: string[]; files: { name: string; path: string }[] } {
  if (!parent.report || !existsSync(parent.report)) return { links: [], files: [] }
  const ownDir = join(dir, 'own')
  mkdirSync(ownDir, { recursive: true })
  const name = String(saveName(parent.topic))
  copyFileSync(parent.report, join(ownDir, name))
  return { links: [], files: [{ name, path: join(ownDir, name) }] }
}

/** Each original in a listing with its deeper runs. */
export function linkDeeper(jobs: ResearchJob[]): ResearchJob[] {
  const out = jobs.map(j => ({ ...j }))
  for (const j of out) {
    if (!j.from) continue
    const parent = out.find(p => p.dir === j.from!.dir)
    if (parent) parent.deeper = [...(parent.deeper ?? []), { dir: j.dir, section: j.from.section }]
  }
  return out
}

// ── Keeping a research up to date (board "After a research is done", A2a) ──

/** An update's question and settings: the original's, against the last report in the chain, since that report's day. */
export function updateOptions(original: ResearchJob, previous: ResearchJob): { topic: string; options: ResearchOptions } {
  let meta: Record<string, any> = {}
  try {
    meta = JSON.parse(read(join(original.dir, 'job.json'), '{}'))
  } catch {
    // Its settings unknown: a Quick report, then.
  }
  return {
    topic: `${original.topic} (update)`,
    options: {
      ...(meta.depth === 'quick' || meta.depth === 'proper' ? { depth: meta.depth } : {}),
      ...(isRunKind(meta.kind) ? { kind: meta.kind } : {}),
      ...(typeof meta.style === 'string' ? { style: meta.style } : {}),
      ...(meta.narrow && typeof meta.narrow === 'object' ? { narrow: meta.narrow } : {}),
      // A road stays a road (found live), options stay options: what it is for, and the profile as it is when the update starts.
      ...(usesProfile(meta.kind) ? { road: { target: typeof meta.road?.target === 'string' ? meta.road.target : original.topic, profile: profileText(readYou(getConfigHomeDir())) || (typeof meta.road?.profile === 'string' ? meta.road.profile : '') } } : {}),
      update: { previous: previous.dir, since: new Date(previous.started ?? Date.now()).toISOString().slice(0, 10) },
    },
  }
}

/** What the worker tells the engine of an update: the earlier report's text, and its day. */
export function updateOf(dir: string): { previous: string; since: string } | undefined {
  try {
    const u = JSON.parse(read(join(dir, 'job.json'), '{}')).update
    if (!u || typeof u.previous !== 'string' || typeof u.since !== 'string') return undefined
    const earlier = readJob(u.previous)
    return earlier?.report ? { previous: readFileSync(earlier.report, 'utf8'), since: u.since } : undefined
  } catch {
    return undefined
  }
}

/**
 * Keep looking (board "Applications", 3.1, step 4e): an update of options compares with the earlier
 * search's cards, and the ones set aside there, so neither comes back as new; and since when.
 */
export function previousOptionNames(dir: string): { names: string[]; since: string } | undefined {
  try {
    const u = JSON.parse(read(join(dir, 'job.json'), '{}')).update
    if (!u || typeof u.previous !== 'string' || typeof u.since !== 'string') return undefined
    const earlier = readJob(u.previous)
    if (earlier?.kind !== 'options' || !earlier.options) return undefined
    return { names: [...new Set([...earlier.options.cards.map(c => c.name), ...(earlier.dismissed ?? [])])], since: u.since }
  } catch {
    return undefined
  }
}

/** What the worker tells the engine of a deeper run (research-run.mjs). */
/** A road's context for the worker (board "Applications", 3.1, step 2c): what the box understood and the profile, from job.json. */
export function roadOf(dir: string): { target: string; profile: string } | undefined {
  try {
    const meta = JSON.parse(read(join(dir, 'job.json'), '{}'))
    if (!usesProfile(meta.kind)) return undefined
    const r = meta.road ?? {}
    return { target: typeof r.target === 'string' ? r.target : '', profile: typeof r.profile === 'string' ? r.profile : '' }
  } catch {
    return undefined
  }
}

/**
 * The model picked on the page when the run was started there (routes/research.mjs), both
 * ids or nothing: the run uses it only when no model has been chatted with yet
 * (web-ui/routes/last-model.mjs runsOnFor).
 */
export function pickOf(dir: string): { provider: string; model: string } | null {
  try {
    const p = JSON.parse(read(join(dir, 'job.json'), '{}')).pick
    return p && typeof p.provider === 'string' && p.provider && typeof p.model === 'string' && p.model ? { provider: p.provider, model: p.model } : null
  } catch {
    return null
  }
}

export function deeperOf(dir: string): { section: string; from: string } | undefined {
  try {
    const f = JSON.parse(read(join(dir, 'job.json'), '{}')).from
    return f && typeof f.section === 'string' && typeof f.topic === 'string' ? { section: f.section, from: f.topic } : undefined
  } catch {
    return undefined
  }
}

export function startResearchJob(
  topic: string,
  options: ResearchOptions = {},
): ResearchJob {
  const { id, dir } = newJobFolder()

  writeAtomic(join(dir, 'status'), 'queued')
  // Their own links and files, copied in; the worker reads them from job.json.
  const { links, files, ...settings } = options
  // A deeper run: the original's report as theirs (board "After a research is done").
  const parent = options.from ? readJob(options.from.dir) : options.basedOn ? readJob(options.basedOn.dir) : null
  const own = parent ? prepareDeeper(dir, parent) : links?.length || files?.length ? prepareOwn(dir, { links, files }) : undefined
  writeAtomic(
    join(dir, 'job.json'),
    // The settings are recorded in the folder, not only passed as argv: a
    // finished run should be able to say what it was asked to do.
    JSON.stringify({ id, topic, started: Date.now(), ...settings, ...(own && (own.links.length || own.files.length) ? { own } : {}) }, null, 2),
  )

  // The WORKER, not the CLI. A first attempt spawned
  // `golaam -p "/research <topic>"` and it silently did the wrong thing:
  // local-jsx commands are filtered out of headless mode
  // (processUserInput.ts:461), so the command never ran and the model answered
  // the topic from memory — a plausible essay with no searches and no job
  // directory. render.py does not spawn Golaam either; it spawns ffmpeg.
  const runner = join(webUiDir(), 'research-run.mjs')
  // Detached under this bun (startDetached: no PATH needed, a failed start heard, not thrown;
  // its pid is then 0 and the job reads as failed, never "running" forever).
  const argv = ['run', runner, dir, topic]
  if (options.maxRounds) argv.push('--rounds', String(options.maxRounds))
  if (options.engine) argv.push('--engine', options.engine)
  if (options.depth) argv.push('--depth', options.depth)
  // How it is narrowed (board "Narrow a research"); recorded in job.json with the other settings.
  if (options.narrow?.lastYear) argv.push('--last-year')
  if (options.narrow?.academic) argv.push('--academic')
  if (options.narrow?.place) argv.push('--place', options.narrow.place)
  // A literature review and its reference style (board "Literature review").
  if (options.kind === 'review' || options.kind === 'paper') argv.push('--kind', options.kind, ...(options.style ? ['--style', options.style] : []))
  // A road (board "Applications", 3.1, step 2c): what it is for and the profile ride in job.json (roadOf).
  if (usesProfile(options.kind)) argv.push('--kind', options.kind!)
  const child = startDetached(argv, { cwd: projectRoot(), env: process.env })

  writeAtomic(join(dir, 'pid'), String(child.pid ?? 0))
  writeAtomic(join(dir, 'status'), 'running')

  return { id, dir, topic, status: 'running', started: Date.now() }
}

/**
 * A job folder for a run this process will perform itself.
 *
 * startResearchJob() spawns a worker; this one does not — the caller IS the
 * worker. Used by the terminal command, so a /research typed at the prompt
 * lands in the same list as one started from the browser rather than existing
 * only in scrollback.
 */
export function createLocalResearchJob(topic: string): ResearchJob {
  const { id, dir } = newJobFolder()
  writeAtomic(
    join(dir, 'job.json'),
    JSON.stringify({ id, topic, started: Date.now() }, null, 2),
  )
  // This process is the worker, so its own pid is the liveness signal — the
  // same reconciliation then works for both kinds of run.
  writeAtomic(join(dir, 'pid'), String(process.pid))
  writeAtomic(join(dir, 'status'), 'running')
  return { id, dir, topic, status: 'running', started: Date.now() }
}

/** Note the model the run writes with, in job.json ("provider/model"). */
export function noteJobModel(dir: string, model: string): void {
  try {
    const path = join(dir, 'job.json')
    writeAtomic(path, JSON.stringify({ ...JSON.parse(read(path, '{}')), model }, null, 2))
  } catch {
    // Only a note; never fail a run over it.
  }
}

/** Append one progress line. Called by the run itself, never by a reader. */
export function appendProgress(dir: string, line: string): void {
  try {
    const path = join(dir, 'progress.txt')
    const prev = read(path)
    writeFileSync(path, prev ? `${prev}\n${line}` : line, 'utf8')
  } catch {
    // Progress is a nicety; never fail a run over it.
  }
}

export function finishJob(dir: string, report: string): void {
  // Report first, THEN status — a reader must never see "done" without the
  // file it promises. Same ordering rule render.py follows for output.mp4.
  writeAtomic(join(dir, 'report.md'), report)
  writeAtomic(join(dir, 'status'), 'done')
}

export function failJob(dir: string, error: string): void {
  writeAtomic(join(dir, 'error.txt'), error)
  writeAtomic(join(dir, 'status'), 'failed')
}

/** The found cards the person said are not for them (board "Applications", 3.1, step 4): names, in its folder. */
function dismissedOf(dir: string): string[] {
  try {
    const list = JSON.parse(read(join(dir, 'dismissed.json'), '[]'))
    return Array.isArray(list) ? list.filter((n): n is string => typeof n === 'string' && n.length > 0 && n.length <= 200).slice(0, 200) : []
  } catch {
    return []
  }
}

/** "Not for me", or shown again: one card by its name, kept in the run's own folder. */
export function dismissOption(dir: string, name: string, on: boolean): void {
  const list = dismissedOf(dir).filter(n => n !== name)
  if (on && name.trim() && name.length <= 200) list.push(name)
  writeAtomic(join(dir, 'dismissed.json'), JSON.stringify(list.slice(-200)))
}

/** Read one job directory, reconciling a status the run could not update. */
export function readJob(dir: string, alive: (pid: number) => boolean = pidAlive): ResearchJob | null {
  let status = read(join(dir, 'status')) as JobStatus
  if (!status) return null

  const id = dir.split(/[\\/]/).pop() ?? dir
  let topic = ''
  let started: number | undefined
  let model: string | undefined
  let kind: RunKind | undefined
  let from: DeeperFrom | undefined
  try {
    const meta = JSON.parse(read(join(dir, 'job.json'), '{}'))
    topic = meta.topic ?? ''
    started = meta.started
    if (typeof meta.model === 'string') model = meta.model
    if (isRunKind(meta.kind)) kind = meta.kind
    const f = meta.from
    if (f && typeof f.dir === 'string' && typeof f.id === 'string' && typeof f.topic === 'string' && typeof f.section === 'string') from = { dir: f.dir, id: f.id, topic: f.topic, section: f.section }
  } catch {
    // A half-written job.json is not fatal.
  }

  let resolved: JobStatus = status
  if (status === 'running' || status === 'queued') {
    // The run cannot always write its own terminal status — a killed process
    // writes nothing. Derive it, the same way render.py does. Whether it still
    // runs is asked FIRST, and what it wrote looked at after: the ask takes
    // seconds on a busy Windows (tasklist), and a run that wrote its report and
    // exited meanwhile was read as "failed" (found live 2026-10-21, step 3).
    const running = alive(Number(read(join(dir, 'pid'), '0')))
    status = (read(join(dir, 'status')) as JobStatus) || status
    resolved = status
    if (status === 'running' || status === 'queued') {
      if (existsSync(join(dir, 'report.md'))) resolved = 'done'
      else if (!running) resolved = 'failed'
    }
  }

  const job: ResearchJob = { id, dir, topic, status: resolved, started, ...(model ? { model } : {}), ...(kind ? { kind } : {}), ...(from ? { from } : {}) }
  // A road's steps, as the worker wrote them (board "Applications", 3.1, step 2c); a broken file is none.
  if (kind === 'road') {
    try {
      const road = JSON.parse(read(join(dir, 'road.json'), ''))
      if (road && Array.isArray(road.steps)) job.road = road
    } catch {
      /* not written yet, or half written */
    }
  }
  // People found (board "Prepare", 3), as the worker wrote them; and the ones set aside, as options' are.
  if (kind === 'people') {
    try {
      const people = JSON.parse(read(join(dir, 'people.json'), ''))
      if (people && Array.isArray(people.people)) job.people = people
    } catch {
      /* not written yet, or half written */
    }
    const dismissed = dismissedOf(dir)
    if (dismissed.length) job.dismissed = dismissed
  }
  // Options found (step 4), as the worker wrote them; a broken file is none. And the cards set aside.
  if (kind === 'options') {
    try {
      const options = JSON.parse(read(join(dir, 'options.json'), ''))
      if (options && Array.isArray(options.cards)) job.options = options
    } catch {
      /* not written yet, or half written */
    }
    const dismissed = dismissedOf(dir)
    if (dismissed.length) job.dismissed = dismissed
  }

  // The last progress line, for a one-line summary without reading the file.
  const progress = read(join(dir, 'progress.txt'))
  if (progress) job.stage = progress.split('\n').pop() ?? ''

  // While it runs, how the person steers it (board "Steer a research run").
  if (resolved === 'running' && existsSync(join(dir, 'steer.json'))) job.steer = readSteer(dir)

  // While it runs, its live card (board "Research live card"); a finished run shows its report instead.
  if (resolved === 'running') {
    try {
      const live = JSON.parse(read(join(dir, 'live.json'), ''))
      if (live && Array.isArray(live.sources)) job.live = live
    } catch {
      // None yet, or a run from before the live card.
    }
  }

  if (resolved === 'done') job.report = join(dir, 'report.md')
  if (resolved === 'failed') {
    const err = read(join(dir, 'error.txt'))
    if (err) job.error = err.slice(-600)
  }
  return job
}

/** Newest first. Bounded, because this runs on a poll. */
export function listResearchJobs(limit = 20): ResearchJob[] {
  const root = getResearchDir()
  let names: string[]
  try {
    names = readdirSync(root)
  } catch {
    return [] // no runs yet is not an error
  }
  const jobs = names
    .sort()
    .reverse()
    .slice(0, limit)
    .map(name => readJob(join(root, name)))
    .filter((j): j is ResearchJob => j !== null)
  // Each original with its deeper runs (board "After a research is done").
  return linkDeeper(jobs)
}
