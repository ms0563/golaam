import { afterEach, describe, expect, test } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Transcript, Word } from './listenEngines.ts'
import { clipRanges, cutArgs, cutByWords, editSummary, editedTime, ffprobeFor, keptRanges, keptSeconds, makeClips, mergeRanges, nextEditName, numberedView, readStreams, retimedWords, type EditIO } from './wordEdit.ts'

// The live recording's words (Whisper on this computer, 2026-11-19), with its 2.75 s silence after "footage."
const said: [string, number, number][] = [
  [' So', 0, 0.24], [' um', 0.24, 0.46], [' Golaam', 0.46, 0.74], [' listens', 0.74, 1.02], [' to', 1.02, 1.18], [' your', 1.18, 1.36], [' footage.', 1.36, 1.56],
  [' Every', 4.31, 4.79], [' word', 4.79, 5.01], [' gets', 5.01, 5.25], [' its', 5.25, 5.45], [' own', 5.45, 5.67], [' time.', 5.67, 5.99],
]
const words: Word[] = said.map(([text, start, end]) => ({ text, start, end }))
const transcript: Transcript = { version: 1, file: 'clip.mp4', engine: 'local', model: 'base', duration: 7, words, segments: [{ text: 'So um Golaam listens to your footage.', start: 0, end: 1.56 }, { text: 'Every word gets its own time.', start: 4.31, end: 5.99 }] }

describe('the words, numbered, for the model to read', () => {
  test('one line a sentence, its time first, every word with its number, long silences said', () => {
    const page = numberedView(transcript)
    expect(page.text.split('\n')).toEqual([
      '0:00  #0 So #1 um #2 Golaam #3 listens #4 to #5 your #6 footage.   [2.8 s silence]',
      '0:04  #7 Every #8 word #9 gets #10 its #11 own #12 time.',
    ])
    expect(page).toMatchObject({ first: 0, last: 12, more: false })
  })

  test('a page at a time: from a moment, so many words, and whether more follows', () => {
    expect(numberedView(transcript, { from: 4, count: 3 })).toMatchObject({ first: 7, last: 9, more: true, text: '0:04  #7 Every #8 word #9 gets' })
    expect(numberedView(transcript, { from: 99 }).text).toBe('')
  })
})

describe('the seconds that stay', () => {
  test('a cut word goes; a silence longer than the limit keeps only a natural pause; the tail too', () => {
    const keeps = keptRanges(words, 7, [{ from: 1, to: 1 }])
    // "um" (0.24–0.46) gone; 1.56 → 4.31 shortened to 0.35 s; 5.99 → 7 shortened too.
    expect(keeps).toEqual([[0, 0.24], [0.46, 1.735], [4.135, 6.165]])
    expect(keptSeconds(keeps)).toBe(3.545)
  })

  test('judged by time alone: nothing cut and no long silence keeps everything', () => {
    const tight = words.slice(0, 7)
    expect(keptRanges(tight, 1.6, [])).toEqual([[0, 1.6]])
  })

  test('a cut written backwards, or past the ends, is read sensibly; cutting everything leaves nothing', () => {
    expect(keptRanges(words, 7, [{ from: 2, to: 1 }])).toEqual(keptRanges(words, 7, [{ from: 1, to: 2 }]))
    expect(keptRanges(words, 7, [{ from: 0, to: 12 }])).toEqual([])
  })

  test('ranges that touch become one', () => {
    expect(mergeRanges([[3, 4], [0, 1], [1, 2]])).toEqual([[0, 2], [3, 4]])
  })
})

describe('captions follow the cut', () => {
  test('a moment maps to its new time; a moment that was cut has none', () => {
    const keeps = keptRanges(words, 7, [{ from: 1, to: 1 }])
    expect(editedTime(0.1, keeps)).toBe(0.1)
    expect(editedTime(0.3, keeps)).toBeNull()
    expect(editedTime(4.31, keeps)).toBe(1.69)
    const moved = retimedWords(words, keeps)
    expect(moved.map(w => w.text).join('')).toBe(' So Golaam listens to your footage. Every word gets its own time.')
    expect(moved[1]).toEqual({ text: ' Golaam', start: 0.24, end: 0.52 })
  })
})

describe('ffmpeg', () => {
  test('one pass: the kept seconds selected, the clock made continuous, captions burned after the cut', () => {
    const args = cutArgs({ input: 'in.mp4', output: 'out.mp4', keeps: [[0, 0.24], [0.46, 1.735]], streams: { video: true, audio: true, duration: 7 }, burn: 'clip (edit 1).srt' })
    expect(args[args.indexOf('-vf') + 1]).toBe("select='between(t,0.000,0.240)+between(t,0.460,1.735)',setpts=N/FRAME_RATE/TB,subtitles=clip (edit 1).srt")
    expect(args[args.indexOf('-af') + 1]).toBe("aselect='between(t,0.000,0.240)+between(t,0.460,1.735)',asetpts=N/SR/TB")
    expect(args.at(-1)).toBe('out.mp4')
  })

  test('sound alone stays sound; a cover picture in a music file is not video', () => {
    const streams = readStreams({ streams: [{ codec_type: 'audio' }, { codec_type: 'video', disposition: { attached_pic: 1 } }], format: { duration: '61.2' } })
    expect(streams).toEqual({ video: false, audio: true, duration: 61.2 })
    const args = cutArgs({ input: 'a.mp3', output: 'a.m4a', keeps: [[0, 1]], streams })
    expect(args).not.toContain('-vf')
    expect(args).toContain('-vn')
  })

  test('ffprobe is found beside the ffmpeg in use', () => {
    expect(ffprobeFor('ffmpeg')).toBe('ffprobe')
    expect(ffprobeFor(join('C:', 'tools', 'ffmpeg.exe'))).toBe(join('C:', 'tools', 'ffprobe.exe'))
  })

  test('each edit is a new version: the next free number', () => {
    const taken = new Set([join('F', 'clip (edit 1).edit.json'), join('F', 'clip (edit 2).edit.json')])
    expect(nextEditName('F', 'clip', p => taken.has(p))).toBe('clip (edit 3)')
  })
})

describe('a whole edit', () => {
  let dir: string
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  function fakeIO(fail?: (args: string[]) => boolean): EditIO & { calls: { args: string[]; cwd?: string }[] } {
    const calls: { args: string[]; cwd?: string }[] = []
    return {
      calls,
      ffmpeg: () => 'ffmpeg',
      exec: async (command, args, options = {}) => {
        calls.push({ args: [command, ...args], cwd: options.cwd })
        if (command === 'ffprobe') return { code: 0, stdout: JSON.stringify({ streams: [{ codec_type: 'video' }, { codec_type: 'audio' }], format: { duration: '7.0' } }), stderr: '' }
        if (fail?.(args)) return { code: 1, stdout: '', stderr: 'No such filter: subtitles' }
        writeFileSync(args.at(-1)!, 'video')
        return { code: 0, stdout: '', stderr: '' }
      },
    }
  }

  test('a new file, its captions and its edit list; the original untouched', async () => {
    dir = mkdtempSync(join(tmpdir(), 'golaam-edit-test-'))
    const film = join(dir, 'clip.mp4')
    writeFileSync(film, 'original')
    const io = fakeIO()
    const done = await cutByWords({ file: film, transcript, cuts: [{ from: 1, to: 1 }], captions: 'burn', folder: join(dir, 'edits') }, io)
    expect(done).toMatchObject({ before: 7, after: 3.545, cutWords: 1, shortenedPauses: 1, notes: [] })
    expect(done.file).toBe(join(dir, 'edits', 'clip (edit 1).mp4'))
    expect(readFileSync(film, 'utf8')).toBe('original')
    // A caption ends where a sentence did, even with the silence between them shortened.
    expect(readFileSync(done.captions, 'utf8')).toContain('So Golaam listens to your footage.\n\n2\n')
    expect(JSON.parse(readFileSync(done.editList, 'utf8'))).toMatchObject({ cuts: [{ from: 1, to: 1 }], captions: 'burned', after: 3.545 })
    // Captions burned by a name relative to ffmpeg's folder: no drive letter in the filter.
    expect(io.calls[1]!.cwd).toBe(join(dir, 'edits'))
    const again = await cutByWords({ file: film, transcript, cuts: [], folder: join(dir, 'edits') }, io)
    expect(again.file).toBe(join(dir, 'edits', 'clip (edit 2).mp4'))
  })

  test('an ffmpeg that cannot burn captions still cuts, and says the captions are a file', async () => {
    dir = mkdtempSync(join(tmpdir(), 'golaam-edit-test-'))
    const film = join(dir, 'clip.mp4')
    writeFileSync(film, 'original')
    const done = await cutByWords({ file: film, transcript, cuts: [], captions: 'burn', folder: dir }, fakeIO(args => args.some(a => a.includes('subtitles='))))
    expect(done.notes).toEqual(['This ffmpeg cannot burn captions in, so they are a file beside the video.'])
  })

  test('word numbers that do not exist are refused before anything is made', async () => {
    dir = mkdtempSync(join(tmpdir(), 'golaam-edit-test-'))
    const film = join(dir, 'clip.mp4')
    writeFileSync(film, 'original')
    await expect(cutByWords({ file: film, transcript, cuts: [{ from: 3, to: 40 }], folder: dir }, fakeIO())).rejects.toThrow('words #0 to #12')
  })
})

// Studio's Edit room, slice 3: clips, by shape.
describe('a clip: one stretch of words, in a shape', () => {
  test('only its words are kept, starting and ending with a breath', () => {
    // #2..#6: "Golaam listens to your footage."
    expect(clipRanges(words, 7, { from: 2, to: 6 })).toEqual([[0.46, 1.735]])
  })

  test('small cuts inside a clip work as in an edit; cuts outside it are ignored', () => {
    expect(clipRanges(words, 7, { from: 2, to: 6, cuts: [{ from: 3, to: 3 }, { from: 9, to: 9 }] })).toEqual([[0.46, 0.74], [1.02, 1.735]])
  })

  test('a tall frame is filled (scaled to cover, the middle kept); its captions are bigger and higher', () => {
    const args = cutArgs({ input: 'in.mp4', output: 'out.mp4', keeps: [[0.46, 1.735]], streams: { video: true, audio: true, duration: 7 }, burn: 'clip (clip 1).srt', shape: 'tall' })
    const vf = args[args.indexOf('-vf') + 1]!
    expect(vf).toContain('scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,setsar=1')
    expect(vf).toContain("subtitles=clip (clip 1).srt:force_style='Fontsize=13,Bold=1,Outline=2,Shadow=0,MarginV=38'")
    // Wide stays the old look; no shape changes nothing.
    expect(cutArgs({ input: 'a', output: 'b', keeps: [[0, 1]], streams: { video: true, audio: true, duration: 1 }, burn: 'x.srt', shape: 'wide' })[5 + 1 + 1]).toContain('subtitles=x.srt')
  })
})

describe('making clips', () => {
  let dir: string
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  test('each clip is a new numbered file with short caption lines; the original untouched', async () => {
    dir = mkdtempSync(join(tmpdir(), 'golaam-clips-test-'))
    const film = join(dir, 'clip.mp4')
    writeFileSync(film, 'original')
    const calls: string[][] = []
    const io: EditIO = {
      ffmpeg: () => 'ffmpeg',
      exec: async (command, args) => {
        calls.push([command, ...args])
        if (command === 'ffprobe') return { code: 0, stdout: JSON.stringify({ streams: [{ codec_type: 'video' }, { codec_type: 'audio' }], format: { duration: '7' } }), stderr: '' }
        writeFileSync(args.at(-1)!, 'clip')
        return { code: 0, stdout: '', stderr: '' }
      },
    }
    const made = await makeClips({ file: film, transcript, clips: [{ from: 2, to: 6, title: 'What Golaam does' }, { from: 7, to: 12 }], folder: join(dir, 'clips') }, io)
    expect(made.map(m => m.file)).toEqual([join(dir, 'clips', 'clip (clip 1).mp4'), join(dir, 'clips', 'clip (clip 2).mp4')])
    expect(made[0]).toMatchObject({ seconds: 1.275, title: 'What Golaam does', notes: [] })
    const lines = readFileSync(made[1]!.captions, 'utf8').split('\n').filter(l => /[a-z]/i.test(l))
    expect(lines.every(l => l.length <= 26)).toBe(true)
    expect(readFileSync(film, 'utf8')).toBe('original')
    expect(calls.filter(c => c[0] === 'ffmpeg').every(c => c[c.indexOf('-vf') + 1]!.includes('crop=1080:1920'))).toBe(true)
  })

  test('word numbers that do not exist, or no clips at all, are refused before anything is made', async () => {
    dir = mkdtempSync(join(tmpdir(), 'golaam-clips-test-'))
    const film = join(dir, 'clip.mp4')
    writeFileSync(film, 'original')
    const io: EditIO = { ffmpeg: () => 'ffmpeg', exec: async () => ({ code: 0, stdout: '{}', stderr: '' }) }
    await expect(makeClips({ file: film, transcript, clips: [{ from: 5, to: 50 }], folder: dir }, io)).rejects.toThrow('words #0 to #12')
    await expect(makeClips({ file: film, transcript, clips: [], folder: dir }, io)).rejects.toThrow('Say which moments')
  })
})

// Slice 4d, the Edit room: what an edit would keep (shown before it is made),
// cleaning the sound, and why Golaam picked a short.
describe('the Edit room: before anything is made', () => {
  test('what an edit keeps, said in numbers: words cut and silence cut, separately', () => {
    const plan = editSummary(words, 7, [{ from: 1, to: 1 }])
    expect(plan.keeps).toEqual([[0, 0.24], [0.46, 1.735], [4.135, 6.165]])
    expect(plan).toMatchObject({ before: 7, after: 3.545, cutWords: 1, wordSeconds: 0.22 })
    // 7 - 3.545 = 3.455 s gone: 0.22 s of "um", the rest silence.
    expect(plan.silenceSeconds).toBe(3.235)
    expect(editSummary(words, 7, []).cutWords).toBe(0)
  })
})

describe('cleaning the sound (free, on this computer)', () => {
  test('a gentle chain after the cut: low rumble off, steady noise down, loudness evened', () => {
    const args = cutArgs({ input: 'in.mp4', output: 'out.mp4', keeps: [[0, 1]], streams: { video: true, audio: true, duration: 7 }, clean: true })
    expect(args[args.indexOf('-af') + 1]).toBe("aselect='between(t,0.000,1.000)',asetpts=N/SR/TB,highpass=f=80,afftdn=nf=-25,loudnorm=I=-16:TP=-1.5:LRA=11")
    // Not asked: the sound as it was.
    expect(cutArgs({ input: 'a', output: 'b', keeps: [[0, 1]], streams: { video: false, audio: true, duration: 1 } }).join(' ')).not.toContain('afftdn')
  })

  test('an edit made with clean sound says so in its edit list; a clip keeps why Golaam picked it', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'golaam-clean-test-'))
    try {
      const film = join(dir, 'clip.mp4')
      writeFileSync(film, 'original')
      const calls: string[][] = []
      const io: EditIO = {
        ffmpeg: () => 'ffmpeg',
        exec: async (command, args) => {
          calls.push([command, ...args])
          if (command === 'ffprobe') return { code: 0, stdout: JSON.stringify({ streams: [{ codec_type: 'video' }, { codec_type: 'audio' }], format: { duration: '7' } }), stderr: '' }
          writeFileSync(args.at(-1)!, 'made')
          return { code: 0, stdout: '', stderr: '' }
        },
      }
      const done = await cutByWords({ file: film, transcript, cuts: [], folder: join(dir, 'edits'), clean: true }, io)
      expect(JSON.parse(readFileSync(done.editList, 'utf8'))).toMatchObject({ sound: 'cleaned' })
      expect(calls.at(-1)!.join(' ')).toContain('afftdn')
      await makeClips({ file: film, transcript, clips: [{ from: 2, to: 6, title: 'What Golaam does', why: 'says the whole idea in one breath' }], folder: join(dir, 'clips') }, io)
      expect(JSON.parse(readFileSync(join(dir, 'clips', 'clip (clip 1).edit.json'), 'utf8')).clip).toMatchObject({ why: 'says the whole idea in one breath' })
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
