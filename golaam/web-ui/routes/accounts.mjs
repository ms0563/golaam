// ─────────────────────────────────────────────────────────────────────────────
// Accounts & models: the accounts golaam-next signs in to, on OpenCode
// ─────────────────────────────────────────────────────────────────────────────
// OpenCode signs in to these itself (its provider plugins: GitHub Copilot's
// device code, ChatGPT Plus/Pro's code) and keeps the sign-in in its own data
// folder, which is golaam-next's (<home>/opencode). This file only drives
// OpenCode's routes for the page's rows and sign-in panel
// (public/sections/connections.mjs):
//   GET    /provider/auth                     each provider's sign-in methods
//   POST   /provider/:id/oauth/authorize      start: { url, instructions }
//   POST   /provider/:id/oauth/callback       waits until the user is done
//   GET    /provider                          `connected`: who can answer now
//   DELETE /auth/:id                          sign out
// After a sign-in or out the engine restarts, as OpenCode's own app reloads
// it, so the Provider menu follows.
//
// Claude on the plan has its own block (routes/claude-plan.mjs). The old
// ChatGPT Web comes after its terms decision (PROGRESS.md, 2026-10-01).
// ─────────────────────────────────────────────────────────────────────────────

import fsp from 'node:fs/promises';
import { OLLAMA_PROVIDER, ollamaRow } from './ollama.mjs';
import path from 'node:path';

/**
 * The accounts, in the old rows' order and words. `method` is matched by
 * label, never by position. `codeFrom` names who gives the code on the page.
 * `remembered`: OpenCode's `connected` cannot tell this sign-in from a key
 * for the same provider (ChatGPT and an OPENAI_API_KEY are both "openai"),
 * so the row says "signed in" only after a sign-in here finished.
 */
export const ACCOUNTS = [
  {
    id: 'chatgpt-plan',
    label: 'ChatGPT',
    providerID: 'openai',
    method: 'ChatGPT Pro/Plus (headless)',
    codeFrom: 'OpenAI',
    remembered: true,
    signOut: true,
    // Once signed in, OpenCode runs every "OpenAI" chat on the plan (its
    // codex plugin), so a key for OpenAI waits until sign-out.
    signedInDetail: 'signed in · OpenAI chats use your ChatGPT plan, not an API key',
    doneMessage: 'Signed in to ChatGPT. Choose OpenAI in the Provider menu at the top: it now runs on your ChatGPT plan.',
  },
  {
    id: 'copilot',
    label: 'GitHub Copilot',
    providerID: 'github-copilot',
    method: 'Login with GitHub Copilot',
    inputs: { deploymentType: 'github.com' },
    codeFrom: 'GitHub',
  },
];

/** "Enter code: ABCD-1234" -> "ABCD-1234" (OpenCode's device-code instructions). */
export function codeIn(instructions) {
  return /code:\s*(\S+)/i.exec(String(instructions ?? ''))?.[1] ?? null;
}

/**
 * ChatGPT Web: chatgpt.com in golaam-next's own browser (src/services/chatgptWeb),
 * not an OpenCode sign-in. Its steps run in web-ui/browser-cli.mjs `chatgpt`
 * (Bun: the browser code is TypeScript), and the page's own ChatGPT panel
 * (board 23, the browser beside the page) drives them. The old row's words.
 */
export const CHATGPT_WEB = { id: 'chatgpt', label: 'ChatGPT Web' };

export function createAccounts({ engine, home, directory = () => undefined, chatgptWeb = null, localModels = null, localComputer = async () => '' }) {
  const signIns = new Map(); // account id -> { status: 'waiting'|'done'|'failed', message? }
  const file = path.join(home, 'accounts.json');

  async function readSignedIn() {
    try {
      const data = JSON.parse(await fsp.readFile(file, 'utf8'));
      return data && typeof data.signedIn === 'object' && data.signedIn ? data.signedIn : {};
    } catch {
      return {};
    }
  }
  async function setSignedIn(id, on) {
    const signedIn = await readSignedIn();
    if (on) signedIn[id] = true;
    else delete signedIn[id];
    await fsp.mkdir(home, { recursive: true });
    await fsp.writeFile(file, JSON.stringify({ signedIn }, null, 2), 'utf8');
  }

  async function connectedIDs() {
    const listed = await engine.request('/provider', { directory: directory() }).catch(() => null);
    return new Set(Array.isArray(listed?.connected) ? listed.connected : []);
  }

  /** The rows, in the old shape: { id, label, connected, detail, provider }, and how the page signs in. */
  async function list() {
    const connected = await connectedIDs();
    const signedIn = await readSignedIn();
    const rows = ACCOUNTS.map(account => {
      const on = connected.has(account.providerID) && (!account.remembered || Boolean(signedIn[account.id]));
      return {
        id: account.id,
        label: account.label,
        connected: on,
        detail: on ? account.signedInDetail ?? 'signed in' : 'not signed in',
        provider: account.providerID,
        signIn: 'code',
        codeFrom: account.codeFrom,
        ...(on && account.signOut ? { signOut: true } : {}),
      };
    });
    // Local models (Ollama) last, as the old list had them; offered when OpenCode has them.
    const local = localModels
      ? [ollamaRow(await localModels().catch(() => []), { offered: connected.has(OLLAMA_PROVIDER), computer: await localComputer().catch(() => '') })]
      : [];
    if (!chatgptWeb) return [...rows, ...local];
    // After the official ChatGPT row: the old order was Claude, ChatGPT, Copilot.
    const state = await chatgptWeb.run(['state']).catch(() => null);
    const on = Boolean(state?.signedIn);
    // Its tools: the user's own tunnel and connector (tunnel.ts), as the old row said "tools on|off".
    const tools = on ? await chatgptWeb.run(['tools-state']).catch(() => null) : null;
    const toolsOn = Boolean(tools?.toolsEnabled);
    const web = {
      ...CHATGPT_WEB,
      connected: on,
      detail: on ? `${(state.models ?? []).join(', ')} · tools ${toolsOn ? 'on' : 'off'}` : 'not signed in',
      provider: 'chatgptweb',
      ...(tools?.ok ? { tools: { set: Boolean(tools.set), on: toolsOn, connector: tools.connector, connectorSeenAt: tools.connectorSeenAt ?? null } } : {}),
    };
    return [rows[0], web, ...rows.slice(1), ...local];
  }

  /**
   * ChatGPT Web's tools (the page's tools form): connect a tunnel (its ID, and
   * the key, which goes to the helper on stdin and is never sent back), turn
   * them on or off, or remove them. Connecting can take a while: the helper
   * fetches tunnel-client the first time and waits for the tunnel.
   */
  async function chatgptWebTools(action, input = {}) {
    if (!chatgptWeb) return { ok: false, error: 'unknown action' };
    if (action === 'connect') {
      return (chatgptWeb.runLong ?? chatgptWeb.run)(['tools-connect'], { tunnelId: String(input.tunnelId ?? ''), key: String(input.key ?? '') });
    }
    if (action === 'state' || action === 'on' || action === 'off' || action === 'remove') return chatgptWeb.run([`tools-${action}`]);
    return { ok: false, error: 'unknown action' };
  }

  /** ChatGPT Web's steps, in the shapes the page's ChatGPT panel reads. */
  async function chatgptWebStep(step) {
    if (!chatgptWeb) return { ok: false, error: 'unknown account or step' };
    if (step === 'start') return chatgptWeb.run(['open']);
    if (step === 'check') {
      const checked = await chatgptWeb.run(['check']);
      // Signed in: OpenCode restarts with ChatGPT Web's models (routes/chatgpt-web.mjs).
      if (checked?.signedIn) await chatgptWeb.restartEngine?.().catch(() => {});
      return checked;
    }
    if (step === 'cancel') return chatgptWeb.run(['cancel']);
    return { ok: false, error: 'unknown account or step' };
  }

  async function methodIndex(account) {
    const methods = await engine.request('/provider/auth', { directory: directory() });
    const index = (methods?.[account.providerID] ?? []).findIndex(m => m.type === 'oauth' && m.label === account.method);
    if (index < 0) throw new Error(`Golaam has no sign-in for ${account.label} right now.`);
    return index;
  }

  /**
   * The page's steps. 'start': the code and the page to enter it on; OpenCode
   * then waits for the user in the background. 'check': where that wait is.
   * 'cancel': the page stops waiting (OpenCode's wait ends with the code).
   */
  async function signIn(id, step) {
    if (id === CHATGPT_WEB.id) return chatgptWebStep(step);
    const account = ACCOUNTS.find(a => a.id === id);
    if (!account) return { ok: false, error: 'unknown account or step' };
    const route = `/provider/${encodeURIComponent(account.providerID)}/oauth`;
    if (step === 'start') {
      let method;
      let started;
      try {
        method = await methodIndex(account);
        started = await engine.request(`${route}/authorize`, { method: 'POST', body: { method, ...(account.inputs ? { inputs: account.inputs } : {}) }, directory: directory() });
      } catch (err) {
        return { ok: false, error: `${account.label} did not answer. Try again. (${err.message})` };
      }
      const userCode = codeIn(started?.instructions);
      if (!started?.url || !userCode) return { ok: false, error: `${account.label} sent no sign-in code. Try again.` };
      const state = { status: 'waiting' };
      signIns.set(id, state);
      engine.request(`${route}/callback`, { method: 'POST', body: { method }, directory: directory() })
        .then(async () => {
          if (signIns.get(id) !== state) return; // cancelled, or a newer start
          if (account.remembered) await setSignedIn(id, true);
          await engine.restart().catch(() => {});
          Object.assign(state, { status: 'done', message: account.doneMessage ?? `Signed in to ${account.label}. Choose it in the Provider menu at the top.` });
        })
        .catch(() => {
          if (signIns.get(id) !== state) return;
          Object.assign(state, { status: 'failed', message: 'The sign-in did not finish (the code may have expired). Press Sign in for a new code.' });
        });
      return { ok: true, verificationUri: started.url, userCode };
    }
    if (step === 'check') {
      const state = signIns.get(id);
      if (!state) return { ok: true, status: 'idle' };
      return { ok: true, status: state.status, ...(state.message ? { message: state.message } : {}) };
    }
    if (step === 'cancel') {
      signIns.delete(id);
      return { ok: true };
    }
    return { ok: false, error: 'unknown account or step' };
  }

  /** Sign out: OpenCode forgets the sign-in, the row forgets it, the engine restarts. */
  async function signOut(id) {
    const account = ACCOUNTS.find(a => a.id === id && a.signOut);
    if (!account) return { ok: false, error: 'unknown account' };
    try {
      await engine.request(`/auth/${encodeURIComponent(account.providerID)}`, { method: 'DELETE' });
    } catch (err) {
      return { ok: false, error: `Could not sign out of ${account.label}: ${err.message}` };
    }
    if (account.remembered) await setSignedIn(id, false);
    await engine.restart().catch(() => {});
    return { ok: true };
  }

  return { list, signIn, signOut, chatgptWebTools, file };
}
