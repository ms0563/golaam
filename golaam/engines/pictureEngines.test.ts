import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import sharp from 'sharp'
import {
  __testing,
  AUTO_CHOICE,
  describePictureEngines,
  describePictureEnginesLive,
  listPictureModels,
  makePictures,
  pictureEngine,
  resolvePictureEngine,
  savePictures,
  sniffPicture,
} from './pictureEngines.ts'

// Keys come from this map, never from the machine: bun test loads the repo's
// real .env, and a test that passed because the developer happens to have a
// Cloudflare key would pass for the wrong reason.
let keys: Record<string, string> = {}
let dir = ''

const CLOUDFLARE = { CLOUDFLARE_API_KEY: 'cf-key', CLOUDFLARE_ACCOUNT_ID: 'acct123' }
const NOW = new Date(2026, 8, 14, 15, 30, 12)

async function jpeg(): Promise<Buffer> {
  return sharp({ create: { width: 4, height: 4, channels: 3, background: '#c97a3a' } }).jpeg().toBuffer()
}

type Call = { url: string; init: RequestInit }
function fakeFetch(respond: (call: Call, index: number) => Response | Promise<Response>) {
  const calls: Call[] = []
  const fn = (async (url: string | URL | Request, init?: RequestInit) => {
    const call = { url: String(url), init: init ?? {} }
    calls.push(call)
    return respond(call, calls.length - 1)
  }) as typeof fetch
  return { fn, calls }
}

beforeEach(() => {
  keys = {}
  __testing.setKeyReader(name => keys[name] ?? '')
  __testing.forgetModelLists()
  dir = mkdtempSync(join(tmpdir(), 'golaam-pictures-'))
})

afterEach(() => {
  __testing.setKeyReader()
  rmSync(dir, { recursive: true, force: true })
})

describe('choosing an engine', () => {
  test('Auto takes a free engine before a paid one', () => {
    keys = { GEMINI_API_KEY: 'g', ...CLOUDFLARE }
    const resolved = resolvePictureEngine({}, AUTO_CHOICE)
    expect('error' in resolved).toBe(false)
    if ('error' in resolved) return
    expect(resolved.engine.id).toBe('cloudflare')
    expect(resolved.how).toBe('auto')
  })

  test('Auto uses a paid engine only when no free one is connected', () => {
    keys = { GEMINI_API_KEY: 'g' }
    const resolved = resolvePictureEngine({}, AUTO_CHOICE)
    expect('error' in resolved ? resolved.error : resolved.engine.id).toBe('gemini')
  })

  test('Cloudflare without its account id is not connected', () => {
    // The key alone fails at generation time, not at setup — the trap the old
    // Studio setup text spent a paragraph warning about.
    keys = { CLOUDFLARE_API_KEY: 'cf-key' }
    const resolved = resolvePictureEngine({}, AUTO_CHOICE)
    expect('error' in resolved).toBe(true)
  })

  test('what a request asks for beats the saved choice, which beats Auto', () => {
    keys = { GEMINI_API_KEY: 'g', OPENROUTER_API_KEY: 'o', ...CLOUDFLARE }
    const saved = resolvePictureEngine({}, { engine: 'openrouter' })
    expect('error' in saved ? saved.error : [saved.engine.id, saved.how]).toEqual(['openrouter', 'saved'])
    const asked = resolvePictureEngine({ engine: 'gemini' }, { engine: 'openrouter' })
    expect('error' in asked ? asked.error : [asked.engine.id, asked.how]).toEqual(['gemini', 'asked'])
  })

  test('a model named on its own finds its engine', () => {
    const resolved = resolvePictureEngine({ model: '@cf/leonardo/lucid-origin' }, AUTO_CHOICE)
    expect('error' in resolved ? resolved.error : resolved.engine.id).toBe('cloudflare')
  })

  test('an engine takes a model it does not list when the id is of its kind, and no other', () => {
    const open = resolvePictureEngine({ engine: 'openrouter', model: 'krea/krea-2-large' }, AUTO_CHOICE)
    expect('error' in open ? open.error : open.model.id).toBe('krea/krea-2-large')
    const gemini = resolvePictureEngine({ engine: 'gemini', model: 'gemini-4-flash-image' }, AUTO_CHOICE)
    expect('error' in gemini ? gemini.error : gemini.model.id).toBe('gemini-4-flash-image')
    const closed = resolvePictureEngine({ engine: 'gemini', model: 'gemini-9-imaginary' }, AUTO_CHOICE)
    expect('error' in closed).toBe(true)
    // fal has no catalogue to ask, so only its tested models.
    expect('error' in resolvePictureEngine({ engine: 'fal', model: 'fal-ai/other' }, AUTO_CHOICE)).toBe(true)
  })

  test("a Cloudflare model it was never told about is called the way its family is", () => {
    const sdxl = resolvePictureEngine({ model: '@cf/bytedance/stable-diffusion-xl-lightning' }, AUTO_CHOICE)
    if ('error' in sdxl) throw new Error(sdxl.error)
    expect(sdxl.engine.id).toBe('cloudflare')
    expect(sdxl.model).toMatchObject({ negative: true, label: 'Stable Diffusion Xl Lightning' })
    expect(sdxl.model.request).toBeUndefined()
    const flux = resolvePictureEngine({ model: '@cf/black-forest-labs/flux-2-pro' }, AUTO_CHOICE)
    expect('error' in flux ? flux.error : flux.model.request).toBe('form')
    // Inpainting starts from a picture: not text-to-picture.
    expect('error' in resolvePictureEngine({ model: '@cf/runwayml/stable-diffusion-v1-5-inpainting' }, AUTO_CHOICE)).toBe(true)
  })

  test('a saved engine that lost its key falls back to Auto and says so', () => {
    keys = { ...CLOUDFLARE }
    const resolved = resolvePictureEngine({}, { engine: 'openai' })
    expect('error' in resolved).toBe(false)
    if ('error' in resolved) return
    expect(resolved.engine.id).toBe('cloudflare')
    expect(resolved.notes.join(' ')).toContain('OPENAI_API_KEY')
  })

  test('with nothing connected, it says what to add, free engines first', () => {
    const resolved = resolvePictureEngine({}, AUTO_CHOICE)
    expect('error' in resolved).toBe(true)
    if (!('error' in resolved)) return
    expect(resolved.error).toContain('CLOUDFLARE_ACCOUNT_ID')
    expect(resolved.error.indexOf('CLOUDFLARE_API_KEY')).toBeLessThan(resolved.error.indexOf('GEMINI_API_KEY'))
  })

  test('the report names missing keys and never carries a key', () => {
    keys = { GEMINI_API_KEY: 'SECRET-GEMINI-VALUE' }
    const report = describePictureEngines(AUTO_CHOICE)
    expect(JSON.stringify(report)).not.toContain('SECRET-GEMINI-VALUE')
    expect(report.engines.find(e => e.id === 'cloudflare')?.missing).toEqual([
      'CLOUDFLARE_API_KEY',
      'CLOUDFLARE_ACCOUNT_ID',
    ])
    expect(report.next).toEqual({ engine: 'gemini', model: 'gemini-3.1-flash-image', how: 'auto' })
  })
})

describe('each engine lists its own models, live', () => {
  const search = {
    result: [
      { name: '@cf/black-forest-labs/flux-2-klein-9b' },
      { name: '@cf/bytedance/stable-diffusion-xl-lightning' },
      { name: '@cf/runwayml/stable-diffusion-v1-5-inpainting' },
      { name: '@cf/leonardo/phoenix-1.0' },
    ],
  }

  test('the tested models come first, then what the catalogue adds; retired and inpainting ones are left out', async () => {
    keys = { ...CLOUDFLARE }
    const { fn, calls } = fakeFetch(() => new Response(JSON.stringify(search)))
    const listed = await listPictureModels(pictureEngine('cloudflare')!, { fetch: fn })
    expect(calls[0]!.url).toContain('/accounts/acct123/ai/models/search?task=Text-to-Image')
    expect(listed.live).toBe(true)
    // Tested, in their order, where the catalogue still lists them; then the new one.
    expect(listed.models.map(m => m.id)).toEqual([
      '@cf/black-forest-labs/flux-2-klein-9b',
      '@cf/leonardo/phoenix-1.0',
      '@cf/bytedance/stable-diffusion-xl-lightning',
    ])
    // The tested entries keep their own labels and request shapes.
    expect(listed.models[0]).toMatchObject({ label: 'FLUX.2 klein 9B', request: 'form' })
  })

  test('a catalogue that cannot be reached leaves the tested models, and says why', async () => {
    keys = { ...CLOUDFLARE }
    const { fn } = fakeFetch(() => new Response('down', { status: 503 }))
    const listed = await listPictureModels(pictureEngine('cloudflare')!, { fetch: fn })
    expect(listed.live).toBe(false)
    expect(listed.models[0]!.id).toBe('@cf/black-forest-labs/flux-2-klein-9b')
    expect(listed.error).toContain('503')
  })

  test('an engine without its key is not asked; OpenRouter is, its catalogue being public', async () => {
    const { fn, calls } = fakeFetch(call =>
      call.url.includes('openrouter.ai')
        ? new Response(JSON.stringify({ data: [{ id: 'krea/krea-2-large', name: 'Krea: Krea 2 Large' }] }))
        : new Response('should not be asked', { status: 500 }),
    )
    const report = await describePictureEnginesLive(AUTO_CHOICE, { fetch: fn })
    expect(calls.every(call => call.url.includes('openrouter.ai'))).toBe(true)
    const openrouter = report.engines.find(e => e.id === 'openrouter')!
    expect(openrouter.live).toBe(true)
    expect(openrouter.models).toContainEqual({ id: 'krea/krea-2-large', label: 'Krea 2 Large (Krea)' })
    expect(report.engines.find(e => e.id === 'gemini')!.live).toBe(false)
  })
})

describe('talking to engines', () => {
  test('Cloudflare FLUX.2 goes as a form, sized to the shape', async () => {
    keys = { ...CLOUDFLARE }
    const picture = await jpeg()
    const { fn, calls } = fakeFetch(
      () => new Response(JSON.stringify({ success: true, result: { image: picture.toString('base64') } })),
    )
    const made = await makePictures(
      { prompt: 'a red apple', avoid: 'text', shape: 'wide', saveTo: dir },
      { fetch: fn, choice: AUTO_CHOICE, now: NOW },
    )
    expect(calls[0]!.url).toContain('/accounts/acct123/ai/run/@cf/black-forest-labs/flux-2-klein-9b')
    const form = calls[0]!.init.body as FormData
    expect(form).toBeInstanceOf(FormData)
    expect([form.get('width'), form.get('height')]).toEqual(['1344', '768'])
    // FLUX cannot leave things out, and saying so beats sending it anyway.
    expect(form.get('prompt')).toBe('a red apple')
    expect(made.notes.join(' ')).toContain('"avoid" was not sent')
    expect(made.files).toHaveLength(1)
    expect(sniffPicture(readFileSync(made.files[0]!))).toBe('jpeg')
  })

  test('a picture Cloudflare flags is made once more; a second flag is reported as the filter', async () => {
    keys = { ...CLOUDFLARE }
    const b64 = (await jpeg()).toString('base64')
    // Verbatim from a live run, September 2026.
    const flagged = () =>
      new Response(
        JSON.stringify({ success: false, errors: [{ message: 'AiError: AiError: Your output has been flagged. Please choose another prompt / input image combination' }] }),
        { status: 400 },
      )
    const once = fakeFetch((_, i) =>
      i === 0 ? flagged() : new Response(JSON.stringify({ success: true, result: { image: b64 } })),
    )
    const made = await makePictures({ prompt: 'a red panda', saveTo: dir }, { fetch: once.fn, choice: AUTO_CHOICE, now: NOW })
    expect(once.calls).toHaveLength(2)
    expect(made.files).toHaveLength(1)

    const twice = fakeFetch(() => flagged())
    await expect(
      makePictures({ prompt: 'a red panda', saveTo: dir }, { fetch: twice.fn, choice: AUTO_CHOICE, now: NOW }),
    ).rejects.toThrow(/safety filter/)
    expect(twice.calls).toHaveLength(2)
  })

  test('Leonardo Phoenix answers with the JPEG itself, and takes things to avoid', async () => {
    keys = { ...CLOUDFLARE }
    const picture = await jpeg()
    const body = new Uint8Array(picture).buffer as ArrayBuffer
    const { fn, calls } = fakeFetch(() => new Response(body, { headers: { 'content-type': 'image/jpeg' } }))
    const made = await makePictures(
      { prompt: 'a lamp', avoid: 'people', model: '@cf/leonardo/phoenix-1.0', saveTo: dir },
      { fetch: fn, choice: AUTO_CHOICE, now: NOW },
    )
    expect(JSON.parse(String(calls[0]!.init.body))).toMatchObject({ negative_prompt: 'people', width: 1024 })
    expect(made.notes).toEqual([])
  })

  test('Gemini gets the aspect ratio and the things to avoid', async () => {
    keys = { GEMINI_API_KEY: 'g' }
    const picture = await jpeg()
    const { fn, calls } = fakeFetch(
      () =>
        new Response(
          JSON.stringify({ candidates: [{ content: { parts: [{ inlineData: { data: picture.toString('base64') } }] } }] }),
        ),
    )
    await makePictures(
      { prompt: 'a reel cover', avoid: 'text', shape: 'tall', saveTo: dir },
      { fetch: fn, choice: AUTO_CHOICE, now: NOW },
    )
    const body = JSON.parse(String(calls[0]!.init.body))
    expect(body.generationConfig.imageConfig.aspectRatio).toBe('9:16')
    expect(body.contents[0].parts[0].text).toContain('Do not include: text.')
  })

  test('a free tier with no picture allowance is named as a billing problem, not a wait', async () => {
    keys = { GEMINI_API_KEY: 'g' }
    // Verbatim shape of the answer a real key gave in September 2026.
    const body = JSON.stringify({
      error: {
        code: 429,
        message:
          'You exceeded your current quota. Quota exceeded for metric: ' +
          'generativelanguage.googleapis.com/generate_content_free_tier_requests, limit: 0, model: gemini-3.1-flash-image',
      },
    })
    const { fn } = fakeFetch(() => new Response(body, { status: 429 }))
    await expect(
      makePictures({ prompt: 'x', saveTo: dir }, { fetch: fn, choice: AUTO_CHOICE, now: NOW }),
    ).rejects.toThrow(/needs billing/)
  })

  test('OpenRouter asks for every picture at once and reports what it charged', async () => {
    keys = { OPENROUTER_API_KEY: 'o' }
    const b64 = (await jpeg()).toString('base64')
    const { fn, calls } = fakeFetch(
      () => new Response(JSON.stringify({ data: [{ b64_json: b64 }, { b64_json: b64 }], usage: { cost: 0.04 } })),
    )
    const made = await makePictures(
      { prompt: 'two options', count: 2, saveTo: dir },
      { fetch: fn, choice: AUTO_CHOICE, now: NOW },
    )
    expect(calls).toHaveLength(1)
    expect(JSON.parse(String(calls[0]!.init.body))).toMatchObject({ n: 2, aspect_ratio: '1:1' })
    expect(made.files).toHaveLength(2)
    expect(made.notes).toContain('OpenRouter charged $0.0400.')
  })
})

describe('saving', () => {
  test('a picture records what made it, beside the file', async () => {
    // The gallery can read a prompt and a date off the filename, and nothing
    // else: which engine drew it, on what model, at what cost and for which
    // chat were all in hand here and thrown away.
    const saved = await savePictures([await jpeg()], {
      saveTo: dir,
      prompt: 'A red apple!',
      now: NOW,
      made: {
        prompt: 'A red apple!',
        engine: { id: 'cloudflare', label: 'Cloudflare Workers AI', free: true },
        model: { id: 'flux-1-schnell', label: 'FLUX.1 schnell' },
        cost: 'free daily allowance',
        sessionId: 'sess-1',
      },
    })
    const sidecar = JSON.parse(readFileSync(`${saved.files[0]}.json`, 'utf8'))
    expect(sidecar).toMatchObject({
      v: 1,
      kind: 'picture',
      engine: { label: 'Cloudflare Workers AI', free: true },
      model: { label: 'FLUX.1 schnell' },
      sessionId: 'sess-1',
    })
    expect(sidecar.madeAt).toBe(NOW.toISOString())
  })

  test('off the record: the picture is kept, with a plain name and no sidecar (no words of the chat)', async () => {
    // Board "Off the record" v3, T7a: what it makes stays; the chat's words do not.
    const saved = await savePictures([await jpeg()], {
      saveTo: dir,
      prompt: 'My landlord Mr Ahmed at the door',
      now: NOW,
      offRecord: true,
      made: { prompt: 'My landlord Mr Ahmed at the door', sessionId: 'ses_off' },
    })
    expect(saved.files[0]).toBe(join(dir, '20260914-153012-picture.jpg'))
    expect(() => readFileSync(`${saved.files[0]}.json`, 'utf8')).toThrow()
  })

  test('a file the USER named gets no sidecar', async () => {
    // Studio re-makes scene.png until it is right, in the user's own folder.
    // Dropping scene.png.json beside it is litter in a directory that is not
    // ours — the sidecar is for the gallery, which only owns the pictures dir.
    const named = join(dir, 'mine', 'scene.jpg')
    const saved = await savePictures([await jpeg()], {
      saveTo: named,
      prompt: 'x',
      now: NOW,
      made: { engine: { id: 'cloudflare', label: 'Cloudflare' } },
    })
    expect(saved.files[0]).toBe(named)
    expect(() => readFileSync(`${named}.json`, 'utf8')).toThrow()
  })

  test("a file named inside Golaam's own home (a Studio project) keeps what made it (film R)", async () => {
    // Film R (2026-11-27): MakePicture saved warm-bg.jpg into the project "Ballery"; the project's Made
    // tab could then not say its prompt or offer Make it again. Golaam's home is Golaam's folder: no litter.
    const saved = process.env.GOLAAM_CONFIG_DIR
    process.env.GOLAAM_CONFIG_DIR = join(dir, 'home')
    try {
      const named = join(dir, 'home', 'studio', 'work', 'ballery', 'warm-bg.jpg')
      await savePictures([await jpeg()], { saveTo: named, prompt: 'cream linen', now: NOW, made: { prompt: 'cream linen', engine: { id: 'cloudflare', label: 'Cloudflare' } } })
      expect(JSON.parse(readFileSync(`${named}.json`, 'utf8'))).toMatchObject({ kind: 'picture', prompt: 'cream linen' })
    } finally {
      if (saved === undefined) delete process.env.GOLAAM_CONFIG_DIR
      else process.env.GOLAAM_CONFIG_DIR = saved
    }
  })

  test('no `made` means no sidecar, and the picture is still saved', async () => {
    const saved = await savePictures([await jpeg()], { saveTo: dir, prompt: 'plain', now: NOW })
    expect(readFileSync(saved.files[0]!).length).toBeGreaterThan(0)
    expect(() => readFileSync(`${saved.files[0]}.json`, 'utf8')).toThrow()
  })

  test('generated names never overwrite; a named file does', async () => {
    const picture = await jpeg()
    const first = await savePictures([picture], { saveTo: dir, prompt: 'A red apple!', now: NOW })
    const second = await savePictures([picture], { saveTo: dir, prompt: 'A red apple!', now: NOW })
    expect(first.files[0]).toBe(join(dir, '20260914-153012-a-red-apple.jpg'))
    expect(second.files[0]).toBe(join(dir, '20260914-153012-a-red-apple-2.jpg'))

    const named = join(dir, 'scene', 'scene.jpg')
    const again = await savePictures([picture], { saveTo: named, prompt: 'x', now: NOW })
    const third = await savePictures([picture], { saveTo: named, prompt: 'x', now: NOW })
    expect([again.files[0], third.files[0]]).toEqual([named, named])
  })

  test('a JPEG asked for as .png is converted, not renamed', async () => {
    // generate.py once wrote JPEG bytes to scene.png; anything validating a
    // file by its extension then rejected it.
    const saved = await savePictures([await jpeg()], {
      saveTo: join(dir, 'scene.png'),
      prompt: 'x',
      now: NOW,
    })
    expect(saved.files[0]).toBe(join(dir, 'scene.png'))
    expect(sniffPicture(readFileSync(saved.files[0]!))).toBe('png')
  })
})
