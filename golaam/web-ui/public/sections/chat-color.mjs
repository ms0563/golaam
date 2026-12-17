// ─────────────────────────────────────────────────────────────────────────────
// /color: a colour for one chat, to tell chats apart (board "Batch 3, drawn", A; A1a)
// ─────────────────────────────────────────────────────────────────────────────
// Not a theme: one dot. On the page before the status bar's Golaam chip and
// beside the chat in Past chats; in the terminal, the status bar's dot. The
// prompt lines keep the mode's colour. Kept in the chat's own slot
// (routes/chat-color.mjs). The terminal uses these words and colours too.
// ─────────────────────────────────────────────────────────────────────────────

export const COLOR_KEY = 'golaamColor';
export const CHAT_COLORS = { blue: '#82aaff', green: '#7fd88f', gold: '#d4ae58', violet: '#c792ea', orange: '#f0a35e', red: '#e06c75' };
export const COLOR_CHOICES = 'Pick blue, green, gold, violet, orange or red (none takes it off).';

/** "blue", or null when it is not one of the six. */
export function cleanColor(raw) {
  const c = String(raw ?? '').trim().toLowerCase();
  return Object.hasOwn(CHAT_COLORS, c) ? c : null;
}

export function colorDotHtml(color) {
  const c = cleanColor(color);
  return c ? `<span class="chat-dot" style="color:${CHAT_COLORS[c]}" title="This chat's colour: ${c}">●</span>` : '';
}
