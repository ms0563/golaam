// ─────────────────────────────────────────────────────────────────────────────
// ChatGPT Web model ids, as Golaam names them
// ─────────────────────────────────────────────────────────────────────────────
// Upstream's routes are slugs like `chatgpt-web/luna`; Golaam shows the part
// after the slash (`/model chatgptweb:luna`). The route table itself — which
// ChatGPT mode each id drives, which plans may use it — stays upstream's, so a
// new ChatGPT mode arrives with a sync rather than an edit here.
//
// Which ids are offered depends on the signed-in account (accountState.ts):
// Free/Go accounts see Luna (Standard, Think); paid plans see Sol Instant, Sol
// (Medium, High, Extra High where offered) and, on Pro, GPT-5.6 Pro and GPT-6 Pro.
// ─────────────────────────────────────────────────────────────────────────────

import {
  availableChatGptWebModelRoutes,
  chatGptWebRouteEfforts,
  CHATGPT_WEB_MODEL_PREFIX,
  requireChatGptWebModelRoute,
  type ChatGptWebAccountCapabilities,
  type ChatGptWebModelRoute,
  resolveChatGptWebContextLimits,
  CHATGPT_LUNA_BROWSER_INPUT_TOKEN_BUDGET,
} from './upstream/chatgpt-web-models.js'
import { CHATGPT_WEB_LUNA_MODEL_ID } from './upstream/model.js'

export type ChatGptWebCapabilitySet = Pick<ChatGptWebAccountCapabilities, 'solAvailable' | 'proAvailable' | 'extraHighAvailable'>

export type ChatGptWebModelInfo = {
  /** Golaam's id, e.g. `luna`. */
  id: string
  /** Upstream's display name, e.g. "ChatGPT Web — Luna". */
  label: string
  description: string
}

function automatic(capabilities: ChatGptWebCapabilitySet): ChatGptWebAccountCapabilities {
  // Golaam drives ChatGPT automatically. Upstream's manual "Zero Risk" routes
  // need its launcher's paste-and-confirm UI, which Golaam does not have.
  return { ...capabilities, browserInteractionMode: 'automatic' }
}

export function chatGptWebModelId(route: ChatGptWebModelRoute): string {
  return route.slug.slice(CHATGPT_WEB_MODEL_PREFIX.length)
}

// golaam-next, upstream v6: a route is a model FAMILY (GPT-5.6 Luna, Sol Instant,
// Sol, Pro, GPT-6 Pro) and the thinking level is chosen per message
// (chatGptWebRouteEfforts). Golaam-Web has one model picker, so each family and
// level is one id: `<slug>` for a family with one level, `<slug>-<level>`
// otherwise (gpt-5.6-luna-medium, gpt-5.6-sol-high). Extra High only where the
// account has it (upstream's own filter).
const LEVEL_WORDS: Record<string, string> = { low: 'Low', medium: 'Medium', high: 'High', xhigh: 'Extra High', max: 'Max' }
// Luna's two levels are what ChatGPT itself calls them (upstream: "ordinary/Think").
const LUNA_LEVEL_WORDS: Record<string, string> = { low: 'Standard', medium: 'Think' }

type Listed = ChatGptWebModelInfo & { slug: string; effort?: string }

function listed(capabilities: ChatGptWebCapabilitySet): Listed[] {
  const caps = automatic(capabilities)
  return availableChatGptWebModelRoutes(caps).flatMap(route => {
    const base = chatGptWebModelId(route)
    const name = route.displayName.replace(/\s*\(Web\)\s*$/, '')
    const efforts = chatGptWebRouteEfforts(route, caps)
    if (efforts.length <= 1) return [{ id: base, label: name, description: route.description, slug: route.slug }]
    const words = route.backendModel === CHATGPT_WEB_LUNA_MODEL_ID ? LUNA_LEVEL_WORDS : LEVEL_WORDS
    return efforts.map(effort => ({
      id: `${base}-${effort}`,
      label: `${name} · ${words[effort] ?? effort}`,
      description: route.description,
      slug: route.slug,
      effort,
    }))
  })
}

export function listChatGptWebModels(capabilities: ChatGptWebCapabilitySet): ChatGptWebModelInfo[] {
  return listed(capabilities).map(({ id, label, description }) => ({ id, label, description }))
}

/**
 * The model used when none was chosen: Luna for Free/Go accounts; otherwise
 * GPT-5.6 Sol at Medium, the fastest level that still reasons (the old
 * Golaam's "medium").
 */
export function defaultChatGptWebModelId(capabilities: ChatGptWebCapabilitySet): string {
  const ids = listChatGptWebModels(capabilities).map(model => model.id)
  const wanted = capabilities.solAvailable ? 'gpt-5.6-sol-medium' : 'gpt-5.6-luna-low'
  return ids.includes(wanted) ? wanted : (ids[0] ?? wanted)
}

export function isChatGptWebModelId(id: string, capabilities: ChatGptWebCapabilitySet): boolean {
  return listChatGptWebModels(capabilities).some(model => model.id === id)
}

/**
 * The upstream route for a Golaam id, at its level. Throws upstream's
 * explanation when the account cannot use it. An id that is not listed
 * (upstream's hidden pre-6.0 slugs: luna, think, medium, …) still resolves.
 */
export function resolveChatGptWebRoute(
  id: string,
  capabilities: ChatGptWebCapabilitySet,
): ChatGptWebModelRoute {
  const found = listed(capabilities).find(model => model.id === id)
  if (found) return requireChatGptWebModelRoute(found.slug, automatic(capabilities), found.effort)
  return requireChatGptWebModelRoute(`${CHATGPT_WEB_MODEL_PREFIX}${id}`, automatic(capabilities))
}

/**
 * How many tokens a chat on this model holds before it must be shortened or
 * summarised: Luna's whole-chat browser budget, else the mode's own
 * auto-compaction limit (upstream's numbers). The provider fits each turn to
 * it; golaam-next's OpenCode config gives it as the model's context, so
 * OpenCode summarises a chat before ChatGPT would start forgetting.
 */
export function chatGptWebModelBudget(id: string, capabilities: ChatGptWebCapabilitySet): number {
  const route = resolveChatGptWebRoute(id, capabilities)
  if (route.backendModel === CHATGPT_WEB_LUNA_MODEL_ID) return CHATGPT_LUNA_BROWSER_INPUT_TOKEN_BUDGET
  return resolveChatGptWebContextLimits(
    route.backendModel as Parameters<typeof resolveChatGptWebContextLimits>[0],
    route.adapterEffort as Parameters<typeof resolveChatGptWebContextLimits>[1],
    automatic(capabilities),
  ).autoCompactTokenLimit
}

/**
 * ChatGPT Web as OpenCode's config needs it (web-ui/routes/chatgpt-web.mjs):
 * signed in or not, and the account's models with their names and budgets.
 * web-ui/browser-cli.mjs `chatgpt state` prints it; a background task's
 * worker reads it directly.
 */
export async function chatGptWebState(): Promise<{ ok: true; signedIn: boolean; models: string[]; catalog: { id: string; label: string; context: number }[] }> {
  const { readChatGptWebAccount } = await import('./accountState.ts')
  const known = readChatGptWebAccount()
  if (!known) return { ok: true, signedIn: false, models: [], catalog: [] }
  const models = listChatGptWebModels(known)
  return {
    ok: true,
    signedIn: true,
    models: models.map(model => model.id),
    catalog: models.map(model => ({ id: model.id, label: model.label, context: chatGptWebModelBudget(model.id, known) })),
  }
}
