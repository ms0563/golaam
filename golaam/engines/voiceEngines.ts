import { readFileSync } from 'node:fs'
import { mkdir, stat, writeFile } from 'node:fs/promises'
import { dirname, extname, join, resolve } from 'node:path'
import { getConfigHomeDir, homeKey } from './home.ts'
import { enginesPath, freePath, slug, stamp } from './pictureEngines.ts'

// ─────────────────────────────────────────────────────────────────────────────
// Voice engines: the Engines lane of "one road", for speech
// ─────────────────────────────────────────────────────────────────────────────
// The same shape as pictureEngines.ts and videoEngines.ts: one list, a saved
// choice, Auto. Each engine's models are asked of its own catalogue, live, and
// so are Cloudflare's voices (each model's schema names them). Gemini and Groq
// do not list voices anywhere; theirs are the services' documented rosters.
//
// Choosing, highest first:
//   1. what this request asked for        (MakeSpeech's engine / model / voice)
//   2. the saved choice                    (Settings → Voices → engines.json)
//   3. Auto: the first connected engine, free ones first
//
// A voice asked for by name ("Kore") is looked for on every connected engine,
// so a request need not know which service speaks in it.
// ─────────────────────────────────────────────────────────────────────────────

export type VoiceEngineId = 'cloudflare' | 'gemini' | 'groq'

export type Voice = { id: string; label: string }

export type VoiceModel = {
  id: string
  label: string
  /** The voices it speaks in, the default first. */
  voices: Voice[]
  /**
   * Cloudflare's models take two request shapes, read off each model's schema:
   * Aura takes `text` and a `speaker`, MeloTTS a `prompt` and a `lang`.
   */
  request?: 'speaker' | 'lang'
}

export type SpeechRequest = { text: string; voice: string; model: VoiceModel }

export type SpeechResult = { audio: Uint8Array; extension: '.mp3' | '.wav'; notes: string[] }

export type VoiceIO = {
  fetch: typeof fetch
  key: (name: string) => string
  now: () => number
  signal?: AbortSignal
}

export type VoiceEngine = {
  id: VoiceEngineId
  label: string
  /** Speaks within a daily allowance, with no card on file. */
  free: boolean
  /** One line a person can act on: what it costs, or allows. */
  cost: string
  /** Environment variables that must all be set. */
  keys: readonly string[]
  keyPage: string
  /** The model Auto uses when the engine lists it: the one tested here. */
  defaultModel: string
  /** The engine's own catalogue, asked live. */
  listModels: (io: VoiceIO) => Promise<VoiceModel[]>
  run: (request: SpeechRequest, io: VoiceIO) => Promise<SpeechResult>
}

export class VoiceError extends Error {}

const MODELS_TTL_MS = 10 * 60_000

// ── keys ─────────────────────────────────────────────────────────────────────

// golaam-next: the environment, else its own key file (home.ts).
function envKey(name: string): string {
  return homeKey(name)
}

// Read at call time: .env loading and /provider setkey change the environment
// after this module loads.
let readKey: (name: string) => string = envKey

function realIO(signal?: AbortSignal): VoiceIO {
  return { fetch: globalThis.fetch, key: name => readKey(name), now: () => Date.now(), signal }
}

// ── errors ───────────────────────────────────────────────────────────────────

async function failure(engine: string, res: Response): Promise<VoiceError> {
  const body = (await res.text().catch(() => '')).trim()
  let said = body
  let code: unknown
  try {
    const json = JSON.parse(body) as {
      error?: { message?: string; code?: string } | string
      errors?: { message?: string }[]
      message?: string
    }
    const error = typeof json.error === 'object' ? json.error : undefined
    code = error?.code
    said =
      error?.message ??
      (typeof json.error === 'string' ? json.error : undefined) ??
      json.errors?.[0]?.message ??
      json.message ??
      body
  } catch {
    // Not JSON: use it as it is.
  }
  said = String(said).replace(/\s+/g, ' ').slice(0, 300)
  // Measured, September 2026: Groq refuses Orpheus until the account's admin
  // accepts its terms once, and says where. Worth passing on as an instruction.
  if (code === 'model_terms_required') {
    const page = /https:\/\/\S+/.exec(said)?.[0]?.replace(/[.,)]+$/, '')
    return new VoiceError(
      `${engine} needs this model's terms accepted once, by the account's admin${page ? `, at ${page}` : ''}. Then ask again.`,
    )
  }
  if (res.status === 401 || res.status === 403) return new VoiceError(`${engine} rejected the key (HTTP ${res.status}): ${said}`)
  if (res.status === 429) return new VoiceError(`${engine} is out of quota or rate-limited right now (HTTP 429): ${said}`)
  return new VoiceError(`${engine} failed (HTTP ${res.status}): ${said}`)
}

// ── text and audio ───────────────────────────────────────────────────────────

/** Least to most disruptive places to cut: sentence ends, clause marks, spaces. */
const BREAKS = [/(?<=[.!?…])\s+/, /(?<=[,;:—])\s+/, /\s+/]

function atomsOf(text: string, max: number, level = 0): string[] {
  if (text.length <= max) return [text]
  for (let i = level; i < BREAKS.length; i++) {
    const parts = text.split(BREAKS[i]!).filter(Boolean)
    if (parts.length > 1) return parts.flatMap(part => atomsOf(part, max, i + 1))
  }
  // One unbroken run longer than the limit: sliced rather than dropped.
  const slices: string[] = []
  for (let start = 0; start < text.length; start += max) slices.push(text.slice(start, start + max))
  return slices
}

/**
 * Text cut into pieces of at most `max` characters, at the least disruptive
 * boundary: a service with a length limit (Groq's is 200) is sent each piece
 * in turn, and the audio joined.
 */
export function splitText(text: string, max: number): string[] {
  const clean = text.replace(/\s+/g, ' ').trim()
  if (!clean) return []
  const pieces: string[] = []
  for (const atom of atomsOf(clean, max)) {
    const last = pieces[pieces.length - 1]
    if (last !== undefined && last.length + 1 + atom.length <= max) pieces[pieces.length - 1] = `${last} ${atom}`
    else pieces.push(atom)
  }
  return pieces
}

function concat(parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0))
  let at = 0
  for (const part of parts) {
    out.set(part, at)
    at += part.length
  }
  return out
}

/** Raw PCM as a WAV file. Gemini answers with bare 16-bit samples. */
export function pcmToWav(pcm: Uint8Array, rate: number, channels = 1, bits = 16): Uint8Array<ArrayBuffer> {
  const header = Buffer.alloc(44)
  const blockAlign = channels * (bits / 8)
  header.write('RIFF', 0, 'latin1')
  header.writeUInt32LE(36 + pcm.length, 4)
  header.write('WAVE', 8, 'latin1')
  header.write('fmt ', 12, 'latin1')
  header.writeUInt32LE(16, 16)
  header.writeUInt16LE(1, 20)
  header.writeUInt16LE(channels, 22)
  header.writeUInt32LE(rate, 24)
  header.writeUInt32LE(rate * blockAlign, 28)
  header.writeUInt16LE(blockAlign, 32)
  header.writeUInt16LE(bits, 34)
  header.write('data', 36, 'latin1')
  header.writeUInt32LE(pcm.length, 40)
  return concat([new Uint8Array(header), pcm])
}

export type WavParts = { rate: number; channels: number; bits: number; data: Uint8Array }

/** A WAV file's format and samples, walking its chunks rather than assuming 44 bytes of header. */
export function readWav(bytes: Uint8Array): WavParts {
  const buf = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (buf.length < 12 || buf.toString('latin1', 0, 4) !== 'RIFF' || buf.toString('latin1', 8, 12) !== 'WAVE') {
    throw new VoiceError('The engine answered with audio that is not a WAV file.')
  }
  let format: Omit<WavParts, 'data'> | undefined
  let offset = 12
  while (offset + 8 <= buf.length) {
    const id = buf.toString('latin1', offset, offset + 4)
    let size = buf.readUInt32LE(offset + 4)
    const start = offset + 8
    if (id === 'fmt ') {
      format = { channels: buf.readUInt16LE(start + 2), rate: buf.readUInt32LE(start + 4), bits: buf.readUInt16LE(start + 14) }
    } else if (id === 'data') {
      // A streamed WAV may state its length as 0 or 0xFFFFFFFF: it runs to the end.
      if (size === 0 || size === 0xffffffff || start + size > buf.length) size = buf.length - start
      if (!format) throw new VoiceError('The WAV file has no format chunk before its audio.')
      return { ...format, data: bytes.subarray(start, start + size) }
    }
    offset = start + size + (size % 2)
  }
  throw new VoiceError('The WAV file has no audio in it.')
}

/** Several WAV files in order, as one. */
export function joinWavs(wavs: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const parts = wavs.map(readWav)
  const first = parts[0]
  if (!first) throw new VoiceError('No audio came back.')
  return pcmToWav(concat(parts.map(part => part.data)), first.rate, first.channels, first.bits)
}

/** How long a WAV file plays, in seconds. */
export function wavSeconds(bytes: Uint8Array): number {
  const { rate, channels, bits, data } = readWav(bytes)
  return data.length / (rate * channels * (bits / 8))
}

/** An ID3 tag at the start of an MP3 piece, which a player would hear as a click mid-file. */
function withoutId3(part: Uint8Array): Uint8Array {
  if (part.length > 10 && part[0] === 0x49 && part[1] === 0x44 && part[2] === 0x33) {
    const size = ((part[6]! & 0x7f) << 21) | ((part[7]! & 0x7f) << 14) | ((part[8]! & 0x7f) << 7) | (part[9]! & 0x7f)
    return part.subarray(10 + size)
  }
  return part
}

/** MP3 pieces in order, as one: frames play back to back; only the first keeps its tag. */
export function joinMp3s(parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  return concat(parts.map((part, index) => (index === 0 ? part : withoutId3(part))))
}

const title = (text: string): string =>
  text
    .split(/[-_\s]+/)
    .filter(Boolean)
    .map(word => word[0]!.toUpperCase() + word.slice(1))
    .join(' ')

// ── Cloudflare Workers AI ────────────────────────────────────────────────────

const CLOUDFLARE_MAX_CHARS = 1_900 // Aura takes up to 2,000 characters a request

const cloudflareBase = (io: VoiceIO) =>
  `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(io.key('CLOUDFLARE_ACCOUNT_ID'))}/ai`
const cloudflareAuth = (io: VoiceIO) => ({ Authorization: `Bearer ${io.key('CLOUDFLARE_API_KEY')}` })

const CLOUDFLARE_LABELS: Record<string, string> = {
  '@cf/deepgram/aura-2-en': 'Deepgram Aura 2 (English)',
  '@cf/deepgram/aura-2-es': 'Deepgram Aura 2 (Spanish)',
  '@cf/deepgram/aura-1': 'Deepgram Aura 1',
  '@cf/myshell-ai/melotts': 'MeloTTS (MyShell)',
}

function cloudflareLabel(id: string): string {
  const [, vendor = '', name = id] = id.split('/')
  return CLOUDFLARE_LABELS[id] ?? `${title(vendor)} ${title(name)}`
}

/** A model's voices and request shape, from its own schema. */
async function cloudflareModel(id: string, io: VoiceIO): Promise<VoiceModel> {
  const model: VoiceModel = { id, label: cloudflareLabel(id), voices: [{ id: 'default', label: 'Default' }] }
  try {
    const res = await io.fetch(`${cloudflareBase(io)}/models/schema?model=${encodeURIComponent(id)}`, {
      headers: cloudflareAuth(io),
      signal: io.signal,
    })
    if (!res.ok) return model
    const json = (await res.json()) as {
      result?: { input?: { properties?: Record<string, { enum?: unknown[]; default?: unknown }> } }
    }
    const props = json.result?.input?.properties ?? {}
    const speaker = props.speaker
    if (Array.isArray(speaker?.enum)) {
      const names = speaker.enum.filter((name): name is string => typeof name === 'string')
      const first = typeof speaker.default === 'string' && names.includes(speaker.default) ? speaker.default : names[0]
      if (first) {
        model.voices = [first, ...names.filter(name => name !== first)].map(name => ({ id: name, label: title(name) }))
        model.request = 'speaker'
      }
    } else if (props.lang) {
      // MeloTTS speaks by language rather than by voice.
      model.voices = [{ id: 'en', label: 'English' }]
      model.request = 'lang'
    }
  } catch {
    // The schema is a nicety: the model still speaks in its default voice.
  }
  return model
}

async function listCloudflareVoices(io: VoiceIO): Promise<VoiceModel[]> {
  const res = await io.fetch(`${cloudflareBase(io)}/models/search?task=Text-to-Speech&per_page=100`, {
    headers: cloudflareAuth(io),
    signal: io.signal,
  })
  if (!res.ok) throw await failure('Cloudflare', res)
  const json = (await res.json()) as { result?: { name?: unknown }[] }
  const ids = (json.result ?? [])
    .map(entry => entry.name)
    .filter((name): name is string => typeof name === 'string' && /^@cf\/[\w.-]+\/[\w.-]+$/.test(name))
  return Promise.all(ids.map(id => cloudflareModel(id, io)))
}

async function audioFrom(engine: string, res: Response): Promise<Uint8Array> {
  if ((res.headers.get('content-type') ?? '').startsWith('audio/')) return new Uint8Array(await res.arrayBuffer())
  const json = (await res.json().catch(() => null)) as { result?: { audio?: string }; audio?: string } | null
  const b64 = json?.result?.audio ?? json?.audio
  if (typeof b64 !== 'string' || !b64) throw new VoiceError(`${engine} answered without audio: ${JSON.stringify(json).slice(0, 300)}`)
  return new Uint8Array(Buffer.from(b64, 'base64'))
}

async function runCloudflare(request: SpeechRequest, io: VoiceIO): Promise<SpeechResult> {
  const { model, voice } = request
  const pieces = splitText(request.text, CLOUDFLARE_MAX_CHARS)
  const parts: Uint8Array[] = []
  for (const piece of pieces) {
    const body =
      model.request === 'lang'
        ? { prompt: piece, lang: voice }
        : { text: piece, ...(voice && voice !== 'default' ? { speaker: voice } : {}) }
    const res = await io.fetch(`${cloudflareBase(io)}/run/${model.id}`, {
      method: 'POST',
      headers: { ...cloudflareAuth(io), 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: io.signal,
    })
    if (!res.ok) throw await failure('Cloudflare', res)
    parts.push(await audioFrom('Cloudflare', res))
  }
  return {
    audio: joinMp3s(parts),
    extension: '.mp3',
    notes: pieces.length > 1 ? [`Spoken in ${pieces.length} parts, joined.`] : [],
  }
}

// ── Google Gemini ────────────────────────────────────────────────────────────

/** Gemini's documented roster (ai.google.dev, September 2026), Kore, its example voice, first. */
const GEMINI_VOICES: Voice[] = (
  [
    ['Kore', 'firm'], ['Puck', 'upbeat'], ['Zephyr', 'bright'], ['Charon', 'informative'], ['Fenrir', 'excitable'],
    ['Leda', 'youthful'], ['Orus', 'firm'], ['Aoede', 'breezy'], ['Callirrhoe', 'easy-going'], ['Autonoe', 'bright'],
    ['Enceladus', 'breathy'], ['Iapetus', 'clear'], ['Umbriel', 'easy-going'], ['Algieba', 'smooth'],
    ['Despina', 'smooth'], ['Erinome', 'clear'], ['Algenib', 'gravelly'], ['Rasalgethi', 'informative'],
    ['Laomedeia', 'upbeat'], ['Achernar', 'soft'], ['Alnilam', 'firm'], ['Schedar', 'even'], ['Gacrux', 'mature'],
    ['Pulcherrima', 'forward'], ['Achird', 'friendly'], ['Zubenelgenubi', 'casual'], ['Vindemiatrix', 'gentle'],
    ['Sadachbia', 'lively'], ['Sadaltager', 'knowledgeable'], ['Sulafat', 'warm'],
  ] as const
).map(([id, feel]) => ({ id, label: `${id} (${feel})` }))

async function listGeminiVoices(io: VoiceIO): Promise<VoiceModel[]> {
  const res = await io.fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=200', {
    headers: { 'x-goog-api-key': io.key('GEMINI_API_KEY') },
    signal: io.signal,
  })
  if (!res.ok) throw await failure('Gemini', res)
  const json = (await res.json()) as {
    models?: { name?: string; displayName?: string; supportedGenerationMethods?: string[] }[]
  }
  return (json.models ?? []).flatMap(entry => {
    const id = (entry.name ?? '').replace(/^models\//, '')
    if (!/tts/.test(id) || !(entry.supportedGenerationMethods ?? []).includes('generateContent')) return []
    return [{ id, label: `${entry.displayName ?? id}${/preview/.test(id) ? ' (preview)' : ''}`, voices: GEMINI_VOICES }]
  })
}

async function runGemini(request: SpeechRequest, io: VoiceIO): Promise<SpeechResult> {
  const res = await io.fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(request.model.id)}:generateContent`,
    {
      method: 'POST',
      headers: { 'x-goog-api-key': io.key('GEMINI_API_KEY'), 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ parts: [{ text: request.text }] }],
        generationConfig: {
          responseModalities: ['AUDIO'],
          speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: request.voice } } },
        },
      }),
      signal: io.signal,
    },
  )
  if (!res.ok) throw await failure('Gemini', res)
  const json = (await res.json()) as {
    candidates?: { content?: { parts?: { inlineData?: { mimeType?: string; data?: string } }[] } }[]
  }
  const inline = json.candidates?.[0]?.content?.parts?.find(part => part.inlineData?.data)?.inlineData
  if (!inline?.data) throw new VoiceError(`Gemini answered without audio: ${JSON.stringify(json).slice(0, 300)}`)
  // Measured: "audio/L16;codec=pcm;rate=24000", bare 16-bit mono samples.
  const rate = Number(/rate=(\d+)/.exec(inline.mimeType ?? '')?.[1] ?? 24_000)
  return { audio: pcmToWav(new Uint8Array(Buffer.from(inline.data, 'base64')), rate), extension: '.wav', notes: [] }
}

// ── Groq ─────────────────────────────────────────────────────────────────────

const GROQ_MAX_CHARS = 200 // Orpheus: "max 200 characters" a request

/**
 * Groq's documented rosters (console.groq.com, September 2026). Groq lists its
 * models but not their voices, so only a model whose voices are known here is
 * offered: a model that cannot be given a voice cannot be called.
 */
const GROQ_VOICES: Record<string, { label: string; voices: Voice[] }> = {
  'canopylabs/orpheus-v1-english': {
    label: 'Orpheus (English)',
    voices: [
      { id: 'hannah', label: 'Hannah (woman)' }, { id: 'autumn', label: 'Autumn (woman)' },
      { id: 'diana', label: 'Diana (woman)' }, { id: 'austin', label: 'Austin (man)' },
      { id: 'daniel', label: 'Daniel (man)' }, { id: 'troy', label: 'Troy (man)' },
    ],
  },
  'canopylabs/orpheus-arabic-saudi': {
    label: 'Orpheus (Saudi Arabic)',
    voices: [
      { id: 'noura', label: 'Noura (woman)' }, { id: 'lulwa', label: 'Lulwa (woman)' },
      { id: 'aisha', label: 'Aisha (woman)' }, { id: 'abdullah', label: 'Abdullah (man)' },
      { id: 'fahad', label: 'Fahad (man)' }, { id: 'sultan', label: 'Sultan (man)' },
    ],
  },
}

async function listGroqVoices(io: VoiceIO): Promise<VoiceModel[]> {
  const res = await io.fetch('https://api.groq.com/openai/v1/models', {
    headers: { Authorization: `Bearer ${io.key('GROQ_API_KEY')}` },
    signal: io.signal,
  })
  if (!res.ok) throw await failure('Groq', res)
  const json = (await res.json()) as { data?: { id?: unknown }[] }
  return (json.data ?? []).flatMap(entry => {
    const known = typeof entry.id === 'string' ? GROQ_VOICES[entry.id] : undefined
    return known && typeof entry.id === 'string' ? [{ id: entry.id, label: known.label, voices: known.voices }] : []
  })
}

async function runGroq(request: SpeechRequest, io: VoiceIO): Promise<SpeechResult> {
  const pieces = splitText(request.text, GROQ_MAX_CHARS)
  const parts: Uint8Array[] = []
  for (const piece of pieces) {
    const res = await io.fetch('https://api.groq.com/openai/v1/audio/speech', {
      method: 'POST',
      headers: { Authorization: `Bearer ${io.key('GROQ_API_KEY')}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: request.model.id, voice: request.voice, input: piece, response_format: 'wav' }),
      signal: io.signal,
    })
    if (!res.ok) throw await failure('Groq', res)
    parts.push(new Uint8Array(await res.arrayBuffer()))
  }
  return {
    audio: joinWavs(parts),
    extension: '.wav',
    notes: pieces.length > 1 ? [`Groq speaks 200 characters at a time, so it was spoken in ${pieces.length} parts, joined.`] : [],
  }
}

// ── the list ─────────────────────────────────────────────────────────────────

export const VOICE_ENGINES: readonly VoiceEngine[] = [
  {
    id: 'cloudflare',
    label: 'Cloudflare Workers AI',
    free: true,
    cost: 'free daily allowance of 10,000 neurons, no card',
    keys: ['CLOUDFLARE_API_KEY', 'CLOUDFLARE_ACCOUNT_ID'],
    keyPage: 'https://dash.cloudflare.com/profile/api-tokens',
    defaultModel: '@cf/deepgram/aura-2-en',
    listModels: listCloudflareVoices,
    run: runCloudflare,
  },
  {
    id: 'gemini',
    label: 'Google Gemini',
    free: false,
    cost: 'free tier on a key without billing (rate-limited); charged per use once billing is on',
    keys: ['GEMINI_API_KEY'],
    keyPage: 'https://aistudio.google.com/apikey',
    defaultModel: 'gemini-2.5-flash-preview-tts',
    listModels: listGeminiVoices,
    run: runGemini,
  },
  {
    id: 'groq',
    label: 'Groq',
    free: false,
    cost: "$22 per million characters on Groq's paid tier; its free tier is rate-limited",
    keys: ['GROQ_API_KEY'],
    keyPage: 'https://console.groq.com/keys',
    defaultModel: 'canopylabs/orpheus-v1-english',
    listModels: listGroqVoices,
    run: runGroq,
  },
]

/** Free engines first, each group in list order: the order Auto tries. */
function freeFirst(): VoiceEngine[] {
  return [...VOICE_ENGINES].sort((a, b) => Number(b.free) - Number(a.free))
}

export function voiceEngine(id: string): VoiceEngine | undefined {
  return VOICE_ENGINES.find(engine => engine.id === id)
}

export function missingVoiceKeys(engine: VoiceEngine): string[] {
  return engine.keys.filter(name => !readKey(name))
}

export function isVoiceEngineConnected(engine: VoiceEngine): boolean {
  return missingVoiceKeys(engine).length === 0
}

export function hasConnectedVoiceEngine(): boolean {
  return VOICE_ENGINES.some(isVoiceEngineConnected)
}

const modelLists = new Map<VoiceEngineId, { at: number; models: VoiceModel[] }>()

/** An engine's models, asked live and kept for ten minutes. */
export async function listVoiceModels(engine: VoiceEngine, io: VoiceIO = realIO()): Promise<VoiceModel[]> {
  const kept = modelLists.get(engine.id)
  if (kept && io.now() - kept.at < MODELS_TTL_MS) return kept.models
  const models = await engine.listModels(io)
  // The tested model first: it is what Auto takes.
  models.sort((a, b) => Number(b.id === engine.defaultModel) - Number(a.id === engine.defaultModel))
  modelLists.set(engine.id, { at: io.now(), models })
  return models
}

export const __testing = {
  setKeyReader(reader?: (name: string) => string): void {
    readKey = reader ?? envKey
  },
  forgetModelLists(): void {
    modelLists.clear()
  },
}

// ── the saved choice ─────────────────────────────────────────────────────────

export type VoiceChoice = { engine: VoiceEngineId | 'auto'; model?: string; voice?: string }

export const AUTO_VOICE_CHOICE: VoiceChoice = { engine: 'auto' }

/** The `voice` key of engines.json, beside `picture` and `video`. Golaam-Web's Voices tab writes it. */
export function readVoiceChoice(): VoiceChoice {
  try {
    const saved = (JSON.parse(readFileSync(enginesPath(), 'utf8')) as { voice?: unknown })?.voice as
      | { engine?: unknown; model?: unknown; voice?: unknown }
      | undefined
    const engine = saved?.engine
    if (typeof engine === 'string' && (engine === 'auto' || voiceEngine(engine))) {
      const model = typeof saved?.model === 'string' && saved.model ? saved.model : undefined
      const voice = typeof saved?.voice === 'string' && saved.voice ? saved.voice : undefined
      return { engine: engine as VoiceChoice['engine'], ...(model ? { model } : {}), ...(voice ? { voice } : {}) }
    }
  } catch {
    // No file, or an unreadable one: Auto is a complete answer.
  }
  return AUTO_VOICE_CHOICE
}

// ── choosing ─────────────────────────────────────────────────────────────────

export type ResolvedVoice = {
  engine: VoiceEngine
  model: VoiceModel
  voice: Voice
  how: 'asked' | 'saved' | 'auto'
  notes: string[]
}

export function howToConnectVoice(): string {
  const lines = VOICE_ENGINES.map(engine => `- ${engine.label} (${engine.cost}): ${engine.keys.join(' + ')} from ${engine.keyPage}`)
  return (
    'No voice engine is connected. Add its key in Settings › Accounts & models on the page, or with /accounts in the terminal ' +
    `(Cloudflare's is free):\n${lines.join('\n')}`
  )
}

const findVoice = (model: VoiceModel, name: string): Voice | undefined => {
  const wanted = name.trim().toLowerCase()
  return model.voices.find(voice => voice.id.toLowerCase() === wanted || voice.label.toLowerCase().startsWith(wanted))
}

const someVoices = (model: VoiceModel): string =>
  `${model.voices.slice(0, 12).map(voice => voice.id).join(', ')}${model.voices.length > 12 ? ', …' : ''}`

/** A connected engine other than `not` with a model that speaks in `name`, free engines first. */
async function engineWithVoice(
  name: string,
  not: VoiceEngine,
  io: VoiceIO,
): Promise<{ engine: VoiceEngine; model: VoiceModel; voice: Voice } | undefined> {
  for (const engine of freeFirst()) {
    if (engine === not || !isVoiceEngineConnected(engine)) continue
    const models = await listVoiceModels(engine, io).catch(() => [])
    for (const model of models) {
      const voice = findVoice(model, name)
      if (voice) return { engine, model, voice }
    }
  }
  return undefined
}

export async function resolveVoiceEngine(
  asked: { engine?: string; model?: string; voice?: string } = {},
  choice: VoiceChoice = readVoiceChoice(),
  io: VoiceIO = realIO(),
): Promise<ResolvedVoice | { error: string }> {
  const engineName = asked.engine?.trim().toLowerCase()
  const modelName = asked.model?.trim()
  const voiceName = asked.voice?.trim()
  const notes: string[] = []
  let engine: VoiceEngine | undefined
  let how: ResolvedVoice['how'] = 'auto'

  if (engineName) {
    engine = voiceEngine(engineName)
    if (!engine) {
      return { error: `There is no voice engine called "${asked.engine}". The engines are: ${VOICE_ENGINES.map(e => e.id).join(', ')}.` }
    }
    how = 'asked'
  } else if (choice.engine !== 'auto') {
    const saved = voiceEngine(choice.engine)
    if (saved && isVoiceEngineConnected(saved)) {
      engine = saved
      how = 'saved'
    } else if (saved) {
      notes.push(
        `Settings choose ${saved.label} for voices, but it is not connected ` +
          `(it needs ${missingVoiceKeys(saved).join(' + ')}), so Auto chose instead.`,
      )
    }
  }
  engine ??= freeFirst().find(isVoiceEngineConnected)
  if (!engine) return { error: howToConnectVoice() }

  let models: VoiceModel[]
  try {
    models = await listVoiceModels(engine, io)
  } catch (error) {
    return { error: `Could not list ${engine.label}'s voice models: ${error instanceof Error ? error.message : String(error)}` }
  }
  const wantedModel = modelName ?? (how === 'saved' ? choice.model : undefined)
  let model = wantedModel ? models.find(candidate => candidate.id === wantedModel) : undefined
  if (wantedModel && !model) {
    if (modelName) {
      return { error: `${engine.label} has no voice model "${modelName}". It has: ${models.map(m => m.id).join(', ') || 'none'}.` }
    }
    notes.push(`The saved voice model "${wantedModel}" is no longer in ${engine.label}'s list, so its default was chosen.`)
  }
  model ??= models.find(candidate => candidate.id === engine.defaultModel) ?? models[0]
  if (!model) return { error: `${engine.label} lists no voice models right now.` }

  // The saved voice belongs to the saved model: it means nothing to another one.
  const savedVoice = how === 'saved' && (!choice.model || choice.model === model.id) ? choice.voice : undefined
  const wantedVoice = voiceName ?? savedVoice
  let voice = wantedVoice ? findVoice(model, wantedVoice) : undefined
  if (voiceName && !voice) {
    // Asked for by name only: whichever connected engine speaks in it.
    const elsewhere = !engineName && !modelName ? await engineWithVoice(voiceName, engine, io) : undefined
    if (elsewhere) {
      notes.push(`${voiceName} is one of ${elsewhere.engine.label}'s voices, so ${elsewhere.engine.label} spoke.`)
      return { ...elsewhere, how: 'asked', notes }
    }
    return { error: `${model.label} has no voice "${voiceName}". Its voices: ${someVoices(model)}.` }
  }
  if (wantedVoice && !voice) notes.push(`The saved voice "${wantedVoice}" is not one of ${model.label}'s, so its default was used.`)
  voice ??= model.voices[0]
  if (!voice) return { error: `${model.label} lists no voices.` }
  return { engine, model, voice, how: modelName || voiceName ? 'asked' : how, notes }
}

// ── describing ───────────────────────────────────────────────────────────────

export type VoiceEngineSummary = {
  id: VoiceEngineId
  label: string
  free: boolean
  cost: string
  connected: boolean
  /** Names of the missing variables. Never their values. */
  missing: string[]
  keyPage: string
  models: { id: string; label: string; voices: Voice[] }[]
  /** Why the models could not be listed, when they could not. */
  error?: string
}

export type VoiceEnginesReport = {
  engines: VoiceEngineSummary[]
  choice: VoiceChoice
  /** What Auto would use right now. */
  auto: { engine: VoiceEngineId; model: string; voice: string } | null
  /** What the next speech will use when a request names nothing. */
  next: { engine: VoiceEngineId; model: string; voice: string; how: ResolvedVoice['how'] } | null
}

export async function describeVoiceEngines(
  choice: VoiceChoice = readVoiceChoice(),
  io: VoiceIO = realIO(),
): Promise<VoiceEnginesReport> {
  const engines = await Promise.all(
    VOICE_ENGINES.map(async (engine): Promise<VoiceEngineSummary> => {
      const connected = isVoiceEngineConnected(engine)
      let models: VoiceModel[] = []
      let error: string | undefined
      // Every catalogue here needs the key, so an unconnected engine is not asked.
      if (connected) {
        try {
          models = await listVoiceModels(engine, io)
        } catch (caught) {
          error = caught instanceof Error ? caught.message : String(caught)
        }
      }
      return {
        id: engine.id,
        label: engine.label,
        free: engine.free,
        cost: engine.cost,
        connected,
        missing: missingVoiceKeys(engine),
        keyPage: engine.keyPage,
        models: models.map(({ id, label, voices }) => ({ id, label, voices })),
        ...(error ? { error } : {}),
      }
    }),
  )
  const summary = (resolved: ResolvedVoice | { error: string }) =>
    'error' in resolved ? null : { engine: resolved.engine.id, model: resolved.model.id, voice: resolved.voice.id }
  const auto = await resolveVoiceEngine({}, AUTO_VOICE_CHOICE, io)
  const next = await resolveVoiceEngine({}, choice, io)
  return {
    engines,
    choice,
    auto: summary(auto),
    next: 'error' in next ? null : { ...summary(next)!, how: next.how },
  }
}

/** The report as the text a model reads and relays. */
export function formatVoiceEngines(report: VoiceEnginesReport): string {
  const lines = ['Voice engines:']
  for (const engine of report.engines) {
    const state = engine.connected ? 'connected' : `not connected, needs ${engine.missing.join(' + ')} from ${engine.keyPage}`
    lines.push(`- ${engine.label} [id ${engine.id}; ${engine.free ? 'free' : 'paid'}; ${state}]: ${engine.cost}.`)
    if (engine.error) lines.push(`  Its models could not be listed: ${engine.error}`)
    for (const model of engine.models) {
      const voices = model.voices.slice(0, 10).map(voice => voice.label).join(', ')
      lines.push(`  ${model.label} = ${model.id}: ${model.voices.length} voices — ${voices}${model.voices.length > 10 ? ', …' : ''}`)
    }
  }
  if (report.next) {
    const engine = report.engines.find(e => e.id === report.next!.engine)
    const model = engine?.models.find(m => m.id === report.next!.model)
    const how = report.next.how === 'saved' ? 'chosen in Settings → Voices' : 'Auto, free first'
    lines.push(`Next speech: ${engine?.label ?? report.next.engine}, ${model?.label ?? report.next.model}, voice ${report.next.voice} (${how}).`)
  } else {
    lines.push('', howToConnectVoice())
  }
  return lines.join('\n')
}

// ── saving ───────────────────────────────────────────────────────────────────

/** Where speech goes when nothing says otherwise. */
export function audioDir(): string {
  return join(getConfigHomeDir(), 'audio')
}

async function isDirectory(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isDirectory()
  } catch {
    return false
  }
}

export async function saveSpeech(
  bytes: Uint8Array,
  extension: SpeechResult['extension'],
  // offRecord: spoken in a chat off the record (board "Off the record" v3, T7a): a plain name, none of its words.
  options: { saveTo?: string; text: string; now: Date; baseDir?: string; offRecord?: boolean },
): Promise<string> {
  const name = `${stamp(options.now)}-${options.offRecord ? 'speech' : slug(options.text)}${extension}`
  const saveTo = options.saveTo?.trim()
  let target: string
  if (!saveTo) target = await freePath(resolve(options.baseDir ?? audioDir(), name))
  else if ((await isDirectory(saveTo)) || /[\\/]$/.test(saveTo)) target = await freePath(resolve(saveTo, name))
  // A file named on purpose is written where it was named, as Write would.
  else target = resolve(extname(saveTo) ? saveTo : `${saveTo}${extension}`)
  await mkdir(dirname(target), { recursive: true })
  await writeFile(target, bytes)
  return target
}

// ── speaking ─────────────────────────────────────────────────────────────────

export type MakeSpeechInput = {
  text: string
  voice?: string
  engine?: string
  model?: string
  saveTo?: string
}

type Spoken = { engine: VoiceEngine; model: VoiceModel; voice: Voice; audio: Uint8Array; extension: SpeechResult['extension']; notes: string[] }

/** Speaks with an engine already chosen: the audio, kept in memory. */
async function speakWith(resolved: ResolvedVoice, text: string, io: VoiceIO): Promise<Spoken> {
  const { engine, model, voice } = resolved
  if (!isVoiceEngineConnected(engine)) {
    throw new VoiceError(`${engine.label} is not connected: it needs ${missingVoiceKeys(engine).join(' + ')} from ${engine.keyPage}.`)
  }
  const result = await engine.run({ text, voice: voice.id, model }, io)
  if (result.audio.length === 0) throw new VoiceError(`${engine.label} finished but sent no audio.`)
  return { engine, model, voice, audio: result.audio, extension: result.extension, notes: [...resolved.notes, ...result.notes] }
}

export async function makeSpeech(
  input: MakeSpeechInput,
  options: { signal?: AbortSignal; io?: VoiceIO; now?: Date; baseDir?: string; choice?: VoiceChoice; offRecord?: boolean } = {},
): Promise<{ engine: VoiceEngine; model: VoiceModel; voice: Voice; file: string; seconds?: number; notes: string[] }> {
  const text = input.text.trim()
  if (!text) throw new VoiceError('There is nothing to say: the text is empty.')
  const io = options.io ?? realIO(options.signal)
  const resolved = await resolveVoiceEngine(
    { engine: input.engine, model: input.model, voice: input.voice },
    options.choice ?? readVoiceChoice(),
    io,
  )
  if ('error' in resolved) throw new VoiceError(resolved.error)
  const { engine, model, voice, audio, extension, notes } = await speakWith(resolved, text, io)
  const file = await saveSpeech(audio, extension, {
    saveTo: input.saveTo,
    text,
    now: options.now ?? new Date(),
    baseDir: options.baseDir,
    offRecord: options.offRecord,
  })
  const seconds = extension === '.wav' ? Math.round(wavSeconds(audio) * 10) / 10 : undefined
  return { engine, model, voice, file, ...(seconds !== undefined ? { seconds } : {}), notes }
}

// ── reading an answer aloud ──────────────────────────────────────────────────
// The speaker under an answer in Golaam-Web. It speaks with the voice picked
// in Settings → Voices; on Auto, or when that pick cannot speak, the page uses
// the computer's own voice (free, private, instant). Nothing is saved: the
// audio goes straight back to the page, so a chat off the record leaves none.

/** Longest piece the page sends at once: an answer goes a few sentences at a time. */
export const READ_ALOUD_MAX_CHARS = 2_000

export type ReadAloud =
  /** The computer's own voice reads it; `why` when a picked engine could not. */
  | { use: 'computer'; why?: string }
  /** A paid engine: the page asks once before anything is spent. */
  | { use: 'ask'; engine: { id: VoiceEngineId; label: string; cost: string } }
  | { use: 'engine'; engine: VoiceEngine; model: VoiceModel; voice: Voice; audio: Uint8Array; extension: SpeechResult['extension'] }

export async function readAloud(
  text: string,
  options: { paid?: readonly string[]; signal?: AbortSignal; io?: VoiceIO; choice?: VoiceChoice } = {},
): Promise<ReadAloud> {
  const said = text.trim()
  if (!said) throw new VoiceError('There is nothing to say: the text is empty.')
  if (said.length > READ_ALOUD_MAX_CHARS) throw new VoiceError(`At most ${READ_ALOUD_MAX_CHARS} characters at a time.`)
  const choice = options.choice ?? readVoiceChoice()
  // Auto would send every answer to whichever engine has a key, using up the
  // allowance meant for pictures too: only a voice picked by name reads answers.
  if (choice.engine === 'auto') return { use: 'computer' }
  // Not connected: Auto would choose another engine, which is not what was picked.
  const picked = voiceEngine(choice.engine)
  if (!picked || !isVoiceEngineConnected(picked)) return { use: 'computer', why: `${picked?.label ?? choice.engine} is not connected.` }
  const io = options.io ?? realIO(options.signal)
  const resolved = await resolveVoiceEngine({}, choice, io)
  if ('error' in resolved) return { use: 'computer', why: resolved.error }
  const { engine } = resolved
  if (!engine.free && !options.paid?.includes(engine.id)) {
    return { use: 'ask', engine: { id: engine.id, label: engine.label, cost: engine.cost } }
  }
  try {
    const spoken = await speakWith(resolved, said, io)
    return { use: 'engine', engine, model: spoken.model, voice: spoken.voice, audio: spoken.audio, extension: spoken.extension }
  } catch (error) {
    if (options.signal?.aborted || io.signal?.aborted) throw error
    return { use: 'computer', why: `${engine.label} could not speak: ${error instanceof Error ? error.message : String(error)}` }
  }
}
