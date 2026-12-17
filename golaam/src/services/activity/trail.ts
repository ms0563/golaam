// ─────────────────────────────────────────────────────────────────────────────
// What a run nobody watched did, and its Undo (board "What Golaam did while
// you were away", 5.1)
// ─────────────────────────────────────────────────────────────────────────────
// Board https://claude.ai/artifact/ALJzbYuWbWYGsp14YfmaAt (the user's OK: W1a
// runs nobody watches, W2a Undo for 7 days, W3a Undo all). The idea of a log of
// unattended runs is OpenBot's ("Nobody watching"); the Undo is Golaam's own.
// A background task's steps that change something are kept in its folder
// (trail.json), and before a file is written, edited or patched, a copy of how
// it was (before/): OpenCode's own Undo (session revert) needs a git project,
// which Golaam's work folder is not. Recorded by golaam/plugins/trail.mjs (and
// Claude on the plan's hooks); read by Activity (activity.ts) and Welcome back;
// undone through activity-cli, beside the look's Undo (schedules.ts undoLook):
// a file put back or taken away, a memory's change reversed. Asks first when a
// file changed again after the run. Reading and searching are never listed;
// what was sent (on the user's yes) or run as a command is listed, not undone;
// a draft stays in Drafts (Golaam never deletes mail).
// ─────────────────────────────────────────────────────────────────────────────
import { createHash } from 'crypto'
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'fs'
import { basename, dirname, isAbsolute, join, resolve } from 'path'

export const TRAIL_FILE = 'trail.json'
const BEFORE = 'before'
export const KEEP_DAYS = 7
const KEEP_MS = KEEP_DAYS * 24 * 60 * 60_000

export type TrailKind = 'file-new' | 'file-changed' | 'file-removed' | 'memory' | 'draft' | 'sent' | 'command'
/** can: Undo is offered; done: undone; old: past the 7 days; kept: a draft stays; never: cannot be undone. */
export type UndoState = 'can' | 'done' | 'old' | 'kept' | 'never'
type Stored = {
  n: number
  at: number
  kind: TrailKind
  title: string
  where: string
  /** Files: the path, the copy of before (none for a new file), the content's hash after the run (none when removed). */
  path?: string
  before?: string | null
  after?: string | null
  /** Memory: what changed, in which memory, for which folder. */
  memory?: { action: 'remember' | 'update' | 'forget'; about: string; folder: string; text: string; old?: string; home: string }
  undone?: number
}
export type TrailRow = Omit<Stored, 'before' | 'after' | 'memory'> & { undo: UndoState }

const pending = new Map<string, { at: number; files: { path: string; before: string | null }[] }>()
const hashOf = (file: string): string | null => {
  try {
    return statSync(file).isFile() ? createHash('sha1').update(readFileSync(file)).digest('hex') : null
  } catch {
    return null
  }
}
const read = (task: string): Stored[] => {
  try {
    const rows = JSON.parse(readFileSync(join(task, TRAIL_FILE), 'utf8'))
    return Array.isArray(rows) ? rows : []
  } catch {
    return []
  }
}
const write = (task: string, rows: Stored[]) => writeFileSync(join(task, TRAIL_FILE), JSON.stringify(rows, null, 1))
const add = (task: string, row: Omit<Stored, 'n'>) => {
  const rows = read(task)
  rows.push({ n: rows.length + 1, ...row })
  write(task, rows)
}
const one = (s: string, max = 200) => (s.length > max ? `${s.slice(0, max - 1)}…` : s)

/** The files a step changes, as full paths: write and edit name one; a patch names each of its files. */
export function filesOf(tool: string, args: Record<string, unknown>, directory: string): string[] {
  const full = (p: string) => (isAbsolute(p) ? p : resolve(directory, p))
  if ((tool === 'write' || tool === 'edit') && typeof args.filePath === 'string' && args.filePath) return [full(args.filePath)]
  if (tool === 'apply_patch' && typeof args.patchText === 'string') {
    return [...args.patchText.matchAll(/^\*\*\* (?:Add|Update|Delete) File: (.+)$|^\*\*\* Move to: (.+)$/gm)].map(m => full((m[1] ?? m[2])!.trim()))
  }
  return []
}

/** Before a step that changes files: a copy of each as it was (none for a file that does not exist yet). */
export function beforeTool(task: string, callID: string, tool: string, args: Record<string, unknown>, directory: string, now = Date.now()): void {
  const paths = filesOf(tool, args, directory)
  if (!paths.length) return
  const files = paths.map((path, i) => {
    if (hashOf(path) === null) return { path, before: null }
    mkdirSync(join(task, BEFORE), { recursive: true })
    const copy = join(task, BEFORE, `${now}-${callID.replace(/[^\w-]/g, '')}-${i}-${basename(path)}`)
    copyFileSync(path, copy)
    return { path, before: copy }
  })
  pending.set(`${task}|${callID}`, { at: now, files })
}

/** After a step: what it changed, as rows of the run's list. */
export async function afterTool(
  task: string,
  callID: string,
  tool: string,
  args: Record<string, unknown>,
  output: string,
  directory: string,
  { now = Date.now(), memoryHome = '' }: { now?: number; memoryHome?: string } = {},
): Promise<void> {
  const before = pending.get(`${task}|${callID}`)
  pending.delete(`${task}|${callID}`)
  if (before) {
    for (const f of before.files) {
      const after = hashOf(f.path)
      if (!f.before && after === null) continue
      const kind: TrailKind = !f.before ? 'file-new' : after === null ? 'file-removed' : 'file-changed'
      const title = { 'file-new': 'Saved a new file', 'file-changed': 'Changed a file', 'file-removed': 'Removed a file' }[kind as 'file-new']
      add(task, { at: before.at, kind, title, where: f.path, path: f.path, before: f.before, after })
    }
    return
  }
  const str = (v: unknown) => (typeof v === 'string' ? v : '')
  if (tool === 'bash' || tool === 'shell') {
    if (str(args.command)) add(task, { at: now, kind: 'command', title: 'Ran a command', where: one(str(args.command)) })
    return
  }
  if (tool === 'Mail') {
    const to = Array.isArray(args.to) ? args.to.map(String).join(', ') : str(args.to)
    // The Mail tool's own words (golaam/plugins/mail.mjs).
    if (/^Saved in your Drafts/.test(output) || /kept in your Drafts/.test(output)) add(task, { at: now, kind: 'draft', title: 'Drafted an email', where: `${to ? `to ${to} · ` : ''}in your Drafts, not sent` })
    else if (/^Sent to /.test(output)) add(task, { at: now, kind: 'sent', title: 'Sent an email, on your yes', where: to ? `to ${to}` : '' })
    return
  }
  if (tool === 'memory') {
    // The memory store's own words (golaam/memory/store.mjs): only a real change is listed.
    const about = str(args.about) === 'folder' ? 'folder' : 'user'
    const remembered = /^Remembered: (.+)$/s.exec(output)
    const changed = /^Changed(?: to)?: (.+?) -> (.+)$/s.exec(output)
    const forgotten = /^Forgotten(?: for this folder)?: (.+)$/s.exec(output)
    const memory = remembered
      ? { action: 'remember' as const, about, folder: directory, text: remembered[1]!.trim(), home: memoryHome }
      : changed
        ? { action: 'update' as const, about, folder: directory, text: changed[2]!.trim(), old: changed[1]!.trim(), home: memoryHome }
        : forgotten
          ? { action: 'forget' as const, about, folder: directory, text: forgotten[1]!.trim(), home: memoryHome }
          : null
    if (!memory) return
    const title = { remember: 'Kept in memory', update: 'Changed a memory', forget: 'Forgot a memory' }[memory.action]
    add(task, { at: now, kind: 'memory', title, where: one(memory.text), memory })
  }
}

function stateOf(row: Stored, now: number): UndoState {
  if (row.undone) return 'done'
  if (row.kind === 'command' || row.kind === 'sent') return 'never'
  if (row.kind === 'draft') return 'kept'
  return now - row.at > KEEP_MS ? 'old' : 'can'
}

/** The run's list, newest last, each with what Undo can do; copies past the 7 days are let go. */
export function readTrail(task: string, now = Date.now()): TrailRow[] {
  const rows = read(task)
  let pruned = false
  for (const r of rows) {
    if (r.before && now - r.at > KEEP_MS && existsSync(r.before)) {
      rmSync(r.before, { force: true })
      pruned = true
    }
  }
  if (pruned) {
    const dir = join(task, BEFORE)
    try { if (!readdirSync(dir).length) rmSync(dir, { recursive: true, force: true }) } catch { /* nothing kept */ }
  }
  return rows.map(({ before: _b, after: _a, memory: _m, ...r }) => ({ ...r, undo: stateOf(rows[r.n - 1]!, now) }))
}

type MemoryStore = {
  remember: (a: { about: string; folder: string; text: string; source: string }) => Promise<unknown>
  update: (a: { about: string; folder: string; old: string; text: string; source: string }) => Promise<unknown>
  forget: (a: { folder: string; text: string }) => Promise<unknown>
}
export type Undone = { ok: true } | { ok: false; error: string } | { ok: false; ask: string }

/** One step undone, on the user's yes. A file changed again after the run asks first (force: put it back anyway). */
export async function undoStep(
  task: string,
  n: number,
  { force = false, now = Date.now(), memoryStore }: { force?: boolean; now?: number; memoryStore?: (home: string) => MemoryStore } = {},
): Promise<Undone> {
  const rows = read(task)
  const row = rows[n - 1]
  if (!row) return { ok: false, error: 'No such change.' }
  const state = stateOf(row, now)
  if (state === 'done') return { ok: false, error: 'Already undone.' }
  if (state === 'old') return { ok: false, error: `Too old to undo: copies are kept for ${KEEP_DAYS} days.` }
  if (state !== 'can') return { ok: false, error: row.kind === 'draft' ? 'A draft stays in your Drafts: Golaam never deletes mail.' : 'This cannot be undone.' }
  if (row.kind === 'memory') {
    const m = row.memory!
    const store = memoryStore?.(m.home)
    if (!store) return { ok: false, error: 'Memory could not be reached.' }
    if (m.action === 'remember') await store.forget({ folder: m.folder, text: m.text })
    else if (m.action === 'forget') await store.remember({ about: m.about, folder: m.folder, text: m.text, source: 'chat' })
    else await store.update({ about: m.about, folder: m.folder, old: m.text, text: m.old ?? '', source: 'chat' })
  } else {
    const path = row.path!
    const now_ = hashOf(path)
    if (!force && now_ !== (row.after ?? null)) {
      return { ok: false, ask: `${basename(path)} changed after this run. ${row.kind === 'file-new' ? 'Take it away anyway?' : 'Put back how it was before the run anyway?'}` }
    }
    if (row.kind === 'file-new') rmSync(path, { force: true })
    else {
      if (!row.before || !existsSync(row.before)) return { ok: false, error: `Too old to undo: copies are kept for ${KEEP_DAYS} days.` }
      mkdirSync(dirname(path), { recursive: true })
      copyFileSync(row.before, path)
    }
  }
  row.undone = now
  write(task, rows)
  return { ok: true }
}

/** "Undo all that can be": newest first; a file changed since is left for its own question, and counted. */
export async function undoAll(task: string, options: { now?: number; memoryStore?: (home: string) => MemoryStore } = {}): Promise<{ ok: true; undone: number; asked: number }> {
  let undone = 0
  let asked = 0
  for (const row of readTrail(task, options.now).filter(r => r.undo === 'can').reverse()) {
    const r = await undoStep(task, row.n, options)
    if (r.ok) undone++
    else if ('ask' in r) asked++
  }
  return { ok: true, undone, asked }
}
