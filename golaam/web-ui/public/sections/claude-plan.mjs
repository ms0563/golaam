// ─────────────────────────────────────────────────────────────────────────────
// Settings > Accounts & models: Claude on your own plan (board 2026-10-01,
// frames A not set up, C connected; board 2026-12-04, Sign in with no terminal)
// ─────────────────────────────────────────────────────────────────────────────
// One row in the Accounts block, the setup row's own shape. "Sign in" runs
// Claude's own sign-in for the person (the server runs `claude setup-token`
// with Golaam's copy of Claude Code: web-ui/claude-signin.mjs): the browser
// opens Claude's page, they approve, and the server catches the token, saves
// it and restarts its engine. One box under it takes the code Claude's page
// shows when it cannot come back by itself, or a token they already have.
// Remove turns it off. The token is never shown: the server only ever says
// how far the sign-in is, and whether a token is saved.
//
// Its own slot (#claude-plan-account) while the account list still runs the
// old CLI; it joins that list when Connections is brought over.
// ─────────────────────────────────────────────────────────────────────────────

import { endPanel, makeRoomForSignIn } from './sign-in-panel.mjs';

const LABEL = 'Claude (your plan)';
const NOT_SET_UP = 'Your own Pro or Max plan, for your own use';
const CONNECTED = 'Opus 5.5, Sonnet 5.5 and Haiku 4.5, on your plan';
export const SIGN_IN = 'Sign in';
export const CODE_LABEL = 'The page showed a code instead? Paste it here';
export const CODE_PLACEHOLDER = 'the code (or a token from claude setup-token)';
const OWN_USE = "For your own use only: Anthropic does not allow sharing a plan login. Chats count against your plan's normal limits. The token stays on this computer, in Golaam's own folder, and is never shown again. Your Claude Code login is not touched.";

/** What the panel says at each step of the server's sign-in (null: nothing to say, the row redraws). */
export function signInWords(state) {
  switch (state?.status) {
    case 'waiting':
      return 'Sign in to Claude in the browser tab that opened, and allow it. This page notices by itself when you are done.';
    case 'checking':
      return 'Checking the code with Claude…';
    case 'saving':
      return 'Signed in. Golaam is restarting its engine to add Claude to the picker: this can take a minute or two…';
    case 'done':
      return null;
    case 'failed':
      return state.message || 'The sign-in stopped. Press Sign in to try again.';
    default:
      return 'The sign-in stopped. Press Sign in to try again.';
  }
}

/**
 * @param {{ onChanged?: () => void, fetchImpl?: typeof fetch, wait?: (ms: number) => Promise<void> }} deps
 *   onChanged: the provider list changed (refresh the pickers).
 */
export function createClaudePlan({ onChanged = () => {}, fetchImpl = (...a) => fetch(...a), wait = ms => new Promise(r => setTimeout(r, ms)) } = {}) {
  const $slot = document.getElementById('claude-plan-account');
  let connected = null;
  let busy = false;

  const el = (tag, className, text) => {
    const e = document.createElement(tag);
    if (className) e.className = className;
    if (text != null) e.textContent = text;
    return e;
  };
  const linkButton = (text, onClick, danger = false) => {
    const b = el('button', danger ? 'link-btn danger' : 'link-btn', text);
    b.type = 'button';
    b.addEventListener('click', onClick);
    return b;
  };
  const call = async (method, path, body) => {
    const res = await fetchImpl(path, body === undefined ? { method } : {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const out = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(out.error || `Golaam answered ${res.status}.`);
    return out;
  };

  /** Frames A and C: the row itself. */
  function draw() {
    if (!$slot) return;
    // Never redraw under an open sign-in: what is pasted there is not sent yet.
    if ($slot.querySelector('.conn-signin')) return;
    $slot.textContent = '';
    if (connected == null) return;
    const wrap = el('div', 'conn-row');
    const row = el('div', 'setup-row');
    const detail = el('span', 'setup-detail', connected ? CONNECTED : NOT_SET_UP);
    detail.title = detail.textContent;
    const actions = el('span', 'conn-actions');
    actions.append(connected
      ? linkButton('Remove', () => remove(actions), true)
      : linkButton(SIGN_IN, () => void signIn(wrap, actions)));
    const status = el('span', `setup-status ${connected ? 'ok' : 'optional'}`, connected ? 'connected' : 'not connected');
    row.append(el('span', 'setup-name', LABEL), detail, actions, status);
    wrap.append(row);
    if (connected) {
      wrap.append(el('p', 'panel-hint cp-hint', 'Claude (your plan) is now in the Provider picker at the top. Remove takes the token off this computer and Claude out of the picker.'));
    }
    $slot.append(wrap);
  }

  /** Board 2026-12-04, frame 2: Claude's sign-in runs; the one box waits under it. */
  async function signIn(wrap, actions) {
    if (!makeRoomForSignIn(wrap)) return;   // A sign-in that stopped: Sign in starts a fresh one.
    actions.hidden = true;
    const panel = el('form', 'conn-signin');
    panel.autocomplete = 'off';
    const text = el('p', 'conn-signin-text', "Opening Claude's sign-in page in your browser…");
    const box = el('div', 'cp-codebox');
    const field = el('label', 'conn-field');
    const input = el('input');
    input.type = 'password';
    input.name = 'claudePlanCode';
    input.placeholder = CODE_PLACEHOLDER;
    input.spellcheck = false;
    field.append(el('span', null, CODE_LABEL), input);
    const send = el('button', 'btn ghost', 'Continue');
    send.type = 'submit';
    box.append(field, send);
    const note = el('p', 'panel-hint conn-note');
    const foot = el('div', 'conn-form-foot');
    const cancel = el('button', 'btn ghost', 'Cancel');
    cancel.type = 'button';
    foot.append(cancel);
    panel.append(text, box, note, el('p', 'panel-hint cp-why', OWN_USE), foot);
    wrap.append(panel);

    let stopped = false;
    let linkShown = false;
    const show = state => {
      const words = signInWords(state);
      if (words == null) return;
      text.textContent = words;
      linkShown = false;
      if (state.url && (state.status === 'waiting' || state.status === 'checking')) {
        const link = el('a', null, 'open the sign-in page');
        link.href = state.url;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        text.append(' No tab opened? ', link, '.');
        linkShown = true;
      }
    };
    const finish = () => {
      stopped = true;
      connected = true;
      panel.remove();
      draw();
      onChanged();
    };
    const close = () => {
      stopped = true;
      panel.remove();
      actions.hidden = false;
    };
    // Stopped or failed: the panel stays (a token can still be pasted), and Sign in comes back.
    const ended = () => {
      stopped = true;
      endPanel(panel);
      actions.hidden = false;
    };
    cancel.addEventListener('click', () => {
      const wasWaiting = !stopped;
      close();
      if (wasWaiting) void call('DELETE', '/api/claude-plan/sign-in').catch(() => {});
    });
    panel.addEventListener('submit', async event => {
      event.preventDefault();
      const value = input.value.trim();
      if (!value) { note.textContent = 'Paste the code first.'; return; }
      send.disabled = true;
      note.textContent = '';
      try {
        const state = await call('POST', '/api/claude-plan/sign-in/code', { code: value });
        if (state.error || state.message) note.textContent = state.error || state.message;
        else input.value = '';
        if (state.status === 'done') return finish();
        if (!state.error && !state.message) show(state);
      } catch (err) {
        note.textContent = err instanceof Error ? err.message : String(err);
      } finally {
        send.disabled = false;
      }
    });

    /** Ask the server how far the sign-in is, until it is done or stops. */
    async function watch() {
      while (!stopped) {
        await wait(2000);
        if (stopped) return;
        let state;
        try { state = await call('GET', '/api/claude-plan/sign-in'); } catch { continue; }
        if (state.status === 'done') return finish();
        if (state.status === 'failed' || state.status === 'idle') {
          // The box stays: a token from claude setup-token can still be pasted.
          show(state);
          ended();
          return;
        }
        if (!(linkShown && state.status === 'waiting')) show(state);
      }
    }

    try {
      const state = await call('POST', '/api/claude-plan/sign-in');
      show(state);
      if (state.status === 'failed') return ended();
      void watch();
    } catch (err) {
      text.textContent = err instanceof Error ? err.message : String(err);
      ended();
    }
  }

  async function remove(actions) {
    if (busy) return;
    busy = true;
    for (const b of actions.querySelectorAll('button')) b.disabled = true;
    try {
      const res = await fetchImpl('/api/claude-plan', { method: 'DELETE' });
      if (res.ok) connected = false;
    } catch { /* the row stays as it was */ }
    busy = false;
    draw();
    onChanged();
  }

  /** Ask the server whether a token is saved, and draw the row. */
  async function refresh() {
    try {
      const res = await fetchImpl('/api/claude-plan');
      if (res.ok) connected = !!(await res.json()).connected;
    } catch { /* not drawn rather than drawn wrong */ }
    draw();
  }

  // The first setup's "Claude Pro or Max" (sections/first-setup.mjs): this same sign-in, drawn under its row.
  return { refresh, signInInto: wrap => signIn(wrap, el('span')) };
}
