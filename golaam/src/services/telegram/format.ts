/**
 * What Golaam's Telegram messages say, and how they look (boards 10–11).
 *
 * Telegram draws the bubbles; this decides what is in them, as board 10 draws
 * it: no emoji. Weight comes from type: a bold title, the detail that matters
 * in quiet italics, a thin rule between items, a bar that moves, quotes that
 * fold, plain words ("Needs you", "done at 7:12 PM"), and buttons only where
 * they act. While Golaam works, Telegram's own "typing…" says so.
 *
 * Everything returned is Telegram HTML (b, i, code, pre, a, blockquote); every
 * piece of text that came from anywhere else is escaped on the way in.
 */
import { homedir } from 'os'
import { join } from 'path'
// @ts-ignore the page's own words for an attached file, plain JavaScript
import { attachedWords } from '../../../web-ui/public/sections/send-email.mjs'

export type Button = { text: string; callback_data?: string; url?: string }
export type Composed = { text: string; buttons?: Button[][] }

const RULE = '──────────'

export const esc = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const clip = (t: string, n: number) => (t.length > n ? `${t.slice(0, n - 1)}…` : t)

/** A path as the phone should read it: from ~ when it is in the home folder. */
export function shortPath(path: string, home = homedir()): string {
  const norm = (p: string) => p.replace(/\\/g, '/')
  const p = norm(path)
  const h = norm(home)
  return p.toLowerCase().startsWith(`${h.toLowerCase()}/`) ? `~${p.slice(h.length)}` : p
}

/** ▰▰▰▱▱▱▱▱: how far, in eight steps. */
export function bar(done: number, total: number, cells = 8): string {
  const filled = total > 0 ? Math.max(0, Math.min(cells, Math.round((done / total) * cells))) : 0
  return '▰'.repeat(filled) + '▱'.repeat(cells - filled)
}

/** "8:12 PM" today, "Mon 8:00 AM" on another day. */
export function when(ms: number | undefined, now = Date.now()): string {
  if (!ms) return ''
  const d = new Date(ms)
  const time = d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })
  return d.toDateString() === new Date(now).toDateString() ? time : `${d.toLocaleDateString('en-US', { weekday: 'short' })} ${time}`
}

/**
 * Golaam's answer, as Telegram shows formatting: headings and **bold** in
 * bold, lists with bullets, `code` and fenced blocks, links, quotes; a closing
 * "Sources" part folds away. What Telegram cannot show stays readable text.
 */
export function markdownToHtml(md: string): string {
  const keep: string[] = []
  const hold = (html: string) => `\u0000${keep.push(html) - 1}\u0000`
  let s = md.replace(/\r\n/g, '\n')
  // Code first, so nothing inside it is read as formatting.
  s = s.replace(/```[^\n]*\n([\s\S]*?)```/g, (_, code: string) => hold(`<pre>${esc(code.replace(/\n$/, ''))}</pre>`))
  s = s.replace(/`([^`\n]+)`/g, (_, code: string) => hold(`<code>${esc(code)}</code>`))
  s = s.replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g, (_, text: string, url: string) => hold(`<a href="${esc(url)}">${esc(text)}</a>`))
  s = esc(s)
  const lines = s.split('\n')
  const out: string[] = []
  let quote: string[] = []
  let sources: string[] | null = null
  const flushQuote = () => {
    if (quote.length) out.push(`<blockquote>${quote.join('\n')}</blockquote>`)
    quote = []
  }
  for (let line of lines) {
    // A closing "Sources" part folds away, as board 10 draws it.
    if (sources === null && /^\s*(#+\s*)?(\*\*)?(sources?|references?|links)(\*\*)?\s*:?\s*$/i.test(line)) {
      flushQuote()
      sources = []
      continue
    }
    line = line
      .replace(/^(\s*)#{1,6}\s+(.+)$/, '$1<b>$2</b>')
      .replace(/^(\s*)[-*+]\s+/, '$1• ')
      .replace(/\*\*([^*\n]+)\*\*/g, '<b>$1</b>')
      .replace(/__([^_\n]+)__/g, '<b>$1</b>')
      .replace(/(^|[\s(])\*([^*\n]+)\*(?=[\s).,!?:;]|$)/g, '$1<i>$2</i>')
      .replace(/(^|[\s(])_([^_\n]+)_(?=[\s).,!?:;]|$)/g, '$1<i>$2</i>')
    if (sources) {
      if (line.trim()) sources.push(line.trim())
      continue
    }
    const q = /^&gt;\s?(.*)$/.exec(line)
    if (q) {
      quote.push(q[1]!)
      continue
    }
    flushQuote()
    out.push(line)
  }
  flushQuote()
  let html = out.join('\n').replace(/\n{3,}/g, '\n\n').trim()
  if (sources?.length) html += `\n\n<blockquote expandable><i>Sources</i>\n${sources.join('\n')}</blockquote>`
  // eslint-disable-next-line no-control-regex
  return html.replace(/\u0000(\d+)\u0000/g, (_, i: string) => keep[Number(i)]!)
}

// ---------- the messages ----------

export type GlanceItem = {
  id: string
  kind: string
  title: string
  status: string
  progress?: { done: number; total: number; current: string }
  doing?: string
  stage?: string
  ended?: number
  result?: string
  error?: string
  reviews: { id: string; title: string; where: string }[]
  canStop: boolean
}

const quiet = (t: string) => `<i>${esc(t)}</i>`

/** /activity (board 10): each item on its lines, and buttons that act on it. */
export function activityMessage(items: GlanceItem[], coming: { title: string; nextRunAt: number }[], now = Date.now()): Composed {
  const parts: string[] = []
  const buttons: Button[][] = []
  const working = items.filter(i => i.status === 'working' || i.status === 'queued' || i.status === 'needs_you')
  const finished = items.filter(i => !working.includes(i))
  for (const item of working) {
    const step = item.progress?.total ? `${bar(item.progress.done, item.progress.total)} ${quiet(`step ${Math.min(item.progress.total, item.progress.done + 1)} of ${item.progress.total}`)}` : ''
    const doing = item.doing ?? item.progress?.current ?? item.stage ?? (item.status === 'queued' ? 'Waiting its turn' : '')
    parts.push([`<b>${esc(clip(item.title, 60))}</b>`, step, doing ? quiet(clip(doing, 80)) : ''].filter(Boolean).join('\n'))
    for (const review of item.reviews) parts.push(`<b>Needs you</b> — ${esc(review.title.toLowerCase())}${review.where ? ` <code>${esc(clip(shortPath(review.where).split('/').pop() ?? '', 50))}</code>` : ''}`)
    if (item.canStop && item.kind === 'task') buttons.push([{ text: `Stop ${clip(item.title.replace(/^Telegram:\s*/, '').toLowerCase(), 26)}`, callback_data: `st:${item.id}` }])
  }
  if (working.some(i => i.reviews.length)) buttons.unshift([{ text: 'Review', callback_data: 'rv:all' }])
  for (const item of finished.slice(0, 5)) {
    const how = item.status === 'done' ? 'done' : item.status === 'interrupted' ? 'interrupted' : item.status === 'stopped' ? 'stopped' : 'did not finish'
    const first = (item.status === 'done' ? item.result : item.error)?.split('\n').find(l => l.trim())?.replace(/^[#*\s]+/, '') ?? ''
    parts.push(`<b>${esc(clip(item.title, 60))}</b> ${quiet(`${how} at ${when(item.ended, now)}`)}${first ? `\n${quiet(clip(first, 90))}` : ''}`)
  }
  if (finished.length > 5) parts.push(quiet(`and ${finished.length - 5} more today`))
  const body = parts.length ? parts.join(`\n${RULE}\n`) : quiet('Nothing going, and nothing finished today.')
  const next = coming[0] ? `\n${RULE}\n${quiet(`Coming up: ${clip(coming[0].title, 50)}, ${when(coming[0].nextRunAt, now)}`)}` : ''
  return { text: `<b>Activity</b> ${quiet('today')}\n${RULE}\n${body}${next}`, buttons: buttons.slice(0, 5) }
}

/** /scheduled: schedules, watches, the heartbeat. */
export function scheduledMessage(items: { id: string; kind: string; title: string; enabled: boolean; when: string; nextRunAt?: number; url?: string }[], now = Date.now()): Composed {
  if (!items.length) return { text: `<b>Scheduled</b>\n${quiet('Nothing yet. Ask me: “every weekday at 8, check new postings”, or “tell me when this page changes”.')}` }
  const lines = items.map(s => {
    const what = s.kind === 'watch' ? 'watch' : s.kind === 'heartbeat' ? 'heartbeat' : 'schedule'
    const next = s.enabled && s.nextRunAt && s.kind === 'schedule' ? `, next ${when(s.nextRunAt, now)}` : ''
    return `<b>${esc(clip(s.title, 60))}</b>\n${quiet(`${what} · ${s.enabled ? s.when : 'paused'}${next}`)}`
  })
  const buttons = items.filter(s => s.enabled && s.kind !== 'heartbeat').slice(0, 4).map(s => [{ text: `Run now: ${clip(s.title, 26)}`, callback_data: `rn:${s.id}` }])
  return { text: `<b>Scheduled</b>\n${RULE}\n${lines.join(`\n${RULE}\n`)}`, buttons }
}

/** An email's attached files (board 5.2), a line under its subject; '' when none. */
function attachedLine(attachments: unknown): string {
  const words = (Array.isArray(attachments) ? attachments : []).map(a => attachedWords(a) as string).filter(Boolean)
  return words.length ? `Attached: ${words.join(', ')}\n` : ''
}

/** One last look (board 10): the file, where it came from, the first lines folded. */
export function reviewMessage(task: { title: string }, review: { title: string; where: string; toolName: string; input: Record<string, unknown>; expires: number }, now = Date.now(), words?: { asked: string; yours: boolean }): string {
  const input = review.input
  const preview = review.toolName === 'Write' ? String(input.content ?? '').split(/\r?\n/).filter(l => l.trim()).slice(0, 4).join('\n')
    : review.toolName === 'Bash' || review.toolName === 'PowerShell' ? `$ ${String(input.command ?? '')}`
    // An email to send (board "Mail at the desk"): its subject and every word, folded.
    : review.toolName === 'SendEmail' ? `Subject: ${String(input.subject ?? '')}\n${attachedLine(input.attachments)}\n${String(input.text ?? '')}`
    // A skill to keep (board 5.4): its name, when it is used, every word.
    : review.toolName === 'LearnSkill' ? `${String(input.title ?? '')} · ${String(input.when ?? '')}\n\n${String(input.text ?? '')}` : ''
  return [
    '<b>One last look</b>',
    esc(review.title),
    ...(review.where ? [`<code>${esc(clip(shortPath(review.where), 80))}</code>`] : []),
    `${quiet('from')} <b>${esc(clip(task.title.replace(/^Telegram:\s*/, ''), 60))}</b>`,
    // Board 7: what it is for, in the person's own words only when they are theirs (activity/tasks.ts reviewWords).
    ...(words?.asked ? [`${quiet(words.yours ? 'You asked' : 'The task')} “${esc(clip(words.asked, 200))}”`] : []),
    // An email is seen whole before it is sent (Telegram's own limit is 4096).
    ...(preview ? [`<blockquote expandable>${esc(clip(preview, review.toolName === 'SendEmail' || review.toolName === 'LearnSkill' ? 3000 : 700))}</blockquote>`] : []),
    quiet(`Waits until ${when(review.expires, now)}`),
  ].join('\n')
}

/** What a review's message says once it is answered. */
export function reviewOutcome(decision: 'approve' | 'decline' | 'gone', where: 'phone' | 'golaam'): string {
  if (decision === 'approve') return `<b>Approved</b>${where === 'golaam' ? ' in Golaam' : ''} — it carries on.`
  if (decision === 'decline') return '<b>Not done</b> — it carries on without it.'
  return quiet('No longer waiting.')
}

/** A notice (board 11): a title, the detail that matters, and a button that acts. */
export function noticeMessage(notice: { kind: string; title: string; detail: string; taskId?: string; scheduleId?: string; step?: number }, extra: { url?: string } = {}): Composed {
  // A road's reminder (board "Applications", 3.1, step 2d): Done ticks the step; or ask again in 3 days.
  if (notice.kind === 'road') {
    const at = notice.scheduleId && notice.step ? `${notice.scheduleId}:${notice.step}` : ''
    return {
      text: `<b>${esc(notice.title)}</b>\n${quiet(clip(notice.detail, 300))}`,
      buttons: at ? [[{ text: 'Done', callback_data: `dn:${at}` }, { text: 'Remind me in 3 days', callback_data: `sz:${at}` }]] : undefined,
    }
  }
  if (notice.kind === 'watch') {
    const host = notice.detail.split(' · ')[0] ?? ''
    const buttons: Button[] = []
    if (extra.url) buttons.push({ text: 'Open the page', url: extra.url })
    if (notice.scheduleId) buttons.push({ text: 'Stop watching', callback_data: `pw:${notice.scheduleId}` })
    return { text: `<b>${esc(notice.title)}</b>\n${quiet(host)}`, buttons: buttons.length ? [buttons] : undefined }
  }
  if (notice.kind === 'heartbeat') return { text: `<b>${esc(notice.title)}</b>\n${markdownToHtml(clip(notice.detail, 1500))}` }
  return {
    text: `<b>${esc(notice.title)}</b>\n${quiet(clip(notice.detail, 300))}`,
    buttons: notice.taskId ? [[{ text: 'Read it', callback_data: `rd:${notice.taskId}` }]] : undefined,
  }
}

type Finished = { title: string; status: string; result?: string; error?: string; ended?: number }

/** How a task ended, in a word, and the first line of what it said: the phone's message and the desktop's. */
function howItEnded(task: Finished): { how: string; first: string } {
  const how = task.status === 'done' ? 'done' : task.status === 'interrupted' ? 'interrupted' : task.status === 'stopped' ? 'stopped' : 'did not finish'
  const first = (task.status === 'done' ? task.result : task.error)?.split(/\r?\n/).find(l => l.trim())?.replace(/^[#*\s]+/, '') ?? ''
  return { how, first }
}

/** Work that finished, handed off from a chat; with its files one tap away. */
export function finishedMessage(task: Finished & { id: string }, files = 0, now = Date.now()): Composed {
  const { how, first } = howItEnded(task)
  return {
    text: `<b>${esc(clip(task.title, 70))}</b> ${quiet(task.ended ? `${how} at ${when(task.ended, now)}` : how)}${first ? `\n${quiet(clip(first, 200))}` : ''}`,
    buttons: task.status === 'done' && (task.result || files) ? [[
      ...(task.result ? [{ text: 'Read it', callback_data: `rd:${task.id}` }] : []),
      ...(files ? [{ text: files === 1 ? 'Send me the file' : `Send me the ${files} files`, callback_data: `sf:${task.id}` }] : []),
    ]] : undefined,
  }
}

/** Files an answer names that may go to the phone as themselves: pictures and documents, inside Golaam's folders. */
export function filesToSend(text: string, roots: string[], exists: (p: string) => boolean, platform: NodeJS.Platform = process.platform): { path: string; photo: boolean }[] {
  const norm = (p: string) => p.replace(/\\/g, '/').toLowerCase()
  // One file named two ways is one file: a Markdown link names it twice,
  // [C:\…\UNGA.txt](<C:/…/UNGA.txt>), and it was sent twice (seen by the user).
  // Letter case counts only where the file system says it does.
  const same = (p: string) => (platform === 'linux' ? p.replace(/\\/g, '/') : norm(p))
  const found = new Map<string, string>()
  const re = /(?:[A-Za-z]:[\\/]|[\\/]|~[\\/])[^\s`'"<>|*?]+?\.(png|jpe?g|webp|gif|pdf|docx|xlsx|pptx|csv|mp3|mp4|txt|md)\b/gi
  for (const m of text.matchAll(re)) {
    const path = /^~[\\/]/.test(m[0]) ? join(homedir(), m[0].slice(2)) : m[0]
    if (!found.has(same(path))) found.set(same(path), path)
  }
  return [...found.values()]
    .filter(p => roots.some(r => norm(p).startsWith(`${norm(r).replace(/\/$/, '')}/`)) && exists(p))
    .slice(0, 5)
    .map(path => ({ path, photo: /\.(png|jpe?g|webp)$/i.test(path) }))
}

/**
 * What Golaam tells (activity/tell.ts), as a desktop notification says it (board "App browser panel" 8a):
 * the phone's words, plain, and where a click opens Golaam's window (the page's ?open= places). A
 * notification never answers anything: it opens the card.
 */
export function desktopNotice(
  item:
    | { kind: 'review'; task: { title: string }; review: { title: string } }
    | { kind: 'notice'; notice: { title: string; detail: string } }
    | { kind: 'finished'; task: Finished },
  now = Date.now(),
): { title: string; body: string; open: string } {
  if (item.kind === 'review') {
    return { title: 'One last look', body: `${clip(item.review.title, 140)}\nfrom ${clip(item.task.title.replace(/^Telegram:\s*/, ''), 60)}`, open: 'activity' }
  }
  if (item.kind === 'notice') return { title: clip(item.notice.title, 80), body: clip(item.notice.detail, 200), open: 'golaam' }
  const { how, first } = howItEnded(item.task)
  const ended = item.task.ended ? `${how} at ${when(item.task.ended, now)}` : how
  return { title: clip(item.task.title, 70), body: first ? `${ended} · ${clip(first, 160)}` : ended, open: 'activity' }
}
