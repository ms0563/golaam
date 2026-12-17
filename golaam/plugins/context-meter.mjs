// ─────────────────────────────────────────────────────────────────────────────
// What each chat's instructions weigh, for /context: an OpenCode plugin
// ─────────────────────────────────────────────────────────────────────────────
// Board "Batch 1, drawn", A: /context shows what fills a chat. The provider
// counts the whole; the parts are Golaam's estimate. The instructions and the
// memory are measured here, as the engine sends them: this plugin is loaded
// last (routes/opencode.mjs golaamPlugins), so every other plugin has added
// its part. It changes nothing; it keeps the sizes per chat, in characters, in
// <home>/context-meter.json, which routes/context.mjs reads. Only chats: OpenCode
// also runs this hook to write a new agent's profile (agent.ts), with no session.
// ─────────────────────────────────────────────────────────────────────────────
import fs from 'node:fs';
import path from 'node:path';

export const METER_FILE = 'context-meter.json';
const KEEP = 100;

/** The memory block (plugins/memory.mjs snapshot) apart from the rest. */
export function measureSystem(system) {
  let instructions = 0;
  let memory = 0;
  for (const text of system) {
    const s = String(text ?? '');
    if (s.includes('<golaam-memory>')) memory += s.length;
    else instructions += s.length;
  }
  return { instructions, memory };
}

/** One chat's last measure, or undefined. */
export function readMeter(home, sessionID) {
  try {
    return JSON.parse(fs.readFileSync(path.join(home, METER_FILE), 'utf8'))[sessionID];
  } catch {
    return undefined;
  }
}

function keep(home, sessionID, sizes) {
  const file = path.join(home, METER_FILE);
  let all = {};
  try {
    all = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch { /* the first */ }
  delete all[sessionID];
  all[sessionID] = { ...sizes, at: Date.now() };
  const kept = Object.fromEntries(Object.entries(all).slice(-KEEP));
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(kept), 'utf8');
  fs.renameSync(tmp, file);
}

export default {
  id: 'golaam-context-meter',
  async server(_input, options = {}) {
    const home = typeof options.home === 'string' && options.home ? options.home : '';
    if (!home) return {};
    return {
      'experimental.chat.system.transform': async (input, output) => {
        if (!input?.sessionID) return;
        try {
          keep(home, input.sessionID, measureSystem(output.system));
        } catch { /* a measure is never worth a failed chat */ }
      },
    };
  },
};
