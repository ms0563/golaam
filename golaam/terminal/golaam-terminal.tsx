/** @jsxImportSource @opentui/solid */
// ─────────────────────────────────────────────────────────────────────────────
// The Golaam terminal's own look (board "the Golaam terminal"): a plugin for
// OpenCode's terminal, loaded by golaam/terminal/tui.json.
// ─────────────────────────────────────────────────────────────────────────────
// It fills the terminal's slots with Golaam's: the opening (board "the Golaam
// terminal look", 1I: the name গোলাম big in gold blocks, the line under it,
// and how to start or carry on; drawn by opening.ts), the status bar along the
// bottom of every screen (status.ts), the prompt's lines and the mode line under
// it (with OPENCODE_PROMPT_STYLE=lines; modes.ts), the working line above it while
// a reply runs (working.ts) and Golaam's side-panel footer in place of
// OpenCode's footers (which tui.json switches off). Colours
// come from the theme (golaam.json: primary is the old antique gold). It uses
// only the plugin api and the UI library the terminal hands every plugin,
// nothing of the terminal's insides, so OpenCode's own updates leave it alone.
//
// The launcher (golaam/open-terminal.ps1) tells it Golaam's version, where the
// page is and the page's access token (for the plan's usage): GOLAAM_VERSION,
// GOLAAM_WEB_URL, GOLAAM_PAGE_TOKEN.
// ─────────────────────────────────────────────────────────────────────────────

import type { TuiPlugin, TuiPluginApi, TuiPluginModule, TuiPromptRef } from "@opencode-ai/plugin/tui"
import { useTerminalDimensions } from "@opentui/solid"
import { createEffect, createMemo, createRoot, createSignal, For, on, onCleanup, onMount, Show } from "solid-js"
import fs from "node:fs"
import os from "node:os"
import { clip, drawName, MEMORY_LINE, pickArt, plainTitle, tagline, type Rgb } from "./opening"
import { contextOf, fitParts, modelText, planText, SEPARATOR, shortUrl, updateText, whereText, type ContextState, type Reach, type Usage } from "./status"
import { contextQuery, dotRows, FOOTNOTE, legendRows, NOTICE_ONCE, type ContextAnswer } from "./context-door"
import { contextHeader, noticeLines } from "../web-ui/public/sections/context.mjs"
import { hintLine, historyQuery, matchSpan, rowParts, type SentAnswer } from "./history-door"
import { BTW_FOOT, btwBody, btwLines, type BtwState } from "./btw-door"
import { numberParts, pairRows, statsQuery, stripRows, type Period, type StatsAnswer } from "./stats-door"
import { awayText, awayWatch, welcomeLines } from "../web-ui/public/sections/welcome.mjs"
import { chatOptions, tagBody, tagOptions, type TagCount, type TaggedChat } from "./tag-door"
import { tagNotice } from "../web-ui/public/sections/history.mjs"
import { isMode, LOOK, modeAgent, nextMode, type Mode } from "./modes"
import { firstRunChoices } from "./defaults"
import { skinModeColour } from "./skins"
import { holdPresence, openInBrowser, openOnPage, pageApi, pageText, pageUpload, pageUrl, workspaceFor, type Workspace } from "./page"
import { deleteQuestion, depthOptions, kindOptions, lookOptions, makeOptions, narrowOptions, outlineNote, ownTokens, saveKindOptions, updatesOptions, researchHint, researchOptions, startPath, styleOptions, type Kind, type ResearchJob, type ResearchRow } from "./research-door"
import { addFallbackOptions, fallbackOptions, moveFallback, sendOptions, settingsOptions, type Fallback, type FallbackRow, type MailState, type SettingsRow, type SpendState, type Telegram } from "./settings-door"
import { spendLabel, spendNotice } from "../web-ui/public/sections/spend.mjs"
import { HINT_AFTER_MS, nextHint } from "../web-ui/public/sections/hints.mjs"
import { fileRows, filesQuery, filesTitle, openBody, type ChatFile } from "./files-door"
import { applicationsOptions, applicationsTitle, checklistRows, checklistWords, commandOf, understoodOptions, youFieldOptions, type CardAct, type ChecklistItem, type JobFacts, type Row, type TrackRow, type You } from "./applications-door"
// @ts-ignore the page's module is plain JavaScript for the browser
import { ASK_EXAMPLES } from "../web-ui/public/sections/understand.mjs"
// @ts-ignore the page's module is plain JavaScript for the browser
import { roadSummary } from "../web-ui/public/sections/roads.mjs"
// @ts-ignore the page's module is plain JavaScript for the browser
import { foundSummary } from "../web-ui/public/sections/found.mjs"
import { FILES_EMPTY } from "../web-ui/public/sections/chat-files.mjs"
import { pieceRows, statusLineQuery, togglePiece, type StatusPart, type StatusSettings } from "./status-line-door"
import { statusLineText } from "../web-ui/public/sections/status-line.mjs"
import { parseSources, reportLines } from "../web-ui/public/sections/report.mjs"
import { kindRows, ruleRows, rulesTitle, type OwnRule } from "./permissions-door"
import { colorBody, colorOf, colorRows } from "./color-door"
import { GOLAAM_KEYS, golaamKey, keyFromEvent, keyRows, readKeys, setKey, type KeyEntry } from "./keybindings-door"
import { CommandMap, Descriptions } from "../../packages/tui/src/config/keybind.ts"
import { formatCommandBindings } from "@opencode-ai/plugin/tui"
import { openOnComputer } from "../web-ui/routes/open-on-computer.mjs"
import type { Renderable, ScrollBoxRenderable } from "@opentui/core"
import { FIRST_SETUP_ON, SAVING_KEY_WORDS, SETUP_LEAD, SETUP_PLACEHOLDER, SETUP_TITLE, aboutLines, accountsGroupRows, checkWords, freeOptions, freeWay, groupOptions, localLines, payOptions, type SetupGroup, type SetupWay } from "./first-setup-door"
import { accountAction, accountsLead, accountsOptions, addOptions, answerKeyLine, CLAUDE_CODE_PLACEHOLDER, claudeSignInText, type ClaudeSignInState, codeText, keyPrompts, poolOptions, removeKeyQuestion, removePoolKeyQuestion, type Account, type AccountsRow, type CatalogEntry, type KeyRow, type Option, type PoolKey, type PoolRow } from "./accounts-door"
// @ts-ignore the page's own words for a time (plain JavaScript for the browser)
import { prettyModelId, shortWhen } from "../web-ui/public/sections/scheduled.mjs"
// @ts-ignore the page's own words for a sign-in's end (plain JavaScript for the browser)
import { webSignInText } from "../web-ui/public/sections/connections.mjs"
import { changeResult, memoryChange, memoryOptions, type MemoryList, type MemoryRow } from "./memory-door"
import { cardChoices, cardNotes, oneCardPerChat, type CardRow, type FallbackCardInfo } from "./fallback-card"
import { activityOptions, answerBody, itemDetail, openClosable, openDetail, lastLook, liveDetail, liveKeys, outlineOptions, outlineWaiting, sectionActions, trailOptions, type ActivityRow, type Answer, type LastLook, type Item, type OutlineView, type Today } from "./activity-door"
// @ts-ignore the page's own list of sites to skip (web-ui/public/sections/research-live.mjs)
import { editOutline, forgetOutline, outlineDraft, steerSites } from "../web-ui/public/sections/research-live.mjs"
// @ts-ignore the page's own words for a saved document (board "Save as PDF, Word or Markdown")
import { digSections, MAKING, savedLine } from "../web-ui/public/sections/report-reader.mjs"
// @ts-ignore the page's own short form of a path
import { shortPath as shortHomePath } from "../web-ui/public/sections/workspace.mjs"
import path from "node:path"
import { activity, estimateTokens, orbFrame, pickWord, shimmer, STALLED_AFTER_MS, tail, type Part as WorkingPart } from "./working"
import { OFF_WORDS, isOffRecord, lastToCarryOn, newWindowId } from "./off-record-door"

const version = process.env.GOLAAM_VERSION || ""

/** "C:\Users\me\Golaam" -> "~\Golaam", as the old terminal showed folders. */
function homeShort(dir: string) {
  const home = os.homedir()
  return dir && dir.toLowerCase().startsWith(home.toLowerCase()) ? "~" + dir.slice(home.length) : dir
}

const rgb = (c: { toInts(): number[] }): Rgb => c.toInts().slice(0, 3) as unknown as Rgb

function Opening(props: { api: TuiPluginApi }) {
  const theme = () => props.api.theme.current
  const size = useTerminalDimensions()
  const rows = createMemo(() => {
    const art = pickArt(size().width)
    return art && drawName(art, rgb(theme().primary), rgb(theme().background))
  })
  // The last chat, to carry on (the chat list opens on it).
  const [last, setLast] = createSignal("")
  onMount(() => {
    props.api.client.session
      // Never a chat off the record (off-record-door.ts).
      .list({ roots: true, limit: 10 })
      .then((r) => setLast(plainTitle(lastToCarryOn(r.data as { title?: string; metadata?: Record<string, unknown> }[] | undefined)?.title)))
      .catch(() => {})
  })
  // Its key as the user has it (ctrl+x l unless changed), as the terminal's own tips show keys.
  const listKey = createMemo(() =>
    props.api.keys.formatSequence(
      props.api.keymap.getCommandBindings({ visibility: "registered", commands: ["session.list"] }).get("session.list")?.[0]
        ?.sequence,
    ),
  )
  const key = (text: string) => <span style={{ fg: theme().text, bg: theme().backgroundElement }}> {text} </span>
  return (
    <box flexDirection="column" alignItems="center" flexShrink={0}>
      <Show
        when={rows()}
        fallback={
          <text fg={theme().primary}>
            <b>গোলাম</b>
          </text>
        }
      >
        <For each={rows()}>
          {(line) => (
            <text>
              <For each={line}>{(run) => <span style={{ fg: run.fg, bg: run.bg }}>{run.text}</span>}</For>
            </text>
          )}
        </For>
      </Show>
      <box height={1} />
      <text fg={theme().textMuted}>
        <span style={{ fg: theme().primary }}>●</span> {tagline(size().width - 4)}
      </text>
      <box height={1} />
      <text fg={theme().textMuted}>
        {key("enter")} a new chat
        <Show when={last() && listKey()}>
          {"    "}
          {key(listKey())} carry on “{clip(last(), Math.max(12, size().width - 50))}”
        </Show>
      </text>
      <text fg={theme().textMuted}>{clip(MEMORY_LINE, Math.max(12, size().width - 4))}</text>
    </box>
  )
}

function StatusBar(props: { api: TuiPluginApi }) {
  const theme = () => props.api.theme.current
  const size = useTerminalDimensions()
  const model = createMemo(() => props.api.state.model)
  const sessionID = createMemo(() => {
    const route = props.api.route.current
    return route.name === "session" ? (route.params?.sessionID as string | undefined) : undefined
  })
  // How close the chat is to its tidy-up (100% = the tidy-up), amber from 70%, red from 90% (board "Batch 1", A).
  const state = createMemo(() => {
    const id = sessionID()
    return id ? contextOf(props.api.state.session.messages(id), props.api.state.provider) : undefined
  })
  const context = createMemo(() => `context ${state()?.percent ?? 0}%`)
  // A chat off the record says so, after the context (board "Off the record" v3).
  const offRecord = createMemo(() => (offRecordHere(props.api) ? OFF_WORDS.status : undefined))
  // This chat's colour (/color, board "Batch 3", A): the dot before "Golaam"; the prompt lines keep the mode's.
  const dot = createMemo(() => {
    const id = sessionID()
    return (id && colorOf(props.api.state.session.get(id)?.metadata as Record<string, unknown> | undefined)) || undefined
  })
  // What the providers you pay for cost, once one has spent (board "Batch 2", C).
  const spent = createMemo(() => (spendLabel(spendState()?.spend) as string | null) ?? undefined)
  // Your own part, last (board "Batch 3", B): read for this chat's folder; the time turns over here.
  const [clockNow, setClockNow] = createSignal(Date.now())
  const clockTimer = setInterval(() => setClockNow(Date.now()), 5_000)
  onCleanup(() => clearInterval(clockTimer))
  createEffect(on(sessionID, () => readStatusLine(props.api)))
  const own = createMemo(() => (statusLineText(statusLine()?.parts, clockNow()) as string) || undefined)
  const contextColour = () => (state()?.level === "hot" ? theme().error : state()?.level === "warm" ? theme().warning : theme().textMuted)
  // The plan's usage, from the page: when the provider changes, every minute, and fresh after each answer.
  const [usage, setUsage] = createSignal<Usage>()
  const read = (fresh: boolean) => {
    const provider = model()?.providerID
    if (!pageUrl || !provider) return
    pageApi<Usage>("GET", `/api/usage?provider=${encodeURIComponent(provider)}${fresh ? "&fresh=1" : ""}`)
      .then((u) => {
        if (provider === model()?.providerID) setUsage(u)
      })
      .catch(() => {})
  }
  createEffect(
    on(
      () => model()?.providerID,
      () => {
        setUsage(undefined)
        read(false)
      },
    ),
  )
  const timer = setInterval(() => read(false), 60_000)
  onCleanup(() => clearInterval(timer))
  // Where Golaam works (board "Where Golaam is working" v2): asked for the model, again when the page says (30 s, 10 s
  // while a knock fails), at once on another model. Unanswered: the word it had.
  const [reach, setReach] = createSignal<Reach>()
  let reachTimer: ReturnType<typeof setTimeout> | undefined
  const readReach = () => {
    clearTimeout(reachTimer)
    const m = model()
    if (!pageUrl || !m?.providerID) return
    const query = new URLSearchParams({ provider: m.providerID, model: m.modelID ?? "" })
    pageApi<Reach & { ok?: boolean }>("GET", `/api/connections/reach?${query}`)
      .then((r) => {
        if (r?.ok && m.providerID === model()?.providerID) setReach({ where: r.where, internet: r.internet })
        reachTimer = setTimeout(readReach, Math.max(5_000, Number(r?.retryMs) || 30_000))
      })
      .catch(() => {
        reachTimer = setTimeout(readReach, 30_000)
      })
  }
  createEffect(
    on(
      () => `${model()?.providerID ?? ""}/${model()?.modelID ?? ""}`,
      () => {
        setReach(undefined)
        readReach()
      },
    ),
  )
  onCleanup(() => clearTimeout(reachTimer))
  const where = createMemo(() => whereText(reach()))
  // A newer Golaam (routes/update.mjs): asked a little after start, then every hour; the page asks GitHub.
  const [update, setUpdate] = createSignal<{ available?: boolean }>()
  const readUpdate = () => {
    if (!pageUrl) return
    pageApi<{ ok?: boolean; available?: boolean }>("GET", "/api/update")
      .then((r) => setUpdate(r?.ok ? { available: Boolean(r.available) } : undefined))
      .catch(() => {})
  }
  const updateFirst = setTimeout(readUpdate, 3_000)
  const updateTimer = setInterval(readUpdate, 60 * 60_000)
  onCleanup(() => {
    clearTimeout(updateFirst)
    clearInterval(updateTimer)
  })
  const newer = createMemo(() => updateText(update()))
  onCleanup(props.api.event.on("session.idle", () => read(true)))
  const parts = createMemo(() =>
    fitParts(
      ["● Golaam", where(), newer(), modelText(model()), context(), offRecord(), spent(), planText(usage()), pageUrl ? `page at ${shortUrl(pageUrl)}` : undefined, own()],
      size().width - 4,
    ),
  )
  const segments = createMemo(() =>
    parts().flatMap((part, i) => {
      if (i === 0)
        return [
          { text: "● ", fg: dot() ?? theme().primary, bold: false },
          { text: "Golaam", fg: theme().text, bold: true },
        ]
      return [
        { text: SEPARATOR, fg: theme().borderSubtle, bold: false },
        { text: part, fg: part === where() && reach()?.internet === "offline" && reach()?.where === "online" ? theme().warning : part === newer() ? theme().info : part === context() ? contextColour() : part === spent() ? theme().warning : part === offRecord() ? theme().primary : part === own() ? theme().info : theme().textMuted, bold: false },
      ]
    }),
  )
  return (
    <box width="100%" flexShrink={0} paddingLeft={2} paddingRight={2}>
      <box width="100%" backgroundColor={theme().backgroundPanel} paddingLeft={1} paddingRight={1}>
        <text wrapMode="none">
          <For each={segments()}>{(seg) => <span style={{ fg: seg.fg, bold: seg.bold }}>{seg.text}</span>}</For>
        </text>
      </box>
    </box>
  )
}

function SidebarFooter(props: { api: TuiPluginApi; sessionID: string }) {
  const theme = () => props.api.theme.current
  const dir = createMemo(() => {
    const session = props.api.state.session.get(props.sessionID)
    return homeShort(session?.directory || props.api.state.path.directory || process.cwd())
  })
  return (
    <box flexDirection="column" flexShrink={0}>
      <text fg={theme().textMuted}>{dir()}</text>
      <text fg={theme().textMuted}>
        <span style={{ fg: theme().success }}>•</span>{" "}
        <span style={{ fg: theme().primary }}>
          <b>Golaam</b>
        </span>
        <Show when={version}> {version}</Show>
      </text>
    </box>
  )
}

// ── Golaam's modes (modes.ts) ─────────────────────────────────────────────────
// The mode picked in this terminal, shared by everything that shows it.
const [mode, setMode] = createSignal<Mode>("default")

// ── /offrecord: a chat Golaam keeps nothing of (board "Off the record" v3; off-record-door.ts) ──

/** This window's name for the page's server: its presence connection, and the chats it starts off the record. */
const WINDOW = newWindowId()

/** The chat shown now, when it is off the record (the engine's mark on it). */
function offRecordHere(api: TuiPluginApi) {
  const route = api.route.current
  const id = route.name === "session" ? (route.params?.sessionID as string | undefined) : undefined
  return Boolean(id && isOffRecord(api.state.session.get(id)?.metadata as Record<string, unknown> | undefined))
}

/**
 * /offrecord (T5a: the command only): Golaam makes a new chat off the record in
 * this terminal's folder and it opens. Leaving it for anything but one of its
 * own helpers (ctrl+x n, /new, another chat) tells Golaam, which erases it; so
 * does closing this window (holdPresence names it).
 */
function setupOffRecord(api: TuiPluginApi) {
  const here = () => {
    const route = api.route.current
    return route.name === "session" ? (route.params?.sessionID as string | undefined) : undefined
  }
  // The chat off the record this terminal is in (or was, until Golaam says it is erased).
  let held: string | undefined
  async function moved(to: string | undefined) {
    if (held && to !== held) {
      const left = held
      const answer = await pageApi<{ erased?: boolean }>("POST", "/api/terminal/off-record/leave", { sessionID: left, to: to ?? null }).catch(() => undefined)
      if (answer?.erased && held === left) held = undefined
    }
    if (!held && to && isOffRecord(api.state.session.get(to)?.metadata as Record<string, unknown> | undefined)) held = to
  }
  createRoot((dispose) => {
    api.lifecycle.onDispose(dispose)
    createEffect(on(here, (to) => void moved(to)))
  })
  async function start() {
    try {
      const { sessionID } = await pageApi<{ sessionID: string }>("POST", "/api/terminal/off-record", {
        directory: api.state.path.directory || process.cwd(),
        window: WINDOW,
      })
      // A chat off the record this terminal was in is left, as a new chat would leave it;
      // the new one is held from now on (its mark may not have reached this terminal yet).
      if (held) void moved(sessionID)
      held = sessionID
      api.route.navigate("session", { sessionID })
    } catch (e) {
      api.ui.toast({ variant: "error", message: (e as Error).message })
    }
  }
  api.keymap.registerLayer({
    commands: [
      {
        name: "golaam.offrecord",
        title: OFF_WORDS.command,
        category: "Golaam",
        namespace: "palette",
        slashName: "offrecord",
        run() {
          void start()
        },
      },
    ],
  })
}

/** Above the typing line in a chat off the record: "◐ Off the record · Golaam keeps nothing…" (board v3). */
function OffRecordLine(props: { api: TuiPluginApi }) {
  const theme = () => props.api.theme.current
  return (
    <Show when={offRecordHere(props.api)}>
      <box paddingLeft={2} paddingBottom={1} flexShrink={0}>
        <text fg={theme().textMuted} flexShrink={1}>
          <span style={{ fg: theme().primary }}>◐ {OFF_WORDS.title}</span> · {OFF_WORDS.line}
        </text>
      </box>
    </Show>
  )
}

/**
 * shift+tab goes round the modes. Whenever the mode or the chat changes, the
 * prompt's agent follows the mode at once (Plan only: the plan agent), and
 * Golaam is told, which sets the mode's rules on the chat and from then on
 * answers its asks from the mode (POST /api/terminal/mode, routes/terminal.mjs).
 * It is told again when the chat starts working (at most once a minute), in
 * case Golaam restarted and forgot.
 */
function setupModes(api: TuiPluginApi) {
  const sessionID = () => {
    const route = api.route.current
    return route.name === "session" ? (route.params?.sessionID as string | undefined) : undefined
  }
  let told = { key: "", at: 0 }
  const tell = async (id: string, picked: Mode, again = false) => {
    if (!pageUrl) return
    const key = `${id} ${picked}`
    if (key === told.key && (!again || Date.now() - told.at < 60_000)) return
    told = { key, at: Date.now() }
    const answer = (await pageApi("POST", "/api/terminal/mode", { sessionID: id, mode: picked }).catch((e: Error) => ({
      ok: false,
      error: e.message,
    }))) as { ok?: boolean; error?: string; mode?: unknown; agent?: string; page?: boolean } | null
    if (!answer?.ok) {
      told = { key: "", at: 0 }
      api.ui.toast({ variant: "error", message: answer?.error ?? "Golaam could not set the mode: is Golaam running?" })
      return
    }
    // A chat the page owns keeps the page's mode.
    if (answer.page && isMode(answer.mode) && answer.mode !== mode()) setMode(answer.mode)
    if (answer.agent && api.agent.current !== answer.agent) api.agent.set(answer.agent)
  }
  createRoot((dispose) => {
    api.lifecycle.onDispose(dispose)
    createEffect(
      on([mode, sessionID], ([picked, id]) => {
        if (api.agent.current !== modeAgent(picked)) api.agent.set(modeAgent(picked))
        if (id) void tell(id, picked)
      }),
    )
  })
  api.event.on("session.status", (event) => {
    const id = sessionID()
    if (id && event.properties.sessionID === id && event.properties.status.type === "busy") void tell(id, mode(), true)
  })
  api.keymap.registerLayer({
    priority: 100,
    commands: [
      {
        name: "golaam.mode.cycle",
        title: "Change how much Golaam asks",
        category: "Golaam",
        namespace: "palette",
        run() {
          setMode(nextMode(mode()))
        },
      },
    ],
    bindings: [{ key: golaamKey("golaam.mode.cycle", GOLAAM_KEYS["golaam.mode.cycle"]), cmd: "golaam.mode.cycle" }],
  })
}

/** A colour between two (0 = a, 1 = b), as hex. */
function mixHex(a: { toInts(): number[] }, b: [number, number, number], t: number) {
  const [r, g, bl] = a.toInts()
  return (
    "#" +
    [r, g, bl]
      .map((v, i) => Math.round(v + (b[i] - v) * t))
      .map((v) => v.toString(16).padStart(2, "0"))
      .join("")
  )
}

/**
 * Above the prompt while a reply runs (board 2): the orb filling and emptying, a
 * playful word shimmering gold, what is really happening, then the seconds, the
 * tokens (after a moment) and how to stop. Dims when nothing has moved for a while.
 */
// The hint under it (board "Batch 2, drawn", D): one per reply, never the last one again.
let lastHint: string | undefined

function WorkingLine(props: { api: TuiPluginApi; sessionID?: string; interrupt?: number }) {
  const theme = () => props.api.theme.current
  const [tick, setTick] = createSignal(0)
  const [now, setNow] = createSignal(Date.now())
  const timer = setInterval(() => {
    setTick((n) => n + 1)
    setNow(Date.now())
  }, 120)
  onCleanup(() => clearInterval(timer))

  const reply = createMemo(() => {
    const id = props.sessionID
    if (!id) return { start: Date.now(), parts: [] as WorkingPart[] }
    const messages = props.api.state.session.messages(id)
    const user = messages.findLast((m) => m.role === "user")
    const answers = messages.filter((m) => m.role === "assistant" && (!user || m.time.created >= user.time.created))
    return {
      start: user?.time.created ?? Date.now(),
      parts: answers.flatMap((m) => props.api.state.part(m.id)) as unknown as WorkingPart[],
    }
  })
  const status = () => (props.sessionID ? props.api.state.session.status(props.sessionID) : undefined)
  const word = createMemo(() => pickWord(reply().start))
  const hint = createMemo(on(() => reply().start, () => (lastHint = nextHint("terminal", lastHint) as string)))
  const tokens = createMemo(() => estimateTokens(reply().parts))
  const doing = createMemo(() => activity(reply().parts))
  // When something last moved (new text, a new step): long ago means stalled.
  const [moved, setMoved] = createSignal(Date.now())
  createEffect(on([tokens, doing], () => setMoved(Date.now())))
  const stalled = () => now() - moved() > STALLED_AFTER_MS

  const letters = createMemo(() => {
    const glow = shimmer(word() + "…", tick())
    return [...(word() + "…")].map((ch, i) => ({
      ch,
      fg: stalled() ? theme().textMuted : glow[i] ? mixHex(theme().primary, [255, 255, 255], glow[i] === 2 ? 0.6 : 0.3) : theme().primary,
    }))
  })
  const retry = () => {
    const s = status()
    return s?.type === "retry" ? s : undefined
  }

  return (
    <box paddingLeft={1} flexShrink={0} flexDirection="column">
      <Show
        when={retry()}
        fallback={
          // The bracket (time, tokens, how to stop) always shows whole; a long step shortens instead.
          <box flexDirection="row">
            <text wrapMode="none" flexShrink={1}>
              <span style={{ fg: stalled() ? theme().textMuted : theme().primary }}>{orbFrame(tick()) + " "}</span>
              <For each={letters()}>{(l) => <span style={{ fg: l.fg, bold: true }}>{l.ch}</span>}</For>
              <span style={{ fg: theme().textMuted }}>{doing() ? " · " + doing() : ""}</span>
            </text>
            <text wrapMode="none" flexShrink={0} fg={props.interrupt ? theme().primary : theme().textMuted}>
              {"  " + tail({ elapsedMs: now() - reply().start, tokens: tokens(), interrupt: props.interrupt ?? 0 })}
            </text>
          </box>
        }
      >
        {(r) => (
          <text wrapMode="none" fg={theme().error}>
            {orbFrame(tick()) +
              ` Retrying (attempt ${r().attempt}) · ${r().message.length > 80 ? r().message.slice(0, 79) + "…" : r().message}` +
              (r().next > now() ? ` · in ${Math.ceil((r().next - now()) / 1000)}s` : "") +
              "  (esc to stop)"}
          </text>
        )}
      </Show>
      <Show when={!retry() && now() - reply().start >= HINT_AFTER_MS}>
        <text wrapMode="none" flexShrink={1} fg={theme().textMuted}>
          {"    Tip: " + hint()}
        </text>
      </Show>
    </box>
  )
}

/** A mode's colour: the skin's own (skins.ts), or, with another theme, that theme's. */
function modeColour(api: TuiPluginApi, m: Mode) {
  const theme = api.theme.current
  const own = skinModeColour(api.theme.selected, m)
  if (own) return own
  if (m === "default") return theme.primary
  if (m === "acceptEdits") return theme.accent
  if (m === "plan") return theme.secondary
  if (m === "bypassPermissions") return theme.error
  return theme.textMuted
}

/** A line across the prompt, in the mode's colour (the "lines" prompt, board 3). */
function ModeRule(props: { api: TuiPluginApi }) {
  const colour = () => modeColour(props.api, mode())
  return (
    <box
      width="100%"
      height={1}
      border={["top"]}
      borderColor={colour()}
      customBorderChars={{
        topLeft: "",
        bottomLeft: "",
        vertical: "",
        topRight: "",
        bottomRight: "",
        horizontal: "─",
        bottomT: "",
        topT: "",
        cross: "",
        leftT: "",
        rightT: "",
      }}
    />
  )
}

/** Under the prompt: the mode, what it means, and where the shortcuts are. */
// ── context: the notice above the typing line, and /context (board "Batch 1", A) ──

/** Once per chat; the next message sent uses it up. One for the whole terminal. */
const contextNotice = NOTICE_ONCE()

/** From 85%, once per chat: two amber lines just above the typing line. */
function ContextNotice(props: { api: TuiPluginApi; sessionID?: string }) {
  const theme = () => props.api.theme.current
  const state = createMemo<ContextState | undefined>(() =>
    props.sessionID ? contextOf(props.api.state.session.messages(props.sessionID), props.api.state.provider) : undefined,
  )
  const [tick, bump] = createSignal(0)
  onCleanup(
    props.api.event.on("session.status", (event) => {
      if (event.properties.status.type !== "busy") return
      contextNotice.sent(event.properties.sessionID)
      bump((n) => n + 1)
    }),
  )
  const lines = createMemo(() => {
    tick()
    const id = props.sessionID
    return id && contextNotice.shouldShow(id, state()?.percent) ? noticeLines(state()!.percent) : undefined
  })
  return (
    <Show when={lines()}>
      {(text) => (
        <box paddingLeft={2} paddingBottom={1} flexDirection="column">
          <text fg={theme().warning} flexShrink={1}>
            ▲ {text()[0]}
          </text>
          <text fg={theme().warning} flexShrink={1}>
            {"  "}
            {text()[1]}
          </text>
        </box>
      )}
    </Show>
  )
}

/** /context: what fills the chat, as dots and a legend (the page's panel, the same numbers). */
function ContextCard(props: { api: TuiPluginApi; answer: ContextAnswer }) {
  const theme = () => props.api.theme.current
  const colourOf = (key: string) =>
    ({
      instructions: theme().secondary,
      tools: theme().info,
      memory: theme().success,
      conversation: theme().primary,
      free: theme().textMuted,
      kept: theme().error,
    })[key] ?? theme().textMuted
  const parts = () => props.answer.parts ?? []
  const width = () => Math.max(...legendRows(parts()).map((r) => r.label.length)) + 4
  return (
    <box paddingLeft={2} paddingRight={2} paddingBottom={1} flexDirection="column">
      <box flexDirection="row" justifyContent="space-between">
        <text fg={theme().text}>
          <b>Context</b>
        </text>
        <text fg={theme().textMuted}>esc</text>
      </box>
      <text fg={theme().textMuted} flexShrink={1}>
        {contextHeader({ model: props.answer.model, used: props.answer.used, tidyAt: props.answer.tidyAt, window: props.answer.window, percent: props.answer.percent })}
      </text>
      <box paddingTop={1} flexDirection="column">
        <For each={dotRows(parts())}>
          {(row) => (
            <text>
              <For each={row}>{(cell) => <span style={{ fg: colourOf(cell.key) }}>{cell.dot} </span>}</For>
            </text>
          )}
        </For>
      </box>
      <box paddingTop={1} flexDirection="column">
        <For each={legendRows(parts())}>
          {(row) => (
            <box flexDirection="row">
              <text fg={colourOf(row.key)} flexShrink={0}>
                {row.dot}{" "}
              </text>
              <text fg={theme().text} width={width()} flexShrink={0}>
                {row.label}
              </text>
              <text fg={theme().textMuted}>{row.value}</text>
            </box>
          )}
        </For>
      </box>
      <box paddingTop={1}>
        <text fg={theme().textMuted} flexShrink={1}>
          {FOOTNOTE}
        </text>
      </box>
    </box>
  )
}

/** /context (and the command list's "Context: what fills this chat"). */
function setupContextDoor(api: TuiPluginApi) {
  async function show() {
    const route = api.route.current
    const sessionID = route.name === "session" ? (route.params?.sessionID as string | undefined) : undefined
    const later = "Context shows after the first answer in a chat."
    if (!sessionID) return api.ui.toast({ variant: "info", message: later })
    const directory = api.state.session.get(sessionID)?.directory || api.state.path.directory
    let answer: ContextAnswer
    try {
      answer = await pageApi<ContextAnswer>("GET", contextQuery(sessionID, directory))
    } catch (e) {
      return api.ui.toast({ variant: "error", message: (e as Error).message })
    }
    if (answer.percent == null) return api.ui.toast({ variant: "info", message: later })
    api.ui.dialog.replace(() => <ContextCard api={api} answer={answer} />)
    api.ui.dialog.setSize("large")
  }
  api.keymap.registerLayer({
    commands: [
      {
        name: "golaam.context",
        title: "Context: what fills this chat",
        category: "Golaam",
        namespace: "palette",
        slashName: "context",
        run() {
          void show()
        },
      },
    ],
  })
}

// ── /btw: a side question, its answer in a box above the typing line (board "Batch 1", C) ──

const [btw, setBtw] = createSignal<BtwState>()

/** Ask it: the page's server answers in a copy of the chat, with no tools; never added to the chat. */
function askBtw(api: TuiPluginApi, question: string) {
  if (!question) return api.ui.toast({ variant: "info", message: "Type your question after /btw, e.g. /btw what does RAM stand for?" })
  const route = api.route.current
  const sessionID = route.name === "session" ? (route.params?.sessionID as string | undefined) : undefined
  const directory = sessionID ? api.state.session.get(sessionID)?.directory || api.state.path.directory : undefined
  const asked = { question, state: "asking" as const, text: "" }
  setBtw(asked)
  pageApi<{ ok: boolean; answer?: string; error?: string }>("POST", "/api/btw", btwBody(question, sessionID, directory, api.state.model))
    .then((a) => btw() === asked && setBtw({ question, state: a.ok ? "answer" : "error", text: (a.ok ? a.answer : a.error) ?? "" }))
    .catch((e: Error) => btw() === asked && setBtw({ question, state: "error", text: e.message }))
}

/** The box: btw, the question, the answer; until Esc. Square corners, as Golaam's ask card. */
function BtwBox(props: { api: TuiPluginApi }) {
  const theme = () => props.api.theme.current
  return (
    <Show when={btw()}>
      {(b) => (
        <box
          border={true}
          borderStyle="single"
          borderColor={theme().primary}
          title=" btw "
          titleAlignment="left"
          paddingLeft={1}
          paddingRight={1}
          marginLeft={2}
          marginRight={2}
          marginBottom={1}
          flexShrink={0}
          flexDirection="column"
        >
          <text fg={theme().text} flexShrink={1}>
            <b>{b().question}</b>
          </text>
          <box height={1} />
          <Show
            when={b().state === "answer"}
            fallback={
              <text fg={b().state === "error" ? theme().error : theme().textMuted} flexShrink={1}>
                {b().state === "error" ? b().text : "Thinking…"}
              </text>
            }
          >
            <For each={btwLines(b().text)}>{(line) => <text fg={theme().text} flexShrink={1}>{line || " "}</text>}</For>
          </Show>
          <text fg={theme().textMuted}>{BTW_FOOT}</text>
        </box>
      )}
    </Show>
  )
}

/** Esc closes the box first (before it would interrupt an answer); /btw alone says how. */
function setupBtw(api: TuiPluginApi) {
  api.keymap.registerLayer({
    priority: 200,
    enabled: () => Boolean(btw()) && !api.ui.dialog.open,
    bindings: [{ key: "escape", desc: "Close the side answer", group: "Golaam", cmd: () => setBtw(undefined) }],
  })
  api.keymap.registerLayer({
    commands: [
      {
        name: "golaam.btw",
        title: "btw: a side question that does not derail the chat",
        category: "Golaam",
        namespace: "palette",
        slashName: "btw",
        run() {
          askBtw(api, "")
        },
      },
    ],
  })
  return (words: string) => askBtw(api, words)
}

// ── The spend warning: the status bar's spend and one notice per day or month (board "Batch 2", C) ──

type SpendAnswer = SpendState & { ok: boolean; spend: { on: boolean; spent?: number; amount?: number; period?: string; key?: string; over?: boolean; providers?: string[] } }
const [spendState, setSpendState] = createSignal<SpendAnswer>()
const spendNoticed = new Set<string>()
const [spendShowing, setSpendShowing] = createSignal<string[]>()

function readSpend() {
  if (!pageUrl) return
  pageApi<SpendAnswer>("GET", "/api/spend")
    .then((a) => {
      if (!a.ok) return
      setSpendState(a)
      const names = Object.fromEntries(a.providers.map((p) => [p.id, p.name]))
      const line = spendNotice(a.spend, names) as string | null
      const key = a.spend.on ? `${a.spend.period}:${a.spend.key}` : ""
      if (line && key && !spendNoticed.has(key)) {
        spendNoticed.add(key)
        setSpendShowing([line, "Change it in /settings · the numbers are the catalogue's prices"])
      }
    })
    .catch(() => {})
}

/** Once past your amount: two amber lines above the typing line, until your next message. */
function SpendNotice(props: { api: TuiPluginApi }) {
  const theme = () => props.api.theme.current
  return (
    <Show when={spendShowing()}>
      {(lines) => (
        <box paddingLeft={2} paddingBottom={1} flexDirection="column" flexShrink={0}>
          <text fg={theme().warning} flexShrink={1}>
            ▲ {lines()[0]}
          </text>
          <text fg={theme().warning} flexShrink={1}>
            {"  "}
            {lines()[1]}
          </text>
        </box>
      )}
    </Show>
  )
}

function setupSpend(api: TuiPluginApi) {
  readSpend()
  api.event.on("session.idle", () => readSpend())
  api.event.on("session.status", (event) => {
    if (event.properties.status.type === "busy") setSpendShowing(undefined)
  })
}

// ── /insights: a report on how you use Golaam (board "Batch 2", B; B1a) ──

/** Written by the model picked here, in the reader, as /setup-golaam's report; never added to a chat. */
function setupInsightsDoor(api: TuiPluginApi) {
  async function show() {
    api.ui.toast({ variant: "info", message: "Writing your report from the last 30 days…" })
    const model = api.state.model
    let answer: { ok: boolean; text?: string; model?: string; chats?: number; error?: string }
    try {
      answer = await pageApi("POST", "/api/insights", model ? { provider: model.providerID, model: model.modelID } : {})
    } catch (e) {
      return api.ui.toast({ variant: "error", message: (e as Error).message })
    }
    if (!answer.ok) return api.ui.toast({ variant: "error", message: answer.error ?? "The report was not written." })
    const text = `${answer.text}\n\nWritten by ${answer.model} from your chats' titles and first questions (${answer.chats} chats, last 30 days). Not added to any chat.`
    api.ui.dialog.replace(() => <ReportView api={api} title="Insights" text={text} onBack={() => api.ui.dialog.clear()} />)
    api.ui.dialog.setSize("large")
  }
  api.keymap.registerLayer({
    commands: [
      {
        name: "golaam.insights",
        title: "Insights: a report on how you use Golaam",
        category: "Golaam",
        namespace: "palette",
        slashName: "insights",
        run() {
          void show()
        },
      },
    ],
  })
}

// ── /tag: a word on a chat, to find it again (board "Batch 2", A; A1a) ──

function setupTagDoor(api: TuiPluginApi) {
  const toast = (ok: boolean, message: string) => api.ui.toast({ variant: ok ? "success" : "error", message })
  const here = () => {
    const route = api.route.current
    const sessionID = route.name === "session" ? (route.params?.sessionID as string | undefined) : undefined
    return sessionID ? { sessionID, directory: api.state.session.get(sessionID)?.directory || api.state.path.directory } : undefined
  }
  /** "/tag study": this chat gets the word. */
  async function tag(word: string) {
    if (!word) return void show()
    const chat = here()
    if (!chat) return toast(false, "Open a chat first: then it can be tagged.")
    try {
      const answer = await pageApi<{ ok: boolean; tags?: string[]; error?: string }>("POST", "/api/tags", tagBody(word, chat.sessionID, chat.directory))
      if (!answer.ok || !answer.tags) return toast(false, answer.error ?? "This chat was not tagged.")
      toast(true, tagNotice(answer.tags.at(-1) ?? word, answer.tags) as string)
    } catch (e) {
      toast(false, (e as Error).message)
    }
  }
  /** "/tag": your tags; Enter shows a tag's chats, ctrl+d takes it off this chat. */
  async function show() {
    const chat = here()
    const query = new URLSearchParams()
    if (chat) {
      query.set("session", chat.sessionID)
      if (chat.directory) query.set("directory", chat.directory)
    }
    let answer: { ok: boolean; tags: TagCount[]; mine: string[]; error?: string }
    try {
      answer = await pageApi("GET", `/api/tags?${query}`)
    } catch (e) {
      return toast(false, (e as Error).message)
    }
    if (!answer.ok) return toast(false, answer.error ?? "Golaam could not read your tags.")
    if (!answer.tags.length) return api.ui.toast({ variant: "info", message: "No tags yet. In a chat, /tag and a word puts that word on it." })
    api.ui.dialog.replace(() => (
      <api.ui.DialogSelect
        title="Tags"
        placeholder="enter: its chats · type to search"
        options={tagOptions(answer.tags, answer.mine)}
        onSelect={(option) => void chats(option.value as string)}
        actions={[
          {
            command: "golaam.tag.off",
            title: "take it off this chat",
            key: "ctrl+d",
            onTrigger: (option) => {
              const word = option.value as string
              if (!chat || !answer.mine.includes(word)) return toast(false, "This chat does not have that tag.")
              void pageApi<{ ok: boolean; error?: string }>("POST", "/api/tags/remove", tagBody(word, chat.sessionID, chat.directory))
                .then((a) => toast(a.ok, a.ok ? `Took "${word}" off this chat.` : (a.error ?? "The tag was not taken off.")))
                .catch((e: Error) => toast(false, e.message))
                .finally(() => void show())
            },
          },
        ]}
      />
    ))
  }
  /** A tag's chats; Enter opens one. */
  async function chats(word: string) {
    let answer: { ok: boolean; chats: TaggedChat[]; error?: string }
    try {
      answer = await pageApi("GET", `/api/tags?${new URLSearchParams({ tag: word })}`)
    } catch (e) {
      return toast(false, (e as Error).message)
    }
    if (!answer.ok) return toast(false, answer.error ?? "Golaam could not read your chats.")
    api.ui.dialog.replace(() => (
      <api.ui.DialogSelect
        title={`Chats tagged "${word}"`}
        placeholder="enter opens it · esc back"
        options={chatOptions(answer.chats)}
        onSelect={(option) => {
          api.ui.dialog.clear()
          api.route.navigate("session", { sessionID: option.value })
        }}
      />
    ))
  }
  api.keymap.registerLayer({
    commands: [
      {
        name: "golaam.tag",
        title: "Tags: find a chat by a word you put on it",
        category: "Golaam",
        namespace: "palette",
        slashName: "tag",
        run() {
          void show()
        },
      },
    ],
  })
  return (words: string) => void tag(words)
}

// ── Your own status line: /statusline and the status bar's last part (board "Batch 3", B; B1c) ──

const [statusLine, setStatusLine] = createSignal<{ settings: StatusSettings; parts: StatusPart[] }>()

/** This chat's folder, or on the home screen the folder the terminal opened in. */
function statusWhere(api: TuiPluginApi) {
  const route = api.route.current
  const sessionID = route.name === "session" ? (route.params?.sessionID as string | undefined) : undefined
  return { sessionID, directory: (sessionID && api.state.session.get(sessionID)?.directory) || api.state.path.directory }
}

function readStatusLine(api: TuiPluginApi) {
  if (!pageUrl) return
  pageApi<{ ok: boolean; settings: StatusSettings; parts: StatusPart[] }>("GET", `/api/status-line?${statusLineQuery(statusWhere(api))}`)
    .then((a) => {
      if (a.ok) setStatusLine({ settings: a.settings, parts: a.parts })
    })
    .catch(() => {})
}

function setupStatusLineDoor(api: TuiPluginApi) {
  const toast = (ok: boolean, message: string) => api.ui.toast({ variant: ok ? "success" : "error", message })
  readStatusLine(api)
  api.event.on("session.idle", () => readStatusLine(api))
  setInterval(() => readStatusLine(api), 30_000)
  async function save(settings: StatusSettings) {
    try {
      const a = await pageApi<{ ok: boolean; settings: StatusSettings; parts: StatusPart[]; error?: string }>("PUT", `/api/status-line?${statusLineQuery(statusWhere(api))}`, settings)
      if (!a.ok) return toast(false, a.error ?? "Your status line was not saved.")
      setStatusLine({ settings: a.settings, parts: a.parts })
      return a.settings
    } catch (e) {
      toast(false, (e as Error).message)
    }
  }
  /** "/statusline": the picker. Enter turns a piece on or off, or asks for your command. */
  async function show(current?: string) {
    let settings = statusLine()?.settings
    if (!settings) {
      try {
        settings = (await pageApi<{ ok: boolean; settings: StatusSettings }>("GET", `/api/status-line?${statusLineQuery(statusWhere(api))}`)).settings
      } catch (e) {
        return toast(false, (e as Error).message)
      }
    }
    const now = settings
    api.ui.dialog.replace(() => (
      <api.ui.DialogSelect
        title="Your status line"
        placeholder="enter turns one on or off · esc"
        options={pieceRows(now).map((row) => ({ ...row, category: row.value === "command" ? "Your own" : "Ready-made" }))}
        current={current}
        onSelect={(option) => {
          const key = option.value as string
          if (key !== "command") return void save(togglePiece(now, key)).then(() => void show(key))
          api.ui.dialog.replace(() => (
            <api.ui.DialogPrompt
              title="Your own command"
              value={now.command}
              placeholder="for example: git log -1 --format=%s (empty: none)"
              onConfirm={(text) => void save({ ...now, command: text.trim() }).then(() => void show("command"))}
              onCancel={() => void show("command")}
            />
          ))
        }}
      />
    ))
  }
  api.keymap.registerLayer({
    commands: [
      {
        name: "golaam.statusline",
        title: "Your status line: your own part at the end of the status bar",
        category: "Golaam",
        namespace: "palette",
        slashName: "statusline",
        run() {
          void show()
        },
      },
    ],
  })
  /** "/statusline off" takes it all away; "/statusline" alone opens the picker. */
  return (words: string) => {
    if (/^off$/i.test(words)) return void save({ pieces: [], command: "" }).then((s) => s && toast(true, "Your status line is off."))
    void show()
  }
}

// ── /permissions: your rules on top of the mode (board "Batch 3", C; C1a) ──

function setupPermissionsDoor(api: TuiPluginApi) {
  const toast = (ok: boolean, message: string) => api.ui.toast({ variant: ok ? "success" : "error", message })
  type Answer = { ok: boolean; rules: OwnRule[]; error?: string }
  async function send(method: "GET" | "POST", route: string, body?: unknown) {
    try {
      const a = await pageApi<Answer>(method, route, body)
      if (!a.ok) toast(false, a.error ?? "Your rules were not changed.")
      return a.ok ? a : undefined
    } catch (e) {
      toast(false, (e as Error).message)
    }
  }
  /** "/permissions": your rules; ctrl+d takes one off, "+ a rule…" adds one. */
  async function show() {
    const answer = await send("GET", "/api/permissions")
    if (!answer) return
    api.ui.dialog.replace(() => (
      <api.ui.DialogSelect
        title={rulesTitle(LOOK[mode()].label).replace("shift+tab", golaamKey("golaam.mode.cycle", "shift+tab"))}
        placeholder="+ a rule… · ctrl+d removes · esc"
        options={ruleRows(answer.rules)}
        onSelect={(option) => {
          if (option.value === "add") return void add()
        }}
        actions={[
          {
            command: "golaam.permissions.off",
            title: "take it off",
            key: "ctrl+d",
            onTrigger: (option) => {
              const rule = option.value as OwnRule | "add"
              if (rule === "add") return
              void send("POST", "/api/permissions/remove", { kind: rule.kind, pattern: rule.pattern, action: rule.action }).then((a) => {
                if (a) toast(true, `Took off: ${rule.action === "allow" ? "always allow" : "never"} ${rule.what} ${rule.shown}`)
                void show()
              })
            },
          },
        ]}
      />
    ))
  }
  /** What kind of step, what it covers, always or never. */
  function add() {
    api.ui.dialog.replace(() => (
      <api.ui.DialogSelect
        title="A rule for…"
        placeholder="enter picks it · esc back"
        options={kindRows()}
        onSelect={(option) => {
          const kind = option.value as string
          const example = kindRows().find((k) => k.value === kind)?.description ?? ""
          if (kind === "websearch") return void pick(kind, "")
          api.ui.dialog.replace(() => (
            <api.ui.DialogPrompt
              title={option.title}
              placeholder={example}
              onConfirm={(text) => void pick(kind, text)}
              onCancel={() => void add()}
            />
          ))
        }}
      />
    ))
  }
  function pick(kind: string, pattern: string) {
    api.ui.dialog.replace(() => (
      <api.ui.DialogSelect
        title={pattern ? `${pattern}: always or never?` : "Always or never?"}
        placeholder="enter picks it · esc back"
        options={[
          { title: "Always allow", value: "allow", description: "answers what the mode would ask you" },
          { title: "Never", value: "deny", description: "in every mode, Bypass too" },
        ]}
        onSelect={(option) => {
          void send("POST", "/api/permissions", { kind, pattern, action: option.value }).then((a) => {
            if (a) void show()
            else void add()
          })
        }}
      />
    ))
  }
  api.keymap.registerLayer({
    commands: [
      {
        name: "golaam.permissions",
        title: "Your rules: always allow or never, on top of the mode",
        category: "Golaam",
        namespace: "palette",
        slashName: "permissions",
        run() {
          void show()
        },
      },
    ],
  })
}

// ── /color: a colour for this chat (board "Batch 3", A; A1a) ──

function setupColorDoor(api: TuiPluginApi) {
  const toast = (ok: boolean, message: string) => api.ui.toast({ variant: ok ? "success" : "error", message })
  const here = () => {
    const route = api.route.current
    const sessionID = route.name === "session" ? (route.params?.sessionID as string | undefined) : undefined
    return sessionID ? { sessionID, directory: api.state.session.get(sessionID)?.directory || api.state.path.directory } : undefined
  }
  async function set(color: string) {
    const chat = here()
    if (!chat) return toast(false, "Open a chat first: then it can have a colour.")
    try {
      const a = await pageApi<{ ok: boolean; color?: string | null; error?: string }>("POST", "/api/color", colorBody(color, chat))
      if (!a.ok) return toast(false, a.error ?? "This chat was not coloured.")
      toast(true, a.color ? `This chat is ${a.color} now.` : "This chat has no colour now.")
    } catch (e) {
      toast(false, (e as Error).message)
    }
  }
  /** "/color": the picker, each colour drawn in itself. */
  function show() {
    const chat = here()
    if (!chat) return toast(false, "Open a chat first: then it can have a colour.")
    const now = (api.state.session.get(chat.sessionID)?.metadata as Record<string, unknown> | undefined)?.golaamColor as string | undefined
    api.ui.dialog.replace(() => (
      <api.ui.DialogSelect
        title="Colour for this chat"
        placeholder="enter picks it · esc"
        current={now ?? "none"}
        options={colorRows(now).map((row) => ({
          title: row.title,
          value: row.value,
          description: row.description,
          gutter: () => <text fg={row.hex ?? api.theme.current.textMuted}>{row.hex ? "● " : "○ "}</text>,
        }))}
        onSelect={(option) => {
          api.ui.dialog.clear()
          void set(option.value as string)
        }}
      />
    ))
  }
  api.keymap.registerLayer({
    commands: [
      {
        name: "golaam.color",
        title: "A colour for this chat",
        category: "Golaam",
        namespace: "palette",
        slashName: "color",
        run() {
          show()
        },
      },
    ],
  })
  /** "/color blue" colours this chat; "/color" alone opens the picker. */
  return (words: string) => (words ? void set(words) : show())
}

// ── /keybindings: change a key (board "Batch 3", D; D1b) ──

function setupKeybindingsDoor(api: TuiPluginApi) {
  const file = process.env.GOLAAM_KEYS_FILE
  const toast = (ok: boolean, message: string) => api.ui.toast({ variant: ok ? "success" : "error", message })
  // The terminal's own name for each of its commands (OpenCode's keybind table), turned round.
  const configNames = Object.fromEntries(Object.entries(CommandMap as Record<string, string>).map(([name, command]) => [command, name]))
  /** "/keybindings": every command you can change, with its key now; yours in gold. */
  function show(current?: string) {
    if (!file) return toast(false, "Open the terminal with golaam to change its keys.")
    const keymap = api.keymap as unknown as {
      getCommands: (q?: object) => readonly { name: string; title?: unknown }[]
      getCommandBindings: (q: object) => ReadonlyMap<string, readonly unknown[]>
    }
    const commands = [...keymap.getCommands({ visibility: "registered" })]
    const bindings = keymap.getCommandBindings({ visibility: "registered", commands: commands.map((c) => c.name) })
    const own = readKeys(file)
    // Keys written as the terminal writes them: the leader spelled out, alt for meta (packages/tui/src/keymap.tsx formatOptions).
    const leader = (() => {
      try {
        const key = (api.tuiConfig as unknown as { keybinds?: { get?: (n: string) => { key?: unknown }[] | undefined } }).keybinds?.get?.("leader")?.[0]?.key
        return typeof key === "string" ? key : "ctrl+x"
      } catch {
        return "ctrl+x"
      }
    })()
    const format = { tokenDisplay: { leader }, keyNameAliases: { pageup: "pgup", pagedown: "pgdn", delete: "del" }, modifierAliases: { meta: "alt" } }
    const rows = keyRows(commands, (name) => formatCommandBindings((bindings.get(name) ?? []) as never, format as never) ?? "", configNames, own, process.env, Descriptions as Record<string, string>)
    api.ui.dialog.replace(() => (
      <api.ui.DialogSelect
        title="Keys · yours win over Golaam's"
        placeholder="enter: press the new key · type to search"
        current={current}
        options={rows.map((row) => ({
          title: row.title,
          value: row.value.command,
          footer: row.footer,
        }))}
        onSelect={(option) => {
          const row = rows.find((r) => r.value.command === option.value)
          if (row) capture(row.title, row.value)
        }}
        actions={[
          {
            command: "golaam.keys.back",
            title: "back to Golaam's",
            key: "ctrl+d",
            onTrigger: (option) => {
              const row = rows.find((r) => r.value.command === option.value)
              if (!row || !row.mine) return toast(false, "That key is Golaam's already.")
              setKey(file, row.value, undefined)
              toast(true, `${row.title}: Golaam's key again, the next time the terminal opens.`)
              show(row.value.command)
            },
          },
          {
            command: "golaam.keys.file",
            title: "the file",
            key: "ctrl+e",
            onTrigger: () => {
              if (!fs.existsSync(file)) setKey(file, { kind: "golaam", name: "_" }, undefined)
              void openOnComputer(file).then((a: { ok: boolean; error?: string }) => toast(a.ok, a.ok ? "Your keys file is open. A change shows the next time the terminal opens." : (a.error ?? "It did not open.")))
            },
          },
        ]}
      />
    ))
  }
  /** "Press the new key": the next key is caught before any command sees it. */
  function capture(title: string, entry: KeyEntry) {
    api.ui.dialog.replace(() => <api.ui.DialogAlert title={`New key for: ${title}`} message="Press it now (hold ctrl or alt with a letter). Esc cancels." />)
    const keymap = api.keymap as unknown as { intercept: (name: "key", fn: (ctx: { event: Record<string, unknown>; consume: () => void }) => void, options?: { priority?: number }) => () => void }
    const stop = keymap.intercept(
      "key",
      (ctx) => {
        const pressed = keyFromEvent(ctx.event)
        ctx.consume()
        if ("refused" in pressed) return toast(false, pressed.refused)
        stop()
        if ("cancel" in pressed) return show(entry.command)
        setKey(file!, entry, pressed.key)
        toast(true, `${title}: ${pressed.key}. It works the next time the terminal opens.`)
        show(entry.command)
      },
      { priority: 10_000 },
    )
  }
  api.keymap.registerLayer({
    commands: [
      {
        name: "golaam.keybindings",
        title: "Keys: change the key of a command",
        category: "Golaam",
        namespace: "palette",
        slashName: "keybindings",
        run() {
          show()
        },
      },
    ],
  })
}

// ── /files: the files in this chat (board "Batch 2", E; E1a) ──

// ── /applications: Job search's six steps and its commands (board "Applications", 3.1, step 1) ──

/** The typing box showing now (home or chat), so a door can put a command in it as /skills does. */
let typingBox: TuiPromptRef | undefined

function setupApplicationsDoor(api: TuiPluginApi) {
  const putInBox = (cmd: string) => {
    api.ui.dialog.clear()
    typingBox?.set({ input: `${cmd} `, parts: [] })
    setTimeout(() => typingBox?.focus(), 1)
  }
  const toast = (ok: boolean, message: string) => api.ui.toast({ variant: ok ? "success" : "error", message })
  const readYou = () =>
    pageApi<{ ok: boolean; you?: You }>("GET", "/api/studies/you")
      .then((a) => (a.ok ? (a.you ?? {}) : undefined))
      .catch(() => undefined)
  /** You's fields (step 2a): enter on one to type it; an empty answer removes it. */
  async function showYou(current?: string) {
    const you = (await readYou()) ?? {}
    // Esc closes the list after onClose has run; only a real Esc (nothing picked) goes back.
    let moved = false
    api.ui.dialog.replace(
      () => (
      <api.ui.DialogSelect
        title="You · your own words, in any language"
        placeholder="enter changes one · esc back"
        options={youFieldOptions(you)}
        current={current}
        onSelect={(option) => {
          moved = true
          const key = option.value as string
          api.ui.dialog.replace(() => (
            <api.ui.DialogPrompt
              title={option.title}
              placeholder={youFieldOptions({}).find((f) => f.value === key)?.description}
              value={typeof you[key] === "string" ? (you[key] as string) : ""}
              onConfirm={(text) =>
                void pageApi<{ ok: boolean; error?: string }>("PUT", "/api/studies/you", { [key]: text })
                  .then((a) => (a.ok ? undefined : toast(false, a.error ?? "That did not save.")))
                  .catch((e: Error) => toast(false, e.message))
                  .finally(() => void showYou(key))
              }
              onCancel={() => void showYou(key)}
            />
          ))
        }}
      />
      ),
      () => {
        if (!moved) setTimeout(() => void show(), 0)
      },
    )
    api.ui.dialog.setSize("large")
  }
  /** A road (step 2c): the whole of it in /research's reader once done; how it stands before. */
  // Board "Prepare": a tracked card's checklist; enter ticks or unticks a step, as on the page.
  function checklist(job: Record<string, unknown> | undefined, name: string, watching = false) {
    if (!job) return
    const s = foundSummary(job) as { cards: { name: string; checklist: { done: string; items: ChecklistItem[] } | null }[] }
    const list = s.cards.find((c) => c.name === name)?.checklist
    if (!list) return void readFound(job, name, watching)
    const rows = checklistRows(list.items)
    api.ui.dialog.replace(() => (
      <api.ui.DialogSelect
        title={`${name} · ${checklistWords(job.kind).title} · ${list.done}`}
        options={[
          ...rows.map(({ write: _, ...row }) => row),
          { title: "Read its search", value: 0, description: checklistWords(job.kind).read },
        ]}
        actions={[
          {
            // Board "Prepare" (4): a document still to send, written by /prepare (Job search's /apply method), in the box to send.
            command: "golaam.prepare.write",
            title: "write it",
            key: "ctrl+w",
            onTrigger: (option) => {
              const write = rows.find((r) => r.value === option.value)?.write
              if (!write) return toast(false, "Golaam writes the documents on this list (a letter, a statement, a proposal, a CV); this one is yours to get.")
              api.ui.dialog.clear()
              setTimeout(() => {
                const editor = api.renderer.currentFocusedEditor as { insertText?: (t: string) => void } | null
                editor?.insertText?.(write)
                toast(true, "In the box: press enter to start. It asks you first what only you know.")
              }, 50)
            },
          },
        ]}
        onSelect={(o) => {
          if (o.value === 0) return void readFound(job, name, watching)
          const item = list.items.find((i) => i.n === o.value)!
          void pageApi<{ ok: boolean; error?: string }>("POST", `/api/research/step?${new URLSearchParams({ dir: String(job.dir), n: String(item.n), done: item.done ? "0" : "1", name })}`)
            .then(async (a) => {
              if (!a.ok) return toast(false, a.error ?? "That did not work.")
              const fresh = ((await pageApi<{ jobs?: Record<string, unknown>[] }>("GET", "/api/research").catch(() => ({ jobs: [] }))).jobs ?? []).find((j) => j.dir === job.dir)
              checklist(fresh ?? job, name, watching)
            })
            .catch((e: Error) => toast(false, e.message))
        }}
      />
    ))
  }

  // Found for you (step 4): a search's report in the reader; for the card picked, x not for me, o its own page.
  async function readFound(job: Record<string, unknown> | undefined, name = "", watching = false) {
    if (!job) return
    const topic = String(job.topic ?? "")
    if (job.status !== "done") {
      const s = foundSummary(job) as { working: string }
      return api.ui.dialog.replace(() => <api.ui.DialogAlert title={topic} message={s.working} onConfirm={() => void show()} />)
    }
    let text: string
    try {
      text = await pageText(`/api/research/report?dir=${encodeURIComponent(String(job.dir))}`)
    } catch (e) {
      return toast(false, (e as Error).message)
    }
    // A person to write to (board "Prepare", 3), as the page's card: their page, Draft an email's words.
    const isPeople = job.kind === "people"
    const personCard = isPeople ? (foundSummary(job) as { cards: { name: string; url: string; person?: { draft: string } }[] }).cards.find((c) => c.name === name) : undefined
    const card = isPeople ? personCard : ((job.options as { cards?: { name: string; url: string }[] } | undefined)?.cards ?? []).find((c) => c.name === name)
    const tracked = ((job.tracked as string[] | undefined) ?? []).includes(name)
    const track = () =>
      void pageApi<{ ok: boolean; error?: string }>("POST", `/api/research/track?${new URLSearchParams({ dir: String(job.dir), name, on: tracked ? "0" : "1" })}`)
        .then((a) => toast(a.ok, a.ok ? (tracked ? `Stopped tracking: ${name}` : isPeople ? `Tracking: ${name}. A reminder in 10 days to follow up if there is no reply, in /activity and on your phone.` : `Tracking: ${name}. Reminders 30, 7 and 1 day before its deadline, in /activity and on your phone.`) : (a.error ?? "That did not work.")))
        .catch((e: Error) => toast(false, e.message))
        .finally(() => void show())
    // Watch the page (step 4d, A4b): only when asked, on a tracked card's own page, once a day.
    const watch = () =>
      void pageApi<{ ok: boolean; error?: string }>("POST", `/api/research/watch?${new URLSearchParams({ dir: String(job.dir), name, on: watching ? "0" : "1" })}`)
        .then((a) => toast(a.ok, a.ok ? (watching ? `Stopped watching the page: ${name}` : `Watching the page of ${name}: once a day, a notice in /activity and on your phone when it changes.`) : (a.error ?? "That did not work.")))
        .catch((e: Error) => toast(false, e.message))
        .finally(() => void show())
    // Keep looking (step 4e, A5a): this search again every week or month, only new ones; or stop.
    const keep = () =>
      api.ui.dialog.replace(() => (
        <api.ui.DialogSelect
          title={`Keep looking: ${topic}`}
          options={[
            { title: "Every week", value: "week", description: "Mondays 08:00; only new ones are shown, and you hear only of them" },
            { title: "Every month", value: "month", description: "the 1st, 08:00" },
            ...(job.updates ? [{ title: "Stop looking", value: "off" }] : []),
          ]}
          onSelect={(o) =>
            void pageApi<{ ok: boolean; error?: string }>("POST", `/api/research/updates?${new URLSearchParams({ dir: String(job.dir), every: String(o.value) })}`)
              .then((a) => toast(a.ok, a.ok ? (o.value === "off" ? `No longer looking: ${topic}` : `Looking again ${o.value === "week" ? "every week" : "every month"}: ${topic}. Only new ones, in /applications, /activity and on your phone.`) : (a.error ?? "That did not work.")))
              .catch((e: Error) => toast(false, e.message))
              .finally(() => void show())
          }
        />
      ))
    const notForMe = () =>
      void pageApi<{ ok: boolean; error?: string }>("POST", `/api/research/dismiss?${new URLSearchParams({ dir: String(job.dir), name, on: "1" })}`)
        .then((a) => toast(a.ok, a.ok ? `Set aside: ${name}` : (a.error ?? "That did not work.")))
        .catch((e: Error) => toast(false, e.message))
        .finally(() => void show())
    const ask = () => {
      api.ui.dialog.clear()
      setTimeout(() => {
        const editor = api.renderer.currentFocusedEditor as { insertText?: (t: string) => void } | null
        editor?.insertText?.(`Read what was found for "${topic}" (${String(job.report ?? "")}) and `)
      }, 50)
    }
    api.ui.dialog.replace(() => (
      <ReportView
        api={api}
        title={`${topic} · found${card ? ` · ${card.name}` : ""}`}
        text={text}
        lines={reportLines(text) as { kind: string; text: string }[]}
        onBack={() => void show()}
        onAsk={ask}
        extras={[
          // The search's own: keep looking (not on a later look, which is one already; not for people yet).
          ...(!isPeople && !(job.options as { update?: unknown } | undefined)?.update ? [{ key: "k", label: job.updates ? "k keep looking: on" : "k keep looking", run: keep }] : []),
          // A person: Draft an email (its words in the box, as the page's button), I wrote to them, not for me, their page.
          ...(card && isPeople
            ? [
                {
                  key: "e",
                  label: "e draft an email",
                  run: () => {
                    api.ui.dialog.clear()
                    setTimeout(() => {
                      const editor = api.renderer.currentFocusedEditor as { insertText?: (t: string) => void } | null
                      editor?.insertText?.(personCard?.person?.draft ?? "")
                    }, 50)
                  },
                },
                { key: "t", label: tracked ? "t stop tracking" : "t I wrote to them", run: track },
                { key: "x", label: "x not for me", run: notForMe },
                ...(card.url ? [{ key: "o", label: "o their page", run: () => openInBrowser(card.url) }] : []),
              ]
            : []),
          // The card picked: track it, watch its page when tracked, not for me, open its page.
          ...(card && !isPeople
            ? [
                { key: "t", label: tracked ? "t stop tracking" : "t track it", run: track },
                ...(tracked && card.url ? [{ key: "w", label: watching ? "w stop watching" : "w watch the page", run: watch }] : []),
                // Add to my calendar (board "Prepare", P1a): its dates as a calendar file, in this folder.
                ...(tracked && (job.trackIds as Record<string, string> | undefined)?.[name]
                  ? [{
                      key: "c",
                      label: "c calendar file",
                      run: () =>
                        void pageText(`/api/applications/calendar.ics?${new URLSearchParams({ schedule: (job.trackIds as Record<string, string>)[name]! })}`)
                          .then((ics) => {
                            const file = path.join(process.cwd(), "golaam-dates.ics")
                            fs.writeFileSync(file, ics)
                            toast(true, `Saved ${file}: open it with your calendar (Google, Outlook, Apple, your phone).`)
                          })
                          .catch((e: Error) => toast(false, e.message)),
                    }]
                  : []),
                { key: "x", label: "x not for me", run: notForMe },
                ...(card.url ? [{ key: "o", label: "o open its page", run: () => openInBrowser(card.url) }] : []),
              ]
            : []),
        ]}
      />
    ))
  }

  async function readRoad(job: Record<string, unknown> | undefined) {
    if (!job) return
    const topic = String(job.topic ?? "")
    if (job.status !== "done") {
      const s = roadSummary(job) as { working: string }
      return api.ui.dialog.replace(() => <api.ui.DialogAlert title={topic} message={s.working} onConfirm={() => void show()} />)
    }
    let text: string
    try {
      text = await pageText(`/api/research/report?dir=${encodeURIComponent(String(job.dir))}`)
    } catch (e) {
      return toast(false, (e as Error).message)
    }
    // a: the chat gets the road by its file, as /research's reader does; the question is the person's.
    const ask = () => {
      api.ui.dialog.clear()
      setTimeout(() => {
        const editor = api.renderer.currentFocusedEditor as { insertText?: (t: string) => void } | null
        editor?.insertText?.(`Read my road "${topic}" (${String(job.report ?? "")}) and `)
      }, 50)
    }
    // Follow this road (step 2d): f, its dated steps into Activity → Coming and the phone; f again stops.
    const following = Boolean(job.follow)
    const follow = () =>
      void pageApi<{ ok: boolean; error?: string }>("POST", `/api/research/follow?${new URLSearchParams({ dir: String(job.dir), on: following ? "0" : "1" })}`)
        .then((a) => toast(a.ok, a.ok ? (following ? `Stopped following: ${topic}` : `Following: ${topic}. Reminders 30, 7 and 1 day before each dated step, in /activity and on your phone.`) : (a.error ?? "That did not work.")))
        .catch((e: Error) => toast(false, e.message))
        .finally(() => void show())
    api.ui.dialog.replace(() => (
      <ReportView
        api={api}
        title={`${topic} · road${following ? " · following" : ""}`}
        text={text}
        lines={reportLines(text) as { kind: string; text: string }[]}
        onBack={() => void show()}
        onAsk={ask}
        extras={job.road ? [{ key: "f", label: following ? "f stop following" : "f follow this road", run: follow }] : []}
      />
    ))
    api.ui.dialog.setSize("large")
  }
  /** The one box (step 2b): what you are after, in your own words. */
  function askBox(typed = "") {
    api.ui.dialog.replace(() => (
      <api.ui.DialogPrompt
        title="What are you after?"
        placeholder={`e.g. ${(ASK_EXAMPLES as string[]).join(" · ")}`}
        value={typed}
        onConfirm={(text) => (text.trim() ? void understand(text.trim(), []) : void show())}
        onCancel={() => void show()}
      />
    ))
  }
  type Answer = { question: string; answer: string; field: string }
  /** "Here is what I understood", from the model the terminal is set to. */
  async function understand(text: string, answers: Answer[]) {
    api.ui.dialog.clear()
    api.ui.toast({ variant: "info", message: "Understanding what you are after…" })
    const model = api.state.model
    let a: { ok: boolean; understood?: Record<string, unknown>; error?: string; runsOn?: string }
    try {
      a = await pageApi("POST", "/api/applications/understand", { text, answers, provider: model?.providerID, model: model?.modelID })
    } catch (e) {
      a = { ok: false, error: (e as Error).message }
    }
    if (!a.ok || !a.understood) {
      toast(false, a.error ?? "That did not work.")
      return askBox(text)
    }
    // A road runs on the model last chatted with, as every research run does; named as the server says.
    const rows = understoodOptions(a.understood, a.runsOn ? (prettyModelId(a.runsOn) as string) : (model?.name ?? ""))
    // The cursor starts on the first thing to do: a choice, else Start, else Change something.
    const first = rows.find((r) => r.value.act === "answer" || r.value.act === "start") ?? rows[rows.length - 1]!
    api.ui.dialog.replace(() => (
      <api.ui.DialogSelect
        title={applicationsTitle()}
        placeholder="enter picks · esc closes"
        options={rows}
        current={first.value}
        onSelect={(option) => {
          const act = option.value as CardAct
          if (act.act === "answer") return void understand(text, [...answers, { question: act.question, answer: act.answer, field: act.field }])
          if (act.act === "change") return askBox(text)
          if (act.act === "start" && act.send) {
            putInBox(act.send)
            setTimeout(() => typingBox?.submit(), 30)
          }
          // A road (step 2c) or options (step 4): a research run of that kind, through Research's own start route.
          if (act.act === "start" && act.run) {
            const run = act.run
            api.ui.dialog.clear()
            void pageApi<{ ok: boolean; job?: { topic: string }; error?: string }>("POST", `/api/research/start?${new URLSearchParams({ topic: run.topic, kind: run.kind, target: run.target })}`)
              .then((s) => (s.ok && s.job ? toast(true, `Started: ${s.job.topic}. /activity follows it; /applications has ${run.kind === "road" ? "the road" : "what it finds"} when it is done.`) : toast(false, s.error ?? "It did not start.")))
              .catch((e: Error) => toast(false, e.message))
          }
        }}
      />
    ))
    api.ui.dialog.setSize("large")
  }
  async function show() {
    // Reading only: a page that does not answer still leaves the commands.
    const [facts, you, jobs, tracking] = await Promise.all([
      pageApi<{ ok: boolean; facts?: JobFacts }>("GET", "/api/job-steps")
        .then((a) => (a.ok ? a.facts : undefined))
        .catch(() => undefined),
      readYou(),
      // Your roads (step 2c): research runs of kind "road", from Research's own list.
      pageApi<{ jobs?: Record<string, unknown>[] }>("GET", "/api/research")
        .then((a) => a.jobs ?? [])
        .catch(() => [] as Record<string, unknown>[]),
      // Tracking (step 4): one tracker, its rows in the page's words.
      pageApi<{ ok: boolean; rows?: TrackRow[] }>("GET", "/api/applications/tracking")
        .then((a) => (a.ok ? (a.rows ?? []) : []))
        .catch(() => [] as TrackRow[]),
    ])
    api.ui.dialog.replace(() => (
      <api.ui.DialogSelect
        title={applicationsTitle()}
        placeholder="search…"
        options={applicationsOptions(facts, you, jobs, tracking)}
        onSelect={(option) => {
          const row = option.value as Row
          if (row.from === "you") return void showYou()
          if (row.from === "ask") return askBox()
          if (row.from === "road") return void readRoad(jobs.find((j) => j.dir === row.dir))
          // A tracked card (from Tracking): its checklist first (board "Prepare"); else its search.
          if (row.from === "found" && row.tracked) return void checklist(jobs.find((j) => j.dir === row.dir), row.name ?? "", Boolean(row.watching))
          if (row.from === "found") return void readFound(jobs.find((j) => j.dir === row.dir), row.name ?? "", Boolean(row.watching))
          putInBox(commandOf(row))
        }}
        actions={[
          {
            command: "golaam.applications.page",
            title: "on the page",
            key: "ctrl+o",
            onTrigger: () => {
              api.ui.dialog.clear()
              openOnPage("jobs")
            },
          },
        ]}
      />
    ))
    api.ui.dialog.setSize("large")
  }
  api.keymap.registerLayer({
    commands: [
      {
        name: "golaam.applications",
        title: "Applications: Job search's steps and commands",
        category: "Golaam",
        namespace: "palette",
        slashName: "applications",
        run() {
          void show()
        },
      },
    ],
  })
}

function setupFilesDoor(api: TuiPluginApi) {
  const toast = (ok: boolean, message: string) => api.ui.toast({ variant: ok ? "success" : "error", message })
  const theme = () => api.theme.current
  const tone = { changed: () => theme().success, read: () => theme().info, given: () => theme().accent }
  async function show() {
    const route = api.route.current
    const sessionID = route.name === "session" ? (route.params?.sessionID as string | undefined) : undefined
    if (!sessionID) return api.ui.toast({ variant: "info", message: "Open a chat first: /files lists the files it read, was given or changed." })
    const chat = { sessionID, directory: api.state.session.get(sessionID)?.directory || api.state.path.directory }
    let answer: { ok: boolean; files: ChatFile[]; error?: string }
    try {
      answer = await pageApi("GET", `/api/chat-files?${filesQuery(chat)}`)
    } catch (e) {
      return toast(false, (e as Error).message)
    }
    if (!answer.ok) return toast(false, answer.error ?? "Golaam could not read this chat's files.")
    if (!answer.files.length) return api.ui.toast({ variant: "info", message: FILES_EMPTY })
    // The highlighted row is drawn in the row's own colour: a coloured tag on the highlight is hard to read.
    const [active, setActive] = createSignal<ChatFile | undefined>(answer.files[0])
    api.ui.dialog.replace(() => (
      <api.ui.DialogSelect
        title={filesTitle(answer.files.length)}
        placeholder="enter opens it · esc"
        options={fileRows(answer.files).map((row) => ({
          title: row.title,
          value: row.file,
          titleView: (
            <>
              <span style={{ fg: active() === row.file ? undefined : row.old ? theme().textMuted : tone[row.tag]() }}>{row.tag.padEnd(9)}</span>
              <span style={{ fg: active() === row.file || !row.old ? undefined : theme().textMuted }}>{row.title}</span>
            </>
          ),
          footer: row.footer || undefined,
        }))}
        onMove={(option) => setActive(option.value as ChatFile)}
        onSelect={(option) => {
          const file = option.value as ChatFile
          if (!file.path) return toast(false, "A pasted picture: there is no file to open.")
          void pageApi<{ ok: boolean; error?: string }>("POST", "/api/chat-files/open", openBody(file, chat))
            .then((a) => (a.ok ? api.ui.toast({ variant: "info", message: file.canOpen ? `Opened ${file.shown}` : `Shown in its folder: ${file.shown}` }) : toast(false, a.error ?? "That file did not open.")))
            .catch((e: Error) => toast(false, e.message))
        }}
      />
    ))
  }
  api.keymap.registerLayer({
    commands: [
      {
        name: "golaam.files",
        title: "Files in this chat: read, given or changed",
        category: "Golaam",
        namespace: "palette",
        slashName: "files",
        run() {
          void show()
        },
      },
    ],
  })
}

// ── Welcome back: where you left off, after an hour away (board "Batch 1", E) ──

const [welcome, setWelcome] = createSignal<{ away: string; lines: string[] }>()

/** Above the typing line, once; gone with your next message. */
function WelcomeNote(props: { api: TuiPluginApi }) {
  const theme = () => props.api.theme.current
  return (
    <Show when={welcome()}>
      {(w) => (
        <box paddingLeft={2} paddingBottom={1} flexDirection="column" flexShrink={0}>
          <text fg={theme().textMuted}>
            <span style={{ fg: theme().primary }}>● Welcome back</span> · {w().away}
          </text>
          <For each={w().lines}>
            {(line) => (
              <text fg={theme().textMuted} paddingLeft={2} flexShrink={1}>
                {line}
              </text>
            )}
          </For>
        </box>
      )}
    </Show>
  )
}

/**
 * Away is the window losing focus for an hour or more (the terminal tells when it
 * comes back); where a console never reports its focus, the first key after an
 * hour without one. The note is put together by the page's server from what is
 * saved (no model call): the chat, your last question, the answer, what finished.
 */
function setupWelcome(api: TuiPluginApi) {
  // An hour (E1b); GOLAAM_AWAY_MS shortens it for live checks only.
  const watch = awayWatch(Number(process.env.GOLAAM_AWAY_MS) || undefined)
  const back = (b: { since: number; away: number } | undefined) => {
    if (!b) return
    const route = api.route.current
    const sessionID = route.name === "session" ? (route.params?.sessionID as string | undefined) : undefined
    const query = new URLSearchParams({ since: String(b.since) })
    if (sessionID) {
      query.set("session", sessionID)
      const directory = api.state.session.get(sessionID)?.directory || api.state.path.directory
      if (directory) query.set("directory", directory)
    }
    pageApi<{ ok: boolean; chat: unknown; finished: number }>("GET", `/api/welcome?${query}`)
      .then((data) => {
        const lines = data.ok ? (welcomeLines(data as Parameters<typeof welcomeLines>[0], { terminal: true }) as string[] | null) : null
        if (lines) setWelcome({ away: awayText(b.away) as string, lines })
      })
      .catch(() => {})
  }
  const renderer = api.renderer as unknown as { on: (e: string, f: (...a: unknown[]) => void) => void; keyInput?: { on: (e: string, f: () => void) => void } }
  renderer.on("blur", () => watch.left(Date.now()))
  renderer.on("focus", () => back(watch.back(Date.now())))
  renderer.keyInput?.on("keypress", () => back(watch.key(Date.now())))
  api.event.on("session.status", (event) => {
    if (event.properties.status.type === "busy") setWelcome(undefined)
  })
}

// ── /stats: your usage at a glance (board "Batch 1", D; no money) ──

/** The card: Tab switches between the last 30 days and all time. */
function StatsCard(props: { api: TuiPluginApi; answers: Record<Period, StatsAnswer> }) {
  const theme = () => props.api.theme.current
  const [period, setPeriod] = createSignal<Period>("30")
  const s = () => props.answers[period()]
  onMount(() => {
    const off = props.api.keymap.registerLayer({
      priority: 200,
      bindings: [{ key: "tab", desc: "Last 30 days or all time", group: "Golaam", cmd: () => void setPeriod((p) => (p === "30" ? "all" : "30")) }],
    })
    onCleanup(off)
  })
  const tab = (p: Period, label: string) => (
    <text fg={period() === p ? theme().text : theme().textMuted} bg={period() === p ? theme().backgroundElement : undefined}>
      {` ${label} `}
    </text>
  )
  return (
    <box paddingLeft={2} paddingRight={2} paddingBottom={1} flexDirection="column">
      <box flexDirection="row" gap={1}>
        <text fg={theme().text} flexGrow={1}>
          <b>Your usage</b>
        </text>
        {tab("30", "last 30 days")}
        {tab("all", "all time")}
        <text fg={theme().textMuted}> (tab)</text>
      </box>
      <Show when={s()?.ok} fallback={<text fg={theme().error}>{s()?.error ?? "Golaam could not read your chats."}</text>}>
        <box flexDirection="row" gap={4} paddingTop={1}>
          <For each={numberParts(s())}>
            {([n, word]) => (
              <text fg={theme().textMuted}>
                <b>
                  <span style={{ fg: theme().text }}>{n}</span>
                </b>{" "}
                {word}
              </text>
            )}
          </For>
        </box>
        <box paddingTop={1} flexDirection="column">
          <text fg={theme().textMuted}>Active days, last 12 weeks</text>
          <For each={stripRows(s().strip ?? [])}>
            {(row) => (
              <text>
                <For each={row}>{(d) => <span style={{ fg: d === "●" ? theme().success : theme().textMuted }}>{d} </span>}</For>
              </text>
            )}
          </For>
        </box>
        <Show when={s().messages} fallback={<text fg={theme().textMuted}>Nothing yet in this period.</text>}>
          <box paddingTop={1} flexDirection="column">
            <box flexDirection="row">
              <text fg={theme().text} width={34}>
                <b>Models</b>
              </text>
              <text fg={theme().text}>
                <b>Tools</b>
              </text>
            </box>
            <For each={pairRows(s().models, s().tools)}>
              {(r) => (
                <box flexDirection="row">
                  <text fg={theme().text} width={26}>
                    {r.model}
                  </text>
                  <text fg={theme().textMuted} width={8}>
                    {r.share}
                  </text>
                  <text fg={theme().text} width={18}>
                    {r.tool}
                  </text>
                  <text fg={theme().textMuted}>{r.count}</text>
                </box>
              )}
            </For>
          </box>
        </Show>
      </Show>
      <box paddingTop={1}>
        <text fg={theme().textMuted}>esc closes</text>
      </box>
    </box>
  )
}

/** /stats (and the command list's "Your usage"): both periods asked at once, so Tab is instant. */
function setupStatsDoor(api: TuiPluginApi) {
  async function show() {
    let answers: Record<Period, StatsAnswer>
    try {
      const [last30, all] = await Promise.all([pageApi<StatsAnswer>("GET", statsQuery("30")), pageApi<StatsAnswer>("GET", statsQuery("all"))])
      answers = { "30": last30, all }
    } catch (e) {
      return api.ui.toast({ variant: "error", message: (e as Error).message })
    }
    api.ui.dialog.replace(() => <StatsCard api={api} answers={answers} />)
    api.ui.dialog.setSize("large")
  }
  api.keymap.registerLayer({
    commands: [
      {
        name: "golaam.stats",
        title: "Your usage: chats, messages, tokens, models, tools",
        category: "Golaam",
        namespace: "palette",
        slashName: "stats",
        run() {
          void show()
        },
      },
    ],
  })
}

// ── Ctrl+R: search what you sent, in place of the typing area (board "Batch 1", B) ──

/** Open while the search shows; the prompt hides (it keeps what you were typing). */
const [searchOpen, setSearchOpen] = createSignal(false)

/** The search: its line between the two rules, your messages under it, newest first. */
function SentSearch(props: { api: TuiPluginApi; onPick: (text: string) => void; onClose: () => void }) {
  const theme = () => props.api.theme.current
  const size = useTerminalDimensions()
  const [query, setQuery] = createSignal("")
  const [answer, setAnswer] = createSignal<SentAnswer>({ ok: true, total: 0, matches: [] })
  const [active, setActive] = createSignal(0)
  let asked = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  const ask = (q: string) => {
    const mine = ++asked
    pageApi<SentAnswer>("GET", historyQuery(q))
      .then((a) => {
        if (mine !== asked) return
        setAnswer(a.ok ? a : { ok: false, total: 0, matches: [] })
        setActive(0)
      })
      .catch((e: Error) => props.api.ui.toast({ variant: "error", message: e.message }))
  }
  const count = () => answer().matches.length
  const move = (by: number) => count() && setActive((i) => (i + by + count()) % count())
  // The keys go on the search box itself, as OpenCode's own dialogs bind theirs (ui/dialog-prompt.tsx):
  // a layer on the focused box wins over the box's own handling of Enter and the arrows.
  const [box, setBox] = createSignal<Renderable>()
  onMount(() => ask(""))
  onCleanup(() => clearTimeout(timer))
  createEffect(() => {
    const target = box()
    if (!target) return
    const off = props.api.keymap.registerLayer({
      target,
      priority: 1,
      bindings: [
        { key: "up", desc: "Previous message", group: "Golaam", cmd: () => move(-1) },
        { key: "down", desc: "Next message", group: "Golaam", cmd: () => move(1) },
        { key: "return", desc: "Put it in the box", group: "Golaam", cmd: () => answer().matches[active()] && props.onPick(answer().matches[active()].text) },
        { key: "escape", desc: "Back", group: "Golaam", cmd: () => props.onClose() },
      ],
    })
    onCleanup(off)
  })
  const rule = () => "─".repeat(Math.max(10, size().width - 4))
  return (
    <box flexDirection="column" width="100%" flexShrink={0}>
      <text fg={theme().borderSubtle}>{rule()}</text>
      <box flexDirection="row" paddingLeft={1}>
        <text fg={theme().primary} flexShrink={0}>
          search what you sent ›{" "}
        </text>
        <input
          flexGrow={1}
          onInput={(v: string) => {
            setQuery(v)
            clearTimeout(timer)
            timer = setTimeout(() => ask(v), 120)
          }}
          focusedBackgroundColor={theme().background}
          cursorColor={theme().primary}
          focusedTextColor={theme().text}
          placeholder="type a few letters"
          placeholderColor={theme().textMuted}
          ref={(r: Renderable & { focus: () => void; isDestroyed?: boolean }) => {
            setBox(r)
            setTimeout(() => !r.isDestroyed && r.focus(), 1)
          }}
        />
      </box>
      <text fg={theme().borderSubtle}>{rule()}</text>
      <For each={answer().matches.slice(0, 8)}>
        {(m, i) => {
          const row = () => rowParts(m, size().width - 8)
          const span = () => matchSpan(row().text, query())
          return (
            <box flexDirection="row" paddingLeft={1} backgroundColor={i() === active() ? theme().backgroundElement : undefined}>
              <text fg={theme().primary} flexShrink={0}>
                {i() === active() ? "› " : "  "}
              </text>
              <text fg={theme().text} flexGrow={1} flexShrink={1}>
                {span().before}
                <b>{span().match}</b>
                {span().after}
              </text>
              <text fg={theme().textMuted} flexShrink={0}>
                {"  "}
                {row().meta}
              </text>
            </box>
          )
        }}
      </For>
      <Show when={!count()}>
        <text fg={theme().textMuted} paddingLeft={3}>
          {query().trim() ? "Nothing you sent has that." : "Nothing sent yet."}
        </text>
      </Show>
      <box paddingTop={1} paddingLeft={1}>
        <text fg={theme().textMuted}>{hintLine(count(), answer().total)}</text>
      </box>
    </box>
  )
}

/** OpenCode's own prompt, as its slot gives it, with the search in its place while it is open. */
function PromptWithSearch(props: {
  api: TuiPluginApi
  sessionID?: string
  visible?: boolean
  disabled?: boolean
  onSubmit?: () => void
  refOut?: (ref: TuiPromptRef | undefined) => void
}) {
  let prompt: TuiPromptRef | undefined
  const back = (text?: string) => {
    setSearchOpen(false)
    if (text !== undefined) prompt?.set({ input: text, parts: [] })
    setTimeout(() => prompt?.focus(), 1)
  }
  return (
    <box flexDirection="column" width="100%">
      <Show when={searchOpen()}>
        <SentSearch api={props.api} onPick={(text) => back(text)} onClose={() => back()} />
      </Show>
      <props.api.ui.Prompt
        sessionID={props.sessionID}
        visible={(props.visible ?? true) && !searchOpen()}
        disabled={props.disabled}
        onSubmit={props.onSubmit}
        placeholder={props.sessionID && offRecordHere(props.api) ? OFF_WORDS.placeholder : undefined}
        ref={(r) => {
          if (r) typingBox = r
          else if (typingBox === prompt) typingBox = undefined
          prompt = r
          props.refOut?.(r)
        }}
        right={
          props.sessionID ? (
            <props.api.ui.Slot name="session_prompt_right" session_id={props.sessionID} />
          ) : (
            <props.api.ui.Slot name="home_prompt_right" />
          )
        }
      />
    </box>
  )
}

/** Ctrl+R (and the command list's "Search what you sent"), on the home screen and in a chat, never over a dialog. */
function setupHistorySearch(api: TuiPluginApi) {
  api.keymap.registerLayer({
    priority: 100,
    enabled: () => !api.ui.dialog.open && !searchOpen() && ["home", "session"].includes(api.route.current.name),
    commands: [
      {
        name: "golaam.history.search",
        title: "Search what you sent",
        category: "Golaam",
        namespace: "palette",
        run() {
          setSearchOpen(true)
        },
      },
    ],
    bindings: [{ key: golaamKey("golaam.history.search", GOLAAM_KEYS["golaam.history.search"]), cmd: "golaam.history.search" }],
  })
}

function ModeLine(props: { api: TuiPluginApi }) {
  const theme = () => props.api.theme.current
  const look = () => LOOK[mode()]
  return (
    <box width="100%" flexDirection="row" justifyContent="space-between" paddingLeft={1} paddingRight={1}>
      <text fg={theme().textMuted} wrapMode="none">
        <span style={{ fg: mode() === "default" ? theme().text : modeColour(props.api, mode()) }}>
          {(look().glyph ? `${look().glyph} ` : "") + look().label}
        </span>
        {` · ${look().hint.replace("shift+tab", golaamKey("golaam.mode.cycle", "shift+tab"))}`}
      </text>
      <text fg={theme().textMuted} wrapMode="none" flexShrink={0}>
        ? shortcuts
      </text>
    </box>
  )
}

/** "?" in an empty prompt opens the shortcuts, as in the old Golaam: the terminal's command list, every command with its key (its which-key panel is off, and switched on it adds a hint the board does not have). */
function setupShortcutsKey(api: TuiPluginApi) {
  const emptyPrompt = () => {
    if (api.ui.dialog.open) return false
    const route = api.route.current.name
    if (route !== "home" && route !== "session") return false
    const editor = api.renderer.currentFocusedEditor as { plainText?: string } | null
    return !!editor && (editor.plainText ?? "") === ""
  }
  api.keymap.registerLayer({
    priority: 100,
    enabled: emptyPrompt,
    commands: [
      {
        name: "golaam.shortcuts",
        title: "Shortcuts",
        category: "Golaam",
        run() {
          api.keymap.dispatchCommand("command.palette.show")
        },
      },
    ],
    bindings: [{ key: "?", cmd: "golaam.shortcuts" }],
  })
}

/**
 * Golaam's starting choices (defaults.ts), once the terminal's settings have loaded
 * (before then everything looks unset), and only those never made: the side panel
 * starts hidden; the user's own choice (ctrl+x b) is kept from then on.
 */
function setupFirstRun(api: TuiPluginApi) {
  createRoot((dispose) => {
    api.lifecycle.onDispose(dispose)
    createEffect(() => {
      if (!api.kv.ready) return
      for (const [key, value] of firstRunChoices((name) => api.kv.get(name))) api.kv.set(key, value)
    })
  })
}

/** /skin (and the command list's "Change Golaam's skin"): the theme list, Golaam's skins first, each previewed as you move. */
function setupSkinCommand(api: TuiPluginApi) {
  api.keymap.registerLayer({
    commands: [
      {
        name: "golaam.skin",
        title: "Change Golaam's skin",
        category: "Golaam",
        namespace: "palette",
        slashName: "skin",
        run() {
          api.keymap.dispatchCommand("theme.switch")
        },
      },
    ],
  })
}

/**
 * /memory (board 6, a door to the page): what Golaam remembers about you and this
 * project, read and changed through the page's memory route, so the terminal, the
 * page and the chats share one store. enter changes a fact, ctrl+d forgets (asked
 * once more, as on the page), ctrl+o opens Memory on the page (the instructions
 * are written there). This folder's notes only when it is one of Golaam's
 * projects (the page's workspaces); otherwise a row to make it one.
 */
function setupMemoryDoor(api: TuiPluginApi) {
  const toast = (ok: boolean, message: string) => api.ui.toast({ variant: ok ? "success" : "error", message })
  async function show(current?: MemoryRow) {
    const dir = api.state.path.directory
    let workspace: Workspace | undefined
    let id = ""
    let list: MemoryList
    try {
      const { workspaces } = await pageApi<{ workspaces: Workspace[] }>("GET", "/api/workspaces")
      workspace = workspaceFor(dir, workspaces)
      // About you is the same in every folder: one that is not a project reads it through Golaam's own.
      id = (workspace ?? workspaces.find((w) => w.isDefault) ?? workspaces[0])?.id ?? ""
      list = await pageApi<MemoryList>("GET", `/api/memory?workspace=${encodeURIComponent(id)}`)
    } catch (e) {
      api.ui.dialog.clear()
      toast(false, (e as Error).message)
      return
    }
    const send = async (body: Record<string, string>) => {
      const answer = await pageApi("POST", "/api/memory", { ...body, workspace: id }).catch((e: Error) => ({ change: { ok: false, message: e.message } }))
      const result = changeResult(answer)
      toast(result.ok, result.message)
      void show()
    }
    const write = (row: MemoryRow, title: string, value = "", placeholder?: string) =>
      api.ui.dialog.replace(() => (
        <api.ui.DialogPrompt
          title={title}
          value={value}
          placeholder={placeholder}
          onConfirm={(text) => {
            const body = memoryChange(row, row.kind === "fact" ? "change" : "new", text)
            if (body) void send(body)
            else void show(row)
          }}
          onCancel={() => void show(row)}
        />
      ))
    const forget = (row: MemoryRow) => {
      const body = memoryChange(row, "forget")
      if (!body || !("text" in row)) return
      api.ui.dialog.replace(() => (
        <api.ui.DialogConfirm title="Forget this?" message={row.text} onConfirm={() => void send(body)} onCancel={() => void show(row)} />
      ))
    }
    const pick = (row: MemoryRow) => {
      if (row.kind === "fact") return write(row, "Change what Golaam remembers", row.text)
      if (row.kind === "newFact") return write(row, "Remember about you", "", "a lasting fact, e.g. answers in short points")
      if (row.kind === "newNote") return write(row, `A note for ${workspace?.name}`, "", "e.g. tests run with bun test")
      if (row.kind === "note") return toast(false, "A project note can be forgotten (ctrl+d), not changed, as on the page.")
      // A skill (board 5.4): its words are several lines, changed on the page as the instructions are.
      if (row.kind === "skill") return toast(false, "Change how Golaam does it on the page (ctrl+o); forget it here (ctrl+d).")
      api.ui.dialog.replace(() => (
        <api.ui.DialogConfirm
          title="Make this folder a project?"
          message={`${dir}\nGolaam then keeps notes for it, and the page lists it.`}
          onConfirm={() =>
            void pageApi("POST", "/api/workspaces", { path: dir })
              .then(() => toast(true, `Golaam now keeps notes for ${path.basename(dir)}.`))
              .catch((e: Error) => toast(false, e.message))
              .finally(() => void show())
          }
          onCancel={() => void show(row)}
        />
      ))
    }
    api.ui.dialog.replace(() => (
      <api.ui.DialogSelect
        title="Memory"
        placeholder="enter change · type to search"
        options={memoryOptions(list, workspace, path.basename(dir))}
        current={current}
        onSelect={(option) => pick(option.value)}
        actions={[
          { command: "golaam.memory.forget", title: "forget", key: "ctrl+d", onTrigger: (option) => forget(option.value) },
          {
            command: "golaam.memory.page",
            title: "on the page",
            key: "ctrl+o",
            onTrigger: () => {
              api.ui.dialog.clear()
              openOnPage("settings:memory")
            },
          },
        ]}
      />
    ))
  }
  api.keymap.registerLayer({
    commands: [
      {
        name: "golaam.memory",
        title: "Memory: what Golaam remembers",
        category: "Golaam",
        namespace: "palette",
        slashName: "memory",
        run() {
          void show()
        },
      },
    ],
  })
}

/** The page's "One last look" (a background task asks first), laid out as the terminal's ask card (board 3): numbered answers. */
function LastLookCard(props: { api: TuiPluginApi; look: LastLook; onAnswer: (id: Answer["id"]) => void }) {
  const theme = () => props.api.theme.current
  const [selected, setSelected] = createSignal(0)
  const count = props.look.answers.length
  const move = (by: number) => setSelected((i) => (i + by + count) % count)
  onMount(() => {
    const off = props.api.keymap.registerLayer({
      priority: 200,
      bindings: [
        { key: "up", desc: "Previous answer", group: "Golaam", cmd: () => move(-1) },
        { key: "down", desc: "Next answer", group: "Golaam", cmd: () => move(1) },
        ...props.look.answers.map((a, i) => ({ key: String(i + 1), desc: a.label, group: "Golaam", cmd: () => props.onAnswer(a.id) })),
        { key: "return", desc: "Answer", group: "Golaam", cmd: () => props.onAnswer(props.look.answers[selected()].id) },
      ],
    })
    onCleanup(off)
  })
  return (
    <box paddingLeft={2} paddingRight={2} paddingBottom={1} flexDirection="column">
      <box flexDirection="row" justifyContent="space-between">
        <text fg={theme().text}>
          <b>One last look</b>
        </text>
        <text fg={theme().textMuted}>esc</text>
      </box>
      <text fg={theme().textMuted} flexShrink={1}>
        A background task wants to do this. Nothing happens until you decide.
      </text>
      <box paddingTop={1} flexDirection="column">
        <text fg={theme().text} flexShrink={1}>
          <b>{props.look.title}</b>
        </text>
        <text fg={theme().textMuted} flexShrink={1}>
          {props.look.from}
        </text>
      </box>
      <For each={props.look.fields}>
        {(field) => (
          <box flexDirection="row" paddingTop={1}>
            <text width={16} flexShrink={0} fg={theme().textMuted}>
              {field.label}
            </text>
            <text flexGrow={1} flexShrink={1} fg={theme().text}>
              {field.text}
            </text>
          </box>
        )}
      </For>
      <Show when={props.look.box}>
        {(box) => (
          <box paddingTop={1} flexDirection="column">
            <Show when={box().label}>
              <text fg={theme().textMuted}>{box().label}</text>
            </Show>
            <box backgroundColor={theme().backgroundElement} paddingLeft={1} paddingRight={1}>
              <text fg={theme().text} flexShrink={1}>
                {box().text}
              </text>
            </box>
          </box>
        )}
      </Show>
      <box flexDirection="column" paddingTop={1}>
        <For each={props.look.answers}>
          {(answer, index) => (
            <box
              flexDirection="row"
              backgroundColor={index() === selected() ? theme().backgroundElement : undefined}
              onMouseOver={() => setSelected(index())}
              onMouseUp={() => props.onAnswer(answer.id)}
            >
              <text width={3} flexShrink={0} fg={theme().textMuted}>
                {" " + (index() + 1)}
              </text>
              <text flexGrow={1} flexShrink={1} fg={index() === selected() ? theme().primary : theme().text}>
                {(index() === selected() ? "› " : "  ") + answer.label}
              </text>
            </box>
          )}
        </For>
      </box>
      <box paddingTop={1} flexDirection="column">
        <text fg={theme().textMuted} flexShrink={1}>
          {props.look.expiry}
        </text>
        <text fg={theme().textMuted} flexShrink={1}>
          {`↑↓ or 1–${count} to choose · enter to answer · esc to decide later`}
        </text>
      </box>
    </box>
  )
}

/**
 * /activity and /tasks (board 6, a door to the page): Golaam's background work
 * from the page's Activity. enter opens a run, or answers one that needs you
 * (One last look); ctrl+s stops (asked first, as on the page), ctrl+r picks an
 * interrupted one up again, ctrl+o opens Activity on the page. Read when
 * opened and after each change.
 */
function setupActivityDoor(api: TuiPluginApi) {
  const toast = (ok: boolean, message: string) => api.ui.toast({ variant: ok ? "success" : "error", message })
  /** `read`: what was read a moment ago, when nothing was changed since (back from a look or a cancel): the list comes back at once. */
  async function show(current?: ActivityRow, read?: { today: Today; home: string }) {
    let today: Today
    let home = ""
    try {
      if (read) {
        ;({ today, home } = read)
        // The alert or confirm calling back clears the dialogs right after: show the list once it has.
        await new Promise((resolve) => setTimeout(resolve, 0))
      } else {
        const [activity, workspaces, tracking] = await Promise.all([
          pageApi<Today>("GET", "/api/activity"),
          pageApi<{ home?: string }>("GET", "/api/workspaces"),
          // What Golaam follows (board "One Golaam", step 2): Tracking's own rows.
          pageApi<{ rows?: Today["open"] }>("GET", "/api/applications/tracking").catch(() => ({ rows: [] })),
        ])
        today = { ...activity, open: tracking.rows ?? [] }
        home = workspaces.home ?? ""
      }
    } catch (e) {
      api.ui.dialog.clear()
      toast(false, (e as Error).message)
      return
    }
    const same = { today, home }
    const find = (row: ActivityRow) => (row.kind === "item" || row.kind === "review" ? today.items.find((i) => i.id === (row.kind === "item" ? row.id : row.itemId)) : undefined)
    const run = (route: string, body: unknown, done: string, back?: ActivityRow) =>
      void pageApi("POST", route, body)
        .then(() => toast(true, done))
        .catch((e: Error) => toast(false, e.message))
        .finally(() => void show(back))
    /** A note to a running research (board "Steer a research run"), then back to the list. */
    const steer = (item: Item, row: ActivityRow, action: "more" | "skip" | "write" | "stop") => {
      const send = (text = "", said: string) =>
        void pageApi("POST", `/api/research/steer?${new URLSearchParams({ id: item.id, action, ...(text ? { text } : {}) })}`)
          .then(() => toast(true, said))
          .catch((e: Error) => toast(false, e.message))
          .finally(() => void show(row, same))
      if (action === "write") return send("", `${(item.live as { kind?: string } | undefined)?.kind === "paper" ? "Writing the rest now" : "Writing the report now"}: ${item.title}`)
      if (action === "stop") return stop(row)
      if (action === "more")
        return api.ui.dialog.replace(() => (
          <api.ui.DialogPrompt
            title="Also look at"
            placeholder="what else it should look at"
            description={() => (
              <text fg={api.theme.current.textMuted} flexShrink={1}>
                {"Searched in its next round, weighed like the rest."}
              </text>
            )}
            onConfirm={(text) => (text.trim() ? send(text.trim(), `It will also look at: ${text.trim()}`) : void show(row, same))}
            onCancel={() => void show(row, same)}
          />
        ))
      const sites = steerSites(item.live, item.steer) as string[]
      if (!sites.length) return toast(false, "No sites yet.")
      api.ui.dialog.replace(() => (
        <api.ui.DialogSelect
          title="Skip which site?"
          placeholder="its pages are not read, and any it read are left out"
          options={sites.map((site) => ({ title: site, value: site }))}
          onSelect={(option) => send(option.value, `Skipping ${option.value}`)}
        />
      ))
    }
    const stop = (row: ActivityRow) => {
      const item = find(row)
      if (!item?.canStop) return toast(false, "Only a running one can be stopped.")
      api.ui.dialog.replace(() => (
        <api.ui.DialogConfirm
          title="Stop it?"
          message={`${item.title}\n${item.kind === "research" ? "No report is written; what it read stays in its card." : "What it made so far is kept."}`}
          onConfirm={() => run(`/api/activity/tasks/${encodeURIComponent(item.taskId ?? item.id)}/stop`, {}, `Stopped: ${item.title}`, row)}
          onCancel={() => void show(row, same)}
        />
      ))
    }
    const resume = (row: ActivityRow) => {
      const item = find(row)
      if (!item?.canResume) return toast(false, "Only an interrupted task can be picked up again.")
      run(`/api/activity/tasks/${encodeURIComponent(item.id)}/resume`, {}, `Picked up again: ${item.title}`, row)
    }
    const answer = (row: Extract<ActivityRow, { kind: "review" }>) => {
      const item = find(row)
      const review = item?.reviews.find((r) => r.id === row.reviewId)
      if (!item || !review) return void show()
      const look = lastLook(item, review, home)
      const route = `/api/activity/tasks/${encodeURIComponent(row.taskId)}/reviews/${encodeURIComponent(row.reviewId)}`
      const said = (id: Answer["id"]) => (id === "decline" ? `Not done: ${look.title}` : `Approved: ${look.title}`)
      const card = () => {
        api.ui.dialog.replace(() => (
          <LastLookCard
            api={api}
            look={look}
            onAnswer={(id) => {
              if (id === "page") {
                api.ui.dialog.clear()
                return openOnPage("activity")
              }
              if (id !== "edit") return run(route, answerBody(id), said(id))
              api.ui.dialog.replace(() => (
                <api.ui.DialogPrompt
                  title="What it will run"
                  value={look.full ?? ""}
                  onConfirm={(text) => (text.trim() ? run(route, answerBody("edit", text.trim()), said("edit")) : card())}
                  onCancel={card}
                />
              ))
            }}
          />
        ))
        api.ui.dialog.setSize("large")
      }
      card()
    }
    /** A paper draft's outline (board "Paper draft"): changed with the page's own outline code, sent with "Write it". */
    const outlineView = (item: Item, row: ActivityRow, at = "write") => {
      const o = outlineDraft(item.id, item.live) as OutlineView
      let moved = false
      api.ui.dialog.replace(
        () => (
          <api.ui.DialogSelect
            title={`Outline · ${o.title}`}
            placeholder="enter on a section changes it · esc back"
            options={outlineOptions(o)}
            current={at}
            onSelect={(option) => {
              moved = true
              const v = option.value
              if (v === "write") {
                return void pageApi("POST", `/api/research/steer?${new URLSearchParams({ id: item.id, action: "outline", text: JSON.stringify(o) })}`)
                  .then(() => {
                    forgetOutline(item.id)
                    toast(true, `Writing it, section by section: ${item.title}`)
                  })
                  .catch((e: Error) => toast(false, e.message))
                  .finally(() => void show(row, same))
              }
              if (v === "add") {
                editOutline(item.id, item.live, { add: true })
                return outlineView(item, row, `s${o.sections.length}`)
              }
              sectionView(item, row, Number(v.slice(1)))
            }}
          />
        ),
        () => {
          if (!moved) setTimeout(() => void show(row, same), 0)
        },
      )
      api.ui.dialog.setSize("large")
    }
    const sectionView = (item: Item, row: ActivityRow, i: number) => {
      const o = outlineDraft(item.id, item.live) as OutlineView
      const s = o.sections[i]!
      const back = (at = i) => outlineView(item, row, `s${at}`)
      const ask = (title: string, value: string, change: (text: string) => object) =>
        api.ui.dialog.replace(() => (
          <api.ui.DialogPrompt title={title} value={value} onConfirm={(text) => (editOutline(item.id, item.live, change(text.trim())), back())} onCancel={() => back()} />
        ))
      let picked = false
      api.ui.dialog.replace(
        () => (
        <api.ui.DialogSelect
          title={`${i + 1} ${s.title}`}
          placeholder={s.covers || "what it covers: not said yet"}
          options={sectionActions(i, o.sections.length)}
          onSelect={(option) => {
            picked = true
            if (option.value === "rename") return ask("Rename the section", s.title, (text) => ({ title: [i, text || s.title] }))
            if (option.value === "covers") return ask("What it covers", s.covers, (text) => ({ covers: [i, text] }))
            if (option.value === "up") {
              editOutline(item.id, item.live, { up: i })
              return back(i - 1)
            }
            editOutline(item.id, item.live, { remove: i })
            back(Math.max(0, i - 1))
          }}
        />
        ),
        // Esc: back to the outline (board "Paper draft"), not out of it.
        () => {
          if (!picked) setTimeout(() => back(), 0)
        },
      )
    }
    const pick = (row: ActivityRow) => {
      if (row.kind === "review") return answer(row)
      // What Golaam noticed (board "One Golaam", step 1): seen; what the desk tells opens Golaam's chat on the page.
      if (row.kind === "open") {
        const r = today.open?.[row.index]
        if (!r) return void show()
        const extras = [
          ...(openClosable(r) ? [{ key: "x", label: "x close it", run: () => run(`/api/activity/follow/${encodeURIComponent(r.ref!.schedule!)}/close`, {}, `Closed: ${r.name}`) }] : []),
          { key: "o", label: "o on the page", run: () => { api.ui.dialog.clear(); openOnPage("activity") } },
        ]
        api.ui.dialog.replace(() => <ReportView api={api} title={r.name} text="" lines={openDetail(r)} onBack={() => void show(row, same)} extras={extras} />)
        api.ui.dialog.setSize("large")
        return
      }
      if (row.kind === "notice") {
        void pageApi("POST", "/api/activity/notices/seen", { ids: [row.id] }).catch(() => {})
        api.ui.dialog.clear()
        return openOnPage(row.desk ? "golaam" : "activity")
      }
      if (row.kind === "coming") return api.ui.toast({ variant: "info", message: "What runs when is changed on the Next page (ctrl+o)." })
      const item = find(row)
      if (!item) return
      // A paper draft's outline waiting for you (board "Paper draft"): the outline as a list.
      if (outlineWaiting(item)) return outlineView(item, row)
      // A running Research run: its live card, in the reader (board "Research live card"), and its keys (board "Steer a research run").
      const live = liveDetail(item)
      if (live) {
        const extras = liveKeys(item).map((k) => ({ key: k.key, label: k.label, run: () => steer(item, row, k.action) }))
        api.ui.dialog.replace(() => <ReportView api={api} title={item.title} text="" lines={live} onBack={() => void show(row, same)} extras={extras} />)
        api.ui.dialog.setSize("large")
        return
      }
      // What a run nobody watched changed (board 5.1): its list, each with its Undo.
      if (trailOptions(item, home).length) return trailView(item, row)
      api.ui.dialog.replace(() => <api.ui.DialogAlert title={item.title} message={itemDetail(item, home)} onConfirm={() => void show(row, same)} />)
    }
    /** A run's changes (board 5.1): enter undoes one (a file changed since asks first); ctrl+u undoes all that can be. */
    const trailView = (item: Item, row: ActivityRow) => {
      const route = `/api/activity/tasks/${encodeURIComponent(item.id)}/undo`
      const undo = (n: number, force = false) =>
        void pageApi("POST", `${route}?n=${n}${force ? "&force=1" : ""}`)
          .then((answer) => {
            const ask = (answer as { ask?: string } | undefined)?.ask
            if (ask) {
              api.ui.dialog.replace(() => <api.ui.DialogConfirm title="Changed since the run" message={ask} onConfirm={() => undo(n, true)} onCancel={() => trailView(item, row)} />)
              return
            }
            toast(true, "Undone.")
            void show(row)
          })
          .catch((e: Error) => {
            toast(false, e.message)
            trailView(item, row)
          })
      const can = (item.trail ?? []).filter((r) => r.undo === "can").length
      const all = () => {
        if (!can) return toast(false, "Nothing here can be undone.")
        api.ui.dialog.replace(() => (
          <api.ui.DialogConfirm
            title="Undo all that can be?"
            message={`Undo ${can} change${can === 1 ? "" : "s"} this run made? A file changed since the run is left for you to choose.`}
            onConfirm={() =>
              void pageApi("POST", `${route}?all=1`)
                .then((answer) => {
                  const a = answer as { undone?: number; asked?: number }
                  toast(true, `Undone: ${a.undone ?? 0}.${a.asked ? ` ${a.asked} changed after the run: undo each to choose.` : ""}`)
                })
                .catch((e: Error) => toast(false, e.message))
                .finally(() => void show(row))
            }
            onCancel={() => trailView(item, row)}
          />
        ))
      }
      api.ui.dialog.replace(() => (
        <api.ui.DialogSelect
          title={`${item.title} · what it changed`}
          placeholder="enter undo · ctrl+u undo all · type to search"
          options={trailOptions(item, home)}
          onSelect={(option) => {
            if (option.value === 0) {
              api.ui.dialog.replace(() => <api.ui.DialogAlert title={item.title} message={itemDetail(item, home)} onConfirm={() => trailView(item, row)} />)
              return
            }
            const change = (item.trail ?? []).find((r) => r.n === option.value)
            if (change?.undo !== "can") return toast(false, option.description?.split(" · ").pop() ?? "This cannot be undone.")
            undo(option.value)
          }}
          actions={[{ command: "golaam.activity.undoall", title: "undo all", key: "ctrl+u", onTrigger: () => all() }]}
        />
      ))
    }
    api.ui.dialog.replace(() => (
      <api.ui.DialogSelect
        title="Activity"
        placeholder="enter open / answer · type to search"
        options={activityOptions(today)}
        current={current}
        onSelect={(option) => pick(option.value)}
        actions={[
          { command: "golaam.activity.stop", title: "stop", key: "ctrl+s", onTrigger: (option) => stop(option.value) },
          { command: "golaam.activity.resume", title: "resume", key: "ctrl+r", onTrigger: (option) => resume(option.value) },
          {
            command: "golaam.activity.page",
            title: "on the page",
            key: "ctrl+o",
            onTrigger: () => {
              api.ui.dialog.clear()
              openOnPage("activity")
            },
          },
        ]}
      />
    ))
    // Wide, as board 6 draws it: what each run is doing fits on its row.
    api.ui.dialog.setSize("large")
  }
  api.keymap.registerLayer({
    commands: [
      {
        name: "golaam.activity",
        title: "Activity: Golaam's background work",
        category: "Golaam",
        namespace: "palette",
        slashName: "activity",
        slashAliases: ["tasks"],
        run() {
          void show()
        },
      },
    ],
  })
}

/** A sign-in with a code (ChatGPT Plus/Pro, GitHub Copilot): the code, where to enter it; it notices by itself when you are done. */
function CodeSignIn(props: { api: TuiPluginApi; label: string; from: string; uri: string; code: string }) {
  const theme = () => props.api.theme.current
  onMount(() => {
    const off = props.api.keymap.registerLayer({
      priority: 200,
      bindings: [{ key: "return", desc: "Open the sign-in page", group: "Golaam", cmd: () => openInBrowser(props.uri) }],
    })
    onCleanup(off)
  })
  return (
    <box paddingLeft={2} paddingRight={2} paddingBottom={1} flexDirection="column">
      <box flexDirection="row" justifyContent="space-between">
        <text fg={theme().text}>
          <b>{`Sign in to ${props.label}`}</b>
        </text>
        <text fg={theme().textMuted}>esc</text>
      </box>
      <box paddingTop={1}>
        <text fg={theme().text} flexShrink={1}>
          {codeText(props.from, props.uri)}
        </text>
      </box>
      <box paddingTop={1} flexDirection="row">
        <box backgroundColor={theme().backgroundElement} paddingLeft={2} paddingRight={2}>
          <text fg={theme().primary}>
            <b>{props.code}</b>
          </text>
        </box>
      </box>
      <box paddingTop={1}>
        <text fg={theme().textMuted}>{"enter opens the page in your browser · esc stops waiting"}</text>
      </box>
    </box>
  )
}

/**
 * /accounts, /provider, /login, /logout (board 6, a door to the page): the sign-ins
 * and keys of Settings › Accounts & models, through the page's routes, in its
 * words (accounts-door.ts). enter signs in (a code, or Claude's token) or out;
 * ctrl+d removes a key (asked first, naming all it stops); ctrl+o opens Accounts
 * & models on the page, where ChatGPT Web, local models and every other provider
 * are set up. A change restarts the engine; the terminal stays attached
 * (routes/opencode.mjs restart keeps the port).
 */
function setupAccountsDoor(api: TuiPluginApi) {
  const toast = (ok: boolean, message: string) => api.ui.toast({ variant: ok ? "success" : "error", message })
  const page = () => {
    api.ui.dialog.clear()
    openOnPage("settings:accounts")
  }
  /** onAdded: from the fallback card ("Add a provider or key…"): where to go once a provider or key is added, or not. */
  // The setup's lists, opened from the four ways at the top (set by setupFirstSetupDoor; none with the setup off).
  let openGroup: ((group: "free" | "pay" | "local" | "more") => void) | undefined
  let catalogCount: number | undefined
  async function show(current?: AccountsRow, onAdded?: (added: boolean) => void, addFirst = false, way?: SetupWay) {
    const done = (added: boolean) => (onAdded ? onAdded(added) : void show())
    let claude = false
    let accounts: Account[] = []
    let keys: KeyRow[] = []
    try {
      const [plan, connections] = await Promise.all([
        pageApi<{ connected?: boolean }>("GET", "/api/claude-plan"),
        pageApi<{ accounts: Account[]; keys: KeyRow[] }>("GET", "/api/connections"),
      ])
      claude = Boolean(plan.connected)
      accounts = connections.accounts ?? []
      keys = connections.keys ?? []
    } catch (e) {
      api.ui.dialog.clear()
      toast(false, (e as Error).message)
      return
    }
    const run = (call: Promise<unknown>, done: string, back?: AccountsRow) =>
      void call
        .then(() => toast(true, done))
        .catch((e: Error) => toast(false, e.message))
        .finally(() => void show(back))
    const claudeRow = () => {
      if (claude)
        return api.ui.dialog.replace(() => (
          <api.ui.DialogConfirm
            title="Remove Claude (your plan)?"
            message="Remove takes the token off this computer and Claude out of the picker."
            onConfirm={() => run(pageApi("DELETE", "/api/claude-plan"), "Claude (your plan) removed.", { kind: "claude" })}
            onCancel={() => void show({ kind: "claude" })}
          />
        ))
      void claudeSignIn()
    }
    /**
     * Claude (your plan)'s Sign in (board 2026-12-04, choice A): the page's server runs
     * Claude's own sign-in with Golaam's copy of Claude Code and catches the token; the
     * browser opens Claude's page. The one box takes the code Claude's page shows when it
     * cannot come back by itself, or a token. esc stops the sign-in.
     */
    const claudeSignIn = async () => {
      const back = { kind: "claude" as const }
      const DONE = "Claude (your plan) is in the Provider picker now."
      let first: ClaudeSignInState
      try {
        first = await pageApi<ClaudeSignInState>("POST", "/api/claude-plan/sign-in")
      } catch (e) {
        toast(false, (e as Error).message)
        return void show(back)
      }
      const [words, setWords] = createSignal(claudeSignInText(first))
      let waiting = first.status !== "failed"
      const finish = () => {
        waiting = false
        api.ui.dialog.clear()
        toast(true, DONE)
        if (onAdded) return onAdded(true)
        void show(back)
      }
      api.ui.dialog.replace(
        () => (
          <api.ui.DialogPrompt
            title="Claude (your plan)"
            placeholder={CLAUDE_CODE_PLACEHOLDER}
            description={() => (
              <text fg={api.theme.current.textMuted} flexShrink={1}>
                {words()}
              </text>
            )}
            onConfirm={(value) => {
              const code = value.trim()
              if (!code) return
              void pageApi<ClaudeSignInState>("POST", "/api/claude-plan/sign-in/code", { code })
                .then((state) => {
                  if (state.status === "done") return finish()
                  if (state.error || state.message) return toast(false, (state.error || state.message)!)
                  setWords(claudeSignInText(state))
                })
                .catch((e: Error) => toast(false, e.message))
            }}
            onCancel={() => (onAdded ? onAdded(false) : api.ui.dialog.clear())}
          />
        ),
        () => {
          if (!waiting) return
          waiting = false
          void pageApi("DELETE", "/api/claude-plan/sign-in").catch(() => {})
        },
      )
      while (waiting) {
        await new Promise((resolve) => setTimeout(resolve, 2000))
        if (!waiting) return
        const state = await pageApi<ClaudeSignInState>("GET", "/api/claude-plan/sign-in").catch(
          (e: Error): ClaudeSignInState => ({ status: "failed", message: e.message }),
        )
        if (state.status === "done") return finish()
        setWords(claudeSignInText(state))
        // Stopped or failed: the box stays for a token; esc goes back.
        if (state.status === "failed" || state.status === "idle") waiting = false
      }
    }
    const signIn = async (account: Account) => {
      const back = { kind: "account" as const, id: account.id }
      const step = (s: string) => pageApi("POST", "/api/connections/signin", { account: account.id, step: s })
      let started: { verificationUri?: string; userCode?: string }
      try {
        started = await step("start")
      } catch (e) {
        toast(false, (e as Error).message)
        return void show(back)
      }
      if (!started.verificationUri || !started.userCode) return void show(back)
      let waiting = true
      api.ui.dialog.replace(
        () => <CodeSignIn api={api} label={account.label} from={account.codeFrom ?? "GitHub"} uri={started.verificationUri!} code={started.userCode!} />,
        () => {
          if (!waiting) return
          waiting = false
          void step("cancel").catch(() => {})
        },
      )
      while (waiting) {
        await new Promise((resolve) => setTimeout(resolve, 3000))
        if (!waiting) return
        const check = await step("check").catch((e: Error) => ({ ok: false, status: "failed", message: e.message }))
        if (check.status === "waiting") continue
        waiting = false
        toast(check.status === "done", webSignInText(check.message) || "The sign-in stopped. Sign in again for a new code.")
        return onAdded ? onAdded(check.status === "done") : void show(back)
      }
    }
    const signOut = (account: Account) =>
      api.ui.dialog.replace(() => (
        <api.ui.DialogConfirm
          title={`Sign out of ${account.label}?`}
          message="Golaam forgets this sign-in on this computer. Its chats stop until you sign in again, or use a key if you have one."
          onConfirm={() => run(pageApi("POST", "/api/connections/signout", { account: account.id }), `Signed out of ${account.label}.`)}
          onCancel={() => void show({ kind: "account", id: account.id })}
        />
      ))
    const addKey = (row: Pick<KeyRow, "label" | "keys" | "keyPage">, prompts = keyPrompts(row)) => {
      const [next, ...rest] = prompts
      if (!next) return done(false)
      api.ui.dialog.replace(() => (
        <api.ui.DialogPrompt
          title={next.title}
          placeholder={next.placeholder}
          description={next.where ? () => <text fg={api.theme.current.textMuted}>{next.where}</text> : undefined}
          onConfirm={(value) => {
            if (!value.trim()) return done(false)
            // At once, in the page's words: saving restarts the engine (~10 s of nothing, found live 2026-12-14).
            toast(true, SAVING_KEY_WORDS)
            void pageApi("POST", "/api/connections/key", { name: next.name, value: value.trim() })
              .then(() => (rest.length ? addKey(row, rest) : (toast(true, `${row.label}: saved.`), done(true))))
              .catch((e: Error) => (toast(false, e.message), done(false)))
          }}
          onCancel={() => done(false)}
        />
      ))
    }
    const removeKey = (value: AccountsRow) => {
      const row = value.kind === "key" ? keys.find((k) => k.id === value.id) : undefined
      if (!row) return toast(false, "Only a saved key can be removed here.")
      const asked = removeKeyQuestion(keys, row)
      api.ui.dialog.replace(() => (
        <api.ui.DialogConfirm
          title={asked.title}
          message={asked.message}
          onConfirm={() =>
            run(
              row.signOut
                ? pageApi("POST", "/api/connections/catalog-signout", { provider: row.provider })
                : (asked.names ?? []).reduce<Promise<unknown>>((p, name) => p.then(() => pageApi("POST", "/api/connections/remove", { name })), Promise.resolve()),
              `${row.label} is removed.`,
            )
          }
          onCancel={() => void show(value)}
        />
      ))
    }
    /** The page's Add a provider: every provider the engine knows; a sign-in goes to its sign-in, the rest to the key form (Golaam's one keys file). */
    const addProvider = async () => {
      let catalog: CatalogEntry[]
      try {
        catalog = (await pageApi<{ providers: CatalogEntry[] }>("GET", "/api/connections/catalog")).providers ?? []
      } catch (e) {
        toast(false, (e as Error).message)
        return onAdded ? onAdded(false) : void show({ kind: "addKey" })
      }
      // Closed without picking one (esc): back where it came from (the fallback card, its message waiting).
      let moved = false
      api.ui.dialog.replace(
        () => (
        <api.ui.DialogSelect
          title="Add a provider or key"
          placeholder="type to search every provider"
          options={addOptions(catalog, keys)}
          onSelect={(option) => {
            moved = true
            const add = option.value
            if (add.kind === "own") return page()
            if (add.kind === "key") {
              const row = keys.find((k) => k.id === add.id)
              return row ? addKey(row) : undefined
            }
            const entry = catalog.find((e) => e.id === add.id)
            if (!entry) return
            if (entry.how === "account") {
              const account = accounts.find((a) => a.id === entry.account)
              if (account && accountAction(account) === "code") return void signIn(account)
              return toast(true, `${entry.name} is signed in under Sign-ins.`)
            }
            if (entry.keys.every((key) => key.set)) return toast(true, `${entry.name} is connected already; ctrl+d in the list removes it.`)
            addKey({ label: entry.name, keys: entry.keys, keyPage: entry.keyPage })
          }}
        />
        ),
        () => {
          if (!moved && onAdded) onAdded(false)
        },
      )
      api.ui.dialog.setSize("large")
    }
    /**
     * A provider's keys (board "Several keys, compared"): enter on a key replaces
     * it, "+ another key…" adds one (a name if you like); ctrl+d removes one,
     * ctrl+r names it, ctrl+o the page. Golaam's key pool keeps them
     * (routes/key-pool.mjs): fill first, a resting key skipped.
     */
    const poolScreen = async (row: KeyRow, current?: PoolRow): Promise<void> => {
      const provider = row.provider!
      let list: { canHaveMore?: boolean; keys?: PoolKey[] }
      try {
        list = await pageApi("GET", `/api/keys/pool?provider=${encodeURIComponent(provider)}`)
      } catch (e) {
        toast(false, (e as Error).message)
        return void show({ kind: "key", id: row.id })
      }
      // A provider that cannot take another key keeps the old row: forget it.
      if (!list.canHaveMore) return removeKey({ kind: "key", id: row.id })
      const keysOf = list.keys ?? []
      const again = (keep?: PoolRow) => void poolScreen(row, keep)
      const post = (action: string, body: object, said: string, keep?: PoolRow) =>
        void pageApi("POST", `/api/keys/pool/${action}`, { provider, ...body })
          .then(() => toast(true, said))
          .catch((e: Error) => toast(false, e.message))
          .finally(() => again(keep))
      const keyOf = (value: PoolRow) => (value.kind === "key" ? keysOf.find((k) => k.env === value.env) : undefined)
      const add = () =>
        api.ui.dialog.replace(() => (
          <api.ui.DialogPrompt
            title={`${row.label}: another key`}
            placeholder="paste it here"
            onConfirm={(value) =>
              value.trim()
                ? api.ui.dialog.replace(() => (
                    <api.ui.DialogPrompt
                      title="A name for it, if you like"
                      placeholder="work, personal… (enter to skip)"
                      onConfirm={(label) => post("add", { value: value.trim(), label: label.trim() }, `${row.label}: key saved${label.trim() ? ` as "${label.trim()}"` : ""}.`)}
                      onCancel={() => post("add", { value: value.trim() }, `${row.label}: key saved.`)}
                    />
                  ))
                : again({ kind: "add" })
            }
            onCancel={() => again({ kind: "add" })}
          />
        ))
      const replace = (key: PoolKey) =>
        api.ui.dialog.replace(() => (
          <api.ui.DialogPrompt
            title={`${row.label}: replace ${key.label} (····${key.last4})`}
            placeholder="paste the new key here"
            onConfirm={(value) => (value.trim() ? post("replace", { env: key.env, value: value.trim() }, `${row.label}: ${key.label} replaced.`, { kind: "key", env: key.env }) : again({ kind: "key", env: key.env }))}
            onCancel={() => again({ kind: "key", env: key.env })}
          />
        ))
      const forget = (value: PoolRow) => {
        const key = keyOf(value)
        if (!key) return
        const asked = removePoolKeyQuestion(row.label, key)
        api.ui.dialog.replace(() => (
          <api.ui.DialogConfirm title={asked.title} message={asked.message} onConfirm={() => post("remove", { env: key.env }, `${row.label}: ${key.label} removed.`)} onCancel={() => again(value)} />
        ))
      }
      const rename = (value: PoolRow) => {
        const key = keyOf(value)
        if (!key) return
        api.ui.dialog.replace(() => (
          <api.ui.DialogPrompt
            title={`A name for ${key.label} (····${key.last4})`}
            placeholder={`work, personal… (empty: key ${key.n})`}
            value={key.label.startsWith("key ") ? "" : key.label}
            onConfirm={(label) => post("name", { env: key.env, label: label.trim() }, label.trim() ? `Named "${label.trim()}".` : `Back to key ${key.n}.`, value)}
            onCancel={() => again(value)}
          />
        ))
      }
      const tone = (t: string) => (t === "answering" ? api.theme.current.success : t === "resting" ? api.theme.current.warning : api.theme.current.textMuted)
      // esc: back to Accounts & models (after the dialog has closed: see the fallback card's `later`).
      let moved = false
      api.ui.dialog.replace(
        () => (
          <api.ui.DialogSelect
            title={row.label}
            placeholder="enter replace · type to search"
            options={poolOptions(keysOf, (at: number) => shortWhen(at)).map((o) => ({
              title: o.title,
              value: o.value,
              // A span, as OpenCode's own lists colour this note (dialog-mcp.tsx): a text box here crashes the terminal.
              footer: o.status ? <span style={{ fg: tone(o.status.tone) }}>{o.status.text}</span> : undefined,
            }))}
            current={current}
            onSelect={(option) => {
              moved = true
              const key = keyOf(option.value)
              return key ? replace(key) : add()
            }}
            actions={[
              { command: "golaam.keys.forget", title: "forget a key", key: "ctrl+d", onTrigger: (option) => ((moved = true), forget(option.value)) },
              { command: "golaam.keys.name", title: "name it", key: "ctrl+r", onTrigger: (option) => ((moved = true), rename(option.value)) },
              { command: "golaam.keys.page", title: "on the page", key: "ctrl+o", onTrigger: () => ((moved = true), page()) },
            ]}
          />
        ),
        () => {
          if (!moved) setTimeout(() => void show({ kind: "key", id: row.id }), 0)
        },
      )
      api.ui.dialog.setSize("large")
    }
    if (addFirst) return void addProvider()
    // The first setup (first-setup-door.ts): one way, straight to its own dialog, then back to the setup.
    if (way) {
      if (way.kind === "add") return void addProvider()
      if (way.kind === "claude") return void claudeSignIn()
      if (way.kind === "key") {
        const row = keys.find((k) => k.id === way.id)
        // Chosen in the setup: its key is asked for even if one is saved (a refused one is replaced here).
        return row ? addKey(row, keyPrompts(row, true)) : done(false)
      }
      const account = accounts.find((a) => a.id === way.id)
      if (account && accountAction(account) === "code") return void signIn(account)
      return done(false)
    }
    const pick = (value: AccountsRow) => {
      if (value.kind === "group") return openGroup?.(value.group)
      if (value.kind === "claude") return claudeRow()
      if (value.kind === "addKey") return void addProvider()
      if (value.kind === "key") {
        // A chat provider of one key name: its keys (several keys for one provider).
        const row = keys.find((k) => k.id === value.id)
        if (row?.provider && row.group === "Chat models" && row.keys.length === 1 && !row.signOut) return void poolScreen(row)
        return removeKey(value)
      }
      const account = accounts.find((a) => a.id === value.id)
      if (!account) return
      const action = accountAction(account)
      if (action === "code") return void signIn(account)
      if (action === "signOut") return signOut(account)
      if (action === "page") return page()
      toast(false, `Signing out of ${account.label} is not offered yet, on the page either.`)
    }
    api.ui.dialog.replace(() => (
      <api.ui.DialogSelect
        title="Accounts & models"
        // Board "First run, nothing connected": with nothing that can answer, why the list is open.
        lead={accountsLead(claude, accounts, keys)}
        placeholder="enter sign in / sign out · type to search"
        options={[...(openGroup ? accountsGroupRows(claude, accounts, keys, catalogCount) : []), ...accountsOptions(claude, accounts, keys)]}
        current={current}
        onSelect={(option) => pick(option.value)}
        actions={[
          { command: "golaam.accounts.forget", title: "forget a key", key: "ctrl+d", onTrigger: (option) => removeKey(option.value) },
          { command: "golaam.accounts.page", title: "on the page", key: "ctrl+o", onTrigger: page },
        ]}
      />
    ))
    api.ui.dialog.setSize("large")
  }
  api.keymap.registerLayer({
    commands: [
      {
        name: "golaam.accounts",
        title: "Accounts & models: sign in and out, keys",
        category: "Golaam",
        namespace: "palette",
        slashName: "accounts",
        // /connect too: OpenCode's own connect window is closed in the Golaam terminal (OPENCODE_CONNECT_COMMAND), one door.
        slashAliases: ["provider", "login", "logout", "connect"],
        run() {
          void show()
        },
      },
    ],
  })
  // First run (board "First run, nothing connected"): OpenCode opens this list when it has no provider, but it
  // can try before this plugin has loaded, when the command does not exist yet (measured: the engine listed no
  // provider at any time, and the list opened in one run of three). So, once, as the plugin loads: with nothing
  // that can answer, the list opens, saying why. A second open (OpenCode's) only replaces it.
  void (async () => {
    // With the first setup on, it opens instead (first-setup-door.ts), saying the same and more.
    if (FIRST_SETUP_ON) return
    try {
      const [plan, connections] = await Promise.all([
        pageApi<{ connected?: boolean }>("GET", "/api/claude-plan"),
        pageApi<{ accounts: Account[]; keys: KeyRow[] }>("GET", "/api/connections"),
      ])
      if (accountsLead(Boolean(plan.connected), connections.accounts ?? [], connections.keys ?? []).length) void show()
    } catch {
      // Nothing to say yet: the list still opens by /accounts, and the page says it too.
    }
  })()
  // The fallback card's "Add a provider or key…": straight to Add a provider, then back to the card.
  return {
    addFromCard: (onAdded: (added: boolean) => void) => void show(undefined, onAdded, true),
    connectFor: (way: SetupWay, onAdded: (added: boolean) => void) => void show(undefined, onAdded, false, way),
    show: (current?: AccountsRow) => void show(current),
    setGroups: (open: typeof openGroup, count?: number) => {
      openGroup = open
      if (count !== undefined) catalogCount = count
    },
  }
}

/**
 * The first setup (board "First setup, today vs new" v2, page 3; words in first-setup-door.ts): step 1 Choose
 * your AI (the four groups; every key and sign-in through Accounts & models' own dialogs), step 2 About you
 * (into Golaam's memory, as the page's), step 3 the setup report in the reader. Opens by itself once, as the
 * plugin loads, while nothing can answer (in place of Accounts & models), and on /setup-golaam after that.
 */
function setupFirstSetupDoor(
  api: TuiPluginApi,
  accountsDoor: {
    connectFor: (way: SetupWay, onAdded: (added: boolean) => void) => void
    addFromCard: (onAdded: (added: boolean) => void) => void
    show: (current?: AccountsRow) => void
    setGroups: (open: (group: "free" | "pay" | "local" | "more") => void, count?: number) => void
  },
  report: (command: "setup-golaam" | "update-golaam", words?: string, back?: () => void, title?: string) => Promise<void>,
) {
  const toast = (ok: boolean, message: string) => api.ui.toast({ variant: ok ? "success" : "error", message })
  let catalogCount: number | undefined
  // Board "Setup on one road" (C1 A): a list opened from Accounts & models' four ways goes back there (esc, or
  // once something is connected), never on to About you; its dialogs are titled as Accounts & models.
  let home: (() => void) | undefined
  const titled = (what: string) => (home ? `Accounts & models · ${what}` : `${SETUP_TITLE(1)} · ${what}`)
  // `fresh`: read the lists again (after a key or a sign-in); esc back draws at once from the last read.
  const up = (group: SetupGroup["kind"], fresh = false) => (home ? home() : void step1({ kind: group } as SetupGroup, fresh))
  const onward = () => (home ? home() : step2())
  async function lists() {
    const [plan, connections] = await Promise.all([
      pageApi<{ connected?: boolean }>("GET", "/api/claude-plan"),
      pageApi<{ accounts: Account[]; keys: KeyRow[] }>("GET", "/api/connections"),
    ])
    if (catalogCount === undefined)
      catalogCount = await pageApi<{ providers?: unknown[] }>("GET", "/api/connections/catalog")
        .then((r) => r.providers?.length)
        .catch(() => undefined)
    accountsDoor.setGroups(fromAccounts, catalogCount)
    return { claude: Boolean(plan.connected), accounts: connections.accounts ?? [], keys: connections.keys ?? [] }
  }
  /** A dialog that, closed by esc (not by moving on), goes back a step. */
  function select<V>(props: { title: string; lead?: string[]; options: Option<V>[]; current?: V; pick: (value: V) => void; back?: () => void }) {
    let moved = false
    api.ui.dialog.replace(
      () => (
        <api.ui.DialogSelect
          title={props.title}
          lead={props.lead}
          placeholder={props.back ? "enter picks · esc back" : SETUP_PLACEHOLDER}
          options={props.options}
          current={props.current}
          onSelect={(option) => {
            moved = true
            props.pick(option.value)
          }}
        />
      ),
      () => {
        if (!moved && props.back) setTimeout(props.back, 0)
      },
    )
    api.ui.dialog.setSize("large")
  }
  let last: Awaited<ReturnType<typeof lists>> | undefined
  /**
   * Step 1. Back from a list by esc (`fresh` false: nothing changed) it comes at once with what it read last time;
   * reading again took ~2 s of blank screen (found live 2026-12-14).
   */
  async function step1(current?: SetupGroup, fresh = true) {
    home = undefined
    let now: Awaited<ReturnType<typeof lists>>
    try {
      now = !fresh && last ? last : await lists()
    } catch (e) {
      return toast(false, (e as Error).message)
    }
    last = now
    select<SetupGroup>({
      title: SETUP_TITLE(1),
      lead: SETUP_LEAD,
      options: groupOptions(now.claude, now.accounts, now.keys, catalogCount),
      current,
      pick: (group) => {
        if (group.kind === "continue") return step2()
        if (group.kind === "free") return free(now.keys)
        if (group.kind === "pay") return pay(now.claude, now.accounts)
        if (group.kind === "local") return local(now.accounts)
        accountsDoor.addFromCard((added) => (added ? step2() : void step1({ kind: "more" })))
      },
    })
  }
  function free(keys: KeyRow[], current?: SetupWay) {
    select<SetupWay>({
      title: titled("Free"),
      options: freeOptions(keys),
      current,
      back: () => up("free"),
      pick: (way) => accountsDoor.connectFor(way, (added) => (added && way.kind === "key" ? void check(way.id) : up("free", true))),
    })
  }
  /** The one check a saved key gets (board E), in the page's words; it works: step 2. */
  async function check(id: string) {
    const way = freeWay(id)
    const who = way?.who ?? way?.name ?? id
    toast(true, `Saved. Asking ${who} once, to see that it answers…`)
    const row = (await lists().catch(() => null))?.keys.find((k) => k.id === id)
    const provider = row?.provider ?? id
    const answer = await pageApi<{ results?: Record<string, { ok?: boolean; ms?: number; words?: string }> }>(
      "POST",
      `/api/connections/check?${new URLSearchParams({ only: provider })}`,
    ).catch(() => null)
    const result = answer?.results?.[provider]
    toast(Boolean(result?.ok), checkWords(who, result))
    if (result?.ok) return onward()
    up("free", true)
  }
  function pay(claude: boolean, accounts: Account[]) {
    select<SetupWay>({
      title: titled("I already pay for an AI"),
      options: payOptions(claude, accounts),
      back: () => up("pay"),
      pick: (way) => accountsDoor.connectFor(way, (added) => (added ? onward() : up("pay", true))),
    })
  }
  async function local(accounts: Account[]) {
    const row = accounts.find((a) => a.id === "local")
    // The page's words for each model (how it runs here) and this computer (board "models for this computer").
    const [list, here] = row?.connected
      ? await Promise.all([
          pageApi<{ models?: unknown[]; fits?: Record<string, { fit?: string; words?: string }> | null }>("GET", "/api/models?provider=ollama").catch(() => null),
          pageApi<{ computer?: { line?: string } }>("GET", "/api/local-models").catch(() => null),
        ])
      : [null, null]
    const models = (list?.models ?? []).map(String)
    const ready = Boolean(row?.connected && models.length)
    select<"models" | "back" | "page">({
      title: titled("On this computer"),
      lead: localLines(row, models, { computer: here?.computer?.line ?? "", fits: list?.fits ?? {} }),
      options: [
        ...(ready ? [{ title: "Pick an Ollama model", value: "models" as const, description: "· opens /models" }] : [{ title: "How to get Ollama ↗", value: "page" as const, description: "· ollama.com/download" }]),
        { title: "‹ Choose another way", value: "back" as const },
      ],
      back: () => up("local", true),
      pick: (what) => {
        if (what === "back") return up("local", true)
        if (what === "page") {
          openInBrowser("https://ollama.com/download")
          return void local(accounts)
        }
        api.ui.dialog.clear()
        api.keymap.dispatchCommand("model.list")
      },
    })
  }
  /** One of Accounts & models' four ways (board "Setup on one road"): the setup's own list, coming back there. */
  async function fromAccounts(group: "free" | "pay" | "local" | "more") {
    home = () => {
      home = undefined
      accountsDoor.show({ kind: "group", group })
    }
    let now: Awaited<ReturnType<typeof lists>>
    try {
      now = await lists()
    } catch (e) {
      return toast(false, (e as Error).message)
    }
    last = now
    if (group === "free") return free(now.keys)
    if (group === "pay") return pay(now.claude, now.accounts)
    if (group === "local") return void local(now.accounts)
    accountsDoor.addFromCard(() => home?.())
  }
  /** Step 2: a few lines about you, kept in Golaam's memory (the page's POST /api/memory); esc skips. */
  function step2() {
    api.ui.dialog.replace(() => (
      <api.ui.DialogPrompt
        title={`${SETUP_TITLE(2)} · About you`}
        placeholder="Your name, what you do, and how you like answers."
        description={() => (
          <text fg={api.theme.current.textMuted} flexShrink={1}>
            Optional. Golaam keeps it in its memory, for every chat; /memory changes it. esc skips.
          </text>
        )}
        onConfirm={(value) => {
          const lines = aboutLines(value) as string[]
          void (async () => {
            try {
              for (const text of lines) await pageApi("POST", "/api/memory", { op: "remember", text, workspace: "golaam" })
              if (lines.length) toast(true, "Golaam will remember that.")
            } catch (e) {
              toast(false, (e as Error).message)
            }
            void step3()
          })()
        }}
        onCancel={() => void step3()}
      />
    ))
  }
  /** Step 3: what this computer has for Golaam, the /setup-golaam report as before. */
  const step3 = () => report("setup-golaam", "", () => api.ui.dialog.clear(), `${SETUP_TITLE(3)} · Ready`)
  // Once, as the plugin loads: with nothing that can answer, the setup opens (the page does the same).
  void (async () => {
    try {
      const now = await lists()
      if (accountsLead(now.claude, now.accounts, now.keys).length) void step1()
    } catch {
      // Nothing to say yet: /setup-golaam still opens it.
    }
  })()
  // Accounts & models' four ways, from the start (their count comes with the first read of the lists).
  accountsDoor.setGroups(fromAccounts)
  return () => void step1()
}

/** The fallback card as drawn (board "Fallback, compared"): numbered rows; a greyed one says why and is not picked. */
function FallbackCard(props: { api: TuiPluginApi; card: FallbackCardInfo; onPick: (row: CardRow) => void }) {
  const theme = () => props.api.theme.current
  const rows = cardChoices(props.card)
  const live = rows.flatMap((row, i) => (row.greyed ? [] : [i]))
  const [selected, setSelected] = createSignal(live[0] ?? 0)
  const move = (by: number) => setSelected((i) => live[(live.indexOf(i) + by + live.length) % live.length])
  const pick = (i: number) => {
    const row = rows[i]
    if (!row) return
    if (row.greyed) return props.api.ui.toast({ variant: "info", message: `${row.label}: ${row.note}` })
    props.onPick(row)
  }
  onMount(() => {
    const off = props.api.keymap.registerLayer({
      priority: 200,
      bindings: [
        { key: "up", desc: "Previous choice", group: "Golaam", cmd: () => move(-1) },
        { key: "down", desc: "Next choice", group: "Golaam", cmd: () => move(1) },
        ...rows.slice(0, 9).map((row, i) => ({ key: String(i + 1), desc: row.label, group: "Golaam", cmd: () => pick(i) })),
        { key: "return", desc: "Choose", group: "Golaam", cmd: () => pick(selected()) },
      ],
    })
    onCleanup(off)
  })
  return (
    <box paddingLeft={2} paddingRight={2} paddingBottom={1} flexDirection="column">
      <box flexDirection="row" justifyContent="space-between">
        <text fg={theme().warning} flexShrink={1}>
          <b>{`${props.card.failedLabel} could not answer`}</b>
        </text>
        <text fg={theme().textMuted}>esc</text>
      </box>
      <text fg={theme().textMuted} flexShrink={1}>
        {props.card.cause}
      </text>
      <text fg={theme().text} flexShrink={1}>
        Your message was not answered. Nothing has been switched — choose what to do:
      </text>
      <box flexDirection="column" paddingTop={1}>
        <For each={rows}>
          {(row, index) => (
            <box
              flexDirection="row"
              backgroundColor={index() === selected() ? theme().backgroundElement : undefined}
              onMouseOver={() => !row.greyed && setSelected(index())}
              onMouseUp={() => pick(index())}
            >
              <text width={3} flexShrink={0} fg={theme().textMuted}>
                {" " + (index() + 1)}
              </text>
              <text width={2} flexShrink={0} fg={theme().primary}>
                {index() === selected() ? "›" : " "}
              </text>
              <text flexGrow={1} flexShrink={1} fg={row.greyed ? theme().textMuted : theme().text}>
                {index() === selected() ? <b>{row.label}</b> : row.label}
              </text>
              <Show when={row.note}>
                <text flexShrink={0} paddingLeft={2} fg={theme().textMuted}>
                  {row.note}
                </text>
              </Show>
            </box>
          )}
        </For>
      </box>
      <box paddingTop={1} flexDirection="column">
        <For each={cardNotes()}>
          {(note) => (
            <text fg={theme().textMuted} flexShrink={1}>
              {note}
            </text>
          )}
        </For>
      </box>
    </box>
  )
}

/**
 * The fallback card in the Next terminal (board "Fallback, compared", A2 and
 * B2). When the chat on screen fails (after OpenCode's own retries), Golaam
 * says what can answer instead (POST /api/terminal/fallback) and the card asks:
 * nothing is switched by itself. A pick is sent again by Golaam (the failed
 * message taken back first) and becomes the terminal's model (api.model.set),
 * as in the old Golaam. "Add a provider or key…" opens /accounts' list while
 * the message waits; the card then comes back with what was added. A chat the
 * page owns has the page's card instead.
 */
function setupFallbackCard(api: TuiPluginApi, accounts: { addFromCard: (onAdded: (added: boolean) => void) => void }) {
  type Card = FallbackCardInfo & { ok?: boolean; error?: string; none?: boolean; page?: boolean }
  type Sent = { ok?: boolean; error?: string; sent?: boolean; provider?: string; model?: string }
  const shown = () => {
    const route = api.route.current
    return route.name === "session" ? (route.params?.sessionID as string | undefined) : undefined
  }
  const post = (route: string, body: object) =>
    pageApi<Card & Sent>("POST", route, body).catch((e: Error) => ({ ok: false, error: e.message }) as Card & Sent)
  // Esc closes a dialog after its onClose has run: a card shown again from there waits a tick.
  const later = (fn: () => void) => void setTimeout(fn, 0)
  const cards = oneCardPerChat()

  const ask = (sessionID: string, card: FallbackCardInfo) => {
    const cancel = () => {
      cards.release(sessionID)
      void post("/api/terminal/fallback/answer", { sessionID, choice: { kind: "cancel" } })
    }
    const send = async (choice: Record<string, unknown>, label: string) => {
      api.ui.dialog.clear()
      cards.release(sessionID)
      const sent = await post("/api/terminal/fallback/answer", { sessionID, choice })
      if (!sent?.ok) return api.ui.toast({ variant: "error", message: sent?.error ?? "Golaam could not send it again." })
      if (!sent.sent) return api.ui.toast({ variant: "error", message: "Nothing was sent: Golaam had no message waiting from this chat." })
      // Your pick becomes your model from now on (the old Golaam's rule 7); said only when the terminal took it (one it knows).
      const kept = choice.kind !== "retry" && !!sent.provider && !!sent.model && api.model.set({ providerID: sent.provider, modelID: sent.model })
      api.ui.toast({ variant: "success", message: kept ? `Sent again on ${label}; it is your model from now on.` : `Sent again on ${label}.` })
    }
    const typed = (back: () => void) =>
      api.ui.dialog.replace(() => (
        <api.ui.DialogPrompt
          title={`A ${card.currentProviderName} model`}
          placeholder="the model id, as the provider names it"
          onConfirm={(text) => (text.trim() ? void send({ kind: "model", model: text.trim() }, `${card.currentProviderName} · ${text.trim()}`) : back())}
          onCancel={() => later(back)}
        />
      ))
    const models = () => {
      let moved = false
      api.ui.dialog.replace(
        () => (
          <api.ui.DialogSelect
            title={`Another ${card.currentProviderName} model (${card.models?.length ?? 0})`}
            placeholder="type to search"
            options={[{ title: "Type a model id…", value: "" }, ...(card.models ?? []).map((m) => ({ title: m, value: m }))]}
            onSelect={(option) => {
              moved = true
              if (option.value) return void send({ kind: "model", model: option.value }, `${card.currentProviderName} · ${option.value}`)
              typed(models)
            }}
          />
        ),
        () => {
          if (!moved) later(show)
        },
      )
      api.ui.dialog.setSize("large")
    }
    const show = () => {
      let moved = false
      api.ui.dialog.replace(
        () => (
          <FallbackCard
            api={api}
            card={card}
            onPick={(row) => {
              moved = true
              if (row.kind === "switch") return void send({ kind: "switch", provider: row.provider, model: row.model }, row.label)
              if (row.kind === "retry") return void send({ kind: "retry" }, card.currentProviderName)
              if (row.kind === "model") return models()
              if (row.kind === "add")
                return accounts.addFromCard(async () => {
                  const again = await post("/api/terminal/fallback/refresh", { sessionID })
                  if (again?.ok && !again.none) card = again
                  later(show)
                })
              api.ui.dialog.clear()
              cancel()
            }}
          />
        ),
        () => {
          if (!moved) cancel()
        },
      )
      api.ui.dialog.setSize("large")
    }
    show()
  }

  api.event.on("session.error", async (event) => {
    const sessionID = event.properties.sessionID
    const error = event.properties.error
    if (!pageUrl || !sessionID || sessionID !== shown()) return
    if (error && typeof error === "object" && error.name === "MessageAbortedError") return
    if (!cards.claim(sessionID)) return
    const card = await post("/api/terminal/fallback", { sessionID, error: error ?? null })
    if (!card?.ok || card.none || card.page || !card.failedLabel || sessionID !== shown()) return cards.release(sessionID)
    ask(sessionID, card)
  })
}

/**
 * Under a finished answer (the transcript's message_footer slot), when it was
 * not the provider's first key that answered: "m1 · 9s · work key" (board
 * "Several keys, compared", B1). Golaam's key pool knows which key served the
 * message the answer answers; nothing is drawn otherwise.
 */
const keyLines = new Map<string, Promise<string | null>>()
function AnswerKeyLine(props: { api: TuiPluginApi; parentID: string; model: string; duration: number }) {
  const [key, setKey] = createSignal<string | null>(null)
  onMount(() => {
    if (!pageUrl || !props.parentID) return
    let asked = keyLines.get(props.parentID)
    if (!asked) {
      asked = pageApi<{ key?: string | null }>("GET", `/api/keys/pool/used?message=${encodeURIComponent(props.parentID)}`)
        .then((a) => a.key ?? null)
        .catch(() => null)
      keyLines.set(props.parentID, asked)
      if (keyLines.size > 500) keyLines.delete(keyLines.keys().next().value!)
    }
    void asked.then(setKey)
  })
  return (
    // Always a box (empty until the key is known): a slot left with nothing in it crashed the terminal (measured).
    <box paddingLeft={3}>
      <Show when={key()}>
        {(name) => <text fg={props.api.theme.current.textMuted}>{answerKeyLine(props.model, props.duration, name())}</text>}
      </Show>
    </box>
  )
}

/** A live card source's dot colour: strong, fair, weak; left out; not read. */
function liveDot(theme: TuiPluginApi["theme"]["current"], kind: string) {
  if (kind === "src-strong") return theme.success
  if (kind === "src-fair") return theme.info
  if (kind === "src-weak") return theme.warning
  if (kind === "src-unread") return theme.error
  return theme.textMuted
}

/**
 * A report to read in the terminal (board 6: "read the report here"), scrolling. A research
 * report comes as lines (board "Reading a research report", R3a: report.mjs reportLines):
 * headings in gold, bullets, the source numbers kept, the sources as "site — title" with the
 * address under it. Other reports (/insights, /setup-golaam) stay plain text.
 */
function ReportView(props: {
  api: TuiPluginApi
  title: string
  text: string
  lines?: { kind: string; text: string; note?: string }[]
  onBack: () => void
  onAsk?: () => void
  extra?: { key: string; label: string; run: () => void }
  /** More keys of its own (board "Steer a research run": a running research's four). */
  extras?: { key: string; label: string; run: () => void }[]
}) {
  const keys = () => [...(props.extra ? [props.extra] : []), ...(props.extras ?? [])]
  const theme = () => props.api.theme.current
  const size = useTerminalDimensions()
  let scroll: ScrollBoxRenderable | undefined
  onMount(() => {
    const off = props.api.keymap.registerLayer({
      priority: 200,
      bindings: [
        { key: "up", desc: "Up", group: "Golaam", cmd: () => scroll?.scrollBy(-1) },
        { key: "down", desc: "Down", group: "Golaam", cmd: () => scroll?.scrollBy(1) },
        { key: "pageup", desc: "Page up", group: "Golaam", cmd: () => scroll && scroll.scrollBy(-scroll.height) },
        { key: "pagedown", desc: "Page down", group: "Golaam", cmd: () => scroll && scroll.scrollBy(scroll.height) },
        { key: "home", desc: "Top", group: "Golaam", cmd: () => scroll?.scrollTo(0) },
        { key: "end", desc: "End", group: "Golaam", cmd: () => scroll && scroll.scrollTo(scroll.scrollHeight) },
        { key: "return", desc: "Back to the list", group: "Golaam", cmd: () => props.onBack() },
        ...(props.onAsk ? [{ key: "a", desc: "Ask about it in this chat", group: "Golaam", cmd: () => props.onAsk?.() }] : []),
        ...keys().map((k) => ({ key: k.key, desc: k.label, group: "Golaam", cmd: () => k.run() })),
      ],
    })
    onCleanup(off)
  })
  return (
    <box paddingLeft={2} paddingRight={2} paddingBottom={1} flexDirection="column" height={Math.max(8, Math.floor(size().height * 0.7) - 2)}>
      <box flexDirection="row" justifyContent="space-between" flexShrink={0}>
        <text fg={theme().text} flexShrink={1}>
          <b>{props.title}</b>
        </text>
        <text fg={theme().textMuted}>esc</text>
      </box>
      <scrollbox ref={(element: ScrollBoxRenderable) => (scroll = element)} flexGrow={1} paddingTop={1}>
        <Show
          when={props.lines}
          fallback={
            <text fg={theme().text} flexShrink={1}>
              {props.text}
            </text>
          }
        >
          {(lines) => (
            // One column clear of the scroll bar: a line's last character sat under it ("[1" for "[1]").
            <box flexDirection="column" paddingRight={1}>
              <For each={lines()}>
                {(line) =>
                  line.kind === "heading" ? (
                    <text fg={theme().primary} paddingTop={1}>
                      <b>{line.text}</b>
                    </text>
                  ) : line.kind === "sub" || line.kind === "tablehead" ? (
                    <text fg={theme().text}>
                      <b>{line.text}</b>
                    </text>
                  ) : line.kind === "you" ? (
                    // What you asked of a running research (board "Steer a research run").
                    <text fg={theme().primary} flexShrink={1}>
                      {line.text}
                    </text>
                  ) : line.kind === "dim" ? (
                    <text fg={theme().textMuted} flexShrink={1}>
                      {line.text}
                    </text>
                  ) : line.kind.startsWith("src-") ? (
                    // A source on a run's live card (board "Research live card"): its dot is how far it is trusted.
                    <text fg={line.kind === "src-out" ? theme().textMuted : theme().text} flexShrink={1}>
                      <span style={{ fg: liveDot(theme(), line.kind) }}>{"● "}</span>
                      {line.text}
                      <span style={{ fg: theme().textMuted }}>{` ${line.note ?? ""}`}</span>
                    </text>
                  ) : line.kind === "url" ? (
                    // A source's address, a real link (board "Report in its card"): ctrl+click opens it.
                    <text fg={theme().info} flexShrink={1}>
                      {"    "}
                      <a href={line.text.trim()}>{line.text.trim()}</a>
                    </text>
                  ) : (
                    <text fg={theme().text} flexShrink={1}>
                      {line.text || " "}
                    </text>
                  )
                }
              </For>
            </box>
          )}
        </Show>
      </scrollbox>
      <box flexShrink={0} paddingTop={1}>
        <text fg={theme().textMuted}>{["↑↓ pgup pgdn to read", props.onAsk ? "a ask about it in this chat" : "", ...keys().map((k) => k.label), "enter back", "esc close"].filter(Boolean).join(" · ")}</text>
      </box>
    </box>
  )
}

/**
 * /research (board 6; the user's choice (b), 2026-10-08): start a background
 * research run and read its reports, through the page's research routes, in
 * its words (research-door.ts). Runs in progress are watched in /activity only.
 * enter reads a report here (or a failed run's reason); ctrl+d deletes a run
 * (the page's question); ctrl+o opens Reach on the page.
 */
function setupResearchDoor(api: TuiPluginApi) {
  const toast = (ok: boolean, message: string) => api.ui.toast({ variant: ok ? "success" : "error", message })
  // Runs started from this terminal, until their report is ready: the terminal says so then (the old terminal printed it).
  const watched = new Map<string, string>() // job folder -> topic
  const toldOutline = new Set<string>()
  // The look a document was last saved in (board "Save as PDF, Word or Markdown"), first next time.
  let lastLook = "academic"
  let watching: ReturnType<typeof setInterval> | undefined
  const watch = () => {
    if (watching) return
    watching = setInterval(async () => {
      const jobs = await pageApi<{ jobs: ResearchJob[] }>("GET", "/api/research").then((a) => a.jobs ?? []).catch(() => undefined)
      for (const [dir, topic] of watched) {
        const job = jobs?.find((j) => j.dir === dir)
        // A paper draft's outline waiting for you (board "Paper draft"): said once.
        const note = job ? outlineNote(job, toldOutline) : ""
        if (note) toast(true, note)
        if (!job || job.status === "running") continue
        watched.delete(dir)
        if (job.status === "done") toast(true, `Report ready: ${topic}. /research to read it.`)
        else if (job.status === "stopped") toast(true, `Research stopped: ${topic}.`)
        else toast(false, `Research did not finish: ${topic}. ${(job.error ?? "").split("\n")[0]}`.trim())
      }
      if (!watched.size) {
        clearInterval(watching)
        watching = undefined
      }
    }, 15_000)
  }
  api.lifecycle.onDispose(() => watching && clearInterval(watching))
  /** Starts a run in the background, through the page's research (the same as /research in the page's chat box). */
  async function begin(topic: string, depth: "quick" | "proper", own: { links?: string[]; files?: string[]; lastYear?: boolean; academic?: boolean; place?: string; kind?: Kind; style?: string } = {}) {
    // The chat it is typed in: refused there when off the record (board "Off the record" v3, T6a).
    const route = api.route.current
    const chat = route.name === "session" ? (route.params?.sessionID as string | undefined) : undefined
    try {
      const started = await pageApi<{ job?: { dir?: string } }>("POST", startPath(topic, depth, own) + (chat ? `&session=${encodeURIComponent(chat)}` : ""))
      if (started.job?.dir) {
        watched.set(started.job.dir, topic)
        watch()
      }
      toast(true, `Researching: ${topic}. /activity shows it; you will hear when the report is ready.`)
      return true
    } catch (e) {
      toast(false, (e as Error).message)
      return false
    }
  }
  async function show(current?: ResearchRow) {
    let jobs: ResearchJob[]
    try {
      jobs = (await pageApi<{ jobs: ResearchJob[] }>("GET", "/api/research")).jobs ?? []
    } catch (e) {
      api.ui.dialog.clear()
      toast(false, (e as Error).message)
      return
    }
    // The library (board "After a research is done"): what typing found inside the reports, older runs too.
    let found: ResearchJob[] = []
    let searched = ""
    const [rows, setRows] = createSignal(researchOptions(jobs))
    const search = (q: string) => {
      searched = q.trim()
      if (searched.length < 2) {
        found = []
        return setRows(researchOptions(jobs))
      }
      const asked = searched
      void pageApi<{ matches?: ResearchJob[] }>("GET", `/api/research/search?q=${encodeURIComponent(asked)}`)
        .then((a) => {
          if (asked !== searched) return
          found = a.matches ?? []
          setRows(researchOptions(jobs, Date.now(), found, asked))
        })
        .catch(() => {})
    }
    const find = (row: ResearchRow) => (row.kind === "job" ? (jobs.find((j) => j.dir === row.dir) ?? found.find((j) => j.dir === row.dir)) : undefined)
    const start = (typed = "") =>
      api.ui.dialog.replace(() => (
        <api.ui.DialogPrompt
          title="Research a topic"
          placeholder="what to research"
          value={typed}
          description={() => (
            <text fg={api.theme.current.textMuted} flexShrink={1}>
              {"It runs in the background: /activity shows it, and its report lands here."}
            </text>
          )}
          onConfirm={(text) => {
            const topic = text.trim()
            if (!topic) return void show()
            whatKind(topic)
          }}
          onCancel={() => void show()}
        />
      ))
    // What it makes (board "Literature review"): a report goes on to "How deep?", a literature
    // review to "References?" (always Proper, academic only); esc goes back to the topic, as typed.
    let making: { kind: Kind; style?: string } = { kind: "report" }
    const whatKind = (topic: string) => {
      let picked = false
      api.ui.dialog.replace(
        () => (
          <api.ui.DialogSelect
            title="What kind?"
            placeholder={topic}
            options={kindOptions()}
            current={making.kind}
            onSelect={(option) => {
              picked = true
              making = { kind: option.value }
              if (option.value !== "report") references(topic)
              else deep(topic)
            }}
          />
        ),
        () => {
          if (!picked) setTimeout(() => start(topic), 0)
        },
      )
      api.ui.dialog.setSize("large")
    }
    const references = (topic: string) => {
      let picked = false
      api.ui.dialog.replace(
        () => (
          <api.ui.DialogSelect
            title="References?"
            placeholder={topic}
            options={styleOptions()}
            current={making.style ?? "apa"}
            onSelect={(option) => {
              picked = true
              making = { kind: making.kind, style: option.value }
              narrowIt(topic, "proper")
            }}
          />
        ),
        () => {
          if (!picked) setTimeout(() => whatKind(topic), 0)
        },
      )
    }
    // How deep (board "Research start box"): enter picks; esc goes back to what kind.
    const deep = (topic: string) => {
      let picked = false
      api.ui.dialog.replace(
        () => (
          <api.ui.DialogSelect
            title="How deep?"
            placeholder={topic}
            options={depthOptions()}
            onSelect={(option) => {
              picked = true
              narrowIt(topic, option.value)
            }}
          />
        ),
        // Esc closes this dialog: back to what kind. Replacing it (a pick) is not a way back.
        () => {
          if (!picked) setTimeout(() => whatKind(topic), 0)
        },
      )
      // Wide enough for Proper's row whole.
      api.ui.dialog.setSize("large")
    }
    // How it is narrowed (board "Narrow a research"): a row turns its filter on or off; "Go on" goes on; esc back to how deep.
    type Narrowing = { lastYear?: boolean; academic?: boolean; place?: string }
    const narrowIt = (topic: string, depth: "quick" | "proper", n: Narrowing = {}, at: string = "go") => {
      let moved = false
      api.ui.dialog.replace(
        () => (
          <api.ui.DialogSelect
            title="Narrow it?"
            placeholder={topic}
            options={narrowOptions(n, making.kind !== "report")}
            current={at as "go"}
            onSelect={(option) => {
              moved = true
              const how = option.value
              if (how === "go") return yours(topic, depth, n)
              // A literature review's academic stays on.
              if (how === "academic" && making.kind !== "report") return narrowIt(topic, depth, n, how)
              if (how === "lastYear" || how === "academic") return narrowIt(topic, depth, { ...n, [how]: !n[how] }, how)
              if (n.place) return narrowIt(topic, depth, { ...n, place: undefined }, how)
              api.ui.dialog.replace(() => (
                <api.ui.DialogPrompt
                  title="A language or country"
                  placeholder="e.g. Bangladesh, or Bengali"
                  onConfirm={(text) => narrowIt(topic, depth, { ...n, place: text.trim().slice(0, 80) || undefined }, "place")}
                  onCancel={() => narrowIt(topic, depth, n, "place")}
                />
              ))
            }}
          />
        ),
        () => {
          if (!moved) setTimeout(() => (making.kind !== "report" ? references(topic) : deep(topic)), 0)
        },
      )
    }
    // Their own links or files (board "Research with your own sources", O3a): enter with nothing to skip.
    const yours = (topic: string, depth: "quick" | "proper", narrow: Narrowing = {}, typed = "") =>
      api.ui.dialog.replace(() => (
        <api.ui.DialogPrompt
          title="Your own links or files"
          placeholder="links or file paths (optional)"
          value={typed}
          description={() => (
            <text fg={api.theme.current.textMuted} flexShrink={1}>
              {'Links or file paths, a space between them ("a path with spaces" in quotes). Enter with nothing to skip.'}
            </text>
          )}
          onConfirm={(text) => void handOver(topic, depth, narrow, text)}
          onCancel={() => narrowIt(topic, depth, narrow)}
        />
      ))
    /** Their files read from this computer and handed to the page as it uploads them; then the run starts. */
    const handOver = async (topic: string, depth: "quick" | "proper", narrow: Narrowing, text: string) => {
      const { links, paths } = ownTokens(text)
      const kinds = new Set([".pdf", ".docx", ".pptx", ".xlsx", ".txt", ".md", ".markdown", ".csv"])
      const files: { name: string; bytes: Uint8Array<ArrayBuffer> }[] = []
      for (const p of paths) {
        const name = p.split(/[\\/]/).pop() ?? p
        const kind = name.includes(".") ? name.slice(name.lastIndexOf(".")).toLowerCase() : ""
        if (!kinds.has(kind)) {
          toast(false, `${name}: PDF, Word, PowerPoint, Excel or text only.`)
          return yours(topic, depth, narrow, text)
        }
        try {
          files.push({ name, bytes: new Uint8Array(await Bun.file(p).arrayBuffer()) })
        } catch {
          toast(false, `Not found: ${p}`)
          return yours(topic, depth, narrow, text)
        }
      }
      let handed: { name: string; path: string }[] = []
      try {
        if (files.length) handed = await pageUpload(files)
      } catch (e) {
        toast(false, (e as Error).message)
        return yours(topic, depth, narrow, text)
      }
      const ok = await begin(topic, depth, { links, files: handed.map((f) => f.path), ...narrow, ...making })
      if (ok) api.ui.dialog.clear()
      else void show()
    }
    const read = async (row: ResearchRow) => {
      const job = find(row)
      if (!job) return
      if (job.status !== "done") return api.ui.dialog.replace(() => <api.ui.DialogAlert title={job.topic} message={`It did not finish.\n\n${job.error ?? ""}`.trim()} onConfirm={() => void show(row)} />)
      let text: string
      try {
        text = await pageText(`/api/research/report?dir=${encodeURIComponent(job.dir)}`)
      } catch (e) {
        return toast(false, (e as Error).message)
      }
      // a: the chat gets the report by its file (the model reads it with its own tools); the question is the user's.
      const ask = () => {
        api.ui.dialog.clear()
        setTimeout(() => {
          const editor = api.renderer.currentFocusedEditor as { insertText?: (t: string) => void } | null
          editor?.insertText?.(`Read my research report "${job.topic}" (${job.report}) and `)
        }, 50)
      }
      const sources = parseSources(text).size
      api.ui.dialog.replace(() => (
        <ReportView
          api={api}
          title={`${job.topic} · research${sources ? ` · ${sources} source${sources === 1 ? "" : "s"}` : ""}`}
          text={text}
          lines={reportLines(text) as { kind: string; text: string }[]}
          onBack={() => void show(row)}
          onAsk={ask}
          extras={[
            { key: "s", label: "s save as", run: () => saveAs(job, row) },
            { key: "d", label: "d dig deeper", run: () => digDeeper(job, row, text) },
            { key: "u", label: "u keep me updated", run: () => keepUpdated(job, row) },
            { key: "m", label: "m make", run: () => void makeShape(job, row) },
          ]}
        />
      ))
      api.ui.dialog.setSize("xlarge")
    }
    // Make (board "After a research is done", A1a): slides, a spoken summary, to the phone, a paper draft from it.
    const makeShape = async (job: ResearchJob, row: ResearchRow) => {
      const t = await pageApi<{ status?: { connected?: boolean; owner?: unknown } }>("GET", "/api/activity/telegram").catch(() => ({}) as { status?: { connected?: boolean; owner?: unknown } })
      let picked = false
      api.ui.dialog.replace(
        () => (
          <api.ui.DialogSelect
            title="Make"
            placeholder={job.topic}
            options={makeOptions(Boolean(t.status?.connected && t.status?.owner))}
            onSelect={(option) => {
              picked = true
              void read(row)
              toast(true, MAKING[option.value as keyof typeof MAKING] ?? "Making it…")
              // Slides and the spoken summary are opened in their own program when made.
              void pageApi<{ line?: string; job?: { dir?: string; topic?: string } }>("POST", `/api/research/make?${new URLSearchParams({ dir: job.dir, shape: option.value, open: "1" })}`)
                .then((made) => {
                  if (made.job?.dir) {
                    watched.set(made.job.dir, made.job.topic ?? job.topic)
                    watch()
                  }
                  toast(true, `${made.line ?? "Made."}${option.value === "slides" || option.value === "spoken" ? " · opening it" : ""}`)
                })
                .catch((e: Error) => toast(false, e.message))
            }}
          />
        ),
        () => {
          if (!picked) setTimeout(() => void read(row), 0)
        },
      )
    }
    // Keep me updated (board "After a research is done", A2a): every week, every month, or off.
    const keepUpdated = (job: ResearchJob, row: ResearchRow) => {
      let picked = false
      api.ui.dialog.replace(
        () => (
          <api.ui.DialogSelect
            title="Keep me updated?"
            placeholder="you hear only when something is new"
            options={updatesOptions((job as ResearchJob & { updates?: string }).updates)}
            onSelect={(option) => {
              picked = true
              void read(row)
              void pageApi("POST", `/api/research/updates?${new URLSearchParams({ dir: job.dir, every: option.value })}`)
                .then(() => {
                  ;(job as ResearchJob & { updates?: string }).updates = option.value === "off" ? undefined : option.value
                  toast(true, option.value === "off" ? "No longer kept up to date." : `Kept up to date ${option.title.toLowerCase()}: /activity shows it under Coming.`)
                })
                .catch((e: Error) => toast(false, e.message))
            }}
          />
        ),
        () => {
          if (!picked) setTimeout(() => void read(row), 0)
        },
      )
    }
    // Dig deeper (board "After a research is done", A3a): which section, then a new run on it, linked both ways.
    const digDeeper = (job: ResearchJob, row: ResearchRow, text: string) => {
      const sections = digSections(text) as string[]
      if (!sections.length) return toast(false, "This report has no section to dig into.")
      let picked = false
      api.ui.dialog.replace(
        () => (
          <api.ui.DialogSelect
            title="Dig deeper into which section?"
            placeholder={job.topic}
            options={sections.map((s) => ({ title: s, value: s }))}
            onSelect={(option) => {
              picked = true
              void read(row)
              void pageApi<{ job?: { dir?: string; topic?: string } }>("POST", `/api/research/deeper?${new URLSearchParams({ from: job.dir, section: option.value })}`)
                .then((started) => {
                  // Followed like a run started here: its report is said when ready.
                  if (started.job?.dir) {
                    watched.set(started.job.dir, started.job.topic ?? option.value)
                    watch()
                  }
                  toast(true, `Digging deeper: ${option.value}. /activity shows it; you will hear when it is ready.`)
                })
                .catch((e: Error) => toast(false, e.message))
            }}
          />
        ),
        () => {
          if (!picked) setTimeout(() => void read(row), 0)
        },
      )
    }
    // Save as (board "Save as PDF, Word or Markdown"): the kind, then the look (PDF and Word);
    // made by the page's own route, kept in the run's folder and opened in its own program.
    const saveAs = (job: ResearchJob, row: ResearchRow) => {
      let picked = false
      api.ui.dialog.replace(
        () => (
          <api.ui.DialogSelect
            title="Save as"
            placeholder={job.topic}
            options={saveKindOptions()}
            onSelect={(option) => {
              picked = true
              if (option.value === "md") return sendSave(job, row, "md", lastLook)
              void chooseLook(job, row, option.value)
            }}
          />
        ),
        () => {
          if (!picked) setTimeout(() => void read(row), 0)
        },
      )
    }
    const chooseLook = async (job: ResearchJob, row: ResearchRow, as: "pdf" | "docx") => {
      const looks = await pageApi<{ looks?: { id: string; name: string }[] }>("GET", "/api/research/looks").then((a) => a.looks ?? []).catch(() => [])
      if (!looks.length) return sendSave(job, row, as, lastLook)
      let picked = false
      api.ui.dialog.replace(
        () => (
          <api.ui.DialogSelect
            title="Look?"
            placeholder="for PDF and Word"
            options={lookOptions(looks, lastLook)}
            onSelect={(option) => {
              picked = true
              lastLook = option.value
              sendSave(job, row, as, option.value)
            }}
          />
        ),
        () => {
          if (!picked) setTimeout(() => saveAs(job, row), 0)
        },
      )
    }
    const sendSave = (job: ResearchJob, row: ResearchRow, as: "pdf" | "docx" | "md", look: string) => {
      if (as === "pdf") toast(true, "Making the PDF… (about 20 s the first time)")
      void read(row)
      void pageApi<{ ok: boolean; file?: string; name?: string }>("POST", `/api/research/document?${new URLSearchParams({ dir: job.dir, as, look, open: "1" })}`)
        .then((r) => {
          const line = savedLine(r) as { ok: boolean; text: string }
          toast(line.ok, `${line.text}\nSaved: ${shortHomePath(r.file ?? "", os.homedir())} · opening it`)
        })
        .catch((e: Error) => toast(false, e.message))
    }
    const remove = (row: ResearchRow) => {
      const job = find(row)
      if (!job) return toast(false, "Only a finished run can be deleted.")
      const asked = deleteQuestion(job)
      api.ui.dialog.replace(() => (
        <api.ui.DialogConfirm
          title={asked.title}
          message={asked.message}
          onConfirm={() =>
            void pageApi("POST", `/api/research/delete?dir=${encodeURIComponent(job.dir)}`)
              .then(() => toast(true, `Deleted: ${job.topic}`))
              .catch((e: Error) => toast(false, e.message))
              .finally(() => void show())
          }
          onCancel={() => void show(row)}
        />
      ))
    }
    api.ui.dialog.replace(() => (
      <api.ui.DialogSelect
        title="Research"
        placeholder={researchHint(jobs)}
        options={rows()}
        skipFilter
        onFilter={search}
        current={current}
        onSelect={(option) => (option.value.kind === "new" ? start() : void read(option.value))}
        actions={[
          { command: "golaam.research.delete", title: "delete", key: "ctrl+d", onTrigger: (option) => remove(option.value) },
          {
            command: "golaam.research.page",
            title: "on the page",
            key: "ctrl+o",
            onTrigger: () => {
              api.ui.dialog.clear()
              openOnPage("reach")
            },
          },
        ]}
      />
    ))
    api.ui.dialog.setSize("large")
  }
  api.keymap.registerLayer({
    commands: [
      {
        name: "golaam.research",
        title: "Research: start one, read the reports",
        category: "Golaam",
        namespace: "palette",
        slashName: "research",
        run() {
          void show()
        },
      },
    ],
  })
  // `/research <topic>`: a topic starts it at once, Quick (the default, board "Research, renovated" R5a); none opens the list (setupTypedCommands).
  return (words: string) => void (words ? begin(words, "quick") : show())
}

/**
 * Golaam's own commands typed with words after them and sent from the typing line
 * (`/research rice prices`, `/update-golaam --yes`): caught here, before the line
 * would go to the model as a plain message (only the engine's commands take words;
 * the old Golaam's trap: the model answered from what it knew). One catcher for
 * all of them.
 */
function setupTypedCommands(api: TuiPluginApi, handlers: Record<string, (words: string) => void>) {
  const typed = () => {
    if (api.ui.dialog.open) return undefined
    const editor = api.renderer.currentFocusedEditor as { plainText?: string; clear?: () => void } | null
    const m = /^\/([a-z][a-z-]*)(?:\s+([\s\S]*))?$/.exec((editor?.plainText ?? "").trim())
    return m && editor && handlers[m[1]] ? { editor, run: handlers[m[1]], words: (m[2] ?? "").trim() } : undefined
  }
  api.keymap.registerLayer({
    priority: 150,
    enabled: () => Boolean(typed()),
    commands: [
      {
        name: "golaam.typed",
        title: "Run Golaam's typed command",
        category: "Golaam",
        hidden: true,
        run() {
          const line = typed()
          if (!line) return
          line.editor.clear?.()
          line.run(line.words)
        },
      },
    ],
    bindings: [{ key: "return", cmd: "golaam.typed" }],
  })
}

/**
 * /settings and /config (board 6): fallbacks, Telegram's sends, the setup check
 * and an update here; the big forms open the Next page at that place
 * (settings-door.ts). /setup-golaam and /update-golaam run here too, their
 * report in the reader (no model; the page's POST /api/golaam-command).
 */
/** openSetup: the first setup (first-setup-door.ts), which /setup-golaam opens while its switch is on (one door). */
function setupSettingsDoor(api: TuiPluginApi, openSetup?: () => void) {
  const toast = (ok: boolean, message: string) => api.ui.toast({ variant: ok ? "success" : "error", message })
  /** /setup-golaam and /update-golaam: the report, in the reader. An update waiting: y updates (asked first). */
  async function report(command: "setup-golaam" | "update-golaam", words = "", back?: () => void, heading?: string) {
    const title = heading ?? (command === "setup-golaam" ? "Setup check" : "Update Golaam")
    toast(true, command === "setup-golaam" ? "Checking this computer…" : /--yes|(^|\s)yes(\s|$)/.test(words) ? "Updating Golaam: this can take a few minutes…" : "Looking for what is new…")
    let answer: { ok?: boolean; text?: string }
    try {
      // The one picked: /setup-golaam checks it too, ChatGPT Web included (board E).
      answer = await pageApi("POST", "/api/golaam-command", { command, arguments: words, provider: api.state.model?.providerID ?? "" })
    } catch (e) {
      return toast(false, (e as Error).message)
    }
    const text = answer.text ?? ""
    const canUpdate = command === "update-golaam" && text.includes("/update-golaam --yes")
    api.ui.dialog.replace(() => (
      <ReportView
        api={api}
        title={title}
        text={text}
        onBack={() => (back ? back() : api.ui.dialog.clear())}
        extra={
          canUpdate
            ? {
                key: "y",
                label: "y update now",
                run: () =>
                  api.ui.dialog.replace(() => (
                    <api.ui.DialogConfirm
                      title="Update Golaam now?"
                      message="It gets the newest Golaam and its packages. Golaam starts again after."
                      onConfirm={() => void report("update-golaam", "--yes", back)}
                      onCancel={() => void report("update-golaam", "", back)}
                    />
                  )),
              }
            : undefined
        }
      />
    ))
    api.ui.dialog.setSize("xlarge")
  }
  async function show(current?: SettingsRow) {
    const [fallbacks, telegram, spend, mail] = await Promise.all([
      pageApi<{ backups: Fallback[] }>("GET", "/api/fallback").then((a) => a.backups ?? []).catch(() => [] as Fallback[]),
      pageApi<{ status?: Telegram }>("GET", "/api/activity/telegram").then((a) => a.status).catch(() => undefined),
      pageApi<SpendState & { ok: boolean }>("GET", "/api/spend").then((a) => (a.ok ? a : undefined)).catch(() => undefined),
      // Board "Mail at the desk": Your mail, set on the page.
      pageApi<MailState & { ok: boolean }>("GET", "/api/activity/mail").then((a) => (a.ok ? a : undefined)).catch(() => undefined),
    ])
    const back = () => void show(current)
    const fallbackList = (list: Fallback[], at?: FallbackRow) => {
      const save = (next: Fallback[], to?: FallbackRow) =>
        void pageApi<{ backups: Fallback[] }>("PUT", "/api/fallback", { backups: next.map(({ provider, model }) => ({ provider, model })) })
          .then((a) => fallbackList(a.backups ?? next, to))
          .catch((e: Error) => (toast(false, e.message), fallbackList(list, to)))
      const add = async () => {
        const providers = await pageApi<{ providers?: { value: string; label: string }[] }>("GET", "/api/providers").then((a) => a.providers ?? []).catch(() => [])
        const models = (
          await Promise.all(
            providers.map((p) =>
              pageApi<{ models?: string[] }>("GET", `/api/models?provider=${encodeURIComponent(p.value)}`)
                .then((a) => (a.models ?? []).map((model) => ({ provider: p.value, label: p.label, model })))
                .catch(() => []),
            ),
          )
        ).flat()
        api.ui.dialog.replace(() => (
          <api.ui.DialogSelect
            title="Add a fallback"
            placeholder="type to search every model that can answer now"
            options={addFallbackOptions(models, list)}
            onSelect={(option) => save([...list, option.value], { kind: "fallback", index: list.length })}
          />
        ))
        api.ui.dialog.setSize("large")
      }
      const move = (row: FallbackRow, by: -1 | 1) =>
        row.kind === "fallback" ? save(moveFallback(list, row.index, by), { kind: "fallback", index: Math.max(0, Math.min(list.length - 1, row.index + by)) }) : undefined
      api.ui.dialog.replace(() => (
        <api.ui.DialogSelect
          title="Fallbacks"
          placeholder="enter on + adds one · type to search"
          options={fallbackOptions(list)}
          current={at}
          onSelect={(option) => (option.value.kind === "add" ? void add() : undefined)}
          actions={[
            { command: "golaam.fallbacks.up", title: "up", key: "shift+up", onTrigger: (option) => move(option.value, -1) },
            { command: "golaam.fallbacks.down", title: "down", key: "shift+down", onTrigger: (option) => move(option.value, 1) },
            {
              command: "golaam.fallbacks.remove",
              title: "remove",
              key: "ctrl+d",
              onTrigger: (option) => (option.value.kind === "fallback" ? save(list.filter((_, i) => i !== (option.value as { index: number }).index)) : undefined),
            },
          ]}
        />
      ))
      api.ui.dialog.setSize("large")
    }
    const telegramView = (t: Telegram | undefined) => {
      if (!t?.connected)
        return api.ui.dialog.replace(() => (
          <api.ui.DialogConfirm
            title="Telegram is not connected"
            message="Connecting a bot and pairing your phone happen on the page (Settings › Your phone). Open it there?"
            onConfirm={() => openOnPage("settings:phone")}
            onCancel={back}
          />
        ))
      api.ui.dialog.replace(() => (
        <api.ui.DialogSelect
          title={`Telegram · @${t.bot?.username ?? "bot"}${t.owner ? ` · paired with ${t.owner.name}` : " · not paired yet"}`}
          placeholder="enter turns one on or off"
          options={sendOptions(t)}
          onSelect={(option) =>
            void pageApi<{ status?: Telegram }>("POST", "/api/activity/telegram", { action: "sends", sends: { [option.value]: !t.sends?.[option.value] } })
              .then((a) => telegramView(a.status ?? t))
              .catch((e: Error) => toast(false, e.message))
          }
          actions={[
            {
              command: "golaam.telegram.page",
              title: "pairing on the page",
              key: "ctrl+o",
              onTrigger: () => {
                api.ui.dialog.clear()
                openOnPage("settings:phone")
              },
            },
          ]}
        />
      ))
      api.ui.dialog.setSize("large")
    }
    api.ui.dialog.replace(() => (
      <api.ui.DialogSelect
        title="Settings"
        placeholder="enter open · → opens the page at that place"
        options={settingsOptions(fallbacks, telegram, spend, mail)}
        current={current}
        onSelect={(option) => {
          const row = option.value
          if (row.kind === "fallbacks") return fallbackList(fallbacks)
          if (row.kind === "telegram") return telegramView(telegram)
          if (row.kind === "setup") return openSetup ? openSetup() : void report("setup-golaam", "", back)
          if (row.kind === "update") return void report("update-golaam", "", back)
          api.ui.dialog.clear()
          openOnPage(row.where)
        }}
      />
    ))
    api.ui.dialog.setSize("large")
  }
  api.keymap.registerLayer({
    commands: [
      {
        name: "golaam.settings",
        title: "Settings: fallbacks, Telegram, setup, update",
        category: "Golaam",
        namespace: "palette",
        slashName: "settings",
        slashAliases: ["config"],
        run() {
          void show()
        },
      },
      {
        name: "golaam.setup",
        title: openSetup ? "Set up Golaam: your AI, about you, this computer's checks" : "Setup check: what this computer has for Golaam",
        category: "Golaam",
        namespace: "palette",
        slashName: "setup-golaam",
        // The old Golaam's /doctor did this job.
        slashAliases: ["doctor"],
        run() {
          if (openSetup) return openSetup()
          void report("setup-golaam")
        },
      },
      {
        name: "golaam.update",
        title: "Update Golaam: what is new, then update",
        category: "Golaam",
        namespace: "palette",
        slashName: "update-golaam",
        run() {
          void report("update-golaam")
        },
      },
    ],
  })
  const setup = () => (openSetup ? openSetup() : void report("setup-golaam"))
  return {
    typed: { "setup-golaam": setup, doctor: setup, "update-golaam": (words: string) => void report("update-golaam", words) },
    report,
  }
}

const tui: TuiPlugin = async (api) => {
  // This window counts as "Golaam is open" while it is (Settings › Background); named, for /offrecord.
  holdPresence(WINDOW)
  setupOffRecord(api)
  setupFirstRun(api)
  setupSkinCommand(api)
  setupMemoryDoor(api)
  setupActivityDoor(api)
  const accountsDoor = setupAccountsDoor(api)
  setupFallbackCard(api, accountsDoor)
  const research = setupResearchDoor(api)
  // The first setup and /setup-golaam: one door (board "First setup" v2). Its step 3 is the settings door's report.
  const firstSetup: { open?: () => void } = {}
  const settings = setupSettingsDoor(api, FIRST_SETUP_ON ? () => firstSetup.open?.() : undefined)
  if (FIRST_SETUP_ON) firstSetup.open = setupFirstSetupDoor(api, accountsDoor, settings.report)
  const btwTyped = setupBtw(api)
  const tagTyped = setupTagDoor(api)
  const statusLineTyped = setupStatusLineDoor(api)
  const colorTyped = setupColorDoor(api)
  setupTypedCommands(api, { research, ...settings.typed, btw: btwTyped, tag: tagTyped, statusline: statusLineTyped, color: colorTyped })
  setupModes(api)
  setupShortcutsKey(api)
  setupContextDoor(api)
  setupHistorySearch(api)
  setupStatsDoor(api)
  setupWelcome(api)
  setupInsightsDoor(api)
  setupSpend(api)
  setupFilesDoor(api)
  setupApplicationsDoor(api)
  setupPermissionsDoor(api)
  setupKeybindingsDoor(api)
  api.slots.register({
    order: 50,
    slots: {
      home_logo() {
        return <Opening api={api} />
      },
      app_bottom() {
        return <StatusBar api={api} />
      },
      prompt_top(_ctx, props) {
        return (
          <box flexDirection="column" width="100%">
            <SpendNotice api={api} />
            <WelcomeNote api={api} />
            <BtwBox api={api} />
            <ContextNotice api={api} sessionID={props.session_id} />
            <OffRecordLine api={api} />
            <ModeRule api={api} />
          </box>
        )
      },
      prompt_bottom() {
        return <ModeRule api={api} />
      },
      // OpenCode's prompt as its slots give it, with Ctrl+R's search in its place while open.
      session_prompt(_ctx, props) {
        return (
          <PromptWithSearch
            api={api}
            sessionID={props.session_id}
            visible={props.visible}
            disabled={props.disabled}
            onSubmit={props.on_submit}
            refOut={props.ref}
          />
        )
      },
      home_prompt(_ctx, props) {
        return <PromptWithSearch api={api} refOut={props.ref} />
      },
      prompt_footer() {
        return <ModeLine api={api} />
      },
      message_footer(_ctx, props) {
        return <AnswerKeyLine api={api} parentID={props.parent_id} model={props.model} duration={props.duration} />
      },
      prompt_working(_ctx, props) {
        return <WorkingLine api={api} sessionID={props.session_id} interrupt={props.interrupt} />
      },
      sidebar_footer(_ctx, props) {
        return <SidebarFooter api={api} sessionID={props.session_id} />
      },
    },
  })
}

const plugin: TuiPluginModule = { id: "golaam:terminal", tui }
export default plugin
