// ─────────────────────────────────────────────────────────────────────────────
// Which screen each chat was started on: the Next page or the Next terminal
// ─────────────────────────────────────────────────────────────────────────────
// The engine knows it only while it runs (routes/opencode.mjs onChatScreen); it
// is written down here, <home>/chat-screens.json, so history search (board
// "Batch 1, drawn", B) can say where you typed a message. Chats from before
// this was written have no screen.
// ─────────────────────────────────────────────────────────────────────────────
import fs from 'node:fs';
import path from 'node:path';

export const SCREENS_FILE = 'chat-screens.json';
const KEEP = 5000;

/** { sessionID: 'page' | 'terminal' }; empty when nothing was written. */
export function readScreens(home) {
  try {
    const all = JSON.parse(fs.readFileSync(path.join(home, SCREENS_FILE), 'utf8'));
    return all && typeof all === 'object' ? all : {};
  } catch {
    return {};
  }
}

/** Note a chat's screen; a chat seen again keeps its place. */
export function rememberScreen(home, sessionID, screen) {
  const all = readScreens(home);
  if (all[sessionID] === screen) return;
  all[sessionID] = screen;
  const kept = Object.fromEntries(Object.entries(all).slice(-KEEP));
  const file = path.join(home, SCREENS_FILE);
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(kept), 'utf8');
  fs.renameSync(tmp, file);
}
