// How Golaam tells that ChatGPT is signed out in Golaam's browser. Used by the turn (the
// slow-page patch in scripts/sync-chatgptweb-upstream.mjs) and by the sign-in check
// (browserHost.ts inspectSignIn), so both read it the same way.
//
// The user, 2026-11-24: ChatGPT had signed them out. A new chat went to chatgpt.com, then
// (about 30 s later) to /auth/login?next=… — "Log in or sign up" with Continue with Google /
// Apple / phone, and no "Log in" button. Golaam looked only for that button, so the turn failed
// as "ChatGPT composer is unavailable", which OpenCode retries as "Provider is overloaded".
// The address is the steadier sign: button words change with every redesign and language.
import type { Locator, Page } from 'playwright-core'

/** A ChatGPT address that is its sign-in flow (/auth/login, /auth/error, …), never a chat. */
export function isChatGptLoginAddress(url: string): boolean {
  try {
    const { hostname, pathname } = new URL(url)
    return (hostname === 'chatgpt.com' || hostname.endsWith('.chatgpt.com')) && /^\/auth(\/|$)/.test(pathname)
  } catch {
    return false
  }
}

/** The page's own Log in / Sign up button, as signed-out chatgpt.com showed it at its root. */
export function chatGptLogInButton(page: Page): Locator {
  return page.getByRole('button', { name: /^(Log in|Sign up for free|Sign up)$/ }).first()
}

/** True when the page shows ChatGPT signed out: its sign-in address, or its Log in button. */
export async function chatGptShowsSignedOut(page: Page): Promise<boolean> {
  if (isChatGptLoginAddress(page.url())) return true
  return chatGptLogInButton(page).isVisible().catch(() => false)
}

/** What a turn says when ChatGPT is signed out. No "unavailable" in it: OpenCode retries those. */
export const CHATGPT_SIGNED_OUT_MESSAGE =
  "ChatGPT is signed out in Golaam's browser. Sign in again under Settings > Accounts & models > ChatGPT Web."
