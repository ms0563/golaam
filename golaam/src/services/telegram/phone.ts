/**
 * Golaam's commands, on the phone (board 14). The ones the user chose: what is
 * useful and harmless from a phone. What changes who Golaam is or what it may
 * do stays on the computer, and says so, so a lost phone cannot change it.
 *
 * Three kinds:
 *   - native      done here, with buttons where the terminal has a screen:
 *                 /model, /provider, /effort, /folder, /chats, /research …
 *                 (Golaam's screen commands cannot run headless at all).
 *   - golaam      sent to the chat as Golaam's own command: the skills
 *                 (/studio, /scrape …) and text commands (/compact, /context).
 *   - computer    answered with where it lives.
 *
 * The phone chat's own choices (provider, model, effort, folder) live in
 * ~/.golaam/telegram/config.json and ride on each turn as the same variables
 * a Golaam-Web chat sets (runsOnFor), so choosing on the phone never changes
 * the terminal's or Golaam-Web's.
 *
 * Telegram command names allow no hyphen: /studio_caption is /studio-caption.
 */
import { readFileSync } from 'fs'
import * as sources from './sources.ts'
import { join } from 'path'
import { getConfigHomeDir } from '../../../engines/home.ts'
import { findTranscript } from '../../utils/transcriptView.js'
import { stopTask } from '../activity/tasks.js'
import { esc, shortPath, type Button } from './format.js'

export type PhoneSettings = { provider?: string; model?: string; effort?: string; folder?: string }

export type PhoneCommand = { name: string; description: string; run: 'native' | 'golaam' }

/** In the order the Menu shows them. */
export const PHONE_COMMANDS: PhoneCommand[] = [
  { name: 'new', description: 'A fresh chat', run: 'native' },
  { name: 'stop', description: 'Stop what I am doing', run: 'native' },
  { name: 'model', description: 'Choose the model', run: 'native' },
  { name: 'provider', description: 'Choose who answers', run: 'native' },
  { name: 'effort', description: 'How hard it thinks', run: 'native' },
  { name: 'folder', description: 'Where it works', run: 'native' },
  { name: 'chats', description: 'Past chats: continue one', run: 'native' },
  { name: 'rename', description: 'Rename this chat', run: 'native' },
  { name: 'activity', description: 'What is going, what needs you', run: 'native' },
  { name: 'scheduled', description: 'Schedules and watches', run: 'native' },
  { name: 'research', description: 'Deep research, in the background', run: 'native' },
  { name: 'memory', description: 'What Golaam remembers', run: 'native' },
  { name: 'status', description: 'Model, folder and account', run: 'native' },
  { name: 'usage', description: 'Plan limits', run: 'native' },
  { name: 'compact', description: 'Shrink this chat, keep a summary', run: 'golaam' },
  { name: 'context', description: 'How full this chat is', run: 'golaam' },
  { name: 'reach', description: 'Read anything on the internet', run: 'golaam' },
  { name: 'reach_doctor', description: 'What Golaam can reach right now', run: 'golaam' },
  { name: 'insights', description: 'A report on how you use Golaam', run: 'golaam' },
  { name: 'studio', description: 'Product photos and captions', run: 'golaam' },
  { name: 'studio_caption', description: 'Captions, descriptions and hashtags', run: 'golaam' },
  { name: 'studio_clean', description: 'Remove backgrounds from photos', run: 'golaam' },
  { name: 'studio_compose', description: 'Put a product into a scene', run: 'golaam' },
  { name: 'studio_generate', description: 'Make an image from a description', run: 'golaam' },
  { name: 'studio_inspect', description: 'Check images and fix what fails', run: 'golaam' },
  { name: 'studio_size', description: 'Resize images for each platform', run: 'golaam' },
  { name: 'studio_short', description: 'A short video about a topic', run: 'golaam' },
  { name: 'studio_video', description: 'Product photos into a short video', run: 'golaam' },
  { name: 'studio_outcome', description: 'Record what performed', run: 'golaam' },
  { name: 'scrape', description: 'Find new job postings', run: 'golaam' },
  { name: 'rank', description: 'Rank postings into a shortlist', run: 'golaam' },
  { name: 'apply', description: 'Draft an application', run: 'golaam' },
  { name: 'interview', description: 'Prepare for an interview', run: 'golaam' },
  { name: 'outcome', description: 'Record how an application went', run: 'golaam' },
  { name: 'upskill', description: 'Skill gaps, and what to learn', run: 'golaam' },
  { name: 'gmail_sync', description: 'Application status from Gmail', run: 'golaam' },
  { name: 'notion_sync', description: 'Push jobs to Notion', run: 'golaam' },
  { name: 'html_report', description: 'Your application dashboard', run: 'golaam' },
  { name: 'expand', description: 'Grow your profile from documents', run: 'golaam' },
  { name: 'golaam', description: 'Ask anything about Golaam', run: 'golaam' },
  { name: 'help', description: 'What I can do', run: 'native' },
  { name: 'skills', description: 'Studio and job search, in full', run: 'native' },
]

/** Golaam's commands that stay on the computer: they change who Golaam is or what it may do. */
export const COMPUTER_ONLY = new Set([
  'login', 'logout', 'extra-usage', 'upgrade', 'permissions', 'config', 'update-config', 'hooks', 'mcp', 'plugin',
  'reload-plugins', 'privacy-settings', 'telegram', 'update-golaam', 'setup-golaam', 'doctor', 'install-github-app',
  'install-slack-app', 'remote-env', 'batch', 'rewind', 'reset', 'init', 'ultrareview',
])

/** "/studio_caption@MyGolaamBot soft" → { name: 'studio_caption', golaam: 'studio-caption', args: 'soft' } */
export function parseCommand(text: string): { name: string; golaam: string; args: string } | null {
  const m = /^\/([A-Za-z0-9_-]{1,40})(?:@\w+)?(?:\s+([\s\S]*))?$/.exec(text.trim())
  if (!m) return null
  const name = m[1]!.toLowerCase().replace(/-/g, '_')
  return { name, golaam: name.replace(/_/g, '-'), args: (m[2] ?? '').trim() }
}

// ---------- the phone chat's choices, as a turn's variables ----------

/**
 * What a turn runs on (golaam-next): the OpenCode provider and model the phone
 * chose (task-run.mjs reads them); none chosen, the model the user last
 * chatted with. Effort rides as GOLAAM_EFFORT_LEVEL: OpenCode's variant of
 * that name, where the model has one.
 */
export function runsOnFor(phone: PhoneSettings = {}): Record<string, string> {
  return {
    ...(phone.provider ? { GOLAAM_ENGINE_PROVIDER: phone.provider, ...(phone.model ? { GOLAAM_ENGINE_MODEL: phone.model } : {}) } : {}),
    ...(phone.effort ? { GOLAAM_EFFORT_LEVEL: phone.effort } : {}),
  }
}

/** "claude-opus-5" → "Claude Opus 5"; "claude-sonnet-4-5-20250929" → "Claude Sonnet 4.5". */
export function modelLabel(id: string): string {
  if (!/^claude-/.test(id)) return id
  return id.replace(/-\d{8}$/, '').split('-').map(p => (/^\d/.test(p) ? p : p[0]!.toUpperCase() + p.slice(1))).join(' ').replace(/(\d) (\d)/, '$1.$2')
}

// ---------- /model: every model, a page at a time (board 25 B) ----------

/**
 * Where /model is in its list. A big list with makers in its names
 * ("google/gemini-2.5-pro") opens on the makers, then one maker's models in
 * pages; a short one goes straight to pages. Turning a page edits the same message.
 */
export type ModelBrowse = { provider: string; current?: string; query?: string; maker?: string; page: number; makerPage: number }

const PER_PAGE = 8
const MAKERS_PER_PAGE = 8
/** Longer than this, and named by maker, a list opens on its makers. */
const GROUP_OVER = 16
const MAKER_NAMES: Record<string, string> = {
  openai: 'OpenAI', qwen: 'Qwen', google: 'Google', anthropic: 'Anthropic', mistralai: 'Mistral', 'z-ai': 'Z.ai',
  deepseek: 'DeepSeek', nvidia: 'NVIDIA', 'meta-llama': 'Meta', meta: 'Meta', 'x-ai': 'xAI', moonshotai: 'Moonshot',
  minimax: 'MiniMax', cohere: 'Cohere', tencent: 'Tencent', microsoft: 'Microsoft', amazon: 'Amazon', ibm: 'IBM',
}

export const makerOf = (id: string): string => (id.indexOf('/') > 0 ? id.slice(0, id.indexOf('/')) : '')
export const makerName = (slug: string): string => (slug ? MAKER_NAMES[slug] ?? slug[0]!.toUpperCase() + slug.slice(1) : 'Other')
const byMaker = (ids: string[]): boolean => ids.length > GROUP_OVER && ids.filter(makerOf).length >= ids.length * 0.8

/** The makers in a list, the one with most models first. */
export function modelMakers(ids: string[]): { slug: string; count: number }[] {
  const counts = new Map<string, number>()
  for (const id of ids) counts.set(makerOf(id), (counts.get(makerOf(id)) ?? 0) + 1)
  return [...counts].map(([slug, count]) => ({ slug, count })).sort((a, b) => b.count - a.count || makerName(a.slug).localeCompare(makerName(b.slug)))
}

const inRows = (buttons: Button[], per: number): Button[][] => {
  const out: Button[][] = []
  buttons.forEach((b, i) => (i % per === 0 ? out.push([b]) : out.at(-1)!.push(b)))
  return out
}

/** The /model message as it stands: its words and buttons. */
export function modelView(pick: PhonePick): { text: string; buttons: Button[][] } {
  const b = pick.browse!
  const ids = pick.options.map(o => o.value)
  const now = b.current ? `\n${quiet('Now:')} ${esc(modelLabel(b.current))}` : ''
  const grouped = !b.query && byMaker(ids)

  if (grouped && b.maker === undefined) {
    const makers = modelMakers(ids)
    const pages = Math.ceil(makers.length / MAKERS_PER_PAGE)
    const page = Math.min(b.makerPage, pages - 1)
    const mine = b.current ? makerOf(b.current) : undefined
    const buttons: Button[] = makers.slice(page * MAKERS_PER_PAGE, (page + 1) * MAKERS_PER_PAGE).map((m, i) => ({
      text: `${m.slug === mine ? '• ' : ''}${makerName(m.slug)} ${m.count}`,
      callback_data: `mk:${page * MAKERS_PER_PAGE + i}`,
    }))
    const text = `<b>Model</b> · ${esc(b.provider)}${now}\n${quiet(`${ids.length} models. Who makes it?`)}`
    // The first page as board 25 draws it (More › in the last place); later ones get a row to turn back.
    if (page === 0) return { text, buttons: inRows(pages > 1 ? [...buttons, { text: 'More ›', callback_data: 'mp:1' }] : buttons, 3) }
    const nav: Button[] = [{ text: '‹ Back', callback_data: `mp:${page - 1}` }, { text: `${page + 1} / ${pages}`, callback_data: 'nop' }]
    if (page < pages - 1) nav.push({ text: 'More ›', callback_data: `mp:${page + 1}` })
    return { text, buttons: [...inRows(buttons, 3), nav] }
  }

  const shown = pick.options.map((o, i) => ({ ...o, i })).filter(o =>
    b.query ? o.value.toLowerCase().includes(b.query.toLowerCase()) : grouped ? makerOf(o.value) === b.maker : true)
  if (!shown.length) return { text: `No model with “${esc(b.query ?? '')}”.\n${quiet('/model on its own lists them all.')}`, buttons: [] }
  const pages = Math.ceil(shown.length / PER_PAGE)
  const page = Math.min(b.page, pages - 1)
  const count = `${shown.length} model${shown.length === 1 ? '' : 's'}${pages > 1 ? ` · page ${page + 1} of ${pages}` : ''}`
  const text = b.query ? `<b>${count.replace(/ · .*/, '')}</b> ${quiet(`with “${b.query}”${pages > 1 ? ` · page ${page + 1} of ${pages}` : ''}`)}`
    : grouped ? `<b>Model</b> · ${esc(makerName(b.maker!))}\n${quiet(count)}`
      : `<b>Model</b> · ${esc(b.provider)}${now}\n${quiet(count)}`
  const models = shown.slice(page * PER_PAGE, (page + 1) * PER_PAGE).map(o => ({
    text: `${o.value === b.current ? '• ' : ''}${(grouped ? o.label.slice(b.maker!.length + 1) : o.label).slice(0, 40)}`,
    callback_data: `pk:${o.i}`,
  }))
  const nav: Button[] = []
  if (pages > 1 || grouped) {
    nav.push(page > 0 ? { text: '‹ Back', callback_data: `pg:${page - 1}` } : grouped ? { text: '‹ Makers', callback_data: 'mk:all' } : { text: '‹ Back', callback_data: 'nop' })
    if (pages > 1) nav.push({ text: `${page + 1} / ${pages}`, callback_data: 'nop' })
    if (page < pages - 1) nav.push({ text: 'More ›', callback_data: `pg:${page + 1}` })
  }
  return { text, buttons: [...inRows(models, 2), ...(nav.length ? [nav] : [])] }
}

/** A page or maker button on the /model message; undefined when it is not one. */
export function browseModels(pick: PhonePick | undefined, data: string): PhonePick | undefined | 'stale' {
  const m = /^(pg|mp|mk):(\d{1,3}|all)$/.exec(data)
  if (!m) return undefined
  if (pick?.kind !== 'model' || !pick.browse) return 'stale'
  const [, kind, arg] = m
  const b = { ...pick.browse }
  if (kind === 'pg') b.page = Number(arg)
  else if (kind === 'mp') b.makerPage = Number(arg)
  else if (arg === 'all') {
    delete b.maker
    b.page = 0
  } else {
    const maker = modelMakers(pick.options.map(o => o.value))[Number(arg)]
    if (!maker) return 'stale'
    b.maker = maker.slug
    b.page = 0
  }
  return { ...pick, browse: b }
}

type Choice = { value: string; label: string }

/** The accounts and keys that can answer a chat, as Settings → Accounts & models lists them. */
async function answerers(): Promise<Choice[]> {
  return sources.answerers()
}

// ---------- the commands ----------

export type PhonePick = { kind: 'model' | 'provider' | 'effort' | 'folder' | 'chat'; options: Choice[]; browse?: ModelBrowse }

/** What a command needs from the chat around it; given by telegram.ts. */
export type PhoneContext = {
  phone: PhoneSettings
  /** The chat now; changed in place (a fresh chat, another folder, a past chat). */
  chat: { session?: string; thread?: string; taskId?: string; pending: string[] }
  now: number
  reply: (html: string, buttons?: Button[][]) => Promise<void>
  /** The phone's choices changed: write them. */
  saveSettings: () => void
  setPick: (pick: PhonePick) => void
  /** /activity and /scheduled, /research: the rest of Golaam. */
  activity: () => Promise<{ text: string; buttons?: Button[][] }>
  scheduled: () => Promise<{ text: string; buttons?: Button[][] }>
  startResearch: (topic: string) => void
  chatFolder: () => string
}

const quiet = (t: string) => `<i>${esc(t)}</i>`
const rows = (options: Choice[], per = 2): Button[][] => {
  const out: Button[][] = []
  options.forEach((o, i) => {
    if (i % per === 0) out.push([])
    out.at(-1)!.push({ text: o.label.slice(0, 40), callback_data: `pk:${i}` })
  })
  return out
}

function helpText(): string {
  const line = (names: string[]) => names.map(n => `/${n}`).join('  ')
  return [
    '<b>Golaam, on your phone</b>',
    quiet('Message me as in a chat. Or:'),
    '',
    `<b>This chat</b>\n${line(['new', 'stop', 'model', 'provider', 'effort', 'folder', 'chats', 'rename', 'compact', 'context'])}`,
    `<b>What is going</b>\n${line(['activity', 'scheduled', 'status', 'usage', 'memory'])}`,
    `<b>Work</b>\n${line(['research', 'reach', 'studio', 'scrape', 'apply', 'golaam'])}`,
    quiet('/skills lists Studio and job search in full. Photos and files: send them with a question.'),
  ].join('\n')
}

function skillsText(): string {
  const of = (prefix: (n: string) => boolean) => PHONE_COMMANDS.filter(c => c.run === 'golaam' && prefix(c.name)).map(c => `/${c.name} ${quiet(c.description)}`).join('\n')
  return [
    '<b>Studio</b>', of(n => n.startsWith('studio')), '',
    '<b>Job search</b>', of(n => ['scrape', 'rank', 'apply', 'interview', 'outcome', 'upskill', 'gmail_sync', 'notion_sync', 'html_report', 'expand'].includes(n)), '',
    '<b>Reading and asking</b>', of(n => ['reach', 'reach_doctor', 'insights', 'golaam'].includes(n)),
  ].join('\n')
}

/** Workspaces, as Golaam-Web's "Working in" lists them: the default, then the ones added. */
function workspaces(defaultFolder: string): Choice[] {
  let added: { name?: string; path?: string }[] = []
  try {
    added = JSON.parse(readFileSync(join(getConfigHomeDir(), 'workspaces.json'), 'utf8')).workspaces ?? []
  } catch { /* only the default */ }
  return [{ value: defaultFolder, label: 'Golaam' }, ...added.filter(w => w.path).map(w => ({ value: w.path!, label: w.name || shortPath(w.path!) }))]
}

/**
 * A command typed on the phone. Returns the text to send to Golaam as the
 * chat's next turn (its own command, for the golaam kind), or nothing when it
 * was answered here.
 */
export async function phoneCommand(text: string, ctx: PhoneContext): Promise<{ send?: string }> {
  const cmd = parseCommand(text)
  if (!cmd) return {}
  const { name, golaam, args } = cmd
  const known = PHONE_COMMANDS.find(c => c.name === name)
  if (name === 'start') {
    await ctx.reply(helpText())
    return {}
  }
  if (!known) {
    if (COMPUTER_ONLY.has(golaam)) await ctx.reply(`<b>/${esc(golaam)}</b> is only at the computer.\n${quiet('Signing in, keys, permissions and Golaam’s own settings stay on Golaam itself, so a lost phone cannot change them.')}`)
    else await ctx.reply(`<b>/${esc(golaam)}</b> is not on the phone.\n${quiet('/help lists what is.')}`)
    return {}
  }
  if (known.run === 'golaam') return { send: `/${golaam}${args ? ` ${args}` : ''}` }

  switch (name) {
    case 'help':
      await ctx.reply(helpText())
      break
    case 'skills':
      await ctx.reply(skillsText())
      break
    case 'new':
      ctx.chat.session = undefined
      ctx.chat.thread = undefined
      await ctx.reply(`<b>Fresh chat.</b> ${quiet('What’s up?')}`)
      break
    case 'stop': {
      const going = ctx.chat.taskId && stopTask(ctx.chat.taskId)
      ctx.chat.pending = []
      await ctx.reply(going ? '<b>Stopping.</b>' : quiet('Nothing is running from here.'))
      break
    }
    case 'activity': {
      const { text: body, buttons } = await ctx.activity()
      await ctx.reply(body, buttons)
      break
    }
    case 'scheduled': {
      const { text: body, buttons } = await ctx.scheduled()
      await ctx.reply(body, buttons)
      break
    }
    case 'model': {
      const who = await answerers()
      const provider = ctx.phone.provider ?? who[0]?.value ?? ''
      const list = await sources.modelsOf(provider)
      const models: string[] = list?.models ?? []
      if (!models.length) {
        await ctx.reply(`${quiet('No models to choose from right now.')} ${list?.note ? esc(list.note) : ''}`)
        break
      }
      // Every model, a page at a time; "/model mini" finds one by name (board 25 B).
      const pick: PhonePick = {
        kind: 'model',
        options: models.map(m => ({ value: m, label: modelLabel(m) })),
        browse: { provider: who.find(o => o.value === provider)?.label ?? provider, current: ctx.phone.model ?? list.active ?? models[0], page: 0, makerPage: 0, ...(args ? { query: args } : {}) },
      }
      ctx.setPick(pick)
      const view = modelView(pick)
      await ctx.reply(view.text, view.buttons)
      break
    }
    case 'provider': {
      const options = await answerers()
      if (!options.length) {
        await ctx.reply(quiet('Nothing is connected to answer. Connect an account in Golaam: Settings → Accounts & models.'))
        break
      }
      ctx.setPick({ kind: 'provider', options })
      const now = options.find(o => o.value === ctx.phone.provider)?.label ?? 'Golaam’s default'
      await ctx.reply(`<b>Who answers</b>\n${quiet('Now:')} ${esc(now)}`, rows(options))
      break
    }
    case 'effort': {
      const options = ['low', 'medium', 'high', 'max'].map(v => ({ value: v, label: v[0]!.toUpperCase() + v.slice(1) }))
      ctx.setPick({ kind: 'effort', options })
      await ctx.reply(`<b>Effort</b>\n${quiet('Now:')} ${esc(ctx.phone.effort ?? 'the model’s default')}`, rows(options, 4))
      break
    }
    case 'folder': {
      const options = workspaces(ctx.chatFolder())
      ctx.setPick({ kind: 'folder', options })
      await ctx.reply(`<b>Where it works</b>\n${quiet('Now:')} <code>${esc(shortPath(ctx.phone.folder ?? ctx.chatFolder()))}</code>\n${quiet('Another folder starts a fresh chat there.')}`, rows(options))
      break
    }
    case 'chats': {
      const sessions = await sources.pastChats(8)
      if (!sessions.length) {
        await ctx.reply(quiet('No past chats yet.'))
        break
      }
      const options = sessions.map(s => ({ value: `${s.id}\n${s.cwd ?? ''}`, label: (s.title || 'Untitled chat').slice(0, 38) }))
      ctx.setPick({ kind: 'chat', options })
      await ctx.reply(`<b>Past chats</b>\n${quiet('Continue one here:')}`, rows(options, 1))
      break
    }
    case 'rename': {
      const file = ctx.chat.session ? findTranscript(ctx.chat.session) : null
      if (!file) await ctx.reply(quiet('Nothing to rename yet: send a message first.'))
      else if (!args) await ctx.reply(`${quiet('Send the new name with it, like')} <code>/rename Flat hunting</code>`)
      // golaam-next: OpenCode's session title, which every list reads.
      else if (!(await sources.renameChat(ctx.chat.session!, args.slice(0, 120), ctx.phone.folder ?? ctx.chatFolder()))) await ctx.reply(quiet('I could not rename it just now.'))
      else await ctx.reply(`Renamed to <b>${esc(args.slice(0, 120))}</b>.`)
      break
    }
    case 'memory': {
      const data = await sources.memoryList(ctx.phone.folder ?? ctx.chatFolder())
      if (!data) {
        await ctx.reply(quiet('I could not read Golaam’s memory just now.'))
        break
      }
      const facts: { text: string }[] = data?.about?.facts ?? []
      const notes: unknown[] = data?.work?.notes ?? []
      await ctx.reply([
        '<b>What Golaam remembers about you</b>',
        facts.length ? facts.map(f => `• ${esc(f.text)}`).join('\n') : quiet('Nothing yet.'),
        notes.length ? quiet(`And ${notes.length} note${notes.length === 1 ? '' : 's'} about the folder it works in.`) : '',
        quiet('Change or forget any of it in Golaam: Settings → Memory.'),
      ].filter(Boolean).join('\n'))
      break
    }
    case 'status': {
      const provider = ctx.phone.provider ? ((await answerers()).find(o => o.value === ctx.phone.provider)?.label ?? ctx.phone.provider) : 'Golaam’s default'
      await ctx.reply([
        '<b>Status</b>',
        `${quiet('Answering:')} ${esc(provider)}${ctx.phone.model ? ` · ${esc(modelLabel(ctx.phone.model))}` : ''}`,
        `${quiet('Effort:')} ${esc(ctx.phone.effort ?? 'default')}`,
        `${quiet('Working in:')} <code>${esc(shortPath(ctx.phone.folder ?? ctx.chatFolder()))}</code>`,
        `${quiet('This chat:')} ${ctx.chat.session ? 'going' : 'fresh'}`,
      ].join('\n'))
      break
    }
    case 'usage': {
      const provider = ctx.phone.provider ?? (await answerers())[0]?.value ?? ''
      const data = await sources.usageOf(provider)
      const buckets: { label: string; percent: number | null; resetsAt?: string | null }[] = data?.buckets ?? []
      await ctx.reply([
        `<b>Usage</b>${data?.plan ? ` ${quiet(data.plan)}` : ''}`,
        buckets.length
          ? buckets.map(b => `${esc(b.label)}: <b>${b.percent ?? '—'}%</b>${b.resetsAt ? ` ${quiet(`resets ${new Date(b.resetsAt).toLocaleString('en-US', { weekday: 'short', hour: 'numeric', minute: '2-digit' })}`)}` : ''}`).join('\n')
          : quiet(data?.note ?? 'No limits to show.'),
      ].join('\n'))
      break
    }
    case 'research':
      if (!args) await ctx.reply(`${quiet('What should I research? Like')} <code>/research laptops under $1,200</code>`)
      else {
        ctx.startResearch(args)
        await ctx.reply(`<b>Researching</b> ${esc(args)}\n${quiet('It runs in the background and shows in Activity. I will send the report here.')}`)
      }
      break
  }
  return {}
}

/** A button from one of the pickers above: the phone's choice, kept. */
export async function answerPick(pick: PhonePick | undefined, index: number, ctx: PhoneContext): Promise<void> {
  const choice = pick?.options[index]
  if (!pick || !choice) {
    await ctx.reply(quiet('That list is out of date: send the command again.'))
    return
  }
  if (pick.kind === 'model') {
    ctx.phone.model = choice.value
    await ctx.reply(`Now answering with <b>${esc(choice.label)}</b>.\n${quiet('For this Telegram chat and the next ones.')}`)
  } else if (pick.kind === 'provider') {
    ctx.phone.provider = choice.value
    delete ctx.phone.model
    await ctx.reply(`Now answering through <b>${esc(choice.label)}</b>, with its default model.\n${quiet('/model to choose one.')}`)
  } else if (pick.kind === 'effort') {
    ctx.phone.effort = choice.value
    await ctx.reply(`Effort: <b>${esc(choice.label)}</b>.`)
  } else if (pick.kind === 'folder') {
    ctx.phone.folder = choice.value
    ctx.chat.session = undefined
    ctx.chat.thread = undefined
    await ctx.reply(`Fresh chat in <b>${esc(choice.label)}</b> <code>${esc(shortPath(choice.value))}</code>.`)
  } else if (pick.kind === 'chat') {
    const [id, cwd] = choice.value.split('\n')
    ctx.chat.session = id
    ctx.chat.thread = `c_${ctx.now.toString(36)}`
    if (cwd) ctx.phone.folder = cwd
    await ctx.reply(`Continuing <b>${esc(choice.label)}</b>.\n${quiet('Send a message to pick it up.')}`)
  }
  ctx.saveSettings()
}
