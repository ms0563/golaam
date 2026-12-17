// ─────────────────────────────────────────────────────────────────────────────
// The server's one line per request (stdout; logs/golaam.log when started hidden)
// ─────────────────────────────────────────────────────────────────────────────
// The method and the PATH only. The query is left out: an address can carry what
// the user typed (a /research topic, a search, a question), and this log only
// grows. Found live (board "Off the record" v3, 2026-10-27): a /research topic
// typed in a chat off the record stayed here after the chat was erased.
// ─────────────────────────────────────────────────────────────────────────────

export function requestLine(req, status, ms) {
  const path = String(req.url ?? '').split('?')[0];
  return `${req.method} ${path} -> ${status} (${ms}ms)`;
}
