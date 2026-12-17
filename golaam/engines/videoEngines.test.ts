import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  __testing,
  AUTO_VIDEO_CHOICE,
  clipSeconds,
  describeVideoEngines,
  makeVideo,
  openRouterPricing,
  resolveVideoEngine,
  saveVideo,
  type VideoIO,
} from './videoEngines.ts'

// Hermetic: no network, no real key, no real home. Every call goes to `routes`.
const MODELS = {
  data: [
    {
      id: 'google/veo-3.1-lite',
      name: 'Google: Veo 3.1 Lite',
      supported_durations: [8, 4, 6],
      supported_aspect_ratios: ['16:9', '9:16'],
      supported_resolutions: ['720p', '1080p'],
      generate_audio: true,
      pricing_skus: {
        duration_seconds_with_audio: '0.08',
        duration_seconds_without_audio: '0.05',
        duration_seconds_with_audio_720p: '0.05',
        duration_seconds_without_audio_720p: '0.03',
      },
    },
    {
      id: 'kwaivgi/kling-v3.0-std',
      name: 'Kling: Video v3.0 Standard',
      supported_durations: [3, 4, 5, 6, 7, 8, 9, 10],
      supported_aspect_ratios: ['16:9', '9:16', '1:1'],
      supported_resolutions: ['720p'],
      // The only one here that can start from a picture, and it prices that apart.
      supported_frame_images: ['first_frame'],
      generate_audio: true,
      pricing_skus: {
        duration_seconds: '0.084',
        duration_seconds_with_audio: '0.126',
        image_to_video_duration_seconds_720p: '0.1',
      },
    },
    {
      id: 'bytedance/seedance-2.0-mini',
      name: 'ByteDance: Seedance 2.0 Mini',
      supported_durations: [4, 5, 6],
      supported_aspect_ratios: ['16:9'],
      supported_resolutions: ['480p', '720p'],
      generate_audio: true,
      pricing_skus: { video_tokens: '0.0000035' },
    },
    // An editor: no durations, so not a text-to-video model.
    { id: 'black-forest-labs/flux-video-edit', name: 'FLUX Video Edit', pricing_skus: {} },
  ],
}

type Route = (url: string, init?: RequestInit) => Response | Promise<Response>
/** Only OpenRouter is connected unless a test says otherwise. */
let keys: Record<string, string>
let routes: Route
let calls: { url: string; init?: RequestInit }[]
let home: string

const io = (): VideoIO => ({
  fetch: (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input)
    calls.push({ url, init })
    return routes(url, init)
  }) as typeof fetch,
  key: name => keys[name] ?? '',
  sleep: async () => {},
  now: () => 1_000,
})

const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status })

beforeEach(() => {
  __testing.forgetModelLists()
  keys = { OPENROUTER_API_KEY: 'sk-or-test' }
  __testing.setKeyReader(name => keys[name] ?? '')
  calls = []
  home = mkdtempSync(join(tmpdir(), 'golaam-videos-'))
  routes = url => (url.endsWith('/videos/models') ? json(MODELS) : new Response('unexpected', { status: 500 }))
})
afterEach(() => {
  __testing.setKeyReader()
  rmSync(home, { recursive: true, force: true })
})

describe("prices come from OpenRouter's own catalogue", () => {
  test('per second, silent and with sound, whatever the sku names', () => {
    expect(openRouterPricing(MODELS.data[0]!.pricing_skus)).toEqual({ perSecond: 0.03, pricing: '$0.03/s, $0.05/s with sound' })
    expect(openRouterPricing(MODELS.data[1]!.pricing_skus)).toEqual({
      perSecond: 0.084,
      perSecondFromImage: 0.1,
      pricing: '$0.084/s, $0.126/s with sound, $0.1/s from a picture',
    })
  })

  test('a model priced per token is said to be, not guessed at', () => {
    const priced = openRouterPricing(MODELS.data[2]!.pricing_skus)
    expect(priced.perSecond).toBeUndefined()
    expect(priced.pricing).toContain('per video token')
  })
})

// Break-it M6 (2026-10-30): with no keys at all, opening Settings › Videos showed "Google Gemini (Veo)
// rejected the key (HTTP 403)": Golaam asked Google for its models with an EMPTY key. An engine is asked
// only when it is connected, or when its list is public (OpenRouter's is): otherwise it shows how to connect.
describe('Settings › Videos with no keys', () => {
  test('Google is not asked with an empty key; OpenRouter, whose list is public, still is', async () => {
    keys = {}
    routes = url => (url.endsWith('/videos/models') ? json(MODELS) : new Response('{"error":"unregistered callers"}', { status: 403 }))
    const report = await describeVideoEngines(AUTO_VIDEO_CHOICE, io())
    expect(calls.map(c => new URL(c.url).host)).toEqual(['openrouter.ai'])
    const gemini = report.engines.find(e => e.id === 'gemini')!
    expect([gemini.connected, gemini.error, gemini.missing]).toEqual([false, undefined, ['GEMINI_API_KEY']])
    expect(report.engines.find(e => e.id === 'openrouter')!.models.length).toBeGreaterThan(0)
  })

  test('with a Gemini key, Google is asked', async () => {
    keys = { GEMINI_API_KEY: 'g-test' }
    routes = url => (url.endsWith('/videos/models') ? json(MODELS) : json({ models: [] }))
    await describeVideoEngines(AUTO_VIDEO_CHOICE, io())
    expect(calls.some(c => c.url.startsWith('https://generativelanguage.googleapis.com/'))).toBe(true)
  })
})

describe('choosing a model', () => {
  test('Auto takes the cheapest priced model; editors are left out', async () => {
    const resolved = await resolveVideoEngine({}, AUTO_VIDEO_CHOICE, io())
    if ('error' in resolved) throw new Error(resolved.error)
    expect(resolved.model.id).toBe('google/veo-3.1-lite')
    expect(resolved.model.label).toBe('Veo 3.1 Lite (Google)')
    expect(resolved.how).toBe('auto')
  })

  test('a model asked for by id wins; an unknown one is named back with real ones', async () => {
    const asked = await resolveVideoEngine({ model: 'kwaivgi/kling-v3.0-std' }, AUTO_VIDEO_CHOICE, io())
    expect('error' in asked ? asked.error : asked.model.id).toBe('kwaivgi/kling-v3.0-std')
    const unknown = await resolveVideoEngine({ model: 'made/up' }, AUTO_VIDEO_CHOICE, io())
    expect('error' in unknown && unknown.error).toContain('google/veo-3.1-lite')
  })

  test('no key: says how to connect, and lists nothing to spend on', async () => {
    __testing.setKeyReader(() => '')
    const resolved = await resolveVideoEngine({}, AUTO_VIDEO_CHOICE, io())
    expect('error' in resolved && resolved.error).toContain('OPENROUTER_API_KEY')
  })

  test('the clip length is the supported one nearest to the ask', () => {
    const veo = { durations: [4, 6, 8] } as never
    expect(clipSeconds(veo, 5)).toBe(4)
    expect(clipSeconds(veo, 7)).toBe(6)
    expect(clipSeconds(veo, 30)).toBe(8)
  })
})

describe('making a video on OpenRouter', () => {
  test('submits, waits for the job, downloads the file and saves it', async () => {
    let polls = 0
    routes = (url, init) => {
      if (url.endsWith('/videos/models')) return json(MODELS)
      if (url === 'https://openrouter.ai/api/v1/videos' && init?.method === 'POST') {
        return json({ id: 'job1', polling_url: 'https://openrouter.ai/api/v1/videos/job1', status: 'pending' }, 202)
      }
      if (url === 'https://openrouter.ai/api/v1/videos/job1') {
        polls += 1
        return json(
          polls < 2
            ? { id: 'job1', status: 'in_progress' }
            : { id: 'job1', status: 'completed', unsigned_urls: ['https://openrouter.ai/api/v1/videos/job1/content?index=0'], usage: { cost: 0.12 } },
        )
      }
      if (url.endsWith('/content?index=0')) return new Response(new Uint8Array([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70]))
      return new Response('unexpected', { status: 500 })
    }
    const made = await makeVideo(
      { prompt: 'a cat surfing at sunset', seconds: 5, shape: 'portrait' },
      { io: io(), baseDir: home, now: new Date(2026, 8, 14, 12, 0, 0) },
    )
    const submitted = JSON.parse(String(calls.find(c => c.init?.method === 'POST')!.init!.body))
    // Veo 3.1 Lite (cheapest) makes 4, 6 or 8 seconds: 5 becomes 4.
    expect(submitted).toEqual({
      model: 'google/veo-3.1-lite',
      prompt: 'a cat surfing at sunset',
      duration: 4,
      aspect_ratio: '9:16',
      resolution: '720p',
      generate_audio: false,
    })
    expect(made.seconds).toBe(4)
    expect(made.file.endsWith('.mp4')).toBe(true)
    expect(existsSync(made.file)).toBe(true)
    expect(made.notes.join(' ')).toContain('OpenRouter charged $0.12.')
    expect(made.notes.join(' ')).toContain('so it made 4 seconds')
  })

  test('an empty account is named as such, with where to add credit', async () => {
    routes = (url, init) =>
      url.endsWith('/videos/models')
        ? json(MODELS)
        : init?.method === 'POST'
          ? json({ error: { message: 'Insufficient credits' } }, 402)
          : new Response('unexpected', { status: 500 })
    await expect(makeVideo({ prompt: 'x' }, { io: io(), baseDir: home })).rejects.toThrow('openrouter.ai/credits')
  })

  test('a failed job says why, and saves nothing', async () => {
    routes = (url, init) => {
      if (url.endsWith('/videos/models')) return json(MODELS)
      if (init?.method === 'POST') return json({ id: 'job2', status: 'pending' }, 202)
      return json({ id: 'job2', status: 'failed', error: { message: 'content policy' } })
    }
    await expect(makeVideo({ prompt: 'x' }, { io: io(), baseDir: home })).rejects.toThrow('content policy')
  })
})

describe('a clip that starts from a picture', () => {
  /** An eight-byte PNG: enough to be read, named and encoded. */
  const picture = () => {
    const file = join(home, 'product.png')
    writeFileSync(file, Buffer.from('89504e470d0a1a0a', 'hex'))
    return file
  }
  const answering: Route = (url, init) => {
    if (url.endsWith('/videos/models')) return json(MODELS)
    if (init?.method === 'POST') {
      return json({ id: 'job3', status: 'completed', unsigned_urls: ['https://openrouter.ai/api/v1/videos/job3/content?index=0'] }, 202)
    }
    if (url.endsWith('/content?index=0')) return new Response(new Uint8Array([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70]))
    return new Response('unexpected', { status: 500 })
  }
  const sent = () => JSON.parse(String(calls.find(c => c.init?.method === 'POST')!.init!.body))

  test('only a model that takes one is chosen, and the picture goes as its first frame', async () => {
    routes = answering
    const made = await makeVideo({ prompt: 'the bottle turns slowly', image: picture() }, { io: io(), baseDir: home })
    // Kling is the only model here with supported_frame_images, though Veo is cheaper.
    expect(made.model.id).toBe('kwaivgi/kling-v3.0-std')
    expect(sent().frame_images).toEqual([
      { type: 'image_url', image_url: { url: 'data:image/png;base64,iVBORw0KGgo=' }, frame_type: 'first_frame' },
    ])
  })

  test('a model that cannot start from one says so, and the picture is not sent', async () => {
    routes = answering
    const made = await makeVideo(
      { prompt: 'x', model: 'google/veo-3.1-lite', image: picture() },
      { io: io(), baseDir: home },
    )
    expect(sent().frame_images).toBeUndefined()
    expect(made.notes.join(' ')).toContain('cannot start from a picture')
  })

  test('a file that is not a picture, or is not there, stops before anything is asked', async () => {
    routes = answering
    const notes = join(home, 'notes.txt')
    writeFileSync(notes, 'x')
    await expect(makeVideo({ prompt: 'x', image: notes }, { io: io(), baseDir: home })).rejects.toThrow('PNG, JPEG or WebP')
    await expect(makeVideo({ prompt: 'x', image: join(home, 'missing.png') }, { io: io(), baseDir: home })).rejects.toThrow('no picture at')
    expect(calls).toEqual([])
  })

  test('where no model takes a picture, it says so rather than quietly making a plain clip', async () => {
    routes = url => (url.endsWith('/videos/models') ? json({ data: [MODELS.data[0]] }) : new Response('unexpected', { status: 500 }))
    await expect(makeVideo({ prompt: 'x', image: picture() }, { io: io(), baseDir: home })).rejects.toThrow(
      'can start from a picture',
    )
  })
})

describe('making a video with Gemini (Veo)', () => {
  const MODELS_LIST = {
    models: [
      { name: 'models/gemini-3.1-flash-lite', supportedGenerationMethods: ['generateContent'] },
      { name: 'models/veo-3.1-generate-preview', displayName: 'Veo 3.1', supportedGenerationMethods: ['predictLongRunning'] },
      { name: 'models/veo-3.1-lite-generate-preview', displayName: 'Veo 3.1 lite', supportedGenerationMethods: ['predictLongRunning'] },
    ],
  }
  const VIDEO_URI = 'https://generativelanguage.googleapis.com/v1beta/files/abc:download'
  const answering: Route = (url, init) => {
    if (url.startsWith('https://generativelanguage.googleapis.com/v1beta/models?')) return json(MODELS_LIST)
    if (url.endsWith(':predictLongRunning') && init?.method === 'POST') {
      return json({ name: 'models/veo-3.1-lite-generate-preview/operations/op1' })
    }
    if (url.endsWith('/operations/op1')) {
      return json({ done: true, response: { generateVideoResponse: { generatedSamples: [{ video: { uri: VIDEO_URI } }] } } })
    }
    if (url === VIDEO_URI) return new Response(new Uint8Array([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70]))
    return new Response('unexpected', { status: 500 })
  }
  const sent = () => JSON.parse(String(calls.find(c => c.init?.method === 'POST')!.init!.body))

  beforeEach(() => {
    keys = { GEMINI_API_KEY: 'gm-test' }
    routes = answering
  })

  test('the cheapest Veo is taken, and its price is the one Google publishes', async () => {
    const resolved = await resolveVideoEngine({}, AUTO_VIDEO_CHOICE, io())
    if ('error' in resolved) throw new Error(resolved.error)
    expect([resolved.engine.id, resolved.model.id, resolved.model.perSecond]).toEqual([
      'gemini',
      'veo-3.1-lite-generate-preview',
      0.05,
    ])
    expect(resolved.model.pricing).toBe('$0.05/s at 720p, sound included')
  })

  test('asks the long-running way, waits for the job, and downloads the file', async () => {
    const made = await makeVideo(
      { prompt: 'an apple spinning on a table', seconds: 5, shape: 'portrait' },
      { io: io(), baseDir: home, now: new Date(2026, 8, 16, 9, 0, 0) },
    )
    expect(sent()).toEqual({
      instances: [{ prompt: 'an apple spinning on a table' }],
      parameters: { aspectRatio: '9:16', durationSeconds: '4', resolution: '720p' },
    })
    expect(made.seconds).toBe(4)
    expect(existsSync(made.file)).toBe(true)
    // What it costs is said, from the published price: 4 seconds of Lite.
    expect(made.notes.join(' ')).toContain('$0.2')
  })

  test('a picture is sent as Veo takes one: the bytes, not a link', async () => {
    const picture = join(home, 'apple.png')
    writeFileSync(picture, Buffer.from('89504e470d0a1a0a', 'hex'))
    await makeVideo({ prompt: 'it turns', image: picture }, { io: io(), baseDir: home })
    expect(sent().instances[0].image).toEqual({ inlineData: { mimeType: 'image/png', data: 'iVBORw0KGgo=' } })
  })

  test('a job that fails says why, and saves nothing', async () => {
    routes = (url, init) =>
      url.endsWith('/operations/op1')
        ? json({ done: true, error: { message: 'the prompt was refused' } })
        : answering(url, init)
    await expect(makeVideo({ prompt: 'x' }, { io: io(), baseDir: home })).rejects.toThrow('the prompt was refused')
  })
})

test('a video named on purpose is written there; a folder gets a generated name', async () => {
  const bytes = new Uint8Array([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70])
  const named = await saveVideo(bytes, { saveTo: join(home, 'clip.mp4'), prompt: 'p', now: new Date() })
  expect(named).toBe(join(home, 'clip.mp4'))
  expect(readFileSync(named).length).toBe(8)
  const inFolder = await saveVideo(bytes, { saveTo: `${home}/`, prompt: 'a red kite', now: new Date(2026, 0, 2, 3, 4, 5) })
  expect(inFolder).toBe(join(home, '20260102-030405-a-red-kite.mp4'))
})

test('off the record: a video keeps a plain name, none of the words that asked for it (board "Off the record" v3, T7a)', async () => {
  const bytes = new Uint8Array([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70])
  const inFolder = await saveVideo(bytes, { saveTo: `${home}/`, prompt: 'my landlord at the door', now: new Date(2026, 0, 2, 3, 4, 5), offRecord: true })
  expect(inFolder).toBe(join(home, '20260102-030405-video.mp4'))
})
