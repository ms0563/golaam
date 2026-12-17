import { spawn, spawnSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, extname, join, resolve } from 'node:path'
import { getConfigHomeDir, homeKey } from './home.ts'
import { enginesPath } from './pictureEngines.ts'

// ─────────────────────────────────────────────────────────────────────────────
// Listen engines: the Engines lane of "one road", for hearing (speech to words)
// ─────────────────────────────────────────────────────────────────────────────
// Studio's Edit room, slice 1 (decisions/0004). The same shape as pictures,
// video and voice: one list, a saved choice (engines.json "listen"), Auto with
// free engines first. Three ways to hear a recording:
//
//   local       Whisper on this computer (faster-whisper in Studio's own Python
//               environment, studio/helpers/listen.py), installed on first use;
//               nothing leaves the computer.
//   cloudflare  @cf/openai/whisper-large-v3-turbo, the free picture key; answers
//               segments[].words[] with times (its published schema, 2026-11-19).
//   groq        whisper-large-v3-turbo, verbose_json with word times; 25 MB a
//               file on the free tier (its docs, 2026-11-19).
//
// Every engine's answer is read into ONE transcript: words with their start and
// end in seconds, and sentences (segments). The cloud engines get the sound in
// pieces (ffmpeg: mono, 16 kHz, MP3, ten minutes each); each piece's start is
// added back. Spacing between words comes from each sentence's own text, never
// from a rule about languages: a word Whisper wrote without its space ("world")
// takes whatever the sentence had before it, which is nothing in Japanese.
// ─────────────────────────────────────────────────────────────────────────────

export type ListenEngineId = 'local' | 'cloudflare' | 'groq'

/** `last`: it ends one of the sentences the engine heard (captions break after it); never saved. */
export type Word = { text: string; start: number; end: number; last?: boolean }
export type Segment = { text: string; start: number; end: number }

export type Transcript = {
  version: 1
  file: string
  engine: ListenEngineId
  model: string
  language?: string
  duration: number
  words: Word[]
  segments: Segment[]
}

export type Heard = { language?: string; duration?: number; words: Word[]; segments: Segment[] }

export type Ran = { code: number; stdout: string; stderr: string }

export type ListenIO = {
  fetch: typeof fetch
  key: (name: string) => string
  now: () => number
  signal?: AbortSignal
  /** Run a program and collect what it printed. */
  exec: (command: string, args: string[], options?: { timeoutMs?: number }) => Promise<Ran>
  readFile: (path: string) => Promise<Uint8Array>
  /** Studio's workspace (getStudioDir); its helpers and venv live there. */
  studioDir: () => string
  /**
   * Make Studio's helpers current before one runs (studio.ts ensureStudioWorkspace).
   * Live, 2026-11-19: helpers were only seeded by a Studio command, so listening on
   * a fresh install found no listen.py, and after an update ran an old one.
   */
  prepare: () => Promise<void>
  /** A Python 3 on this computer, as a command and its first arguments; null when none. */
  systemPython: () => string[] | null
  ffmpeg: () => string
}

export type ListenEngine = {
  id: ListenEngineId
  label: string
  free: boolean
  cost: string
  keys: readonly string[]
  keyPage: string
  defaultModel: string
  /** Hears the whole file at once (local), or a piece at a time (the services). */
  wholeFile: boolean
  run: (audio: { file: string }, model: string, hints: Hints, io: ListenIO) => Promise<Heard>
}

/**
 * What helps an engine hear right: the language when known, and the names and
 * words it should expect (a channel's name, a product, a person). Whisper takes
 * them as a prompt before it listens; without them a made-up name like "Golaam"
 * was heard as "Go long" (live, 2026-11-19).
 */
export type Hints = { language?: string; prompt?: string }

export class ListenError extends Error {}

const PIECE_SECONDS = 600

// ── reading what an engine heard ─────────────────────────────────────────────

type RawWord = { word?: unknown; text?: unknown; start?: unknown; end?: unknown }
type RawSegment = { text?: unknown; start?: unknown; end?: unknown; words?: RawWord[] }

const seconds = (value: unknown): number | null => {
  const n = Number(value)
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 1000) / 1000 : null
}

/**
 * Each word's own text, with the space the sentence had before it. Whisper
 * usually writes " word"; some services write "word" alone. The sentence's text
 * is the authority: walk it, find each word in turn, and keep what lay between.
 */
export function respace(words: Word[], sentence: string): Word[] {
  let cursor = 0
  return words.map(word => {
    const bare = word.text.trim()
    if (!bare) return word
    const at = sentence.indexOf(bare, cursor)
    if (at < 0) return word
    const before = sentence.slice(cursor, at)
    cursor = at + bare.length
    // Only the space the sentence really had right before the word (its own leading space included).
    return { ...word, text: `${/\s*$/.exec(before)?.[0] ?? ''}${bare}` }
  })
}

/**
 * One engine's answer, shifted by where its piece starts. Reads both shapes:
 * words inside segments (Cloudflare, this computer) and words beside them (Groq).
 */
export function readHeard(json: unknown, offset = 0): Heard {
  const data = (json && typeof json === 'object' ? json : {}) as {
    language?: unknown
    duration?: unknown
    transcription_info?: { language?: unknown; duration?: unknown }
    segments?: RawSegment[]
    words?: RawWord[]
  }
  const word = (raw: RawWord): Word | null => {
    const start = seconds(raw.start)
    const end = seconds(raw.end)
    const text = typeof raw.word === 'string' ? raw.word : typeof raw.text === 'string' ? raw.text : ''
    return start === null || end === null || !text.trim() ? null : { text, start: start + offset, end: Math.max(end, start) + offset }
  }
  const segments: Segment[] = []
  let words: Word[] = []
  for (const raw of Array.isArray(data.segments) ? data.segments : []) {
    const start = seconds(raw.start)
    const end = seconds(raw.end)
    const said = typeof raw.text === 'string' ? raw.text : ''
    const text = said.trim()
    if (start !== null && end !== null && text) segments.push({ text, start: start + offset, end: end + offset })
    if (Array.isArray(raw.words) && text) {
      words.push(...respace(raw.words.map(word).filter((w): w is Word => w !== null), said))
    }
  }
  if (!words.length && Array.isArray(data.words)) {
    // Words beside the segments: give each the spacing of the segment it falls in.
    const loose = data.words.map(word).filter((w): w is Word => w !== null)
    const used = new Set<Word>()
    for (const raw of Array.isArray(data.segments) ? data.segments : []) {
      const start = seconds(raw.start)
      const end = seconds(raw.end)
      if (start === null || end === null) continue
      // A word belongs to the sentence it starts inside; one starting at a sentence's end begins the next.
      const inside = loose.filter(w => !used.has(w) && w.start >= start + offset - 0.05 && w.start < end + offset)
      for (const w of inside) used.add(w)
      words.push(...respace(inside, typeof raw.text === 'string' ? raw.text : ''))
    }
    words.push(...loose.filter(w => !used.has(w)))
  }
  words.sort((a, b) => a.start - b.start)
  const language = data.language ?? data.transcription_info?.language
  const duration = seconds(data.duration ?? data.transcription_info?.duration)
  return {
    ...(typeof language === 'string' && language ? { language } : {}),
    ...(duration !== null ? { duration } : {}),
    words,
    segments,
  }
}

/** Pieces heard one by one, back into one: in order, the first language named kept. */
export function joinHeard(parts: Heard[]): Heard {
  const language = parts.find(part => part.language)?.language
  return {
    ...(language ? { language } : {}),
    words: parts.flatMap(part => part.words).sort((a, b) => a.start - b.start),
    segments: parts.flatMap(part => part.segments).sort((a, b) => a.start - b.start),
  }
}

// ── captions ─────────────────────────────────────────────────────────────────

export type Cue = { start: number; end: number; text: string }

/**
 * Words into captions: a new caption when the line would pass `maxChars`, last
 * longer than `maxSeconds`, or after a pause of `pause` seconds (where people
 * breathe). Lengths in characters, so it works in any script.
 */
export function cuesOf(words: Word[], { maxChars = 42, maxSeconds = 6, pause = 0.8 } = {}): Cue[] {
  // And after a word that ends a sentence (markSentenceEnds): where the engine heard one end, in any language.
  const cues: Cue[] = []
  let current: Word[] = []
  const flush = () => {
    if (!current.length) return
    cues.push({ start: current[0]!.start, end: current[current.length - 1]!.end, text: current.map(w => w.text).join('').trim() })
    current = []
  }
  for (const word of words) {
    const last = current[current.length - 1]
    if (last) {
      const text = current.map(w => w.text).join('') + word.text
      const tooLong = text.trim().length > maxChars
      const tooSlow = word.end - current[0]!.start > maxSeconds
      const paused = word.start - last.end >= pause
      if (tooLong || tooSlow || paused) flush()
    }
    current.push(word)
    if (word.last || endsSentence(word.text)) flush()
  }
  flush()
  return cues
}

/**
 * A word that ends a sentence by its punctuation, in any script: Unicode's
 * Sentence_Terminal (. ? ! 。 । ؟ and the rest), before any closing quote or
 * bracket. Live, 2026-11-19: Whisper here heard two sentences as one segment,
 * so segments alone ran them into one caption.
 */
export function endsSentence(text: string): boolean {
  return /\p{Sentence_Terminal}[\p{Pe}\p{Pf}"']*$/u.test(text.trim())
}

/** The words, each that ends one of the transcript's sentences marked, for captions. */
export function markSentenceEnds(words: Word[], segments: Segment[]): Word[] {
  // The last word that STARTS inside each sentence. Not by matching end times: live,
  // Whisper here ended a sentence after its last word, and two sentences ran into one caption.
  const lasts = new Set<number>()
  for (const segment of segments) {
    let last = -1
    words.forEach((w, i) => {
      if (w.start >= segment.start - 0.05 && w.start < segment.end) last = i
    })
    if (last >= 0) lasts.add(last)
  }
  return words.map((w, i) => (lasts.has(i) ? { ...w, last: true } : w))
}

const clock = (value: number, separator: ',' | '.'): string => {
  const ms = Math.max(0, Math.round(value * 1000))
  const h = Math.floor(ms / 3_600_000)
  const m = Math.floor((ms % 3_600_000) / 60_000)
  const s = Math.floor((ms % 60_000) / 1000)
  const pad = (n: number, width = 2) => String(n).padStart(width, '0')
  return `${pad(h)}:${pad(m)}:${pad(s)}${separator}${pad(ms % 1000, 3)}`
}

export function toSrt(cues: Cue[]): string {
  return cues.map((cue, i) => `${i + 1}\n${clock(cue.start, ',')} --> ${clock(cue.end, ',')}\n${cue.text}\n`).join('\n')
}

export function toVtt(cues: Cue[]): string {
  return `WEBVTT\n\n${cues.map(cue => `${clock(cue.start, '.')} --> ${clock(cue.end, '.')}\n${cue.text}\n`).join('\n')}`
}

// ── keys and the real world ──────────────────────────────────────────────────

let readKey: (name: string) => string = homeKey

let pythonFound: string[] | null | undefined
/** A Python 3.11+ on PATH: `python`, then `py -3` (Windows' launcher), then `python3`. */
function findSystemPython(): string[] | null {
  if (pythonFound !== undefined) return pythonFound
  for (const candidate of [['python'], ['py', '-3'], ['python3']]) {
    const probe = spawnSync(candidate[0]!, [...candidate.slice(1), '-c', 'import sys; print(sys.version_info[1])'], { encoding: 'utf8', windowsHide: true })
    if (probe.status === 0 && Number(probe.stdout.trim()) >= 11) return (pythonFound = candidate)
  }
  return (pythonFound = null)
}

function studioDir(): string {
  return join(getConfigHomeDir(), 'studio')
}

function realIO(signal?: AbortSignal): ListenIO {
  return {
    fetch: globalThis.fetch,
    key: name => readKey(name),
    now: () => Date.now(),
    signal,
    exec: (command, args, options = {}) =>
      new Promise((done, fail) => {
        const child = spawn(command, args, { windowsHide: true })
        let stdout = ''
        let stderr = ''
        child.stdout.setEncoding('utf8').on('data', chunk => (stdout += chunk))
        child.stderr.setEncoding('utf8').on('data', chunk => (stderr += chunk))
        const timer = options.timeoutMs ? setTimeout(() => child.kill(), options.timeoutMs) : undefined
        const stop = () => child.kill()
        signal?.addEventListener('abort', stop, { once: true })
        child.on('error', fail)
        child.on('close', code => {
          if (timer) clearTimeout(timer)
          signal?.removeEventListener('abort', stop)
          done({ code: code ?? 1, stdout, stderr })
        })
      }),
    readFile: path => readFile(path),
    studioDir,
    prepare: async () => {
      const { ensureStudioWorkspace } = await import('../src/skills/bundled/studio.ts')
      await ensureStudioWorkspace(studioDir())
    },
    systemPython: findSystemPython,
    ffmpeg: () => process.env.GOLAAM_FFMPEG_PATH || 'ffmpeg',
  }
}

const venvPythonIn = (dir: string): string =>
  process.platform === 'win32' ? join(dir, 'venv', 'Scripts', 'python.exe') : join(dir, 'venv', 'bin', 'python')

/** Whisper is installed on this computer: faster-whisper sits in Studio's venv. */
export function isLocalListeningInstalled(dir = studioDir()): boolean {
  const venv = join(dir, 'venv')
  if (existsSync(join(venv, 'Lib', 'site-packages', 'faster_whisper'))) return true
  try {
    const lib = join(venv, 'lib')
    return readdirSync(lib).some(name => existsSync(join(lib, name, 'site-packages', 'faster_whisper')))
  } catch {
    return false
  }
}

// ── the engines ──────────────────────────────────────────────────────────────

async function runLocal(audio: { file: string }, model: string, hints: Hints, io: ListenIO): Promise<Heard> {
  const dir = io.studioDir()
  await io.prepare()
  const helper = join(dir, 'helpers', 'listen.py')
  if (!isLocalListeningInstalled(dir)) {
    const python = io.systemPython()
    if (!python) throw new ListenError('Listening on this computer needs Python 3.11 or newer, and none was found.')
    const installed = await io.exec(python[0]!, [...python.slice(1), helper, '--install'], { timeoutMs: 15 * 60_000 })
    if (installed.code !== 0) throw new ListenError(lastJsonError(installed) ?? 'Could not set up listening on this computer.')
  }
  // ffmpeg reads the sound, never faster-whisper's own reader (PyAV): see listen.py decode().
  const ran = await io.exec(venvPythonIn(dir), [helper, audio.file, '--model', model, '--ffmpeg', io.ffmpeg(), ...(hints.language ? ['--language', hints.language] : []), ...(hints.prompt ? ['--prompt', hints.prompt] : [])], { timeoutMs: 6 * 60 * 60_000 })
  if (ran.code !== 0) throw new ListenError(lastJsonError(ran) ?? `Whisper on this computer stopped: ${ran.stderr.trim().slice(-300)}`)
  return readHeard(JSON.parse(ran.stdout))
}

function lastJsonError(ran: Ran): string | undefined {
  try {
    const parsed = JSON.parse(ran.stdout.trim().split('\n').pop() ?? '') as { error?: string }
    return parsed.error
  } catch {
    return undefined
  }
}

async function failure(engine: string, res: Response): Promise<ListenError> {
  const body = (await res.text().catch(() => '')).replace(/\s+/g, ' ').slice(0, 300)
  if (res.status === 401 || res.status === 403) return new ListenError(`${engine} rejected the key (HTTP ${res.status}): ${body}`)
  if (res.status === 413) return new ListenError(`${engine} said the piece of sound was too large (HTTP 413).`)
  if (res.status === 429) return new ListenError(`${engine} is out of quota or rate-limited right now (HTTP 429): ${body}`)
  return new ListenError(`${engine} failed (HTTP ${res.status}): ${body}`)
}

const toBase64 = (bytes: Uint8Array): string => Buffer.from(bytes).toString('base64')

async function runCloudflare(audio: { file: string }, model: string, hints: Hints, io: ListenIO): Promise<Heard> {
  const url = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(io.key('CLOUDFLARE_ACCOUNT_ID'))}/ai/run/${model}`
  const res = await io.fetch(url, {
    method: 'POST',
    headers: { Authorization: `Bearer ${io.key('CLOUDFLARE_API_KEY')}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ audio: toBase64(await io.readFile(audio.file)), ...(hints.language ? { language: hints.language } : {}), ...(hints.prompt ? { initial_prompt: hints.prompt } : {}) }),
    signal: io.signal,
  })
  if (!res.ok) throw await failure('Cloudflare', res)
  const json = (await res.json()) as { result?: unknown }
  return readHeard(json.result ?? json)
}

async function runGroq(audio: { file: string }, model: string, hints: Hints, io: ListenIO): Promise<Heard> {
  const form = new FormData()
  form.append('file', new Blob([await io.readFile(audio.file)], { type: 'audio/mpeg' }), basename(audio.file))
  form.append('model', model)
  form.append('response_format', 'verbose_json')
  form.append('timestamp_granularities[]', 'word')
  form.append('timestamp_granularities[]', 'segment')
  if (hints.language) form.append('language', hints.language)
  if (hints.prompt) form.append('prompt', hints.prompt)
  const res = await io.fetch('https://api.groq.com/openai/v1/audio/transcriptions', {
    method: 'POST',
    headers: { Authorization: `Bearer ${io.key('GROQ_API_KEY')}` },
    body: form,
    signal: io.signal,
  })
  if (!res.ok) throw await failure('Groq', res)
  return readHeard(await res.json())
}

export const LISTEN_ENGINES: readonly ListenEngine[] = [
  {
    id: 'local',
    label: 'Whisper, on this computer',
    free: true,
    cost: 'free; nothing leaves this computer; set up once (Python 3.11+, a download the first time)',
    keys: [],
    keyPage: '',
    defaultModel: 'base',
    wholeFile: true,
    run: runLocal,
  },
  {
    id: 'cloudflare',
    label: 'Cloudflare Workers AI',
    free: true,
    cost: 'free daily allowance of 10,000 neurons, no card',
    keys: ['CLOUDFLARE_API_KEY', 'CLOUDFLARE_ACCOUNT_ID'],
    keyPage: 'https://dash.cloudflare.com/profile/api-tokens',
    defaultModel: '@cf/openai/whisper-large-v3-turbo',
    wholeFile: false,
    run: runCloudflare,
  },
  {
    id: 'groq',
    label: 'Groq',
    free: true,
    cost: 'free tier, rate-limited (25 MB a file); paid tier per hour of audio',
    keys: ['GROQ_API_KEY'],
    keyPage: 'https://console.groq.com/keys',
    defaultModel: 'whisper-large-v3-turbo',
    wholeFile: false,
    run: runGroq,
  },
]

export function listenEngine(id: string): ListenEngine | undefined {
  return LISTEN_ENGINES.find(engine => engine.id === id)
}

export function missingListenKeys(engine: ListenEngine): string[] {
  return engine.keys.filter(name => !readKey(name))
}

/** Ready now: a service with its keys, or Whisper installed here. */
export function isListenEngineReady(engine: ListenEngine, dir = studioDir()): boolean {
  return engine.id === 'local' ? isLocalListeningInstalled(dir) : missingListenKeys(engine).length === 0
}

/** Listen is offered when something can hear: a ready engine, or a Python to set Whisper up with. */
export function canListen(): boolean {
  return LISTEN_ENGINES.some(engine => isListenEngineReady(engine)) || findSystemPython() !== null
}

// ── the saved choice, and choosing ───────────────────────────────────────────

export type ListenChoice = { engine: ListenEngineId | 'auto'; model?: string }

/** The `listen` key of engines.json, beside picture, video and voice. */
export function readListenChoice(): ListenChoice {
  try {
    const saved = (JSON.parse(readFileSync(enginesPath(), 'utf8')) as { listen?: { engine?: unknown; model?: unknown } })?.listen
    const engine = saved?.engine
    if (typeof engine === 'string' && (engine === 'auto' || listenEngine(engine))) {
      const model = typeof saved?.model === 'string' && saved.model ? saved.model : undefined
      return { engine: engine as ListenChoice['engine'], ...(model ? { model } : {}) }
    }
  } catch {
    // No file, or an unreadable one: Auto.
  }
  return { engine: 'auto' }
}

export function howToListen(): string {
  const lines = LISTEN_ENGINES.filter(e => e.keys.length).map(e => `- ${e.label} (${e.cost}): ${e.keys.join(' + ')} from ${e.keyPage}`)
  return [
    'Nothing can listen yet. Either install Python 3.11 or newer, and Golaam sets up Whisper on this computer (free; nothing is uploaded),',
    'or connect a service under Settings › Keys:',
    ...lines,
  ].join('\n')
}

export type ResolvedListen = { engine: ListenEngine; model: string; how: 'asked' | 'saved' | 'auto' }

/**
 * Which engine hears this: the one asked for, else the saved choice, else Auto:
 * Whisper here when installed, then a free service with its key, then Whisper
 * set up here (with a Python to do it).
 */
export function resolveListenEngine(
  asked: { engine?: string; model?: string } = {},
  choice: ListenChoice = readListenChoice(),
  ready: (engine: ListenEngine) => boolean = engine => isListenEngineReady(engine),
  python: () => string[] | null = findSystemPython,
): ResolvedListen | { error: string } {
  const name = asked.engine?.trim().toLowerCase()
  if (name) {
    const engine = LISTEN_ENGINES.find(e => e.id === name || e.label.toLowerCase().includes(name) || (name === 'whisper' && e.id === 'local'))
    if (!engine) return { error: `No listening engine called "${asked.engine}". There are: ${LISTEN_ENGINES.map(e => `${e.id} (${e.label})`).join(', ')}.` }
    if (engine.keys.length && !ready(engine)) return { error: `${engine.label} is not connected: ${engine.keys.join(' + ')} from ${engine.keyPage}.` }
    if (engine.id === 'local' && !ready(engine) && !python()) return { error: 'Listening on this computer needs Python 3.11 or newer, and none was found.' }
    return { engine, model: asked.model?.trim() || engine.defaultModel, how: 'asked' }
  }
  if (choice.engine !== 'auto') {
    const engine = listenEngine(choice.engine)
    if (engine && (ready(engine) || (engine.id === 'local' && python()))) return { engine, model: choice.model || engine.defaultModel, how: 'saved' }
  }
  const first = LISTEN_ENGINES.find(engine => ready(engine)) ?? (python() ? listenEngine('local') : undefined)
  if (!first) return { error: howToListen() }
  return { engine: first, model: asked.model?.trim() || first.defaultModel, how: 'auto' }
}

// ── pieces of sound, and the whole job ───────────────────────────────────────

/** The sound of `file` as mono 16 kHz MP3 pieces of `seconds` each, with where each starts. */
export async function soundPieces(file: string, dir: string, io: ListenIO, pieceSeconds = PIECE_SECONDS): Promise<{ file: string; offset: number }[]> {
  const list = join(dir, 'pieces.csv')
  const ran = await io.exec(io.ffmpeg(), [
    '-hide_banner', '-loglevel', 'error', '-y', '-i', file,
    '-vn', '-ac', '1', '-ar', '16000', '-c:a', 'libmp3lame', '-b:a', '48k',
    '-f', 'segment', '-segment_time', String(pieceSeconds), '-reset_timestamps', '1',
    '-segment_list', list, '-segment_list_type', 'csv', join(dir, 'piece-%03d.mp3'),
  ], { timeoutMs: 30 * 60_000 })
  if (ran.code !== 0) throw new ListenError(`ffmpeg could not read the sound of ${basename(file)}: ${ran.stderr.trim().slice(-300) || `exit ${ran.code}`}`)
  return parsePieceList(new TextDecoder().decode(await io.readFile(list)), dir)
}

/** ffmpeg's segment list (CSV: name,start,end) into pieces with their offsets. */
export function parsePieceList(csv: string, dir: string): { file: string; offset: number }[] {
  return csv
    .split(/\r?\n/)
    .map(line => line.trim())
    .filter(Boolean)
    .map(line => {
      const [name, start] = line.split(',')
      return { file: join(dir, name!), offset: Number(start) || 0 }
    })
}

export type Listened = { transcript: Transcript; engine: ListenEngine; notes: string[] }

/** Hear one recording, end to end. */
export async function listenTo(
  file: string,
  asked: { engine?: string; model?: string; language?: string; names?: string } = {},
  io: ListenIO = realIO(),
  resolved: ResolvedListen | { error: string } = resolveListenEngine(asked),
): Promise<Listened> {
  if ('error' in resolved) throw new ListenError(resolved.error)
  const { engine, model } = resolved
  const path = resolve(file)
  if (!existsSync(path)) throw new ListenError(`There is no file at ${path}.`)
  const notes: string[] = []
  const hints: Hints = { ...(asked.language ? { language: asked.language } : {}), ...(asked.names?.trim() ? { prompt: asked.names.trim() } : {}) }
  let heard: Heard
  if (engine.wholeFile) {
    if (!isLocalListeningInstalled(io.studioDir())) notes.push('Whisper was set up on this computer first (once).')
    heard = await engine.run({ file: path }, model, hints, io)
  } else {
    const dir = await mkdtemp(join(tmpdir(), 'golaam-listen-'))
    try {
      const pieces = await soundPieces(path, dir, io)
      const parts: Heard[] = []
      for (const piece of pieces) {
        const part = await engine.run({ file: piece.file }, model, hints, io)
        parts.push({ ...part, words: part.words.map(w => ({ ...w, start: w.start + piece.offset, end: w.end + piece.offset })), segments: part.segments.map(s => ({ ...s, start: s.start + piece.offset, end: s.end + piece.offset })) })
      }
      heard = joinHeard(parts)
      if (pieces.length > 1) notes.push(`${engine.label} heard it in ${pieces.length} pieces of ten minutes, joined.`)
    } finally {
      await rm(dir, { recursive: true, force: true }).catch(() => {})
    }
  }
  const last = heard.words[heard.words.length - 1]?.end ?? heard.segments[heard.segments.length - 1]?.end ?? 0
  const transcript: Transcript = {
    version: 1,
    file: path,
    engine: engine.id,
    model,
    ...(heard.language ? { language: heard.language } : {}),
    duration: heard.duration ?? last,
    words: heard.words,
    segments: heard.segments,
  }
  if (!transcript.words.length) notes.push('No speech was heard in it.')
  return { transcript, engine, notes }
}

/** The transcript and its captions, beside each other in `folder`: name.words.json, name.srt, name.vtt. */
export async function saveTranscript(transcript: Transcript, folder: string): Promise<{ words: string; srt: string; vtt: string }> {
  await mkdir(folder, { recursive: true })
  const stem = basename(transcript.file, extname(transcript.file))
  const cues = cuesOf(markSentenceEnds(transcript.words, transcript.segments))
  const paths = { words: join(folder, `${stem}.words.json`), srt: join(folder, `${stem}.srt`), vtt: join(folder, `${stem}.vtt`) }
  await writeFile(paths.words, JSON.stringify(transcript, null, 1), 'utf8')
  await writeFile(paths.srt, toSrt(cues), 'utf8')
  await writeFile(paths.vtt, toVtt(cues), 'utf8')
  return paths
}

export const __testing = {
  setKeyReader(reader?: (name: string) => string): void {
    readKey = reader ?? homeKey
  },
  setSystemPython(found: string[] | null | undefined): void {
    pythonFound = found
  },
  realIO,
}
