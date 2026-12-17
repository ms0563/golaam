import { spawn, spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { basename, dirname, extname, join, resolve } from 'node:path'
import { cuesOf, markSentenceEnds, toSrt, type Transcript, type Word } from './listenEngines.ts'

// ─────────────────────────────────────────────────────────────────────────────
// Editing a recording by its words: Studio's Edit room, slice 2
// ─────────────────────────────────────────────────────────────────────────────
// decisions/0004. The model reads the words, numbered, and decides what goes
// (fillers, false starts, repeats, slips) in whatever language was spoken:
// there is no list of filler words here, and never will be. This file does the
// exact part: which seconds of the recording are kept, how long a silence may
// stay, the captions moved to the new times, and ffmpeg's cut.
//
// The original is never touched. Every edit is a new file beside its edit list
// (name (edit N).edit.json: the cuts, the options, the seconds kept), so any
// version can be gone back to or made again.
// ─────────────────────────────────────────────────────────────────────────────

/** Word numbers, both included, counted from 0 as numberedView shows them. */
export type Cut = { from: number; to: number }
export type Range = [number, number]

export type PauseRule = {
  /** A silence longer than this, in seconds, is shortened. */
  maxPause: number
  /** To this many seconds. */
  keepPause: number
}

export const DEFAULT_PAUSES: PauseRule = { maxPause: 0.7, keepPause: 0.35 }

const clock = (seconds: number): string => {
  const s = Math.max(0, Math.floor(seconds))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const rest = String(s % 60).padStart(2, '0')
  return h ? `${h}:${String(m).padStart(2, '0')}:${rest}` : `${m}:${rest}`
}

/**
 * The words numbered, a page at a time, for the model to read: one line per
 * sentence (or every 16 words), each line starting with its time, each word
 * with its number. `from` is a time in seconds; `count` words at most.
 */
export function numberedView(transcript: Transcript, { from = 0, count = 300 } = {}): { text: string; first: number; last: number; more: boolean } {
  const words = transcript.words
  const first = words.findIndex(w => w.end > from)
  if (first < 0) return { text: '', first: words.length, last: words.length - 1, more: false }
  const last = Math.min(words.length - 1, first + count - 1)
  const lines: string[] = []
  let line: string[] = []
  let lineStart = words[first]!.start
  const ends = new Set(transcript.segments.map(s => Math.round(s.end * 100)))
  for (let i = first; i <= last; i++) {
    const word = words[i]!
    if (!line.length) lineStart = word.start
    line.push(`#${i}${word.text.startsWith(' ') ? ' ' : ''}${word.text.trim()}`)
    const next = words[i + 1]
    const sentenceEnds = ends.has(Math.round(word.end * 100)) || (next !== undefined && next.start - word.end >= 1)
    if (sentenceEnds || line.length >= 16 || i === last) {
      // (+1e-9: 4.31 − 1.56 is 2.7499… in floating point, and people say 2.8.)
      const gap = next && next.start - word.end >= DEFAULT_PAUSES.maxPause ? `   [${(next.start - word.end + 1e-9).toFixed(1)} s silence]` : ''
      lines.push(`${clock(lineStart)}  ${line.join(' ')}${gap}`)
      line = []
    }
  }
  return { text: lines.join('\n'), first, last, more: last < words.length - 1 }
}

/** Overlapping or touching ranges into one each, in order. */
export function mergeRanges(ranges: Range[]): Range[] {
  const sorted = ranges.filter(([a, b]) => b > a).sort((x, y) => x[0] - y[0])
  const out: Range[] = []
  for (const [a, b] of sorted) {
    const last = out[out.length - 1]
    if (last && a <= last[1]) last[1] = Math.max(last[1], b)
    else out.push([a, b])
  }
  return out
}

const round = (n: number) => Math.round(n * 1000) / 1000

/**
 * The seconds of the recording that stay. Removed: every cut's words (from the
 * first word's start to the last one's end), and of every silence longer than
 * maxPause (between the words that stay, and before the first and after the
 * last) all but keepPause. Judged by time alone: it works in any language.
 */
export function keptRanges(words: Word[], duration: number, cuts: Cut[], pauses: PauseRule = DEFAULT_PAUSES): Range[] {
  const removed: Range[] = []
  const gone = new Set<number>()
  for (const cut of cuts) {
    const from = Math.max(0, Math.min(cut.from, cut.to))
    const to = Math.min(words.length - 1, Math.max(cut.from, cut.to))
    if (from > to) continue
    for (let i = from; i <= to; i++) gone.add(i)
    removed.push([words[from]!.start, words[to]!.end])
  }
  const kept = words.filter((_, i) => !gone.has(i))
  const half = pauses.keepPause / 2
  if (kept.length) {
    const first = kept[0]!
    const last = kept[kept.length - 1]!
    if (first.start > pauses.maxPause) removed.push([0, first.start - half])
    if (duration - last.end > pauses.maxPause) removed.push([last.end + half, duration])
    for (let i = 1; i < kept.length; i++) {
      const a = kept[i - 1]!
      const b = kept[i]!
      if (b.start - a.end > pauses.maxPause) removed.push([a.end + half, b.start - half])
    }
  } else {
    removed.push([0, duration])
  }
  const gaps = mergeRanges(removed.map(([a, b]) => [Math.max(0, a), Math.min(duration, b)] as Range))
  const keeps: Range[] = []
  let at = 0
  for (const [a, b] of gaps) {
    if (a > at) keeps.push([at, a])
    at = Math.max(at, b)
  }
  if (at < duration) keeps.push([at, duration])
  // Slivers shorter than a video frame are noise, not content.
  return keeps.filter(([a, b]) => b - a >= 0.04).map(([a, b]) => [round(a), round(b)] as Range)
}

/** Where a moment of the recording lands in the edit; null when it was cut. */
export function editedTime(t: number, keeps: Range[]): number | null {
  let before = 0
  for (const [a, b] of keeps) {
    if (t < a) return null
    if (t <= b) return round(before + (t - a))
    before += b - a
  }
  return null
}

/** The words that stay, at their new times: the captions of the edit. */
export function retimedWords(words: Word[], keeps: Range[]): Word[] {
  const out: Word[] = []
  for (const word of words) {
    const middle = editedTime((word.start + word.end) / 2, keeps)
    if (middle === null) continue
    const start = editedTime(word.start, keeps) ?? middle
    const end = editedTime(word.end, keeps) ?? middle
    const { last, ...plain } = word
    out.push({ ...plain, start, end: Math.max(end, start), ...(last ? { last } : {}) })
  }
  return out
}

export const keptSeconds = (keeps: Range[]): number => round(keeps.reduce((sum, [a, b]) => sum + (b - a), 0))

/**
 * What an edit would keep, before anything is made (the Edit room shows it as
 * you strike words): the kept seconds, and what goes, said apart: the words cut
 * (their own seconds) and the silence shortened (the rest).
 */
export function editSummary(words: Word[], duration: number, cuts: Cut[], pauses: PauseRule = DEFAULT_PAUSES) {
  const keeps = keptRanges(words, duration, cuts, pauses)
  const bounds = cuts
    .map(c => [Math.max(0, Math.min(c.from, c.to)), Math.min(words.length - 1, Math.max(c.from, c.to))] as Range)
    .filter(([a, b]) => a <= b && words[a] !== undefined && words[b] !== undefined)
  const spans = mergeRanges(bounds.map(([a, b]) => [words[a]!.start, words[b]!.end] as Range))
  const cutWords = new Set(bounds.flatMap(([a, b]) => Array.from({ length: b - a + 1 }, (_, i) => a + i))).size
  const after = keptSeconds(keeps)
  const wordSeconds = keptSeconds(spans)
  return { keeps, before: round(duration), after, cutWords, wordSeconds, silenceSeconds: round(Math.max(0, duration - after - wordSeconds)) }
}

// ── ffmpeg ───────────────────────────────────────────────────────────────────

export type Streams = { video: boolean; audio: boolean; duration: number }

/** ffprobe's JSON (-show_streams -show_format) into what the cut needs. */
export function readStreams(json: unknown): Streams {
  const data = (json && typeof json === 'object' ? json : {}) as { streams?: { codec_type?: string; disposition?: { attached_pic?: number } }[]; format?: { duration?: string } }
  const streams = Array.isArray(data.streams) ? data.streams : []
  return {
    // A cover picture inside a music file is not video.
    video: streams.some(s => s.codec_type === 'video' && !s.disposition?.attached_pic),
    audio: streams.some(s => s.codec_type === 'audio'),
    duration: Number(data.format?.duration) || 0,
  }
}

/**
 * ffmpeg's arguments for the cut: one pass, the kept seconds selected by time,
 * the timestamps made continuous again, re-encoded (H.264 and AAC; audio alone
 * stays audio). Captions, when given, are burned in after the cut, so they
 * follow the new times; their file is named relative to ffmpeg's folder, which
 * keeps a Windows drive letter out of the filter.
 */
/** The shapes a clip can take, by what it is for, never by a platform (the user, 2026-11-19). */
export const SHAPES = { tall: [1080, 1920], portrait: [1080, 1350], square: [1080, 1080], wide: [1920, 1080] } as const
export type Shape = keyof typeof SHAPES

/**
 * Captions for a small screen: bigger, bolder, higher up (with shorter lines,
 * renderKept). libass sizes these against a 288-line canvas, scaled to the video.
 */
const SHAPED_CAPTIONS = "force_style='Fontsize=13,Bold=1,Outline=2,Shadow=0,MarginV=38'"

/**
 * Clean the sound, gently, after the cut: the low rumble off (80 Hz), steady
 * background noise down (FFT denoise), and the loudness evened to the level
 * talk is usually heard at. All ffmpeg, on this computer, free.
 */
const CLEAN_SOUND = 'highpass=f=80,afftdn=nf=-25,loudnorm=I=-16:TP=-1.5:LRA=11'

export function cutArgs({ input, output, keeps, streams, burn, shape, clean }: { input: string; output: string; keeps: Range[]; streams: Streams; burn?: string; shape?: Shape; clean?: boolean }): string[] {
  // Inside the quotes, ffmpeg takes the commas as they are.
  const keep = keeps.map(([a, b]) => `between(t,${a.toFixed(3)},${b.toFixed(3)})`).join('+')
  const args = ['-hide_banner', '-loglevel', 'error', '-y', '-i', input]
  if (streams.video) {
    // A shape fills its frame: scaled until it covers, then the middle kept (following the subject comes later).
    const [w, h] = shape ? SHAPES[shape] : [0, 0]
    const frame = shape ? `,scale=${w}:${h}:force_original_aspect_ratio=increase,crop=${w}:${h},setsar=1` : ''
    const captions = burn ? `,subtitles=${burn}${shape && shape !== 'wide' ? `:${SHAPED_CAPTIONS}` : ''}` : ''
    args.push('-vf', `select='${keep}',setpts=N/FRAME_RATE/TB${frame}${captions}`, '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p')
  }
  if (streams.audio) args.push('-af', `aselect='${keep}',asetpts=N/SR/TB${clean ? `,${CLEAN_SOUND}` : ''}`, '-c:a', 'aac', '-b:a', '160k')
  if (!streams.video) args.push('-vn')
  args.push('-movflags', '+faststart', output)
  return args
}

export type EditIO = {
  exec: (command: string, args: string[], options?: { cwd?: string; timeoutMs?: number }) => Promise<{ code: number; stdout: string; stderr: string }>
  ffmpeg: () => string
}

/** ffprobe beside the ffmpeg in use (the same folder, or PATH). */
export function ffprobeFor(ffmpeg: string): string {
  const name = basename(ffmpeg)
  if (!/ffmpeg/i.test(name)) return 'ffprobe'
  return ffmpeg === name ? name.replace(/ffmpeg/i, 'ffprobe') : join(dirname(ffmpeg), name.replace(/ffmpeg/i, 'ffprobe'))
}

function realEditIO(): EditIO {
  return {
    exec: (command, args, options = {}) =>
      new Promise((done, fail) => {
        const child = spawn(command, args, { windowsHide: true, ...(options.cwd ? { cwd: options.cwd } : {}) })
        let stdout = ''
        let stderr = ''
        child.stdout.setEncoding('utf8').on('data', c => (stdout += c))
        child.stderr.setEncoding('utf8').on('data', c => (stderr += c))
        const timer = options.timeoutMs ? setTimeout(() => child.kill(), options.timeoutMs) : undefined
        child.on('error', fail)
        child.on('close', code => {
          if (timer) clearTimeout(timer)
          done({ code: code ?? 1, stdout, stderr })
        })
      }),
    ffmpeg: () => process.env.GOLAAM_FFMPEG_PATH || 'ffmpeg',
  }
}

export class EditError extends Error {}

let ffmpegFound: boolean | undefined
/** An ffmpeg that runs (GOLAAM_FFMPEG_PATH, else PATH): editing needs one. Asked once. */
export function hasFfmpeg(): boolean {
  if (ffmpegFound !== undefined) return ffmpegFound
  const probe = spawnSync(process.env.GOLAAM_FFMPEG_PATH || 'ffmpeg', ['-hide_banner', '-version'], { windowsHide: true })
  return (ffmpegFound = probe.status === 0)
}

/** The next free "name (edit N)" (or "name (clip N)") in the folder. */
export function nextEditName(folder: string, stem: string, exists: (path: string) => boolean = existsSync, kind: 'edit' | 'clip' = 'edit'): string {
  for (let n = 1; ; n++) {
    const name = `${stem} (${kind} ${n})`
    if (!exists(join(folder, `${name}.edit.json`))) return name
  }
}

export type Edited = {
  file: string
  captions: string
  editList: string
  before: number
  after: number
  cutWords: number
  shortenedPauses: number
  notes: string[]
}

/** Cut a recording by its words, end to end: a new file, its captions, its edit list. */
export async function cutByWords(
  { file, transcript, cuts, pauses = DEFAULT_PAUSES, captions = 'file', folder, clean = false }: { file: string; transcript: Transcript; cuts: Cut[]; pauses?: PauseRule; captions?: 'file' | 'burn' | 'none'; folder: string; clean?: boolean },
  io: EditIO = realEditIO(),
): Promise<Edited> {
  const input = resolve(file)
  if (!existsSync(input)) throw new EditError(`There is no file at ${input}.`)
  const probe = await io.exec(ffprobeFor(io.ffmpeg()), ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', input])
  if (probe.code !== 0) throw new EditError(`Could not read ${basename(input)}: ${probe.stderr.trim().slice(-300)}`)
  const streams = readStreams(JSON.parse(probe.stdout))
  const duration = streams.duration || transcript.duration
  for (const cut of cuts) {
    if (!Number.isInteger(cut.from) || !Number.isInteger(cut.to) || cut.from < 0 || cut.to >= transcript.words.length) {
      throw new EditError(`A cut names words #${cut.from} to #${cut.to}, but this recording has words #0 to #${transcript.words.length - 1}.`)
    }
  }
  const keeps = keptRanges(transcript.words, duration, cuts, pauses)
  if (!keeps.length) throw new EditError('That would cut the whole recording.')
  await mkdir(folder, { recursive: true })
  const name = nextEditName(folder, basename(input, extname(input)))
  const made = await renderKept({ input, streams, keeps, transcript, folder, name, captions, clean }, io)
  const editList = join(folder, `${name}.edit.json`)
  const cutWords = new Set(cuts.flatMap(c => Array.from({ length: Math.abs(c.to - c.from) + 1 }, (_, i) => Math.min(c.from, c.to) + i))).size
  const kept = transcript.words.filter((_, i) => !cuts.some(c => i >= Math.min(c.from, c.to) && i <= Math.max(c.from, c.to)))
  const shortenedPauses = kept.slice(1).filter((w, i) => w.start - kept[i]!.end > pauses.maxPause).length
  await writeFile(editList, JSON.stringify({ version: 1, source: input, made: made.file, cuts, pauses, captions: made.burned ? 'burned' : captions === 'none' ? 'none' : 'file', ...(clean && streams.audio ? { sound: 'cleaned' } : {}), keeps, before: duration, after: keptSeconds(keeps) }, null, 1), 'utf8')
  return { file: made.file, captions: made.captions, editList, before: round(duration), after: keptSeconds(keeps), cutWords, shortenedPauses, notes: made.notes }
}

/**
 * One kept version of a recording, made: its captions (the words moved to the
 * new times, sentence ends marked first), then ffmpeg. Burning captions falls
 * back to a file beside it when this ffmpeg cannot (no libass).
 */
async function renderKept(
  { input, streams, keeps, transcript, folder, name, captions, shape, clean }: { input: string; streams: Streams; keeps: Range[]; transcript: Transcript; folder: string; name: string; captions: 'file' | 'burn' | 'none'; shape?: Shape; clean?: boolean },
  io: EditIO,
): Promise<{ file: string; captions: string; burned: boolean; notes: string[] }> {
  const output = join(folder, `${name}${streams.video ? '.mp4' : '.m4a'}`)
  const captionsFile = join(folder, `${name}.srt`)
  const words = retimedWords(markSentenceEnds(transcript.words, transcript.segments), keeps)
  // A small screen wants short lines that change often.
  const small = shape !== undefined && shape !== 'wide'
  await writeFile(captionsFile, toSrt(cuesOf(words, small ? { maxChars: 26, maxSeconds: 3 } : {})), 'utf8')
  const notes: string[] = []
  let burn = captions === 'burn' && streams.video ? basename(captionsFile) : undefined
  if (captions === 'burn' && !streams.video) notes.push('It has no picture, so the captions are a file beside it.')
  let ran = await io.exec(io.ffmpeg(), cutArgs({ input, output, keeps, streams, burn, shape, clean }), { cwd: folder, timeoutMs: 6 * 60 * 60_000 })
  if (ran.code !== 0 && burn) {
    // An ffmpeg built without libass cannot burn captions: cut without, and say so.
    notes.push('This ffmpeg cannot burn captions in, so they are a file beside the video.')
    burn = undefined
    ran = await io.exec(io.ffmpeg(), cutArgs({ input, output, keeps, streams, shape, clean }), { cwd: folder, timeoutMs: 6 * 60 * 60_000 })
  }
  if (ran.code !== 0) throw new EditError(`ffmpeg could not make it: ${ran.stderr.trim().slice(-400) || `exit ${ran.code}`}`)
  return { file: output, captions: captionsFile, burned: Boolean(burn), notes }
}

/** A stretch of words to make into a clip: from and to (both included), with small cuts inside it. */
export type Clip = { from: number; to: number; cuts?: Cut[]; title?: string; why?: string }

/**
 * The seconds a clip keeps: the words from..to, nothing before or after, its
 * own cuts removed, long silences shortened, all by the same rule as an edit.
 */
export function clipRanges(words: Word[], duration: number, clip: Clip, pauses: PauseRule = DEFAULT_PAUSES): Range[] {
  const last = words.length - 1
  const from = Math.max(0, Math.min(clip.from, clip.to))
  const to = Math.min(last, Math.max(clip.from, clip.to))
  const outside: Cut[] = [...(from > 0 ? [{ from: 0, to: from - 1 }] : []), ...(to < last ? [{ from: to + 1, to: last }] : [])]
  const inside = (clip.cuts ?? []).filter(c => Math.min(c.from, c.to) >= from && Math.max(c.from, c.to) <= to)
  const keeps = keptRanges(words, duration, [...outside, ...inside], pauses)
  // A clip starts a breath before its first word and ends a breath after its last.
  const begin = Math.max(0, words[from]!.start - pauses.keepPause / 2)
  const end = words[to]!.end + pauses.keepPause
  return keeps
    .map(([a, b]) => [Math.max(a, begin), Math.min(b, end)] as Range)
    .filter(([a, b]) => b - a >= 0.04)
    .map(([a, b]) => [round(a), round(b)] as Range)
}

export type MadeClip = { file: string; captions: string; seconds: number; title?: string; notes: string[] }

/** Clips of a recording, each in a shape, each a new file beside its captions; the original untouched. */
export async function makeClips(
  { file, transcript, clips, shape = 'tall', captions = 'burn', pauses = DEFAULT_PAUSES, folder, clean = false }: { file: string; transcript: Transcript; clips: Clip[]; shape?: Shape; captions?: 'file' | 'burn' | 'none'; pauses?: PauseRule; folder: string; clean?: boolean },
  io: EditIO = realEditIO(),
): Promise<MadeClip[]> {
  const input = resolve(file)
  if (!existsSync(input)) throw new EditError(`There is no file at ${input}.`)
  if (!clips.length) throw new EditError('Say which moments to make into clips: from and to, as word numbers.')
  for (const clip of clips) {
    if (!Number.isInteger(clip.from) || !Number.isInteger(clip.to) || Math.min(clip.from, clip.to) < 0 || Math.max(clip.from, clip.to) >= transcript.words.length) {
      throw new EditError(`A clip names words #${clip.from} to #${clip.to}, but this recording has words #0 to #${transcript.words.length - 1}.`)
    }
  }
  const probe = await io.exec(ffprobeFor(io.ffmpeg()), ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', input])
  if (probe.code !== 0) throw new EditError(`Could not read ${basename(input)}: ${probe.stderr.trim().slice(-300)}`)
  const streams = readStreams(JSON.parse(probe.stdout))
  const duration = streams.duration || transcript.duration
  await mkdir(folder, { recursive: true })
  const stem = basename(input, extname(input))
  const made: MadeClip[] = []
  for (const clip of clips) {
    const keeps = clipRanges(transcript.words, duration, clip, pauses)
    const name = nextEditName(folder, stem, existsSync, 'clip')
    const out = await renderKept({ input, streams, keeps, transcript, folder, name, captions, shape: streams.video ? shape : undefined, clean }, io)
    await writeFile(join(folder, `${name}.edit.json`), JSON.stringify({ version: 1, source: input, made: out.file, clip, shape, pauses, captions: out.burned ? 'burned' : captions === 'none' ? 'none' : 'file', ...(clean && streams.audio ? { sound: 'cleaned' } : {}), keeps, after: keptSeconds(keeps) }, null, 1), 'utf8')
    made.push({ file: out.file, captions: out.captions, seconds: keptSeconds(keeps), ...(clip.title ? { title: clip.title } : {}), notes: out.notes })
  }
  return made
}

/** A transcript saved by Listen (name.words.json). */
export async function readTranscript(path: string): Promise<Transcript> {
  const data = JSON.parse(await readFile(path, 'utf8')) as Transcript
  if (!data || !Array.isArray(data.words)) throw new EditError(`${basename(path)} is not a transcript Golaam saved.`)
  return data
}

export const __testing = {
  realEditIO,
  setFfmpeg(found: boolean | undefined): void {
    ffmpegFound = found
  },
}
