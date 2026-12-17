// Golaam replacement for the helpers the ported files imported from the reference's src/config.ts.
// The reference keeps its state under ~/.codex-chatgpt-web; Golaam keeps it in its own data folder,
// so nothing here reads or writes the reference installation. Deviations: ../UPSTREAM.md.
import { getConfigHomeDir } from "../../../../engines/home.ts";
import { chmodSync, closeSync, mkdirSync, openSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { randomUUID } from "node:crypto";

/**
 * The ChatGPT connector Golaam attaches to tool-capable turns. The user creates it once in
 * ChatGPT (Settings → Apps & Connectors → Developer mode) against Golaam's tunnel; the exact name
 * is what the browser selects, so it must match character for character. golaam-next has its
 * own ("Golaam Next", the user's choice 2026-10-01), apart from the old Golaam's "Golaam".
 */
export const CHATGPT_CONNECTOR_NAME = "Golaam Next";
export const DEV_CHATGPT_CONNECTOR_NAME = `${CHATGPT_CONNECTOR_NAME} DEV`;
/**
 * The reference's second connector, for its "manual control" (Zero Risk) mode (6.1.13+: prompt.ts
 * names whichever connector the turn selected). Golaam never turns that mode on; the name is here
 * only so the prompt compiler has its fallback, and says Golaam rather than Codex.
 */
export const ZERO_RISK_CHATGPT_CONNECTOR_NAME = `${CHATGPT_CONNECTOR_NAME} Zero Risk`;
/** The reference migrated away from an older connector name; Golaam never had one. */
export const LEGACY_CHATGPT_CONNECTOR_NAMES: readonly string[] = [];

export function isLegacyChatGptConnectorName(value: string): boolean {
  return LEGACY_CHATGPT_CONNECTOR_NAMES.includes(value);
}

export function legacyChatGptConnectorMigrationMessage(legacyName: string): string {
  return `ChatGPT connector ${JSON.stringify(legacyName)} is not the one Golaam uses.`
    + ` Create a connector named ${JSON.stringify(CHATGPT_CONNECTOR_NAME)} against Golaam's tunnel.`;
}

export function expandUserPath(value: string): string {
  if (value === "~") return homedir();
  if (value.startsWith("~/") || value.startsWith("~\\")) return join(homedir(), value.slice(2));
  return value;
}

/**
 * Root of everything ChatGPT Web stores for Golaam: diagnostics and account/checkpoint state.
 * GOLAAM_CHATGPTWEB_HOME moves it, for tests. golaam-next: under its own home
 * (~/.golaam-next/chatgptweb), never the old Golaam's app-data folder.
 */
export function getConfigDir(): string {
  const configured = process.env.GOLAAM_CHATGPTWEB_HOME?.trim();
  return resolve(expandUserPath(configured || join(getConfigHomeDir(), "chatgptweb")));
}

/** Write through a sibling temp file and rename, so a crash never leaves a truncated file. */
export function atomicWriteFile(
  path: string,
  data: string | Uint8Array,
  { mode = 0o600 }: { mode?: number } = {},
): void {
  const directory = dirname(path);
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  try { chmodSync(directory, 0o700); } catch { /* Windows ACLs are not POSIX modes. */ }
  const temp = `${path}.tmp-${process.pid}-${randomUUID()}`;
  const fd = openSync(temp, "wx", mode);
  try {
    writeFileSync(fd, data);
    closeSync(fd);
    renameSync(temp, path);
  } catch (error) {
    try { closeSync(fd); } catch { /* already closed */ }
    rmSync(temp, { force: true });
    throw error;
  }
}
