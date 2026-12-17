// ─────────────────────────────────────────────────────────────────────────────
// Golaam's home is its owner's only (security review M3, 2026-11-05)
// ─────────────────────────────────────────────────────────────────────────────
// The home holds the chats (OpenCode's database), memory, attachments, reports,
// the sites Golaam's browser is signed in to. Folders were made with the default
// mode (755 under the usual umask, measured), so on a shared Mac or Linux
// computer another account could read them; only the secret files themselves
// were the owner's (.env, web-server.json, the Claude plan token, Telegram's
// config, the app's app.json: 600). Now the server makes the home 700 at every
// start, before anything is written: a new home is made so, an existing one is
// closed. What is inside need not change: a closed folder keeps others out of
// all of it. Windows: the profile folder is already its owner's, and a file
// mode means nothing there, so nothing is done.
//
// Tested in home-folder.test.mjs and server-start.test.mjs.
// ─────────────────────────────────────────────────────────────────────────────

import nodeFs from 'node:fs';

export const PRIVATE = 0o700;

/** Make `home` (and any missing parent) and leave it readable by its owner only. */
export function keepHomePrivate(home, { platform = process.platform, fs = nodeFs } = {}) {
  fs.mkdirSync(home, { recursive: true, mode: PRIVATE });
  if (platform === 'win32') return;
  if ((fs.statSync(home).mode & 0o777) !== PRIVATE) fs.chmodSync(home, PRIVATE);
}
