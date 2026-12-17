// ─────────────────────────────────────────────────────────────────────────────
// golaam-next's debug log, for the code ported from the old Golaam
// ─────────────────────────────────────────────────────────────────────────────
// The ported files (services/chatgptWeb, services/browser) log through
// logForDebugging, as they did in the old Golaam. Here it is golaam-next's
// own: quiet unless GOLAAM_DEBUG is set, and then on stderr, never stdout,
// which carries the JSON line a CLI answers with (web-ui/browser-cli.mjs).
// ─────────────────────────────────────────────────────────────────────────────

export function logForDebugging(message: string, options: { level?: 'debug' | 'info' | 'warn' | 'error' } = {}): void {
  if (!process.env.GOLAAM_DEBUG) return
  process.stderr.write(`[${options.level ?? 'debug'}] ${message}\n`)
}
