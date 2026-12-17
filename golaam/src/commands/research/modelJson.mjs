// ─────────────────────────────────────────────────────────────────────────────
// A model's JSON answer, as it may come back
// ─────────────────────────────────────────────────────────────────────────────
// ChatGPT Web hands its answer back as the page's Markdown, and the page's
// Markdown escapes brackets, underscores and the like (upstream's own note,
// services/chatgptWeb/upstream/rolling-checkpoint.ts): found live 2026-10-20
// (Applications step 3), a good JSON answer read `"choices": \[ … \]` and could
// not be parsed. JSON itself escapes only " \ / b f n r t u, so a backslash
// before anything else is never JSON's: dropping it leaves valid JSON as it was
// and gives back what such a page took away. Plain JavaScript, so the page's
// server (web-ui) and the research engine (src) read answers the same way.
// ─────────────────────────────────────────────────────────────────────────────

/** The text with Markdown's backslash escapes undone; JSON's own escapes kept as they are. */
export function unmarkdown(text) {
  return String(text ?? '').replace(/\\(["\\/bfnrtu])|\\([^"\\/bfnrtu])/g, (whole, json, other) => (json ? whole : other))
}
