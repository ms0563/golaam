// ─────────────────────────────────────────────────────────────────────────────
// What Golaam remembers about the user's ChatGPT tunnel
// ─────────────────────────────────────────────────────────────────────────────
// Kept apart from tunnel.ts, which downloads and runs tunnel-client, so that
// status lines and the provider router can read it without loading any of that.
// ─────────────────────────────────────────────────────────────────────────────

import { existsSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { atomicWriteFile, getConfigDir } from './upstream/config.js'

export type TunnelSetup = {
  version: 1
  tunnelId: string
  /** Offer Golaam's tools to ChatGPT. Off keeps turns text-only without forgetting the tunnel. */
  toolsEnabled: boolean
  connectedAt: string
}

const setupPath = () => join(getConfigDir(), 'tunnel', 'setup.json')
export const tunnelKeyPath = () => join(getConfigDir(), 'secrets', 'tunnel-runtime.key')

export function isTunnelId(value: string): boolean {
  return /^tunnel_[a-f0-9]{32}$/.test(value)
}

/** A regular OpenAI API key; the shape is checked so a wrong clipboard is caught before any network call. */
export function isOpenAiApiKey(value: string): boolean {
  return /^sk-[A-Za-z0-9_-]{20,}$/.test(value)
}

export function readTunnelSetup(): TunnelSetup | undefined {
  try {
    const setup = JSON.parse(readFileSync(setupPath(), 'utf8')) as Partial<TunnelSetup>
    if (setup.version !== 1 || typeof setup.tunnelId !== 'string' || !isTunnelId(setup.tunnelId)) return undefined
    return {
      version: 1,
      tunnelId: setup.tunnelId,
      toolsEnabled: setup.toolsEnabled !== false,
      connectedAt: String(setup.connectedAt ?? ''),
    }
  } catch {
    return undefined
  }
}

export function writeTunnelSetup(setup: TunnelSetup): void {
  atomicWriteFile(setupPath(), `${JSON.stringify(setup, null, 2)}\n`)
}

export function saveTunnelKey(key: string): void {
  atomicWriteFile(tunnelKeyPath(), key.trim())
}

export function clearTunnelSetup(): void {
  rmSync(setupPath(), { force: true })
  rmSync(tunnelKeyPath(), { force: true })
}

const discoveryPath = (home = getConfigDir()) => join(home, 'tunnel', 'last-discovery.json')

/**
 * The connector stamps this each time ChatGPT reads its tool list — which is
 * what ChatGPT does the moment a plugin is created on the tunnel. Setup watches
 * it to tell the user their plugin reached Golaam, instead of asking them.
 */
export function recordConnectorDiscovery(home?: string, now = Date.now()): void {
  try {
    atomicWriteFile(discoveryPath(home), JSON.stringify({ at: now }))
  } catch {
    // A tools/list must never fail over a bookkeeping file.
  }
}

export function lastConnectorDiscovery(): number | undefined {
  try {
    const at = (JSON.parse(readFileSync(discoveryPath(), 'utf8')) as { at?: unknown }).at
    return typeof at === 'number' ? at : undefined
  } catch {
    return undefined
  }
}

/** Whether ChatGPT turns should offer Golaam's tools through the connector. */
export function chatGptWebToolsEnabled(): boolean {
  if (process.env.GOLAAM_CHATGPTWEB_TOOLS === '0') return false
  const setup = readTunnelSetup()
  return Boolean(setup?.toolsEnabled) && existsSync(tunnelKeyPath())
}
