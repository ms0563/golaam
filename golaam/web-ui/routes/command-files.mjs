// ─────────────────────────────────────────────────────────────────────────────
// Golaam's ready-made commands (golaam/commands/*.md) for the engine
// ─────────────────────────────────────────────────────────────────────────────
// Each file is one "/" command: a short description in its front matter and
// the instruction the model follows, with $ARGUMENTS for whatever is typed after
// the command. Given to the engine with Golaam's other settings (its "command"
// setting, engine-config.mjs), they show in the page's "/" menu and the
// terminal's alike: one road for both screens.
// ─────────────────────────────────────────────────────────────────────────────
import fs from 'node:fs';
import path from 'node:path';

/** One file: `---\ndescription: …\n---\n<instruction>`; without front matter, all of it is the instruction. */
export function parseCommandFile(text) {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(text);
  if (!m) return { template: text.trim() };
  const description = /^description:\s*(.+)$/m.exec(m[1])?.[1]?.trim();
  return { ...(description ? { description } : {}), template: m[2].trim() };
}

/** The commands in a folder as the engine's setting: { command: { name: {description, template} } }; none: {}. */
export function commandConfig(dir) {
  let files = [];
  try { files = fs.readdirSync(dir).filter(f => f.endsWith('.md')).sort(); } catch { return {}; }
  if (!files.length) return {};
  return { command: Object.fromEntries(files.map(f => [f.slice(0, -3), parseCommandFile(fs.readFileSync(path.join(dir, f), 'utf8'))])) };
}
