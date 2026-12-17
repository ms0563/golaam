// ─────────────────────────────────────────────────────────────────────────────
// Golaam's browser, and ChatGPT Web's
// ─────────────────────────────────────────────────────────────────────────────
// ChatGPT Web answers through a real, signed-in chatgpt.com tab. Golaam keeps
// ONE browser profile — never the user's everyday profile — and attaches to
// it over the Chrome DevTools Protocol. It is Golaam's own browser (the
// Browser tool's, services/browser/golaamBrowser.ts) since boards 23–24: one
// browser, one place to sign in, shown inside Golaam-Web. ChatGPT Web's turns
// open their own tabs in it; Golaam's steps touch only Golaam's tabs.
//
// WHY A LONG-LIVED BROWSER THE USER SIGNS INTO, rather than one launched per
// turn from exported cookies (upstream's terminal path, which it supports on
// macOS only):
//   - Sign-in happens in an ordinary browser window, so passkeys, Google SSO
//     and Cloudflare's checks all see a normal browser.
//   - The profile keeps its own cookies. Nothing is copied out of it.
//   - Every Golaam process shares it: the terminal, and each worker the web UI
//     spawns. They find it through Chromium's DevToolsActivePort file.
//
// OUT OF SIGHT. Turns run in a window placed off every screen, so nothing pops
// up while ChatGPT answers. Measured on Edge 153 with the three anti-throttling
// switches below: an off-screen window keeps painting at full rate, reports
// itself visible, and accepts typing, so upstream's observer sees ChatGPT
// exactly as it would on screen. Only sign-in brings the window forward.
// Headless is not an option: chatgpt.com answers it with Cloudflare's
// "Just a moment…" page instead of a composer.
//
// The browser is started detached and outlives the Golaam process that started
// it. Chrome, Edge and Brave are all Chromium, so any of them works — the first
// one installed wins.
// ─────────────────────────────────────────────────────────────────────────────

import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, posix, win32 } from 'node:path'
import type { Browser, BrowserContext, CDPSession, Page } from 'playwright-core'
import type { ChatGptBrowserContextHost } from './upstream/browser-worker.js'
import { chatGptNewChatUrl, detectChatGptAccountCapabilities } from './upstream/chatgpt-session.js'
import { CHATGPT_COMPOSER_SELECTOR } from './upstream/composer.js'
import { chatGptLogInButton, chatGptShowsSignedOut, isChatGptLoginAddress } from './signedOut.js'
import type { ChatGptWebAccountCapabilities } from './upstream/chatgpt-web-models.js'
import { getConfigDir } from './upstream/config.js'
import { browserClean, browserMode, browserProfileDir, getBrowserDir, inControl, profileState } from '../browser/browserFiles.js'
import { createDoor, guardContext, readAppBrowser, type AppBrowserInfo, type AppDoor, type GuardedContext } from '../browser/appBrowser.mjs'

const CHATGPT_HOME_URL = 'https://chatgpt.com/'
/** A new Temporary Chat: Golaam's turns never land in the user's ChatGPT history. */
const CHATGPT_TEMPORARY_CHAT_URL = chatGptNewChatUrl(true)
const LAUNCH_TIMEOUT_MS = 20_000
const ENDPOINT_PROBE_TIMEOUT_MS = 2_000
const SIGN_IN_PROBE_TIMEOUT_MS = 45_000

/**
 * Attaching usually takes 1-4s. About one cold start in sixteen (measured on
 * throwaway Edge 153 profiles) accepts the DevTools connection and then never
 * answers it, while a fresh connection to the same browser succeeds at once.
 * So each attempt is short, and a timeout is retried rather than waited out.
 */
const ATTACH_TIMEOUT_MS = 10_000
const ATTACH_ATTEMPTS = 3

/**
 * `--disable-blink-features=AutomationControlled` is not cosmetic. A debugging
 * port alone made Edge 153 report `navigator.webdriver === true` (measured on
 * this profile), which sites read as "this browser is a bot" — at sign-in, the
 * worst possible moment. Nothing else here asks the browser to act automated.
 *
 * The last three keep a window that is off-screen, and so "occluded" to
 * Chromium, from having its timers slowed and its painting stopped.
 */
const LAUNCH_ARGS = [
  '--remote-debugging-port=0',
  '--no-first-run',
  '--no-default-browser-check',
  '--disable-blink-features=AutomationControlled',
  '--disable-background-timer-throttling',
  '--disable-backgrounding-occluded-windows',
  '--disable-renderer-backgrounding',
]

/**
 * A clean browser (board 19, browserFiles.ts's browserClean()): OpenClaw's
 * own recipe for its managed browser (extensions/browser/src/browser/chrome.ts),
 * the same for Chrome, Edge and Brave, and extensions off. The last one is
 * Edge's own: it signs a new profile in to the Windows account by itself
 * (measured: a fresh profile was signed in and syncing six extensions within
 * seconds); other browsers ignore a feature they do not have. Measured with
 * all of these on a fresh profile: not signed in, nothing synced, no
 * extension or its welcome tab, and chatgpt.com loaded with its composer, no
 * robot check. OpenClaw's --password-store=basic is left out: its profiles
 * are always new, and on Linux an existing profile's cookies, ChatGPT's
 * sign-in among them, would no longer open.
 */
const CLEAN_ARGS = [
  '--disable-sync',
  '--disable-background-networking',
  '--disable-component-update',
  '--disable-session-crashed-bubble',
  '--hide-crash-restore-bubble',
  '--disable-extensions',
  '--disable-features=msImplicitSignin',
]

/**
 * Bumped whenever LAUNCH_ARGS change. A browser started with older switches is
 * restarted once, because a hidden window without them can stall mid-answer.
 */
const LAUNCH_STAMP = 2
const LAUNCH_STAMP_FILE = 'golaam-launch.json'
/** In a fresh profile: where it came from and how many cookies came over (carryCookiesFrom). */
const FRESH_PROFILE_FILE = 'golaam-fresh.json'

/** Whether the running browser on a profile was started clean (its launch stamp says). */
export function startedClean(profileDir: string): boolean {
  try {
    return (JSON.parse(readFileSync(join(profileDir, LAUNCH_STAMP_FILE), 'utf8')) as { clean?: unknown }).clean === true
  } catch {
    return false
  }
}

/**
 * The profile moved aside, next to where it was, for a fresh one: kept, never
 * deleted, so going back is one rename. Undefined when it cannot move (a
 * stray lock): then it starts where it is, clean all the same.
 */
export function setProfileAside(profileDir: string, now = new Date()): string | undefined {
  const base = `${profileDir}-before-clean-${now.toISOString().slice(0, 10)}`
  let target = base
  for (let n = 2; existsSync(target); n++) target = `${base}-${n}`
  try {
    renameSync(profileDir, target)
    return target
  } catch {
    return undefined
  }
}

const WINDOW_SIZE = { width: 1280, height: 900 }
const SHOWN_AT = { left: 80, top: 60 }
/** Chromium clamps this to -16384, which is still off every monitor. */
const HIDDEN_AT = { left: -32000, top: -32000 }

function placementArgs(visible: boolean): string[] {
  const at = visible ? SHOWN_AT : HIDDEN_AT
  // Explicit either way: Chromium otherwise restores the last placement it
  // saved, which after a hidden turn is off-screen.
  return [`--window-position=${at.left},${at.top}`, `--window-size=${WINDOW_SIZE.width},${WINDOW_SIZE.height}`]
}

export type ChatGptWebBrowser = { name: string; path: string }

export class ChatGptWebSetupError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ChatGptWebSetupError'
  }
}

/** Where each Chromium browser installs, most preferred first. Pure, so it can be tested anywhere. */
export function chatGptWebBrowserCandidates(
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
  home = homedir(),
): ChatGptWebBrowser[] {
  if (platform === 'win32') {
    const pf = env.PROGRAMFILES || 'C:\\Program Files'
    const pf86 = env['PROGRAMFILES(X86)'] || 'C:\\Program Files (x86)'
    const local = env.LOCALAPPDATA || win32.join(home, 'AppData', 'Local')
    return [
      { name: 'Google Chrome', path: win32.join(pf, 'Google', 'Chrome', 'Application', 'chrome.exe') },
      { name: 'Google Chrome', path: win32.join(pf86, 'Google', 'Chrome', 'Application', 'chrome.exe') },
      { name: 'Google Chrome', path: win32.join(local, 'Google', 'Chrome', 'Application', 'chrome.exe') },
      { name: 'Microsoft Edge', path: win32.join(pf86, 'Microsoft', 'Edge', 'Application', 'msedge.exe') },
      { name: 'Microsoft Edge', path: win32.join(pf, 'Microsoft', 'Edge', 'Application', 'msedge.exe') },
      { name: 'Brave', path: win32.join(pf, 'BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe') },
      { name: 'Brave', path: win32.join(local, 'BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe') },
    ]
  }
  if (platform === 'darwin') {
    const app = (bundle: string, binary: string) => [
      posix.join('/Applications', bundle, 'Contents', 'MacOS', binary),
      posix.join(home, 'Applications', bundle, 'Contents', 'MacOS', binary),
    ]
    return [
      ...app('Google Chrome.app', 'Google Chrome').map(path => ({ name: 'Google Chrome', path })),
      ...app('Microsoft Edge.app', 'Microsoft Edge').map(path => ({ name: 'Microsoft Edge', path })),
      ...app('Brave Browser.app', 'Brave Browser').map(path => ({ name: 'Brave', path })),
      ...app('Chromium.app', 'Chromium').map(path => ({ name: 'Chromium', path })),
    ]
  }
  return [
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/microsoft-edge',
    '/usr/bin/brave-browser',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/snap/bin/chromium',
  ].map(path => ({ name: posix.basename(path), path }))
}

/**
 * The browser Golaam will use. GOLAAM_CHATGPTWEB_BROWSER overrides discovery;
 * pointing it at a file that does not exist is an error rather than a silent
 * fallback to some other browser.
 */
export function findChatGptWebBrowser(
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
  exists: (path: string) => boolean = existsSync,
): ChatGptWebBrowser | undefined {
  const explicit = env.GOLAAM_CHATGPTWEB_BROWSER?.trim()
  if (explicit) {
    if (!exists(explicit)) {
      throw new ChatGptWebSetupError(`GOLAAM_CHATGPTWEB_BROWSER points at ${explicit}, which does not exist.`)
    }
    return { name: 'configured browser', path: explicit }
  }
  return chatGptWebBrowserCandidates(platform, env).find(candidate => exists(candidate.path))
}

/** One argument as CommandLineToArgvW will read it back. */
export function quoteWindowsArgument(arg: string): string {
  if (arg && !/[\s"]/.test(arg)) return arg
  return `"${arg.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/, '$1$1')}"`
}

/**
 * Start a program on Windows without it taking the keyboard focus.
 *
 * Windows lets a new window take the focus when its process descends from the
 * foreground app — here the terminal Golaam runs in — so an off-screen Edge
 * started normally still swallowed the user's typing (measured). Started by
 * WMI, its parent is a background service instead, and the window opens
 * without the focus. Resolves false when WMI is unavailable, so the caller can
 * start it the ordinary way.
 */
async function startWithoutFocus(executable: string, args: readonly string[]): Promise<boolean> {
  const commandLine = [executable, ...args].map(quoteWindowsArgument).join(' ')
  // The command line travels in the environment, so nothing in it is ever
  // parsed as PowerShell.
  const script =
    '$r = Invoke-CimMethod -ClassName Win32_Process -MethodName Create ' +
    '-Arguments @{ CommandLine = $env:GOLAAM_CHATGPTWEB_COMMAND_LINE }; exit [int]$r.ReturnValue'
  return new Promise(resolve => {
    const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
      env: { ...process.env, GOLAAM_CHATGPTWEB_COMMAND_LINE: commandLine },
      stdio: 'ignore',
      windowsHide: true,
    })
    child.once('error', () => resolve(false))
    child.once('exit', code => resolve(code === 0))
  })
}

/** The .app bundle a macOS browser executable lives in, for `open`. */
export function macAppBundle(executable: string): string | undefined {
  const at = executable.indexOf('.app/')
  return at > 0 ? executable.slice(0, at + '.app'.length) : undefined
}

/**
 * Start a browser on macOS without bringing it forward. An app launched
 * directly becomes the frontmost one and takes the keyboard focus; `open -g`
 * starts it in the background, and `-n` makes it a separate copy, so the
 * user's own Chrome is left alone. Resolves false when `open` fails, so the
 * caller can start it directly.
 */
async function startInBackgroundOnMac(executable: string, args: readonly string[]): Promise<boolean> {
  const bundle = macAppBundle(executable)
  if (!bundle) return false
  return new Promise(resolve => {
    const child = spawn('open', ['-g', '-n', '-a', bundle, '--args', ...args], { stdio: 'ignore' })
    child.once('error', () => resolve(false))
    child.once('exit', code => resolve(code === 0))
  })
}

/** The browser's own process, the one that owns its windows. */
async function browserProcessId(session: CDPSession): Promise<number | undefined> {
  try {
    const { processInfo } = (await session.send('SystemInfo.getProcessInfo')) as {
      processInfo: Array<{ type: string; id: number }>
    }
    return processInfo.find(info => info.type === 'browser')?.id
  } catch {
    return undefined
  }
}

/**
 * Un-minimize a process's windows with SW_SHOWNOACTIVATE: shown in their last
 * place and size, without taking the keyboard focus. Chromium's own restore —
 * what a new tab or `windowState: 'normal'` does — activates the window.
 */
async function restoreWithoutFocus(pid: number | undefined): Promise<void> {
  if (!pid) return
  const script = [
    "Add-Type @'",
    'using System; using System.Runtime.InteropServices;',
    'public static class GolaamWindows {',
    '  public delegate bool Visit(IntPtr window, IntPtr data);',
    '  [DllImport("user32.dll")] static extern bool EnumWindows(Visit visit, IntPtr data);',
    '  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window, out uint owner);',
    '  [DllImport("user32.dll")] static extern bool IsIconic(IntPtr window);',
    '  [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr window, int command);',
    '  public static void Restore(uint pid) {',
    '    EnumWindows((window, data) => { uint owner; GetWindowThreadProcessId(window, out owner);',
    '      if (owner == pid && IsIconic(window)) ShowWindow(window, 4); return true; }, IntPtr.Zero);',
    '  }',
    '}',
    "'@",
    '[GolaamWindows]::Restore([uint32]$env:GOLAAM_CHATGPTWEB_BROWSER_PID)',
  ].join('\n')
  await runWindowScript(script, pid)
}

/**
 * Hand the keyboard focus back when the browser holds it. Moving a window
 * off-screen leaves it active: after a sign-in the focus sat in a window
 * nobody could see (measured). Minimizing activates the window beneath it —
 * the one the user came from — and SW_SHOWNOACTIVATE puts this one back
 * where it was, off-screen, without taking the focus again.
 */
async function releaseFocus(pid: number | undefined): Promise<void> {
  if (!pid) return
  const script = [
    "Add-Type @'",
    'using System; using System.Runtime.InteropServices;',
    'public static class GolaamFocus {',
    '  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();',
    '  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window, out uint owner);',
    '  [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr window, int command);',
    '  public static void Release(uint pid) {',
    '    IntPtr window = GetForegroundWindow(); uint owner; GetWindowThreadProcessId(window, out owner);',
    '    if (owner == pid) { ShowWindow(window, 6); ShowWindow(window, 4); }',
    '  }',
    '}',
    "'@",
    '[GolaamFocus]::Release([uint32]$env:GOLAAM_CHATGPTWEB_BROWSER_PID)',
  ].join('\n')
  await runWindowScript(script, pid)
}

/**
 * Take the browser's windows out of the taskbar: a tool window has no taskbar
 * button. Hidden first and shown again without taking the focus, as Windows
 * applies the style change only then. For Golaam's browser shown inside
 * Golaam-Web (boards 20–22), where the page plays beside the chat instead.
 */
const TASKBAR_TYPE = [
  "Add-Type @'",
  'using System; using System.Runtime.InteropServices; using System.Text;',
  'public static class GolaamTaskbar {',
  '  public delegate bool Visit(IntPtr w, IntPtr d);',
  '  [DllImport("user32.dll")] static extern bool EnumWindows(Visit v, IntPtr d);',
  '  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr w, out uint p);',
  '  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr w);',
  '  [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr w, int i);',
  '  [DllImport("user32.dll")] static extern int SetWindowLong(IntPtr w, int i, int v);',
  '  [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr w, int c);',
  '  [DllImport("user32.dll")] static extern int GetClassName(IntPtr w, StringBuilder s, int n);',
  '  [DllImport("winmm.dll")] static extern uint timeBeginPeriod(uint p);',
  '  public static void Watch(uint pid, int ms) {',
  '    timeBeginPeriod(1); var sw = System.Diagnostics.Stopwatch.StartNew();',
  '    while (sw.ElapsedMilliseconds < ms) { Hide(pid); System.Threading.Thread.Sleep(1); }',
  '  }',
  '  public static void WatchNew(uint pid, int ms) {',
  '    var before = new System.Collections.Generic.HashSet<IntPtr>();',
  '    EnumWindows((w, d) => { uint p; GetWindowThreadProcessId(w, out p); if (p == pid) before.Add(w); return true; }, IntPtr.Zero);',
  '    Console.Out.WriteLine("ready"); Console.Out.Flush();',
  '    timeBeginPeriod(1); var sw = System.Diagnostics.Stopwatch.StartNew();',
  '    while (sw.ElapsedMilliseconds < ms) { Hide(pid, before); System.Threading.Thread.Sleep(1); }',
  '  }',
  '  public static void Hide(uint pid) { Hide(pid, null); }',
  '  static void Hide(uint pid, System.Collections.Generic.HashSet<IntPtr> skip) {',
  '    EnumWindows((w, d) => { uint p; GetWindowThreadProcessId(w, out p);',
  '      var c = new StringBuilder(64); GetClassName(w, c, 64);',
  '      if (p == pid && (skip == null || !skip.Contains(w)) && IsWindowVisible(w) && c.ToString() == "Chrome_WidgetWin_1") {',
  '        int ex = GetWindowLong(w, -20);',
  '        if ((ex & 0x80) == 0) { ShowWindow(w, 0); SetWindowLong(w, -20, (ex | 0x80) & ~0x40000); ShowWindow(w, 4); } }',
  '      return true; }, IntPtr.Zero);',
  '  }',
  '}',
  "'@",
]

async function hideFromTaskbar(pid: number | undefined): Promise<void> {
  if (!pid) return
  const script = [...TASKBAR_TYPE, '[GolaamTaskbar]::Hide([uint32]$env:GOLAAM_CHATGPTWEB_BROWSER_PID)'].join('\n')
  await runWindowScript(script, pid)
}

/**
 * Keep the next window the browser opens out of the taskbar: resolves once
 * the watcher has noted the windows already there (about a second, to
 * compile), then hides only windows that appear after, for five seconds.
 * Windows already there are never touched, so a window the user has on
 * screen keeps its button. Hidden only after it appeared, a new window's
 * button showed for good (measured: every look for 3 s after).
 */
function hideNewWindowsFromTaskbar(pid: number | undefined): Promise<void> {
  if (!pid) return Promise.resolve()
  const script = [...TASKBAR_TYPE, '[GolaamTaskbar]::WatchNew([uint32]$env:GOLAAM_CHATGPTWEB_BROWSER_PID, 5000)'].join('\n')
  return new Promise(resolve => {
    const child = spawn(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')],
      { env: { ...process.env, GOLAAM_CHATGPTWEB_BROWSER_PID: String(pid) }, stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true },
    )
    let settled = false
    const settle = () => {
      if (settled) return
      settled = true
      // It keeps watching on its own; this process need not wait for it.
      child.stdout?.removeAllListeners('data')
      child.stdout?.destroy()
      child.unref()
      resolve()
    }
    child.stdout?.on('data', chunk => {
      if (String(chunk).includes('ready')) settle()
    })
    // A watcher that cannot start costs a taskbar button, never the chat.
    child.once('error', settle)
    child.once('exit', settle)
  })
}

/**
 * startWithoutFocus, for a browser whose windows leave the taskbar: the start
 * is done by the script that hides them, so the button never shows. It
 * compiles its Windows helper first (about a second), then starts the browser
 * through WMI, says so, and hides the browser's windows as they appear, every
 * millisecond or two for 20 seconds. Hidden only once Golaam had connected,
 * the button showed for about 1.5s at every start (seen by the user, and
 * measured: 78 of 739 looks, 10ms apart, found it).
 */
async function startOffTaskbar(executable: string, args: readonly string[]): Promise<boolean> {
  const commandLine = [executable, ...args].map(quoteWindowsArgument).join(' ')
  const script = [
    ...TASKBAR_TYPE,
    '$r = Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{ CommandLine = $env:GOLAAM_CHATGPTWEB_COMMAND_LINE }',
    'if ($r.ReturnValue -ne 0) { exit [int]$r.ReturnValue }',
    "[Console]::Out.WriteLine('started'); [Console]::Out.Flush()",
    // In the compiled helper, on a 1ms timer: a PowerShell loop's sleeps are rounded to 15.6ms.
    '[GolaamTaskbar]::Watch([uint32]$r.ProcessId, 20000)',
  ].join('\n')
  return new Promise(resolve => {
    const child = spawn(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')],
      { env: { ...process.env, GOLAAM_CHATGPTWEB_COMMAND_LINE: commandLine }, stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true },
    )
    let settled = false
    const settle = (started: boolean) => {
      if (settled) return
      settled = true
      // It keeps hiding on its own; this process need not wait for it.
      child.stdout?.removeAllListeners('data')
      child.stdout?.destroy()
      child.unref()
      resolve(started)
    }
    child.stdout?.on('data', chunk => {
      if (String(chunk).includes('started')) settle(true)
    })
    child.once('error', () => settle(false))
    child.once('exit', () => settle(false))
  })
}

function runWindowScript(script: string, pid: number): Promise<void> {
  return new Promise<void>(resolve => {
    // -EncodedCommand: the script's quotes never meet a command-line parser.
    const child = spawn(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')],
      { env: { ...process.env, GOLAAM_CHATGPTWEB_BROWSER_PID: String(pid) }, stdio: 'ignore', windowsHide: true },
    )
    child.once('error', () => resolve())
    child.once('exit', () => resolve())
  })
}

export type ChatGptWebSignInState =
  | { signedIn: true; capabilities: Pick<ChatGptWebAccountCapabilities, 'solAvailable' | 'proAvailable' | 'extraHighAvailable'> }
  | { signedIn: false; reason: string }

export class ChatGptWebBrowserHost implements ChatGptBrowserContextHost {
  readonly key: string
  private connection?: { browser: Browser; context: BrowserContext }
  private connecting?: Promise<{ browser: Browser; context: BrowserContext }>
  /** Set while this process shows the window for sign-in, so a turn does not hide it. */
  private signInShown = false
  /**
   * The Golaam app's browser, when it is the one connected (decision 0002):
   * its tabs only (the guard), new tabs asked of the app, and no window of it
   * is ever moved or closed from here.
   */
  private app?: GuardedContext
  private appDoor?: AppDoor

  /**
   * A second profile can use the same machinery: Golaam's own browser for the
   * Browser tool (services/browser/golaamBrowser.ts) passes its name, for the
   * messages, and the page it opens on when shown before it was running.
   * `offTaskbar` asks, on each connection, whether its windows leave the
   * taskbar; `keepShown`, on each turn, whether someone is using a window on
   * screen that a turn must not put out of sight.
   */
  constructor(
    readonly profileDir = join(getConfigDir(), 'browser-profile'),
    private readonly options: {
      name?: string
      firstUrl?: string
      extraArgs?: string[]
      offTaskbar?: () => boolean
      keepShown?: () => boolean
      /** Start with CLEAN_ARGS (Golaam's browser: Settings → Browser). */
      clean?: () => boolean
      /**
       * Clean, but the profile already has a browser account: start on a fresh
       * profile, the old one kept beside it, its cookies carried (Golaam's browser only).
       */
      freshWhenSignedIn?: boolean
      /** After every connection, started or found running (Golaam's browser: its watchdog). */
      onConnected?: () => Promise<void>
      /** The Golaam app's browser, while the app is open, instead of this profile's (Golaam's browser only). */
      useApp?: boolean
    } = {},
  ) {
    this.key = profileDir
  }

  private get name(): string {
    return this.options.name ?? "Golaam's ChatGPT browser"
  }

  /** The browsing context turns run in. Makes sure the window is out of sight, and not minimized, first. */
  async context(): Promise<BrowserContext> {
    const connection = await this.connect()
    if (this.app) {
      await this.app.refresh()
      return connection.context
    }
    // On every turn, not once per connection: the user can minimize every
    // window (Win+D) at any time, this one included.
    if (!this.signInShown && !this.options.keepShown?.()) await this.placeWindows(connection, false).catch(() => {})
    return connection.context
  }

  /**
   * The browsing context as it is, windows left where they are: for a process
   * that works alongside someone using the window (Golaam's browser keeps its
   * "you're in control" strip this way). context() would put it out of sight.
   */
  async attach(): Promise<BrowserContext> {
    const connection = await this.connect()
    await this.app?.refresh()
    return connection.context
  }

  /**
   * Where downloads go, for a browser that does not take DevTools' word for it: the app's (measured:
   * Browser.setDownloadBehavior left it asking where to save). Edge and Chrome need nothing more.
   */
  async downloadsTo(dir: string): Promise<void> {
    await this.appDoor?.downloadsTo(dir)
  }

  /** The app's browser, while the Golaam app is open (Golaam's browser only). */
  private appInfo(): AppBrowserInfo | undefined {
    return this.options.useApp ? readAppBrowser(getBrowserDir()) : undefined
  }

  /**
   * A page for a new ChatGPT chat, in a window of its own, off-screen.
   *
   * Only a window's front tab is drawn at full rate: a tab behind another
   * reports itself visible but gets one or two frames a second (measured on
   * Edge 153 with the switches above). ChatGPT's tabs used to share their
   * window with nothing else; since the browser is also Golaam's (boards
   * 23–24), a tab Golaam opens, or a newer chat, puts them behind. Alone in
   * its window, a chat is always its window's front tab. The window opens in
   * the background (the keyboard focus stays where it is, measured) and never
   * gets a taskbar button. Windows only: elsewhere a new chat is a tab, as
   * before, until a Mac has been measured.
   */
  async newChatPage(): Promise<Page> {
    const connection = await this.connect()
    // In the app, a view of its own keeps drawing while hidden: upstream's own answer.
    if (this.app) return this.app.newHiddenPage()
    if (process.platform !== 'win32') return connection.context.newPage()
    const session = await connection.browser.newBrowserCDPSession()
    try {
      await hideNewWindowsFromTaskbar(await browserProcessId(session))
      const before = new Set(connection.context.pages())
      const { targetId } = (await session.send('Target.createTarget', {
        url: 'about:blank',
        newWindow: true,
        background: true,
      })) as { targetId: string }
      // Out of sight even when another window of the browser is on screen,
      // which a new window would otherwise open beside.
      const { windowId } = (await session.send('Browser.getWindowForTarget', { targetId })) as { windowId: number }
      await session.send('Browser.setWindowBounds', { windowId, bounds: { ...HIDDEN_AT, ...WINDOW_SIZE } })
      return await this.pageFor(connection.context, targetId, before)
    } finally {
      await session.detach().catch(() => {})
    }
  }

  /** The Playwright page for a tab just opened over DevTools. */
  private async pageFor(context: BrowserContext, targetId: string, before: Set<Page>): Promise<Page> {
    const deadline = Date.now() + 10_000
    while (Date.now() < deadline) {
      for (const page of context.pages()) {
        if (before.has(page)) continue
        const pageSession = await context.newCDPSession(page)
        try {
          const { targetInfo } = (await pageSession.send('Target.getTargetInfo')) as { targetInfo: { targetId: string } }
          if (targetInfo.targetId === targetId) return page
        } finally {
          await pageSession.detach().catch(() => {})
        }
      }
      await new Promise(resolve => setTimeout(resolve, 50))
    }
    throw new ChatGptWebSetupError(`${this.name} opened a window for ChatGPT but it could not be reached.`)
  }

  /** The DevTools endpoint of a browser already running on this profile. */
  async liveEndpoint(): Promise<string | undefined> {
    const app = this.appInfo()
    if (app) return `http://127.0.0.1:${app.devtools}`
    const portFile = join(this.profileDir, 'DevToolsActivePort')
    if (!existsSync(portFile)) return undefined
    const port = Number(readFileSync(portFile, 'utf8').split(/\r?\n/)[0]?.trim())
    if (!Number.isInteger(port) || port <= 0 || port > 65_535) return undefined
    const endpoint = `http://127.0.0.1:${port}`
    try {
      const response = await fetch(`${endpoint}/json/version`, {
        signal: AbortSignal.timeout(ENDPOINT_PROBE_TIMEOUT_MS),
      })
      return response.ok ? endpoint : undefined
    } catch {
      return undefined
    }
  }

  async isRunning(): Promise<boolean> {
    return (await this.liveEndpoint()) !== undefined
  }

  /**
   * Show ChatGPT so the user can sign in. Returns at once: signing in is the
   * user's to finish, and `/provider chatgptweb login` checks it on its next run.
   *
   * When the browser is not yet running it is simply started, on screen, on
   * chatgpt.com — nothing attaches to it while the user types a password.
   */
  async openSignIn(): Promise<void> {
    this.signInShown = true
    if (!(await this.isRunning())) {
      await this.launch(CHATGPT_HOME_URL, { visible: true })
      return
    }
    await this.show(CHATGPT_HOME_URL)
  }

  /** Bring the window on screen, optionally on a fresh tab at `url`. */
  async show(url?: string): Promise<void> {
    this.signInShown = true
    const connection = await this.connect()
    const page = url ? await connection.context.newPage() : connection.context.pages().at(-1)
    if (url && page) await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60_000 })
    // The app shows its tabs in its own panel: no window of it to move.
    if (!this.app) await this.placeWindows(connection, true)
    await page?.bringToFront().catch(() => {})
  }

  /** Whether a window of it is on screen: someone may be using it, signing in say. */
  async isShown(): Promise<boolean> {
    if (!(await this.isRunning())) return false
    const connection = await this.connect()
    // The app's tabs live in its panel, never in a window of the browser's own.
    if (this.app) return false
    const session = await connection.browser.newBrowserCDPSession()
    try {
      for (const page of connection.context.pages()) {
        const pageSession = await connection.context.newCDPSession(page)
        const { targetInfo } = (await pageSession.send('Target.getTargetInfo')) as {
          targetInfo: { targetId: string }
        }
        await pageSession.detach().catch(() => {})
        const { windowId } = (await session.send('Browser.getWindowForTarget', {
          targetId: targetInfo.targetId,
        })) as { windowId: number }
        const { bounds } = (await session.send('Browser.getWindowBounds', { windowId })) as {
          bounds: { left?: number; windowState?: string }
        }
        if (bounds.windowState !== 'minimized' && (bounds.left ?? 0) > HIDDEN_AT.left / 2) return true
      }
      return false
    } finally {
      await session.detach().catch(() => {})
    }
  }

  /** Move the window back out of sight. */
  async hide(): Promise<void> {
    this.signInShown = false
    if (this.app || this.appInfo()) return
    if (!(await this.isRunning())) return
    const connection = await this.connect()
    await this.placeWindows(connection, false)
    if (process.platform !== 'win32') return
    const session = await connection.browser.newBrowserCDPSession()
    try {
      await releaseFocus(await browserProcessId(session))
    } finally {
      await session.detach().catch(() => {})
    }
  }

  /**
   * Whether ChatGPT's session cookie is present: a cheap check that opens no
   * tab, for polling while the user signs in. It only says when asking is
   * worthwhile — inspectSignIn() is the proof.
   */
  async hasSessionCookie(): Promise<boolean> {
    const { context } = await this.connect()
    const cookies = await context.cookies('https://chatgpt.com')
    return cookies.some(cookie => cookie.name.startsWith('__Secure-next-auth.session-token'))
  }

  /** Whether the profile is signed in to ChatGPT, and which models the account exposes. */
  async inspectSignIn(): Promise<ChatGptWebSignInState> {
    const { context } = await this.connect()
    const page = await context.newPage()
    try {
      await page.goto(CHATGPT_TEMPORARY_CHAT_URL, { waitUntil: 'domcontentloaded', timeout: 60_000 })
      const composer = page.locator(CHATGPT_COMPOSER_SELECTOR).filter({ visible: true }).first()
      const logIn = chatGptLogInButton(page)
      // An expired sign-in sends the page to ChatGPT's sign-in address (/auth/login), which has
      // no "Log in" button (2026-11-24): the address counts as signed out too (signedOut.ts).
      const first = await Promise.race([
        composer.waitFor({ state: 'visible', timeout: SIGN_IN_PROBE_TIMEOUT_MS }).then(() => 'composer' as const),
        logIn.waitFor({ state: 'visible', timeout: SIGN_IN_PROBE_TIMEOUT_MS }).then(() => 'log-in' as const),
        page.waitForURL(url => isChatGptLoginAddress(url.href), { timeout: SIGN_IN_PROBE_TIMEOUT_MS }).then(() => 'log-in' as const),
      ]).catch(() => (isChatGptLoginAddress(page.url()) ? 'log-in' as const : 'timeout' as const))
      // A signed-out chatgpt.com can show a composer too, so the absence of a
      // "Log in" button and of the sign-in address is part of the proof, not an afterthought.
      if (first !== 'composer' || (await chatGptShowsSignedOut(page))) {
        return {
          signedIn: false,
          reason: first === 'timeout' ? 'ChatGPT did not finish loading' : 'ChatGPT is not signed in',
        }
      }
      const capabilities = await detectChatGptAccountCapabilities(page)
      return {
        signedIn: true,
        capabilities: { solAvailable: capabilities.solAvailable, proAvailable: capabilities.proAvailable, extraHighAvailable: capabilities.extraHighAvailable === true },
      }
    } finally {
      await page.close().catch(() => {})
    }
  }

  /** Release this process's DevTools connection. The browser keeps running for other processes. */
  async disconnect(): Promise<void> {
    const connection = this.connection
    this.connection = undefined
    // For a CDP connection Playwright's close() is a disconnect, not a shutdown.
    if (connection) await connection.browser.close().catch(() => {})
  }

  /** Close the dedicated browser itself, for sign-out. */
  async shutdown(): Promise<void> {
    // Never the app: closing "the browser" there would close Golaam's window. The app's tabs live and go with it.
    if (this.app || this.appInfo()) {
      await this.disconnect()
      this.app = undefined
      this.appDoor = undefined
      return
    }
    if (!(await this.isRunning())) return
    const { browser } = await this.connect()
    const session = await browser.newBrowserCDPSession()
    await session.send('Browser.close').catch(() => {})
    this.connection = undefined
  }

  private async connect(): Promise<{ browser: Browser; context: BrowserContext }> {
    if (this.connection?.browser.isConnected()) return this.connection
    this.connecting ??= this.attachOrLaunch().finally(() => {
      this.connecting = undefined
    })
    return this.connecting
  }

  private async attachOrLaunch(): Promise<{ browser: Browser; context: BrowserContext }> {
    // Loaded here, not at module scope: playwright-core is large, and every
    // Golaam start imports the provider modules without ever opening a browser.
    const { chromium, errors } = await import('playwright-core')
    const app = this.appInfo()
    if (app) return this.attachToApp(chromium, app)
    this.app = undefined
    this.appDoor = undefined
    let endpoint = await this.liveEndpoint()
    if (endpoint && !this.signInShown && this.readLaunchStamp() !== LAUNCH_STAMP) {
      // Started by an older Golaam, without the switches that keep a hidden
      // window answering. Restart it once; the next start is stamped.
      await this.closeBrowserAt(chromium, endpoint)
      endpoint = undefined
    }
    let setAside: string | undefined
    if (!endpoint) {
      // Clean now, but a browser account is still attached to the profile (Edge
      // would not let it go: its own Sign out, pressed and confirmed, kept it).
      // Start on a fresh profile instead; the sign-ins come over below.
      if (this.options.freshWhenSignedIn && this.options.clean?.() && profileState(this.profileDir).signedIn) {
        setAside = setProfileAside(this.profileDir)
      }
      // Hidden, the first tab stays blank: every turn opens its own, and an idle
      // chatgpt.com tab would only cost memory.
      await this.launch(this.signInShown ? (this.options.firstUrl ?? CHATGPT_TEMPORARY_CHAT_URL) : 'about:blank', { visible: this.signInShown })
      endpoint = await this.waitForEndpoint()
    }
    let browser: Browser | undefined
    for (let attempt = 1; !browser; attempt++) {
      try {
        browser = await chromium.connectOverCDP(endpoint, { timeout: ATTACH_TIMEOUT_MS })
      } catch (error) {
        if (!(error instanceof errors.TimeoutError)) throw error
        if (attempt >= ATTACH_ATTEMPTS) {
          throw new ChatGptWebSetupError(
            `${this.name} is running but did not answer (${ATTACH_ATTEMPTS} attempts). ` +
              'Close its window and try again.',
          )
        }
      }
    }
    const context = browser.contexts()[0]
    if (!context) {
      await browser.close().catch(() => {})
      throw new ChatGptWebSetupError(`${this.name} exposed no browsing context.`)
    }
    browser.on('disconnected', () => {
      if (this.connection?.browser === browser) this.connection = undefined
    })
    this.connection = { browser, context }
    // Before anyone uses it: the old profile's cookies, ChatGPT's sign-in with them.
    if (setAside) await this.carryCookiesFrom(setAside, context)
    // Once per connection, whoever started it: a window a page opens later
    // leaves the taskbar on the next connection.
    if (process.platform === 'win32' && this.options.offTaskbar?.()) {
      const session = await browser.newBrowserCDPSession().catch(() => undefined)
      if (session) {
        await hideFromTaskbar(await browserProcessId(session))
        await session.detach().catch(() => {})
      }
    }
    await this.options.onConnected?.()
    return this.connection
  }

  /**
   * The Golaam app's browser (decision 0002): its DevTools, through the guard.
   * No launch, no taskbar, no watchdog: the app owns its browser's life, and
   * its tabs go when it goes.
   */
  private async attachToApp(
    chromium: typeof import('playwright-core').chromium,
    info: AppBrowserInfo,
  ): Promise<{ browser: Browser; context: BrowserContext }> {
    // noDefaults: playwright gives every page of a browser it attaches to an emulated LIGHT colour scheme
    // and "always focused". Here the browser is the app, and Golaam's own window is one of its pages: it
    // turned light whenever ChatGPT Web or the Browser tool attached (the user, 2026-11-10; measured on
    // the window over a plain DevTools socket: dark alone, light attached, dark with noDefaults). The tabs
    // Golaam opens get "behaves as focused" back themselves (appBrowser.mjs guardContext).
    const browser = await chromium.connectOverCDP(`http://127.0.0.1:${info.devtools}`, { timeout: ATTACH_TIMEOUT_MS, noDefaults: true })
    const raw = browser.contexts()[0]
    if (!raw) {
      await browser.close().catch(() => {})
      throw new ChatGptWebSetupError(`${this.name} (the Golaam app's) exposed no browsing context.`)
    }
    const door = createDoor(info)
    const context = guardContext(raw, door)
    await context.refresh()
    this.appDoor = door
    browser.on('disconnected', () => {
      if (this.connection?.browser === browser) {
        this.connection = undefined
        this.app = undefined
        this.appDoor = undefined
      }
    })
    this.app = context
    this.connection = { browser, context }
    return this.connection
  }

  /**
   * Every cookie of a profile set aside, into this one: the sites signed in
   * to, ChatGPT's included, as carrySignIn.ts carries ChatGPT's alone. The old
   * profile is started out of sight, clean, read over DevTools and closed;
   * nothing is printed or written anywhere else. A cookie the new profile
   * refuses is left behind rather than failing the start.
   */
  private async carryCookiesFrom(oldDir: string, context: BrowserContext): Promise<void> {
    const cookies = await readProfileCookies(oldDir, { name: `${this.name} (before it was clean)`, offTaskbar: this.options.offTaskbar, clean: () => true })
    let carried = 0
    try {
      await context.addCookies(cookies)
      carried = cookies.length
    } catch {
      for (const cookie of cookies) {
        try {
          await context.addCookies([cookie])
          carried++
        } catch { /* refused by the new profile */ }
      }
    }
    writeFileSync(join(this.profileDir, FRESH_PROFILE_FILE), JSON.stringify({ at: new Date().toISOString(), from: oldDir, cookies: cookies.length, carried }, null, 2))
  }

  private readLaunchStamp(): number | undefined {
    try {
      const stamp = JSON.parse(readFileSync(join(this.profileDir, LAUNCH_STAMP_FILE), 'utf8')) as { stamp?: unknown }
      return typeof stamp.stamp === 'number' ? stamp.stamp : undefined
    } catch {
      return undefined
    }
  }

  private async closeBrowserAt(chromium: typeof import('playwright-core').chromium, endpoint: string): Promise<void> {
    const browser = await chromium.connectOverCDP(endpoint, { timeout: ATTACH_TIMEOUT_MS })
    const session = await browser.newBrowserCDPSession()
    await session.send('Browser.close').catch(() => {})
    const deadline = Date.now() + LAUNCH_TIMEOUT_MS
    while (Date.now() < deadline && (await this.isRunning())) {
      await new Promise(resolve => setTimeout(resolve, 200))
    }
    // Chromium removes the port file on a clean exit; give the profile lock a moment too.
    await new Promise(resolve => setTimeout(resolve, 500))
  }

  /** Put every window that holds a tab on screen, or off it. */
  private async placeWindows(
    connection: { browser: Browser; context: BrowserContext },
    visible: boolean,
  ): Promise<void> {
    const session = await connection.browser.newBrowserCDPSession()
    try {
      const seen = new Set<number>()
      for (const page of connection.context.pages()) {
        const pageSession = await connection.context.newCDPSession(page)
        const { targetInfo } = (await pageSession.send('Target.getTargetInfo')) as {
          targetInfo: { targetId: string }
        }
        await pageSession.detach().catch(() => {})
        const { windowId } = (await session.send('Browser.getWindowForTarget', {
          targetId: targetInfo.targetId,
        })) as { windowId: number }
        if (seen.has(windowId)) continue
        seen.add(windowId)
        const { bounds } = (await session.send('Browser.getWindowBounds', { windowId })) as {
          bounds: { left?: number; windowState?: string }
        }
        if (!visible && bounds.windowState === 'minimized') {
          // A new tab in a minimized window restores it the ordinary way, which
          // activates it and takes the keyboard focus (measured). Restored here
          // without activation, it comes back where it was: off-screen.
          if (process.platform === 'win32') await restoreWithoutFocus(await browserProcessId(session))
          continue
        }
        if (!visible && (bounds.left ?? 0) <= HIDDEN_AT.left / 2) continue
        // Maximized or full-screen ignore new bounds until restored. So does
        // minimized, which only a sign-in — one that wants the focus — reaches.
        if (bounds.windowState !== 'normal') {
          await session.send('Browser.setWindowBounds', { windowId, bounds: { windowState: 'normal' } })
        }
        await session.send('Browser.setWindowBounds', {
          windowId,
          bounds: { ...(visible ? SHOWN_AT : HIDDEN_AT), ...WINDOW_SIZE },
        })
      }
    } finally {
      await session.detach().catch(() => {})
    }
  }

  private launchError?: Error

  private async launch(url: string, { visible }: { visible: boolean }): Promise<void> {
    const browser = findChatGptWebBrowser()
    if (!browser) {
      throw new ChatGptWebSetupError(
        `${this.options.name ? "Golaam's browser" : 'ChatGPT Web'} needs Google Chrome, Microsoft Edge or Brave, and none was found. ` +
          'Install one, or set GOLAAM_CHATGPTWEB_BROWSER to a Chromium browser executable.',
      )
    }
    mkdirSync(this.profileDir, { recursive: true })
    // Left behind by a browser that crashed. A live one answered the probe
    // above, so this file is known to be stale.
    rmSync(join(this.profileDir, 'DevToolsActivePort'), { force: true })
    const clean = Boolean(this.options.clean?.())
    // `clean` says how the running browser was started: Settings → Browser's "Now:".
    writeFileSync(join(this.profileDir, LAUNCH_STAMP_FILE), JSON.stringify({ stamp: LAUNCH_STAMP, clean }))
    this.launchError = undefined
    const args = [`--user-data-dir=${this.profileDir}`, ...LAUNCH_ARGS, ...(clean ? CLEAN_ARGS : []), ...(this.options.extraArgs ?? []), ...placementArgs(visible), url]
    // Sign-in wants the focus; a hidden start must not take it.
    if (!visible && process.platform === 'win32' && this.options.offTaskbar?.() && (await startOffTaskbar(browser.path, args))) return
    if (!visible && process.platform === 'win32' && (await startWithoutFocus(browser.path, args))) return
    if (!visible && process.platform === 'darwin' && (await startInBackgroundOnMac(browser.path, args))) return
    const child = spawn(browser.path, args, { detached: true, stdio: 'ignore' })
    child.once('error', error => {
      this.launchError = error
    })
    child.unref()
  }

  private async waitForEndpoint(): Promise<string> {
    const deadline = Date.now() + LAUNCH_TIMEOUT_MS
    while (Date.now() < deadline) {
      if (this.launchError) {
        throw new ChatGptWebSetupError(`Could not start ${this.options.name ?? 'the ChatGPT browser'}: ${this.launchError.message}`)
      }
      const endpoint = await this.liveEndpoint()
      if (endpoint) return endpoint
      await new Promise(resolve => setTimeout(resolve, 200))
    }
    throw new ChatGptWebSetupError(
      `${this.name} did not open its debugging port. If a window using Golaam's ` +
        `${this.options.name ? 'browser' : 'ChatGPT'} profile is already open, close it and try again.`,
    )
  }
}

let sharedBrowser: ChatGptWebBrowserHost | undefined

/**
 * Golaam's browser, one per process: the Browser tool's pages
 * (services/browser/golaamBrowser.ts), on the profile the user signs in to
 * sites with. Shown inside Golaam-Web (its windows out of the taskbar) or as a
 * window of its own, as Settings → Browser says; while the user has it in its
 * own window, a turn leaves that window where it is.
 */
export type ProfileCookie = Awaited<ReturnType<BrowserContext['cookies']>>[number]

/**
 * Every cookie of one of Golaam's browser profiles (the sites signed in to, ChatGPT's included), read
 * out of sight over DevTools and the browser closed after; nothing printed or written anywhere else. A
 * profile that cannot be read gives none. One road: a clean profile's carry (carryCookiesFrom) and the
 * Golaam app's (golaamBrowser.ts carryIntoApp) both read through here. Never the app's own browser.
 */
export async function readProfileCookies(dir: string, options: { name: string; offTaskbar?: () => boolean; clean?: () => boolean }): Promise<ProfileCookie[]> {
  const host = new ChatGptWebBrowserHost(dir, { name: options.name, offTaskbar: options.offTaskbar ?? (() => true), clean: options.clean ?? (() => true) })
  try {
    return await (await host.attach()).cookies()
  } catch {
    return []
  } finally {
    await host.shutdown().catch(() => {})
  }
}

export function getSharedBrowser(): ChatGptWebBrowserHost {
  sharedBrowser ??= new ChatGptWebBrowserHost(browserProfileDir(), {
    name: "Golaam's browser",
    firstUrl: 'about:blank',
    offTaskbar: () => browserMode() === 'inside',
    keepShown: () => browserMode() === 'window' && inControl(),
    clean: () => browserClean(),
    freshWhenSignedIn: true,
    useApp: true,
    // Whoever opens it, its watchdog closes it once nothing uses it: a hidden
    // browser never outlives Golaam (watchdog.ts). Loaded here, not imported:
    // the watchdog imports this file. Awaited, so a short-lived helper does not
    // exit before it is started.
    onConnected: () => import('./watchdog.js').then(m => m.ensureChatGptWebWatchdog(), () => {}),
  })
  return sharedBrowser
}

/**
 * The browser ChatGPT Web answers through: Golaam's own (getSharedBrowser),
 * one host per process, so every turn in it shares a single DevTools
 * connection. (golaam-next carries no sign-in over from anywhere: the old
 * Golaam's carrySignIn.ts is not ported.)
 */
export function getChatGptWebBrowserHost(): ChatGptWebBrowserHost {
  return getSharedBrowser()
}
