import { afterEach, describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  __testing, cuesOf, endsSentence, joinHeard, markSentenceEnds, LISTEN_ENGINES, listenEngine, listenTo, parsePieceList, readHeard, resolveListenEngine, respace,
  saveTranscript, toSrt, toVtt, type ListenIO, type Ran, type Word,
} from './listenEngines.ts'

const w = (text: string, start: number, end: number): Word => ({ text, start, end })
const engine = (id: string) => listenEngine(id)!

afterEach(() => {
  __testing.setKeyReader()
  __testing.setSystemPython(undefined)
})

describe('what an engine heard, read into one shape', () => {
  test("Cloudflare's and this computer's shape: words inside sentences, each piece's start added", () => {
    const heard = readHeard({
      transcription_info: { language: 'en', duration: 4.2 },
      segments: [{ start: 0, end: 2, text: ' So this is it.', words: [{ word: ' So', start: 0, end: 0.3 }, { word: ' this', start: 0.3, end: 0.6 }, { word: ' is', start: 0.6, end: 0.8 }, { word: ' it.', start: 0.8, end: 1.2 }] }],
    }, 600)
    expect(heard.language).toBe('en')
    expect(heard.words.map(x => x.text).join('')).toBe(' So this is it.')
    expect(heard.words[0]).toEqual({ text: ' So', start: 600, end: 600.3 })
    expect(heard.segments).toEqual([{ text: 'So this is it.', start: 600, end: 602 }])
  })

  test("Groq's shape: words beside the sentences, without spaces; the sentence gives each its space", () => {
    const heard = readHeard({
      language: 'english',
      duration: 5,
      segments: [{ start: 0, end: 2, text: ' Hello there.' }, { start: 2, end: 4, text: ' Next one.' }],
      words: [{ word: 'Hello', start: 0, end: 0.5 }, { word: 'there.', start: 0.5, end: 1 }, { word: 'Next', start: 2, end: 2.4 }, { word: 'one.', start: 2.4, end: 3 }],
    })
    expect(heard.words.map(x => x.text)).toEqual([' Hello', ' there.', ' Next', ' one.'])
    expect(cuesOf(heard.words, { pause: 5 }).map(c => c.text)).toEqual(['Hello there.', 'Next one.'])
  })

  test('a language written without spaces gets none: spacing comes from the sentence, never a rule about languages', () => {
    expect(respace([w('こんにちは', 0, 1), w('世界', 1, 2)], 'こんにちは世界').map(x => x.text).join('')).toBe('こんにちは世界')
    expect(respace([w('Bonjour', 0, 1), w('le', 1, 1.2), w('monde', 1.2, 2)], ' Bonjour le monde').map(x => x.text).join('')).toBe(' Bonjour le monde')
  })

  test('junk is dropped, never crashed on; pieces join in time order', () => {
    expect(readHeard('nonsense')).toEqual({ words: [], segments: [] })
    expect(readHeard({ segments: [{ start: 'x', end: 1, text: 'a' }] }).segments).toEqual([])
    const joined = joinHeard([{ language: 'de', words: [w(' b', 5, 6)], segments: [] }, { words: [w(' a', 1, 2)], segments: [] }])
    expect(joined.words.map(x => x.text)).toEqual([' a', ' b'])
    expect(joined.language).toBe('de')
  })
})

describe('captions from the words', () => {
  const words = [w(' One', 0, 0.4), w(' two', 0.4, 0.8), w(' three.', 0.8, 1.2), w(' Four', 2.5, 2.9), w(' five', 2.9, 3.3)]

  test('a new caption after a pause, past the length, or past the time', () => {
    expect(cuesOf(words).map(c => c.text)).toEqual(['One two three.', 'Four five'])
    expect(cuesOf(words, { maxChars: 8, pause: 9 }).map(c => c.text)).toEqual(['One two', 'three.', 'Four', 'five'])
    expect(cuesOf(words, { maxSeconds: 1, pause: 9 }).map(c => c.text)).toEqual(['One two', 'three.', 'Four five'])
  })

  test('a caption ends where a sentence ended, even without a pause', () => {
    const close = [w(' Done.', 0, 0.5), w(' Next', 0.6, 1), w(' one.', 1, 1.4)]
    expect(cuesOf(markSentenceEnds(close, [{ text: 'Done.', start: 0, end: 0.5 }, { text: 'Next one.', start: 0.6, end: 1.4 }])).map(c => c.text)).toEqual(['Done.', 'Next one.'])
    // Live: Whisper here ended the sentence after its last word (0.5 → 0.58); still one caption each.
    expect(cuesOf(markSentenceEnds(close, [{ text: 'Done.', start: 0, end: 0.58 }, { text: 'Next one.', start: 0.6, end: 1.5 }])).map(c => c.text)).toEqual(['Done.', 'Next one.'])
  })

  test('and where its punctuation ends a sentence, in any script, even inside one segment', () => {
    // Live: two sentences heard as ONE segment; the full stop is the signal.
    expect(cuesOf([w(' Footage.', 0, 0.5), w(' Every', 0.6, 1), w(' word.', 1, 1.4)]).map(c => c.text)).toEqual(['Footage.', 'Every word.'])
    expect(cuesOf([w('今日は', 0, 0.5), w('晴れ。', 0.5, 1), w('明日', 1.1, 1.5)]).map(c => c.text)).toEqual(['今日は晴れ。', '明日'])
    expect(endsSentence(' আমি।')).toBe(true)
    expect(endsSentence(' "Really?"')).toBe(true)
    expect(endsSentence(' time,')).toBe(false)
  })

  test('SRT and WebVTT, with the times each format wants', () => {
    const cues = cuesOf(words)
    expect(toSrt(cues)).toBe('1\n00:00:00,000 --> 00:00:01,200\nOne two three.\n\n2\n00:00:02,500 --> 00:00:03,300\nFour five\n')
    expect(toVtt(cues).startsWith('WEBVTT\n\n00:00:00.000 --> 00:00:01.200\nOne two three.\n')).toBe(true)
  })
})

describe('which engine hears it', () => {
  const ready = (ids: string[]) => (e: { id: string }) => ids.includes(e.id)

  test('Auto: Whisper here when installed, then a free service with its key, then Whisper set up here', () => {
    expect(resolveListenEngine({}, { engine: 'auto' }, ready(['local', 'cloudflare']), () => null)).toMatchObject({ engine: { id: 'local' }, model: 'base', how: 'auto' })
    expect(resolveListenEngine({}, { engine: 'auto' }, ready(['groq']), () => null)).toMatchObject({ engine: { id: 'groq' } })
    expect(resolveListenEngine({}, { engine: 'auto' }, ready([]), () => ['python'])).toMatchObject({ engine: { id: 'local' } })
    expect(resolveListenEngine({}, { engine: 'auto' }, ready([]), () => null)).toEqual({ error: expect.stringContaining('Nothing can listen yet') })
  })

  test('asked for, by name: one that is not connected says what it needs; an unknown one lists them', () => {
    expect(resolveListenEngine({ engine: 'groq' }, { engine: 'auto' }, ready([]), () => null)).toEqual({ error: expect.stringContaining('GROQ_API_KEY') })
    expect(resolveListenEngine({ engine: 'whisper' }, { engine: 'auto' }, ready([]), () => ['python'])).toMatchObject({ engine: { id: 'local' }, how: 'asked' })
    expect(resolveListenEngine({ engine: 'nope' }, { engine: 'auto' }, ready([]), () => null)).toEqual({ error: expect.stringContaining('local (Whisper, on this computer)') })
  })

  test('the saved choice beats Auto when it can work', () => {
    expect(resolveListenEngine({}, { engine: 'groq', model: 'whisper-large-v3' }, ready(['local', 'groq']), () => null)).toMatchObject({ engine: { id: 'groq' }, model: 'whisper-large-v3', how: 'saved' })
  })

  test('every engine is free to start with: no listening is paid by surprise', () => {
    expect(LISTEN_ENGINES.every(e => e.free)).toBe(true)
  })
})

// A fake computer: programs answer from a script, services from a function.
function fakeIO(dir: string, { fetch, exec }: { fetch?: ListenIO['fetch']; exec?: (command: string, args: string[]) => Ran | Promise<Ran> } = {}): ListenIO & { calls: string[][] } {
  const calls: string[][] = []
  return {
    calls,
    fetch: fetch ?? (async () => new Response('no', { status: 500 })),
    key: name => ({ CLOUDFLARE_API_KEY: 'cf-key', CLOUDFLARE_ACCOUNT_ID: 'acct', GROQ_API_KEY: 'gq-key' })[name] ?? '',
    now: () => 0,
    exec: async (command, args) => {
      calls.push([command, ...args])
      return exec ? exec(command, args) : { code: 0, stdout: '', stderr: '' }
    },
    readFile: async path => new Uint8Array(readFileSync(path)),
    studioDir: () => dir,
    prepare: async () => { calls.push(['prepare']) },
    systemPython: () => ['python'],
    ffmpeg: () => 'ffmpeg',
  }
}

describe('hearing a whole recording', () => {
  let dir: string
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  test('a service hears ten-minute pieces of the sound, and each piece keeps its place in time', async () => {
    dir = mkdtempSync(join(tmpdir(), 'golaam-listen-test-'))
    const film = join(dir, 'review.mp4')
    writeFileSync(film, 'video')
    const sent: { url: string; body: { audio: string } }[] = []
    const io = fakeIO(dir, {
      exec: (_command, args) => {
        // ffmpeg: write the pieces and the list where it was told to.
        const list = args[args.indexOf('-segment_list') + 1]!
        const out = args[args.length - 1]!.replace('%03d', '')
        writeFileSync(out.replace('piece-.mp3', 'piece-000.mp3'), 'A')
        writeFileSync(out.replace('piece-.mp3', 'piece-001.mp3'), 'B')
        writeFileSync(list, 'piece-000.mp3,0.000000,600.000000\npiece-001.mp3,600.000000,640.000000\n')
        return { code: 0, stdout: '', stderr: '' }
      },
      fetch: async (url, init) => {
        const body = JSON.parse(String(init?.body)) as { audio: string }
        sent.push({ url: String(url), body })
        const which = Buffer.from(body.audio, 'base64').toString()
        return Response.json({ result: { segments: [{ start: 1, end: 2, text: ` piece ${which}`, words: [{ word: ' piece', start: 1, end: 1.5 }, { word: ` ${which}`, start: 1.5, end: 2 }] }] } })
      },
    })
    const done = await listenTo(film, { names: 'Golaam, Rafi' }, io, { engine: engine('cloudflare'), model: '@cf/openai/whisper-large-v3-turbo', how: 'auto' })
    // The names reach every piece, so a made-up name is heard right all the way through.
    expect(sent.every(s => (s.body as { initial_prompt?: string }).initial_prompt === 'Golaam, Rafi')).toBe(true)
    expect(sent.map(s => s.url)).toEqual(Array(2).fill('https://api.cloudflare.com/client/v4/accounts/acct/ai/run/@cf/openai/whisper-large-v3-turbo'))
    expect(io.calls[0]!.slice(0, 1)).toEqual(['ffmpeg'])
    expect(io.calls[0]).toEqual(expect.arrayContaining(['-ac', '1', '-ar', '16000', '-segment_time', '600']))
    expect(done.transcript.words.map(x => [x.text, x.start])).toEqual([[' piece', 1], [' A', 1.5], [' piece', 601], [' B', 601.5]])
    expect(done.notes).toEqual(['Cloudflare Workers AI heard it in 2 pieces of ten minutes, joined.'])
  })

  test("Groq is asked for words and sentences, in its own form", async () => {
    dir = mkdtempSync(join(tmpdir(), 'golaam-listen-test-'))
    const piece = join(dir, 'piece-000.mp3')
    writeFileSync(piece, 'A')
    let form: FormData | undefined
    const io = fakeIO(dir, { fetch: async (_url, init) => { form = init?.body as FormData; return Response.json({ segments: [], words: [] }) } })
    await engine('groq').run({ file: piece }, 'whisper-large-v3-turbo', { language: 'bn', prompt: 'Golaam, Rafi' }, io)
    expect(form?.get('model')).toBe('whisper-large-v3-turbo')
    expect(form?.get('response_format')).toBe('verbose_json')
    expect(form?.getAll('timestamp_granularities[]')).toEqual(['word', 'segment'])
    expect(form?.get('language')).toBe('bn')
    expect(form?.get('prompt')).toBe('Golaam, Rafi')
  })

  test('Whisper here: set up once with the computer\'s Python, then heard with Studio\'s own', async () => {
    dir = mkdtempSync(join(tmpdir(), 'golaam-listen-test-'))
    const film = join(dir, 'clip.mp4')
    writeFileSync(film, 'video')
    const io = fakeIO(dir, {
      exec: (_command, args) => {
        if (args.includes('--install')) {
          mkdirSync(join(dir, 'venv', 'Lib', 'site-packages', 'faster_whisper'), { recursive: true })
          return { code: 0, stdout: '{"ok": true}', stderr: '' }
        }
        return { code: 0, stdout: JSON.stringify({ language: 'en', duration: 3, segments: [{ start: 0, end: 1, text: ' Hi.', words: [{ word: ' Hi.', start: 0, end: 1 }] }] }), stderr: '' }
      },
    })
    const done = await listenTo(film, { names: 'Golaam' }, io, { engine: engine('local'), model: 'base', how: 'auto' })
    // Studio's helpers are made current first: a fresh install has none until then.
    expect(io.calls.shift()).toEqual(['prepare'])
    expect(io.calls[0]).toEqual(['python', join(dir, 'helpers', 'listen.py'), '--install'])
    // Golaam's own ffmpeg reads the sound (live, 2026-11-19: faster-whisper 1.2.1's reader failed on PyAV 19.0.2).
    expect(io.calls[1]!.slice(1)).toEqual([join(dir, 'helpers', 'listen.py'), film, '--model', 'base', '--ffmpeg', 'ffmpeg', '--prompt', 'Golaam'])
    expect(done.transcript).toMatchObject({ engine: 'local', model: 'base', language: 'en', duration: 3 })
    expect(done.notes).toEqual(['Whisper was set up on this computer first (once).'])
  })

  test('a failed setup says why, in the helper\'s own words', async () => {
    dir = mkdtempSync(join(tmpdir(), 'golaam-listen-test-'))
    const film = join(dir, 'clip.mp4')
    writeFileSync(film, 'video')
    const io = fakeIO(dir, { exec: () => ({ code: 1, stdout: '{"ok": false, "error": "Could not install faster-whisper: no network"}', stderr: '' }) })
    await expect(listenTo(film, {}, io, { engine: engine('local'), model: 'base', how: 'auto' })).rejects.toThrow('Could not install faster-whisper: no network')
  })

  test('the transcript and its captions are saved side by side', async () => {
    dir = mkdtempSync(join(tmpdir(), 'golaam-listen-test-'))
    const saved = await saveTranscript({ version: 1, file: join(dir, 'My clip.mp4'), engine: 'local', model: 'base', duration: 2, words: [w(' Hi', 0, 1)], segments: [{ text: 'Hi', start: 0, end: 1 }] }, join(dir, 'out'))
    expect(JSON.parse(readFileSync(saved.words, 'utf8')).words).toEqual([{ text: ' Hi', start: 0, end: 1 }])
    expect(readFileSync(saved.srt, 'utf8')).toContain('00:00:00,000 --> 00:00:01,000\nHi')
    expect(saved.vtt.endsWith('My clip.vtt')).toBe(true)
  })

  test("ffmpeg's piece list reads into files and their starts", () => {
    expect(parsePieceList('piece-000.mp3,0.000000,600.0\r\npiece-001.mp3,600.020000,700\n', 'D')).toEqual([{ file: join('D', 'piece-000.mp3'), offset: 0 }, { file: join('D', 'piece-001.mp3'), offset: 600.02 }])
  })
})
