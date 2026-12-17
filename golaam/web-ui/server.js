#!/usr/bin/env node
// golaam-next's web server: Golaam-Web's page and its routes, on top of one
// OpenCode server (routes/opencode.mjs) that every chat runs on. A turn's
// events reach the browser as server-sent events.
//
// Primarily Node stdlib, with WebTorrent loaded only when a person explicitly
// starts a P2P playback session.

import http from 'node:http';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import net from 'node:net';
import crypto from 'node:crypto';
import { createConnectionsRoutes } from './routes/connections.mjs';
import { createReach, reachTarget } from './routes/reach.mjs';
import { createConnectionCheck } from './routes/connection-check.mjs';
import { noteEngine, removeServerFile, writeServerFile } from './routes/server-file.mjs';
import { requestLine } from './routes/request-log.mjs';
import { createEngineLists, createEngineRoutes } from './routes/engines.mjs';
import { PICTURE_ENGINES, describePictureEnginesLive, howToConnect, isPictureEngineConnected, makePictures, resolvePictureEngine } from '../engines/pictureEngines.ts';
import { describeVideoEngines } from '../engines/videoEngines.ts';
import { describeVoiceEngines, readAloud } from '../engines/voiceEngines.ts';
import { createPlayRoutes } from './routes/play.mjs';
import { createStudioProjectRoutes } from './routes/studio-projects.mjs';
import { createStudioRoutes } from './routes/studio.mjs';
import { createResearchRoutes } from './routes/research.mjs';
import { createFiles } from './routes/files.mjs';
import { createApprovalRoutes } from './routes/approvals.mjs';
import { createLists, createListRoutes, engineModels } from './routes/lists.mjs';
import { ollamaBase, ollamaModels } from './routes/ollama.mjs';
import { createGolaamCommandRoutes, GOLAAM_MENU } from './routes/golaam-commands.mjs';
import { isSafeSessionId, makeSSE, newClientSessionId } from './routes/turns.mjs';
import { createChatRoutes } from './routes/chat.mjs';
import { createBotRoutes } from './routes/bots.mjs';
import { cardChoices, createFallback, createFallbackRoutes, createTerminalFallback } from './routes/fallback.mjs';
import { createTerminalRoutes } from './routes/terminal.mjs';
import { createContextRoutes } from './routes/context.mjs';
import { createHistoryRoutes } from './routes/history.mjs';
import { createBtwRoutes } from './routes/btw.mjs';
import { createWelcomeRoutes } from './routes/welcome.mjs';
import { createTagRoutes } from './routes/tags.mjs';
import { createInsightsRoutes } from './routes/insights.mjs';
import { createSpendRoutes } from './routes/spend.mjs';
import { createChatFilesRoutes } from './routes/chat-files.mjs';
import { createStatusLineRoutes } from './routes/status-line.mjs';
import { createJobStepsRoutes } from './routes/job-steps.mjs';
import { createStudiesRoutes } from './routes/studies.mjs';
import { createUnderstandRoutes } from './routes/understand.mjs';
import { createTrackingRoutes } from './routes/tracking.mjs';
import { createPermissionsRoutes, createPermissionsStore } from './routes/permissions.mjs';
import { createChatColorRoutes } from './routes/chat-color.mjs';
import { createLookRoutes } from './routes/look.mjs';
import { createLocalModelRoutes } from './routes/local-models.mjs';
import { keepComputerIn } from './routes/hardware.mjs';
import { createPresence } from './routes/presence.mjs';
import { rememberScreen } from './routes/chat-screens.mjs';
import { localDeny } from './routes/local-tools.mjs';
import { fallbackMode } from './routes/opencode-modes.mjs';
import { NOT_THIS_COMPUTER, hostAllowed } from './routes/request-guard.mjs';
import { createOpenCodes, readyLine } from './routes/open-codes.mjs';
import { keepHomePrivate } from './routes/home-folder.mjs';
import { CHAT_KEYS } from '../keys/rows.mjs';
import { createBotStore } from '../bots/store.mjs';
import { createStorage } from './routes/storage.mjs';
import { createWorkspaceRoutes, createWorkspaceStore, DEFAULT_WORKSPACE_ID } from './routes/workspaces.mjs';
import { createMemoryRoutes, createMemoryRunner } from './routes/memory.mjs';
import { createMemoryStore } from '../memory/store.mjs';
import { createOffRecord } from '../memory/off-record.mjs';
import { createOffRecordRoutes } from './routes/off-record.mjs';
import { checkpointEngineDatabases } from './routes/engine-db.mjs';
import { checkKeyValue, createKeyStore } from '../keys/store.mjs';
import { createKeyPool, createKeyPoolRoutes } from './routes/key-pool.mjs';
import { isChatKey, keyRows, pictureKeyRows, writableKeyNames } from '../keys/rows.mjs';
import { customKeyNames, customKeyRows, deleteCustomProvider, readCustomProviders, saveCustomProvider } from '../keys/providers.mjs';
import { catalogEntries, catalogKeyNames, catalogRows } from '../keys/catalog.mjs';
import { memoryFor, runMemoryTool } from '../plugins/memory.mjs';
import { MEDIA_KEY_NAMES } from '../plugins/media.mjs';
import { createFolderPicker } from './folder-picker.mjs';
import { activityScript, createActivityRoutes, createActivityRunner } from './routes/activity.mjs';
import { browserScript, createBrowserRoutes } from './routes/browser.mjs';
import { createBrowserLive } from './routes/browser-live.mjs';
import { createOpenCode } from './routes/opencode.mjs';
import { engineConfig } from './routes/engine-config.mjs';
import { readSessionModel, recordLastModel, recordSessionModel, runsOnFor } from './routes/last-model.mjs';
import { createReports } from './routes/reports.mjs';
import { createClaudeLimits, createClaudePlanRoutes, createClaudePlanStore } from './routes/claude-plan.mjs';
import { claudeProgram, createClaudeSignIn, ptySpawner } from './claude-signin.mjs';
import { createUsage } from './routes/usage.mjs';
import { createServices } from './routes/services.mjs';
import { createAccounts } from './routes/accounts.mjs';
import { createPageChannel } from './routes/page-channel.mjs';
import { createUpdates, createUpdateRoutes } from './routes/update.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname, '..');
// This checkout's root: OpenCode's own packages live there.
const REPO_ROOT = path.resolve(__dirname, '..', '..');

// golaam-next is a separate Golaam: its own home and its own default port, so it
// never shares state with the old Golaam still in daily use (whose home is
// ~/.golaam and whose Golaam-Web serves on 3737). Every route below that reads
// GOLAAM_CONFIG_DIR reads it at call time, so setting it here covers them all.
// Set outright, never "if unset": a GOLAAM_CONFIG_DIR inherited from the shell
// belongs to the old Golaam, and golaam-next never uses the old Golaam's home
// (CLAUDE.md, 2026-10-01). golaam-next's own is GOLAAM_NEXT_HOME.
process.env.GOLAAM_CONFIG_DIR = process.env.GOLAAM_NEXT_HOME || path.join(os.homedir(), '.golaam-next');
// Its owner's only on a Mac or Linux, before anything is written (routes/home-folder.mjs, security review M3).
keepHomePrivate(process.env.GOLAAM_CONFIG_DIR);

// golaam-next's own keys (golaam/keys), saved in Settings: <home>/.env, loaded
// before anything starts (OpenCode inherits them). The shell still wins.
const keyStore = createKeyStore({ home: process.env.GOLAAM_CONFIG_DIR });
keyStore.applySync(process.env);
// The engine plugin that hands a chat's key to each request (golaam/plugins/keys.mjs)
// asks with this, made at each start and given to it only: the page's token does not open that route.
const ENGINE_KEY_SECRET = crypto.randomBytes(24).toString('base64url');

const PUBLIC_DIR = path.join(__dirname, 'public');
// Files dropped into the composer are the user's, so they live in Golaam's
// home, not inside the install: a checkout is code, and an update or a fresh
// clone should never be where someone's files are. The old folder stays
// readable, so pictures in chats from before the move still show.
const CONFIG_HOME = process.env.GOLAAM_CONFIG_DIR ?? path.join(os.homedir(), '.golaam-next');
// Models for this computer's "Set it yourself" is kept here, and read with the computer (routes/hardware.mjs).
keepComputerIn(CONFIG_HOME);
const ATTACH_DIR = path.join(CONFIG_HOME, 'attachments');
const LEGACY_ATTACH_DIR = path.join(__dirname, 'attachments');
const PORT = Number(process.env.PORT) || 3747;

/**
 * Permission modes: the Mode picker's values. The engine maps each to
 * OpenCode's rules (routes/opencode-modes.mjs); what a mode leaves to the user
 * is asked in the chat's card (routes/approvals.mjs).
 */
const PERMISSION_MODES = [
  'default',
  'acceptEdits',
  'plan',
  'dontAsk',
  'bypassPermissions',
];

/**
 * What a turn uses when the browser names no mode: "Ask each time" (routes/opencode-modes.mjs
 * fallbackMode; it was Bypass until the security review, H1). GOLAAM_WEB_PERMISSION_MODE pins another.
 */
const DEFAULT_PERMISSION_MODE = fallbackMode(process.env);

// ---------- the engine: routes/opencode.mjs ----------
// One OpenCode server for every chat, started with this one and stopped with it.
// What the Mode picker leaves to the user is asked in the chat's card
// (approvalRoutes, created below; called only once a turn is running).
// Claude on the user's own plan (routes/claude-plan.mjs): on while its token,
// saved in Settings, is in Golaam's home. Read each time OpenCode starts.
const claudePlanStore = createClaudePlanStore({ configHome: CONFIG_HOME });
// The backups, the bench and the models a provider refused (routes/fallback.mjs):
// made before OpenCode, whose pickers leave the refused ones out.
const fallback = createFallback({ home: CONFIG_HOME });
// Your own lasting rules on top of the mode, one list for both screens (board "Batch 3, drawn", C).
const permissionsStore = createPermissionsStore({ home: CONFIG_HOME });
// The chats off the record while they are open (board "One Golaam", step 3; golaam/memory/off-record.mjs).
const offRecord = createOffRecord({ home: CONFIG_HOME });
const engine = createOpenCode({
  repoRoot: REPO_ROOT, env: process.env, log: m => console.log(m), offRecord,
  ownRules: () => permissionsStore.rules(),
  onAlwaysAllow: rules => { permissionsStore.add(rules); void engine.ownRulesChanged(); },
  alwaysWords: rules => rules.map(r => { const w = permissionsStore.words(r); return `${w.what} ${w.shown}`; }).join(', '),
  hideModel: (provider, model) => fallback.isRefused({ provider, model }),
  // Which screen a chat started on, written down for history search (routes/chat-screens.mjs).
  onChatScreen: (sessionID, screen) => { try { rememberScreen(CONFIG_HOME, sessionID, screen); } catch { /* a note, never a failed chat */ } },
  // The engine's address and password, for the Golaam terminal (routes/server-file.mjs).
  onReady: info => {
    try { noteEngine(CONFIG_HOME, info); } catch { /* the page works without it */ }
    // History search's index, read in the background so the first Ctrl+R is not the one that waits.
    setTimeout(() => void historyRoutes.search('', 1).catch(() => {}), 5_000).unref?.();
  },
  ask: (chatId, card) => approvalRoutes.ask(chatId, card),
  // Each chat's own model, for the tools it calls (routes/last-model.mjs).
  // Which bot owns a session (golaam/bots): noted before the message, so its own memory is read.
  onTurnStart: async ({ sessionID, provider, model, owner }) => {
    recordSessionModel(CONFIG_HOME, sessionID, provider, model);
    if (owner) await botStore.recordSession(sessionID, owner);
  },
  // Golaam's plugins, the Plugins services, Claude on the plan, ChatGPT Web
  // (routes/engine-config.mjs, shared with a background task's OpenCode).
  // mcpServices and runBrowser are created below and read only once OpenCode
  // starts, after this server is listening.
  ...engineConfig({
    repoRoot: REPO_ROOT,
    home: CONFIG_HOME,
    url: () => `http://127.0.0.1:${PORT}`,
    // Read when OpenCode starts: TOKEN is made further down this file.
    token: () => TOKEN,
    keySecret: ENGINE_KEY_SECRET,
    services: { mcpConfig: () => mcpServices.mcpConfig() },
    claudePlanStore,
    chatgptState: () => runBrowser(['chatgpt', 'state']),
    localModels: () => ollamaModels(),
    // Keys the last check refused (refusedKeys, below): never the engine's default model.
    refused: () => refusedKeys(),
  }),
});
process.on('exit', () => { engine.stop(); removeServerFile(CONFIG_HOME); });

// "While Golaam is open" means a window is open (Settings › Background; routes/presence.mjs).
// Started hidden (golaam-next, golaam-next web: golaam-common.ps1 Start-GolaamHidden), Golaam
// stops a moment after its last window closes; golaam-next stop asks the same (POST /api/shutdown).
// On the way out it says it is closed (the presence file goes), so the runner stops at its next
// pass in "While Golaam is open" and goes on by itself in "With the computer".
const PRESENCE_FILE = path.join(CONFIG_HOME, 'activity', 'presence');
// A chat off the record still open is erased first (routes/off-record.mjs), for a few seconds at most:
// one the engine could not delete in time stays listed, and the next start erases it.
const eraseOffRecord = () => (offRecord.list().length ? Promise.race([offRecordRoutes.sweep().catch(() => 0), new Promise(r => setTimeout(r, 5_000).unref?.())]) : Promise.resolve());
let stopping = false;
function stopGolaam(why) {
  if (stopping) return;
  stopping = true;
  console.log(`golaam-next: stopping (${why}).`);
  try { fs.rmSync(PRESENCE_FILE, { force: true }); } catch { /* the runner stops a little later */ }
  void eraseOffRecord().finally(() => {
    engine.stop();
    removeServerFile(CONFIG_HOME);
    setTimeout(() => process.exit(0), 300).unref?.();
  });
}
// A Next terminal window closing erases the chat it started off the record (routes/off-record.mjs leaveWindow).
const presence = createPresence({
  stopWhenClosed: process.env.GOLAAM_STOP_WHEN_CLOSED === '1',
  onEmpty: () => stopGolaam('no window open'),
  onClose: ({ window }) => { if (window) void offRecordRoutes.leaveWindow(window).catch(() => 0); },
});
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { void eraseOffRecord().finally(() => { engine.stop(); removeServerFile(CONFIG_HOME); process.exit(0); }); });

/** An OpenCode provider id, in the shape the pickers send. */
function isValidProviderSelection(value) {
  return typeof value === 'string' && /^[A-Za-z0-9._-]+$/.test(value);
}

// ---------- workspaces: routes/workspaces.mjs ----------
// The folders web chats work in: ~/Golaam by default, or one the user added.
const workspaceStore = createWorkspaceStore({ configHome: CONFIG_HOME });

// ---------- Settings > Plugins: routes/services.mjs ----------
// The services chats can use (MCP), on OpenCode's own MCP support; golaam-next
// keeps the list and hands it to OpenCode when it starts (extraConfig above).
const mcpServices = createServices({
  home: CONFIG_HOME,
  keyStore,
  engine,
  directory: () => workspaceStore.resolve(DEFAULT_WORKSPACE_ID)?.path ?? CONFIG_HOME,
  // A plugin cannot take a bot's name: both answer to @name.
  botNames: async () => (await createBotStore({ home: CONFIG_HOME }).list()).map(b => b.name),
});
// ---------- Settings > Accounts & models: routes/accounts.mjs ----------
// The accounts OpenCode signs in to (GitHub Copilot, ...), kept in its folder.
const accounts = createAccounts({
  engine,
  home: CONFIG_HOME,
  localModels: () => ollamaModels(),
  // The Local models row names this computer's card (Models for this computer, created below; asked only once the page asks).
  localComputer: () => localModelRoutes.computerShort(),
  // ChatGPT Web: its sign-in and row run in browser-cli.mjs (runBrowser, below; called later, never now).
  chatgptWeb: {
    run: (args, stdin) => runBrowser(['chatgpt', ...args], stdin),
    // Connecting ChatGPT's tools fetches tunnel-client once and waits for the tunnel.
    runLong: (args, stdin) => runBrowserLong(['chatgpt', ...args], stdin),
    restartEngine: () => engine.restart(),
  },
  directory: () => workspaceStore.resolve(DEFAULT_WORKSPACE_ID)?.path ?? CONFIG_HOME,
});
const workspaceRoutes = createWorkspaceRoutes({ store: workspaceStore, readJson: req => readJson(req), pickFolder: createFolderPicker() });

// ---------- memory: routes/memory.mjs, golaam/memory/store.mjs ----------
// Settings → Memory, from the same store the chats' memory tool uses, for a
// workspace's folder.
const memoryStore = createMemoryStore({ home: CONFIG_HOME });
const memoryRoutes = createMemoryRoutes({
  runMemory: createMemoryRunner({ store: memoryStore }),
  resolveWorkspace: id => workspaceStore.resolve(id),
  readJson: req => readJson(req),
});

// ---------- side lists: routes/lists.mjs ----------
// Setup checks and their cache. Created before anything that is handed one of
// these functions as the server starts (approvals, Connections).
const { forgetKeyCaches, readSetupChecks } = createLists({ dirname: __dirname, projectRoot: PROJECT_ROOT });
// A provider's models, from OpenCode's own list (the provider-fallback card).
const listProviderModels = engineModels(engine);
// The "/" menu: OpenCode's commands for the default workspace (routes/opencode.mjs).
// Golaam's own (/setup-golaam, /update-golaam, /research: run on this computer) come after them.
const listCommands = () => engine.commands(workspaceStore.resolve(DEFAULT_WORKSPACE_ID)?.path ?? undefined)
  .then(commands => ({ commands: [...commands, ...GOLAAM_MENU.filter(own => !commands.some(c => c.name === own.name))] }))
  .catch(err => ({ commands: [], note: `Commands could not be read: ${err.message}` }));
// Past chats are OpenCode's sessions (routes/opencode.mjs): listed, replayed and deleted there.
// A bot's chats are its own (Hermes hides Bot Chats from the Sessions list): left out here.
const botStore = createBotStore({ home: CONFIG_HOME });
const readSessions = async (limit, offset) => {
  try {
    const [list, owned] = await Promise.all([engine.listSessions(limit, offset), botStore.ownedSessions()]);
    return { ...list, sessions: (list.sessions ?? []).filter(s => !owned.has(s.id)) };
  } catch (err) {
    return { sessions: [], note: `Past chats could not be read: ${err.message}` };
  }
};
// A replayed chat: an answer the desk asked for carries its facts (proof, what changed, Undo), last line of its reply.
const readTranscript = async id => {
  const t = await engine.transcript(id).catch(() => ({ ok: false, entries: [] }));
  const prompts = [...new Set((t.entries ?? []).map(e => e.reply).filter(Boolean))];
  if (!prompts.length) return t;
  const found = await runActivity(['desk'], { action: 'facts', prompts }).catch(() => null);
  const facts = found?.facts ?? {};
  for (const prompt of Object.keys(facts)) {
    const last = t.entries.findLast(e => e.kind === 'text' && e.reply === prompt);
    if (last) last.desk = facts[prompt];
  }
  return t;
};
const deleteSession = id => engine.deleteSession(id);

// ---------- the usage strip: routes/usage.mjs ----------
// Claude on the plan reports its limits with every message (routes/claude-plan.mjs
// createClaudeLimits); other providers publish none, and the strip says so.
const claudeLimits = createClaudeLimits({ configHome: CONFIG_HOME });
const readUsage = createUsage({
  limits: claudeLimits,
  providerName: async id => (await engine.providers().catch(() => [])).find(p => p.id === id)?.name ?? null,
});

// Which engine makes pictures and videos: routes/engines.mjs (One Road, step 4).
// The model-list loader and its cache stay here; the Provider menu shares them.
// The lists come from golaam-next's own engines (golaam/engines), not the old CLI.
const engineLists = createEngineLists({
  '--picture-engines': () => describePictureEnginesLive(),
  '--video-engines': () => describeVideoEngines(),
  '--voice-engines': () => describeVoiceEngines(),
});
const engineRoutes = createEngineRoutes({
  readBody,
  listProviderModels: engineLists.listEngines,
  forgetList: engineLists.forget,
  // The speaker under an answer, in the voice picked in Settings → Voices.
  readAloud,
});

/** Collect a request body, with a cap — this is a settings blob, not an upload. */
async function readBody(req, limit = 64 * 1024) {
  let raw = '';
  for await (const chunk of req) {
    raw += chunk;
    if (raw.length > limit) throw new Error('body too large');
  }
  return raw;
}

// The files the page reads: routes/files.mjs. Pictures, videos and speech a tool made,
// only from the allowed folders, and the page's own files, only from public/.
const { sendRanged, serveToolVideo, serveToolAudio, serveImage, findImagePaths, findVideoPaths, findAudioPaths, serveStatic, listGallery, deleteMedia, revealMedia } =
  createFiles({
    attachDir: ATTACH_DIR, projectRoot: PROJECT_ROOT, publicDir: PUBLIC_DIR,
    extraImageRoots: () => [LEGACY_ATTACH_DIR, ...workspaceStore.roots()],
  });

// ---------- live streams, and questions to the browser ----------
/**
 * The live SSE stream per session, so an approval request can reach the tab
 * that is watching this turn.
 *
 * Registered when a turn starts and cleared when it ends. A permission question
 * only ever arrives DURING a turn, so an absent entry means nobody is listening
 * and the request should be denied rather than parked.
 */
const liveStreams = new Map(); // sessionId -> sse

// Questions a turn asks the browser (may a tool run; what now that a provider
// failed): routes/approvals.mjs. /api/chat's end-of-turn cleanup settles what a
// finished turn left open with the maps and functions handed back here.
const approvalRoutes = createApprovalRoutes({ readJson, liveStreams, listProviderModels, isValidProviderSelection });
const { pendingPermissions, pendingFallbacks, settlePermission, settleFallback } = approvalRoutes;
// Claude (your plan)'s Sign in, with no terminal (board 2026-12-04): Claude's own
// setup-token, run with Golaam's copy of it; the token is saved as Save does.
const claudeSignIn = createClaudeSignIn({
  program: () => claudeProgram({ repoRoot: REPO_ROOT }),
  spawn: (file, args, opts) => ptySpawner({ repoRoot: REPO_ROOT })(file, args, opts),
  home: CONFIG_HOME,
  save: async token => {
    await claudePlanStore.save(token);
    await engine.restart().catch(err => console.log(`[claude-plan] engine restart: ${err.message}`));
  },
  log: m => console.log(m),
});
// A sign-in still waiting stops with Golaam (its program would outlive it otherwise).
process.on('exit', () => claudeSignIn.cancel());
// What the Claude-plan provider asks: its chat's mode, and the user.
const claudePlanRoutes = createClaudePlanRoutes({
  engine, store: claudePlanStore, memory: memoryFor(CONFIG_HOME), runMemoryTool, limits: claudeLimits, services: mcpServices, readJson, log: m => console.log(m),
  signIn: claudeSignIn,
  // Delegate and Schedule for Claude on the plan (src/services/activity/tools.ts, through activity-cli.mjs).
  runTool: payload => runActivity(['tool'], payload),
  sessionModel: sessionID => readSessionModel(CONFIG_HOME, sessionID),
  // A handoff to another bot (routes/bots.mjs, created below; called only once a turn runs).
  messageBot: request => botRoutes.messageBot(request),
  botOf: sessionID => botStore.ownerOf(sessionID)?.bot ?? null,
  // Golaam's picks for Play (play-picks.mjs, through routes/play.mjs, created below).
  playPicks: args => playRoutes.picksTool(args),
});

// Bind loopback by default.
//
// A chat runs commands on this machine (in Bypass mode without asking), so
// anything that can POST /api/chat can run commands here. Binding 0.0.0.0 —
// which is what listen(PORT) with no host does — hands that to everyone on the
// network. Set GOLAAM_WEB_HOST=0.0.0.0 to expose it deliberately; the token
// below is required either way.
const HOST = process.env.GOLAAM_WEB_HOST || '127.0.0.1';

// Shared-secret token, required on every /api request.
//
// Generated per start unless GOLAAM_WEB_TOKEN is set. The browser gets it from
// the URL (?token=…) on first load and stores it; see public/chat.js. This is
// not a login system — it is the minimum that stops a random process or host
// on the same machine/network driving the chats.
const TOKEN = process.env.GOLAAM_WEB_TOKEN || crypto.randomBytes(16).toString('hex');

/**
 * Constant-time token comparison, so a wrong guess cannot be narrowed by timing.
 * Returns false on length mismatch (timingSafeEqual throws on unequal lengths).
 */
function tokenValid(candidate) {
  if (typeof candidate !== 'string') return false;
  const a = Buffer.from(candidate);
  const b = Buffer.from(TOKEN);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

/**
 * Extract the token from either the X-Golaam-Token header or a ?token= param.
 */
function requestToken(req, url) {
  const header = req.headers['x-golaam-token'];
  if (typeof header === 'string' && header) return header;
  return url.searchParams.get('token') ?? '';
}

await fsp.mkdir(ATTACH_DIR, { recursive: true });

// ---------- activity: routes/activity.mjs ----------
// Everything Golaam is doing away from the chat, read through the CLI's own
// code (activity-cli.mjs). Nothing runs here: a task is its own detached Golaam.
const runActivity = createActivityRunner({ script: activityScript(__dirname), cwd: PROJECT_ROOT });
const activityRoutes = createActivityRoutes({
  runActivity,
  // Saving the mailbox signs in to its server first (src/services/mail/account.ts): up to a minute.
  runLong: createActivityRunner({ script: activityScript(__dirname), cwd: PROJECT_ROOT, timeoutMs: 60_000 }),
  readJson: req => readJson(req),
  configHome: CONFIG_HOME,
  // Your mail saved or removed: the engine starts again, so the Mail tool comes or goes (golaam/plugins/mail.mjs).
  onMailChange: () => { void engine.restart().catch(() => {}); },
});

// ---------- Golaam's browser: routes/browser.mjs ----------
// The chat's browser card (board 16): the page's picture, Take control and Give back.
const runBrowser = createActivityRunner({ script: browserScript(__dirname), cwd: PROJECT_ROOT, timeoutMs: 60_000 });
const runBrowserLong = createActivityRunner({ script: browserScript(__dirname), cwd: PROJECT_ROOT, timeoutMs: 420_000 });
const browserRoutes = createBrowserRoutes({ configHome: CONFIG_HOME, runBrowser, runBrowserLong, onChatGptSignedOut: () => engine.restart() });
// Live inside Golaam-Web (boards 20–21): the page as it paints, and the user's hands while in control.
const browserLive = createBrowserLive({ configHome: CONFIG_HOME });
// It closes after 30 unused minutes (board 19). Asked only while it is running.
setInterval(() => {
  if (fs.existsSync(path.join(CONFIG_HOME, 'browser', 'profile', 'DevToolsActivePort'))) void runBrowser(['idle-close']);
}, 5 * 60_000).unref();

// ---------- Studio: routes/studio.mjs ----------
// Its settings file, voice list and samples, and render jobs. It is handed the
// body reader, and sendRanged, which /api/video shares.
const studioRoutes = createStudioRoutes({ readBody, sendRanged });

// Research runs: routes/research.mjs, spawning list-research.mjs beside this file.
const researchRoutes = createResearchRoutes({
  dirname: __dirname, projectRoot: PROJECT_ROOT, attachDir: ATTACH_DIR,
  // /research typed in a chat off the record is refused (board "Off the record" v3, T6a).
  isOffRecord: async ({ chat, session }) => (chat ? Boolean(offRecord.ofChat(chat)) : session ? engine.isOffRecord(session) : false),
  // Make ▾ Slides (board "Make slides", S1a): one call to the model you last chatted with, as "Here is what I understood" makes.
  talk: args => engine.talk(args),
  runsOn: () => runsOnFor(CONFIG_HOME, null),
});

// Connections — accounts, keys, services, custom providers, sign-ins — live in
// routes/connections.mjs (One Road, step 4). It gets what it shares with the
// rest of this server; the caches forgetKeyCaches() clears stay here.
// Every provider the engine knows (golaam/keys/catalog.mjs), from its own cached list.
// Each provider's docs link: the engine's own catalogue file (models.dev) has it,
// its provider list does not. Read once, again only when the file changes.
let providerDocs = { mtimeMs: -1, map: {} };
function readProviderDocs() {
  const file = path.join(CONFIG_HOME, 'opencode', 'cache', 'opencode', 'models.json');
  try {
    const { mtimeMs } = fs.statSync(file);
    if (mtimeMs !== providerDocs.mtimeMs) {
      const all = JSON.parse(fs.readFileSync(file, 'utf8'));
      providerDocs = { mtimeMs, map: Object.fromEntries(Object.entries(all).map(([id, p]) => [id, p?.doc]).filter(([, doc]) => typeof doc === 'string')) };
    }
  } catch { /* no catalogue file yet: no docs links */ }
  return providerDocs.map;
}
const providerCatalog = async () => {
  const data = await engine.catalog();
  return { data, entries: catalogEntries(data, process.env, { custom: Object.keys(readCustomProviders(CONFIG_HOME)), suggested: CHAT_KEYS, docs: readProviderDocs() }) };
};
// Check now (board E "Ready means it answers"): each account and key asked once, on demand.
const connectionCheck = createConnectionCheck({ engine, home: CONFIG_HOME });
// A saved key the last check said was refused cannot answer, on both screens (found live 2026-12-14: it counted as
// connected). Golaam's own key rows and Settings' own providers; a sign-in renews itself, so it is not judged here.
const refusedKeys = () => {
  const refused = connectionCheck.refused();
  if (!refused.size) return refused;
  const keyed = new Set([...keyRows(process.env), ...customKeyRows(CONFIG_HOME)].filter(row => row.connected && row.provider).map(row => row.provider));
  return new Set([...refused].filter(id => keyed.has(id)));
};
// Where Golaam is working (routes/reach.mjs): online or on this computer, and a knock on the picked AI's address.
const reachKnocks = createReach();
const reachOf = async ({ provider, model, force }) => {
  const catalog = await engine.catalog().catch(() => null);
  const target = reachTarget(provider, model, { catalog, custom: readCustomProviders(CONFIG_HOME), ollamaBase: ollamaBase() });
  return reachKnocks.status(target, { force });
};
const connectionsRoutes = createConnectionsRoutes({
  readBody,
  forgetKeyCaches,
  check: connectionCheck,
  refusedKeys,
  reach: reachOf,
  keys: {
    store: keyStore,
    // The picture engines' keys come from their own table, as in the old Golaam.
    // The providers connected from the whole list join the chat rows (a list the engine cannot give yet: the rows alone).
    rows: async () => {
      const rows = [...keyRows(process.env, pictureKeyRows(PICTURE_ENGINES)), ...customKeyRows(CONFIG_HOME)];
      const listed = await providerCatalog().catch(() => null);
      return listed ? [...catalogRows(listed.entries, { suggestedProviders: CHAT_KEYS.map(row => row.provider) }), ...rows] : rows;
    },
    catalog: async () => (await providerCatalog()).entries,
    // A catalogue provider's own names are written too (only safe ones: catalog.mjs isSafeKeyName).
    writable: async () => {
      const names = new Set([...writableKeyNames(pictureKeyRows(PICTURE_ENGINES)), ...customKeyNames(CONFIG_HOME)]);
      const listed = await providerCatalog().catch(() => null);
      for (const name of listed ? catalogKeyNames(listed.data) : []) names.add(name);
      return names;
    },
    isChatKey: async name => isChatKey(name) || customKeyNames(CONFIG_HOME).includes(name)
      || Boolean(await providerCatalog().then(listed => catalogKeyNames(listed.data).has(name)).catch(() => false)),
    // One connected in the engine (a sign-in, or the terminal's /connect), not an account row: the engine forgets it.
    async signOutProvider(id) {
      const entry = (await providerCatalog()).entries.find(e => e.id === id);
      if (!entry?.connected || entry.connectedBy !== 'api' || entry.account) return { ok: false, error: 'not connected in the engine' };
      await engine.request(`/auth/${encodeURIComponent(id)}`, { method: 'DELETE' });
      return { ok: true };
    },
    // Providers the user adds, any OpenAI-compatible API (golaam/keys/providers.mjs).
    providers: {
      async add(body) {
        const saved = await saveCustomProvider(CONFIG_HOME, keyStore, body);
        if (saved.keySaved) process.env[saved.def.envKey] = String(body.apiKey).trim();
        return { ok: true, label: saved.def.label, isUpdate: saved.isUpdate, keySaved: saved.keySaved };
      },
      async remove(name) {
        const gone = await deleteCustomProvider(CONFIG_HOME, keyStore, name, { otherKeys: [...writableKeyNames(pictureKeyRows(PICTURE_ENGINES))] });
        if (gone.keyRemoved) delete process.env[gone.envKey];
        return { ok: true, keyRemoved: gone.keyRemoved, switchedToLocal: false };
      },
    },
    // SerperSearch and ExaSearch are offered by their keys (golaam/plugins/search.mjs),
    // MakePicture, MakeVideo, MakeSpeech by their engines' keys (golaam/plugins/media.mjs).
    restartsEngine: name => name === 'SERPER_API_KEY' || name === 'EXA_API_KEY' || MEDIA_KEY_NAMES.includes(name),
    // A provider's other keys (routes/key-pool.mjs) go with its key 1.
    extraKeys: name => keyPool.extraNames(name),
    forgetKey: name => keyPool.forget(name),
    restartEngine: () => engine.restart(),
  },
  services: mcpServices,
  accounts,
});

// ---------- /setup-golaam and /update-golaam: routes/golaam-commands.mjs ----------
// A newer Golaam for a copy from the one line on golaam.com (routes/update.mjs): the bottom-right card's
// Update now and /update-golaam on such a copy. Dormant in a git checkout.
const updates = createUpdates({ repo: REPO_ROOT, home: CONFIG_HOME, stopSelf: why => stopGolaam(why) });
const updateRoutes = createUpdateRoutes({ updates });
const golaamCommandRoutes = createGolaamCommandRoutes({ dirname: __dirname, readJson, forgetSetup: () => forgetKeyCaches(), checkConnections: picked => connectionCheck.run({ picked }), updates });

// ---------- the chat itself: routes/chat.mjs ----------
// /api/chat (a turn on the engine, streamed), /api/upload, /api/new-session and
// /api/stop. It is handed the mode a turn falls back on, the files the page may
// show, the questions parked for a turn, and the engine.
// What is using the disk, and the few things safe to remove: routes/storage.mjs.
const { scanStorage, removeStorageItem } = createStorage();

// A chat is told when the work it handed off ends (routes/reports.mjs); its
// user turns and report turns take turns (chatRoutes, created next).
const chatReports = createReports({
  engine, runActivity, busy: id => chatRoutes.engineTurnRunning(id) || botRoutes.isBusy(id), log: m => console.log(m),
  // Bots' one chats: told even when not open yet, as the bot (routes/bots.mjs).
  extraChats: () => botRoutes.reportChats(),
  extrasFor: chat => botRoutes.reportExtras(chat),
  onTold: (chat, turn) => botRoutes.reportTold(chat, turn),
  // Golaam's desk: what Activity noticed, told in Golaam's one chat (src/services/activity/desk.ts).
  deskChat: () => botRoutes.deskChat(),
});
chatReports.start();
// ---------- when a model fails: routes/fallback.mjs ----------
// The user's backups (Settings), the bench, and what the card offers: the other
// providers OpenCode can answer with now, each with its default model (Golaam's
// own default for a vendor first, as the pickers do).
const providerName = async id => (await engine.providers().catch(() => [])).find(p => p.id === id)?.name ?? id;
// ---------- several keys for one provider: routes/key-pool.mjs ----------
// A provider connected by one key name (not a sign-in, not one needing several
// values) and the model's library: what the pool needs to hand a key over.
const keyEntries = new WeakMap();
const keyOf = async (provider, model) => {
  const data = await engine.catalog();
  const p = (Array.isArray(data?.all) ? data.all : []).find(x => x.id === provider);
  if (!p) return null;
  let entries = keyEntries.get(data);
  if (!entries) keyEntries.set(data, (entries = catalogEntries(data, process.env, { suggested: CHAT_KEYS })));
  const custom = readCustomProviders(CONFIG_HOME)[provider];
  const entry = entries.find(e => e.id === provider);
  const names = custom?.envKey ? [custom.envKey] : entry && entry.how === 'key' && entry.connectedBy !== 'api' ? entry.keys.map(k => k.name) : [];
  if (names.length !== 1) return null;
  const m = (model && p.models?.[model]) || Object.values(p.models ?? {})[0];
  return { name: names[0], npm: m?.api?.npm ?? p.npm ?? null };
};
const keyPool = createKeyPool({ home: CONFIG_HOME, env: process.env, keyOf });
const keyPoolRoutes = createKeyPoolRoutes({ pool: keyPool, readJson, secret: ENGINE_KEY_SECRET, keyOf, keyStore, env: process.env, checkValue: checkKeyValue, restartEngine: () => engine.restart() });
const fallbackKit = {
  fallback,
  names: providerName,
  // Several keys for one provider: the next key first (routes/key-pool.mjs).
  pool: keyPool,
  // The card's rows (board "Fallback, compared": the old Golaam's card).
  async choices(current) {
    const list = await engine.providers().catch(() => []);
    return cardChoices({ providers: list, current, keys: CHAT_KEYS, benchedUntil: m => fallback.benchedUntil(m), isRefused: m => fallback.isRefused(m) });
  },
};
const fallbackRoutes = createFallbackRoutes({ fallback, readJson, names: providerName });
// How full a chat is and what fills it, for the page and the terminal (routes/context.mjs).
const contextRoutes = createContextRoutes({ engine, home: CONFIG_HOME });
// Everything you sent, page and terminal, for Ctrl+R and the page's ↑ ↓ (routes/history.mjs).
const historyRoutes = createHistoryRoutes({ engine, home: CONFIG_HOME, offRecord });
// Off the record: a chat left is erased with every copy; leftovers at start (routes/off-record.mjs).
const offRecordRoutes = createOffRecordRoutes({ engine, offRecord, history: historyRoutes, attachDir: ATTACH_DIR, compact: () => checkpointEngineDatabases(CONFIG_HOME), log: m => console.log(m) });
// /btw: a side question in a copy of the chat, never added to it (routes/btw.mjs).
const btwRoutes = createBtwRoutes({ engine, readJson });
// Welcome back's note, from what is saved (routes/welcome.mjs).
const welcomeRoutes = createWelcomeRoutes({ engine, readActivity: () => runActivity(['today']) });
// /tag: words on chats, in OpenCode's own metadata for each (routes/tags.mjs).
const tagRoutes = createTagRoutes({ engine, readJson });
// /insights: a report written by the model you picked, from the chat index (routes/insights.mjs).
const insightsRoutes = createInsightsRoutes({ engine, chats: () => historyRoutes.chats(), readJson });
// The spend warning: your amount and the providers you pay for (routes/spend.mjs).
// Chats off the record count here too, by their numbers only (step 3, T1a).
const spendRoutes = createSpendRoutes({ home: CONFIG_HOME, engine, chats: () => historyRoutes.usage(), readJson });
// /files: the files in this chat, and opening one (board "Batch 2, drawn", E).
const chatFilesRoutes = createChatFilesRoutes({ engine, readJson });
// Your own status line, the same on both screens (board "Batch 3, drawn", B).
const permissionsRoutes = createPermissionsRoutes({ store: permissionsStore, readJson, onChange: () => void engine.ownRulesChanged() });
// A colour for one chat (board "Batch 3, drawn", A).
const chatColorRoutes = createChatColorRoutes({ engine, readJson });
// Settings › Look: the theme, kept in Golaam's home so the page and the app agree.
const lookRoutes = createLookRoutes({ home: CONFIG_HOME, readJson });
// Models for this computer (routes/local-models.mjs). A model installed or removed, or the computer set by
// hand, restarts the engine, which reads Ollama's models and this computer as it starts; several close
// together (two downloads ending) restart it once.
let localModelsRestart = null;
const localModelRoutes = createLocalModelRoutes({
  home: CONFIG_HOME,
  readJson,
  onModelsChanged: () => {
    localModelRoutes.forgetFits();
    clearTimeout(localModelsRestart);
    localModelsRestart = setTimeout(() => { void engine.restart().catch(err => console.log(`[local-models] engine restart: ${err.message}`)); }, 1500);
  },
});
const statusLineRoutes = createStatusLineRoutes({ home: CONFIG_HOME, engine, chats: () => historyRoutes.usage(), resolveWorkspace: id => workspaceStore.resolve(id), readJson });
// Job search's six steps, read from its own files only (board "Applications", 3.1, step 1).
const jobStepsRoutes = createJobStepsRoutes({ home: CONFIG_HOME });
// Applications' study profile, in its own file beside Job search's (step 2a).
const studiesRoutes = createStudiesRoutes({ home: CONFIG_HOME, readJson });
// Applications' one box: the picked model says what the person is after (step 2b).
const understandRoutes = createUnderstandRoutes({ home: CONFIG_HOME, engine, readJson, runsOn: () => runsOnFor(CONFIG_HOME, null) });
// Applications' Tracking (step 4): roads followed and cards tracked (Activity's schedules, read as Activity
// reads them) and Job search's own tracker file, read only.
const trackingRoutes = createTrackingRoutes({ home: CONFIG_HOME, listSchedules: async () => (await runActivity(['scheduled'])).items ?? [] });
// The Golaam terminal's mode for its chats (routes/terminal.mjs).
const terminalRoutes = createTerminalRoutes({
  readJson,
  setMode: (sessionID, mode) => engine.setTerminalMode(sessionID, mode),
  // /offrecord (board "Off the record" v3): started by the engine, erased when the terminal leaves it.
  offRecord: { start: opts => engine.startOffRecord(opts), leave: (sessionID, to) => offRecordRoutes.leaveSession(sessionID, to) },
  // A terminal chat that failed: the page's card, the same rules (board "Fallback, compared").
  fallback: createTerminalFallback({ pool: keyPool,
    engine,
    fallback,
    choices: fallbackKit.choices,
    names: providerName,
    listModels: provider => listProviderModels(provider),
    ownedByPage: async sessionID => Boolean(await engine.chatFor(sessionID).catch(() => null)),
  }),
});

// ---------- Bots: routes/bots.mjs, golaam/bots ----------
// Named helpers, each with its own one chat, memory and settings (Hermes' Bot Mode).
const botRoutes = createBotRoutes({
  home: CONFIG_HOME, engine, readJson, makeSSE, isValidProvider: isValidProviderSelection, fallbackKit,
  runActivity: (args, payload) => runActivity(args, payload),
  // A bot cannot take a plugin's name: both answer to @name (every service Golaam lists, and every one added).
  takenNames: async () => {
    const { services, otherServices } = await mcpServices.list();
    return [...services.map(s => s.id), ...otherServices.map(o => o.name)];
  },
  // A face made by the picture engine the user chose (golaam/engines).
  pictures: {
    info() {
      const r = resolvePictureEngine();
      if ('error' in r) return { ok: false, message: r.error };
      const connected = isPictureEngineConnected(r.engine);
      return { ok: connected, engine: r.engine.label, model: r.model.label, free: !!r.engine.free, cost: r.engine.cost, message: connected ? null : howToConnect() };
    },
    make: async prompt => (await makePictures({ prompt, shape: 'square', count: 1 })).files[0],
  },
  defaultCwd: () => workspaceStore.resolve(DEFAULT_WORKSPACE_ID)?.path ?? CONFIG_HOME,
  busy: chatId => chatRoutes.engineTurnRunning(chatId),
  lastModel: sessionID => readSessionModel(CONFIG_HOME, sessionID),
  // message_bot comes with the first bot of the user's own and goes with the last (golaam/plugins/bots.mjs).
  restartEngine: () => engine.restart(),
});
const chatRoutes = createChatRoutes({
  bots: botRoutes,
  // Small local models (Ollama): the old Golaam's short tool list; GOLAAM_LOCAL_ALL_TOOLS=1 lifts it.
  localTools: {
    isLocal: provider => provider === 'ollama' && !/^(1|true)$/i.test(process.env.GOLAAM_LOCAL_ALL_TOOLS ?? ''),
    async denyFor(message, cwd) {
      const toolIds = await engine.request('/experimental/tool/ids', { directory: cwd });
      const servers = Object.keys((await mcpServices.mcpConfig()).mcp ?? {});
      return localDeny({ toolIds: Array.isArray(toolIds) ? toolIds : [], servers, message });
    },
  },
  fallbackKit,
  askFallback: (sessionId, info) => approvalRoutes.askFallback(sessionId, info),
  reports: chatReports,
  onModelUsed: (provider, model) => recordLastModel(CONFIG_HOME, provider, model),
  readJson, permissionModes: PERMISSION_MODES, defaultPermissionMode: DEFAULT_PERMISSION_MODE, isValidProviderSelection,
  attachDir: ATTACH_DIR, liveStreams, findImagePaths, findVideoPaths, findAudioPaths,
  pendingPermissions, pendingFallbacks, settlePermission, settleFallback,
  newClientSessionId, isSafeSessionId, makeSSE, readSessions, engine,
  leaveChat: chatId => offRecordRoutes.leave(chatId),
  resolveWorkspace: id => {
    const chosen = workspaceStore.resolve(id);
    if (chosen) workspaceStore.touch(chosen.id);
    return chosen;
  },
});

// The routes that read the side lists (models, providers, usage, setup, slash
// commands, past chats): routes/lists.mjs, beside the lists themselves.
const listRoutes = createListRoutes({
  isValidProviderSelection, readUsage, readSetupChecks, listCommands, readSessions, readTranscript, deleteSession, engine, refusedKeys,
  localFits: models => localModelRoutes.fitsFor(models),
});

async function readJson(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', c => (raw += c));
    req.on('end', () => {
      if (!raw) return resolve({});
      try { resolve(JSON.parse(raw)); } catch (err) { reject(err); }
    });
    req.on('error', reject);
  });
}

// ---------- Play: Stremio-compatible addon client ----------
// routes/play.mjs: its helpers, and the /api/play routes below.
// play_picks comes with the first add-on that gives lists and goes with the last (golaam/plugins/play.mjs).
const playRoutes = createPlayRoutes({ readJson, token: TOKEN, port: PORT, restartEngine: () => engine.restart() });
// Studio's projects (decisions/0004, 4a): each a folder in Studio's own folder, registered as a workspace so its chat works there.
const studioProjectRoutes = createStudioProjectRoutes({ home: CONFIG_HOME, readJson, addWorkspace: (dir, name) => workspaceStore.add(dir, name) });
// Openers give the page a one-time code, never the key itself (routes/open-codes.mjs, security L2).
const openCodes = createOpenCodes({ token: TOKEN, readJson });

// ---------- HTTP ----------
async function handleRequest(req, res) {
  const start = Date.now();
  res.on('finish', () =>
    console.log(requestLine(req, res.statusCode, Date.now() - start)));

  try {
    // Only requests addressed to this computer (routes/request-guard.mjs; DNS rebinding, security review L1).
    if (!hostAllowed(req.headers.host, HOST)) {
      res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end(NOT_THIS_COMPUTER);
      return;
    }
    const url = new URL(req.url, `http://${req.headers.host}`);

    // Every /api route requires the token. Static assets do not: the page has
    // to load in order to read the token out of the URL and send it back, and
    // serving HTML/CSS/JS grants nothing on its own. All execution paths
    // (/api/chat in particular) are behind this gate.
    // The engine's own question (which key for this request): its secret, never the page's token.
    if (await keyPoolRoutes.handlePick(req, res, url)) return;
    // The page swapping an opener's one-time code for the key: the code is its proof.
    if (await openCodes.handleRedeem(req, res, url)) return;
    // A link code opens only the one address it was made for (a chat's picture in a new tab).
    if (url.pathname.startsWith('/api/') && !tokenValid(requestToken(req, url)) && !openCodes.opens(req.method, url)) {
      res.writeHead(401, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        error: 'Unauthorized: missing or invalid token. Open the URL printed by golaam-web on startup.',
      }));
      return;
    }

    if (await openCodes.handleMint(req, res, url)) return;

    // "Are you running, and are you Golaam?": the app launcher asks before opening a window (golaam/open-golaam.ps1).
    if (req.method === 'GET' && url.pathname === '/api/alive') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, name: 'Golaam', pid: process.pid }));
      return;
    }

    // Which windows are open, and "golaam-next stop" (routes/presence.mjs).
    if (presence.handle(req, res, url)) return;
    // Its own address: /api/stop is the page's Stop button (stop this answer, routes/chat.mjs).
    // Sharing it, the Stop button shut the whole of Golaam down (the break-it pass, 2026-10-29).
    if (req.method === 'POST' && url.pathname === '/api/shutdown') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
      setImmediate(() => stopGolaam('asked to stop'));
      return;
    }

    // The side lists: routes/lists.mjs.
    if (await listRoutes.handle(req, res, url)) return;

    // The chat itself: routes/chat.mjs.
    if (await chatRoutes.handle(req, res, url)) return;
    if (await botRoutes.handle(req, res, url)) return;
    if (await fallbackRoutes.handle(req, res, url)) return;
    if (await terminalRoutes.handle(req, res, url)) return;
    if (await contextRoutes.handle(req, res, url)) return;
    if (await historyRoutes.handle(req, res, url)) return;
    if (await offRecordRoutes.handle(req, res, url)) return;
    if (await btwRoutes.handle(req, res, url)) return;
    if (await welcomeRoutes.handle(req, res, url)) return;
    if (await tagRoutes.handle(req, res, url)) return;
    if (await insightsRoutes.handle(req, res, url)) return;
    if (await spendRoutes.handle(req, res, url)) return;
    if (await chatFilesRoutes.handle(req, res, url)) return;
    if (await statusLineRoutes.handle(req, res, url)) return;
    if (await jobStepsRoutes.handle(req, res, url)) return;
    if (await studiesRoutes.handle(req, res, url)) return;
    if (await understandRoutes.handle(req, res, url)) return;
    if (await trackingRoutes.handle(req, res, url)) return;
    if (await permissionsRoutes.handle(req, res, url)) return;
    if (await chatColorRoutes.handle(req, res, url)) return;
    if (await lookRoutes.handle(req, res, url)) return;
    if (await localModelRoutes.handle(req, res, url)) return;
    if (await workspaceRoutes.handle(req, res, url)) return;
    if (await memoryRoutes.handle(req, res, url)) return;
    if (await activityRoutes.handle(req, res, url)) return;
    if (await browserLive.handle(req, res, url, readJson)) return;
    if (await browserRoutes.handle(req, res, url)) return;
    if (req.method === 'GET' && url.pathname === '/api/audio') {
      await serveToolAudio(req, res, url);
      return;
    }
    if (req.method === 'GET' && url.pathname === '/api/video') {
      await serveToolVideo(req, res, url);
      return;
    }
    if (req.method === 'GET' && url.pathname === '/api/storage') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(await scanStorage({ force: url.searchParams.get('fresh') === '1' })));
      return;
    }
    if (req.method === 'DELETE' && url.pathname === '/api/storage') {
      // The path is checked against a shape allow-list in storage.mjs;
      // anything else is refused there rather than reasoned about here.
      const payload = await removeStorageItem(url.searchParams.get('path'));
      res.writeHead(payload.removed ? 200 : 400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(payload));
      return;
    }
    if (req.method === 'GET' && url.pathname === '/api/gallery') {
      // What Golaam has made: pictures, videos and speech, newest first.
      // The files themselves still come from /api/image, /api/video and
      // /api/audio, which already validate a path against the roots.
      const asked = Number.parseInt(url.searchParams.get('limit') ?? '', 10);
      const payload = await listGallery(Number.isFinite(asked) && asked > 0 ? Math.min(asked, 500) : 200);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(payload));
      return;
    }
    if (req.method === 'POST' && url.pathname === '/api/gallery/reveal') {
      // Opens the local file manager. Only possible because this server
      // runs on the same machine as the browser.
      const payload = await revealMedia(url.searchParams.get('path'));
      res.writeHead(payload.revealed ? 200 : 400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(payload));
      return;
    }
    if (req.method === 'DELETE' && url.pathname === '/api/gallery') {
      const payload = await deleteMedia(url.searchParams.get('path'));
      res.writeHead(payload.deleted ? 200 : 400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(payload));
      return;
    }
    if (req.method === 'GET' && url.pathname === '/api/image') {
      return serveImage(req, res, url);
    }
    // Questions to the browser: routes/approvals.mjs.
    if (await approvalRoutes.handle(req, res, url)) return;
    if (await claudePlanRoutes.handle(req, res, url)) return;
    // ---------- Studio: routes/studio.mjs ----------
    if (await studioRoutes.handle(req, res, url)) return;
    // Connections: every account, key, service and custom provider Golaam can
    // use, and signing in to them — routes/connections.mjs, which relays to the
    // CLI's own code and never sends a key value back to the page.
    if (await connectionsRoutes.handle(req, res, url)) return;
    if (await keyPoolRoutes.handle(req, res, url)) return;

    // Which engine makes pictures and videos: the lists are the CLI's own, and
    // only the choice is written here — routes/engines.mjs.
    if (await engineRoutes.handle(req, res, url)) return;
    // ---------- Play (Stremio-compatible addons): routes/play.mjs ----------
    if (await playRoutes.handle(req, res, url)) return;
    if (await studioProjectRoutes.handle(req, res, url)) return;
    // ---------- Research (Reach): routes/research.mjs ----------
    if (await researchRoutes.handle(req, res, url)) return;
    if (await updateRoutes.handle(req, res, url)) return;
    if (await golaamCommandRoutes.handle(req, res, url)) return;
    if (req.method === 'GET') {
      return serveStatic(req, res);
    }
    res.writeHead(404).end('Not found');
  } catch (err) {
    console.error('handler error:', err);
    if (!res.headersSent) {
      // Plain words to the page; the error itself (a stack, a path) stays in the log above (security review L3).
      res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Something went wrong in Golaam. The details are in its log.');
    } else {
      res.end();
    }
  }
}
const server = http.createServer(handleRequest);

// The page's long streams over one WebSocket, through handleRequest (routes/page-channel.mjs, break-it H3).
const pageChannel = createPageChannel({ handle: handleRequest, tokenValid });
server.on('upgrade', (req, socket, head) => {
  if (!hostAllowed(req.headers.host, HOST)) { socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n'); return; }
  if (!pageChannel.upgrade(req, socket, head)) socket.destroy();
});

server.on('clientError', (err, sock) => {
  if (!sock.destroyed) sock.destroy();
});

/**
 * Say what went wrong, rather than throwing a raw Node stack.
 *
 * An unhandled 'error' on the server prints `Error: listen EADDRINUSE` over
 * fifteen lines of internal frames — for a situation with a one-line
 * explanation and an obvious fix. Found while testing a fresh clone, where a
 * leftover server from an earlier run was still on 3737 and the output looked
 * like the new checkout was broken.
 */
/**
 * The pid holding a port, or null.
 *
 * Only used to print a ready-to-paste kill command. Synchronous on purpose:
 * this runs on the way out, and an async lookup would race the process exit.
 * Every failure path returns null, which falls back to the two-step
 * instructions — a missing pid must never turn a friendly message into a crash.
 */
function findPortHolder(port) {
  try {
    if (process.platform === 'win32') {
      const out = execFileSync('netstat', ['-ano'], {
        encoding: 'utf8', timeout: 4000, windowsHide: true,
      });
      for (const line of out.split(/\r?\n/)) {
        // LISTENING only: the same port shows several TIME_WAIT rows whose pid
        // column is 0, and offering `taskkill /PID 0` would be worse than
        // offering nothing.
        if (!line.includes('LISTENING')) continue;
        if (!new RegExp(`[:.]${port}\\s`).test(line)) continue;
        const pid = line.trim().split(/\s+/).pop();
        if (pid && pid !== '0') return pid;
      }
      return null;
    }
    const out = execFileSync('lsof', ['-ti', `:${port}`, '-sTCP:LISTEN'], {
      encoding: 'utf8', timeout: 4000,
    });
    return out.trim().split(/\s+/)[0] || null;
  } catch {
    // lsof absent, netstat restricted, timeout — the fallback text still works.
    return null;
  }
}

server.on('error', err => {
  if (err.code === 'EADDRINUSE') {
    // GOLAAM: name the fix, not just the fault. "Close it" is useless advice
    // when the window that started it is already gone — which is the usual
    // case, and the one that leaves a user stuck. Reported exactly that way.
    //
    // The commands are per-platform because `PORT=3800 golaam-web` is bash
    // syntax that fails in cmd.exe, where this is most often read.
    // Look the PID up HERE rather than telling the user to. The previous
    // version printed `taskkill /PID <the number in the last column> /F`,
    // meaning it as a placeholder; it was pasted literally, twice, and
    // answered "The system cannot find the file specified." A command a person
    // has to edit before it works is a command that will be run unedited.
    //
    // The server knows its own port, so it can find the holder and print one
    // line that runs as-is.
    const pid = findPortHolder(PORT);
    const stop =
      process.platform === 'win32'
        ? '  Stop the one already running:\n' +
          (pid
            ? `    taskkill /PID ${pid} /F\n`
            : `    netstat -ano | findstr :${PORT}\n` +
              '    taskkill /PID <paste the number from the last column> /F\n') +
          '\n  Or use a different port:\n' +
          '    set PORT=3800 && golaam-web'
        : '  Stop the one already running:\n' +
          // Two alternatives when the pid lookup found nothing, because the
          // usual reason it found nothing is that lsof is not installed —
          // suggesting lsof alone would name the very tool that is missing.
          // ss ships with iproute2 on modern Linux; lsof is the macOS default.
          (pid
            ? `    kill ${pid}\n`
            : `    lsof -ti :${PORT} | xargs kill\n` +
              `    # or, if lsof is not installed:\n` +
              `    ss -lptn 'sport = :${PORT}'\n`) +
          '\n  Or use a different port:\n' +
          '    PORT=3800 golaam-web';
    console.error(
      `golaam-web: port ${PORT} is already in use.\n` +
        '  Another golaam-web is still running — often one whose terminal was\n' +
        '  closed without stopping it (Ctrl+C in that window is the clean way).\n' +
        '\n' +
        stop,
    );
  } else if (err.code === 'EACCES') {
    console.error(
      `golaam-web: not allowed to listen on port ${PORT}.\n` +
        '  Ports below 1024 need admin rights; pick a higher one:\n' +
        (process.platform === 'win32'
          ? '    set PORT=3800 && golaam-web'
          : '    PORT=3800 golaam-web'),
    );
  } else {
    console.error(`golaam-web: could not start — ${err.message}`);
  }
  process.exit(1);
});

server.listen(PORT, HOST, () => {
  const shown = HOST === '0.0.0.0' ? 'localhost' : HOST;
  // The key on a screen a person watches, as before; never into a log file (a hidden start's, security L2).
  for (const line of readyLine({ host: shown, port: PORT, token: TOKEN, screen: Boolean(process.stdout.isTTY) })) console.log(line);
  // WHICH folder this server reads and writes. Printed always, because the page
  // can now delete chats and files, so "which Golaam am I talking to" stopped
  // being a harmless question.
  //
  // The failure it exists for: a second server started on a busy port exits
  // with EADDRINUSE and the FIRST one keeps serving — same URL, same token, a
  // different config home. Anything destructive then lands somewhere the
  // caller did not intend, silently. This line is how that is noticed.
  console.log(`  Config home: ${process.env.GOLAAM_CONFIG_DIR ?? path.join(os.homedir(), '.golaam-next')}`);
  // Where this Golaam is and its token, for the Start menu's "Golaam" app (routes/server-file.mjs).
  try { writeServerFile(CONFIG_HOME, { port: Number(PORT), token: TOKEN }); } catch (err) { console.error(`could not note where Golaam runs: ${err.message}`); }
  if (HOST === '0.0.0.0') {
    console.warn(
      'WARNING: GOLAAM_WEB_HOST=0.0.0.0 exposes this server to your whole network. ' +
        'A chat can run commands on this machine, so anyone with the token can too.',
    );
  }
  // Start OpenCode now, so the first message does not wait for it.
  // GOLAAM_WEB_NO_ENGINE: the start-up test (server-start.test.mjs) checks this server comes up, without an OpenCode.
  if (!process.env.GOLAAM_WEB_NO_ENGINE) engine.start().catch(err => console.error(`Golaam's engine did not start: ${err.message}`));
  // Chats off the record a stop could not erase (a crash, the power cut): erased now.
  if (!process.env.GOLAAM_WEB_NO_ENGINE && offRecord.list().length) {
    void offRecordRoutes.sweep().then(n => { if (n) console.log(`golaam-next: erased ${n} chat(s) left off the record.`); }).catch(() => {});
  }

  // Warm the catalogue now rather than on the first `/` typed. With the disk
  // cache this is usually instant; on a cold cache it overlaps with the user
  // opening the browser instead of with them waiting on an empty menu.
  // Deliberately not awaited — the server is already serving.
  listCommands().catch(() => {});

  // An open Golaam-Web keeps schedules and watches running ("While Golaam is
  // open", src/services/activity/runner.ts): the runner is started once here,
  // and the presence file touched every minute while this server is up.
  runActivity(['presence']).catch(() => {});
  setInterval(() => {
    try {
      fs.mkdirSync(path.dirname(PRESENCE_FILE), { recursive: true });
      fs.writeFileSync(PRESENCE_FILE, String(Date.now()));
    } catch { /* the runner stops sooner, no more */ }
  }, 60_000).unref();
  // A hidden Golaam waits for its first window, then for its last to close.
  presence.start();
});
