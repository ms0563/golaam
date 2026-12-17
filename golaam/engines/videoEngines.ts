import { readFileSync } from 'node:fs'
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises'
import { basename, dirname, extname, join, resolve } from 'node:path'
import { getConfigHomeDir, homeKey } from './home.ts'
import { enginesPath, freePath, slug, stamp } from './pictureEngines.ts'

// ─────────────────────────────────────────────────────────────────────────────
// Video engines: the Engines lane of "one road", for video
// ─────────────────────────────────────────────────────────────────────────────
// The same shape as pictureEngines.ts — one list, a saved choice, Auto — with
// one difference: no model is written here. Video models arrive and change
// price every few weeks, so each engine asks its own catalogue, live, and the
// prices shown are the catalogue's, never a table in this file.
//
// Choosing, highest first:
//   1. what this request asked for        (MakeVideo's engine / model)
//   2. the saved choice                    (Settings → Videos → engines.json)
//   3. Auto: the first connected engine, its cheapest model
//
// Every engine is paid — no free video API exists (September 2026: Cloudflare
// has no video models, Gemini's API has no free Veo tier) — so MakeVideo asks
// before each one and quotes the price.
// ─────────────────────────────────────────────────────────────────────────────

export type VideoEngineId = 'openrouter' | 'gemini'

export const VIDEO_SHAPES = ['landscape', 'portrait', 'square'] as const
export type VideoShape = (typeof VIDEO_SHAPES)[number]

const ASPECT: Record<VideoShape, string> = { landscape: '16:9', portrait: '9:16', square: '1:1' }

export type VideoModel = {
  id: string
  label: string
  /** Clip lengths it makes, in seconds, shortest first. */
  durations: number[]
  aspectRatios: string[]
  resolutions: string[]
  /** The frames a picture may be given for, as the catalogue lists them: "first_frame", "last_frame". */
  frameImages: string[]
  /** Can make sound with the picture. */
  audio: boolean
  /** US dollars per second, silent, at its cheapest setting. Undefined when priced another way. */
  perSecond?: number
  /** US dollars per second when the clip starts from a picture, where that is priced apart. */
  perSecondFromImage?: number
  /** One line a person can read: what it costs. */
  pricing: string
}

export type VideoRequest = {
  prompt: string
  seconds: number
  shape: VideoShape
  audio: boolean
  model: VideoModel
  /** A picture the clip starts from, ready to send. */
  image?: StartingImage
}

/** A picture on this computer, as the data URL a video request carries. */
export type StartingImage = { dataUrl: string; name: string }

export type VideoResult = { video: Uint8Array; seconds: number; notes: string[] }

export type VideoIO = {
  fetch: typeof fetch
  key: (name: string) => string
  sleep: (ms: number) => Promise<void>
  now: () => number
  signal?: AbortSignal
}

export type VideoEngine = {
  id: VideoEngineId
  label: string
  /** One line a person can act on: what it costs. */
  cost: string
  /** Environment variables that must all be set. */
  keys: readonly string[]
  keyPage: string
  /** Where credit is added, named when a request fails for want of it. */
  creditPage: string
  /** The engine's own catalogue, asked live. */
  listModels: (io: VideoIO) => Promise<VideoModel[]>
  /** Its model list needs no key (OpenRouter's is public): shown before it is connected. */
  publicModels?: boolean
  run: (request: VideoRequest, io: VideoIO) => Promise<VideoResult>
}

export class VideoError extends Error {}

const POLL_MS = 5_000
const RUN_TIMEOUT_MS = 15 * 60_000
const MODELS_TTL_MS = 10 * 60_000

// ── keys ─────────────────────────────────────────────────────────────────────

// golaam-next: the environment, else its own key file (home.ts).
function envKey(name: string): string {
  return homeKey(name)
}

// Read at call time: .env loading and /provider setkey change the environment
// after this module loads.
let readKey: (name: string) => string = envKey

function realIO(signal?: AbortSignal): VideoIO {
  return {
    fetch: globalThis.fetch,
    key: name => readKey(name),
    sleep: ms => new Promise(done => setTimeout(done, ms)),
    now: () => Date.now(),
    signal,
  }
}

// ── errors ───────────────────────────────────────────────────────────────────

function describe(value: unknown): string | undefined {
  if (typeof value === 'string') return value
  if (value && typeof value === 'object' && 'message' in value && typeof value.message === 'string') {
    return value.message
  }
  return value === undefined || value === null ? undefined : JSON.stringify(value)
}

async function failure(engine: VideoEngine, res: Response): Promise<VideoError> {
  const body = (await res.text().catch(() => '')).trim()
  let said = body
  try {
    const json = JSON.parse(body) as { error?: unknown; message?: unknown }
    said = describe(json.error) ?? describe(json.message) ?? body
  } catch {
    // Not JSON: use it as it is.
  }
  said = said.replace(/\s+/g, ' ').slice(0, 300)
  if (res.status === 402) {
    return new VideoError(
      `${engine.label} has no credit left for this (HTTP 402). Add credit at ${engine.creditPage}, then ask again. ` +
        `${engine.label} said: ${said}`,
    )
  }
  if (res.status === 401 || res.status === 403) {
    return new VideoError(`${engine.label} rejected the key (HTTP ${res.status}): ${said}`)
  }
  if (res.status === 429) return new VideoError(`${engine.label} is busy or rate-limited right now (HTTP 429): ${said}`)
  if (/nsfw|unsafe|safety|moderation|flagged/i.test(said)) {
    return new VideoError(
      `${engine.label}'s safety filter refused this video. Describe the scene differently and try again. ` +
        `${engine.label} said: ${said}`,
    )
  }
  return new VideoError(`${engine.label} failed (HTTP ${res.status}): ${said}`)
}

// ── OpenRouter ───────────────────────────────────────────────────────────────

function dollars(value: number): string {
  return `$${Number(value.toFixed(3))}`
}

/**
 * A model's price per second from OpenRouter's `pricing_skus`. Silent
 * text-to-video at its cheapest resolution is the figure Auto compares; with
 * sound is quoted beside it. Measured shapes, September 2026: Veo prices
 * `duration_seconds_without_audio[_720p]`, Kling `duration_seconds` and
 * per-resolution `text_to_video_duration_seconds_*`, Seedance `video_tokens`.
 */
export function openRouterPricing(skus: Record<string, unknown> | undefined): {
  perSecond?: number
  perSecondFromImage?: number
  pricing: string
} {
  const prices = Object.entries(skus ?? {})
    .map(([name, value]) => [name, Number(value)] as const)
    .filter(([, value]) => Number.isFinite(value) && value > 0)
  const perSecond = (names: (name: string) => boolean) => {
    const found = prices.filter(([name]) => names(name)).map(([, value]) => value)
    return found.length ? Math.min(...found) : undefined
  }
  const silent = perSecond(
    name => name.includes('duration_seconds') && !name.includes('with_audio') && !name.includes('image_to_video'),
  )
  const withSound = perSecond(name => name.includes('duration_seconds') && name.includes('with_audio'))
  // Starting from a picture is priced apart on the models that offer it
  // (`image_to_video_duration_seconds_720p` and friends).
  const fromImage = perSecond(name => name.includes('image_to_video') && name.includes('duration_seconds'))
  if (silent === undefined && withSound === undefined && fromImage === undefined) {
    return { pricing: 'priced per video token; the result says what it cost' }
  }
  const cheapest = silent ?? withSound ?? fromImage!
  return {
    perSecond: cheapest,
    ...(fromImage !== undefined ? { perSecondFromImage: fromImage } : {}),
    pricing:
      `${dollars(cheapest)}/s` +
      `${silent !== undefined && withSound !== undefined ? `, ${dollars(withSound)}/s with sound` : ''}` +
      `${fromImage !== undefined ? `, ${dollars(fromImage)}/s from a picture` : ''}`,
  }
}

type OpenRouterVideoModel = {
  id?: unknown
  name?: unknown
  supported_durations?: unknown
  supported_aspect_ratios?: unknown
  supported_resolutions?: unknown
  supported_frame_images?: unknown
  generate_audio?: unknown
  pricing_skus?: Record<string, unknown>
}

const strings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []

/** Priced models cheapest first, then the rest by name: the order the picker shows. */
function byPrice(a: VideoModel, b: VideoModel): number {
  if (a.perSecond !== undefined && b.perSecond !== undefined) return a.perSecond - b.perSecond
  if (a.perSecond !== undefined) return -1
  if (b.perSecond !== undefined) return 1
  return a.label.localeCompare(b.label)
}

async function listOpenRouterModels(io: VideoIO): Promise<VideoModel[]> {
  const key = io.key('OPENROUTER_API_KEY')
  const res = await io.fetch('https://openrouter.ai/api/v1/videos/models', {
    headers: key ? { Authorization: `Bearer ${key}` } : {},
    signal: io.signal,
  })
  if (!res.ok) throw await failure(VIDEO_ENGINES[0]!, res)
  const json = (await res.json()) as { data?: unknown } | unknown[]
  const list = Array.isArray(json) ? json : Array.isArray(json?.data) ? json.data : []
  return list
    .flatMap(raw => {
      const m = raw as OpenRouterVideoModel
      const durations = (Array.isArray(m.supported_durations) ? m.supported_durations : [])
        .filter((n): n is number => typeof n === 'number' && n > 0)
        .sort((a, b) => a - b)
      // No durations: an editor, an upscaler or an avatar, not text-to-video.
      if (typeof m.id !== 'string' || durations.length === 0) return []
      const { perSecond, perSecondFromImage, pricing } = openRouterPricing(m.pricing_skus)
      const name = typeof m.name === 'string' ? m.name : m.id
      return [
        {
          id: m.id,
          // "Google: Veo 3.1 Lite" reads as "Veo 3.1 Lite (Google)" in a list.
          label: name.replace(/^([^:]+):\s*(.+)$/, '$2 ($1)'),
          durations,
          aspectRatios: strings(m.supported_aspect_ratios),
          resolutions: strings(m.supported_resolutions),
          frameImages: strings(m.supported_frame_images),
          audio: m.generate_audio === true,
          ...(perSecond !== undefined ? { perSecond } : {}),
          ...(perSecondFromImage !== undefined ? { perSecondFromImage } : {}),
          pricing,
        },
      ]
    })
    .sort(byPrice)
}

/** The supported clip length nearest to what was asked. */
export function clipSeconds(model: VideoModel, wanted: number): number {
  return model.durations.reduce(
    (best, n) => (Math.abs(n - wanted) < Math.abs(best - wanted) ? n : best),
    model.durations[0] ?? wanted,
  )
}

type OpenRouterJob = {
  id?: string
  polling_url?: string
  status?: string
  unsigned_urls?: string[]
  usage?: { cost?: number }
  error?: unknown
}

async function runOpenRouter(request: VideoRequest, io: VideoIO): Promise<VideoResult> {
  const engine = VIDEO_ENGINES[0]!
  const { model } = request
  const notes: string[] = []
  const seconds = clipSeconds(model, request.seconds)
  if (seconds !== request.seconds) {
    notes.push(`${model.label} makes ${model.durations.join(', ')}-second clips, so it made ${seconds} seconds.`)
  }
  const wanted = ASPECT[request.shape]
  const aspect = !model.aspectRatios.length || model.aspectRatios.includes(wanted) ? wanted : model.aspectRatios[0]!
  if (aspect !== wanted) notes.push(`${model.label} has no ${wanted} shape, so it made ${aspect}.`)
  // 720p where offered: sharp enough for a phone screen, and the cheaper tier.
  const resolution = model.resolutions.includes('720p') ? '720p' : model.resolutions[0]
  const audio = request.audio && model.audio
  if (request.audio && !model.audio) notes.push(`${model.label} makes no sound, so the clip is silent.`)
  // A picture the clip starts from. The catalogue says which models take one
  // (supported_frame_images), and OpenRouter takes it as a chat-style image
  // part with the frame it belongs to named.
  const startsFrom = request.image && model.frameImages.includes('first_frame') ? request.image : undefined
  if (request.image && !startsFrom) {
    notes.push(`${model.label} cannot start from a picture, so ${request.image.name} was not sent.`)
  }

  const auth = { Authorization: `Bearer ${io.key('OPENROUTER_API_KEY')}` }
  const submitted = await io.fetch('https://openrouter.ai/api/v1/videos', {
    method: 'POST',
    headers: { ...auth, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: model.id,
      prompt: request.prompt,
      duration: seconds,
      aspect_ratio: aspect,
      ...(resolution ? { resolution } : {}),
      ...(startsFrom
        ? { frame_images: [{ type: 'image_url', image_url: { url: startsFrom.dataUrl }, frame_type: 'first_frame' }] }
        : {}),
      generate_audio: audio,
    }),
    signal: io.signal,
  })
  if (!submitted.ok) throw await failure(engine, submitted)
  const job = (await submitted.json()) as OpenRouterJob
  if (!job.id) throw new VideoError(`OpenRouter took the request but gave no job id: ${JSON.stringify(job).slice(0, 300)}`)

  // A video takes one to several minutes. OpenRouter answers at once with a
  // job, and the finished file is fetched once it says "completed".
  const pollUrl = job.polling_url ?? `https://openrouter.ai/api/v1/videos/${job.id}`
  const deadline = io.now() + RUN_TIMEOUT_MS
  let state = job
  while (state.status !== 'completed') {
    if (state.status && ['failed', 'cancelled', 'canceled', 'expired', 'error'].includes(state.status)) {
      throw new VideoError(`OpenRouter could not make the video: ${describe(state.error) ?? state.status}.`)
    }
    if (io.now() > deadline) {
      throw new VideoError(
        `OpenRouter had not finished the video after ${RUN_TIMEOUT_MS / 60_000} minutes (job ${job.id}). ` +
          'It may still finish on its side; nothing was saved here.',
      )
    }
    await io.sleep(POLL_MS)
    const polled = await io.fetch(pollUrl, { headers: auth, signal: io.signal })
    if (!polled.ok) throw await failure(engine, polled)
    state = (await polled.json()) as OpenRouterJob
  }

  const url = state.unsigned_urls?.[0] ?? `https://openrouter.ai/api/v1/videos/${job.id}/content?index=0`
  const file = await io.fetch(url, { headers: auth, signal: io.signal })
  if (!file.ok) throw await failure(engine, file)
  const video = new Uint8Array(await file.arrayBuffer())
  if (video.length === 0) throw new VideoError('OpenRouter finished the video but sent an empty file.')
  // Every job states its own price; quoting it beats any estimate made here.
  if (typeof state.usage?.cost === 'number') notes.push(`OpenRouter charged $${state.usage.cost.toFixed(2)}.`)
  return { video, seconds, notes }
}

// ── Google Gemini (Veo) ──────────────────────────────────────────────────────

/**
 * What a second of Veo costs, at 720p, from ai.google.dev/pricing (September
 * 2026): Veo 3.1 $0.40, Fast $0.10, Lite $0.05, sound included. Google's model
 * list publishes no price, and Golaam must say what a video will cost before
 * making it, so the figure is kept here — dated, and beside the page it came
 * from — rather than guessed. A model Google adds later is still offered; it
 * simply says it is priced by Google until the number is checked.
 */
const VEO_PER_SECOND: Record<string, number> = {
  'veo-3.1-generate-preview': 0.4,
  'veo-3.1-fast-generate-preview': 0.1,
  'veo-3.1-lite-generate-preview': 0.05,
}

const geminiEngine = () => VIDEO_ENGINES.find(engine => engine.id === 'gemini')!

async function listGeminiVideoModels(io: VideoIO): Promise<VideoModel[]> {
  const res = await io.fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=200', {
    headers: { 'x-goog-api-key': io.key('GEMINI_API_KEY') },
    signal: io.signal,
  })
  if (!res.ok) throw await failure(geminiEngine(), res)
  const json = (await res.json()) as {
    models?: { name?: string; displayName?: string; supportedGenerationMethods?: string[] }[]
  }
  return (json.models ?? [])
    .flatMap(entry => {
      const id = (entry.name ?? '').replace(/^models\//, '')
      // A video model is one Google calls the long-running way.
      if (!/veo/i.test(id) || !(entry.supportedGenerationMethods ?? []).includes('predictLongRunning')) return []
      const perSecond = VEO_PER_SECOND[id]
      return [
        {
          id,
          label: entry.displayName ?? id,
          durations: [4, 6, 8],
          aspectRatios: ['16:9', '9:16'],
          resolutions: ['720p', '1080p'],
          // Veo starts from a picture, and can be given the last frame too.
          frameImages: ['first_frame', 'last_frame'],
          audio: true,
          ...(perSecond !== undefined ? { perSecond } : {}),
          pricing:
            perSecond !== undefined
              ? `${dollars(perSecond)}/s at 720p, sound included`
              : 'priced by Google per second; see ai.google.dev/pricing',
        },
      ]
    })
    .sort(byPrice)
}

async function runGemini(request: VideoRequest, io: VideoIO): Promise<VideoResult> {
  const engine = geminiEngine()
  const { model } = request
  const notes: string[] = []
  const seconds = clipSeconds(model, request.seconds)
  if (seconds !== request.seconds) {
    notes.push(`${model.label} makes ${model.durations.join(', ')}-second clips, so it made ${seconds} seconds.`)
  }
  const wanted = ASPECT[request.shape]
  const aspect = model.aspectRatios.includes(wanted) ? wanted : model.aspectRatios[0]!
  if (aspect !== wanted) notes.push(`${model.label} has no ${wanted} shape, so it made ${aspect}.`)
  if (!request.audio) notes.push(`${model.label} makes its own sound, and its price includes it.`)

  const key = io.key('GEMINI_API_KEY')
  const instance: Record<string, unknown> = { prompt: request.prompt }
  if (request.image) {
    // Gemini takes the picture itself, not a link: the same bytes, its own shape.
    const [, mimeType = 'image/png', data = ''] = /^data:([^;]+);base64,(.*)$/s.exec(request.image.dataUrl) ?? []
    instance.image = { inlineData: { mimeType, data } }
  }
  const started = await io.fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model.id)}:predictLongRunning`,
    {
      method: 'POST',
      headers: { 'x-goog-api-key': key, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        instances: [instance],
        parameters: { aspectRatio: aspect, durationSeconds: String(seconds), resolution: '720p' },
      }),
      signal: io.signal,
    },
  )
  if (!started.ok) throw await failure(engine, started)
  const operation = (await started.json()) as { name?: string }
  if (!operation.name) {
    throw new VideoError(`Gemini took the request but named no job: ${JSON.stringify(operation).slice(0, 300)}`)
  }

  // A video takes minutes; the operation says when it is done.
  type Operation = {
    done?: boolean
    error?: unknown
    response?: { generateVideoResponse?: { generatedSamples?: { video?: { uri?: string } }[] } }
  }
  let state: Operation = {}
  const deadline = io.now() + RUN_TIMEOUT_MS
  while (state.done !== true) {
    if (io.now() > deadline) {
      throw new VideoError(
        `Gemini had not finished the video after ${RUN_TIMEOUT_MS / 60_000} minutes (${operation.name}). ` +
          'It may still finish on its side; nothing was saved here.',
      )
    }
    await io.sleep(POLL_MS)
    const polled = await io.fetch(`https://generativelanguage.googleapis.com/v1beta/${operation.name}`, {
      headers: { 'x-goog-api-key': key },
      signal: io.signal,
    })
    if (!polled.ok) throw await failure(engine, polled)
    state = (await polled.json()) as Operation
  }
  if (state.error) throw new VideoError(`Gemini could not make the video: ${describe(state.error) ?? 'no reason given'}.`)
  const uri = state.response?.generateVideoResponse?.generatedSamples?.[0]?.video?.uri
  if (!uri) throw new VideoError(`Gemini finished but sent no video: ${JSON.stringify(state).slice(0, 300)}`)

  const file = await io.fetch(uri, { headers: { 'x-goog-api-key': key }, signal: io.signal })
  if (!file.ok) throw await failure(engine, file)
  const video = new Uint8Array(await file.arrayBuffer())
  if (video.length === 0) throw new VideoError('Gemini finished the video but sent an empty file.')
  if (model.perSecond !== undefined) {
    notes.push(`Google charges about ${dollars(model.perSecond * seconds)} for this clip.`)
  }
  return { video, seconds, notes }
}

// ── the list ─────────────────────────────────────────────────────────────────

export const VIDEO_ENGINES: readonly VideoEngine[] = [
  {
    id: 'openrouter',
    label: 'OpenRouter',
    cost: 'paid from OpenRouter credit, per second of video; each video says what it cost',
    keys: ['OPENROUTER_API_KEY'],
    keyPage: 'https://openrouter.ai/keys',
    creditPage: 'https://openrouter.ai/credits',
    listModels: listOpenRouterModels,
    publicModels: true,
    run: runOpenRouter,
  },
  {
    id: 'gemini',
    label: 'Google Gemini (Veo)',
    cost: 'paid per second of video; Veo is not on the free tier, so the key needs billing',
    keys: ['GEMINI_API_KEY'],
    keyPage: 'https://aistudio.google.com/apikey',
    creditPage: 'https://aistudio.google.com/apikey',
    listModels: listGeminiVideoModels,
    run: runGemini,
  },
]

export function videoEngine(id: string): VideoEngine | undefined {
  return VIDEO_ENGINES.find(engine => engine.id === id)
}

export function missingVideoKeys(engine: VideoEngine): string[] {
  return engine.keys.filter(name => !readKey(name))
}

export function isVideoEngineConnected(engine: VideoEngine): boolean {
  return missingVideoKeys(engine).length === 0
}

export function hasConnectedVideoEngine(): boolean {
  return VIDEO_ENGINES.some(isVideoEngineConnected)
}

const modelLists = new Map<VideoEngineId, { at: number; models: VideoModel[] }>()

/** An engine's models, asked live and kept for ten minutes. */
export async function listVideoModels(engine: VideoEngine, io: VideoIO = realIO()): Promise<VideoModel[]> {
  const kept = modelLists.get(engine.id)
  if (kept && io.now() - kept.at < MODELS_TTL_MS) return kept.models
  const models = await engine.listModels(io)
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

export type VideoChoice = { engine: VideoEngineId | 'auto'; model?: string }

export const AUTO_VIDEO_CHOICE: VideoChoice = { engine: 'auto' }

/** The `video` key of engines.json, beside `picture`. Golaam-Web's Videos tab writes it. */
export function readVideoChoice(): VideoChoice {
  try {
    const saved = (JSON.parse(readFileSync(enginesPath(), 'utf8')) as { video?: unknown })?.video as
      | { engine?: unknown; model?: unknown }
      | undefined
    const engine = saved?.engine
    if (typeof engine === 'string' && (engine === 'auto' || videoEngine(engine))) {
      const model = typeof saved?.model === 'string' && saved.model ? saved.model : undefined
      return { engine: engine as VideoChoice['engine'], ...(model ? { model } : {}) }
    }
  } catch {
    // No file, or an unreadable one: Auto is a complete answer.
  }
  return AUTO_VIDEO_CHOICE
}

// ── choosing ─────────────────────────────────────────────────────────────────

export type ResolvedVideo = {
  engine: VideoEngine
  model: VideoModel
  how: 'asked' | 'saved' | 'auto'
  notes: string[]
}

export function howToConnectVideo(): string {
  const lines = VIDEO_ENGINES.map(engine => `- ${engine.label} (${engine.cost}): ${engine.keys.join(' + ')} from ${engine.keyPage}`)
  return (
    'No video engine is connected. Every one is paid; add its key in Settings › Accounts & models on the page, ' +
    `or with /accounts in the terminal:\n${lines.join('\n')}`
  )
}

/**
 * The cheapest model with a per-second price; the first listed when none has one.
 *
 * With `fromImage`, only the models that take a starting picture are considered,
 * and they are ranked by what starting from one costs — which is a different
 * price on several models.
 */
export function cheapestVideoModel(models: readonly VideoModel[], fromImage = false): VideoModel | undefined {
  if (!fromImage) return [...models].sort(byPrice)[0]
  const price = (model: VideoModel) => model.perSecondFromImage ?? model.perSecond
  return [...models]
    .filter(model => model.frameImages.includes('first_frame'))
    .sort((a, b) => {
      const [pa, pb] = [price(a), price(b)]
      if (pa !== undefined && pb !== undefined) return pa - pb
      if (pa !== undefined) return -1
      if (pb !== undefined) return 1
      return a.label.localeCompare(b.label)
    })[0]
}

export async function resolveVideoEngine(
  asked: { engine?: string; model?: string; fromImage?: boolean } = {},
  choice: VideoChoice = readVideoChoice(),
  io: VideoIO = realIO(),
): Promise<ResolvedVideo | { error: string }> {
  const engineName = asked.engine?.trim().toLowerCase()
  const modelName = asked.model?.trim()
  const notes: string[] = []
  let engine: VideoEngine | undefined
  let how: ResolvedVideo['how'] = 'auto'

  if (engineName) {
    engine = videoEngine(engineName)
    if (!engine) {
      return {
        error: `There is no video engine called "${asked.engine}". The engines are: ${VIDEO_ENGINES.map(e => e.id).join(', ')}.`,
      }
    }
    how = 'asked'
  } else if (choice.engine !== 'auto') {
    const saved = videoEngine(choice.engine)
    if (saved && isVideoEngineConnected(saved)) {
      engine = saved
      how = 'saved'
    } else if (saved) {
      notes.push(
        `Settings choose ${saved.label} for videos, but it is not connected ` +
          `(it needs ${missingVideoKeys(saved).join(' + ')}), so Auto chose instead.`,
      )
    }
  }
  engine ??= VIDEO_ENGINES.find(isVideoEngineConnected)
  if (!engine) return { error: howToConnectVideo() }

  let models: VideoModel[]
  try {
    models = await listVideoModels(engine, io)
  } catch (error) {
    return { error: `Could not list ${engine.label}'s video models: ${error instanceof Error ? error.message : String(error)}` }
  }
  const wanted = modelName ?? (how === 'saved' ? choice.model : undefined)
  let model = wanted ? models.find(candidate => candidate.id === wanted) : undefined
  if (wanted && !model) {
    if (modelName) {
      const some = models.slice(0, 6).map(candidate => candidate.id).join(', ')
      return {
        error: `${engine.label} has no video model "${modelName}". The cheapest it has: ${some}. Use action "list" for all of them.`,
      }
    }
    notes.push(`The saved video model "${wanted}" is no longer in ${engine.label}'s list, so the cheapest was chosen.`)
  }
  model ??= cheapestVideoModel(models, asked.fromImage)
  if (!model && asked.fromImage) {
    return { error: `None of ${engine.label}'s video models can start from a picture right now.` }
  }
  if (!model) return { error: `${engine.label} lists no video models right now.` }
  return { engine, model, how: modelName ? 'asked' : how, notes }
}

// ── describing ───────────────────────────────────────────────────────────────

export type VideoEngineSummary = {
  id: VideoEngineId
  label: string
  cost: string
  connected: boolean
  /** Names of the missing variables. Never their values. */
  missing: string[]
  keyPage: string
  models: {
    id: string
    label: string
    pricing: string
    perSecond?: number
    perSecondFromImage?: number
    durations: number[]
    frameImages: string[]
    audio: boolean
  }[]
  /** Why the models could not be listed, when they could not. */
  error?: string
}

export type VideoEnginesReport = {
  engines: VideoEngineSummary[]
  choice: VideoChoice
  /** What Auto would use right now. */
  auto: { engine: VideoEngineId; model: string } | null
  /** What the next video will use when a request names nothing. */
  next: { engine: VideoEngineId; model: string; how: ResolvedVideo['how'] } | null
}

export async function describeVideoEngines(
  choice: VideoChoice = readVideoChoice(),
  io: VideoIO = realIO(),
): Promise<VideoEnginesReport> {
  const engines = await Promise.all(
    VIDEO_ENGINES.map(async (engine): Promise<VideoEngineSummary> => {
      let models: VideoModel[] = []
      let error: string | undefined
      try {
        // Not connected and its list not public: never asked with an empty key (Google answered 403,
        // shown in Settings as if a key were wrong, break-it M6). It shows how to connect instead.
        if (isVideoEngineConnected(engine) || engine.publicModels) models = await listVideoModels(engine, io)
      } catch (caught) {
        error = caught instanceof Error ? caught.message : String(caught)
      }
      return {
        id: engine.id,
        label: engine.label,
        cost: engine.cost,
        connected: isVideoEngineConnected(engine),
        missing: missingVideoKeys(engine),
        keyPage: engine.keyPage,
        models: models.map(({ id, label, pricing, perSecond, perSecondFromImage, durations, frameImages, audio }) => ({
          id,
          label,
          pricing,
          ...(perSecond !== undefined ? { perSecond } : {}),
          ...(perSecondFromImage !== undefined ? { perSecondFromImage } : {}),
          durations,
          frameImages,
          audio,
        })),
        ...(error ? { error } : {}),
      }
    }),
  )
  const auto = await resolveVideoEngine({}, AUTO_VIDEO_CHOICE, io)
  const next = await resolveVideoEngine({}, choice, io)
  return {
    engines,
    choice,
    auto: 'error' in auto ? null : { engine: auto.engine.id, model: auto.model.id },
    next: 'error' in next ? null : { engine: next.engine.id, model: next.model.id, how: next.how },
  }
}

/** The report as the text a model reads and relays. */
export function formatVideoEngines(report: VideoEnginesReport): string {
  const lines = ['Video engines (all paid):']
  for (const engine of report.engines) {
    const state = engine.connected ? 'connected' : `not connected, needs ${engine.missing.join(' + ')} from ${engine.keyPage}`
    lines.push(`- ${engine.label} [id ${engine.id}; ${state}]: ${engine.cost}.`)
    if (engine.error) lines.push(`  Its models could not be listed: ${engine.error}`)
    else {
      lines.push(`  ${engine.models.length} models, cheapest first:`)
      for (const model of engine.models.slice(0, 10)) {
        lines.push(
          `  ${model.label} = ${model.id}: ${model.pricing}; ${model.durations.join('/')} s` +
            `${model.audio ? '; can add sound' : ''}${model.frameImages.includes('first_frame') ? '; can start from a picture' : ''}`,
        )
      }
      if (engine.models.length > 10) lines.push(`  …and ${engine.models.length - 10} more.`)
    }
  }
  if (report.next) {
    const engine = report.engines.find(e => e.id === report.next!.engine)
    const model = engine?.models.find(m => m.id === report.next!.model)
    const how = report.next.how === 'saved' ? 'chosen in Settings → Videos' : 'Auto, cheapest model'
    lines.push(
      `Next video: ${engine?.label ?? report.next.engine}, ${model?.label ?? report.next.model} (${how}; ${model?.pricing ?? 'paid'}). ` +
        'Say what it will cost before making one.',
    )
  } else {
    lines.push('', howToConnectVideo())
  }
  return lines.join('\n')
}

// ── saving ───────────────────────────────────────────────────────────────────

/** Where a video goes when nothing says otherwise. Golaam-Web plays videos found there. */
export function videosDir(): string {
  return join(getConfigHomeDir(), 'videos')
}

/** The container, from the magic bytes: an ISO box ("ftyp") or Matroska/WebM. */
export function videoExtension(bytes: Uint8Array): '.mp4' | '.webm' {
  if (bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) return '.webm'
  return '.mp4'
}

async function isDirectory(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isDirectory()
  } catch {
    return false
  }
}

export async function saveVideo(
  bytes: Uint8Array,
  // offRecord: made in a chat off the record (board "Off the record" v3, T7a): a plain name, none of its words.
  options: { saveTo?: string; prompt: string; now: Date; baseDir?: string; offRecord?: boolean },
): Promise<string> {
  const name = `${stamp(options.now)}-${options.offRecord ? 'video' : slug(options.prompt)}${videoExtension(bytes)}`
  const saveTo = options.saveTo?.trim()
  let target: string
  if (!saveTo) target = await freePath(resolve(options.baseDir ?? videosDir(), name))
  else if ((await isDirectory(saveTo)) || /[\\/]$/.test(saveTo)) target = await freePath(resolve(saveTo, name))
  // A file named on purpose is written where it was named, as Write would.
  else target = resolve(extname(saveTo) ? saveTo : `${saveTo}${videoExtension(bytes)}`)
  await mkdir(dirname(target), { recursive: true })
  await writeFile(target, bytes)
  return target
}

// ── making ───────────────────────────────────────────────────────────────────

export type MakeVideoInput = {
  prompt: string
  seconds?: number
  shape?: VideoShape
  audio?: boolean
  /** A picture on this computer the clip starts from. */
  image?: string
  engine?: string
  model?: string
  saveTo?: string
}

/** What a clip may start from: the types every engine here accepts. */
const STARTING_IMAGE_TYPES: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
}

/**
 * A picture on this computer as the data URL a video request carries.
 *
 * Read here rather than handed a URL: the picture the user means is a file they
 * already have (a product photo from Studio, say), and no engine can fetch a
 * path from this machine.
 */
export async function readStartingImage(path: string): Promise<StartingImage> {
  const file = resolve(path)
  const mime = STARTING_IMAGE_TYPES[extname(file).toLowerCase()]
  if (!mime) {
    throw new VideoError(`A clip can start from a PNG, JPEG or WebP picture; ${basename(file)} is none of those.`)
  }
  let bytes: Buffer
  try {
    bytes = await readFile(file)
  } catch {
    throw new VideoError(`There is no picture at ${file}.`)
  }
  return { dataUrl: `data:${mime};base64,${bytes.toString('base64')}`, name: basename(file) }
}

export async function makeVideo(
  input: MakeVideoInput,
  options: { signal?: AbortSignal; io?: VideoIO; now?: Date; baseDir?: string; offRecord?: boolean } = {},
): Promise<{ engine: VideoEngine; model: VideoModel; file: string; seconds: number; notes: string[] }> {
  const io = options.io ?? realIO(options.signal)
  // Read before anything is chosen: a picture that cannot be used should stop
  // the request, not a paid job half way through it.
  const image = input.image ? await readStartingImage(input.image) : undefined
  const resolved = await resolveVideoEngine(
    { engine: input.engine, model: input.model, fromImage: Boolean(image) },
    readVideoChoice(),
    io,
  )
  if ('error' in resolved) throw new VideoError(resolved.error)
  const { engine, model } = resolved
  if (!isVideoEngineConnected(engine)) {
    throw new VideoError(`${engine.label} is not connected: it needs ${missingVideoKeys(engine).join(' + ')} from ${engine.keyPage}.`)
  }
  const result = await engine.run(
    {
      prompt: input.prompt,
      seconds: input.seconds ?? 5,
      shape: input.shape ?? 'landscape',
      audio: input.audio ?? false,
      model,
      ...(image ? { image } : {}),
    },
    io,
  )
  const file = await saveVideo(result.video, {
    saveTo: input.saveTo,
    prompt: input.prompt,
    now: options.now ?? new Date(),
    baseDir: options.baseDir,
    offRecord: options.offRecord,
  })
  return { engine, model, file, seconds: result.seconds, notes: [...resolved.notes, ...result.notes] }
}
