/**
 * Golaam on your phone, through a Telegram bot (step 4, boards 8–9).
 *
 * No new road: Telegram is one more surface on Activity.
 *   - What Golaam noticed (notices.ts), what needs you (a task's review files),
 *     and work it finished (task folders) are sent as messages. A review's
 *     Approve / Don't proceed buttons answer the same review file the Activity
 *     page and /activity answer.
 *   - A message to the bot is the next turn of one ongoing "Telegram" chat: a
 *     background task (tasks.ts, `conversation`) that continues that chat's
 *     session, so it never runs in Bypass, its permission asks come back as
 *     buttons, and Activity shows and can stop it.
 *
 * The runner (web-ui/runner.mjs) does the polling: its pid lock means one
 * poller per bot, as OpenClaw guards it. Plain HTTPS to the Bot API; no port is
 * opened and nothing new is installed.
 *
 * Pairing, after OpenClaw's (src/pairing): an 8-character code without 0/O/1/I,
 * good for an hour. Golaam shows it (and a t.me link that sends it); the first
 * Telegram account to send it becomes the owner, and the only one: anyone else
 * who messages the bot is ignored.
 *
 * Two files in ~/.golaam/telegram/: config.json (the bot, the owner, what to
 * send, a pending code), changed by Settings and by pairing; runtime.json (the
 * update offset, the chat, what was already sent), written only by the runner.
 * The token itself is TELEGRAM_BOT_TOKEN in Golaam's .env, with the other keys.
 * Telegram bot chats are not end-to-end encrypted: nothing secret is sent.
 */
import { randomInt } from 'crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'fs'
import { homedir } from 'os'
import { join, resolve, sep } from 'path'
import { listResearchJobs, startResearchJob } from '../../commands/research/researchJob.js'
import { parseDotenv, repoDotenvPath } from '../../utils/dotenv.js'
import { getConfigHomeDir } from '../../../engines/home.ts'
import { findTranscript } from '../../utils/transcriptView.js'
import { whatToTell } from '../activity/tell.js'
import { answerReview, createTask, filesMade, getTask, listTasks, madeFile, rescueWarmHandoff, reviewWords, stopTask, taskFiles } from '../activity/tasks.js'
import { activityMessage, esc, filesToSend, finishedMessage, markdownToHtml, noticeMessage, reviewMessage, reviewOutcome, scheduledMessage, type Button, type GlanceItem } from './format.js'
import { answerPick, browseModels, modelView, PHONE_COMMANDS, phoneCommand, runsOnFor, type PhoneContext, type PhonePick, type PhoneSettings } from './phone.js'

export const TOKEN_VAR = 'TELEGRAM_BOT_TOKEN'
export const PAIRING_MS = 60 * 60_000
/** Telegram's limit is 4096; a little room for the prefix. */
const CHUNK = 3900
const KEEP_SENT = 300

// ---------- the Bot API ----------

export type TgUser = { id: number; first_name?: string; last_name?: string; username?: string }
export type TgFile = { file_id: string; file_size?: number; file_name?: string; mime_type?: string }
export type TgMessage = { message_id: number; chat: { id: number; type: string }; from?: TgUser; text?: string; caption?: string; photo?: TgFile[]; document?: TgFile; date?: number }
export type TgUpdate = { update_id: number; message?: TgMessage; callback_query?: { id: string; from: TgUser; data?: string; message?: TgMessage } }
export type TelegramCall = (method: string, body?: Record<string, unknown>, timeoutMs?: number) => Promise<any>

export class TelegramError extends Error {
  constructor(message: string, readonly code?: number) {
    super(message)
  }
}

/** One Bot API method. The token is in the address only: it is never logged or returned. */
export function telegramClient(token: string, fetchImpl: typeof fetch = fetch): TelegramCall {
  return async (method, body = {}, timeoutMs = 30_000) => {
    let res: Response
    try {
      res = await fetchImpl(`https://api.telegram.org/bot${token}/${method}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
      })
    } catch (e) {
      throw new TelegramError(`Could not reach Telegram (${(e as Error).name === 'TimeoutError' ? 'timed out' : 'no connection'}).`)
    }
    const data = (await res.json().catch(() => ({ ok: false, description: `HTTP ${res.status}` }))) as { ok: boolean; result?: unknown; description?: string; error_code?: number }
    if (!data.ok) throw new TelegramError(data.description ?? 'Telegram refused it.', data.error_code ?? res.status)
    return data.result
  }
}

// ---------- the two files ----------

export type Sends = { new: boolean; needsYou: boolean; finished: boolean; chat: boolean }
export type TelegramConfig = {
  bot?: { id: number; username: string; name: string }
  owner?: { id: number; chatId: number; name: string; pairedAt: number }
  pairing?: { code: string; expires: number }
  sends: Sends
  /** The phone chat's own provider, model, effort and folder (/model, /provider, /effort, /folder). */
  phone?: PhoneSettings
}
export type TelegramRuntime = {
  offset: number
  /** The chat now: its conversation (session), its id in Activity (thread, new with /new), the turn going. */
  chat: { session?: string; thread?: string; taskId?: string; pending: string[]; typedAt?: number }
  /** A review sent as a photo (Golaam's browser, board 18) has a caption, edited as one. */
  sent: { notices: string[]; reviews: Record<string, { messageId: number; text: string; photo?: boolean }>; tasks: string[] }
  error?: string
  /** What connecting set up (the menu, description, picture), and whether the picture took. */
  setupVersion?: number
  picture?: boolean
  /** The list a /model, /provider, /effort, /folder or /chats message's buttons choose from. */
  pick?: PhonePick
  /** /research jobs started from the phone, whose report is sent here when done. */
  research?: string[]
  /** Paper drafts whose outline the phone was told is waiting (board "Paper draft"): told once. */
  outlines?: string[]
}

const DEFAULT_SENDS: Sends = { new: true, needsYou: true, finished: true, chat: true }

export const getTelegramDir = () => join(getConfigHomeDir(), 'telegram')
const configPath = () => join(getTelegramDir(), 'config.json')
const runtimePath = () => join(getTelegramDir(), 'runtime.json')

function writeAtomic(path: string, text: string): void {
  mkdirSync(getTelegramDir(), { recursive: true })
  const tmp = `${path}.${process.pid}.tmp`
  writeFileSync(tmp, text, { encoding: 'utf8', mode: 0o600 })
  renameSync(tmp, path)
}
function readJson<T>(path: string): T | undefined {
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as T
  } catch {
    return undefined
  }
}

export function readConfig(): TelegramConfig {
  const c = readJson<Partial<TelegramConfig>>(configPath()) ?? {}
  return { ...c, sends: { ...DEFAULT_SENDS, ...(c.sends ?? {}) } }
}
export function writeConfig(config: TelegramConfig): void {
  writeAtomic(configPath(), JSON.stringify(config, null, 2))
}
export function readRuntime(): TelegramRuntime {
  const r = readJson<Partial<TelegramRuntime>>(runtimePath()) ?? {}
  return {
    offset: r.offset ?? 0,
    chat: { pending: [], ...(r.chat ?? {}) },
    sent: { notices: [], reviews: {}, tasks: [], ...(r.sent ?? {}) },
    ...(r.error ? { error: r.error } : {}),
    // Kept across reads: dropping setupVersion set the bot up again on every pass.
    ...(r.setupVersion ? { setupVersion: r.setupVersion, picture: Boolean(r.picture) } : {}),
    ...(r.pick ? { pick: r.pick } : {}),
    ...(r.research?.length ? { research: r.research } : {}),
  }
}
export function writeRuntime(runtime: TelegramRuntime): void {
  // Disconnected meanwhile: nothing to keep.
  if (!existsSync(configPath())) return
  const trim = (list: string[]) => list.slice(-KEEP_SENT)
  writeAtomic(runtimePath(), JSON.stringify({ ...runtime, sent: { ...runtime.sent, notices: trim(runtime.sent.notices), tasks: trim(runtime.sent.tasks) } }, null, 2))
}

/** The bot's token: this process's, or Golaam's .env (the runner does not start through the CLI). */
export function readToken(): string {
  const own = process.env[TOKEN_VAR]?.trim()
  if (own) return own
  const path = repoDotenvPath()
  if (!path) return ''
  try {
    return parseDotenv(readFileSync(path, 'utf8'))[TOKEN_VAR]?.trim() ?? ''
  } catch {
    return ''
  }
}

/** Connected and worth polling for: a token and the bot it belongs to. */
export function telegramActive(): boolean {
  return Boolean(readConfig().bot && readToken())
}

// ---------- pairing ----------

/** No 0, O, 1 or I: a code read off a screen and typed on a phone (OpenClaw's alphabet). */
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'

export function pairingCode(): string {
  return Array.from({ length: 8 }, () => ALPHABET[randomInt(ALPHABET.length)]).join('')
}

/** "k7px 3qma", "/start K7PX3QMA", "K7PX-3QMA" → "K7PX3QMA". */
export function normalizeCode(text: string): string {
  return text.replace(/^\/start(@\w+)?/i, '').replace(/[\s-]/g, '').toUpperCase()
}

function whoIs(user: TgUser): string {
  return [user.first_name, user.last_name].filter(Boolean).join(' ') || (user.username ? `@${user.username}` : `user ${user.id}`)
}

// ---------- what Settings does ----------

export type TelegramStatus = {
  connected: boolean
  bot?: { username: string; name: string }
  owner?: { name: string; pairedAt: number }
  pairing?: { code: string; link: string; expires: number }
  sends: Sends
  error?: string
  /** False when Telegram would not take the orb as the bot's picture: Settings says how in BotFather. */
  picture?: boolean
}

export function telegramStatus(now = Date.now()): TelegramStatus {
  const config = readConfig()
  const token = readToken()
  const pairing = config.bot && !config.owner && config.pairing && config.pairing.expires > now
    ? { ...config.pairing, link: `https://t.me/${config.bot.username}?start=${config.pairing.code}` }
    : undefined
  return {
    connected: Boolean(token && config.bot),
    ...(config.bot ? { bot: { username: config.bot.username, name: config.bot.name } } : {}),
    ...(config.owner ? { owner: { name: config.owner.name, pairedAt: config.owner.pairedAt } } : {}),
    ...(pairing ? { pairing } : {}),
    sends: config.sends,
    ...(readRuntime().error ? { error: readRuntime().error } : {}),
    ...(readRuntime().setupVersion ? { picture: Boolean(readRuntime().picture) } : {}),
  }
}

/** A token from BotFather: checked with Telegram, then kept with the other keys. */
export async function connectTelegram(token: string, deps: { call?: TelegramCall; saveToken?: (t: string) => void; now?: number } = {}): Promise<{ status?: TelegramStatus; error?: string }> {
  const clean = token.trim()
  if (!/^\d{5,}:[A-Za-z0-9_-]{30,}$/.test(clean)) return { error: 'That does not look like a bot token. BotFather gives one like 123456789:AA…' }
  const call = deps.call ?? telegramClient(clean)
  let me: { id: number; username?: string; first_name?: string; is_bot?: boolean }
  try {
    me = await call('getMe', {}, 15_000)
  } catch (e) {
    return { error: e instanceof TelegramError && (e.code === 401 || e.code === 404) ? 'Telegram did not accept that token. Copy it again from BotFather.' : (e as Error).message }
  }
  if (!me?.is_bot || !me.username) return { error: 'That token is not a bot’s.' }
  if (deps.saveToken) deps.saveToken(clean)
  // golaam-next: its key store writes asynchronously; the token is read right after.
  else await (await import('../connections.ts')).upsertEnvVar(TOKEN_VAR, clean)
  const previous = readConfig()
  const sameBot = previous.bot?.id === me.id
  writeConfig({
    bot: { id: me.id, username: me.username, name: me.first_name ?? me.username },
    // A different bot is paired again; the same one keeps its owner.
    ...(sameBot && previous.owner ? { owner: previous.owner } : {}),
    ...(sameBot && previous.owner ? {} : { pairing: { code: pairingCode(), expires: (deps.now ?? Date.now()) + PAIRING_MS } }),
    sends: previous.sends,
  })
  if (!sameBot) rmSync(runtimePath(), { force: true })
  return { status: telegramStatus(deps.now) }
}

/** A fresh code, for pairing (again). */
export function newPairing(now = Date.now()): TelegramStatus {
  const config = readConfig()
  if (config.bot) writeConfig({ ...config, pairing: { code: pairingCode(), expires: now + PAIRING_MS } })
  return telegramStatus(now)
}

/** Forget the phone: the bot stays connected, waiting for a new pairing. */
export function forgetPhone(now = Date.now()): TelegramStatus {
  const { owner: _o, ...config } = readConfig()
  writeConfig(config)
  rmSync(runtimePath(), { force: true })
  return newPairing(now)
}

export function setSends(patch: Partial<Sends>): TelegramStatus {
  const config = readConfig()
  const sends = { ...config.sends }
  for (const key of Object.keys(DEFAULT_SENDS) as (keyof Sends)[]) if (typeof patch[key] === 'boolean') sends[key] = patch[key]!
  writeConfig({ ...config, sends })
  return telegramStatus()
}

/** Disconnect: the token leaves .env, and Golaam forgets the bot and your phone. */
export async function disconnectTelegram(deps: { removeToken?: () => void } = {}): Promise<TelegramStatus> {
  if (deps.removeToken) deps.removeToken()
  else await (await import('../connections.ts')).removeEnvVar(TOKEN_VAR)
  rmSync(getTelegramDir(), { recursive: true, force: true })
  return telegramStatus()
}

// ---------- who the bot is (board 11) ----------

/** Bumped when what connecting sets up changes, so an old bot is set up again once. */
export const SETUP_VERSION = 2

/** The Menu: every command the phone has (board 14). */
export const COMMANDS = PHONE_COMMANDS.map(c => ({ command: c.name, description: c.description }))

/** The orb, as the bot's picture (web-ui/public/golaam-orb.png). */
export function orbPath(root = process.env.GOLAAM_PROJECT_ROOT ?? process.cwd()): string {
  return join(root, 'web-ui', 'public', 'golaam-orb.png')
}

/**
 * The commands in the Menu button, the description, and the orb as its
 * picture: so the bot looks like Golaam, not a bare bot. The picture needs a
 * Bot API that can set it; where it cannot, Settings says how (BotFather).
 */
export async function setUpBot(deps: Pick<Deps, 'call' | 'upload'>): Promise<{ picture: boolean }> {
  await deps.call('setMyCommands', { commands: COMMANDS }).catch(() => {})
  await deps.call('setChatMenuButton', { menu_button: { type: 'commands' } }).catch(() => {})
  await deps.call('setMyDescription', { description: 'Your Golaam, on your phone. What it noticed, what needs you, and a chat, from your own computer.' }).catch(() => {})
  await deps.call('setMyShortDescription', { short_description: 'Your Golaam, on your phone.' }).catch(() => {})
  let picture = false
  if (deps.upload && existsSync(orbPath())) {
    picture = await deps.upload('setMyProfilePhoto', { photo: JSON.stringify({ type: 'static', photo: 'attach://orb' }) }, { field: 'orb', path: orbPath(), name: 'golaam.png' })
      .then(() => true, () => false)
  }
  return { picture }
}

// ---------- messages in ----------

export type Upload = (method: string, fields: Record<string, string | number>, file: { field: string; path: string; name?: string }) => Promise<any>

export type Deps = {
  call: TelegramCall
  now: number
  startTask?: (dir: string) => void
  /** Sends a file (a picture, a document, the bot's photo). */
  upload?: Upload
  /** Today's glance, for /activity. */
  glance?: () => Promise<{ items: GlanceItem[]; coming: { title: string; nextRunAt: number }[] }>
  /** A photo or file sent to the bot, saved on the computer: its path, or why not. */
  download?: (file: TgFile, name: string) => Promise<{ path?: string; error?: string }>
  /** /research: starts a job, its id. */
  research?: (topic: string) => string
  /** Whether a chat is still there (tests); by default, its file on disk. */
  chatExists?: (session: string) => unknown
}

/** The Bot API takes files a bot uploads up to 50 MB. */
export const PHONE_FILE_LIMIT = 50 * 1024 * 1024

/**
 * A file sent to the paired phone because the person pressed Send to my phone
 * (Studio's Ready to post, slice 4e). Only Golaam's own files go; a video as a
 * video, a picture as a photo, the rest as a file, with the words given.
 */
export async function sendFileToPhone(
  path: string,
  caption = '',
  deps: { upload?: Upload; token?: string; size?: (p: string) => number } = {},
): Promise<{ ok: boolean; error?: string }> {
  const chatId = readConfig().owner?.chatId
  const token = deps.token ?? readToken()
  if (!chatId || !token) return { ok: false, error: 'Your phone is not set up yet: Settings › Your phone.' }
  const home = resolve(getConfigHomeDir())
  const file = resolve(String(path || ''))
  if (!file.startsWith(home + sep) || !existsSync(file)) return { ok: false, error: "Only Golaam's own folders can be sent from here, and the file must be there." }
  const bytes = (deps.size ?? (p => statSync(p).size))(file)
  if (bytes > PHONE_FILE_LIMIT) return { ok: false, error: `It is ${Math.round(bytes / 1024 / 1024)} MB; the phone link takes up to 50 MB. Show in folder, and send it another way.` }
  const kind = /\.(mp4|mov|m4v)$/i.test(file) ? 'video' : /\.(png|jpe?g|webp)$/i.test(file) && bytes <= 10 * 1024 * 1024 ? 'photo' : 'document'
  const method = { video: 'sendVideo', photo: 'sendPhoto', document: 'sendDocument' }[kind]
  const fields: Record<string, string | number> = { chat_id: chatId }
  if (caption.trim()) fields.caption = caption.trim().slice(0, 1024)
  if (kind === 'video') fields.supports_streaming = 'true'
  try {
    await (deps.upload ?? telegramUpload(token))(method, fields, { field: kind, path: file })
    return { ok: true }
  } catch (error) {
    return { ok: false, error: `The phone link refused it: ${error instanceof Error ? error.message : String(error)}` }
  }
}

/** One upload to the Bot API, as multipart form data. */
export function telegramUpload(token: string, fetchImpl: typeof fetch = fetch): Upload {
  return async (method, fields, file) => {
    const form = new FormData()
    for (const [k, v] of Object.entries(fields)) form.append(k, String(v))
    form.append(file.field, new Blob([readFileSync(file.path)]), file.name ?? file.path.split(/[\\/]/).pop())
    const res = await fetchImpl(`https://api.telegram.org/bot${token}/${method}`, { method: 'POST', body: form, signal: AbortSignal.timeout(60_000) })
    const data = (await res.json().catch(() => ({ ok: false }))) as { ok: boolean; result?: unknown; description?: string; error_code?: number }
    if (!data.ok) throw new TelegramError(data.description ?? 'Telegram refused the file.', data.error_code ?? res.status)
    return data.result
  }
}

/**
 * A message in Telegram HTML, with its buttons. Should Telegram refuse the
 * formatting, the same words go as plain text rather than not at all.
 */
async function say(deps: Deps, chatId: number, text: string, buttons?: Button[][], extra: Record<string, unknown> = {}): Promise<number | undefined> {
  const markup = buttons?.length ? { reply_markup: { inline_keyboard: buttons } } : {}
  try {
    const sent = await deps.call('sendMessage', { chat_id: chatId, text, parse_mode: 'HTML', link_preview_options: { is_disabled: true }, ...markup, ...extra })
    return sent?.message_id
  } catch (e) {
    if (!(e instanceof TelegramError) || e.code !== 400) throw e
    const plain = text.replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')
    const sent = await deps.call('sendMessage', { chat_id: chatId, text: plain, link_preview_options: { is_disabled: true }, ...markup, ...extra })
    return sent?.message_id
  }
}

/** Replace a message's text (and drop or change its buttons); quietly, since it may be gone. */
async function edit(deps: Deps, chatId: number, messageId: number, text: string, buttons?: Button[][], photo = false): Promise<void> {
  if (photo) {
    await deps.call('editMessageCaption', { chat_id: chatId, message_id: messageId, caption: text, parse_mode: 'HTML', ...(buttons ? { reply_markup: { inline_keyboard: buttons } } : {}) }).catch(() => {})
    return
  }
  await deps.call('editMessageText', { chat_id: chatId, message_id: messageId, text, parse_mode: 'HTML', link_preview_options: { is_disabled: true }, ...(buttons ? { reply_markup: { inline_keyboard: buttons } } : {}) }).catch(() => {})
}

/** Long text in pieces Telegram accepts, split at line ends where it can. */
export function chunks(text: string, size = CHUNK): string[] {
  const out: string[] = []
  let rest = text.trim()
  while (rest.length > size) {
    let cut = rest.lastIndexOf('\n', size)
    if (cut < size / 2) cut = size
    out.push(rest.slice(0, cut).trimEnd())
    rest = rest.slice(cut).trimStart()
  }
  if (rest) out.push(rest)
  return out
}

/** Golaam's own words, formatted: headings, bold, lists, code, folded sources. */
async function sayMarkdown(deps: Deps, chatId: number, markdown: string, buttons?: Button[][]): Promise<void> {
  const parts = chunks(markdown)
  for (const [i, part] of parts.entries()) await say(deps, chatId, markdownToHtml(part), i === parts.length - 1 ? buttons : undefined)
}

/** One update from Telegram. Changes the config (pairing) and runtime in place. */
export async function handleUpdate(update: TgUpdate, config: TelegramConfig, runtime: TelegramRuntime, deps: Deps): Promise<{ configChanged: boolean }> {
  const callback = update.callback_query
  if (callback) {
    if (!config.owner || callback.from.id !== config.owner.id) return { configChanged: false }
    await answerButton(callback, config, runtime, deps)
    return { configChanged: false }
  }
  const message = update.message
  if (!message?.from || message.chat.type !== 'private') return { configChanged: false }
  const text = (message.text ?? '').trim()

  // Not the owner: the pairing code, or nothing at all.
  if (!config.owner || message.from.id !== config.owner.id) {
    if (config.owner || !config.pairing || config.pairing.expires <= deps.now) return { configChanged: false }
    // While a code is waiting, say what the bot wants; once paired, strangers get nothing.
    if (normalizeCode(text) !== config.pairing.code) {
      await say(deps, message.chat.id, 'Send me the 8-letter code Golaam shows in <b>Settings → Your phone</b> (or <code>/telegram</code> in the terminal).')
      return { configChanged: false }
    }
    config.owner = { id: message.from.id, chatId: message.chat.id, name: whoIs(message.from), pairedAt: deps.now }
    delete config.pairing
    await say(deps, message.chat.id, `<b>Paired.</b> This is Golaam, on ${esc(whoIs(message.from))}’s computer.\n<i>Message me as in a chat. I will also send what I notice, what needs you, and work I finish. /help lists the rest.</i>`)
    return { configChanged: true }
  }

  const chatId = config.owner.chatId
  let turn: string | undefined
  if (text.startsWith('/')) {
    const { send } = await phoneCommand(text, phoneContext(config, runtime, deps))
    turn = send
  } else if (message.photo?.length || message.document) {
    // A photo or a file, with its question: saved on the computer, then read like a Golaam-Web attachment.
    const file = message.document ?? message.photo!.at(-1)!
    const name = message.document?.file_name ?? `photo-${message.message_id}.jpg`
    const saved = deps.download ? await deps.download(file, name) : { error: 'Files cannot be received here.' }
    if (!saved.path) {
      await say(deps, chatId, `<i>${esc(saved.error ?? 'I could not get that file.')}</i>`)
      return { configChanged: false }
    }
    turn = `The user attached these file(s) — use the Read tool to view their contents:\n${saved.path}\n\n${(message.caption ?? '').trim() || (message.photo ? 'What is in this picture?' : 'Have a look at this file.')}`
  } else if (!text) {
    await say(deps, chatId, '<i>I can read messages, photos and files here.</i>')
  } else {
    turn = text
  }
  if (turn) {
    if (!config.sends.chat) await say(deps, chatId, '<i>Chatting from Telegram is turned off in Golaam (Settings → Your phone).</i>')
    else {
      runtime.chat.pending.push(turn)
      await typing(deps, runtime, chatId)
    }
  }
  return { configChanged: false }
}

/** Telegram's own "typing…" (it lasts five seconds, so it is sent again while a turn works). */
async function typing(deps: Deps, runtime: TelegramRuntime, chatId: number): Promise<void> {
  runtime.chat.typedAt = deps.now
  await deps.call('sendChatAction', { chat_id: chatId, action: 'typing' }).catch(() => {})
}

/** What a phone command may touch: this chat, the phone's choices, and the rest of Golaam. */
function phoneContext(config: TelegramConfig, runtime: TelegramRuntime, deps: Deps): PhoneContext {
  const chatId = config.owner!.chatId
  config.phone ??= {}
  return {
    phone: config.phone,
    chat: runtime.chat,
    now: deps.now,
    reply: async (html, buttons) => {
      await say(deps, chatId, html, buttons)
    },
    // Settings writes config.json too: only the phone's choices are changed on the file as it is now.
    saveSettings: () => writeConfig({ ...readConfig(), phone: config.phone }),
    setPick: pick => {
      runtime.pick = pick
    },
    activity: async () => {
      const glance = deps.glance ? await deps.glance() : { items: [], coming: [] }
      return activityMessage(glance.items, glance.coming, deps.now)
    },
    scheduled: async () => {
      const { listSchedules } = await import('../activity/schedules.js')
      return scheduledMessage(listSchedules(deps.now), deps.now)
    },
    startResearch: topic => {
      if (!deps.research) return
      runtime.research = [...(runtime.research ?? []), deps.research(topic)]
    },
    chatFolder: () => chatFolder(),
  }
}

/** A button under one of Golaam's messages, tapped on the phone. */
async function answerButton(callback: NonNullable<TgUpdate['callback_query']>, config: TelegramConfig, runtime: TelegramRuntime, deps: Deps): Promise<void> {
  const data = callback.data ?? ''
  const chatId = config.owner!.chatId
  const toast = (text?: string) => deps.call('answerCallbackQuery', { callback_query_id: callback.id, ...(text ? { text } : {}) }).catch(() => {})

  // Approve / Don't proceed: the same answer file as the page.
  const review = /^([ad]):(r_[a-z0-9]+_[0-9a-f]{6})$/.exec(data)
  if (review) {
    const [, choice, reviewId] = review
    const owner = listTasks(deps.now).find(t => t.reviews.some(r => r.id === reviewId))
    const answered = owner ? answerReview(owner.id, reviewId!, { decision: choice === 'a' ? 'approve' : 'decline' }) : { error: 'This review is no longer waiting.' }
    const ok = 'ok' in answered
    await toast(ok ? (choice === 'a' ? 'Approved' : 'Not done') : answered.error)
    const sent = runtime.sent.reviews[reviewId!]
    if (sent) {
      await edit(deps, chatId, sent.messageId, `${sent.text}\n\n${ok ? reviewOutcome(choice === 'a' ? 'approve' : 'decline', 'phone') : reviewOutcome('gone', 'phone')}`, [], sent.photo)
      delete runtime.sent.reviews[reviewId!]
    }
    return
  }
  // /model's pages and makers: the same message, turned (board 25 B).
  if (data === 'nop') {
    await toast()
    return
  }
  const browsed = browseModels(runtime.pick, data)
  if (browsed) {
    if (browsed === 'stale') {
      await toast('That list is out of date: send /model again.')
      return
    }
    runtime.pick = browsed
    await toast()
    const view = modelView(browsed)
    if (callback.message) await edit(deps, chatId, callback.message.message_id, view.text, view.buttons)
    return
  }
  // A choice from /model, /provider, /effort, /folder or /chats (a model list can be hundreds long).
  const pick = /^pk:(\d{1,4})$/.exec(data)
  if (pick) {
    await toast()
    await answerPick(runtime.pick, Number(pick[1]), phoneContext(config, runtime, deps))
    if (callback.message) await edit(deps, chatId, callback.message.message_id, callback.message.text ? esc(callback.message.text) : '', [])
    delete runtime.pick
    return
  }
  // Read it: the whole result.
  const read = /^rd:(t_[a-z0-9]+_[0-9a-f]{6})$/.exec(data)
  if (read) {
    const task = getTask(read[1]!)
    await toast()
    if (task?.result) await sayMarkdown(deps, chatId, `**${task.title}**\n\n${task.result}`)
    else await say(deps, chatId, '<i>That is no longer here.</i>')
    return
  }
  // Send me the file: what the task made, as files (only what it saved with an approval).
  const send = /^sf:(t_[a-z0-9]+_[0-9a-f]{6})$/.exec(data)
  if (send) {
    const task = getTask(send[1]!)
    const files = task ? filesMade(task).map(f => madeFile(task.id, f)).filter((f): f is string => !!f).slice(0, 5) : []
    await toast(files.length ? 'Sending' : 'Nothing to send')
    for (const file of files) {
      const photo = /\.(png|jpe?g|webp)$/i.test(file)
      await deps.upload?.(photo ? 'sendPhoto' : 'sendDocument', { chat_id: chatId }, { field: photo ? 'photo' : 'document', path: file }).catch(() => {})
    }
    return
  }
  // Stop <task>.
  const stop = /^st:(t_[a-z0-9]+_[0-9a-f]{6})$/.exec(data)
  if (stop) {
    const stopped = stopTask(stop[1]!)
    await toast(stopped ? 'Stopping' : 'It is not running')
    return
  }
  // Review: what is waiting, sent again.
  if (data === 'rv:all') {
    await toast()
    for (const id of Object.keys(runtime.sent.reviews)) delete runtime.sent.reviews[id]
    return
  }
  // A road's reminder (board "Applications", 3.1, step 2d): Done ticks the step; Remind me in 3 days.
  const road = /^(dn|sz):(s_[a-z0-9]+_[0-9a-f]{6}):(\d{1,3})$/.exec(data)
  if (road) {
    const { markRoadStep, snoozeRoadStep } = await import('../activity/schedules.js')
    const n = Number(road[3])
    const done = road[1] === 'dn' ? markRoadStep(road[2]!, n, true) : snoozeRoadStep(road[2]!, n, deps.now + 3 * 86_400_000)
    await toast(done.error ? 'It is no longer followed' : road[1] === 'dn' ? 'Ticked: done' : 'I will remind you in 3 days')
    return
  }
  // Stop watching / Run now.
  const schedule = /^(pw|rn):(s_[a-z0-9]+_[0-9a-f]{6}|s_heartbeat)$/.exec(data)
  if (schedule) {
    const { getSchedule, runScheduleNow, updateSchedule } = await import('../activity/schedules.js')
    const s = getSchedule(schedule[2]!)
    if (!s) {
      await toast('It is no longer there')
      return
    }
    if (schedule[1] === 'pw') {
      updateSchedule(s.id, { enabled: false })
      await toast('Stopped watching')
      await say(deps, chatId, `<b>Stopped watching</b> ${esc(s.title)}\n<i>Turn it back on in Activity → Scheduled.</i>`)
    } else {
      runScheduleNow(s.id)
      await toast('Starting')
    }
    return
  }
  await toast()
}

// ---------- the chat ----------

/** Where a chat from the phone works: Golaam's default workspace (web-ui/routes/workspaces.mjs keeps the same rule). */
export function chatFolder(env = process.env): string {
  const preferred = env.GOLAAM_WORKSPACE_DIR ?? (env.GOLAAM_CONFIG_DIR ? join(env.GOLAAM_CONFIG_DIR, 'workspace') : join(homedir(), 'Golaam'))
  let folder = preferred
  try {
    if (!statSync(preferred).isDirectory()) folder = join(getConfigHomeDir(), 'workspace')
  } catch { /* not there yet */ }
  mkdirSync(folder, { recursive: true })
  return folder
}

/**
 * Waiting messages become the chat's next turn, one turn at a time, on the
 * phone's own model and in its folder. A command for Golaam (/compact,
 * /studio …) is a turn of its own: it must be the whole message to run.
 */
export async function startChatTurn(config: TelegramConfig, runtime: TelegramRuntime, deps: Deps): Promise<void> {
  const chat = runtime.chat
  if (!config.owner || chat.taskId || !chat.pending.length) return
  const command = chat.pending.findIndex(p => p.startsWith('/'))
  const take = command === 0 ? 1 : command > 0 ? command : chat.pending.length
  const text = chat.pending.slice(0, take).join('\n\n')
  chat.pending = chat.pending.slice(take)
  // Its chat was deleted (in Chats, or with /chats rm): a fresh one, said so, instead of a turn that cannot resume (board 26).
  if (chat.session && !(deps.chatExists ?? findTranscript)(chat.session)) {
    chat.session = undefined
    chat.thread = undefined
    await say(deps, config.owner.chatId, 'That chat was deleted in Golaam, so this is a fresh one.')
  }
  const { task, error } = createTask({
    title: `Telegram: ${text.split(/\r?\n/)[0]!.slice(0, 60)}`,
    prompt: text,
    cwd: config.phone?.folder && existsSync(config.phone.folder) ? config.phone.folder : chatFolder(),
    runsOn: runsOnFor(config.phone),
    origin: { channel: 'telegram' },
    conversation: { channel: 'telegram', resumeSession: chat.session, thread: (chat.thread ??= `c_${deps.now.toString(36)}`) },
  }, deps.startTask)
  if (!task) {
    await say(deps, config.owner.chatId, `<b>I could not start on that</b>\n<i>${esc(error ?? 'No reason given.')}</i>`)
    return
  }
  chat.taskId = task.id
  await typing(deps, runtime, config.owner.chatId)
}

/** While the turn works, Telegram's typing dots; when it ends, the answer and its files. */
async function followChat(config: TelegramConfig, runtime: TelegramRuntime, deps: Deps): Promise<void> {
  const chat = runtime.chat
  if (!chat.taskId || !config.owner) return
  // Handed to the chat's warm Golaam just as it went: started on its own instead.
  rescueWarmHandoff('telegram', deps.startTask)
  const task = getTask(chat.taskId)
  const chatId = config.owner.chatId
  if (!task) {
    chat.taskId = undefined
    return
  }
  if (task.status === 'running' || task.status === 'queued') {
    // Not while it waits on a review: then it is the phone's turn, not Golaam's.
    if (!task.reviews.length && deps.now - (chat.typedAt ?? 0) >= 4_000) await typing(deps, runtime, chatId)
    return
  }
  const session = taskFiles.sessionOf(task.dir)
  if (session) chat.session = session
  if (task.status === 'done') {
    await sayMarkdown(deps, chatId, task.result ?? 'Done.')
    // Pictures and files it made or named arrive as themselves (only from its folder or Golaam's).
    if (deps.upload) {
      for (const file of filesToSend(task.result ?? '', [task.cwd, getConfigHomeDir()], existsSync)) {
        await deps.upload(file.photo ? 'sendPhoto' : 'sendDocument', { chat_id: chatId }, { field: file.photo ? 'photo' : 'document', path: file.path }).catch(() => {})
      }
    }
  } else {
    await say(deps, chatId, task.status === 'stopped' ? '<b>Stopped.</b>' : `<b>That did not finish</b>\n<i>${esc(task.error ?? 'No reason given.')}</i>`)
  }
  runtime.sent.tasks.push(task.id)
  chat.taskId = undefined
  chat.typedAt = undefined
}

/** /research from the phone: its report, when done, as a message and as the file. */
async function followResearch(config: TelegramConfig, runtime: TelegramRuntime, deps: Deps): Promise<void> {
  if (!runtime.research?.length || !config.owner) return
  const jobs = listResearchJobs(50)
  const chatId = config.owner.chatId
  const going: string[] = []
  for (const id of runtime.research) {
    const job = jobs.find(j => j.id === id)
    if (!job) continue
    if (job.status === 'done' && job.report) {
      const first = (() => {
        try {
          return readFileSync(job.report, 'utf8').split(/\r?\n/).find(l => l.trim() && !l.startsWith('#'))?.trim() ?? ''
        } catch {
          return ''
        }
      })()
      await say(deps, chatId, `<b>Research done</b> ${esc(job.topic)}${first ? `\n<i>${esc(first.slice(0, 300))}</i>` : ''}`)
      await deps.upload?.('sendDocument', { chat_id: chatId }, { field: 'document', path: job.report, name: 'report.md' }).catch(() => {})
    } else if (job.status === 'failed') {
      await say(deps, chatId, `<b>Research did not finish</b> ${esc(job.topic)}${job.error ? `\n<i>${esc(job.error.slice(-300))}</i>` : ''}`)
    } else if (job.status === 'stopped') {
      // Stopped on the computer (board "Steer a research run"): said once, then no longer followed.
      await say(deps, chatId, `<b>Research stopped</b> ${esc(job.topic)}`)
    } else {
      // A paper draft's outline waiting (board "Paper draft"): said once; approved on the computer.
      if (job.live?.waiting && !runtime.outlines?.includes(id)) {
        await say(deps, chatId, `<b>Outline ready</b> ${esc(job.topic)}\nApprove it in Golaam on the computer: its card in Research, or /activity in the terminal.`)
        runtime.outlines = [...(runtime.outlines ?? []), id].slice(-20)
      }
      going.push(id)
    }
  }
  if (going.length) runtime.research = going
  else delete runtime.research
}

/** A photo or file sent to the bot, saved in Golaam's attachments (as Golaam-Web's are). Telegram hands bots up to 20 MB. */
export function telegramDownload(token: string, call: TelegramCall, fetchImpl: typeof fetch = fetch) {
  return async (file: TgFile, name: string): Promise<{ path?: string; error?: string }> => {
    if ((file.file_size ?? 0) > 20 * 1024 * 1024) return { error: 'That file is over 20 MB, the most Telegram hands to Golaam. Send it from the computer.' }
    try {
      const info: { file_path?: string } = await call('getFile', { file_id: file.file_id })
      if (!info?.file_path) return { error: 'Telegram did not hand over that file.' }
      const res = await fetchImpl(`https://api.telegram.org/file/bot${token}/${info.file_path}`, { signal: AbortSignal.timeout(60_000) })
      if (!res.ok) return { error: 'Telegram did not hand over that file.' }
      const dir = join(getConfigHomeDir(), 'attachments', 'telegram')
      mkdirSync(dir, { recursive: true })
      const safe = name.replace(/[^\w.\- ]+/g, '_').slice(-80) || 'file'
      const path = join(dir, `${Date.now().toString(36)}-${safe}`)
      writeFileSync(path, Buffer.from(await res.arrayBuffer()))
      return { path }
    } catch {
      return { error: 'I could not get that file from Telegram.' }
    }
  }
}

// ---------- messages out ----------

/** Everything that should be on the phone and is not yet. */
export async function deliver(config: TelegramConfig, runtime: TelegramRuntime, deps: Deps): Promise<void> {
  if (!config.owner) return
  const chatId = config.owner.chatId
  const since = config.owner.pairedAt
  await followChat(config, runtime, deps)
  await followResearch(config, runtime, deps)
  const tasks = listTasks(deps.now)
  // What to tell: the one road every channel reads (activity/tell.ts); the phone's own record of what it sent.
  const { tell, waiting } = whatToTell({
    since,
    now: deps.now,
    tasks,
    kinds: { needsYou: config.sends.needsYou, new: config.sends.new, finished: config.sends.finished },
    told: { reviews: id => Boolean(runtime.sent.reviews[id]), notices: id => runtime.sent.notices.includes(id), tasks: id => runtime.sent.tasks.includes(id) },
  })

  // Needs you: reviews, with their buttons. The chat's own always come here.
  for (const item of tell) {
    if (item.kind !== 'review') continue
    const { task, review } = item
    const words = reviewWords(task, review)
    const text = reviewMessage(task, review, deps.now, words)
    // Board 7: the no on the left, the yes on the right named by what it does (an email's Send, a skill's
    // Keep it, a command's Run it), as on every screen; the same answer file.
    const buttons = [[{ text: words.no, callback_data: `d:${review.id}` }, { text: words.yes, callback_data: `a:${review.id}` }]]
    // Golaam's browser acting (board 18): the page, the element ringed, with the question under it.
    const picture = review.picture ? join(task.dir, 'reviews', review.picture) : ''
    if (picture && deps.upload && existsSync(picture)) {
      const sent = await deps.upload('sendPhoto', { chat_id: chatId, caption: text, parse_mode: 'HTML', reply_markup: JSON.stringify({ inline_keyboard: buttons }) }, { field: 'photo', path: picture }).catch(() => null)
      if (sent?.message_id) {
        runtime.sent.reviews[review.id] = { messageId: sent.message_id, text, photo: true }
        continue
      }
    }
    const messageId = await say(deps, chatId, text, buttons)
    if (messageId) runtime.sent.reviews[review.id] = { messageId, text }
  }
  // Answered somewhere else: the buttons go, and the message says so.
  for (const [id, sent] of Object.entries(runtime.sent.reviews)) {
    if (waiting.has(id)) continue
    const decision = tasks.flatMap(t => t.decisions).find(d => d.id === id)
    await edit(deps, chatId, sent.messageId, `${sent.text}\n\n${reviewOutcome(decision ? decision.decision : 'gone', 'golaam')}`, [], sent.photo)
    delete runtime.sent.reviews[id]
  }

  // New: what a watch, the heartbeat or a schedule had to say.
  const notices = tell.flatMap(item => (item.kind === 'notice' ? [item.notice] : []))
  if (notices.length) {
    const { getSchedule } = await import('../activity/schedules.js')
    for (const n of notices) {
      const { text, buttons } = noticeMessage(n, { url: n.scheduleId ? getSchedule(n.scheduleId)?.url : undefined })
      await say(deps, chatId, text, buttons)
      runtime.sent.notices.push(n.id)
    }
  }

  // Work it finished: handed off from a chat (schedules already said so as notices).
  for (const item of tell) {
    if (item.kind !== 'finished') continue
    const { task } = item
    const { text, buttons } = finishedMessage(task, filesMade(task).filter(existsSync).length)
    await say(deps, chatId, text, buttons)
    runtime.sent.tasks.push(task.id)
  }
}

// ---------- the loop the runner runs ----------

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))

/** /research from the phone: the same background job Golaam-Web's Research page starts. */
const research = (topic: string) => startResearchJob(topic).id

/** What /activity in the bot shows: today's glance, and what is coming up. */
async function glance(): Promise<{ items: GlanceItem[]; coming: { title: string; nextRunAt: number }[] }> {
  const { activityToday, listActivity } = await import('../activity/activity.js')
  const { listSchedules } = await import('../activity/schedules.js')
  const today = activityToday(await listActivity())
  // The phone's own chat is not listed on the phone: you are in it.
  const items = today.items.filter(i => i.kind !== 'chat').map(i => ({ ...i, doing: i.kind === 'task' ? getTask(i.id)?.doing : undefined }))
  const coming = listSchedules()
    .filter(s => s.enabled && s.kind === 'schedule' && s.nextRunAt)
    .sort((a, b) => a.nextRunAt! - b.nextRunAt!)
    .map(s => ({ title: s.title, nextRunAt: s.nextRunAt! }))
  return { items, coming }
}

/**
 * Poll, answer, deliver, until told to stop. One pass waits up to 25 seconds
 * for a message (2 while a chat turn is going, to keep its typing dots up).
 */
export async function runTelegram({ keepGoing, log = () => {} }: { keepGoing: () => boolean; log?: (line: string) => void }): Promise<void> {
  let wait = 0
  while (keepGoing()) {
    if (wait) await sleep(wait)
    wait = 0
    const token = readToken()
    let config = readConfig()
    if (!token || !config.bot) {
      wait = 30_000
      continue
    }
    const call = telegramClient(token)
    const upload = telegramUpload(token)
    let runtime = readRuntime()
    // Once per bot (and again when what it sets up changes): its menu, description and picture.
    if (runtime.setupVersion !== SETUP_VERSION) {
      const { picture } = await setUpBot({ call, upload })
      runtime.setupVersion = SETUP_VERSION
      runtime.picture = picture
      writeRuntime(runtime)
      log(`telegram: set up the bot's menu and description${picture ? ' and picture' : ' (picture: set it in BotFather)'}`)
    }
    const busy = Boolean(runtime.chat.taskId || runtime.chat.pending.length)
    try {
      const updates: TgUpdate[] = await call('getUpdates', { offset: runtime.offset, timeout: busy ? 2 : 25, allowed_updates: ['message', 'callback_query'] }, (busy ? 2 : 25) * 1000 + 15_000)
      // Read again: Settings may have changed something during the wait.
      config = readConfig()
      runtime = readRuntime()
      if (!config.bot) continue
      const deps: Deps = { call, upload, now: Date.now(), glance, download: telegramDownload(token, call), research }
      for (const update of updates) {
        runtime.offset = update.update_id + 1
        const { configChanged } = await handleUpdate(update, config, runtime, deps)
        if (configChanged) {
          writeConfig(config)
          log(`telegram: paired with ${config.owner?.name}`)
        }
      }
      await startChatTurn(config, runtime, deps)
      await deliver(config, runtime, deps)
      delete runtime.error
      writeRuntime(runtime)
    } catch (e) {
      const code = e instanceof TelegramError ? e.code : undefined
      const message = code === 401 ? 'Telegram no longer accepts the bot’s token. Connect it again in Settings → Your phone.'
        : code === 409 ? 'Another program is reading this bot’s messages. Only one can.'
          : (e as Error).message
      runtime = readRuntime()
      runtime.error = message
      writeRuntime(runtime)
      log(`telegram: ${message}`)
      wait = code === 401 ? 5 * 60_000 : code === 409 ? 30_000 : 10_000
    }
  }
}
