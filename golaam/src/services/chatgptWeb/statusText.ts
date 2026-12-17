// ─────────────────────────────────────────────────────────────────────────────
// A status row from ChatGPT's page, said once
// ─────────────────────────────────────────────────────────────────────────────
// ChatGPT's page shows what it is doing ("Thinking", "Searching 10 websites") in
// rows the upstream reader hands on as Golaam's thinking text. Some rows hold
// their words twice (a second copy for the page's shimmer, or for screen
// readers), and the page's own text then reads "Searching 10 websites Searching
// 10 websites" (the user, 2026-11-10: "Thinking Thinking"). The reader is
// upstream's and tracks chatgpt.com's markup; this is Golaam's side of it: a row
// that is exactly one phrase said twice is said once. Nothing else is touched,
// and never the answer.
// ─────────────────────────────────────────────────────────────────────────────

/** A status row whose whole text is one phrase twice over becomes that phrase; any other text comes back as it is. */
export function saidOnce(text: string): string {
  const words = text.trim().split(/\s+/)
  if (words.length < 2 || words.length % 2 !== 0) return text
  const half = words.length / 2
  for (let i = 0; i < half; i++) if (words[i] !== words[i + half]) return text
  return words.slice(0, half).join(' ') + (/\n\s*$/.test(text) ? '\n' : '')
}
