// ─────────────────────────────────────────────────────────────────────────────
// POST /api/golaam-command: /setup-golaam and /update-golaam, run on this computer
// ─────────────────────────────────────────────────────────────────────────────
// The page catches these two in chat (public/chat.js) and asks here; this runs
// web-ui/golaam-cli.mjs (the server is plain Node and cannot import the
// TypeScript) and hands back its text. No model is involved. An update can
// take minutes (a git fetch, then the packages), so it may.
// ─────────────────────────────────────────────────────────────────────────────
import path from 'node:path';
import { spawn as nodeSpawn } from 'node:child_process';

export const GOLAAM_COMMAND_NAMES = ['setup-golaam', 'update-golaam'];

/** Golaam's own commands as the "/" menu lists them, after OpenCode's (server.js listCommands). */
export const GOLAAM_MENU = [
  // The first setup's door (board "First setup" v2): the page opens the setup; with arguments, the report.
  { name: 'setup-golaam', description: 'Set up Golaam: your AI, about you, this computer\'s checks', runnable: true, source: 'golaam' },
  { name: 'update-golaam', description: 'Get the newest Golaam (shows what is new first)', runnable: true, source: 'golaam' },
  // Caught by the page too (chat.js), and run as a background job (routes/research.mjs).
  { name: 'research', description: 'Research a topic in the background; the report shows in Reach', runnable: true, source: 'golaam' },
  // The page's own panel (sections/context.mjs), no model involved (board "Batch 1", A).
  { name: 'context', description: 'How full this chat is, and what fills it', runnable: true, source: 'golaam' },
  // A side question in a copy of the chat, never added to it (routes/btw.mjs; board "Batch 1", C).
  { name: 'btw', description: 'A side question that does not derail the chat', runnable: true, source: 'golaam' },
  // The page's own panel (sections/stats.mjs), counted from the chat index (board "Batch 1", D).
  { name: 'stats', description: 'Your usage at a glance: chats, messages, tokens, models, tools', runnable: true, source: 'golaam' },
  // A word on this chat, to find it in Past chats (routes/tags.mjs; board "Batch 2", A).
  { name: 'tag', description: 'Put a word on this chat to find it again (/tag alone: Past chats)', runnable: true, source: 'golaam' },
  // A report on your last 30 days, written by the model picked now (routes/insights.mjs; board "Batch 2", B).
  { name: 'insights', description: 'A short report on how you use Golaam (the model you picked writes it)', runnable: true, source: 'golaam' },
  // The page's own panel (sections/chat-files.mjs), read from the chat (routes/chat-files.mjs; board "Batch 2", E).
  { name: 'files', description: 'The files this chat read, was given or changed; a click opens one', runnable: true, source: 'golaam' },
  // The page's own keys as a panel (sections/keybindings.mjs; board "Batch 3", D). The terminal changes its own.
  { name: 'keybindings', description: "The page's keys (the terminal's are changed there)", runnable: true, source: 'golaam' },
  // A dot for this chat, to tell chats apart (routes/chat-color.mjs; board "Batch 3", A).
  { name: 'color', description: 'A colour for this chat: /color blue (/color alone: the colours)', runnable: true, source: 'golaam' },
];

export function createGolaamCommandRoutes({ dirname, readJson, spawn = nodeSpawn, timeoutMs = 15 * 60_000, forgetSetup = () => {}, checkConnections = null, updates = null }) {
  function run(command, args) {
    return new Promise(resolve => {
      const bunCmd = process.platform === 'win32' ? 'bun.exe' : 'bun';
      const child = spawn(bunCmd, ['run', path.join(dirname, 'golaam-cli.mjs'), command, ...args], {
        env: process.env,
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
      });
      let out = '';
      child.stdout.on('data', d => (out += d));
      const timer = setTimeout(() => child.kill(), timeoutMs);
      child.on('error', err => { clearTimeout(timer); resolve({ ok: false, text: `Could not run it: ${err.message}` }); });
      child.on('close', () => {
        clearTimeout(timer);
        try {
          resolve(JSON.parse(out));
        } catch {
          resolve({ ok: false, text: 'It stopped without an answer.' });
        }
      });
    });
  }

  async function handle(req, res, url) {
    if (req.method !== 'POST' || url.pathname !== '/api/golaam-command') return false;
    const body = await readJson(req).catch(() => ({}));
    const command = String(body?.command ?? '');
    const send = (status, payload) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(payload)); };
    if (!GOLAAM_COMMAND_NAMES.includes(command)) {
      send(400, { ok: false, text: 'not one of Golaam\'s commands' });
      return true;
    }
    // Only the confirmation word travels on: nothing else typed reaches the command line.
    const args = command === 'update-golaam' && /(^|\s)(--yes|-y|yes)(\s|$)/i.test(String(body?.arguments ?? '')) ? ['--yes'] : [];
    // /setup-golaam asks each account and key first (board E "Ready means it answers"): typing it is asking.
    if (command === 'setup-golaam' && checkConnections) {
      const picked = /^[\w.:-]{1,80}$/.test(String(body?.provider ?? '')) ? String(body.provider) : '';
      await checkConnections(picked).catch(() => {});
    }
    // A copy from the one line on golaam.com has no git: its update is the installer again (routes/update.mjs).
    if (command === 'update-golaam' && updates?.installed()) {
      send(200, await updates.commandText(args.join(' ')));
      return true;
    }
    const result = await run(command, args);
    // What the checks said may have changed (an update just landed).
    if (command === 'update-golaam') forgetSetup();
    send(200, result);
    return true;
  }

  return { handle };
}
