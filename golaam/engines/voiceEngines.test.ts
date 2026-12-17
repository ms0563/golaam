import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  __testing,
  AUTO_VOICE_CHOICE,
  joinMp3s,
  joinWavs,
  makeSpeech,
  saveSpeech,
  pcmToWav,
  readAloud,
  readWav,
  resolveVoiceEngine,
  type VoiceChoice,
  splitText,
  wavSeconds,
  type VoiceIO,
} from './voiceEngines.ts'

// Hermetic: no network, no real key, no real home. Every call goes to `routes`.
const ALL_KEYS: Record<string, string> = {
  CLOUDFLARE_API_KEY: 'cf-test',
  CLOUDFLARE_ACCOUNT_ID: 'acct',
  GEMINI_API_KEY: 'gm-test',
  GROQ_API_KEY: 'gq-test',
}
const CF = 'https://api.cloudflare.com/client/v4/accounts/acct/ai'

type Route = (url: string, init?: RequestInit) => Response | Promise<Response>
let keys: Record<string, string>
let routes: Route
let calls: { url: string; init?: RequestInit }[]
let home: string

const io = (): VoiceIO => ({
  fetch: (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input)
    calls.push({ url, init })
    return routes(url, init)
  }) as typeof fetch,
  key: name => keys[name] ?? '',
  now: () => 1_000,
})

const json = (value: unknown, status = 200) =>
  new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } })
const mp3 = (tag: string) => new Response(new TextEncoder().encode(`MP3:${tag}`), { headers: { 'Content-Type': 'audio/mpeg' } })
const body = (init?: RequestInit) => JSON.parse(String(init?.body ?? '{}'))

/** What each service's catalogue answers, as measured in September 2026. */
const catalogues: Route = url => {
  if (url === `${CF}/models/search?task=Text-to-Speech&per_page=100`) {
    return json({ result: [{ name: '@cf/myshell-ai/melotts' }, { name: '@cf/deepgram/aura-2-en' }] })
  }
  if (url.startsWith(`${CF}/models/schema?model=`)) {
    const id = decodeURIComponent(url.split('model=')[1]!)
    const properties = id.includes('aura')
      ? { text: {}, speaker: { enum: ['amalthea', 'luna', 'orion'], default: 'luna' } }
      : { prompt: {}, lang: { default: 'en' } }
    return json({ result: { input: { properties } } })
  }
  if (url === 'https://api.groq.com/openai/v1/models') {
    return json({ data: [{ id: 'openai/gpt-oss-120b' }, { id: 'canopylabs/orpheus-v1-english' }, { id: 'whisper-large-v3' }] })
  }
  if (url.startsWith('https://generativelanguage.googleapis.com/v1beta/models?')) {
    return json({
      models: [
        { name: 'models/gemini-3.1-flash-lite', supportedGenerationMethods: ['generateContent'] },
        { name: 'models/gemini-2.5-flash-preview-tts', displayName: 'Gemini 2.5 Flash TTS', supportedGenerationMethods: ['generateContent'] },
      ],
    })
  }
  return new Response(`unexpected ${url}`, { status: 500 })
}

const options = () => ({ io: io(), now: new Date(2026, 8, 15, 12, 0, 0), baseDir: home, choice: AUTO_VOICE_CHOICE })

beforeEach(() => {
  __testing.forgetModelLists()
  keys = { ...ALL_KEYS }
  __testing.setKeyReader(name => keys[name] ?? '')
  calls = []
  routes = catalogues
  home = mkdtempSync(join(tmpdir(), 'golaam-voices-'))
})
afterEach(() => {
  __testing.setKeyReader()
  rmSync(home, { recursive: true, force: true })
})

describe('text cut to a service limit', () => {
  test('at sentence ends first, then clause marks, then spaces, never past the limit', () => {
    const text = 'One two three. Four five six seven. Eight, nine ten eleven twelve thirteen.'
    const pieces = splitText(text, 20)
    for (const piece of pieces) expect(piece.length).toBeLessThanOrEqual(20)
    expect(pieces.join(' ')).toBe(text)
    expect(pieces.slice(0, 2)).toEqual(['One two three.', 'Four five six seven.'])
  })

  test('short text is one piece; empty text is none', () => {
    expect(splitText('  Hello   there. ', 200)).toEqual(['Hello there.'])
    expect(splitText('   ', 200)).toEqual([])
  })
})

describe('audio files', () => {
  test('bare samples become a WAV that says its rate and length', () => {
    const wav = pcmToWav(new Uint8Array(4_800), 24_000)
    const parts = readWav(wav)
    expect([parts.rate, parts.channels, parts.bits, parts.data.length]).toEqual([24_000, 1, 16, 4_800])
    expect(wavSeconds(wav)).toBeCloseTo(0.1)
  })

  test('WAV pieces join into one, and a streamed length of 0xFFFFFFFF runs to the end', () => {
    const streamed = pcmToWav(new Uint8Array(100).fill(7), 24_000)
    Buffer.from(streamed.buffer).writeUInt32LE(0xffffffff, 40)
    const joined = joinWavs([pcmToWav(new Uint8Array(200), 24_000), streamed])
    expect(readWav(joined).data.length).toBe(300)
    expect(readWav(joined).data[250]).toBe(7)
  })

  test('MP3 pieces join, and an ID3 tag after the first is dropped', () => {
    const first = new Uint8Array([0xff, 0xfb, 1])
    const tagged = new Uint8Array([0x49, 0x44, 0x33, 4, 0, 0, 0, 0, 0, 2, 0xaa, 0xbb, 0xcc])
    expect([...joinMp3s([first, tagged])]).toEqual([0xff, 0xfb, 1, 0xcc])
  })
})

describe('choosing an engine, a model and a voice', () => {
  test('Auto takes the free engine, its tested model, and the voice its schema names first', async () => {
    const resolved = await resolveVoiceEngine({}, AUTO_VOICE_CHOICE, io())
    if ('error' in resolved) throw new Error(resolved.error)
    expect([resolved.engine.id, resolved.model.id, resolved.voice.id, resolved.how]).toEqual([
      'cloudflare',
      '@cf/deepgram/aura-2-en',
      'luna',
      'auto',
    ])
    expect(resolved.model.voices.map(voice => voice.id)).toEqual(['luna', 'amalthea', 'orion'])
  })

  test('without Cloudflare, Auto takes the next connected engine', async () => {
    delete keys.CLOUDFLARE_API_KEY
    const resolved = await resolveVoiceEngine({}, AUTO_VOICE_CHOICE, io())
    if ('error' in resolved) throw new Error(resolved.error)
    expect([resolved.engine.id, resolved.model.id, resolved.voice.id]).toEqual(['gemini', 'gemini-2.5-flash-preview-tts', 'Kore'])
  })

  test('a voice asked for by name is found on whichever connected engine speaks in it', async () => {
    const resolved = await resolveVoiceEngine({ voice: 'puck' }, AUTO_VOICE_CHOICE, io())
    if ('error' in resolved) throw new Error(resolved.error)
    expect([resolved.engine.id, resolved.voice.id]).toEqual(['gemini', 'Puck'])
    expect(resolved.notes.join(' ')).toContain('Google Gemini')
  })

  test('an unknown voice is named back with real ones', async () => {
    const resolved = await resolveVoiceEngine({ voice: 'nobody' }, AUTO_VOICE_CHOICE, io())
    expect('error' in resolved && resolved.error).toContain('luna')
  })

  test('Groq offers only the models whose voices are known', async () => {
    const resolved = await resolveVoiceEngine({ engine: 'groq' }, AUTO_VOICE_CHOICE, io())
    if ('error' in resolved) throw new Error(resolved.error)
    expect([resolved.model.id, resolved.voice.id]).toEqual(['canopylabs/orpheus-v1-english', 'hannah'])
  })

  test('nothing connected: says how to connect, free first', async () => {
    keys = {}
    const resolved = await resolveVoiceEngine({}, AUTO_VOICE_CHOICE, io())
    expect('error' in resolved && resolved.error).toContain('CLOUDFLARE_API_KEY')
  })
})

describe('speaking', () => {
  test('Cloudflare: one request with the voice, saved as an MP3', async () => {
    routes = (url, init) => (url === `${CF}/run/@cf/deepgram/aura-2-en` ? mp3('1') : catalogues(url, init))
    const made = await makeSpeech({ text: 'Hello from Golaam.' }, options())
    const sent = calls.find(call => call.url.endsWith('/run/@cf/deepgram/aura-2-en'))
    expect(body(sent?.init)).toEqual({ text: 'Hello from Golaam.', speaker: 'luna' })
    expect(made.file.startsWith(home)).toBe(true)
    expect(made.file.endsWith('.mp3')).toBe(true)
    expect(readFileSync(made.file, 'utf8')).toBe('MP3:1')
  })

  test('Gemini: the voice is named, and its bare samples are saved as a WAV', async () => {
    routes = (url, init) =>
      url.endsWith(':generateContent')
        ? json({
            candidates: [
              { content: { parts: [{ inlineData: { mimeType: 'audio/L16;codec=pcm;rate=24000', data: Buffer.alloc(4_800).toString('base64') } }] } },
            ],
          })
        : catalogues(url, init)
    const made = await makeSpeech({ text: 'Hello', engine: 'gemini', voice: 'Puck' }, options())
    const sent = body(calls.find(call => call.url.endsWith(':generateContent'))?.init)
    expect(sent.generationConfig.responseModalities).toEqual(['AUDIO'])
    expect(sent.generationConfig.speechConfig.voiceConfig.prebuiltVoiceConfig.voiceName).toBe('Puck')
    expect(made.file.endsWith('.wav')).toBe(true)
    expect(made.seconds).toBe(0.1)
    expect(readWav(new Uint8Array(readFileSync(made.file))).rate).toBe(24_000)
  })

  test('Groq: text over 200 characters goes in pieces, joined into one WAV', async () => {
    const inputs: string[] = []
    routes = (url, init) => {
      if (url !== 'https://api.groq.com/openai/v1/audio/speech') return catalogues(url, init)
      inputs.push(body(init).input)
      return new Response(pcmToWav(new Uint8Array(480), 24_000), { headers: { 'Content-Type': 'audio/wav' } })
    }
    const sentence = 'This sentence is here to make the text long enough to need cutting. '
    const made = await makeSpeech({ text: sentence.repeat(6), engine: 'groq' }, options())
    expect(inputs.length).toBeGreaterThan(1)
    for (const input of inputs) expect(input.length).toBeLessThanOrEqual(200)
    expect(readWav(new Uint8Array(readFileSync(made.file))).data.length).toBe(480 * inputs.length)
    expect(made.notes.join(' ')).toContain('200 characters')
  })

  test("Groq's terms, not yet accepted: says so and where to accept them", async () => {
    routes = (url, init) =>
      url === 'https://api.groq.com/openai/v1/audio/speech'
        ? json(
            {
              error: {
                message:
                  'The model `canopylabs/orpheus-v1-english` requires terms acceptance. Please have the org admin accept the terms at https://console.groq.com/playground?model=canopylabs%2Forpheus-v1-english',
                type: 'invalid_request_error',
                code: 'model_terms_required',
              },
            },
            400,
          )
        : catalogues(url, init)
    await expect(makeSpeech({ text: 'Hi', engine: 'groq' }, options())).rejects.toThrow(
      /terms accepted once.*https:\/\/console\.groq\.com\/playground\?model=canopylabs%2Forpheus-v1-english/,
    )
  })

  test('empty text is refused before anything is asked', async () => {
    await expect(makeSpeech({ text: '   ' }, options())).rejects.toThrow('nothing to say')
    expect(calls).toEqual([])
  })
})

describe('reading an answer aloud (the speaker under an answer)', () => {
  const read = (choice: VoiceChoice, paid: string[] = []) =>
    readAloud('Hello from Golaam. Second sentence.', { io: io(), choice, paid })

  test('Auto: the computer reads it, and no engine is asked', async () => {
    expect(await read(AUTO_VOICE_CHOICE)).toEqual({ use: 'computer' })
    expect(calls).toEqual([])
  })

  test('a voice picked in Settings speaks it, and nothing is saved', async () => {
    routes = (url, init) => (url === `${CF}/run/@cf/deepgram/aura-2-en` ? mp3('read') : catalogues(url, init))
    const said = await read({ engine: 'cloudflare', model: '@cf/deepgram/aura-2-en', voice: 'orion' })
    if (said.use !== 'engine') throw new Error(JSON.stringify(said))
    expect([said.engine.id, said.voice.id, said.extension]).toEqual(['cloudflare', 'orion', '.mp3'])
    expect(new TextDecoder().decode(said.audio)).toBe('MP3:read')
    expect(body(calls.find(call => call.url.endsWith('/run/@cf/deepgram/aura-2-en'))?.init)).toEqual({
      text: 'Hello from Golaam. Second sentence.',
      speaker: 'orion',
    })
    expect(readdirSync(home)).toEqual([])
  })

  test('a paid voice asks first, saying what it costs; once told yes, it speaks', async () => {
    routes = (url, init) =>
      url === 'https://api.groq.com/openai/v1/audio/speech'
        ? new Response(pcmToWav(new Uint8Array(480), 24_000), { headers: { 'Content-Type': 'audio/wav' } })
        : catalogues(url, init)
    const choice = { engine: 'groq' as const, model: 'canopylabs/orpheus-v1-english', voice: 'hannah' }
    const asked = await read(choice)
    expect(asked).toEqual({ use: 'ask', engine: { id: 'groq', label: 'Groq', cost: expect.stringContaining('$22') } })
    expect(calls.some(call => call.url.endsWith('/audio/speech'))).toBe(false)
    const said = await read(choice, ['groq'])
    expect(said.use === 'engine' && said.extension).toBe('.wav')
  })

  test('a picked voice that is not connected: the computer reads it, and says why', async () => {
    delete keys.GEMINI_API_KEY
    expect(await read({ engine: 'gemini' })).toEqual({ use: 'computer', why: 'Google Gemini is not connected.' })
    expect(calls).toEqual([])
  })

  test('a picked voice that fails: the computer reads it, and says why', async () => {
    routes = (url, init) =>
      url === `${CF}/run/@cf/deepgram/aura-2-en` ? json({ errors: [{ message: 'daily free allocation used up' }] }, 429) : catalogues(url, init)
    const said = await read({ engine: 'cloudflare' })
    expect(said.use).toBe('computer')
    expect(said.use === 'computer' && said.why).toContain('Cloudflare Workers AI could not speak')
  })

  test('empty or overlong text is refused before anything is asked', async () => {
    await expect(readAloud('  ', { io: io(), choice: { engine: 'cloudflare' } })).rejects.toThrow('nothing to say')
    await expect(readAloud('a'.repeat(2_001), { io: io(), choice: { engine: 'cloudflare' } })).rejects.toThrow('2000')
    expect(calls).toEqual([])
  })
})

test('off the record: spoken words are saved under a plain name, not the words themselves (board "Off the record" v3, T7a)', async () => {
  const file = await saveSpeech(new Uint8Array([1, 2, 3]), '.mp3', { text: 'my landlord is Mr Ahmed', now: new Date(2026, 8, 15, 12, 0, 0), baseDir: home, offRecord: true })
  expect(file).toBe(join(home, '20260915-120000-speech.mp3'))
})
