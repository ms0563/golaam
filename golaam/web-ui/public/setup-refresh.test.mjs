import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// Film R (2026-11-27): Studio's Desk said "not set up — imaging tools not installed" right after
// /studio-setup installed them in a chat: the page read Setup once and kept it for its whole life
// (sections/rail.mjs). chat.js cannot be imported (it needs the whole page), so its wiring is read.
test('Setup is read again after each answer, not kept for the life of the page', () => {
  const chat = readFileSync(join(import.meta.dir, 'chat.js'), 'utf8');
  expect(chat).toMatch(/turnWatchers\.add\(kind => \{ if \(kind === 'idle'\) forgetSetupChecks\(\); \}\);/);
  expect(chat).toMatch(/tellTurn\('idle'/);
});
