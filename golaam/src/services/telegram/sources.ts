// ─────────────────────────────────────────────────────────────────────────────
// What the phone's commands read, in golaam-next
// ─────────────────────────────────────────────────────────────────────────────
// The old Golaam's phone commands (phone.ts) asked web-ui helper scripts that
// golaam-next replaced. Here each answer comes from where golaam-next keeps
// it, from inside the runner (where Telegram is polled), with or without the
// web page open:
//   who can answer, their models, past chats, renaming one  -> OpenCode, an
//       engine started only when a command needs it (routes/opencode.mjs, set
//       up by routes/engine-config.mjs as the server's is), let go after
//       IDLE_MS unused
//   memory -> golaam/memory/store.mjs     usage -> web-ui/routes/usage.mjs
// ─────────────────────────────────────────────────────────────────────────────
import { join, resolve } from 'node:path'
import { getConfigHomeDir } from '../../../engines/home.ts'

const IDLE_MS = 10 * 60_000
const golaamDir = () => resolve(import.meta.dir, '..', '..', '..')

type Engine = {
  providers(): Promise<{ id: string; name: string; models: string[]; default: string | null }[]>
  listSessions(limit: number, offset: number): Promise<{ sessions: { id: string; title: string; cwd: string | null }[] }>
  request(route: string, options?: Record<string, unknown>): Promise<unknown>
  stop(): void
}

let engine: Engine | null = null
let idle: ReturnType<typeof setTimeout> | null = null

/** OpenCode for the phone's commands: started on first need, kept while used. */
async function openCode(): Promise<Engine> {
  if (idle) clearTimeout(idle)
  idle = setTimeout(() => {
    engine?.stop()
    engine = null
  }, IDLE_MS)
  idle.unref?.()
  if (engine) return engine
  const home = getConfigHomeDir()
  const root = golaamDir()
  const repoRoot = resolve(root, '..')
  const { createOpenCode } = await import(join(root, 'web-ui', 'routes', 'opencode.mjs'))
  const { engineConfig } = await import(join(root, 'web-ui', 'routes', 'engine-config.mjs'))
  const { createClaudePlanStore } = await import(join(root, 'web-ui', 'routes', 'claude-plan.mjs'))
  const { createServices } = await import(join(root, 'web-ui', 'routes', 'services.mjs'))
  const { createKeyStore } = await import(join(root, 'keys', 'store.mjs'))
  const keyStore = createKeyStore({ home })
  keyStore.applySync(process.env)
  const services = createServices({ home, keyStore, engine: { request: async () => ({}), onEvent() {}, restart: async () => {} }, directory: () => home })
  engine = createOpenCode({
    repoRoot,
    env: { ...process.env, GOLAAM_CONFIG_DIR: home },
    log: () => {},
    // Nothing is run through it: only lists are read.
    ask: async () => ({ behavior: 'deny', message: 'Not from here.' }),
    ...engineConfig({
      repoRoot,
      home,
      // Claude on the plan answers nothing here (no turns run): no server is needed.
      url: () => 'http://127.0.0.1:9',
      token: '',
      services,
      claudePlanStore: createClaudePlanStore({ configHome: home }),
      chatgptState: async () => (await import('../chatgptWeb/models.ts')).chatGptWebState(),
    }),
  }) as Engine
  return engine
}

export type Choice = { value: string; label: string }

/** Who can answer a chat now: OpenCode's providers with a key or sign-in. */
export async function answerers(): Promise<Choice[]> {
  try {
    return (await (await openCode()).providers()).map(p => ({ value: p.id, label: p.name }))
  } catch {
    return []
  }
}

/** A provider's models, and the one it uses when none is chosen. */
export async function modelsOf(provider: string): Promise<{ models: string[]; active: string | null; note?: string }> {
  try {
    const found = (await (await openCode()).providers()).find(p => p.id === provider)
    if (!found) return { models: [], active: null, note: 'That one is not connected now.' }
    return { models: found.models, active: found.default }
  } catch (e) {
    return { models: [], active: null, note: (e as Error).message }
  }
}

/** The newest past chats, as the Chats list has them. */
export async function pastChats(limit = 8): Promise<{ id: string; title?: string; cwd?: string }[]> {
  try {
    return (await (await openCode()).listSessions(limit, 0)).sessions.map(s => ({ id: s.id, title: s.title, cwd: s.cwd ?? undefined }))
  } catch {
    return []
  }
}

/** Rename a chat where every list reads it: OpenCode's session title. */
export async function renameChat(session: string, title: string, folder?: string): Promise<boolean> {
  try {
    await (await openCode()).request(`/session/${session}`, { method: 'PATCH', body: { title }, ...(folder ? { directory: folder } : {}) })
    return true
  } catch {
    return false
  }
}

/** What Golaam remembers, for a folder (Settings > Memory's list). */
export async function memoryList(folder: string): Promise<{ about?: { facts: { text: string }[] }; work?: { notes: unknown[] } } | null> {
  try {
    const { createMemoryStore } = await import(join(golaamDir(), 'memory', 'store.mjs'))
    return await createMemoryStore({ home: getConfigHomeDir() }).list(folder)
  } catch {
    return null
  }
}

/** The usage strip's answer for a provider (Claude on the plan: its last reported limits). */
export async function usageOf(provider: string): Promise<{ plan: string | null; buckets: { label: string; percent: number | null; resetsAt?: string | null }[]; note?: string } | null> {
  try {
    const { createUsage } = await import(join(golaamDir(), 'web-ui', 'routes', 'usage.mjs'))
    const { createClaudeLimits } = await import(join(golaamDir(), 'web-ui', 'routes', 'claude-plan.mjs'))
    const readUsage = createUsage({ limits: createClaudeLimits({ configHome: getConfigHomeDir() }) })
    return await readUsage(provider)
  } catch {
    return null
  }
}

/** The runner is going: let OpenCode go too. */
export function closeSources(): void {
  if (idle) clearTimeout(idle)
  engine?.stop()
  engine = null
}
