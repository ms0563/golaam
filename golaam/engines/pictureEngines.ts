import { readFileSync } from 'node:fs'
import { mkdir, stat, writeFile } from 'node:fs/promises'
import { type MediaSidecar, writeMediaSidecar } from './mediaSidecar.ts'
import { basename, dirname, extname, join, resolve, sep } from 'node:path'
import { getConfigHomeDir, homeKey } from './home.ts'

// ─────────────────────────────────────────────────────────────────────────────
// Picture engines: the Engines lane of "one road", for pictures
// ─────────────────────────────────────────────────────────────────────────────
// Everything that can make a picture, as data: what connects it, whether it is
// free, which models it offers, how to call it. Chat (the MakePicture tool),
// Studio's commands and Golaam-Web's picker all read this one list, so adding
// an engine is one entry here.
//
// It replaces studio/helpers/generate.py, which held the only copy of "which
// service, in which order", repeated as prose in three Studio commands and
// reachable from nowhere but Studio.
//
// Choosing an engine, highest first:
//   1. what this request asked for        (MakePicture's engine / model)
//   2. the saved choice                    (Studio settings → engines.json)
//   3. Auto: the first connected engine, free ones first
// ─────────────────────────────────────────────────────────────────────────────

export type PictureEngineId = 'cloudflare' | 'gemini' | 'openrouter' | 'openai' | 'fal'

export const PICTURE_SHAPES = ['square', 'landscape', 'portrait', 'wide', 'tall'] as const
export type PictureShape = (typeof PICTURE_SHAPES)[number]

/** Each shape as an aspect ratio, in the vocabulary Gemini and OpenRouter take. */
const ASPECT: Record<PictureShape, string> = {
  square: '1:1',
  landscape: '3:2',
  portrait: '2:3',
  wide: '16:9',
  tall: '9:16',
}

/**
 * Each shape in pixels, for engines that take a width and height. About one
 * megapixel and multiples of 16: the budget FLUX is trained around, and the
 * size Cloudflare's per-tile pricing was measured at.
 */
const PIXELS: Record<PictureShape, readonly [number, number]> = {
  square: [1024, 1024],
  landscape: [1248, 832],
  portrait: [832, 1248],
  wide: [1344, 768],
  tall: [768, 1344],
}

export type PictureModel = {
  id: string
  label: string
  /**
   * Cloudflare's models take three request shapes: FLUX.2 a multipart form,
   * the rest JSON, and Phoenix answers with the JPEG itself rather than JSON.
   * Read off each model's schema endpoint, not guessed.
   */
  request?: 'form' | 'json'
  /** Ignores width and height: every picture comes back 1024×1024. */
  squareOnly?: boolean
  /** Takes a list of things to leave out. */
  negative?: boolean
}

export type EngineRequest = {
  prompt: string
  avoid: string
  shape: PictureShape
  count: number
  model: PictureModel
}

export type EngineResult = { images: Uint8Array[]; notes: string[] }

export type EngineIO = {
  fetch: typeof fetch
  signal?: AbortSignal
  key: (name: string) => string
}

export type PictureEngine = {
  id: PictureEngineId
  label: string
  /** Makes pictures within a daily allowance, with no card on file. */
  free: boolean
  /** One line a person can act on: what it costs, or allows. */
  cost: string
  /** Environment variables that must all be set. */
  keys: readonly string[]
  keyPage: string
  /**
   * The models tested here, the first of them the default. What an engine
   * offers beyond these comes from `listModels`, live; these stay the default
   * and the fallback when its catalogue cannot be reached.
   */
  models: readonly PictureModel[]
  /** The engine's own catalogue, asked live. */
  listModels?: (io: EngineIO) => Promise<PictureModel[]>
  /**
   * A model asked for by id though `models` does not name it: how to call it,
   * or undefined when the id is not one of this engine's kind. What lets a
   * model picked from the live list be used.
   */
  modelFor?: (id: string) => PictureModel | undefined
  run: (request: EngineRequest, io: EngineIO) => Promise<EngineResult>
}

export class PictureError extends Error {}

const RUN_TIMEOUT_MS = 180_000

// ── keys ─────────────────────────────────────────────────────────────────────

// golaam-next: the environment, else its own key file (home.ts).
function envKey(name: string): string {
  return homeKey(name)
}

// Read at call time, never captured: .env loading and /provider setkey both
// change the environment after this module loads.
let readKey: (name: string) => string = envKey

export const __testing = {
  setKeyReader(reader?: (name: string) => string): void {
    readKey = reader ?? envKey
  },
  forgetModelLists(): void {
    liveLists.clear()
  },
}

// ── talking to engines ───────────────────────────────────────────────────────

function withAvoid(request: EngineRequest): string {
  // For models that follow instructions. Diffusion models do the opposite —
  // they read the nouns and draw them — so those never get this; see
  // runCloudflare.
  return request.avoid ? `${request.prompt}\n\nDo not include: ${request.avoid}.` : request.prompt
}

async function failure(engine: string, res: Response): Promise<PictureError> {
  const body = (await res.text().catch(() => '')).trim()
  let detail: unknown = body
  try {
    const json = JSON.parse(body) as Record<string, unknown> & {
      error?: { message?: string } | string
      errors?: { message?: string }[]
    }
    detail =
      (typeof json.error === 'object' ? json.error?.message : json.error) ??
      json.errors?.[0]?.message ??
      json.detail ??
      json.message ??
      body
  } catch {
    // Not JSON — an HTML error page or plain text. Use it as it is.
  }
  const said = (typeof detail === 'string' ? detail : JSON.stringify(detail))
    .replace(/\s+/g, ' ')
    .slice(0, 300)

  if (res.status === 401 || res.status === 403) {
    return new PictureError(`${engine} rejected the key (HTTP ${res.status}): ${said}`)
  }
  if (res.status === 429) {
    // Measured on a real key, September 2026: every Gemini picture model
    // answers 429 with "free_tier_requests, limit: 0". That is not a busy
    // server to wait out; the free tier simply has no picture allowance.
    if (/free_tier/.test(body) && /limit: 0\b/.test(body)) {
      return new PictureError(
        `${engine}: this key's free tier allows no pictures at all — the key needs billing turned on. ${said}`,
      )
    }
    return new PictureError(`${engine} is out of quota or rate-limited right now (HTTP 429): ${said}`)
  }
  if (/nsfw|unsafe|safety|flagged/i.test(said)) {
    // These filters misfire, on product-photography wording above all, and the
    // refusal reads like a configuration problem unless it is named.
    return new PictureError(
      `${engine}'s safety filter refused this picture. That is usually a false positive: try again, ` +
        `or describe the scene differently (words like "bare", "nude" or "skin" set it off). ` +
        `${engine} said: ${said}`,
    )
  }
  return new PictureError(`${engine} failed (HTTP ${res.status}): ${said}`)
}

async function imageFrom(engine: string, res: Response): Promise<Uint8Array> {
  if ((res.headers.get('content-type') ?? '').startsWith('image/')) {
    return new Uint8Array(await res.arrayBuffer())
  }
  const json = (await res.json().catch(() => null)) as {
    result?: { image?: string }
    image?: string
  } | null
  const b64 = json?.result?.image ?? json?.image
  if (typeof b64 !== 'string' || !b64) {
    throw new PictureError(`${engine} answered without a picture: ${JSON.stringify(json).slice(0, 300)}`)
  }
  return Buffer.from(b64, 'base64')
}

async function runCloudflare(request: EngineRequest, io: EngineIO): Promise<EngineResult> {
  const { model } = request
  const url =
    `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(io.key('CLOUDFLARE_ACCOUNT_ID'))}` +
    `/ai/run/${model.id}`
  const auth = { Authorization: `Bearer ${io.key('CLOUDFLARE_API_KEY')}` }
  const [width, height] = PIXELS[request.shape]
  const notes: string[] = []
  // FLUX has no way to leave things out, and naming them backfires: asked to
  // avoid "objects, products" it drew a backdrop with two bottles on it.
  if (request.avoid && !model.negative) {
    notes.push(`${model.label} cannot leave things out, so "avoid" was not sent. Describe what should be there instead.`)
  }

  const images: Uint8Array[] = []
  // No batch parameter on any of these endpoints: n pictures means n calls.
  for (let i = 0; i < request.count; i++) {
    let init: RequestInit
    if (model.request === 'form') {
      const form = new FormData()
      form.set('prompt', request.prompt)
      form.set('width', String(width))
      form.set('height', String(height))
      init = { method: 'POST', headers: auth, body: form }
    } else {
      const body = model.squareOnly
        ? { prompt: request.prompt.slice(0, 2048), steps: 4 }
        : {
            prompt: request.prompt,
            width,
            height,
            ...(model.negative && request.avoid ? { negative_prompt: request.avoid } : {}),
          }
      init = {
        method: 'POST',
        headers: { ...auth, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }
    }
    let res = await io.fetch(url, { ...init, signal: io.signal })
    // Cloudflare screens the finished picture as well as the prompt, and that
    // check misfires at random: a red panda reading under a lamp passed, then
    // a near-identical prompt came back "Your output has been flagged". A new
    // attempt is a new picture and usually passes; a second flag stands.
    if (res.status === 400 && (await res.clone().text()).includes('flagged')) {
      res = await io.fetch(url, { ...init, signal: io.signal })
    }
    if (!res.ok) throw await failure('Cloudflare', res)
    images.push(await imageFrom('Cloudflare', res))
  }
  return { images, notes }
}

async function runGemini(request: EngineRequest, io: EngineIO): Promise<EngineResult> {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${request.model.id}:generateContent`
  const body = JSON.stringify({
    contents: [{ parts: [{ text: withAvoid(request) }] }],
    generationConfig: {
      responseModalities: ['IMAGE'],
      imageConfig: { aspectRatio: ASPECT[request.shape] },
    },
  })
  const images: Uint8Array[] = []
  for (let i = 0; i < request.count; i++) {
    const res = await io.fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': io.key('GEMINI_API_KEY') },
      body,
      signal: io.signal,
    })
    if (!res.ok) throw await failure('Gemini', res)
    const json = (await res.json()) as {
      candidates?: { finishReason?: string; content?: { parts?: { inlineData?: { data?: string } }[] } }[]
      promptFeedback?: { blockReason?: string }
    }
    const before = images.length
    for (const candidate of json.candidates ?? []) {
      for (const part of candidate.content?.parts ?? []) {
        if (part.inlineData?.data) images.push(Buffer.from(part.inlineData.data, 'base64'))
      }
    }
    if (images.length === before) {
      const why = json.promptFeedback?.blockReason ?? json.candidates?.[0]?.finishReason ?? 'no reason given'
      throw new PictureError(`Gemini made no picture (${why}). Rephrase the prompt and try again.`)
    }
  }
  return { images, notes: [] }
}

async function runOpenRouter(request: EngineRequest, io: EngineIO): Promise<EngineResult> {
  const res = await io.fetch('https://openrouter.ai/api/v1/images', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${io.key('OPENROUTER_API_KEY')}` },
    body: JSON.stringify({
      model: request.model.id,
      prompt: withAvoid(request),
      n: request.count,
      aspect_ratio: ASPECT[request.shape],
    }),
    signal: io.signal,
  })
  if (!res.ok) throw await failure('OpenRouter', res)
  const json = (await res.json()) as { data?: { b64_json?: string }[]; usage?: { cost?: number } }
  const images = (json.data ?? [])
    .map(item => item.b64_json)
    .filter((b64): b64 is string => typeof b64 === 'string' && b64.length > 0)
    .map(b64 => Buffer.from(b64, 'base64'))
  // Every response states its own price. Quoting it beats any table here,
  // which would be wrong the first time a model's price changed.
  const cost = json.usage?.cost
  return { images, notes: typeof cost === 'number' ? [`OpenRouter charged $${cost.toFixed(4)}.`] : [] }
}

async function runOpenAI(request: EngineRequest, io: EngineIO): Promise<EngineResult> {
  const size =
    request.shape === 'square'
      ? '1024x1024'
      : request.shape === 'landscape' || request.shape === 'wide'
        ? '1536x1024'
        : '1024x1536'
  const res = await io.fetch('https://api.openai.com/v1/images/generations', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${io.key('OPENAI_API_KEY')}` },
    body: JSON.stringify({ model: request.model.id, prompt: withAvoid(request), n: request.count, size }),
    signal: io.signal,
  })
  if (!res.ok) throw await failure('OpenAI', res)
  const json = (await res.json()) as { data?: { b64_json?: string }[] }
  const images = (json.data ?? [])
    .map(item => item.b64_json)
    .filter((b64): b64 is string => typeof b64 === 'string' && b64.length > 0)
    .map(b64 => Buffer.from(b64, 'base64'))
  const notes =
    request.shape === 'wide' || request.shape === 'tall'
      ? [`${request.model.label} has no ${ASPECT[request.shape]} size, so it made ${size}.`]
      : []
  return { images, notes }
}

const FAL_SIZE: Record<PictureShape, string> = {
  square: 'square_hd',
  landscape: 'landscape_4_3',
  portrait: 'portrait_4_3',
  wide: 'landscape_16_9',
  tall: 'portrait_16_9',
}

async function runFal(request: EngineRequest, io: EngineIO): Promise<EngineResult> {
  const res = await io.fetch(`https://fal.run/${request.model.id}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Key ${io.key('FAL_KEY')}` },
    body: JSON.stringify({
      prompt: request.prompt,
      num_images: request.count,
      image_size: FAL_SIZE[request.shape],
      ...(request.avoid ? { negative_prompt: request.avoid } : {}),
    }),
    signal: io.signal,
  })
  if (!res.ok) throw await failure('fal', res)
  const json = (await res.json()) as { images?: { url?: string }[] }
  const images: Uint8Array[] = []
  for (const item of json.images ?? []) {
    if (!item.url) continue
    const picture = await io.fetch(item.url, { signal: io.signal })
    if (!picture.ok) throw await failure('fal', picture)
    images.push(new Uint8Array(await picture.arrayBuffer()))
  }
  return { images, notes: [] }
}

// ── the list ─────────────────────────────────────────────────────────────────

// ── what each engine offers, asked live ─────────────────────────────────────
// Which model ids belong to an engine, and how to call one it has not been
// told about, are rules about the id — a family, a prefix — never a list, so
// a model the service adds tomorrow works without an edit here.

function titleCase(slug: string): string {
  return slug.replace(/[-_]+/g, ' ').replace(/\b\w/g, letter => letter.toUpperCase())
}

function cloudflareModel(id: string): PictureModel | undefined {
  if (!/^@cf\/[\w.-]+\/[\w.-]+$/.test(id)) return undefined
  // These start from a picture: not text-to-picture.
  if (/inpaint|img2img/i.test(id)) return undefined
  return {
    id,
    label: titleCase(id.split('/').pop()!),
    // Read off each family's schema: FLUX.2 takes a multipart form, the rest
    // JSON; FLUX.1 schnell ignores the size; the Stable Diffusion family and
    // Phoenix take a list of things to leave out.
    ...(/\/flux-2/.test(id) ? { request: 'form' as const } : {}),
    ...(/flux-1-schnell/.test(id) ? { squareOnly: true } : {}),
    ...(/stable-diffusion|dreamshaper|phoenix/.test(id) ? { negative: true } : {}),
  }
}

function geminiModel(id: string): PictureModel | undefined {
  return /^gemini-[\w.-]*image[\w.-]*$/.test(id) ? { id, label: id } : undefined
}

function openRouterModel(id: string): PictureModel | undefined {
  return /^[\w.-]+\/[\w.:-]+$/.test(id) ? { id, label: id } : undefined
}

function openAIModel(id: string): PictureModel | undefined {
  return /^(gpt-image|dall-e)[\w.-]*$/.test(id) ? { id, label: id } : undefined
}

/** "ByteDance Seed: Seedream 5.0 Lite" reads as "Seedream 5.0 Lite (ByteDance Seed)" in a list. */
function vendorLast(name: string): string {
  return name.replace(/^([^:]+):\s*(.+)$/, '$2 ($1)')
}

async function listCloudflareModels(io: EngineIO): Promise<PictureModel[]> {
  const url =
    `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(io.key('CLOUDFLARE_ACCOUNT_ID'))}` +
    '/ai/models/search?task=Text-to-Image&per_page=100'
  const res = await io.fetch(url, { headers: { Authorization: `Bearer ${io.key('CLOUDFLARE_API_KEY')}` }, signal: io.signal })
  if (!res.ok) throw await failure('Cloudflare', res)
  const json = (await res.json()) as { result?: { name?: unknown }[] }
  return (json.result ?? []).flatMap(entry => {
    const model = typeof entry.name === 'string' ? cloudflareModel(entry.name) : undefined
    return model ? [model] : []
  })
}

async function listGeminiModels(io: EngineIO): Promise<PictureModel[]> {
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
    if (!geminiModel(id) || !(entry.supportedGenerationMethods ?? []).includes('generateContent')) return []
    return [{ id, label: `${entry.displayName ?? id}${id.endsWith('-preview') ? ' (preview)' : ''}` }]
  })
}

async function listOpenRouterModels(io: EngineIO): Promise<PictureModel[]> {
  // Public: no key needed to see what OpenRouter offers.
  const res = await io.fetch('https://openrouter.ai/api/v1/images/models', { signal: io.signal })
  if (!res.ok) throw await failure('OpenRouter', res)
  const json = (await res.json()) as { data?: unknown } | unknown[]
  const list = Array.isArray(json) ? json : Array.isArray(json?.data) ? json.data : []
  return list.flatMap(raw => {
    const entry = raw as { id?: unknown; name?: unknown }
    if (typeof entry.id !== 'string' || !openRouterModel(entry.id)) return []
    return [{ id: entry.id, label: vendorLast(typeof entry.name === 'string' ? entry.name : entry.id) }]
  })
}

async function listOpenAIModels(io: EngineIO): Promise<PictureModel[]> {
  const res = await io.fetch('https://api.openai.com/v1/models', {
    headers: { Authorization: `Bearer ${io.key('OPENAI_API_KEY')}` },
    signal: io.signal,
  })
  if (!res.ok) throw await failure('OpenAI', res)
  const json = (await res.json()) as { data?: { id?: unknown }[] }
  return (json.data ?? []).flatMap(entry => {
    const model = typeof entry.id === 'string' ? openAIModel(entry.id) : undefined
    return model ? [model] : []
  })
}

/**
 * Model ids are the ones each service's own catalogue returned in September
 * 2026 (Cloudflare's models/search, Gemini's models, OpenRouter's
 * /images/models), not remembered names. They are the tested defaults; each
 * engine's full list is asked of it live (listPictureModels).
 */
export const PICTURE_ENGINES: readonly PictureEngine[] = [
  {
    id: 'cloudflare',
    label: 'Cloudflare Workers AI',
    free: true,
    cost: 'free daily allowance of 10,000 neurons, no card',
    keys: ['CLOUDFLARE_API_KEY', 'CLOUDFLARE_ACCOUNT_ID'],
    keyPage: 'https://dash.cloudflare.com/profile/api-tokens',
    models: [
      { id: '@cf/black-forest-labs/flux-2-klein-9b', label: 'FLUX.2 klein 9B', request: 'form' },
      { id: '@cf/black-forest-labs/flux-2-klein-4b', label: 'FLUX.2 klein 4B (fastest)', request: 'form' },
      { id: '@cf/black-forest-labs/flux-2-dev', label: 'FLUX.2 dev (most detailed)', request: 'form' },
      { id: '@cf/leonardo/lucid-origin', label: 'Leonardo Lucid Origin (good with lettering)' },
      { id: '@cf/leonardo/phoenix-1.0', label: 'Leonardo Phoenix', negative: true },
      { id: '@cf/black-forest-labs/flux-1-schnell', label: 'FLUX.1 schnell (square only)', squareOnly: true },
    ],
    listModels: listCloudflareModels,
    modelFor: cloudflareModel,
    run: runCloudflare,
  },
  {
    id: 'gemini',
    label: 'Google Gemini',
    free: false,
    cost: "paid: the Gemini key needs billing, as its free tier allows no pictures",
    keys: ['GEMINI_API_KEY'],
    keyPage: 'https://aistudio.google.com/apikey',
    models: [
      { id: 'gemini-3.1-flash-image', label: 'Nano Banana 2' },
      { id: 'gemini-3.1-flash-lite-image', label: 'Nano Banana 2 Lite (cheapest)' },
      { id: 'gemini-3-pro-image', label: 'Nano Banana Pro (best)' },
      { id: 'gemini-2.5-flash-image', label: 'Nano Banana (original)' },
    ],
    listModels: listGeminiModels,
    modelFor: geminiModel,
    run: runGemini,
  },
  {
    id: 'openrouter',
    label: 'OpenRouter',
    free: false,
    cost: 'paid from OpenRouter credit; each result says what it cost',
    keys: ['OPENROUTER_API_KEY'],
    keyPage: 'https://openrouter.ai/keys',
    models: [
      { id: 'google/gemini-3.1-flash-image', label: 'Nano Banana 2 (Google)' },
      { id: 'openai/gpt-image-2', label: 'GPT Image 2 (OpenAI)' },
      { id: 'bytedance-seed/seedream-5-0-lite', label: 'Seedream 5 Lite (ByteDance)' },
      { id: 'x-ai/grok-imagine-image-2.0', label: 'Grok Imagine 2 (xAI)' },
      { id: 'recraft/recraft-v4', label: 'Recraft V4' },
      { id: 'google/gemini-3-pro-image', label: 'Nano Banana Pro (Google)' },
    ],
    listModels: listOpenRouterModels,
    modelFor: openRouterModel,
    run: runOpenRouter,
  },
  {
    id: 'openai',
    label: 'OpenAI Platform API',
    free: false,
    cost: 'paid per picture from API credit (a ChatGPT plan does not cover it)',
    keys: ['OPENAI_API_KEY'],
    keyPage: 'https://platform.openai.com/api-keys',
    models: [
      { id: 'gpt-image-2', label: 'GPT Image 2' },
      { id: 'gpt-image-1-mini', label: 'GPT Image 1 mini (cheapest)' },
      { id: 'gpt-image-1', label: 'GPT Image 1' },
    ],
    listModels: listOpenAIModels,
    modelFor: openAIModel,
    run: runOpenAI,
  },
  {
    id: 'fal',
    label: 'fal.ai',
    free: false,
    cost: 'paid per picture from fal credit',
    keys: ['FAL_KEY'],
    keyPage: 'https://fal.ai/dashboard/keys',
    models: [{ id: 'fal-ai/flux/dev', label: 'FLUX.1 dev', negative: true }],
    run: runFal,
  },
]

/** Free engines first, each group in list order: the order Auto tries. */
function freeFirst(): PictureEngine[] {
  return [...PICTURE_ENGINES].sort((a, b) => Number(b.free) - Number(a.free))
}

export function pictureEngine(id: string): PictureEngine | undefined {
  return PICTURE_ENGINES.find(engine => engine.id === id)
}

export function missingKeys(engine: PictureEngine): string[] {
  return engine.keys.filter(name => !readKey(name))
}

export function isPictureEngineConnected(engine: PictureEngine): boolean {
  return missingKeys(engine).length === 0
}

export function hasConnectedPictureEngine(): boolean {
  return PICTURE_ENGINES.some(isPictureEngineConnected)
}

// ── the saved choice ─────────────────────────────────────────────────────────

export type PictureChoice = { engine: PictureEngineId | 'auto'; model?: string }

export const AUTO_CHOICE: PictureChoice = { engine: 'auto' }

/**
 * Golaam-wide engine choices, one key per lane: `{"picture": {"engine": …,
 * "model": …}}`. Golaam-Web's Studio picker writes it (web-ui/server.js
 * enginesPath() — keep the two in step) and everything that makes a picture
 * reads it, so a choice made once applies in chat and in Studio alike.
 */
export function enginesPath(): string {
  return join(getConfigHomeDir(), 'engines.json')
}

export function readPictureChoice(): PictureChoice {
  try {
    const saved = (JSON.parse(readFileSync(enginesPath(), 'utf8')) as { picture?: unknown })?.picture as
      | { engine?: unknown; model?: unknown }
      | undefined
    const engine = saved?.engine
    if (typeof engine === 'string' && (engine === 'auto' || pictureEngine(engine))) {
      const model = typeof saved?.model === 'string' && saved.model ? saved.model : undefined
      return { engine: engine as PictureChoice['engine'], ...(model ? { model } : {}) }
    }
  } catch {
    // No file yet, or an unreadable one: Auto is a complete answer.
  }
  return AUTO_CHOICE
}

// ── choosing ─────────────────────────────────────────────────────────────────

export type ResolvedPicture = {
  engine: PictureEngine
  model: PictureModel
  how: 'asked' | 'saved' | 'auto'
  notes: string[]
}

function pickModel(engine: PictureEngine, id?: string): PictureModel | undefined {
  if (!id) return engine.models[0]
  const listed = engine.models.find(model => model.id === id)
  if (listed) return listed
  // One from the live list, or any id of this engine's kind.
  return engine.modelFor?.(id)
}

/** What to add to connect an engine, free ones first. */
export function howToConnect(): string {
  const lines = freeFirst().map(
    engine => `- ${engine.label} (${engine.cost}): ${engine.keys.join(' + ')} from ${engine.keyPage}`,
  )
  return (
    'No picture engine is connected. Add its key in Settings › Accounts & models on the page, ' +
    `or with /accounts in the terminal; free ones first:\n${lines.join('\n')}`
  )
}

export function resolvePictureEngine(
  asked: { engine?: string; model?: string } = {},
  choice: PictureChoice = readPictureChoice(),
): ResolvedPicture | { error: string } {
  const engineName = asked.engine?.trim().toLowerCase()
  const modelName = asked.model?.trim()
  if (engineName || modelName) {
    const engine = engineName
      ? pictureEngine(engineName)
      : (PICTURE_ENGINES.find(candidate => candidate.models.some(model => model.id === modelName)) ??
        PICTURE_ENGINES.find(candidate => candidate.modelFor?.(modelName!)))
    if (!engine) {
      return {
        error: engineName
          ? `There is no picture engine called "${asked.engine}". The engines are: ${PICTURE_ENGINES.map(e => e.id).join(', ')}.`
          : `No picture engine offers the model "${modelName}". Use action "list" to see every engine's models.`,
      }
    }
    const model = pickModel(engine, modelName)
    if (!model) {
      return {
        error: `${engine.label} has no model "${modelName}". Its models: ${engine.models.map(m => m.id).join(', ')}.`,
      }
    }
    return { engine, model, how: 'asked', notes: [] }
  }

  const notes: string[] = []
  if (choice.engine !== 'auto') {
    const engine = pictureEngine(choice.engine)
    if (engine && isPictureEngineConnected(engine)) {
      return { engine, model: pickModel(engine, choice.model) ?? engine.models[0]!, how: 'saved', notes }
    }
    if (engine) {
      notes.push(
        `Studio settings choose ${engine.label} for pictures, but it is not connected ` +
          `(it needs ${missingKeys(engine).join(' + ')}), so Auto chose instead.`,
      )
    }
  }
  const engine = freeFirst().find(isPictureEngineConnected)
  if (!engine) return { error: howToConnect() }
  return { engine, model: engine.models[0]!, how: 'auto', notes }
}

// ── describing ───────────────────────────────────────────────────────────────

export type PictureEngineSummary = {
  id: PictureEngineId
  label: string
  free: boolean
  cost: string
  connected: boolean
  /** Names of the missing variables. Never their values. */
  missing: string[]
  keyPage: string
  models: { id: string; label: string }[]
  /** The models came from the engine's own catalogue just now. */
  live?: boolean
  /** Why the catalogue could not be asked, when it could not. */
  listError?: string
}

export type PictureEnginesReport = {
  engines: PictureEngineSummary[]
  choice: PictureChoice
  /** What Auto would use right now. */
  auto: { engine: PictureEngineId; model: string } | null
  /** What the next picture will use when a request names nothing. */
  next: { engine: PictureEngineId; model: string; how: ResolvedPicture['how'] } | null
}

export function describePictureEngines(choice: PictureChoice = readPictureChoice()): PictureEnginesReport {
  const auto = resolvePictureEngine({}, AUTO_CHOICE)
  const next = resolvePictureEngine({}, choice)
  return {
    engines: PICTURE_ENGINES.map(engine => ({
      id: engine.id,
      label: engine.label,
      free: engine.free,
      cost: engine.cost,
      connected: isPictureEngineConnected(engine),
      missing: missingKeys(engine),
      keyPage: engine.keyPage,
      models: engine.models.map(({ id, label }) => ({ id, label })),
    })),
    choice,
    auto: 'error' in auto ? null : { engine: auto.engine.id, model: auto.model.id },
    next: 'error' in next ? null : { engine: next.engine.id, model: next.model.id, how: next.how },
  }
}

const LIVE_LIST_TTL_MS = 10 * 60_000
const LIVE_LIST_TIMEOUT_MS = 15_000
const liveLists = new Map<PictureEngineId, { at: number; models: PictureModel[] }>()

/**
 * An engine's models: the tested ones first — so the default stays the
 * default — then everything else its own catalogue lists right now. A tested
 * model the catalogue no longer lists is left out; a catalogue that cannot be
 * reached leaves the tested ones, and says why. Kept ten minutes.
 */
export async function listPictureModels(
  engine: PictureEngine,
  options: { fetch?: typeof fetch; now?: number } = {},
): Promise<{ models: PictureModel[]; live: boolean; error?: string }> {
  // OpenRouter's catalogue is public; the others need the engine's key to be asked.
  const askable = engine.listModels && (engine.id === 'openrouter' || isPictureEngineConnected(engine))
  if (!askable) return { models: [...engine.models], live: false }
  const now = options.now ?? Date.now()
  let live = liveLists.get(engine.id)
  if (!live || now - live.at >= LIVE_LIST_TTL_MS) {
    try {
      const models = await engine.listModels!({
        fetch: options.fetch ?? fetch,
        signal: AbortSignal.timeout(LIVE_LIST_TIMEOUT_MS),
        key: readKey,
      })
      live = { at: now, models }
      liveLists.set(engine.id, live)
    } catch (error) {
      return { models: [...engine.models], live: false, error: error instanceof Error ? error.message : String(error) }
    }
  }
  if (live.models.length === 0) return { models: [...engine.models], live: false }
  const listed = new Set(live.models.map(model => model.id))
  const tested = engine.models.filter(model => listed.has(model.id))
  const testedIds = new Set(tested.map(model => model.id))
  return { models: [...tested, ...live.models.filter(model => !testedIds.has(model.id))], live: true }
}

/** describePictureEngines, with each engine's models asked of it live. */
export async function describePictureEnginesLive(
  choice: PictureChoice = readPictureChoice(),
  options: { fetch?: typeof fetch } = {},
): Promise<PictureEnginesReport> {
  const report = describePictureEngines(choice)
  const lists = await Promise.all(PICTURE_ENGINES.map(engine => listPictureModels(engine, options)))
  return {
    ...report,
    engines: report.engines.map((summary, i) => ({
      ...summary,
      models: lists[i]!.models.map(({ id, label }) => ({ id, label })),
      live: lists[i]!.live,
      ...(lists[i]!.error ? { listError: lists[i]!.error } : {}),
    })),
  }
}

/** The report as the text a model reads and relays. */
export function formatPictureEngines(report: PictureEnginesReport): string {
  const lines = ['Picture engines:']
  for (const engine of report.engines) {
    const state = engine.connected ? 'connected' : `not connected, needs ${engine.missing.join(' + ')} from ${engine.keyPage}`
    lines.push(`- ${engine.label} [id ${engine.id}; ${state}] ${engine.free ? 'Free' : 'Paid'}: ${engine.cost}.`)
    // OpenRouter alone lists fifty-odd: a dozen is enough to choose from here.
    const shown = engine.models.slice(0, 12)
    const more = engine.models.length - shown.length
    lines.push(
      `  Models${engine.live ? ' (listed live)' : ''}: ${shown.map(model => `${model.label} = ${model.id}`).join('; ')}` +
        (more > 0 ? `; …and ${more} more` : ''),
    )
  }
  if (report.next) {
    const engine = pictureEngine(report.next.engine)!
    const model = pickModel(engine, report.next.model) ?? engine.models[0]!
    const how = report.next.how === 'saved' ? 'chosen in Studio settings' : 'Auto, free engines first'
    lines.push(
      `Next picture: ${engine.label}, ${model.label} (${how}; ${engine.free ? 'free' : 'paid, say so before spending'}).`,
    )
  } else {
    lines.push('', howToConnect())
  }
  return lines.join('\n')
}

// ── saving ───────────────────────────────────────────────────────────────────

/** Where a picture goes when nothing says otherwise. */
export function picturesDir(): string {
  return join(getConfigHomeDir(), 'pictures')
}

type PictureFormat = 'png' | 'jpeg' | 'webp' | 'gif'

const EXTENSION: Record<PictureFormat, string> = { png: '.png', jpeg: '.jpg', webp: '.webp', gif: '.gif' }

/** Formats a caller may ask for by naming a file, and that sharp can write. */
const WRITABLE: Record<string, Exclude<PictureFormat, 'gif'>> = {
  '.png': 'png',
  '.jpg': 'jpeg',
  '.jpeg': 'jpeg',
  '.webp': 'webp',
}

/** The real format, from the magic bytes. Engines disagree with their own docs. */
export function sniffPicture(bytes: Uint8Array): PictureFormat | undefined {
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'png'
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'jpeg'
  if (String.fromCharCode(...bytes.slice(0, 4)) === 'RIFF' && String.fromCharCode(...bytes.slice(8, 12)) === 'WEBP') {
    return 'webp'
  }
  if (String.fromCharCode(...bytes.slice(0, 4)) === 'GIF8') return 'gif'
  return undefined
}

/**
 * Re-encode so the bytes match the extension asked for. Cloudflare's FLUX
 * answers in JPEG, and generate.py once wrote those bytes to `scene.png`: a
 * JPEG wearing a PNG name, which anything validating a file by its extension
 * rejects. Undefined when conversion is impossible; the caller then keeps the
 * picture's own format rather than losing the picture.
 */
async function convert(bytes: Uint8Array, to: Exclude<PictureFormat, 'gif'>): Promise<Uint8Array | undefined> {
  try {
    type Sharp = (input: Buffer) => import('sharp').Sharp
    // CommonJS export: the function is `default` under ESM interop, the module
    // itself otherwise. FileReadTool loads it the same way.
    const loaded = (await import('sharp')) as unknown as { default?: Sharp }
    const sharp = loaded.default ?? (loaded as unknown as Sharp)
    const image = sharp(Buffer.from(bytes))
    const encoded =
      to === 'png' ? image.png() : to === 'jpeg' ? image.jpeg({ quality: 95 }) : image.webp({ quality: 95 })
    return new Uint8Array(await encoded.toBuffer())
  } catch {
    return undefined
  }
}

async function isDirectory(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isDirectory()
  } catch {
    return false
  }
}

/** A path nothing occupies yet, adding -2, -3… A generated name never overwrites. Shared with videoEngines.ts. */
export async function freePath(path: string): Promise<string> {
  const ext = extname(path)
  const stem = path.slice(0, path.length - ext.length)
  let candidate = path
  for (let n = 2; ; n++) {
    try {
      await stat(candidate)
    } catch {
      return candidate
    }
    candidate = `${stem}-${n}${ext}`
  }
}

export function stamp(now: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  return (
    `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-` +
    `${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`
  )
}

export function slug(prompt: string): string {
  const words = prompt
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .split(/\s+/)
    .slice(0, 6)
    .join('-')
    .slice(0, 40)
    .replace(/-+$/, '')
  return words || 'picture'
}

export async function savePictures(
  images: readonly Uint8Array[],
  options: {
    saveTo?: string
    prompt: string
    now: Date
    baseDir?: string
    /**
     * What made these, recorded beside each file so the gallery can say more
     * than the filename does. Omitted by callers that have nothing to add.
     */
    made?: Omit<MediaSidecar, 'v' | 'kind' | 'madeAt'>
    /**
     * Made in a chat off the record (board "Off the record" v3, T7a): the
     * picture stays, but none of the chat's words with it: a plain name, no sidecar.
     */
    offRecord?: boolean
  },
): Promise<{ files: string[]; notes: string[] }> {
  const notes: string[] = []
  const raw = options.saveTo?.trim()
  const target = raw ? resolve(options.baseDir ?? process.cwd(), raw) : undefined
  // A named file is overwritten on purpose — Studio re-makes scene.png until it
  // is right. A folder, or no path at all, gets fresh names every time.
  const namedFile = Boolean(target && !/[\\/]$/.test(raw!) && extname(target) && !(await isDirectory(target)))

  let dir: string
  let stem: string
  let wanted: Exclude<PictureFormat, 'gif'> | undefined
  if (namedFile) {
    const ext = extname(target!)
    dir = dirname(target!)
    stem = basename(target!, ext)
    wanted = WRITABLE[ext.toLowerCase()]
    if (!wanted) notes.push(`"${ext}" is not a picture format, so the picture keeps its own extension.`)
  } else {
    dir = target ?? picturesDir()
    stem = `${stamp(options.now)}-${options.offRecord ? 'picture' : slug(options.prompt)}`
  }
  await mkdir(dir, { recursive: true })

  const files: string[] = []
  for (const [i, original] of images.entries()) {
    const actual = sniffPicture(original)
    let bytes = original
    let format = actual
    if (wanted && actual && actual !== wanted) {
      const converted = await convert(original, wanted)
      if (converted) {
        bytes = converted
        format = wanted
      } else {
        notes.push(`Could not convert the picture to ${wanted}, so it was saved as ${actual}.`)
      }
    }
    const ext = format ? EXTENSION[format] : wanted ? EXTENSION[wanted] : '.png'
    const name = join(dir, `${i === 0 ? stem : `${stem}-${i + 1}`}${ext}`)
    const path = namedFile ? name : await freePath(name)
    await writeFile(path, bytes)
    // A sidecar only where GOLAAM chose the location. When the user named the
    // file they named a place in their own project, and dropping a .json next
    // to it is litter in a folder that is not ours — Studio re-making scene.png
    // would leave scene.png.json behind in the user's workspace forever.
    // A file named inside Golaam's own home (a Studio project, film R) is ours: it keeps its sidecar, so
    // the project's Made tab can say its prompt and offer Make it again.
    const home = resolve(getConfigHomeDir())
    const ours = resolve(path).startsWith(home.endsWith(sep) ? home : home + sep)
    if ((!namedFile || ours) && options.made && !options.offRecord) {
      await writeMediaSidecar(path, {
        v: 1,
        kind: 'picture',
        madeAt: options.now.toISOString(),
        ...options.made,
      })
    }
    files.push(path)
  }
  return { files, notes }
}

// ── making ───────────────────────────────────────────────────────────────────

export type MakePicturesInput = {
  prompt: string
  avoid?: string
  shape?: PictureShape
  count?: number
  engine?: string
  model?: string
  saveTo?: string
}

export type MadePictures = {
  engine: PictureEngine
  model: PictureModel
  how: ResolvedPicture['how']
  files: string[]
  notes: string[]
}

export async function makePictures(
  input: MakePicturesInput,
  options: { fetch?: typeof fetch; signal?: AbortSignal; choice?: PictureChoice; now?: Date; baseDir?: string; sessionId?: string; offRecord?: boolean } = {},
): Promise<MadePictures> {
  const resolved = resolvePictureEngine({ engine: input.engine, model: input.model }, options.choice)
  if ('error' in resolved) throw new PictureError(resolved.error)
  const { engine, model } = resolved
  const missing = missingKeys(engine)
  if (missing.length) {
    throw new PictureError(
      `${engine.label} is not connected: it needs ${missing.join(' + ')} in .env, from ${engine.keyPage}.`,
    )
  }

  const shape = input.shape ?? 'square'
  const count = Math.min(4, Math.max(1, Math.floor(input.count ?? 1)))
  const notes = [...resolved.notes]
  if (model.squareOnly && shape !== 'square') notes.push(`${model.label} only makes square pictures.`)

  const timeout = AbortSignal.timeout(RUN_TIMEOUT_MS)
  const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout
  let result: EngineResult
  try {
    result = await engine.run(
      { prompt: input.prompt.trim(), avoid: (input.avoid ?? '').trim(), shape, count, model },
      { fetch: options.fetch ?? fetch, signal, key: readKey },
    )
  } catch (error) {
    if (error instanceof PictureError) throw error
    if (timeout.aborted) throw new PictureError(`${engine.label} did not answer within three minutes.`)
    if (options.signal?.aborted) throw error
    throw new PictureError(`${engine.label} could not be reached: ${error instanceof Error ? error.message : String(error)}`)
  }

  const images = result.images.slice(0, count)
  if (images.length === 0) throw new PictureError(`${engine.label} answered without a picture.`)
  const saved = await savePictures(images, {
    saveTo: input.saveTo,
    prompt: input.prompt,
    now: options.now ?? new Date(),
    baseDir: options.baseDir,
    offRecord: options.offRecord,
    made: {
      prompt: input.prompt,
      avoid: input.avoid,
      engine: { id: engine.id, label: engine.label, free: engine.free },
      model: { id: model.id, label: model.label },
      cost: engine.cost,
      // Which conversation asked. Lets a picture lead back to its chat. In
      // golaam-next the tool passes it in (it knows its chat); the old Golaam
      // reached into its CLI's session state instead.
      sessionId: options.sessionId,
    },
  })
  return { engine, model, how: resolved.how, files: saved.files, notes: [...notes, ...result.notes, ...saved.notes] }
}
