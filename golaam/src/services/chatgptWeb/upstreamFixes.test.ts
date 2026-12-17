import { expect, test } from 'bun:test'
import { EventEmitter } from 'node:events'
import { chatGptAttachmentNamePattern } from './upstream/composer.js'
import { ChatGptStreamDiagnostics } from './upstream/stream-diagnostics.js'

// Fixes that came with upstream's v6.2.1 and v6.2.2 (miuuyy/codex-chatgpt-web, MIT), held here so a later
// sync cannot lose them quietly. Ported from upstream's tests/attachment-upload.test.ts and
// tests/stream-diagnostics.test.ts (#1034, #1037).

test('a picture ChatGPT turned into WebP is still known as the one sent (#1034)', () => {
  const png = chatGptAttachmentNamePattern('codex-input-image-1.png', 'image/png')
  expect(png.test('codex-input-image-1.png')).toBe(true)
  expect(png.test('codex-input-image-1.webp')).toBe(true)
  expect(png.test('codex-input-image-1 (1).webp')).toBe(true)
  expect(png.test('codex-input-image-1(20261202-091435).webp')).toBe(true)
  expect(png.test('codex-input-image-10.webp')).toBe(false)
  expect(png.test('codex-input-image-1(copy).webp')).toBe(false)
  expect(png.test('codex-input-image-1.jpeg')).toBe(false)
  const jpeg = chatGptAttachmentNamePattern('photo.jpeg', 'image/jpeg')
  expect(jpeg.test('photo.webp')).toBe(true)
  expect(jpeg.test('photo.jpg')).toBe(false)
  // Only pictures: a text file never matches a WebP.
  expect(chatGptAttachmentNamePattern('report.png', 'text/plain').test('report.webp')).toBe(false)
  expect(chatGptAttachmentNamePattern('plain.txt').test('plain.webp')).toBe(false)
})

const frame = (value: unknown) => `data: ${JSON.stringify(value)}\n\n`

test('a message ChatGPT rejects as too long, then cancels, is said at once, for that send only (#1037)', async () => {
  const rejections: number[] = []
  const session = new EventEmitter() as any
  session.send = async (method: string) =>
    method === 'Page.getFrameTree'
      ? { frameTree: { frame: { id: 'main' } } }
      : method === 'Network.streamResourceContent' ? { bufferedData: '' } : {}
  session.detach = async () => {}
  let submission = 0
  const observer = new (ChatGptStreamDiagnostics as any)(() => {}, () => rejections.push(submission))
  await observer.attach({ context: () => ({ newCDPSession: async () => session }) } as any)
  const tooLarge = { error: 'a message in any language', error_code: 'input_too_large', error_reason: 'last_user_message' }
  const stream = async (requestId: string, event: unknown) => {
    session.emit('Network.requestWillBeSent', { requestId, frameId: 'main', request: { method: 'POST', url: 'https://chatgpt.com/backend-api/f/conversation' } })
    session.emit('Network.responseReceived', { requestId, response: { status: 200, mimeType: 'text/event-stream' } })
    await new Promise(resolve => setImmediate(resolve))
    session.emit('Network.dataReceived', { requestId, data: Buffer.from(frame(event)).toString('base64') })
    session.emit('Network.loadingFailed', { requestId, canceled: true, errorText: 'net::ERR_ABORTED' })
    await new Promise(resolve => setImmediate(resolve))
  }
  observer.begin()
  submission = 1
  for (const [id, event] of [
    ['other-code', { ...tooLarge, error_code: 'rate_limited' }],
    ['other-reason', { ...tooLarge, error_reason: 'conversation' }],
    ['empty-message', { ...tooLarge, error: '' }],
    ['nested', { v: tooLarge }],
  ] as const) await stream(id, event)
  expect(rejections).toEqual([])
  await stream('rejected', tooLarge)
  expect(rejections).toEqual([1])
  // A stream from an earlier send cannot speak for the next one.
  session.emit('Network.requestWillBeSent', { requestId: 'stale', frameId: 'main', request: { method: 'POST', url: 'https://chatgpt.com/backend-api/f/conversation' } })
  session.emit('Network.responseReceived', { requestId: 'stale', response: { status: 200, mimeType: 'text/event-stream' } })
  await new Promise(resolve => setImmediate(resolve))
  session.emit('Network.dataReceived', { requestId: 'stale', data: Buffer.from(frame(tooLarge)).toString('base64') })
  observer.begin()
  submission = 2
  session.emit('Network.loadingFailed', { requestId: 'stale', canceled: true, errorText: 'net::ERR_ABORTED' })
  await new Promise(resolve => setImmediate(resolve))
  expect(rejections).toEqual([1])
  await observer.dispose()
})
