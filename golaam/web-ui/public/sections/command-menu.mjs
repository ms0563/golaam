// ─────────────────────────────────────────────────────────────────────────────
// The composer's command menu (chat.js, "slash-command autocomplete"): what Enter does while it is open
// ─────────────────────────────────────────────────────────────────────────────
// Enter fills in the highlighted command, so "/se" + Enter gives "/setup-golaam ". But when the box already
// holds that whole command, Enter runs it, as the Next terminal does: 2026-12-16, typing "/setup-golaam" and
// pressing Enter did nothing a person could see (it only added a space), and the setup never opened. Tab
// always only fills in.
// ─────────────────────────────────────────────────────────────────────────────

/** True when Enter should send what is typed rather than fill in `command` (a menu row: { name, mention? }). */
export function enterSends(value, command) {
  if (!command || command.mention) return false;
  return String(value ?? '').trim().toLowerCase() === `/${command.name}`.toLowerCase();
}
