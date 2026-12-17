// Types for appBrowser.mjs, which Golaam-Web's server imports as plain JavaScript.
import type { BrowserContext, Page } from 'playwright-core'

export type AppBrowserInfo = { devtools: number; door: number; secret: string; pid: number }
export type AppDoor = {
  views(): Promise<string[]>
  newTab(tab?: { url?: string; hidden?: boolean }): Promise<string>
  closeTab(targetId: string): Promise<void>
  downloadsTo(dir: string): Promise<void>
  /** Names, never values. */
  cookies(urls?: string | string[]): Promise<{ name: string; domain: string; path: string; expires: number; httpOnly: boolean; secure: boolean }[]>
  clearCookies(options?: { domain?: string | RegExp | null }): Promise<void>
  /** The sign-ins of the browser before the app, carried once. */
  setCookies(cookies: unknown[]): Promise<{ set: number; refused: number }>
  forget(): Promise<void>
}
export type GuardedContext = BrowserContext & {
  /** Checks which pages are the app's browser tabs; pages() shows only those. */
  refresh(): Promise<void>
  /** A tab the user does not see (ChatGPT Web's turns). */
  newHiddenPage(): Promise<Page>
}

export declare const APP_FILE: string
export declare function pidAlive(pid: number): boolean
export declare function readAppBrowser(browserDir: string, options?: { alive?: (pid: number) => boolean }): AppBrowserInfo | undefined
export declare function createDoor(info: AppBrowserInfo, options?: { fetchImpl?: typeof fetch }): AppDoor
export declare function targetIdOf(context: BrowserContext, page: Page): Promise<string>
export declare function keepFocused(context: BrowserContext, page: Page): Promise<void>
export declare function guardContext(
  context: BrowserContext,
  door: AppDoor,
  options?: { targetIdOf?: (context: BrowserContext, page: Page) => Promise<string>; focus?: (context: BrowserContext, page: Page) => Promise<void> },
): GuardedContext
