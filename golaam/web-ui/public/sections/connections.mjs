// ─────────────────────────────────────────────────────────────────────────────
// Golaam-Web's Connections: every account, key and service Golaam can use
// ─────────────────────────────────────────────────────────────────────────────
// Moved out of chat.js (One Road, step 4): Settings' Connect pages (Accounts &
// models, Plugins, Keys; Your phone is telegram.mjs, Play add-ons play.mjs), and
// the status bar's button with the card it opens, which says whether they all
// work and what needs you (canvas "Golaam Settings, reorganised"). The lists are
// the CLI's own (connections.mjs list); a key is typed here and saved by the
// same writer /login uses, and the page is only ever told whether a key is
// set, never what it is (a provider with several keys: each one's last four
// characters, to tell them apart; board "Several keys, compared").
//
// The page needs one thing back, refreshConnections. What this changes on the
// rest of the page arrives as two hooks: onMentionables (the composer's @
// menu) and onKeysChanged (Setup's checks, the picture and video pickers, the
// Provider menu). The parts that need no page are exported for
// connections.test.mjs.
// ─────────────────────────────────────────────────────────────────────────────
import { shortWhen } from './scheduled.mjs';
import { endPanel, makeRoomForSignIn } from './sign-in-panel.mjs';

export const CONNECTION_GROUPS = ['Chat models', 'Pictures', 'Web search', 'Stock footage'];

// Accounts that can sign in from this page. Claude's sign-in is upstream's own
// flow and stays in the terminal; local models need Ollama installed, not an account.
// golaam-next's accounts say so themselves (routes/accounts.mjs: signIn 'code').
const WEB_SIGN_IN = new Set(['chatgpt', 'copilot']);

/** Ready: a program, a server signed in to, or one that asks for no sign-in. */
export function otherServiceReady(other) {
  return other.kind === 'program' || other.signedIn || !other.needsSignIn;
}

/** What the row of a server added here, or with `golaam mcp add`, says about it. */
export function otherServiceFacts(other) {
  return [
    other.kind === 'web' ? other.where : `runs ${other.where} on this computer`,
    other.kind === 'web' && other.signedIn && 'signed in',
    other.kind === 'web' && !other.signedIn && !other.needsSignIn && 'no sign-in needed',
    other.scope !== 'user' && `${other.scope} settings`,
  ].filter(Boolean).join(' · ');
}

/** What the composer's @ menu offers: every service and server a chat can use now. */
export function mentionablesFrom(services, others = []) {
  return [
    ...services.filter(s => s.connected).map(s => ({ name: s.id, description: s.purpose })),
    ...others
      .filter(otherServiceReady)
      .map(o => ({ name: o.name, description: o.kind === 'web' ? o.where : 'runs on this computer' })),
  ];
}

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

// The account that answers for each choice in the Provider menu: the old
// names, and golaam-next's (OpenCode's provider ids, routes/accounts.mjs).
const ACCOUNT_OF_PROVIDER = {
  anthropic: 'claude', chatgptweb: 'chatgpt', copilot: 'copilot', local: 'local',
  'github-copilot': 'copilot', 'chatgpt-web': 'chatgpt', openai: 'chatgpt-plan', ollama: 'local',
};

/**
 * The status bar's button and card (board 6): what needs you, in words, with
 * the page that fixes it, then a row per page of Connect. A key is judged only
 * by asking it (board E "Ready means it answers": Check now, a key saved,
 * /setup-golaam; routes/connection-check.mjs); until then keys are counted.
 *
 * Needs you: the account or key the Provider menu picked cannot answer;
 * Telegram is set up but failing; a plugin you added waits for its sign-in.
 *   extras.telegram  its status (routes/activity.mjs), or null when unread
 *   extras.addons    how many Play add-ons, or null when unread
 *   extras.provider  the Provider menu's value
 */
/** 09:41, this computer's time. */
const clockOf = ms => { const d = new Date(ms); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };

/** The card's head (board E): when Check now last asked, or not yet. */
export function checkedWords(checks) {
  return checks?.at ? `Checked ${clockOf(checks.at)}.` : 'Not checked yet.';
}

/**
 * Where Golaam is working (board "Where Golaam is working" v2; routes/reach.mjs): online or on this computer, and
 * Offline when it thinks online and there is no internet. `reach`: the server's { where, internet }; `model`: the
 * model menu's name; `localReady`: an AI on this computer can answer. Null until the server has said.
 */
export function whereWords(reach, { model = '', localReady = false } = {}) {
  if (!reach?.where) return null;
  if (reach.where === 'local') {
    const thinks = model ? `It thinks with ${model}, here.` : 'It thinks here, on this computer.';
    return {
      place: 'local', label: 'On this computer', title: 'Golaam is working on this computer',
      line: reach.internet === 'offline' ? `${thinks} No internet right now: web search, plugins and your phone wait for it.` : `${thinks} No internet needed.`,
    };
  }
  if (reach.internet === 'offline') {
    return {
      place: 'offline', label: 'Offline', title: 'Golaam can’t work right now', line: 'It thinks online, and there’s no internet.',
      need: {
        title: 'No internet',
        text: 'Golaam answers again when the internet is back. Or let it think on this computer: it works with no internet.',
        action: localReady ? 'Work on this computer' : 'Set up Golaam on this computer',
        run: localReady ? 'use-local' : 'setup-local',
        tab: 'accounts',
      },
    };
  }
  return { place: 'online', label: 'Online', title: 'Golaam is working online', line: model ? `It thinks with ${model}, through the internet.` : 'It thinks online, through the internet.' };
}

/**
 * The button and the card's head from the card's health and where Golaam works: Offline first (Golaam can't
 * work), then what needs you (as before), else where it works in place of "Connected".
 */
/**
 * A newer Golaam (routes/update.mjs, the user's ask on launch day): its row in the card, or null. Updating:
 * the row says so and has no button. `closes`: Windows, where Golaam closes for the update and opens again.
 * `failed` (Mac and Linux, 2026-12-16): the update stopped; the row says why, and Update now tries again.
 */
export function updateWords(update) {
  if (!update?.available && !update?.updating) return null;
  const stays = 'Your chats and settings stay.';
  if (update.updating) {
    return { title: 'Updating Golaam', text: update.closes ? `Golaam closes now and opens again in a few minutes. ${stays}` : `It restarts by itself in a few minutes. ${stays}`, action: '', run: '' };
  }
  if (update.failed) return { title: 'The update did not finish', text: update.failed, action: 'Update now', run: 'update' };
  const made = update.latest?.date ? ` (made ${update.latest.date})` : '';
  return {
    title: `A new Golaam is out${made}`,
    text: update.closes ? `Golaam closes, updates and opens again: a few minutes. ${stays}` : `Golaam updates and restarts by itself: a few minutes. ${stays}`,
    action: 'Update now', run: 'update',
  };
}

export function statusWords(health, where, update = null) {
  const offline = where?.place === 'offline';
  const needs = [...(offline ? [where.need] : []), ...(update ? [update] : []), ...health.needs];
  const calm = !health.needs.length;
  // A newer Golaam is news, not trouble: the button says so, its dot stays as it is.
  const news = calm && !offline && update;
  return {
    label: offline ? where.label : news ? (update.run ? 'Update ready' : 'Updating') : calm && where ? where.label : health.label,
    // The card's heading keeps saying where Golaam works; the update has its own row.
    title: offline ? where.title : calm && where ? where.title : news ? update.title : health.title,
    bad: offline || !calm,
    needs,
  };
}

/** The model menu's pick, or none while it is off (its "loading…" or "(no models)" is no model). */
export function modelOfMenu({ disabled = false, value = '', label = '' } = {}) {
  return disabled || !value ? { value: '', label: '' } : { value, label: label.trim() || value };
}

/** The icon beside the words: a cloud, a screen, a crossed cloud. Fixed markup, no outside text. */
const WHERE_ICON = {
  online: '<path d="M7 18h10a4 4 0 0 0 .6-7.95A6 6 0 0 0 6.1 9.6 4.2 4.2 0 0 0 7 18z" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round"/>',
  local: '<rect x="3" y="4" width="18" height="12" rx="2" fill="none" stroke="currentColor" stroke-width="1.9"/><path d="M8 20h8M12 16v4" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/>',
  offline: '<path d="M7 18h10a4 4 0 0 0 .6-7.95A6 6 0 0 0 6.1 9.6 4.2 4.2 0 0 0 7 18z" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round"/><path d="M4 4l16 16" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/>',
};
export function whereIcon(place, size = 14) {
  return WHERE_ICON[place] ? `<svg viewBox="0 0 24 24" width="${size}" height="${size}" aria-hidden="true">${WHERE_ICON[place]}</svg>` : '';
}

/** One provider's line (board E): answered when and how fast, or why not. */
/**
 * A key box's grey words. "Leave empty to keep it" only for a saved key that can still answer: never for one
 * the service refused, or one the first setup just saw fail (found in the 15 Dec rehearsal: after "key refused"
 * the box said keep it, and Check with the box empty only says "Paste a key first.").
 */
export function keyPlaceholder(key, entry = {}, { again = false } = {}) {
  return key?.set && !entry?.refused && !again ? 'saved already: leave empty to keep it' : 'paste it here';
}

export function checkLine(result) {
  if (!result) return '';
  return result.ok ? `answered ${clockOf(result.at)}${Number.isFinite(result.ms) ? ` · ${(result.ms / 1000).toFixed(1)} s` : ''}` : `${result.words ?? 'did not answer'} at ${clockOf(result.at)}`;
}

/** An account's provider in the engine (Check now asks providers; Accounts & models lists accounts). */
export const PROVIDER_OF_ACCOUNT = { claude: 'claude-plan', chatgpt: 'chatgpt-web', 'chatgpt-plan': 'openai', copilot: 'github-copilot', local: 'ollama' };

export function connectionHealth(data, { telegram = null, addons = null, provider = '', checks = null } = {}) {
  const accounts = data.accounts ?? [];
  const services = data.services ?? [];
  const others = data.otherServices ?? [];
  const keys = data.keys ?? [];
  const chatKeys = keys.filter(key => key.group === 'Chat models');
  const toolKeys = keys.filter(key => key.group !== 'Chat models');
  const needs = [];

  const picked = accounts.find(account => account.id === ACCOUNT_OF_PROVIDER[provider]);
  // The key that answers for it: an old cloud vendor, or one of golaam-next's
  // chat key rows by the provider it feeds (OpenAI answers by either a sign-in
  // or a key: it needs you only when neither is there).
  const pickedKey = provider.startsWith('cloud:') ? chatKeys.find(key => key.id === provider.slice(6)) : chatKeys.find(key => key.provider === provider) ?? null;
  if (picked && !picked.connected && !pickedKey?.connected) {
    needs.push({
      title: `${picked.label} can’t answer`,
      text: provider === 'anthropic' ? 'It answers your chats. Sign in from the terminal, with /login.'
        : provider === 'local' ? 'It answers your chats. Start Ollama on this computer.'
        : 'It answers your chats. Sign in again on Accounts & models.',
      tab: 'accounts',
      action: 'Open Accounts & models',
    });
  }
  if (pickedKey && !pickedKey.connected && !picked?.connected) {
    needs.push({ title: `${pickedKey.label} has no key`, text: 'It answers your chats. Add its key on Accounts & models.', tab: 'accounts', action: 'Open Accounts & models' });
  }
  // Board E: what did not answer when Check now asked (routes/connection-check.mjs).
  // Slow is not broken (found live: busy providers ran past the limit): its row says so, nothing needs you.
  const failing = Object.values(checks?.results ?? {}).filter(r => r && !r.ok && r.kind !== 'slow');
  for (const r of failing) {
    // A problem the provider named (found live: "CLOUDFLARE_GATEWAY_ID missing") is shown in its words.
    const said = r.kind === 'other' && r.message ? `It said: ${r.message}` : 'It did not answer when Golaam asked.';
    needs.push({ title: `${r.name}: ${r.words ?? 'did not answer'}`, text: `${said} Fix it on Accounts & models.`, tab: 'accounts', action: 'Open Accounts & models' });
  }
  if (telegram?.connected && telegram.error) {
    needs.push({ title: 'Telegram is offline', text: telegram.error, tab: 'phone', action: 'Open Your phone' });
  }
  const waiting = [
    ...services.filter(service => service.added && !service.signedIn).map(service => service.label),
    ...others.filter(other => !otherServiceReady(other)).map(other => other.name),
  ];
  for (const name of waiting) {
    needs.push({ title: `${name} needs you to sign in`, text: 'Its tools stay out of chats until you do.', tab: 'plugins', action: 'Open Plugins' });
  }

  const signedIn = accounts.filter(account => account.connected).length;
  const chatOn = chatKeys.filter(key => key.connected).length;
  const toolOn = toolKeys.filter(key => key.connected).length;
  const added = services.filter(service => service.added).length + others.length;
  const offered = services.filter(service => !service.added).map(service => service.label);
  const ready = services.filter(service => service.connected).length + others.filter(otherServiceReady).length;
  const phone = !telegram ? { detail: 'Telegram', state: 'off' }
    : !telegram.connected ? { detail: 'Not set up', state: 'off' }
    : telegram.error ? { detail: 'Telegram · offline', state: 'bad' }
    : !telegram.owner ? { detail: 'Telegram · not paired yet', state: 'off' }
    : { detail: 'Telegram · online', state: 'ok' };
  const rows = [
    {
      tab: 'accounts',
      name: 'Accounts & models',
      detail: `${plural(signedIn, 'account')} · ${plural(chatOn, 'chat key')}${failing[0] ? ` · ${failing[0].name}: ${failing[0].words ?? 'did not answer'}` : ''}`,
      state: failing.length ? 'bad' : signedIn || chatOn ? 'ok' : 'off',
    },
    { tab: 'phone', name: 'Your phone', ...phone },
    {
      tab: 'plugins',
      name: 'Plugins',
      detail: [added ? `${added} added` : 'None added', offered.length ? `${offered.join(', ')} not connected` : ''].filter(Boolean).join(' · '),
      state: waiting.length ? 'bad' : ready ? 'ok' : 'off',
    },
    { tab: 'keys', name: 'Keys', detail: `${toolOn} of ${toolKeys.length} saved`, state: toolOn ? 'ok' : 'off' },
    { tab: 'addons', name: 'Play add-ons', detail: addons === null ? '' : `${addons} installed`, state: addons ? 'ok' : 'off' },
  ];
  const title = needs.length ? `${needs.length} need${needs.length === 1 ? 's' : ''} you` : 'All connected';
  return { title, label: needs.length ? title : 'Connected', needs, rows };
}

/** The other rows that stop working when these keys go, besides the one clicked. */
export function keyAlsoUsedBy(rows, entry, names) {
  return rows
    .filter(other => other.id !== entry.id && other.keys.some(key => key.set && names.includes(key.name)))
    .map(other => `${other.label} (${other.group})`);
}

/** What Connections says once "Delete provider" has answered. */
export function providerDeletedText(entry, result) {
  return !result.ok
    ? result.error ?? `Could not delete ${entry.label}.`
    : [
        `Deleted ${entry.label}.`,
        // Its key stays when another part of Golaam reads it (Cloudflare's also makes pictures).
        entry.keys.some(key => key.set) && !result.keyRemoved && 'Its key stays: something else uses it.',
        result.switchedToLocal && 'The terminal was using it, so it now answers with local models.',
      ].filter(Boolean).join(' ');
}

// The CLI's sign-in messages end with terminal commands ("Run `/model` …");
// on this page they point nowhere.
export function webSignInText(message) {
  return String(message ?? '').split('\n').filter(line => !line.startsWith('Run `')).join('\n').trim();
}

/** POST to one of the Connections routes; a failure always comes back as { ok: false, error }. */
export async function postConnections(path, body) {
  const res = await fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  }).catch(() => null);
  if (!res) return { ok: false, error: 'Golaam-Web did not answer. Check that it is still running, then try again.' };
  if (res.status === 404) {
    return { ok: false, error: 'Golaam-Web is still running the version from before this update. Restart it, reload this page, and try again.' };
  }
  return res.json().catch(() => ({ ok: false, error: `Golaam-Web answered ${res.status} without saying why. Try again.` }));
}

async function serviceRequest(body) {
  return postConnections('/api/connections/service', body);
}

/** One step of a sign-in the server runs: start, check or cancel. */
export async function signInStep(account, step) {
  let res;
  try {
    res = await fetch('/api/connections/signin', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ account, step }),
    });
  } catch {
    return { ok: false, error: 'Golaam-Web did not answer. Check that it is still running, then try again.' };
  }
  // The page is read from disk on every load, the server only when it starts:
  // after an update, a server started earlier does not know this request yet.
  if (res.status === 404) {
    return { ok: false, error: 'Golaam-Web is still running the version from before this update. Restart it, reload this page, and sign in again.' };
  }
  try {
    return await res.json();
  } catch {
    return { ok: false, error: `Golaam-Web answered ${res.status} without saying why. Try again.` };
  }
}

/**
 * Draws Settings' Connect pages and the status bar's connection card.
 * @param {{
 *   onMentionables: (list: { name: string, description: string }[]) => void,
 *   onKeysChanged: () => void,
 *   onChecksChanged?: () => void,
 * }} hooks
 */
/**
 * @param {{ chatGptSignIn?: { open(o: { onDone(): void, onCancel(): void }): void, end(): void } }} deps
 *   chatGptSignIn: Golaam's browser beside this page, handed to the user, for signing in to ChatGPT (board 23).
 */
export function createConnections({ onMentionables, onKeysChanged, chatGptSignIn, createProviderPicker = null, onChecksChanged = () => {}, onWhereAction = () => {} }) {
  // Add a provider: every provider the engine knows (sections/provider-picker.mjs, handed in by chat.js).
  const picker = (createProviderPicker ?? (() => ({ show() {}, close() {} })))({
    keyForm: (row, opts) => connectionKeyForm(row, opts),
    customForm: opts => providerForm(opts),
    toAccount: entry => showAccountRow(entry.account),
  });
  const $connAccounts = document.getElementById('connections-accounts');
  const $connKeys = document.getElementById('connections-keys');
  // Keys for chat models sit on Accounts & models, beside the accounts; the rest on Keys.
  const $connChatKeys = document.getElementById('connections-chat-keys');
  const $connHint = document.getElementById('connections-hint');
  const $connServices = document.getElementById('connections-services');
  // The status bar's card: drawn from the same list, and what it cannot tell.
  const $connPopRows = document.getElementById('conn-pop-rows');
  const $connPopNeeds = document.getElementById('conn-pop-needs');
  let connectionKeys = [];
  // What the card was last drawn from, so the Provider menu can redraw it at once.
  let lastConnections = null;
  let lastExtras = { telegram: null, addons: null };
  // What Check now last found (board E; routes/connection-check.mjs): { at, results: { [provider]: … } }.
  let lastChecks = { at: 0, results: {} };
  // Where Golaam is working (routes/reach.mjs): the server's answer for the pick it was asked about.
  let lastReach = null;
  let lastUpdate = null;
  let reachTimer = 0;
  // Key groups shown as one row until opened (board 4): three stock-footage sites.
  const FOLDED_GROUPS = new Set(['Stock footage']);
  const openedGroups = new Set();
  // Each account row as last drawn: its sign-in can be started from elsewhere (Settings › Browser's
  // "Sign in again", board "App browser panel" 5), the same way its own Sign in starts it.
  const accountRows = new Map();

  // One request at a time. Page load, the status bar's card and opening Settings
  // each asked, and three answers landing in turn redrew the list three times —
  // wiping a key someone had started typing (measured: the form was gone before
  // Save could be pressed).
  let connectionsInFlight = null;
  function refreshConnections() {
    connectionsInFlight ??= loadConnections().finally(() => { connectionsInFlight = null; });
    return connectionsInFlight;
  }

  async function loadConnections() {
    if (!$connKeys) return;
    let data = null;
    // Beside the list, what only the card needs: Telegram's state and the add-ons.
    // Either may fail on its own; the card then says less, never something wrong.
    const extras = Promise.all([
      fetch('/api/activity/telegram').then(r => r.json()).then(r => (r.ok ? r.status : null)).catch(() => null),
      fetch('/api/play/addons').then(r => r.json()).then(r => (Array.isArray(r.addons) ? r.addons.length : null)).catch(() => null),
    ]);
    try {
      data = await (await fetch('/api/connections')).json();
    } catch {
      data = null;
    }
    if (!data?.keys) {
      if ($connHint) $connHint.textContent = 'Golaam could not list its connections. Reload the page to try again.';
      return;
    }
    if ($connHint) $connHint.textContent = '';
    connectionKeys = data.keys;
    lastChecks = await fetch('/api/connections/checks').then(r => r.json()).then(r => (r?.ok ? { at: r.at, results: r.results ?? {} } : lastChecks)).catch(() => lastChecks);
    drawConnectionAccounts(data.accounts ?? []);
    drawConnectionServices(data.services ?? [], data.otherServices ?? []);
    // Never redraw under an open form: what is typed there is not saved yet.
    if (!$connKeys.querySelector('.conn-form') && !$connChatKeys?.querySelector('.conn-form')) drawConnectionKeys(data.keys);
    const [telegram, addons] = await extras;
    lastConnections = data;
    lastExtras = { telegram, addons };
    drawStatusConnections();
  }

  /** A row's status: what Check now found when it asked (board E), else whether it is set up. */
  function connectionStatus(connected, providerId = '') {
    const status = document.createElement('span');
    const checked = connected && providerId ? lastChecks.results[providerId] : null;
    if (checked) {
      status.className = `setup-status ${checked.ok ? 'ok' : 'missing'}`;
      status.textContent = checkLine(checked);
      return status;
    }
    status.className = `setup-status ${connected ? 'ok' : 'optional'}`;
    status.textContent = connected ? 'connected' : 'not connected';
    return status;
  }

  /** The Local models row's words, with the model in use when Ollama answers: "2 installed · using qwen2.5:7b · …". */
  function localDetail(words = '') {
    const provider = document.getElementById('provider-select')?.value;
    const model = pickedModel().value;
    return provider === 'ollama' && model ? String(words).replace(/^(\d+ installed)/, `$1 · using ${model}`) : String(words);
  }

  function drawConnectionAccounts(accounts) {
    if (!$connAccounts) return;
    // Never redraw under a sign-in or a form in progress: its code, its wait, or what was typed would vanish.
    if ($connAccounts.querySelector('.conn-signin, .conn-form')) return;
    $connAccounts.textContent = '';
    accountRows.clear();
    for (const account of accounts) {
      const wrap = document.createElement('div');
      wrap.className = 'conn-row';
      accountRows.set(account.id, { account, wrap });
      const row = document.createElement('div');
      row.className = 'setup-row';
      const name = document.createElement('span');
      name.className = 'setup-name';
      name.textContent = account.label;
      const detail = document.createElement('span');
      detail.className = 'setup-detail';
      detail.textContent = account.id === 'local' ? localDetail(account.detail) : account.detail ?? '';
      detail.title = detail.textContent;
      const actions = document.createElement('span');
      actions.className = 'conn-actions';
      if (!account.connected && (WEB_SIGN_IN.has(account.id) || account.signIn === 'code')) {
        const signIn = document.createElement('button');
        signIn.type = 'button';
        signIn.className = 'link-btn';
        signIn.textContent = 'Sign in';
        signIn.addEventListener('click', () => startAccountSignIn(account, wrap));
        actions.append(signIn);
      }
      // ChatGPT Web's tools (the user's own tunnel and connector "Golaam Next"): frames A and D.
      if (account.id === 'chatgpt' && account.connected && account.tools) {
        const link = (label, onClick, danger = false) => {
          const b = document.createElement('button');
          b.type = 'button';
          b.className = danger ? 'link-btn danger' : 'link-btn';
          b.textContent = label;
          b.addEventListener('click', onClick);
          actions.append(b);
        };
        if (!account.tools.set) {
          link('Set up tools', () => {
            const open = wrap.querySelector('.conn-form');
            if (open) open.remove();
            else wrap.append(chatgptToolsForm(account, wrap));
          });
        } else {
          link(account.tools.on ? 'Turn tools off' : 'Turn tools on', () => chatgptToolsAction(account.tools.on ? 'off' : 'on'));
          link('Remove tools', () => {
            if (!confirm('Remove ChatGPT Web\'s tools?\n\nGolaam stops its tunnel and forgets its key on this computer. ChatGPT Web answers without tools; the "Golaam Next" connector can be deleted in ChatGPT\'s settings.')) return;
            chatgptToolsAction('remove');
          }, true);
        }
      }
      // Local models (Ollama): Models for this computer (board "models for this computer", Menu), whether Ollama
      // runs or not: that screen says how to start it, and what would run here.
      if (account.id === 'local') {
        const open = document.createElement('button');
        open.type = 'button';
        open.className = 'btn sm';
        open.dataset.openSettings = 'local-models';
        open.textContent = 'Models for this computer ›';
        actions.append(open);
      }
      if (account.connected && account.signOut) {
        const signOut = document.createElement('button');
        signOut.type = 'button';
        signOut.className = 'link-btn danger';
        signOut.textContent = 'Sign out';
        signOut.addEventListener('click', () => signOutAccount(account));
        actions.append(signOut);
      }
      row.append(name, detail, actions, connectionStatus(account.connected, PROVIDER_OF_ACCOUNT[account.id]));
      wrap.append(row);
      $connAccounts.append(wrap);
    }
  }

  /* Services: Notion and Gmail, which Golaam's chats reach through MCP. Connect
     adds the server and goes straight on to its sign-in; Gmail first asks for the
     user's own Google OAuth client, since Google gives MCP apps none. */

  function drawConnectionServices(services, others = []) {
    // Before any early return: the @ menu needs the list even while Settings is closed.
    onMentionables(mentionablesFrom(services, others));
    if (!$connServices) return;
    // Never redraw under a form or a sign-in in progress: both would vanish.
    if ($connServices.querySelector('.conn-signin, .conn-form')) return;
    $connServices.textContent = '';
    // Two lists (board 3): what Golaam offers and is not connected yet, and what is added.
    const $offered = pluginGroup('Ready to connect');
    const $added = pluginGroup('Added by you');
    for (const service of services) {
      const wrap = document.createElement('div');
      wrap.className = 'conn-row';
      const row = document.createElement('div');
      row.className = 'setup-row';
      const name = document.createElement('span');
      name.className = 'setup-name';
      name.textContent = service.label;
      const detail = document.createElement('span');
      detail.className = 'setup-detail';
      detail.textContent = service.added ? service.detail : service.purpose;
      detail.title = service.purpose;
      const actions = document.createElement('span');
      actions.className = 'conn-actions';
      const account = { id: `service:${service.id}`, label: service.label };
      const button = (label, onClick, danger = false) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = danger ? 'link-btn danger' : 'link-btn';
        b.textContent = label;
        b.addEventListener('click', onClick);
        actions.append(b);
      };
      if (!service.added) {
        button('Connect', () => {
          if (!service.ownClient) return startAccountSignIn({ ...account, add: true }, wrap);
          const open = wrap.querySelector('.conn-form');
          if (open) open.remove();
          else wrap.append(serviceClientForm(service, account, wrap));
        });
      } else {
        if (!service.signedIn) button('Sign in', () => startAccountSignIn(account, wrap));
        button('Remove', () => removeService(service), true);
      }
      row.append(name, detail, actions, connectionStatus(service.connected));
      wrap.append(row);
      (service.added ? $added : $offered).append(wrap);
    }

    // Every other configured server: added here, or in the terminal with
    // `golaam mcp add`. Nothing connected is hidden from this page.
    for (const other of others) {
      const wrap = document.createElement('div');
      wrap.className = 'conn-row';
      const row = document.createElement('div');
      row.className = 'setup-row';
      const name = document.createElement('span');
      name.className = 'setup-name';
      name.textContent = other.name;
      const ready = otherServiceReady(other);
      const facts = otherServiceFacts(other);
      const detail = document.createElement('span');
      detail.className = 'setup-detail';
      detail.textContent = facts;
      detail.title = facts;
      const actions = document.createElement('span');
      actions.className = 'conn-actions';
      const account = { id: `service:${other.name}`, label: other.name };
      if (other.kind === 'web' && !other.signedIn && other.needsSignIn) {
        const signIn = document.createElement('button');
        signIn.type = 'button';
        signIn.className = 'link-btn';
        signIn.textContent = 'Sign in';
        signIn.addEventListener('click', () => startAccountSignIn(account, wrap));
        actions.append(signIn);
      }
      if (other.removable) {
        const remove = document.createElement('button');
        remove.type = 'button';
        remove.className = 'link-btn danger';
        remove.textContent = 'Remove';
        remove.addEventListener('click', () => removeService({ id: other.name, label: other.name }));
        actions.append(remove);
      }
      row.append(name, detail, actions, connectionStatus(ready));
      wrap.append(row);
      $added.append(wrap);
    }
    for (const group of [$offered, $added]) if (group.childElementCount > 1) $connServices.append(group);

    // Any other plugin with a web address (an MCP server).
    const addWrap = document.createElement('div');
    addWrap.className = 'conn-row conn-add';
    const addButton = document.createElement('button');
    addButton.type = 'button';
    addButton.className = 'btn';
    addButton.textContent = '+ Add a plugin by its address';
    addButton.addEventListener('click', () => {
      const open = addWrap.querySelector('.conn-form');
      if (open) open.remove();
      else {
        addWrap.append(serviceAddForm(addWrap));
        addWrap.querySelector('input')?.focus();
      }
    });
    addWrap.append(addButton);
    $connServices.append(addWrap);
  }

  function pluginGroup(label) {
    const block = document.createElement('div');
    block.className = 'conn-group';
    const title = document.createElement('p');
    title.className = 'panel-group-label';
    title.textContent = label;
    block.append(title);
    return block;
  }

  /** A name and a web address; then, when the server asks for one, its sign-in. */
  function serviceAddForm(wrap) {
    const form = document.createElement('form');
    form.className = 'conn-form';
    form.autocomplete = 'off';
    const field = (labelText, fieldName, type, placeholder) => {
      const label = document.createElement('label');
      label.className = 'conn-field';
      const span = document.createElement('span');
      span.textContent = labelText;
      const input = document.createElement('input');
      input.name = fieldName;
      input.type = type;
      input.placeholder = placeholder;
      input.spellcheck = false;
      label.append(span, input);
      return { label, input };
    };
    const name = field('Name', 'serviceName', 'text', 'my-notes');
    const address = field('Web address', 'serviceUrl', 'url', 'https://example.com/mcp');
    const foot = document.createElement('div');
    foot.className = 'conn-form-foot';
    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.className = 'btn ghost';
    cancel.textContent = 'Cancel';
    cancel.addEventListener('click', () => form.remove());
    const save = document.createElement('button');
    save.type = 'submit';
    save.className = 'btn primary';
    save.textContent = 'Add';
    foot.append(cancel, save);
    const note = document.createElement('p');
    note.className = 'panel-hint conn-note';
    note.textContent = 'The address its maker gives for MCP or for Claude, often ending in /mcp. Only add services you trust: chats can call their tools.';
    form.append(name.label, address.label, foot, note);
    form.addEventListener('submit', event => {
      event.preventDefault();
      const serviceName = name.input.value.trim();
      const url = address.input.value.trim();
      if (!serviceName || !url) {
        note.textContent = 'It needs both: a name, and the web address.';
        return;
      }
      form.remove();
      startAccountSignIn({ id: `service:${serviceName}`, label: serviceName, addCustom: url }, wrap);
    });
    return form;
  }

  /** The bottom of Providers: one button for the engine's whole list (board: every provider). */
  function addFromListRow() {
    const wrap = document.createElement('div');
    wrap.className = 'conn-row pv-add';
    const add = document.createElement('button');
    add.type = 'button';
    add.className = 'btn primary';
    add.textContent = '+ Add a provider';
    add.addEventListener('click', () => picker.show());
    const note = document.createElement('span');
    note.className = 'setup-detail';
    note.textContent = 'Search every provider Golaam can use, or add any OpenAI-compatible address of your own.';
    wrap.append(add, note);
    return wrap;
  }

  /** A provider connected by an account: its row under Accounts, shown and lit for a moment. */
  function showAccountRow(account) {
    const label = { copilot: 'GitHub Copilot', 'chatgpt-plan': 'ChatGPT' }[account];
    const row = [...($connAccounts?.querySelectorAll('.conn-row') ?? [])].find(r => r.querySelector('.setup-name')?.textContent === label);
    if (!row) return;
    row.scrollIntoView({ block: 'center', behavior: 'smooth' });
    row.classList.add('is-pointed');
    setTimeout(() => row.classList.remove('is-pointed'), 2400);
    row.querySelector('.conn-actions button')?.focus();
  }

  async function signOutCatalogProvider(entry) {
    if (!confirm(`Remove ${entry.label}?\n\nGolaam's engine forgets its sign-in or key, and its models leave the Provider menu.`)) return;
    const result = await postConnections('/api/connections/catalog-signout', { provider: entry.provider });
    if ($connHint) $connHint.textContent = result.ok ? `${entry.label} is removed.` : (result.error ?? `Could not remove ${entry.label}.`);
    await afterConnectionKeysChanged();
  }

  function providerForm({ onSaved = null, onCancel = null } = {}) {
    const form = document.createElement('form');
    form.className = 'conn-form';
    form.autocomplete = 'off';
    const field = (labelText, fieldName, type, placeholder) => {
      const label = document.createElement('label');
      label.className = 'conn-field';
      const span = document.createElement('span');
      span.textContent = labelText;
      const input = document.createElement('input');
      input.name = fieldName;
      input.type = type;
      input.placeholder = placeholder;
      input.spellcheck = false;
      label.append(span, input);
      return { label, input };
    };
    const name = field('Name', 'providerName', 'text', 'fireworks');
    const baseUrl = field('Base URL', 'providerBaseUrl', 'url', 'https://api.fireworks.ai/inference/v1/');
    const model = field('Default model', 'providerModel', 'text', 'accounts/fireworks/models/llama-v3p3-70b-instruct');
    const apiKey = field('API key', 'providerApiKey', 'password', 'optional: you can add it later');
    const foot = document.createElement('div');
    foot.className = 'conn-form-foot';
    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.className = 'btn ghost';
    cancel.textContent = 'Cancel';
    cancel.addEventListener('click', () => (onCancel ? onCancel() : form.remove()));
    const save = document.createElement('button');
    save.type = 'submit';
    save.className = 'btn primary';
    save.textContent = 'Save';
    foot.append(cancel, save);
    const note = document.createElement('p');
    note.className = 'panel-hint conn-note';
    form.append(name.label, baseUrl.label, model.label, apiKey.label, foot, note);
    form.addEventListener('submit', async event => {
      event.preventDefault();
      const body = {
        action: 'add',
        name: name.input.value.trim().toLowerCase(),
        baseUrl: baseUrl.input.value.trim(),
        model: model.input.value.trim(),
        apiKey: apiKey.input.value.trim(),
      };
      if (!body.name || !body.baseUrl || !body.model) {
        note.textContent = 'It needs a name, the base URL and a default model. The key can come later.';
        return;
      }
      save.disabled = true;
      note.textContent = 'Saving…';
      const result = await postConnections('/api/connections/provider', body);
      if (!result.ok) {
        note.textContent = result.error ?? 'Could not save this provider.';
        save.disabled = false;
        return;
      }
      apiKey.input.value = '';
      // Saved: close the form first, so the refresh below redraws the list.
      form.remove();
      onSaved?.(result.label);
      await afterConnectionKeysChanged();
      if ($connHint) {
        $connHint.textContent = result.keySaved
          ? `${result.label} is ready: pick it in the Provider menu at the top.`
          : `${result.label} is saved. Add its key on its row, then pick it in the Provider menu at the top.`;
      }
    });
    return form;
  }

  async function deleteProvider(entry) {
    if (!confirm(`Delete the ${entry.label} provider?\n\nIt leaves the Provider menu. Its key leaves Golaam's .env too, unless something else uses it.`)) return;
    const result = await postConnections('/api/connections/provider', { action: 'delete', name: entry.id });
    if ($connHint) $connHint.textContent = providerDeletedText(entry, result);
    await afterConnectionKeysChanged();
  }

  /** Gmail's steps, and its own OAuth client: the ID, and the secret, which goes to secure storage. */
  function serviceClientForm(service, account, wrap) {
    const { ownClient } = service;
    const form = document.createElement('form');
    form.className = 'conn-form';
    form.autocomplete = 'off';
    const steps = document.createElement('ol');
    steps.className = 'conn-steps';
    for (const step of ownClient.steps) {
      const item = document.createElement('li');
      // The redirect URI is copied into Google's form, so it is selectable in one click.
      const [before, after] = step.split(ownClient.redirectUri);
      item.append(before);
      if (after !== undefined) {
        const uri = document.createElement('code');
        uri.textContent = ownClient.redirectUri;
        item.append(uri, after);
      }
      steps.append(item);
    }
    const field = (labelText, fieldName, type) => {
      const label = document.createElement('label');
      label.className = 'conn-field';
      const span = document.createElement('span');
      span.textContent = labelText;
      const input = document.createElement('input');
      input.name = fieldName;
      input.type = type;
      input.placeholder = 'paste it here';
      input.spellcheck = false;
      label.append(span, input);
      return { label, input };
    };
    const clientId = field('Client ID', 'clientId', 'text');
    const clientSecret = field('Client secret', 'clientSecret', 'password');
    const foot = document.createElement('div');
    foot.className = 'conn-form-foot';
    const guide = document.createElement('a');
    guide.href = ownClient.guide;
    guide.target = '_blank';
    guide.rel = 'noopener noreferrer';
    guide.textContent = "Google's guide";
    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.className = 'btn ghost';
    cancel.textContent = 'Cancel';
    cancel.addEventListener('click', () => form.remove());
    const save = document.createElement('button');
    save.type = 'submit';
    save.className = 'btn primary';
    save.textContent = 'Save and sign in';
    foot.append(guide, cancel, save);
    const note = document.createElement('p');
    note.className = 'panel-hint conn-note';
    form.append(steps, clientId.label, clientSecret.label, foot, note);
    form.addEventListener('submit', event => {
      event.preventDefault();
      const client = { clientId: clientId.input.value.trim(), clientSecret: clientSecret.input.value.trim() };
      if (!client.clientId || !client.clientSecret) {
        note.textContent = `${service.label} needs both: the client ID and the client secret.`;
        return;
      }
      form.remove();
      startAccountSignIn({ ...account, add: true, client }, wrap);
    });
    return form;
  }

  async function chatgptToolsAction(action) {
    const result = await postConnections('/api/connections/chatgpt-tools', { action });
    if (result.ok === false && $connHint) $connHint.textContent = result.error;
    await refreshConnections();
  }

  /**
   * ChatGPT Web's tools form (frames B and C): the Tunnel ID and key, then the
   * last step in ChatGPT, and a wait that ends once ChatGPT has listed the
   * connector's tools. "Running" alone proves nothing: tunnel-client says so
   * with a key OpenAI never accepted (measured).
   */
  function chatgptToolsForm(account, wrap) {
    const form = document.createElement('form');
    form.className = 'conn-form';
    form.autocomplete = 'off';
    const intro = document.createElement('p');
    intro.className = 'conn-signin-text';
    intro.textContent = "Let ChatGPT use Golaam's tools (read and edit files, run commands). Once, in your own OpenAI account:";
    const steps = document.createElement('ol');
    steps.className = 'conn-steps';
    const step = (text, href) => {
      const item = document.createElement('li');
      const link = document.createElement('a');
      link.href = href;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.textContent = 'open page';
      item.append(`${text} `, link);
      steps.append(item);
    };
    step('Create a tunnel, copy its Tunnel ID', 'https://platform.openai.com/settings/organization/tunnels');
    step('Create an API key with Tunnels: Read + Use', 'https://platform.openai.com/settings/organization/api-keys');
    const field = (labelText, fieldName, type, placeholder) => {
      const label = document.createElement('label');
      label.className = 'conn-field';
      const span = document.createElement('span');
      span.textContent = labelText;
      const input = document.createElement('input');
      input.name = fieldName;
      input.type = type;
      input.placeholder = placeholder;
      input.spellcheck = false;
      label.append(span, input);
      return { label, input };
    };
    const tunnelId = field('Tunnel ID', 'tunnelId', 'text', 'tunnel_…');
    const key = field('API key', 'tunnelKey', 'password', 'sk-…');
    const note = document.createElement('p');
    note.className = 'panel-hint conn-note';
    note.textContent = 'The key stays on this computer and is never shown again.';
    const foot = document.createElement('div');
    foot.className = 'conn-form-foot';
    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.className = 'btn ghost';
    cancel.textContent = 'Cancel';
    cancel.addEventListener('click', () => form.remove());
    const connect = document.createElement('button');
    connect.type = 'submit';
    connect.className = 'btn primary';
    connect.textContent = 'Connect';
    foot.append(cancel, connect);
    form.append(intro, steps, tunnelId.label, key.label, note, foot);
    form.addEventListener('submit', async event => {
      event.preventDefault();
      const input = { tunnelId: tunnelId.input.value.trim(), key: key.input.value.trim() };
      if (!input.tunnelId || !input.key) {
        note.textContent = 'Both are needed: the Tunnel ID and the API key.';
        return;
      }
      connect.disabled = true;
      cancel.disabled = true;
      note.textContent = 'Connecting… the first time, Golaam also fetches OpenAI\'s tunnel program (a minute or two).';
      const result = await postConnections('/api/connections/chatgpt-tools', { action: 'connect', ...input });
      key.input.value = '';
      if (!result.ok) {
        connect.disabled = false;
        cancel.disabled = false;
        note.textContent = result.error ?? 'It did not connect. Check the Tunnel ID and the key, then try again.';
        return;
      }
      form.remove();
      wrap.append(chatgptConnectorPanel(account, result));
    });
    return form;
  }

  /** Frame C: the last step, in ChatGPT, and the wait for ChatGPT to reach golaam-next. */
  function chatgptConnectorPanel(account, connected) {
    const panel = document.createElement('div');
    panel.className = 'conn-signin';
    const head = document.createElement('p');
    head.className = 'conn-signin-text';
    head.textContent = connected.running
      ? 'Tunnel running. Last step, in ChatGPT:'
      : `Saved, but the tunnel is not running yet (${connected.detail ?? 'not ready'}). It is tried again before the next ChatGPT turn. Meanwhile, the last step, in ChatGPT:`;
    const steps = document.createElement('ol');
    steps.className = 'conn-steps';
    const name = document.createElement('code');
    name.textContent = connected.connector ?? 'Golaam Next';
    for (const item of [
      ['Settings: turn on Developer mode'],
      ['Settings > Apps: create a connector: Tunnel, your tunnel, Authentication None, name it exactly: ', name],
      ['Its Permissions: Allow all actions'],
    ]) {
      const li = document.createElement('li');
      li.append(...item);
      steps.append(li);
    }
    const wait = document.createElement('p');
    wait.className = 'conn-signin-text';
    const dot = document.createElement('span');
    dot.className = 'conn-signing-dot';
    wait.append(dot, ' Waiting for ChatGPT to reach Golaam…');
    const foot = document.createElement('div');
    foot.className = 'conn-form-foot';
    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'btn ghost';
    close.textContent = 'Close';
    foot.append(close);
    panel.append(head, steps, wait, foot);
    let stopped = false;
    close.addEventListener('click', () => {
      stopped = true;
      panel.remove();
      refreshConnections();
    });
    const since = connected.connectorSeenAt ?? 0;
    (async () => {
      while (!stopped) {
        await new Promise(resolve => setTimeout(resolve, 4000));
        if (stopped) return;
        const state = await postConnections('/api/connections/chatgpt-tools', { action: 'state' });
        if (state?.connectorSeenAt && state.connectorSeenAt > since) {
          wait.textContent = "✓ ChatGPT reached Golaam's tools.";
          close.textContent = 'Done';
          return;
        }
      }
    })();
    return panel;
  }

  async function signOutAccount(account) {
    if (!confirm(`Sign out of ${account.label}?\n\nGolaam forgets this sign-in on this computer. Its chats stop until you sign in again, or use a key if you have one.`)) return;
    const result = await postConnections('/api/connections/signout', { account: account.id });
    if (!result.ok && $connHint) $connHint.textContent = result.error;
    await afterConnectionKeysChanged();
  }

  async function removeService(service) {
    const users = service.usedBy ? `${service.usedBy} and chats` : 'Chats';
    if (!confirm(`Disconnect ${service.label}?\n\nGolaam signs out of it and forgets it on this computer. ${users} stop using it until it is connected again.`)) return;
    const result = await serviceRequest({ id: service.id, action: 'remove' });
    if (!result.ok && $connHint) $connHint.textContent = result.error;
    await afterConnectionKeysChanged();
  }

  /** Sign in to ChatGPT or Copilot from the page, the way /login does it in the terminal. */
  async function startAccountSignIn(account, wrap) {
    if (!makeRoomForSignIn(wrap)) return;
    const panel = document.createElement('div');
    panel.className = 'conn-signin';
    const text = document.createElement('p');
    text.className = 'conn-signin-text';
    const code = document.createElement('div');
    code.className = 'conn-signin-code';
    code.hidden = true;
    const foot = document.createElement('div');
    foot.className = 'conn-form-foot';
    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.className = 'btn ghost';
    cancel.textContent = 'Cancel';
    foot.append(cancel);
    panel.append(text, code, foot);
    wrap.append(panel);

    let stopped = false;
    /** A wait that "check now" (the browser's Done) cuts short. */
    let wake = null;
    const wait = ms => new Promise(resolve => {
      wake = resolve;
      setTimeout(resolve, ms);
    });
    const close = () => {
      panel.remove();
      refreshConnections();
    };
    const giveUp = async () => {
      const wasWaiting = !stopped;
      stopped = true;
      close();
      if (account.id === 'chatgpt') chatGptSignIn?.end();
      // Stop GitHub's wait, or put ChatGPT's window away.
      if (wasWaiting) await signInStep(account.id, 'cancel');
    };
    cancel.addEventListener('click', giveUp);
    const finish = async message => {
      if (account.id === 'chatgpt') chatGptSignIn?.end();
      stopped = true;
      text.textContent = message;
      code.hidden = true;
      cancel.textContent = 'Close';
      await afterConnectionKeysChanged();   // provider menu, status bar, picker
    };
    const fail = message => {
      if (account.id === 'chatgpt') chatGptSignIn?.end();
      stopped = true;
      endPanel(panel);
      text.textContent = message;
      code.hidden = true;
      cancel.textContent = 'Close';
    };

    if (account.id === 'chatgpt') {
      text.textContent = "Opening ChatGPT in Golaam's browser…";
      const opened = await signInStep('chatgpt', 'start');
      if (!opened?.ok) return fail(opened?.error ?? 'Could not open ChatGPT.');
      if (opened.inside && chatGptSignIn) {
        // Board 23: beside this page, handed to the user; Done checks at once.
        // The row says it; its own Sign in and status step aside, as board 23 draws it.
        wrap.classList.add('is-signing-in');
        const detail = wrap.querySelector('.setup-detail');
        if (detail) {
          detail.textContent = '';
          detail.classList.add('is-signing');
          const dot = document.createElement('span');
          dot.className = 'conn-signing-dot';
          detail.append(dot, 'signing in, on the right');
        }
        text.textContent =
          'Sign in in Golaam’s browser, beside this page. Golaam notices when you’re in, reads which '
          + 'models your plan has, and gives the browser back by itself.';
        chatGptSignIn.open({ onDone: () => wake?.(), onCancel: () => void giveUp() });
      } else {
        text.textContent =
          `Sign in to ChatGPT in the ${opened.browser} window that just opened. It is Golaam's own `
          + 'browser profile: your everyday browser and its logins are not touched. This page notices '
          + 'by itself when you are signed in.';
      }
      const deadline = Date.now() + 15 * 60_000;
      while (!stopped && Date.now() < deadline) {
        await wait(3000);
        if (stopped) return;
        const check = await signInStep('chatgpt', 'check');
        if (check?.signedIn) {
          return finish(`Signed in to ChatGPT (${(check.models ?? []).join(', ')}). Choose it in the Provider menu at the top.`);
        }
      }
      if (!stopped) fail('Stopped waiting. Press Sign in to try again.');
      return;
    }

    if (account.id.startsWith('service:')) {
      const id = account.id.slice('service:'.length);
      if (account.add) {
        text.textContent = `Adding ${account.label}…`;
        const added = await serviceRequest({ id, action: 'add', ...account.client });
        if (!added?.ok) return fail(added?.error ?? `Could not add ${account.label}.`);
      }
      if (account.addCustom) {
        text.textContent = `Adding ${account.label}…`;
        const added = await serviceRequest({ id, action: 'add-custom', url: account.addCustom });
        if (!added?.ok) return fail(added?.error ?? `Could not add ${account.label}.`);
        // A server that answers without asking for a sign-in is used as it is.
        if (!added.needsSignIn) {
          return finish(`Added ${account.label}. It asked for no sign-in, so chats started from now on can use it.`);
        }
      }
      text.textContent = `Opening ${account.label}'s sign-in page in your browser…`;
      const started = await signInStep(account.id, 'start');
      if (!started?.ok) return fail(started?.error ?? `Could not start signing in to ${account.label}.`);
      text.textContent =
        `Sign in to ${account.label} in the browser tab that opened, and allow Golaam access. `
        + 'This page notices by itself when you are done.';
      let linkShown = false;
      while (!stopped) {
        await wait(2000);
        if (stopped) return;
        const check = await signInStep(account.id, 'check');
        if (check?.ok === false) return fail(check.error);
        if (check?.authUrl && !linkShown) {
          linkShown = true;
          const link = document.createElement('a');
          link.href = check.authUrl;
          link.target = '_blank';
          link.rel = 'noopener noreferrer';
          link.textContent = 'open the sign-in page';
          text.append(' No tab opened? ', link, '.');
        }
        if (check?.status === 'done') return finish(check.message);
        if (check?.status === 'failed' || check?.status === 'idle') {
          return fail(check.message || 'The sign-in stopped. Press Sign in to try again.');
        }
      }
      return;
    }

    // A code to enter on the account's own page: GitHub Copilot, ChatGPT (Plus/Pro).
    if (account.id === 'copilot' || account.signIn === 'code') {
      const from = account.codeFrom ?? 'GitHub';
      text.textContent = `Asking ${from} for a sign-in code…`;
      const started = await signInStep(account.id, 'start');
      if (!started?.ok) return fail(started?.error ?? `${from} did not answer. Try again.`);
      text.textContent = '';
      const link = document.createElement('a');
      link.href = started.verificationUri;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.textContent = started.verificationUri;
      // GitHub's codes last about 15 minutes; others are not promised a time.
      const expires = from === 'GitHub' ? 'It expires in about 15 minutes; this page' : 'This page';
      text.append('Open ', link, ` and enter this code. ${expires} notices by itself when you are done.`);
      code.textContent = started.userCode;
      code.hidden = false;
      while (!stopped) {
        await wait(3000);
        if (stopped) return;
        const check = await signInStep(account.id, 'check');
        // The wait lives in the server; an error here means the server itself went away.
        if (check?.ok === false) return fail(check.error);
        if (check?.status === 'done') return finish(webSignInText(check.message));
        if (check?.status === 'failed' || check?.status === 'idle') {
          return fail(webSignInText(check.message) || 'The sign-in stopped. Press Sign in for a new code.');
        }
      }
    }
  }

  function drawConnectionKeys(rows) {
    $connKeys.textContent = '';
    if ($connChatKeys) $connChatKeys.textContent = '';
    for (const group of CONNECTION_GROUPS) {
      const members = rows.filter(row => row.group === group);
      if (!members.length) continue;
      const block = document.createElement('div');
      block.className = 'conn-group';
      if (group === 'Chat models' && $connChatKeys) {
        // "Providers" (board: every provider): the connected ones first, then the suggested rows, then Add a provider.
        const ordered = [...members.filter(m => m.connected), ...members.filter(m => !m.connected)];
        block.append(...ordered.map(connectionKeyRow), addFromListRow());
        $connChatKeys.append(block);
        continue;
      }
      const title = document.createElement('p');
      title.className = 'panel-group-label';
      title.textContent = group;
      block.append(title);
      if (FOLDED_GROUPS.has(group)) block.append(foldedKeysRow(group, members));
      if (!FOLDED_GROUPS.has(group) || openedGroups.has(group)) block.append(...members.map(connectionKeyRow));
      if (group === 'Chat models') block.append(addFromListRow());
      $connKeys.append(block);
    }
  }

  /** A group's keys as one row, "Pexels · Pixabay · Coverr", with Show to list them. */
  function foldedKeysRow(group, members) {
    const on = members.filter(member => member.connected).length;
    const row = document.createElement('div');
    row.className = 'conn-row';
    const head = document.createElement('div');
    head.className = 'setup-row';
    const name = document.createElement('span');
    name.className = 'setup-name';
    name.textContent = members.map(member => member.label).join(' · ');
    const detail = document.createElement('span');
    detail.className = 'setup-detail';
    detail.textContent = on === members.length ? `${on} saved` : `${on} of ${members.length} saved`;
    const actions = document.createElement('span');
    actions.className = 'conn-actions';
    const toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.className = 'link-btn';
    toggle.textContent = openedGroups.has(group) ? 'Hide' : 'Show';
    toggle.setAttribute('aria-expanded', String(openedGroups.has(group)));
    toggle.addEventListener('click', () => {
      if (openedGroups.has(group)) openedGroups.delete(group);
      else openedGroups.add(group);
      drawConnectionKeys(connectionKeys);
    });
    actions.append(toggle);
    head.append(name, detail, actions, connectionStatus(on > 0));
    row.append(head);
    return row;
  }

  function connectionKeyRow(entry) {
    const row = document.createElement('div');
    row.className = 'conn-row';
    const head = document.createElement('div');
    head.className = 'setup-row';
    const name = document.createElement('span');
    name.className = 'setup-name';
    name.textContent = entry.label;
    const detail = document.createElement('span');
    detail.className = 'setup-detail';
    detail.textContent = entry.purpose;
    detail.title = entry.purpose;
    const actions = document.createElement('span');
    actions.className = 'conn-actions';
    const edit = document.createElement('button');
    edit.type = 'button';
    edit.className = 'link-btn';
    edit.textContent = entry.connected ? 'Replace' : 'Add key';
    edit.addEventListener('click', () => {
      const open = row.querySelector('.conn-form');
      if (open) {
        open.remove();
        return;
      }
      row.append(connectionKeyForm(entry));
      row.querySelector('input')?.focus();
    });
    actions.append(edit);
    if (entry.signOut) {
      // Connected in the engine (a sign-in, or the terminal's /connect): Remove signs it out there.
      edit.hidden = true;
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'link-btn danger';
      remove.textContent = 'Remove';
      remove.addEventListener('click', () => signOutCatalogProvider(entry));
      actions.append(remove);
    } else if (entry.keys.some(key => key.set)) {
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'link-btn danger';
      remove.textContent = 'Remove';
      remove.addEventListener('click', () => removeConnectionKeys(entry));
      actions.append(remove);
    }
    // A provider someone added (with /provider add, or the form below) can go again.
    if (entry.custom) {
      const drop = document.createElement('button');
      drop.type = 'button';
      drop.className = 'link-btn danger';
      drop.textContent = 'Delete provider';
      drop.addEventListener('click', () => deleteProvider(entry));
      actions.append(drop);
    }
    head.append(name, detail, actions, connectionStatus(entry.connected, entry.provider));
    row.append(head);
    // Several keys for this provider (board "Several keys, compared"): a chat provider with one key name.
    if (entry.provider && entry.connected && !entry.signOut && entry.keys.length === 1) void drawProviderKeys(entry, row, { detail, edit, actions });
    return row;
  }

  /** A provider's keys under its row, "+ another key", each key's Replace and Remove (routes/key-pool.mjs). */
  async function drawProviderKeys(entry, row, { detail, edit, actions }) {
    const answer = await fetch(`/api/keys/pool?provider=${encodeURIComponent(entry.provider)}`).then(r => r.json()).catch(() => null);
    if (!answer?.ok || !answer.canHaveMore || !row.isConnected) return;
    const keys = answer.keys ?? [];
    const list = el('div', 'conn-keys');
    const post = async (action, body) => {
      const res = await fetch(`/api/keys/pool/${action}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ provider: entry.provider, ...body }) }).catch(() => null);
      const said = res ? await res.json().catch(() => ({})) : {};
      return res?.ok ? { ok: true } : { ok: false, error: said.error ?? 'the server did not answer' };
    };
    // A small form in the list: the key (and, for a new one, an optional name).
    const keyForm = (saveLabel, withName, onSave) => {
      const form = el('form', 'conn-form conn-key-form');
      form.autocomplete = 'off';
      const input = el('input');
      input.type = 'password';
      input.placeholder = 'paste it here';
      input.spellcheck = false;
      const fields = [input];
      let nameInput = null;
      if (withName) {
        nameInput = el('input');
        nameInput.type = 'text';
        nameInput.placeholder = 'a name, if you like (work, personal)';
        nameInput.maxLength = 24;
        fields.push(nameInput);
      }
      const foot = el('div', 'conn-form-foot');
      const cancel = el('button', 'btn ghost', 'Cancel');
      cancel.type = 'button';
      cancel.addEventListener('click', () => form.remove());
      const save = el('button', 'btn primary', saveLabel);
      save.type = 'submit';
      foot.append(cancel, save);
      const note = el('p', 'panel-hint conn-note');
      form.append(...fields, foot, note);
      form.addEventListener('submit', async event => {
        event.preventDefault();
        if (!input.value.trim()) { note.textContent = 'Paste a key first.'; return; }
        save.disabled = true;
        note.textContent = 'Saving…';
        const done = await onSave(input.value, nameInput?.value ?? '');
        if (!done.ok) { note.textContent = `Not saved: ${done.error}.`; save.disabled = false; return; }
        form.remove();
        await afterConnectionKeysChanged();
        // Board E: a key saved is asked once, at once.
        if (entry.provider) void checkNow(entry.provider);
      });
      return form;
    };
    const REASONS = { rate: 'busy', credit: 'no credit', auth: 'key refused', down: 'down', network: 'unreachable' };
    const answering = keys.find(k => !k.restingUntil);
    if (keys.length > 1) {
      detail.textContent = `${entry.purpose} · ${keys.length} keys`;
      edit.hidden = true;
      const removeAll = [...actions.querySelectorAll('.link-btn.danger')].find(b => b.textContent === 'Remove');
      if (removeAll) removeAll.textContent = 'Remove all';
      for (const key of keys) {
        const line = el('div', 'conn-key');
        line.append(el('span', key.restingUntil ? 'conn-key-dot resting' : 'conn-key-dot', '●'), el('b', 'conn-key-name', key.label), el('code', 'conn-key-end', `····${key.last4}`));
        line.append(el('span', 'conn-key-meta', key.restingUntil ? `resting until ${shortWhen(key.restingUntil)}${REASONS[key.reason] ? ` (${REASONS[key.reason]})` : ''}` : key === answering ? 'answering' : 'ready'));
        const replace = el('button', 'link-btn', 'Replace');
        replace.type = 'button';
        replace.addEventListener('click', () => {
          const open = list.querySelector('.conn-key-form');
          if (open) open.remove();
          line.after(keyForm('Save', false, value => post('replace', { env: key.env, value })));
          list.querySelector('.conn-key-form input')?.focus();
        });
        const remove = el('button', 'link-btn danger', 'Remove');
        remove.type = 'button';
        remove.addEventListener('click', async () => {
          if (!confirm(`Remove ${entry.label}'s ${key.label} (····${key.last4}) from Golaam's .env?

The other keys stay${key.n === 1 ? '; the next one becomes key 1' : ''}.`)) return;
          const done = await post('remove', { env: key.env });
          if (done.ok) await afterConnectionKeysChanged();
        });
        line.append(replace, remove);
        list.append(line);
      }
    }
    const more = el('button', 'link-btn conn-key-more', '+ another key');
    more.type = 'button';
    more.addEventListener('click', () => {
      const open = list.querySelector('.conn-key-form');
      if (open) open.remove();
      more.before(keyForm('Add key', true, (value, label) => post('add', { value, label })));
      list.querySelector('.conn-key-form input')?.focus();
    });
    list.append(more);
    row.append(list);
  }

  // From Add a provider (sections/provider-picker.mjs): "Connect" and "Back" (board 3), Back going back to the list.
  // onChecked(result): the one check a saved key gets (board E), for the first setup's "✓ Gemini answered".
  function connectionKeyForm(entry, { onSaved = null, onChecked = null, saveLabel = 'Save', cancelLabel = 'Cancel', onCancel = null, again = false } = {}) {
    const form = document.createElement('form');
    form.className = 'conn-form';
    form.autocomplete = 'off';
    const fields = entry.keys.map(key => {
      const label = document.createElement('label');
      label.className = 'conn-field';
      const span = document.createElement('span');
      span.textContent = key.name;
      const input = document.createElement('input');
      input.name = key.name;
      // An account id is not a secret, and seeing it typed is how a wrong one is caught.
      input.type = /KEY|TOKEN|SECRET/.test(key.name) ? 'password' : 'text';
      input.placeholder = keyPlaceholder(key, entry, { again });
      input.spellcheck = false;
      label.append(span, input);
      return { key, input, label };
    });
    const foot = document.createElement('div');
    foot.className = 'conn-form-foot';
    if (entry.keyPage) {
      const where = document.createElement('a');
      where.href = entry.keyPage;
      where.target = '_blank';
      where.rel = 'noopener noreferrer';
      where.textContent = `Get it at ${new URL(entry.keyPage).host}`;
      foot.append(where);
    }
    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.className = 'btn ghost';
    cancel.textContent = cancelLabel;
    cancel.addEventListener('click', () => (onCancel ? onCancel() : form.remove()));
    const save = document.createElement('button');
    save.type = 'submit';
    save.className = 'btn primary';
    save.textContent = saveLabel;
    foot.append(cancel, save);
    const note = document.createElement('p');
    note.className = 'panel-hint conn-note';
    form.append(...fields.map(field => field.label), foot, note);

    form.addEventListener('submit', async event => {
      event.preventDefault();
      const entered = fields.filter(field => field.input.value.trim());
      // Every value a service needs, before anything is written: Cloudflare's
      // key saved without its account id fails only later, at the first picture.
      const missing = fields.filter(field => !field.input.value.trim() && !field.key.set);
      if (!entered.length) {
        note.textContent = 'Paste a key first.';
        return;
      }
      if (missing.length) {
        note.textContent = `${entry.label} also needs ${missing.map(field => field.key.name).join(' and ')}.`;
        return;
      }
      save.disabled = true;
      note.textContent = 'Saving…';
      for (const field of entered) {
        const res = await fetch('/api/connections/key', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: field.key.name, value: field.input.value }),
        }).catch(() => null);
        const body = res ? await res.json().catch(() => ({})) : {};
        if (!res?.ok) {
          note.textContent = `Could not save ${field.key.name}: ${body.error ?? 'the server did not answer'}.`;
          save.disabled = false;
          return;
        }
        field.input.value = '';
      }
      // Saved: close the form first, so the refresh below redraws the row.
      form.remove();
      onSaved?.();
      await afterConnectionKeysChanged();
      // Board E: a key saved is asked once, at once.
      if (entry.provider) {
        const answer = await checkNow(entry.provider);
        onChecked?.(answer?.results?.[entry.provider] ?? null);
      }
    });
    return form;
  }

  async function removeConnectionKeys(entry) {
    const names = entry.keys.filter(key => key.set).map(key => key.name);
    // One key can serve several rows (GEMINI_API_KEY is chat AND pictures), so
    // the question names everything that stops, not just the row clicked.
    const stops = [entry.label, ...keyAlsoUsedBy(connectionKeys, entry, names)].join(', ');
    if (!confirm(`Remove ${names.join(' and ')} from Golaam's .env?\n\n${stops} will stop working until a key is added again.`)) return;
    for (const name of names) {
      await fetch('/api/connections/remove', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name }),
      }).catch(() => null);
    }
    await afterConnectionKeysChanged();
  }

  /** A key changed: redraw everything that was drawn from the old keys. */
  /**
   * Check now (board E): each account and key asked once (the one picked too, ChatGPT Web
   * included); `only`: one provider, after its key was saved.
   */
  let checking = false;
  async function checkNow(only = '') {
    const provider = document.getElementById('provider-select')?.value ?? '';
    checking = true;
    const line = document.getElementById('conn-pop-checked');
    if (line && !only) line.textContent = 'Asking each account and key…';
    if (!only) void refreshReach(true);
    const answer = await fetch(`/api/connections/check?${new URLSearchParams(only ? { only } : { picked: provider })}`, { method: 'POST' }).then(r => r.json()).catch(() => null);
    checking = false;
    if (answer?.ok) lastChecks = { at: answer.at, results: answer.results ?? {} };
    await refreshConnections();
    // A key refused can no longer answer (the server's providers list says so): the pickers and the setup read it again.
    onChecksChanged?.();
    return answer;
  }

  async function afterConnectionKeysChanged() {
    // A request started before the change would answer with the old keys.
    await connectionsInFlight;
    await refreshConnections();
    onKeysChanged();
  }

  const el = (tag, className, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  };

  /** A row of the card: one page of Connect, its dot, and the way there. */
  function statusRow(row) {
    const button = el('button', 'conn-pop-row');
    button.type = 'button';
    button.dataset.connTab = row.tab;
    const detail = el('span', 'setup-detail', row.detail);
    detail.title = row.detail;
    const dot = el('span', `conn-dot is-${row.state}`);
    dot.setAttribute('aria-label', row.state === 'ok' ? 'working' : row.state === 'bad' ? 'needs you' : 'not set up');
    const go = el('span', 'conn-pop-go', '›');
    go.setAttribute('aria-hidden', 'true');
    button.append(el('span', 'setup-name', row.name), detail, dot, go);
    return button;
  }

  /** Something that needs you: what, why, and a button to where it is fixed. */
  function needRow(need) {
    const box = el('div', 'conn-need');
    box.append(el('div', 'conn-need-title', need.title), el('div', 'conn-need-text', need.text));
    // Updating: no button (updateWords).
    if (!need.action) return box;
    const open = el('button', 'btn activity-primary', need.action);
    open.type = 'button';
    // A newer Golaam: Update now, here. Where Golaam works (whereWords): its own step; Accounts & models when there is none.
    if (need.run === 'update') open.addEventListener('click', () => void startUpdate(open));
    else if (need.run) open.addEventListener('click', () => onWhereAction(need.run));
    else open.dataset.connTab = need.tab;
    box.append(open);
    return box;
  }

  function drawStatusConnections() {
    if (!lastConnections) return;
    const provider = document.getElementById('provider-select')?.value ?? '';
    const health = connectionHealth(lastConnections, { ...lastExtras, provider, checks: lastChecks });
    // Where Golaam works (board "Where Golaam is working" v2), for the pick the server was asked about.
    const where = lastReach && lastReach.provider === provider
      ? whereWords(lastReach, { model: pickedModel().label, localReady: !!lastConnections.accounts?.find(a => a.id === 'local')?.connected })
      : null;
    const words = statusWords(health, where, updateWords(lastUpdate));
    const bad = words.bad;
    const label = document.getElementById('status-connections-label');
    if (label) label.textContent = words.label;
    const icon = where ? whereIcon(where.place) : '';
    const buttonIcon = document.getElementById('status-connections-where');
    if (buttonIcon) buttonIcon.innerHTML = icon;
    const headIcon = document.getElementById('conn-pop-where');
    if (headIcon) headIcon.innerHTML = where ? whereIcon(where.place, 17) : '';
    document.getElementById('status-connections')?.classList.toggle('is-bad', bad);
    document.getElementById('status-connections-dot')?.setAttribute('class', `conn-dot is-${bad ? 'bad' : 'ok'}`);
    document.getElementById('conn-pop-dot')?.setAttribute('class', `conn-dot is-${bad ? 'bad' : 'ok'}`);
    const title = document.getElementById('conn-pop-title');
    if (title) title.textContent = words.title;
    const checked = document.getElementById('conn-pop-checked');
    // When Check now last asked, and the button that asks (board E).
    if (checked && !checking) {
      checked.textContent = `${where ? `${where.line} ` : ''}${checkedWords(lastChecks)} `;
      const ask = el('button', 'link-btn', 'Check now');
      ask.type = 'button';
      ask.addEventListener('click', () => void checkNow());
      checked.append(ask);
    }
    if ($connPopNeeds) {
      $connPopNeeds.textContent = '';
      // The first three, then how many more: the card stays a card.
      for (const need of words.needs.slice(0, 3)) $connPopNeeds.append(needRow(need));
      if (words.needs.length > 3) $connPopNeeds.append(el('p', 'conn-need-more', `And ${words.needs.length - 3} more, on their pages below.`));
    }
    if (!$connPopRows) return;
    $connPopRows.textContent = '';
    for (const row of health.rows) $connPopRows.append(statusRow(row));
  }
  // Another provider picked: whether it can answer is the first thing the card says.
  document.getElementById('provider-select')?.addEventListener('change', () => { drawStatusConnections(); void refreshReach(); });
  document.getElementById('model-select')?.addEventListener('change', () => { drawStatusConnections(); void refreshReach(); });

  /** The model the top menu picked; none while it shows "loading…" or "(no models)" (the menu is then off). */
  function pickedModel() {
    const menu = document.getElementById('model-select');
    const option = menu?.selectedOptions[0];
    return modelOfMenu({ disabled: !!menu?.disabled, value: option?.value ?? '', label: option?.textContent ?? '' });
  }

  /**
   * Where Golaam works (routes/reach.mjs): asked for the pick, again when the server says (30 s, 10 s while a knock
   * fails), at once on another pick and on Check now (force). Unanswered: the button says what it said before.
   */
  async function refreshReach(force = false) {
    clearTimeout(reachTimer);
    const provider = document.getElementById('provider-select')?.value ?? '';
    const model = pickedModel().value;
    let retryMs = 30_000;
    if (provider) {
      const query = new URLSearchParams({ provider, model, ...(force ? { force: '1' } : {}) });
      const answer = await fetch(`/api/connections/reach?${query}`).then(r => r.json()).catch(() => null);
      // The pick changed while it was asked: that pick's own answer is on its way.
      if (provider !== (document.getElementById('provider-select')?.value ?? '')) return;
      if (answer?.ok) {
        lastReach = { provider, where: answer.where, internet: answer.internet };
        retryMs = Math.max(5_000, Number(answer.retryMs) || 30_000);
        drawStatusConnections();
      }
    }
    reachTimer = setTimeout(() => void refreshReach(), retryMs);
  }
  // A newer Golaam (routes/update.mjs): asked a little after load, then every hour (the server asks GitHub every 6 hours),
  // and every 10 s while it updates. The server's word counts: a failed update stops saying "Updating" (2026-12-16, the
  // first Mac: "Updating" stayed for ever after the update had stopped).
  let updateWatch = null;
  async function refreshUpdate() {
    const answer = await fetch('/api/update').then(r => r.json()).catch(() => null);
    if (answer?.ok && answer.installed) {
      lastUpdate = { ...answer, updating: Boolean(answer.updating) };
      drawStatusConnections();
    }
    clearTimeout(updateWatch);
    if (lastUpdate?.updating) updateWatch = setTimeout(() => void refreshUpdate(), 10_000);
  }
  async function startUpdate(button) {
    button.disabled = true;
    const answer = await fetch('/api/update', { method: 'POST' }).then(r => r.json()).catch(() => null);
    if (answer?.started) {
      lastUpdate = { ...(lastUpdate ?? {}), updating: true, failed: '', closes: Boolean(answer.closes) };
      clearTimeout(updateWatch);
      updateWatch = setTimeout(() => void refreshUpdate(), 10_000);
    }
    else if (answer?.text) {
      button.disabled = false;
      button.closest('.conn-need')?.querySelector('.conn-need-text')?.replaceChildren(answer.text);
      return;
    } else button.disabled = false;
    drawStatusConnections();
  }
  setTimeout(() => void refreshUpdate(), 3_000);
  setInterval(() => void refreshUpdate(), 60 * 60_000);
  // The menus fill in after the page loads: the first ask waits a moment for them.
  setTimeout(() => void refreshReach(), 1_500);
  // Another provider refills the model menu without a change event (models.mjs loadModels): its own model, at once.
  const $modelMenu = document.getElementById('model-select');
  if ($modelMenu && typeof MutationObserver === 'function') {
    new MutationObserver(() => { drawStatusConnections(); void refreshReach(); }).observe($modelMenu, { childList: true });
  }

  /** An account's own sign-in, started as its Sign in starts it; false when there is no such row yet. */
  function signInAccount(id) {
    const row = accountRows.get(id);
    if (!row) return false;
    void startAccountSignIn(row.account, row.wrap);
    return true;
  }

  /** The first setup (sections/first-setup.mjs): an account's own sign-in, drawn in a place of its own. */
  async function signInInto(id, wrap) {
    const account = lastConnections?.accounts?.find(a => a.id === id)
      ?? (await fetch('/api/connections').then(r => r.json()).catch(() => null))?.accounts?.find(a => a.id === id);
    if (!account) return false;
    void startAccountSignIn(account, wrap);
    return true;
  }

  return {
    refreshConnections, showProviderPicker: opts => picker.show(opts), signInAccount,
    keyForm: (entry, opts) => connectionKeyForm(entry, opts), signInInto,
  };
}
