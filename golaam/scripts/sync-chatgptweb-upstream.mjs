#!/usr/bin/env node
// ─────────────────────────────────────────────────────────────────────────────
// Regenerate src/services/chatgptWeb/upstream/ from a codex-chatgpt-web checkout.
// golaam-next: ported from the old Golaam's scripts/ (its own work), run from golaam/:
//   node golaam/scripts/sync-chatgptweb-upstream.mjs <path-to-codex-chatgpt-web>
// The only changes: its place (golaam/scripts, so repoRoot is golaam/), and
// the sign-in messages name golaam-next's Settings instead of /login.
// ─────────────────────────────────────────────────────────────────────────────
// Usage:  node scripts/sync-chatgptweb-upstream.mjs <path-to-codex-chatgpt-web>
//
// The ChatGPT Web provider is a PORT of miuuyy/codex-chatgpt-web (MIT), not a
// rewrite. Its browser automation tracks chatgpt.com's DOM, which changes often
// enough that upstream ships fixes most weeks. Hand-editing the copies would
// make every one of those fixes a manual merge; this script makes it a rerun.
//
// Every Golaam change below is anchored to exact upstream text and must match
// the expected number of times. When upstream moves code an anchor depends on,
// the script stops and names the patch — fix that one patch, rerun, then read
// `git diff src/services/chatgptWeb/upstream` like any other change.
//
// Golaam-owned files in upstream/ (config.ts, token-estimate.ts, compaction.ts)
// are never written here. Why each patch exists: src/services/chatgptWeb/UPSTREAM.md.
// ─────────────────────────────────────────────────────────────────────────────

import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const OUT = join(repoRoot, 'src', 'services', 'chatgptWeb', 'upstream')
const reference = process.argv[2]
if (!reference || !existsSync(join(reference, 'src', 'adapters', 'chatgpt-web'))) {
  console.error('usage: node scripts/sync-chatgptweb-upstream.mjs <path-to-codex-chatgpt-web>')
  process.exit(2)
}
const commit = execFileSync('git', ['-C', reference, 'rev-parse', '--short', 'HEAD'], {
  encoding: 'utf8',
}).trim()

const L = (...lines) => lines.join('\n')

const files = {
  'types.ts': 'types.ts',
  'adapter-error.ts': 'adapters/chatgpt-web/adapter-error.ts',
  'chatgpt-web-models.ts': 'chatgpt-web-models.ts',
  'model.ts': 'adapters/chatgpt-web/model.ts',
  'chatgpt-session.ts': 'chatgpt-session.ts',
  'markdown.ts': 'adapters/chatgpt-web/markdown.ts',
  'turn-progress.ts': 'adapters/chatgpt-web/turn-progress.ts',
  'concurrency.ts': 'adapters/chatgpt-web/concurrency.ts',
  'input-tokens.ts': 'adapters/chatgpt-web/input-tokens.ts',
  'prompt.ts': 'adapters/chatgpt-web/prompt.ts',
  'rolling-checkpoint.ts': 'adapters/chatgpt-web/rolling-checkpoint.ts',
  'browser-worker.ts': 'adapters/chatgpt-web/browser-worker.ts',
  'image.ts': 'adapters/image.ts',
  'turndown-plugin-gfm.d.ts': 'turndown-plugin-gfm.d.ts',
  // New in v6 (the worker imports them): model family selection (5.6 / 6 Pro), the
  // stopped-thinking labels, skill attachments, and the account read for limits.
  'model-selection.ts': 'adapters/chatgpt-web/model-selection.ts',
  'ui-labels.ts': 'adapters/chatgpt-web/ui-labels.ts',
  'skill-attachments.ts': 'adapters/chatgpt-web/skill-attachments.ts',
  'limits.ts': 'adapters/chatgpt-web/limits.ts',
  // New in 6.1.5-6.1.8+ (the worker imports them): watching an attachment upload finish, the
  // answer's DOM shape kept for diagnostics (no text), and recent failed turns' diagnostics kept.
  'attachment-upload.ts': 'adapters/chatgpt-web/attachment-upload.ts',
  'browser-response-structure.ts': 'adapters/chatgpt-web/browser-response-structure.ts',
  'browser-diagnostic-history.ts': 'adapters/chatgpt-web/browser-diagnostic-history.ts',
  // markdown.ts parses the copied answer with domino (6.1.4+); upstream's own module declaration.
  'domino.d.ts': 'domino.d.ts',
  // New in 6.1.9-6.2.0 (the worker, session and model selection import them): ChatGPT's page
  // parts moved to src/chatgpt-ui/ (the composer, the new inline model picker with its effort
  // positions, the turns, and the UI-variant counts), plus the transport budget checked before
  // Send, the stream diagnostics, the composer's interaction state and the sent message read back.
  'composer.ts': 'chatgpt-ui/composer.ts',
  'model-picker.ts': 'chatgpt-ui/model-picker.ts',
  'turns.ts': 'chatgpt-ui/turns.ts',
  'observations.ts': 'chatgpt-ui/observations.ts',
  'transport-budget.ts': 'adapters/chatgpt-web/transport-budget.ts',
  'stream-diagnostics.ts': 'adapters/chatgpt-web/stream-diagnostics.ts',
  'browser-interaction-state.ts': 'adapters/chatgpt-web/browser-interaction-state.ts',
  'browser-user-message.ts': 'adapters/chatgpt-web/browser-user-message.ts',
}

// Upstream spreads these across src/; the port keeps them flat in one folder.
const specifiers = new Map([
  ['../../config', './config'],
  ['../../lib/token-estimate', './token-estimate'],
  ['./lib/token-estimate', './token-estimate'],
  ['../../types', './types'],
  ['../image', './image'],
  ['../../chatgpt-session', './chatgpt-session'],
  ['./chatgpt-web-models', './chatgpt-web-models'],
  ['../../chatgpt-web-models', './chatgpt-web-models'],
  ['../../responses/compaction', './compaction'],
  // 6.1.9+: src/chatgpt-ui/, imported from the adapter (../../) and from chatgpt-session.ts (./).
  ...['composer', 'model-picker', 'turns', 'observations'].flatMap(name => [
    [`../../chatgpt-ui/${name}`, `./${name}`],
    [`./chatgpt-ui/${name}`, `./${name}`],
  ]),
])

// { find, replace, count? }    exact text, replaced `count` times (default 1)
// { start, end, replace }      from `start` up to (not including) the next `end`;
//                              end: null runs to end of file
const patches = {
  'adapter-error.ts': [
    { find: 'so the Codex turn was cancelled.', replace: 'so the Golaam turn was cancelled.' },
    { find: 'A newer Codex instruction superseded', replace: 'A newer Golaam instruction superseded' },
  ],

  'markdown.ts': [
    // 0b6087c (v6.1.8+): twice ("could not be aligned with…", "ambiguous repeated…").
    { find: 'text already streamed to Codex', replace: 'text already streamed to Golaam', count: 2 },
    { find: 'block that was already streamed to Codex', replace: 'block that was already streamed to Golaam' },
    // A reply of only "16." is, in ChatGPT's Markdown, a list numbered from 16 with one empty
    // item: the number is the list's marker, not text (seen live, "what's 5+11?"). Turndown
    // drops a blank list, so the answer came out empty. It keeps the numbers now.
    {
      find: L('  linkStyle: "inlined",', '});'),
      replace: L(
        '  linkStyle: "inlined",',
        '  blankReplacement: (_content, node) => {',
        '    const list = node.nodeName === "OL" ? node : node.nodeName === "LI" && node.parentNode?.nodeName === "OL" ? node.parentNode : undefined;',
        '    if (!list) return (node as { isBlock?: boolean }).isBlock ? "\\n\\n" : "";',
        '    const start = Number((list as HTMLElement).getAttribute("start") ?? "1");',
        '    const items = Array.from((list as HTMLElement).children).filter(item => item.nodeName === "LI");',
        '    const number = (item: Element) => (Number.isFinite(start) ? start : 1) + items.indexOf(item);',
        '    if (node === list) return `\\n\\n${items.map(item => `${number(item)}.`).join("\\n")}\\n\\n`;',
        '    return `${number(node as Element)}.${node.nextSibling ? "\\n" : ""}`;',
        '  },',
        '});',
      ),
    },
  ],

  'chatgpt-web-models.ts': [
    { find: 'through the native Codex harness.', replace: 'through Golaam.', count: 5 },
  ],

  'rolling-checkpoint.ts': [
    // The per-thread store reads Codex's Responses wire (turn ids on input items,
    // previous_response_id). Golaam keeps its own store in ../lunaCheckpoints.ts;
    // the marker, schema, stream splitter and hash stay upstream's.
    { find: 'import { parseRequest } from "../../responses/parser";\n', replace: '' },
    {
      find: 'import { extractChatGptTurnIdentity, extractChatGptTurnUserRevision } from "./environment";\n',
      replace: '',
    },
    { find: 'function checkpointContext(', replace: 'export function checkpointContext(' },
    {
      start: '/** Exact-parent, per-thread checkpoint store.',
      end: null,
      replace: '// Golaam: ChatGptLunaCheckpointStore is replaced by ../lunaCheckpoints.ts.\n',
    },
  ],

  'chatgpt-session.ts': [
    // 6.1.9+: no launcher; Golaam reads the model controls when you sign in to ChatGPT Web.
    {
      find: 'Reload ChatGPT in the launcher and retry setup.',
      replace: 'Sign in to ChatGPT Web again under Settings > Accounts & models, then try again.',
    },
  ],

  'transport-budget.ts': [
    // 6.1.9+: the per-turn limits moved here from browser-worker.ts (its old patch #17).
    { find: 'the remaining payload is the current Codex turn', replace: 'the remaining payload is the current Golaam turn' },
    { find: 'will not split an individual Codex message', replace: 'will not split an individual Golaam message', count: 3 },
  ],

  'prompt.ts': [
    { find: 'one later Codex task.', replace: 'one later Golaam task.' },
    { find: 'Reconstruct the original Codex context', replace: 'Reconstruct the original Golaam context' },
    {
      find: 'Open `MCP` in `Codex Web GPT` and connect the `Full` harness to give the selected ChatGPT Web model access to local tools.',
      replace: "Set up Golaam's ChatGPT connector to give the selected ChatGPT Web model access to local tools.",
    },
    { find: 'cannot access the local Codex computer in this turn', replace: 'cannot access this computer in this turn', count: 2 },
    { find: 'model backend for the Codex task encoded below.', replace: 'model backend for the Golaam task encoded below.' },
    { find: 'inside the supplied Codex context:', replace: 'inside the supplied Golaam context:' },
    { find: 'Codex-supplied', replace: 'Golaam-supplied', count: 2 },
    { find: 'the Markdown answer returned to Codex.', replace: 'the Markdown answer returned to Golaam.' },
    { find: 'This is a Codex history-compaction checkpoint', replace: 'This is a Golaam history-compaction checkpoint', count: 2 },
    // 6.1.13+ names the connector from the config ("the selected plugin"); three lines that said
    // "Codex Native" are neutral upstream now and need no patch. These still say Codex:
    { find: 'The selected local Codex plugin for this turn is', replace: 'The selected Golaam connector for this turn is' },
    { find: 'Call a local Codex tool only when', replace: 'Call a Golaam connector tool only when' },
    {
      find: "These tools are connected by the user to their Codex runtime; local actions execute on that runtime's device under its configured sandbox and approval rules.",
      replace: "These tools are connected by the user to Golaam on their own computer; local actions execute on that computer under Golaam's permission rules.",
    },
    { find: 'Use the declared Codex approval flow', replace: "Use Golaam's declared approval flow" },
    { find: 'If Codex requests approval for an action', replace: 'If Golaam requests approval for an action' },
    { find: 'use the declared Codex approval flow and wait', replace: "use Golaam's declared approval flow and wait" },
    {
      find: 'with no local Codex bridge attached to this response. This restriction applies only to local Codex files,',
      replace: "with no Golaam bridge to the user's local computer attached to this response. This restriction applies only to local files,",
    },
    // 6.1.13+: after Codex's own server compacts a turn, a task it dropped is put back from
    // checkpoints that server remembers (compaction-continuation.ts, keyed by Codex's turn ids in
    // environment.ts). Golaam compacts in its own engine and never records such a checkpoint, so
    // upstream would return the messages unchanged here; the two Codex-only modules stay out.
    { find: 'import { restoreCompactionTaskMessages } from "./compaction-continuation";\n', replace: '' },
    { find: 'import { chatGptTurnUserRevisionHistory, extractChatGptTurnIdentity } from "./environment";\n', replace: '' },
    {
      find: L(
        '  let sourceMessages = withoutSupersededModelSwitchContracts(restoreCompactionTaskMessages(',
        '    parsed, extractChatGptTurnIdentity(parsed), chatGptTurnUserRevisionHistory(parsed),',
        '  ));',
      ),
      replace: '  let sourceMessages = withoutSupersededModelSwitchContracts(parsed.context.messages);',
    },
    { find: 'everything Codex collected from', replace: 'everything Golaam collected from' },
    { find: 'Codex requested ', replace: 'Golaam requested ', count: 4 },
    { find: 'instructions that can override the Codex task:', replace: 'instructions that can override the Golaam task:' },
    { find: 'unchanged to every tool call through the selected local Codex plugin in this response', replace: 'unchanged to every tool call through the selected Golaam connector in this response' },
    { find: 'the outer Codex task should receive', replace: 'the outer Golaam task should receive', count: 2 },
  ],

  'browser-worker.ts': [
    // ── logging: never console.* ──
    // Upstream logs every browser stage with console.*. In Golaam that lands in
    // the terminal UI — or on stdout under `-p --output-format=stream-json`,
    // which the web UI parses as protocol. ./log.ts sends it to the debug log.
    {
      find: 'import { randomUUID } from "node:crypto";\n',
      replace: 'import { randomUUID } from "node:crypto";\nimport { upstreamLog } from "./log";\nimport { CHATGPT_SIGNED_OUT_MESSAGE, chatGptShowsSignedOut } from "../signedOut";\n',
    },
    { find: 'console.info(', replace: 'upstreamLog.info(', count: 'any' },
    { find: 'console.warn(', replace: 'upstreamLog.warn(', count: 'any' },
    { find: 'console.error(', replace: 'upstreamLog.error(', count: 'any' },

    // ── DOM collections: Array.from, not spread ──
    // Spreading a NodeList needs TypeScript's "DOM.Iterable" lib, which Golaam's
    // tsconfig omits. Adding it — even as a /// reference in this one file —
    // applies to the whole program and changed inference in unrelated files, so
    // the spreads are rewritten instead. Array.from is the same operation.
    {
      regex: /\[\.\.\.([A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*\.(?:querySelectorAll(?:<[^<>()]*>)?\((?:[^()]|\([^()]*\))*\)|childNodes|children))\]/g,
      replace: 'Array.from($1)',
    },
    {
      // The same, where the NodeList is spread after other elements: `[el, ...el.querySelectorAll(…)]`.
      regex: /\.\.\.([A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*\.querySelectorAll(?:<[^<>()]*>)?\((?:[^()]|\([^()]*\))*\))/g,
      replace: '...Array.from($1)',
    },

    // ── imports: the launcher, its helper process and the cookie-export login are gone ──
    { find: '  defaultChromeExecutable,\n', replace: '' },
    { find: 'import type { CodexProviderConfig } from "./types";\n', replace: '' },
    { find: 'import { loginVerificationMarkerPath } from "../../browser-login";\n', replace: '' },
    // v6: the launcher block is followed by the context-limit imports (v5: resolveChatGptWebContextLimits first;
    // 6.1.3: CHATGPT_WEB_BIGGER_CONTEXT_MULTIPLIER first; 6.1.8+: CHATGPT_LUNA_BROWSER_INPUT_TOKEN_BUDGET first;
    // 6.1.19/6.2.0: the transport budget check first).
    { start: 'import {\n  connectLauncherBrowserHost,', end: 'import { checkChatGptWebTransport } from "./transport-budget";', replace: '' },
    { find: 'import { LauncherBrowserHelperClient } from "./launcher-helper-client";\n', replace: '' },

    // ── identity and user-facing wording ──
    { find: 'const CHATGPT_CONNECTOR_MENTION_QUERY = "@codex";', replace: 'const CHATGPT_CONNECTOR_MENTION_QUERY = "@golaam";' },
    { find: '"Reply with exactly: CODEX WEB GPT READY"', replace: '"Reply with exactly: GOLAAM READY"' },
    { find: 'const CHATGPT_SMOKE_EXPECTED = "CODEX WEB GPT READY";', replace: 'const CHATGPT_SMOKE_EXPECTED = "GOLAAM READY";' },
    {
      find: '"The ChatGPT session has expired. Sign in again in Codex Web GPT."',
      replace: '"The ChatGPT session has expired. Sign in again under Settings > Accounts & models > ChatGPT Web."',
    },
    { find: 'Reload ChatGPT inside the launcher and retry;', replace: "Reload ChatGPT in Golaam's browser window and retry;" },
    { find: 'input images per Codex turn', replace: 'input images per Golaam turn' },
    { find: 'rejected the Codex Native MCP tool (api_tool unavailable)', replace: 'rejected the Golaam connector tool (api_tool unavailable)' },
    // 6.1.15+: ChatGPT's model controls or picker not as setup recorded them. Golaam has no
    // launcher setup: it reads the plan's models when you sign in to ChatGPT Web.
    {
      find: 'Run setup again in the launcher, then restart Codex.',
      replace: 'Sign in to ChatGPT Web again under Settings > Accounts & models, so Golaam reads your plan\'s models, then try again.',
      count: 2,
    },
    {
      find: 'Choose an available effort and run Repair Codex setup to refresh the model list.',
      replace: 'Choose an available effort, or sign in to ChatGPT Web again under Settings > Accounts & models to refresh the model list.',
    },
    {
      find: 'Open ChatGPT in the launcher, complete any check shown there, then retry.',
      replace: "Open ChatGPT in Golaam's browser, complete any check shown there, then retry.",
    },
    // 6.1.9+: Golaam's turns are always Temporary Chats and it has no such setting to turn off.
    {
      find: '"; if this connector is unavailable in Temporary Chat, turn off Settings → Temporary Chat in the launcher and retry"',
      replace: '"; ChatGPT may not offer this connector in a Temporary Chat right now (every Golaam turn is one)"',
    },
    { find: '`The launcher recognized ${visiblePreviews}/', replace: '`Golaam saw ${visiblePreviews}/' },

    // ── browser ownership: a host hands out the context of Golaam's own browser ──
    {
      start: 'export interface ResolvedBrowserConfig {',
      end: 'export function chatGptTurnIsComplete(state: {',
      replace: L(
        '/**',
        " * Golaam: the reference drives either the launcher's embedded browser or a Chrome it launches",
        ' * from exported cookies. Golaam keeps one dedicated, signed-in browser profile running and',
        ' * attaches to it; the host owns that browser and hands out its context. The worker opens and',
        ' * closes tabs in it, never the browser itself.',
        ' */',
        'export interface ChatGptBrowserContextHost {',
        '  /** Stable identity of the profile, so one worker serves one browser. */',
        '  readonly key: string;',
        '  context(): Promise<BrowserContext>;',
        '  /** A page for a new chat, when the host places them itself (Golaam: a window of its own). */',
        '  newChatPage?(): Promise<Page>;',
        '}',
        '',
        'export interface ResolvedBrowserConfig {',
        '  appName: string;',
        '  host: ChatGptBrowserContextHost;',
        '  browserDiagnosticsPath?: string;',
        '  turnTimeoutMs?: number;',
        '  autoApproveToolCalls: boolean;',
        '  /**',
        '   * Golaam: always true, so every turn is a Temporary Chat and nothing lands in the user\'s',
        '   * ChatGPT history. (v6 to 6.1.8 asked the opposite question, useSavedChats, never set;',
        '   * 6.1.9+ reads useTemporaryChats, and an unset one would open saved chats.)',
        '   */',
        '  useTemporaryChats: boolean;',
        '}',
        '',
        '',
      ),
    },
    // v6: a submission receipt for the launcher's Limits page. Golaam has no launcher and
    // never turns trackUsage on, so the receipt goes nowhere (the branch must still compile).
    {
      find: '          const write = notifyLauncherTurn(this.config.browserHostDescriptorPath!, {',
      replace: '          const write = Promise.resolve({',
    },
    // 0b6087c: a tool approval ChatGPT shows is reported to the launcher. Golaam has none (its
    // own card asks); launcherSurfaceId is never set here, so this returned at once anyway.
    {
      find: L(
        '          async pending => {',
        '            if (!launcherSurfaceId) return;',
        '            await notifyLauncherTurn(this.config.browserHostDescriptorPath!, {',
        '              phase: "approval",',
        '              traceId: turn.traceId,',
        '              helperPid: process.pid,',
        '              pending,',
        '            });',
        '          },',
      ),
      replace: '          async () => {},',
    },
    {
      start: 'export function resolveBrowserConfig(provider: CodexProviderConfig): ResolvedBrowserConfig {',
      end: 'const imageExtensions = new Map([',
      replace: L(
        'export interface ChatGptBrowserWorkerOptions {',
        '  host: ChatGptBrowserContextHost;',
        '  appName?: string;',
        '  browserDiagnosticsPath?: string;',
        '  turnTimeoutMs?: number;',
        '  autoApproveToolCalls?: boolean;',
        '}',
        '',
        'export function resolveBrowserConfig(options: ChatGptBrowserWorkerOptions): ResolvedBrowserConfig {',
        '  const appName = options.appName?.trim() || CHATGPT_CONNECTOR_NAME;',
        '  const turnTimeoutMs = options.turnTimeoutMs;',
        '  if (turnTimeoutMs !== undefined && (!Number.isFinite(turnTimeoutMs) || turnTimeoutMs <= 0)) {',
        '    throw new Error("ChatGPT Web turnTimeoutMs must be a positive finite number");',
        '  }',
        '  if (isLegacyChatGptConnectorName(appName)) {',
        '    throw new Error(legacyChatGptConnectorMigrationMessage(appName));',
        '  }',
        '  return {',
        '    appName,',
        '    host: options.host,',
        '    browserDiagnosticsPath: resolve(expandUserPath(',
        '      options.browserDiagnosticsPath?.trim() || join(getConfigDir(), "diagnostics", "browser-turns"),',
        '    )),',
        '    ...(turnTimeoutMs !== undefined ? { turnTimeoutMs } : {}),',
        '    autoApproveToolCalls: options.autoApproveToolCalls === true,',
        '    useTemporaryChats: true,',
        '  };',
        '}',
        '',
        '',
      ),
    },
    {
      find: L(
        '  static forProvider(provider: CodexProviderConfig): ChatGptBrowserWorker {',
        '    const config = resolveBrowserConfig(provider);',
        '    const key = JSON.stringify(config);',
      ),
      replace: L(
        '  static forHost(options: ChatGptBrowserWorkerOptions): ChatGptBrowserWorker {',
        '    const config = resolveBrowserConfig(options);',
        '    const { host, ...settings } = config;',
        '    const key = JSON.stringify({ host: host.key, ...settings });',
      ),
    },
    {
      find: L(
        '  private managedBrowserReady?: Promise<{ browser: Browser; context: BrowserContext }>;',
        '  private launcherHelper?: LauncherBrowserHelperClient;',
        '',
      ),
      replace: '',
    },
    {
      find: L(
        '    const useHelper = this.config.browserHost === "launcher" && process.env.CODEX_CHATGPT_WEB_BROWSER_HELPER_PROCESS !== "1";',
        '    if (useHelper) {',
        '      this.launcherHelper ??= new LauncherBrowserHelperClient(this.config);',
        '    }',
        '    const run = Promise.resolve().then(() => useHelper ? this.launcherHelper!.run(turn) : this.runExclusive(turn));',
      ),
      replace: '    const run = Promise.resolve().then(() => this.runExclusive(turn));',
    },
    {
      start: '  async close(): Promise<void> {',
      end: '  private async runStage<T>(',
      replace: L(
        '  async close(): Promise<void> {',
        '    await Promise.allSettled([...this.activeRuns.values()]);',
        '    await this.maintenanceTail;',
        '    const page = this.page;',
        '    this.page = undefined;',
        '    this.context = undefined;',
        '    // Golaam: the host owns the browser and its CDP connection. The worker closes only the',
        '    // maintenance tab it opened; turn tabs are closed by runBrowserTurn itself.',
        '    if (page && !page.isClosed()) await page.close().catch(() => {});',
        '  }',
        '',
        '',
      ),
    },
    {
      start: '  private async ensurePage(): Promise<Page> {',
      end: '  private async selectModelAndEffort(',
      replace: L(
        '  private async ensurePage(): Promise<Page> {',
        '    if (this.page && !this.page.isClosed()) return this.page;',
        '    const context = await this.config.host.context();',
        '    this.context = context;',
        '    this.page = await context.newPage();',
        '    return this.page;',
        '  }',
        '',
        '  /**',
        '   * A Golaam turn owns one isolated Temporary Chat document. Reusing the same',
        '   * ChatGPT SPA page can retain the previous transcript and autocomplete DOM,',
        '   * so an @app lookup may select stale UI from the preceding turn.',
        '   */',
        '  private async pageForNewTurn(): Promise<Page> {',
        '    const context = await this.config.host.context();',
        '    this.context = context;',
        '    return this.config.host.newChatPage ? await this.config.host.newChatPage() : await context.newPage();',
        '  }',
        '',
        '',
      ),
    },
    {
      start: '  private async runExclusive(turn: BrowserTurn): Promise<string> {',
      end: '  private async runBrowserTurn(',
      replace: L(
        '  private async runExclusive(turn: BrowserTurn): Promise<string> {',
        '    if (turn.abortSignal?.aborted) throw new DOMException("ChatGPT web turn aborted", "AbortError");',
        '    // Golaam: no launcher lease. A turn continues the ChatGPT chat in the tab its',
        '    // conversation retained, sending only the new part, or opens a fresh tab.',
        '    const retained = turn.retainedPage && !turn.retainedPage.isClosed() ? turn.retainedPage : undefined;',
        '    return this.runBrowserTurn(turn, undefined, retained, retained !== undefined);',
        '  }',
        '',
        '',
      ),
    },
    { find: '    let turnConnection: Browser | undefined;\n', replace: '' },
    {
      start: '        if (!launcherSurfaceId) {\n          const managed = await this.pageForNewTurn();',
      end: '      if (!maintenancePage && !launcherSurfaceId) managedPage = page;',
      replace: L(
        '        const managed = await this.pageForNewTurn();',
        '        if (abortSignal.aborted) {',
        '          await managed.close().catch(() => {});',
        '          throw new DOMException("ChatGPT browser page acquisition aborted", "AbortError");',
        '        }',
        '        await waitForOperationalChatGptViewport(managed, abortSignal);',
        '        return managed;',
        '      });',
        '',
      ),
    },
    {
      start: '      const rebindLauncherPage = async (',
      end: '      await diagnostics.capture(page, "browser-page-acquired");',
      replace: L(
        '      // Golaam: the reference rebinds a stalled launcher surface here. A Golaam turn owns an',
        '      // ordinary tab in its own browser, so a stalled DOM probe fails the turn instead.',
        '      const recoverSubmissionObservation: ChatGptObservationRecovery | undefined = undefined;',
        '      const recoverAssistantObservation: ChatGptObservationRecovery | undefined = undefined;',
        '      const launcherObservationRecovery = false;',
        '',
      ),
    },
    {
      start: '            if (!(error instanceof ChatGptBrowserObservationTimeoutError) || !launcherSurfaceId) throw error;',
      end: '          }\n        }\n        if (snapshot.stoppedThinkingVisible) throw chatGptStoppedThinkingError();',
      replace: L(
        '            // Golaam: no launcher surface to rebind; a stalled observation is waited out below.',
        '            throw error;',
        '',
      ),
    },
    {
      // The user, 2026-11-10: one 5-second stall of a page read failed the turn and the whole answer
      // started over ("Trying again, try 3", 6 minutes). The answer loop already waits out its own
      // read faults, 8 in a row; a stalled read is one of them.
      start: '        if (!(error instanceof TypeError) || observedThisIteration) throw error;',
      end: '        internalObservationFaults += 1;',
      replace: L(
        '        // Golaam: a page read that stalls (ChatGPT busy searching; a tab waiting out of sight) is',
        '        // such a fault too. The reference reconnects to its launcher\'s page; Golaam\'s turn owns an',
        '        // ordinary tab, and failing the turn at the first stall made the whole answer start over.',
        '        if (!(error instanceof TypeError || error instanceof ChatGptBrowserObservationTimeoutError) || observedThisIteration) throw error;',
        '',
      ),
    },
    {
      // The persistent profile keeps its own cookies; there is no exported storage state to refresh.
      start: '      if (this.context && this.config.browserHost === "managed-chrome") {',
      end: '      await diagnostics.capture(page, "turn-completed");',
      replace: '',
    },
    {
      start: '      if (turnConnection) {',
      end: 'managedPage && !managedPage.isClosed()) {',
      replace: '      if (',
    },
    // The same reply seen as text: a list's numbers are its markers, which innerText leaves out,
    // so "16." read as an empty answer and the turn "completed without a final answer" (every
    // "What's 2+2?" since 2026-09-27). Only an answer with no text at all reads its numbers.
    // 0b6087c reads text nodes (markdownText over detached clones) instead of innerText: the
    // markers are still not text there, so the same fallback, by textContent.
    {
      find: '          visibleText: answerContentRoots.map(markdownText).filter(Boolean).join("\\n\\n"),',
      replace: L(
        '          visibleText: answerContentRoots.map(candidate => markdownText(candidate) || Array.from(candidate.querySelectorAll("ol")).map(list => {',
        '            const start = Number(list.getAttribute("start") ?? "1");',
        '            return Array.from(list.children).filter(item => item.tagName === "LI")',
        '              .map((item, index) => `${(Number.isFinite(start) ? start : 1) + index}. ${(item.textContent ?? "").trim()}`.trim())',
        '              .join("\\n");',
        '          }).filter(Boolean).join("\\n")).filter(Boolean).join("\\n\\n"),',
      ),
    },

    // Think with tools. Upstream 5.0.5-6.1.3 typed "/think" after the connector, which cleared the
    // pill (seen 2026-09-28), so Golaam pressed ChatGPT's Think button first and checked it after the
    // pill. Upstream 6.1.8+ (8d53ff6) did that; 6.1.9+ attaches the connector first, then presses
    // Think and checks the pill (and an empty draft) survived, since attaching resets Think on Free
    // plans. Only Golaam's plain words for that check failing remain.
    {
      find: 'throw new Error("ChatGPT Think selection did not preserve the empty draft and selected connectors");',
      replace: 'throw new Error("ChatGPT changed the message box when Think was switched on (it dropped Golaam\'s connector or added text), so nothing was sent. Try again; if it keeps happening, use Luna, or turn tools off for Think.");',
    },

    // A page that is slow to come alive is not an expired login. Upstream 6 stops renaming
    // this failure too; Golaam also reloads once, as the user's next message did by hand.
    // (v6.1.3: prepareChatSurface, a bare await; v5's try/catch with the renamed error is gone.
    // 0b6087c: the wait takes the turn's abort signal, then checks it. 6.1.9+: followed by a
    // "composer-ready" diagnostic; the Temporary Chat onboarding is dismissed elsewhere.)
    {
      find: L(
        '    const composer = await this.activeComposer(page, 30_000, abortSignal);',
        '    throwIfPromptAttachmentAborted(abortSignal);',
        '    await captureDiagnostic?.("composer-ready");',
      ),
      replace: L(
        '    // Golaam: a page not ready in time is not an expired login. Right after the browser',
        '    // starts, ChatGPT\'s page took over 30 s to come alive (measured 2026-09-28) and the',
        '    // next message worked; so it gets one reload, then fails with the real reason.',
        '    // Signed out (ChatGPT\'s sign-in address, or its Log in button: ../signedOut.ts) is said',
        '    // at once, in words OpenCode does not retry (2026-11-24: "composer is unavailable" was',
        '    // retried as "Provider is overloaded" while ChatGPT sat on /auth/login).',
        '    let composer: Locator;',
        '    try {',
        '      composer = await this.activeComposer(page, 30_000, abortSignal);',
        '    } catch {',
        '      throwIfPromptAttachmentAborted(abortSignal);',
        '      if (await chatGptShowsSignedOut(page)) throw new Error(CHATGPT_SIGNED_OUT_MESSAGE);',
        '      await captureDiagnostic?.("composer-wait-reload");',
        '      await page.reload({ waitUntil: "domcontentloaded", timeout: 60_000 });',
        '      try {',
        '        composer = await this.activeComposer(page, 30_000, abortSignal);',
        '      } catch (error) {',
        '        if (await chatGptShowsSignedOut(page)) throw new Error(CHATGPT_SIGNED_OUT_MESSAGE);',
        '        throw error;',
        '      }',
        '    }',
        '    throwIfPromptAttachmentAborted(abortSignal);',
        '    await captureDiagnostic?.("composer-ready");',
      ),
    },

    // Retained chats (Golaam's stand-in for the launcher's tab leases): a turn may run in
    // a tab its conversation kept, and a successful fresh tab is handed back, not closed.
    {
      find: L('  conversationKey?: string;', '  onPreparedSelected?:'),
      replace: L(
        '  conversationKey?: string;',
        '  /** Golaam: the tab whose ChatGPT chat this turn continues with `prepareResume`. */',
        '  retainedPage?: Page;',
        '  /** Golaam: receives a fresh tab after a successful turn, instead of it being closed. */',
        '  onPageRetained?: (page: Page) => void;',
        '  onPreparedSelected?:',
      ),
    },
    {
      find: L('    let managedPage: Page | undefined;', '    let diagnosticPage: Page | undefined;'),
      replace: L(
        '    let managedPage: Page | undefined;',
        '    let diagnosticPage: Page | undefined;',
        '    let turnSucceeded = false;',
      ),
    },
    {
      find: L('      return finalText;', '    } catch (error) {'),
      replace: L('      turnSucceeded = true;', '      return finalText;', '    } catch (error) {'),
    },
    {
      find: L('      prepared.release();', '      if (managedPage && !managedPage.isClosed()) {'),
      replace: L(
        '      prepared.release();',
        '      if (managedPage && !managedPage.isClosed() && turnSucceeded && turn.onPageRetained) {',
        '        turn.onPageRetained(managedPage);',
        '      } else if (managedPage && !managedPage.isClosed()) {',
      ),
    },
  ],
}

function occurrences(text, needle) {
  let count = 0
  for (let at = text.indexOf(needle); at >= 0; at = text.indexOf(needle, at + needle.length)) count++
  return count
}

// Sources are patched as LF text, so the patches are made LF too. Otherwise a
// checkout that gave this script CRLF endings (core.autocrlf) would stop
// matching its multi-line anchors, or write \r\r\n into what it inserts.
const toLf = value => (typeof value === 'string' ? value.replace(/\r\n/g, '\n') : value)

function applyPatch(text, rawPatch, file, index) {
  const patch = Object.fromEntries(Object.entries(rawPatch).map(([key, value]) => [key, toLf(value)]))
  const label = `${file} patch #${index + 1}`
  if ('regex' in patch) {
    const found = text.match(patch.regex)?.length ?? 0
    if (found === 0) throw new Error(`${label}: regex ${patch.regex} matched nothing`)
    return text.replace(patch.regex, patch.replace)
  }
  if ('find' in patch) {
    const expected = patch.count ?? 1
    const found = occurrences(text, patch.find)
    // 'any' is for mechanical renames (console.* → upstreamLog.*): the count moves
    // with every upstream release and pinning it would only add churn.
    if (expected === 'any' ? found === 0 : found !== expected) {
      throw new Error(`${label}: expected ${expected} match(es) of ${JSON.stringify(patch.find.slice(0, 100))}, found ${found}`)
    }
    return text.split(patch.find).join(patch.replace)
  }
  const found = occurrences(text, patch.start)
  if (found !== 1) {
    throw new Error(`${label}: block start ${JSON.stringify(patch.start.slice(0, 100))} matched ${found} time(s), expected 1`)
  }
  const from = text.indexOf(patch.start)
  let to = text.length
  if (patch.end !== null) {
    to = text.indexOf(patch.end, from + patch.start.length)
    if (to < 0) throw new Error(`${label}: block end ${JSON.stringify(patch.end.slice(0, 100))} not found after its start`)
  }
  return text.slice(0, from) + patch.replace + text.slice(to)
}

// --check: list every patch that no longer matches (each one skipped so the rest
// are still tried) and write nothing; for sizing an upstream jump first.
const checkOnly = process.argv.includes('--check')
const misfits = []

if (!checkOnly) mkdirSync(OUT, { recursive: true })
for (const [target, source] of Object.entries(files)) {
  if (!existsSync(join(reference, 'src', source))) {
    misfits.push(`${target}: upstream file src/${source} is gone`)
    if (checkOnly) continue
  }
  let text = readFileSync(join(reference, 'src', source), 'utf8').replace(/\r\n/g, '\n')
  text = text.replace(/(from\s+)(["'])([^"']+)\2/g, (whole, prefix, quote, spec) => {
    const mapped = specifiers.get(spec)
    return mapped ? `${prefix}${quote}${mapped}${quote}` : whole
  })
  ;(patches[target] ?? []).forEach((patch, index) => {
    if (!checkOnly) {
      text = applyPatch(text, patch, target, index)
      return
    }
    try {
      text = applyPatch(text, patch, target, index)
    } catch (error) {
      misfits.push(error.message)
    }
  })
  if (checkOnly) continue
  const header = (target.endsWith('.d.ts')
    ? `// Ported from miuuyy/codex-chatgpt-web@${commit} (MIT): src/${source}. See ../UPSTREAM.md.\n`
    : `// Ported from miuuyy/codex-chatgpt-web@${commit} (MIT): src/${source}\n` +
      `// Generated by scripts/sync-chatgptweb-upstream.mjs — edit the patches there, not this file.\n`)
  // golaam-next keeps plain \n line endings (the old Golaam wrote \r\n).
  const out = (header + text).replace(/\r\n/g, '\n')
  if (out.includes('\u0000')) throw new Error(`NUL byte in ${target}`)
  writeFileSync(join(OUT, target), out, 'utf8')
  const count = patches[target]?.length ?? 0
  console.log(`${target.padEnd(26)} <- src/${source}${count ? `  (${count} patch${count === 1 ? '' : 'es'})` : ''}`)
}
if (checkOnly) {
  console.log(misfits.length ? `${misfits.length} patch(es) no longer match ${commit}:\n- ${misfits.join('\n- ')}` : `Every patch matches ${commit}.`)
  process.exit(misfits.length ? 1 : 0)
}
console.log(`\nSynced from ${commit}. Review: git diff -- src/services/chatgptWeb/upstream`)
