// ─────────────────────────────────────────────────────────────────────────────
// The tunnel that carries ChatGPT's tool calls to this computer
// ─────────────────────────────────────────────────────────────────────────────
// ChatGPT's servers cannot reach a program on the user's computer directly.
// OpenAI's tunnel-client (github.com/openai/tunnel-client) holds an outbound
// connection to an OpenAI "tunnel"; a ChatGPT connector bound to that tunnel
// sends its MCP calls down it, and tunnel-client hands each one to a local
// stdio MCP server — here `bun mcp-main.ts` (mcpServer.ts).
//
// What the user does once, in their own accounts (Golaam cannot):
//   1. platform.openai.com → Tunnels: create a tunnel, and an API key with
//      Tunnels Read + Use.
//   2. Settings > Accounts & models > ChatGPT Web: the Tunnel ID and the key
//      (golaam-next; the key is stored privately and never shown again).
//   3. ChatGPT → Settings: turn on Developer mode, create a connector named
//      exactly "Golaam Next" on that tunnel with Authentication None, and set its
//      Permissions to "Allow all actions". Low-risk-only lets ChatGPT list the
//      tools but blocks every call; upstream's tunnel log shows exactly that.
//
// Golaam downloads its own pinned tunnel-client and checks it against the
// release's SHA-256 list, as upstream does. tunnel-client keeps the runtime
// going in the background; Golaam restarts it when it finds it stopped.
// ─────────────────────────────────────────────────────────────────────────────

import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { chmodSync, existsSync, readFileSync, rmSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { unzipSync } from 'fflate'
import { readTunnelSetup, tunnelKeyPath } from './tunnelSetup.js'
import { atomicWriteFile, getConfigDir } from './upstream/config.js'

export const TUNNEL_CLIENT_VERSION = '0.0.12'
const RELEASE_BASE = `https://github.com/openai/tunnel-client/releases/download/v${TUNNEL_CLIENT_VERSION}`
const MAX_DOWNLOAD_BYTES = 100 * 1024 * 1024
// golaam-next's own runtime name: never the old Golaam's ('golaam').
const ALIAS = 'golaam-next'
const READY_TIMEOUT_MS = 120_000
/** A status check spawns tunnel-client; a healthy answer is trusted this long. */
const HEALTHY_CACHE_MS = 60_000

export type TunnelStatus = { ok: boolean; running: boolean; healthy: boolean; ready: boolean; detail: string }

type InstallManifest = { version: 1; tunnelClientVersion: string; asset: string; binarySha256: string }

const home = () => getConfigDir()
const profileDir = () => join(home(), 'tunnel', 'profiles')
export const tunnelClientPath = () =>
  join(home(), 'bin', process.platform === 'win32' ? 'tunnel-client.exe' : 'tunnel-client')
const manifestPath = () => join(home(), 'bin', 'tunnel-client-manifest.json')

function sha256(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex')
}

function platformAsset(): string {
  const os =
    process.platform === 'darwin' ? 'darwin' : process.platform === 'linux' ? 'linux' : process.platform === 'win32' ? 'windows' : undefined
  const arch = process.arch === 'arm64' ? 'arm64' : process.arch === 'x64' ? 'amd64' : undefined
  if (!os || !arch) throw new Error(`openai/tunnel-client has no build for ${process.platform}/${process.arch}`)
  return `tunnel-client-v${TUNNEL_CLIENT_VERSION}-${os}-${arch}.zip`
}

async function download(url: string): Promise<Uint8Array> {
  const response = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(240_000) }) // golaam-next: 21 MB once; a slow line took over 2 minutes (2026-10-01)
  if (!response.ok) throw new Error(`Download failed (${response.status}): ${url}`)
  const bytes = new Uint8Array(await response.arrayBuffer())
  if (bytes.byteLength > MAX_DOWNLOAD_BYTES) throw new Error(`Download too large: ${url}`)
  return bytes
}

/** Golaam's own copy of tunnel-client, downloaded once and verified against the release checksums. */
export async function installTunnelClient(): Promise<string> {
  const executable = tunnelClientPath()
  try {
    const manifest = JSON.parse(readFileSync(manifestPath(), 'utf8')) as Partial<InstallManifest>
    if (
      manifest.tunnelClientVersion === TUNNEL_CLIENT_VERSION &&
      manifest.binarySha256 === sha256(new Uint8Array(readFileSync(executable)))
    ) {
      return executable
    }
  } catch {
    // Not installed, or not ours: install below.
  }
  const asset = platformAsset()
  const [archive, sums] = await Promise.all([
    download(`${RELEASE_BASE}/${asset}`),
    download(`${RELEASE_BASE}/SHA256SUMS.txt`),
  ])
  const line = new TextDecoder()
    .decode(sums)
    .split(/\r?\n/)
    .find(candidate => candidate.trim().endsWith(asset))
  const expected = line?.trim().split(/\s+/)[0]?.toLowerCase()
  if (!expected || !/^[a-f0-9]{64}$/.test(expected)) throw new Error(`SHA256SUMS.txt lists no checksum for ${asset}`)
  if (sha256(archive) !== expected) throw new Error(`Checksum mismatch for ${asset}; not installing it.`)
  const wanted = process.platform === 'win32' ? 'tunnel-client.exe' : 'tunnel-client'
  const entry = Object.entries(unzipSync(archive)).find(([name]) => basename(name) === wanted)
  if (!entry) throw new Error(`${asset} does not contain ${wanted}`)
  atomicWriteFile(executable, entry[1], { mode: 0o700 })
  if (process.platform !== 'win32') chmodSync(executable, 0o700)
  const version = await run(executable, ['--version'], 15_000)
  if (!`${version.stdout}${version.stderr}`.includes(TUNNEL_CLIENT_VERSION)) {
    rmSync(executable, { force: true })
    throw new Error(`The downloaded tunnel-client did not report version ${TUNNEL_CLIENT_VERSION}`)
  }
  const manifest: InstallManifest = {
    version: 1,
    tunnelClientVersion: TUNNEL_CLIENT_VERSION,
    asset,
    binarySha256: sha256(entry[1]),
  }
  atomicWriteFile(manifestPath(), `${JSON.stringify(manifest, null, 2)}\n`)
  return executable
}

/** tunnel-client parses its MCP command with backslash escapes on every platform. */
function quoteForTunnel(value: string): string {
  if (/[\r\n]/.test(value)) throw new Error('The connector command must not contain line breaks')
  if (process.platform !== 'win32' && /^[A-Za-z0-9_./:@%+=,-]+$/.test(value)) return value
  return `"${value.replaceAll('\\', '\\\\').replaceAll('"', '\\"')}"`
}

/**
 * The command tunnel-client runs for each connector session: golaam-next's
 * connector entry (mcp-main.ts, beside this file) under Bun. Recorded in the
 * tunnel profile, so it names this install, found from this file.
 */
export function connectorCommand(
  execPath = process.execPath,
  entry = join(dirname(fileURLToPath(import.meta.url)), 'mcp-main.ts'),
  configHome = home(),
): string {
  const bun = /bun(\.exe)?$/i.test(basename(execPath)) ? execPath : process.platform === 'win32' ? 'bun.exe' : 'bun'
  return [bun, entry, '--home', configHome].map(quoteForTunnel).join(' ')
}

type RunResult = { status: number; stdout: string; stderr: string }

function run(executable: string, args: readonly string[], timeoutMs: number): Promise<RunResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(executable, args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', chunk => {
      stdout += chunk
    })
    child.stderr.on('data', chunk => {
      stderr += chunk
    })
    const timer = setTimeout(() => child.kill(), timeoutMs)
    child.once('error', error => {
      clearTimeout(timer)
      reject(error)
    })
    child.once('close', code => {
      clearTimeout(timer)
      resolve({ status: code ?? -1, stdout, stderr })
    })
  })
}

/** Tunnel ids and keys never reach a message the user might paste somewhere. */
function redact(text: string): string {
  return text
    .replace(/tunnel_[a-f0-9]{32}/g, '[tunnel-id]')
    .replace(/sk-[A-Za-z0-9_-]{12,}/g, '[key]')
    .slice(0, 1_500)
}

export function parseTunnelStatus(output: string, exitStatus = 0): TunnelStatus {
  if (exitStatus !== 0) {
    return { ok: false, running: false, healthy: false, ready: false, detail: redact(output) }
  }
  try {
    const parsed = JSON.parse(output) as Record<string, unknown>
    const running = parsed.process_running === true
    const healthy = parsed.healthy === true
    const ready = parsed.ready === true
    const issues =
      parsed.local && typeof parsed.local === 'object' && Array.isArray((parsed.local as { issues?: unknown }).issues)
        ? ((parsed.local as { issues: unknown[] }).issues).filter(issue => typeof issue === 'string').slice(0, 3)
        : []
    const remoteError = typeof parsed.remote_error === 'string' && parsed.remote_error ? [parsed.remote_error] : []
    const ok = running && healthy && ready
    return {
      ok,
      running,
      healthy,
      ready,
      detail: ok ? 'running, healthy and ready' : redact([`running=${running}`, `healthy=${healthy}`, `ready=${ready}`, ...remoteError, ...issues].join('; ')),
    }
  } catch {
    return { ok: false, running: false, healthy: false, ready: false, detail: `unreadable status: ${redact(output)}` }
  }
}

export async function tunnelStatus(): Promise<TunnelStatus> {
  const executable = tunnelClientPath()
  if (!existsSync(executable)) {
    return { ok: false, running: false, healthy: false, ready: false, detail: 'tunnel-client is not installed' }
  }
  const result = await run(executable, ['runtimes', 'status', ALIAS, '--json'], 20_000)
  return parseTunnelStatus(result.stdout.trim() || result.stderr.trim(), result.status)
}

let healthyUntil = 0

/** Start (or restart) the tunnel runtime with Golaam's connector command, and wait until it is ready. */
export async function connectTunnel(): Promise<TunnelStatus> {
  const setup = readTunnelSetup()
  if (!setup) throw new Error('No tunnel is set up. Set one up under Settings > Accounts & models > ChatGPT Web.')
  if (!existsSync(tunnelKeyPath())) throw new Error('The tunnel API key is missing. Enter it again under Settings > Accounts & models > ChatGPT Web.')
  const executable = await installTunnelClient()
  const result = await run(
    executable,
    [
      'runtimes',
      'connect',
      '--alias',
      ALIAS,
      '--profile',
      ALIAS,
      '--profile-dir',
      profileDir(),
      '--tunnel-client-bin',
      executable,
      '--tunnel-id',
      setup.tunnelId,
      '--runtime-api-key',
      `file:${tunnelKeyPath()}`,
      '--mcp-command',
      connectorCommand(),
      '--json',
    ],
    READY_TIMEOUT_MS,
  )
  if (result.status !== 0) {
    throw new Error(`tunnel-client could not start the tunnel: ${redact(result.stderr.trim() || result.stdout.trim())}`)
  }
  const deadline = Date.now() + READY_TIMEOUT_MS
  let status = await tunnelStatus()
  while (!status.ok && Date.now() < deadline) {
    await new Promise(resolve => setTimeout(resolve, 1_000))
    status = await tunnelStatus()
  }
  if (status.ok) healthyUntil = Date.now() + HEALTHY_CACHE_MS
  return status
}

export async function stopTunnel(): Promise<void> {
  healthyUntil = 0
  const executable = tunnelClientPath()
  if (!existsSync(executable)) return
  await run(executable, ['runtimes', 'stop', ALIAS, '--json'], 20_000)
}

/**
 * Stop the tunnel without waiting: for a Golaam on its way out, whose exit must
 * not hang on it. Takes the ChatGPT home explicitly (see releaseChatGptWeb).
 */
export function stopTunnelInBackground(configHome = home()): void {
  healthyUntil = 0
  const executable = join(configHome, 'bin', process.platform === 'win32' ? 'tunnel-client.exe' : 'tunnel-client')
  if (!existsSync(executable)) return
  try {
    spawn(executable, ['runtimes', 'stop', ALIAS, '--json'], { detached: true, stdio: 'ignore', windowsHide: true }).unref()
  } catch {
    // Best effort: the next ChatGPT turn with tools restarts or reuses it.
  }
}

/** Before a tool-capable turn: make sure ChatGPT's calls have somewhere to arrive. */
export async function ensureTunnelRunning(): Promise<void> {
  if (Date.now() < healthyUntil) return
  const status = await tunnelStatus()
  if (status.ok) {
    healthyUntil = Date.now() + HEALTHY_CACHE_MS
    return
  }
  const started = await connectTunnel()
  if (!started.ok) throw new Error(`Golaam's tunnel is not ready: ${started.detail}`)
}
