// ─────────────────────────────────────────────────────────────────────────────
// Settings → Your phone: Golaam on your phone (board 8)
// ─────────────────────────────────────────────────────────────────────────────
// Three steps, like any connection: a bot from BotFather, its token (kept in
// Golaam's .env with the other keys, never shown again), then your phone, by a
// link or an 8-character code that works for an hour and pairs only you. Then
// what reaches the phone, each with its switch.
//
// Read and changed through /api/activity/telegram (routes/activity.mjs →
// activity-cli.mjs → src/services/telegram/telegram.ts). While it waits for the
// phone it asks again every few seconds, so pairing shows up by itself.
// ─────────────────────────────────────────────────────────────────────────────

import { escapeHtml } from '../chat-format.mjs';

const svg = (d, size = 14) => `<svg viewBox="0 0 24 24" width="${size}" height="${size}" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
const SEND_ICON = svg('<path d="M22 2L11 13"/><path d="M22 2l-7 20-4-9-9-4 20-7z"/>', 18);
const CHECK_ICON = svg('<path d="M20 6L9 17l-5-5"/>');
const LOCK_ICON = svg('<rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>', 13);
const EXT_ICON = svg('<path d="M14 3h7v7"/><path d="M10 14L21 3"/><path d="M21 14v5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5"/>', 12);

/** What reaches the phone, in board 8's words. */
export const SEND_ROWS = [
  ['new', 'New', 'A watch that found it, the heartbeat speaking up, a scheduled run that finished.'],
  ['needsYou', 'Needs you', 'One last look, with Approve and Don’t proceed. Changing it first needs Golaam.'],
  ['finished', 'Work it finished', 'When something you handed off ends, what it did.'],
  ['chat', 'Chat with Golaam', 'Message the bot like a chat. Each message runs as background work you can see in Activity.'],
];

/** "K7PX3QMA" → "K7PX 3QMA", as board 8 shows it. */
export const spacedCode = code => `${code.slice(0, 4)} ${code.slice(4)}`;

/** Which step is where: 'done', 'now' or 'later'. */
export function stepStates(status) {
  if (!status?.connected) return ['now', 'now', 'later'];
  return ['done', 'done', status.owner ? 'done' : 'now'];
}

export function createTelegramPanel({ $root, addError }) {
  let status = null;
  let loadError = '';
  let busy = false;
  let timer = null;
  let confirming = null;

  const stepHead = (n, title, state) => `<div class="tg-step-head"><span class="tg-step-mark is-${state}">${state === 'done' ? CHECK_ICON : n}</span><span>${title}</span></div>`;

  function render() {
    if (!$root) return;
    if (!status) {
      $root.innerHTML = loadError ? `<p class="memory-status">${escapeHtml(loadError)} <button type="button" class="link-btn inline" data-tg-retry>Try again</button></p>` : '<p class="memory-status">Reading…</p>';
      return;
    }
    const [s1, s2, s3] = stepStates(status);
    const bot = status.bot ? `@${escapeHtml(status.bot.username)}` : '';
    // Paired: one card, as Settings → Your phone draws it (canvas "Golaam Settings,
    // reorganised", board 2). Setting up keeps the three steps below.
    if (status.connected && status.owner) {
      clearTimeout(timer);
      $root.innerHTML =
        `<div class="tg-card">` +
          `<div class="tg-head"><span class="tg-icon">${SEND_ICON}</span><div class="tg-head-text"><div class="tg-title">Telegram</div><div class="tg-sub">${bot} · Paired with <b>${escapeHtml(status.owner.name)}</b>. Anyone else who messages it is ignored.</div></div><span class="setup-status ok">connected</span></div>` +
          (status.error ? `<p class="tg-error">${escapeHtml(status.error)}</p>` : '') +
          `<div class="tg-card-actions">` +
            (confirming === 'forget'
              ? `<span class="tg-ask">Pair a different phone? This one stops getting messages. <button type="button" class="activity-ghost" data-tg-cancel>Keep it</button><button type="button" class="activity-ghost is-danger" data-tg-forget-yes>Forget it</button></span>`
              : confirming === 'disconnect'
                ? `<span class="tg-ask">Disconnect? The token leaves Golaam’s .env, and Golaam forgets the bot and your phone. <button type="button" class="activity-ghost" data-tg-cancel>Keep it</button><button type="button" class="activity-ghost is-danger" data-tg-disconnect-yes>Disconnect</button></span>`
                : `<button type="button" class="link-btn" data-tg-forget>Pair a different phone</button><button type="button" class="link-btn danger" data-tg-disconnect>Disconnect</button>`) +
          `</div>` +
          `<div class="tg-card-body"><div class="activity-head">What it sends you</div><div class="tg-sends">${SEND_ROWS.map(([key, title, sub]) => `<div class="tg-send"><div><div class="tg-send-title">${title}</div><div class="tg-send-sub">${sub}</div></div><button type="button" class="sched-switch${status.sends[key] ? ' is-on' : ''}" role="switch" aria-checked="${status.sends[key]}" aria-label="${title}" data-tg-send="${key}"><span></span></button></div>`).join('')}</div>` +
          (status.picture === false ? `<p class="tg-faint">To give the bot Golaam’s orb as its picture: in Telegram, send <code>/setuserpic</code> to <b>@BotFather</b>, choose ${bot}, and send it <a href="/golaam-orb.png" download="golaam.png">this picture</a>.</p>` : '') +
          `<p class="tg-faint">Works while Golaam runs (Settings → Background). Telegram bot chats are not end-to-end encrypted: Golaam never sends keys or passwords there.</p></div>` +
        `</div>`;
      return;
    }
    const token = status.connected
      ? `<div class="tg-step-body tg-token"><span class="tg-token-box">${LOCK_ICON} Saved in Golaam’s .env</span><span class="tg-ok">${CHECK_ICON} ${bot}</span></div>`
      : `<form class="tg-step-body tg-token" data-tg-connect><input class="memory-input" type="password" name="token" autocomplete="off" spellcheck="false" placeholder="123456789:AA…" aria-label="Bot token"${busy ? ' disabled' : ''}><button class="btn activity-primary" type="submit"${busy ? ' disabled' : ''}>${busy ? 'Checking…' : 'Connect'}</button></form>`;
    let pair = '<div class="tg-step-body"><div class="tg-dim">After the token, your phone.</div></div>';
    if (status.connected && status.owner) {
      pair = `<div class="tg-step-body tg-paired"><span>Paired with <b>${escapeHtml(status.owner.name)}</b>. Anyone else who messages ${bot} is ignored.</span>${confirming === 'forget' ? `<span class="tg-ask">Pair a different phone? This one stops getting messages. <button type="button" class="activity-ghost" data-tg-cancel>Keep it</button><button type="button" class="activity-ghost is-danger" data-tg-forget-yes>Forget it</button></span>` : `<button type="button" class="activity-ghost" data-tg-forget>Pair a different phone</button>`}</div>`;
    } else if (status.connected && status.pairing) {
      const minutes = Math.max(1, Math.round((status.pairing.expires - Date.now()) / 60_000));
      pair = `<div class="tg-step-body"><div class="tg-dim">Open the bot on your phone and tap <b>Start</b>, or send it this code. Only you: anyone else who messages the bot is ignored.</div>` +
        `<div class="tg-pair-row"><a class="btn activity-primary" href="${escapeHtml(status.pairing.link)}" target="_blank" rel="noopener">Open ${bot} ${EXT_ICON}</a><span class="tg-code">${escapeHtml(spacedCode(status.pairing.code))}</span><span class="tg-faint">for the next ${minutes} min</span></div>` +
        `<div class="tg-faint">Waiting for your phone…</div></div>`;
    } else if (status.connected) {
      pair = `<div class="tg-step-body"><button type="button" class="btn activity-primary" data-tg-pair>Show a code</button></div>`;
    }
    const sends = status.connected
      ? `<div class="activity-head">What it sends you</div><div class="tg-sends">${SEND_ROWS.map(([key, title, sub]) => `<div class="tg-send"><div><div class="tg-send-title">${title}</div><div class="tg-send-sub">${sub}</div></div><button type="button" class="sched-switch${status.sends[key] ? ' is-on' : ''}" role="switch" aria-checked="${status.sends[key]}" aria-label="${title}" data-tg-send="${key}"><span></span></button></div>`).join('')}</div>`
      : '';
    $root.innerHTML =
      `<div class="tg-head"><span class="tg-icon">${SEND_ICON}</span><div><div class="tg-title">Telegram</div><div class="tg-sub">Golaam on your phone: what it noticed, what needs you, and a chat.</div></div></div>` +
      (status.error ? `<p class="tg-error">${escapeHtml(status.error)}</p>` : '') +
      `<div class="tg-steps">` +
        stepHead(1, 'Make a bot for Golaam', s1) +
        `<div class="tg-step-body"><div class="tg-dim">In Telegram, message <b>@BotFather</b>, send <code>/newbot</code> and pick a name. It gives you a token.${status.connected ? '' : ` <a href="https://t.me/BotFather" target="_blank" rel="noopener">Open BotFather ${EXT_ICON}</a>`}</div></div>` +
        stepHead(2, 'Paste its token', s2) + token +
        stepHead(3, 'Pair your phone', s3) + pair +
      `</div>` +
      sends +
      (status.connected && status.picture === false ? `<p class="tg-faint">To give the bot Golaam’s orb as its picture: in Telegram, send <code>/setuserpic</code> to <b>@BotFather</b>, choose ${bot}, and send it <a href="/golaam-orb.png" download="golaam.png">this picture</a>.</p>` : '') +
      `<p class="tg-faint">Works while Golaam runs (Settings → Background). Telegram bot chats are not end-to-end encrypted: Golaam never sends keys or passwords there.</p>` +
      (status.connected ? (confirming === 'disconnect'
        ? `<div class="tg-ask">Disconnect? The token leaves Golaam’s .env, and Golaam forgets the bot and your phone. <button type="button" class="activity-ghost" data-tg-cancel>Keep it</button><button type="button" class="activity-ghost is-danger" data-tg-disconnect-yes>Disconnect</button></div>`
        : `<div><button type="button" class="activity-ghost" data-tg-disconnect>Disconnect</button></div>`) : '');
    // While it waits for the phone, ask again every few seconds.
    clearTimeout(timer);
    if (status.connected && !status.owner && status.pairing && !$root.closest('[hidden]')) timer = setTimeout(load, 3000);
  }

  async function load() {
    try {
      const res = await fetch('/api/activity/telegram').then(r => r.json());
      if (res.ok) { status = res.status; loadError = ''; } else loadError = res.error || 'Telegram could not be read.';
    } catch {
      loadError = 'Telegram could not be read.';
    }
    render();
  }

  async function act(body) {
    busy = true;
    render();
    try {
      const res = await fetch('/api/activity/telegram', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then(r => r.json());
      if (res.ok) status = res.status;
      else addError(res.error || 'Telegram could not be changed.');
    } catch {
      addError('Telegram could not be changed.');
    }
    busy = false;
    confirming = null;
    render();
  }

  $root?.addEventListener('submit', event => {
    const form = event.target.closest('[data-tg-connect]');
    if (!form) return;
    event.preventDefault();
    const token = form.querySelector('[name="token"]').value.trim();
    if (token) void act({ action: 'connect', token });
  });
  $root?.addEventListener('click', event => {
    const hit = selector => event.target.closest(selector);
    if (hit('[data-tg-retry]')) void load();
    else if (hit('[data-tg-pair]')) void act({ action: 'pair' });
    else if (hit('[data-tg-forget]')) { confirming = 'forget'; render(); }
    else if (hit('[data-tg-forget-yes]')) void act({ action: 'forget' });
    else if (hit('[data-tg-disconnect]')) { confirming = 'disconnect'; render(); }
    else if (hit('[data-tg-disconnect-yes]')) void act({ action: 'disconnect' });
    else if (hit('[data-tg-cancel]')) { confirming = null; render(); }
    else {
      const send = hit('[data-tg-send]');
      if (send && status) void act({ action: 'sends', sends: { [send.dataset.tgSend]: !status.sends[send.dataset.tgSend] } });
    }
  });

  return { drawTelegram: load };
}
