// ─────────────────────────────────────────────────────────────────────────────
// The first setup (the Next page): Choose your AI, About you, Ready
// ─────────────────────────────────────────────────────────────────────────────
// Board "First setup, today vs new" v2 (https://claude.ai/artifact/7hfZqDtqXjFw8dw2ct3wk7;
// the user's OK 2026-12-13: C1 a full window, C2 Gemini first in Free, C3 "On this
// computer" shown with plain words, C4 the welcome's connect card first).
//
// A full window over the page. It opens by itself only while nothing can answer;
// after that /setup-golaam and Settings › About › Run setup again open it (one
// door: the report /setup-golaam printed is its last step). Step 1 asks what the
// person HAS, never a brand: Free, I already pay for an AI, On this computer,
// More (every provider the engine knows, counted live).
//
// One road: nothing here connects anything itself. The key boxes are Settings'
// own key form, the sign-ins Settings' own sign-ins, More is Settings' Add a
// provider, About you is Memory's "remember", the checks are /api/setup
// (sections/connections.mjs, claude-plan.mjs and provider-picker.mjs hand them in
// through `kit`).
//
// FIRST_SETUP_ON is the safety switch (PROGRESS.md, 2026-12-13): false, and the
// page is as it was before (the welcome's card opens Settings, /setup-golaam prints).
// ─────────────────────────────────────────────────────────────────────────────

/** Said the moment a key is sent, on the page and in the Next terminal (saving restarts the engine: ~10 s). */
export const SAVING_KEY_WORDS = 'Saving the key… This can take half a minute the first time.';

export const FIRST_SETUP_ON = true;

const esc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** The free ways, Google first (C2, A): ids are golaam/keys/rows.mjs's rows. Groq is left out: too small for a turn. */
export const FREE_WAYS = [
  {
    id: 'gemini', name: 'Google Gemini', recommended: true, meta: 'Gemini<br>Flash Lite',
    desc: 'Use your Google account to make a free key. About two minutes, guided.',
    title: 'Your free Google key', who: 'Gemini', site: 'Google AI Studio',
    steps: ['Open Google AI Studio and sign in with your Google account.', 'Press <b>Create API key</b>. If it asks which project, take the one it offers.'],
  },
  {
    id: 'nvidia', name: 'NVIDIA', meta: 'Nemotron 3<br>Ultra',
    desc: 'A free key from NVIDIA’s developer site, for open models such as Nemotron.',
    title: 'Your free NVIDIA key', who: 'NVIDIA', site: 'NVIDIA’s developer site',
    steps: ['Open NVIDIA’s developer site and sign in, or make a free account.', 'Make a new API key there.'],
  },
  {
    id: 'openrouter', name: 'OpenRouter', meta: 'free models',
    desc: 'Free models with a free account; about 50 messages a day.',
    title: 'Your free OpenRouter key', who: 'OpenRouter', site: 'OpenRouter',
    steps: ['Open OpenRouter and sign in, or make a free account.', 'Make a new API key there.'],
  },
];

/** The plans and keys people already pay for: each is Settings' own sign-in (ids: routes/accounts.mjs, claude-plan.mjs). */
export const PAY_WAYS = [
  { id: 'chatgpt-plan', name: 'ChatGPT Plus or Pro', desc: 'Sign in with your ChatGPT account.', meta: 'sign in' },
  { id: 'claude', name: 'Claude Pro or Max', desc: 'Sign in with your Claude account.', meta: 'sign in' },
  { id: 'copilot', name: 'GitHub Copilot', desc: 'Sign in with GitHub.', meta: 'sign in' },
  { id: 'api-key', name: 'An API key you pay for', desc: 'OpenAI, Anthropic, Google, Mistral, DeepSeek and the rest: pick the provider, paste the key.', meta: 'opens the<br>full list' },
];

export const OLLAMA_PAGE = 'https://ollama.com/download';

/** Step 1's More card: the live count once the engine's list has come (never a number written in). */
export function moreTitle(count) {
  return Number.isFinite(count) && count > 0 ? `More: ${count} providers` : 'More: every provider';
}

/** Step 1's third card: what this computer has, in plain words (C3, A). */
export function localWords(local) {
  if (local?.connected) return `Ollama: ${local.detail}`;
  return 'Ollama is not running on this computer';
}

/** The lines typed in About you, one fact each, empty ones dropped. */
export function aboutLines(text) {
  return String(text ?? '').split(/\r?\n/).map(line => line.trim()).filter(Boolean);
}

// The rows step 3 shows first: what was just set up, then what is still to set up.
const FIRST_CHECKS = ['provider', 'selected', 'app'];
// Not named in the setup (ChatGPT Web's terms check is open), nor the bare key count; Show all has them.
const LATER_CHECKS = new Set(['chatgpt', 'chatgpt-tools', 'keys']);

/** Step 3's list: the first six of /api/setup's rows in that order, and how many more. */
export function readyChecks(checks, { shown = 6 } = {}) {
  const list = Array.isArray(checks) ? checks : [];
  const first = FIRST_CHECKS.map(id => list.find(c => c.id === id)).filter(Boolean);
  const todo = list.filter(c => !FIRST_CHECKS.includes(c.id) && !LATER_CHECKS.has(c.id) && c.status !== 'ok');
  const rest = list.filter(c => !first.includes(c) && !todo.includes(c));
  const ordered = [...first, ...todo, ...rest];
  return { rows: ordered.slice(0, shown), more: Math.max(0, ordered.length - shown), total: ordered.length };
}

// ---------- the screens, as HTML (pure: sections/first-setup.test.mjs) ----------

const orb = (size = 48) => `<div class="fs-orb" style="width:${size}px;height:${size}px" aria-hidden="true"></div>`;
const eyebrow = text => `<div class="fs-eyebrow">${text}</div>`;
const skip = () => '<button type="button" class="fs-skip link-btn" data-fs="skip">Skip for now</button>';
/** The foot of each step-1 screen: Skip while nothing can answer, Continue once something can. None in Settings. */
const stepOneFoot = (answerable, inSettings = false) => inSettings ? '' : `<div class="fs-foot"><span class="fs-foot-end">${answerable ? '<button type="button" class="btn primary" data-fs="to-about">Continue</button>' : skip()}</span></div>`;
const backTo = (where, label) => `<button type="button" class="fs-back link-btn" data-fs="go" data-to="${where}">‹ ${esc(label)}</button>`;

const ICONS = {
  free: '<path d="M12 3l2.2 5.3L20 9l-4.4 3.8L17 18.5 12 15.6 7 18.5l1.4-5.7L4 9l5.8-.7z"/>',
  pay: '<rect x="3" y="6" width="18" height="13" rx="2"/><path d="M3 10h18M7 15h4"/>',
  local: '<rect x="4" y="5" width="16" height="11" rx="1.5"/><path d="M2 19h20"/>',
  more: '<rect x="4" y="4" width="6" height="6" rx="1"/><rect x="14" y="4" width="6" height="6" rx="1"/><rect x="4" y="14" width="6" height="6" rx="1"/><rect x="14" y="14" width="6" height="6" rx="1"/>',
};
const icon = name => `<span class="fs-icon"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name]}</svg></span>`;

/** While the engine starts (a minute or two the first time; 104 s and 108 s measured 2026-12-16): the setup is already there, saying so. */
export function waitHtml() {
  return `<div class="fs-step fs-center">${orb(56)}
    <div class="fs-head fs-center">${eyebrow('STEP 1 OF 3')}<h1>Choose your AI</h1>
    <p>What do you have? Golaam works with any of them, and you can add more later in Settings.</p></div>
    <div class="fs-wait"><span class="fs-dots" aria-hidden="true"><i></i><i></i><i></i></span><b>Getting Golaam ready</b>
    <span>The first start can take a minute or two. Your choices appear here as soon as Golaam knows what is on this computer.</span></div>
  </div>`;
}

const card = ({ to, iconName, title, pill = '', desc, meta, hot = false }) => `<button type="button" class="fs-card${hot ? ' is-hot' : ''}" data-fs="go" data-to="${to}">
      ${icon(iconName)}<span class="fs-card-text"><span class="fs-card-title">${esc(title)}${pill ? `<span class="fs-pill">${pill}</span>` : ''}</span>
      <span class="fs-card-desc">${esc(desc)}</span><span class="fs-card-meta">${esc(meta)}</span></span><span class="fs-chev" aria-hidden="true">›</span></button>`;

/**
 * Step 1: four groups by what the person has (the user's note 2). `connected`: names that can answer now.
 * `inSettings` (board "Setup on one road", C1 A): the same cards at the top of Settings › Accounts & models,
 * without the welcome's orb, step and foot; its lists open there, and a link walks through the whole setup.
 */
export function groupsHtml({ local = null, catalogCount = null, connected = [], answerable = false, inSettings = false } = {}) {
  const now = connected.length
    ? `<p class="fs-now">Connected now: ${connected.map(name => `<span class="fs-on" aria-hidden="true">●</span> ${esc(name)}`).join(', ')}</p>`
    : '';
  const cards = `<div class="fs-cards">
      ${card({ to: 'free', iconName: 'free', title: 'Free', pill: 'RECOMMENDED', desc: 'Nothing to pay. A free key takes about two minutes.', meta: FREE_WAYS.map(w => w.name).join(' · '), hot: !inSettings })}
      ${card({ to: 'pay', iconName: 'pay', title: 'I already pay for an AI', desc: 'Use the plan or key you have. Nothing more to pay.', meta: 'ChatGPT · Claude · GitHub Copilot · an API key' })}
      ${card({ to: 'local', iconName: 'local', title: 'On this computer', desc: 'Private, and works offline. Uses Ollama, a free app.', meta: localWords(local) })}
      ${card({ to: 'more', iconName: 'more', title: moreTitle(catalogCount), desc: 'Every provider Golaam’s engine knows. Search the whole list.', meta: 'DeepSeek · Mistral · Amazon Bedrock · Azure' })}
    </div>`;
  if (inSettings) {
    return `<div class="fs-step fs-in-settings">${now}${cards}
    <p class="fs-settings-foot fs-dim">Each opens its own list here. <button type="button" class="link-btn" data-open-setup>Walk me through the whole setup again</button></p></div>`;
  }
  return `<div class="fs-step fs-center">${orb(48)}
    <div class="fs-head fs-center">${eyebrow('STEP 1 OF 3')}<h1>Choose your AI</h1>
    <p>What do you have? Golaam works with any of them, and you can add more later in Settings.</p></div>
    ${now}${cards}
    <div class="fs-foot fs-wide"><span class="fs-dim">Each opens its own list on the next screen.</span><span class="fs-foot-end">${answerable ? '<button type="button" class="btn primary" data-fs="to-about">Continue</button>' : skip()}</span></div>
  </div>`;
}

const head = (group, title, text, inSettings = false) => `<div class="fs-head">${backTo('groups', inSettings ? 'Connect an AI' : 'Choose your AI')}${eyebrow(inSettings ? group : `STEP 1 OF 3 · ${group}`)}<h1>${esc(title)}</h1><p>${esc(text)}</p></div>`;

const row = ({ to = '', act = 'go', id = '', name, pill = '', desc, meta = '', hot = false, on = false }) => `<div class="fs-row-wrap" data-row="${esc(id || to)}"><button type="button" class="fs-row${hot ? ' is-hot' : ''}" data-fs="${act}" data-to="${esc(to)}" data-id="${esc(id)}">
        <span class="fs-row-text"><span class="fs-row-title">${esc(name)}${pill ? `<span class="fs-pill">${pill}</span>` : ''}${on ? '<span class="fs-pill is-on">CONNECTED</span>' : ''}</span><span class="fs-row-desc">${esc(desc)}</span></span>
        ${meta ? `<span class="fs-row-meta">${meta}</span>` : ''}<span class="fs-chev" aria-hidden="true">›</span></button><div class="fs-slot"></div></div>`;

/** Step 1 › Free: Google first, the others under it at the same size (C2, A). */
export function freeHtml({ keys = [], answerable = false, inSettings = false } = {}) {
  // A refused key is saved but cannot answer: never CONNECTED (the rehearsal, 15 Dec: Gemini said so after "key refused").
  const on = id => keys.some(k => k.id === id && k.connected && !k.refused);
  return `<div class="fs-step">${head('FREE', 'Free', 'Pick one. Each gives Golaam a free key, saved and checked the same way as Settings › Accounts & models.', inSettings)}
    <div class="fs-rows">${FREE_WAYS.map(w => row({ to: 'key', id: w.id, name: w.name, pill: w.recommended ? 'RECOMMENDED' : '', desc: w.desc, meta: w.meta, hot: w.recommended, on: on(w.id) })).join('')}</div>
    ${stepOneFoot(answerable, inSettings)}</div>`;
}

/** Step 1 › Free › one key, guided: three steps, the last one Settings' own key box (its Save says Check). */
export function keyHtml(way, { check = null, keyPage = '', answerable = false, inSettings = false } = {}) {
  const link = keyPage ? `<a class="fs-link-btn" href="${esc(keyPage)}" target="_blank" rel="noopener noreferrer">Open ${esc(way.site)} ↗</a>` : '';
  const result = !check ? '' : check.pending
    // Measured 2026-12-13: up to ~35 s (Golaam's engine reloads its keys, then asks once), so it moves and says so.
    ? `<p class="fs-check fs-asking" role="status"><span class="fs-dots" aria-hidden="true"><i></i><i></i><i></i></span>Saved. Asking ${esc(way.who)} once, to see that it answers… This can take half a minute the first time.</p>`
    : check.ok
    ? `<p class="fs-check is-ok" role="status">✓ ${esc(way.who)} answered${Number.isFinite(check.ms) ? ` in ${(check.ms / 1000).toFixed(1)} s` : ''}. It works.</p>`
    : `<p class="fs-check is-bad" role="status">${esc(way.who)} did not answer: ${esc(check.words ?? 'the key was not taken')}. Copy the key again, the whole line, and press Check.</p>`;
  return `<div class="fs-step"><div class="fs-head">${backTo('free', 'Free')}${eyebrow(`${inSettings ? '' : 'STEP 1 OF 3 · '}FREE › ${esc(way.name.toUpperCase())}`)}<h1>${esc(way.title)}</h1>
    <p>A key is like a password that lets Golaam use ${esc(way.who)} for you. It stays on this computer, in Golaam’s own folder.</p></div>
    <ol class="fs-steps">
      <li><span class="fs-num">1</span><div><span>${way.steps[0]}</span>${link}</div></li>
      <li><span class="fs-num">2</span><div><span>${way.steps[1]}</span></div></li>
      <li><span class="fs-num">3</span><div><span>Copy the key and paste it here.</span><div class="fs-slot fs-key-slot"></div>${result}</div></li>
    </ol>
    ${stepOneFoot(answerable && check?.ok !== false, inSettings)}</div>`;
}

/** Step 1 › I already pay: Settings' own sign-ins, each opening under its row; an API key opens the full list. */
export function payHtml({ accounts = [], claude = false, answerable = false, inSettings = false } = {}) {
  const on = id => (id === 'claude' ? claude : accounts.some(a => a.id === id && a.connected));
  return `<div class="fs-step">${head('I ALREADY PAY', 'I already pay for an AI', 'Sign in with the plan you have, or paste a key you pay for. Nothing more to pay.', inSettings)}
    <div class="fs-rows">${PAY_WAYS.map(w => row({ act: w.id === 'api-key' ? 'more' : 'sign-in', id: w.id, name: w.name, desc: w.desc, meta: w.meta, on: on(w.id) })).join('')}</div>
    ${stepOneFoot(answerable, inSettings)}</div>`;
}

const gbOf = bytes => (bytes / 1e9).toFixed(bytes >= 1e10 ? 0 : 1);

/** A local model's row: its name, Best here on the one Golaam would start on, and how it runs here. */
function localModelRow(m, lit) {
  const badge = m.best ? '<span class="fs-best">Best here</span>' : '';
  const note = m.note ? `<span class="fs-model-note"><span class="lm-dot" data-fit="${esc(m.fit)}" aria-hidden="true"></span>${esc(m.note)}</span>` : '';
  return `<div class="fs-model${m.best ? ' is-best' : ''}"><span class="fs-model-words"><span class="fs-model-name">${esc(m.label ?? m.value)}${badge}</span>${note}</span><button type="button" class="btn${lit ? ' primary' : ''}" data-fs="use-local" data-model="${esc(m.value)}">Use it</button></div>`;
}

/** Ollama with no models yet: Golaam's pick for this computer, installing here, with another to take instead. */
function localPickHtml(picks, pull, place) {
  const [pick, other] = picks;
  if (!pick) return '';
  const going = pull?.id === pick.id && pull.status === 'downloading';
  const failed = pull?.id === pick.id && pull.status === 'failed';
  const left = going && pull.rate > 0 && pull.total ? ` · about ${Math.max(1, Math.round((pull.total - pull.completed) / pull.rate / 60))} min left` : '';
  const pct = going && pull.total ? Math.min(100, Math.round((pull.completed / pull.total) * 100)) : 0;
  const progress = going
    ? `<div class="lm-bar" role="progressbar" aria-valuenow="${pct}" aria-valuemin="0" aria-valuemax="100" aria-label="Downloading ${esc(pick.id)}"><span style="width:${pct}%"></span></div>
       <span class="fs-model-note">Downloading${pull.total ? ` · ${gbOf(pull.completed)} of ${gbOf(pull.total)} GB` : ''}${left}. You can Continue: Golaam switches to it when it's ready.</span>`
    : failed ? `<span class="fs-model-note fs-bad">Didn't finish: ${esc(pull.error)}</span>` : '';
  const button = going
    ? `<button type="button" class="btn" data-fs="cancel-local" data-model="${esc(pick.id)}">Cancel</button>`
    : `<button type="button" class="btn primary" data-fs="install-local" data-model="${esc(pick.id)}">Install · ${esc(pick.size)}</button>`;
  const smaller = other && other.bytes < pick.bytes ? 'Smaller and quicker' : 'Or';
  return `<span>Golaam's pick for ${place}:</span>
    <div class="fs-model fs-model-pick is-best"><div class="fs-model-top"><span class="fs-model-words"><span class="fs-model-name">${esc(pick.id)}</span><span class="fs-model-note"><span class="lm-dot" data-fit="${esc(pick.fit)}" aria-hidden="true"></span>${pick.fit === 'fits' ? `Fits ${place}` : 'Runs slowly here'} · ${esc(pick.size)} download</span></span>${button}</div>${progress}</div>
    ${other && !going ? `<span class="fs-model-note">${smaller}: ${esc(other.id)} · ${esc(other.size)} · <button type="button" class="link-btn" data-fs="install-local" data-model="${esc(other.id)}">Install instead</button></span>` : ''}`;
}

/**
 * The step's rows from the engine's Ollama list (in its order; each with its fit words, routes/lists.mjs) and
 * Models for this computer's (each installed one's speed here): "Fits this computer · okay speed".
 */
export function localRows(list, here) {
  const speeds = new Map((here?.installed ?? []).map(i => [i.id, i.speed]));
  return (list?.models ?? []).map(String).map(id => {
    const fit = list?.fits?.[id];
    const words = (fit?.words ?? '').replace(' · best here', '');
    const speed = speeds.get(id);
    return {
      value: id,
      label: id,
      fit: fit?.fit ?? '',
      note: fit?.fit === 'fits' && speed ? `${words} · ${speed === 'okay' ? 'okay speed' : speed}` : words,
      best: Boolean(fit?.words?.endsWith('best here')),
    };
  });
}

/**
 * Step 1 › On this computer (C3, A; board "models for this computer", Setup): this computer in a line,
 * Ollama's models with how each runs here, the best first and marked, Use it; with none yet, Golaam's pick
 * to install; a link to Models for this computer. No Ollama: plain words on what it needs.
 * `models`: [{value, label, fit, note, best}]; `picks`: [{id, size, bytes, fit}]; `pull`: the pick's download.
 */
export function localHtml({ local = null, models = [], answerable = false, looking = false, computer = '', mac = false, picks = [], pull = null, inSettings = false } = {}) {
  const place = mac ? 'this Mac' : 'this computer';
  const line = computer ? `<span class="fs-computer">${mac ? 'This Mac' : 'This computer'}: ${esc(computer)}</span>` : '';
  const all = `<button type="button" class="link-btn fs-all-models" data-fs="all-models">See every model for ${place} ›</button>`;
  const ordered = [...models.filter(m => m.best), ...models.filter(m => !m.best)];
  const here = looking
    ? '<div class="fs-panel" role="status"><span class="fs-dots" aria-hidden="true"><i></i><i></i><i></i></span><span>Looking for Ollama on this computer…</span></div>'
    : local?.connected && models.length
    ? `<div class="fs-panel"><span class="fs-panel-label is-on">OLLAMA IS HERE</span>${line || `<span>Ollama found, with ${models.length} model${models.length === 1 ? '' : 's'}:</span>`}
        ${ordered.map((m, i) => localModelRow(m, i === 0)).join('')}${all}</div>`
    : local?.connected
      ? `<div class="fs-panel"><span class="fs-panel-label is-on">OLLAMA IS HERE · NO MODELS YET</span>${line}${localPickHtml(picks, pull, place) || `<span>${esc(local.detail)}</span>`}${all}</div>`
      : `<div class="fs-panel"><span class="fs-panel-label">OLLAMA IS NOT RUNNING</span>
        <span>Ollama is not running on this computer, or has no models yet. It is free, but a download of a few GB, and on most laptops slower than the free online ways.</span>
        <a href="${OLLAMA_PAGE}" target="_blank" rel="noopener noreferrer">How to get Ollama ↗</a>
        <button type="button" class="link-btn fs-dim-link" data-fs="go" data-to="groups">‹ Choose another way</button></div>`;
  return `<div class="fs-step">${head('ON THIS COMPUTER', 'On this computer', 'Golaam can think on this computer, private and offline, with Ollama, a free app.', inSettings)}
    ${here}${stepOneFoot(answerable || pull?.status === 'downloading', inSettings)}</div>`;
}

/** Step 2: a few lines about the person, each saved as one fact in Memory › About you (only on Continue). */
export function aboutHtml() {
  return `<div class="fs-step fs-center">${orb(48)}
    <div class="fs-head fs-center">${eyebrow('STEP 2 OF 3')}<h1>Tell Golaam about you</h1>
    <p>So it helps like someone who knows you. A few lines is plenty, in any language. You can change it any time in Settings › Memory.</p></div>
    <label class="fs-about"><span>About you</span><textarea rows="5" data-fs-about placeholder="Your name, what you do, and how you like answers."></textarea></label>
    <p class="fs-check is-bad" data-fs-about-error role="status" hidden></p>
    <div class="fs-foot">${backTo('groups', 'Back')}<span class="fs-foot-end"><button type="button" class="btn ghost" data-fs="about-skip">Skip</button><button type="button" class="btn primary" data-fs="about-save">Continue</button></span></div>
  </div>`;
}

const mark = status => (status === 'ok' ? '<span class="fs-ok">✓</span>' : status === 'missing' ? '<span class="fs-bad">✗</span>' : '<span class="fs-dim">·</span>');

/** Step 3: what is set, what can come later, and this computer's checks (the /setup-golaam list). */
export function readyHtml({ ai = '', about = '', checks = [], all = false } = {}) {
  const { rows, more, total } = readyChecks(checks, { shown: all ? Infinity : 6 });
  const list = rows.length
    ? rows.map(c => `<div class="fs-check-row">${mark(c.status)}<b>${esc(c.label)}</b><span class="fs-check-detail">${esc(c.detail ?? '')}</span>${c.fix && c.status !== 'ok' ? `<span class="fs-check-fix">${esc(c.fix)}</span>` : ''}</div>`).join('')
    : '<div class="fs-check-row"><span class="fs-dim">Reading this computer…</span></div>';
  return `<div class="fs-step fs-center">
    <div class="fs-ready-head">${orb(60)}<div>${eyebrow('STEP 3 OF 3')}<h1>Golaam is ready</h1></div></div>
    <div class="fs-ready">
      <div class="fs-ready-side">
        <div class="fs-facts"><div><span>Your AI</span><span>${esc(ai || 'not connected yet')}</span></div><div><span>About you</span><span>${esc(about)}</span></div></div>
        <div class="fs-later"><span>Later, when you want them, in Settings:</span><span>Your phone (Telegram) · Your mail · Pictures, videos and voices</span></div>
        <button type="button" class="btn primary fs-start" data-fs="start">Start</button>
      </div>
      <div class="fs-checks"><div class="fs-checks-head"><b>This computer</b><span class="fs-eyebrow">THE /SETUP-GOLAAM CHECKS</span></div>${list}
        ${more ? `<div class="fs-check-row fs-dim">and ${more} more · <button type="button" class="link-btn" data-fs="all-checks">Show all ${total}</button></div>` : ''}</div>
    </div>
  </div>`;
}

// ---------- the window ----------

/**
 * @param {{
 *   $root: HTMLElement,
 *   kit: {
 *     keyForm(entry: object, opts: { onSaved(): void, onChecked(result: object|null): void }): HTMLElement,
 *     signIn(id: string, wrap: HTMLElement): boolean,
 *     showProviderPicker(opts: { toAccount(): void }): void,
 *   },
 *   canAnswer(): boolean,
 *   pickProvider(provider?: string, model?: string): void,   (no provider: keep the pick, or the first that can answer)
 *   selection(): { provider: string, model: string },
 *   providerLabel(): string,
 *   onClose(): void,
 *   fetchImpl?: typeof fetch,
 *   place?: 'window' | 'settings',
 * }} deps
 * `place` (board "Setup on one road", C1 A): 'window', the full-screen setup (the first start's welcome,
 * /setup-golaam); 'settings', the same screens at the top of Settings › Accounts & models: its four cards and
 * their lists, no About you or Ready, no Skip or Continue. One component, so both say and do the same.
 */
export function createFirstSetup({ $root, kit, canAnswer, pickProvider, providerLabel, selection = () => ({}), onClose = () => {}, fetchImpl = (...a) => fetch(...a), place = 'window' }) {
  const inSettings = place === 'settings';
  let screen = inSettings ? 'groups' : 'wait';
  let wayId = 'gemini';
  let lookingLocal = false;
  let data = null;            // GET /api/connections: { accounts, keys }
  let claude = false;
  let catalogCount = null;
  let check = null;           // the key box's check, for the way on screen
  let aboutSaved = 0;
  let aboutSkipped = false;
  let checks = [];
  let allChecks = false;
  let localModels = [];
  // Models for this computer's words for this step (routes/local-models.mjs): this computer, Golaam's picks.
  let localInfo = { computer: '', mac: false, picks: [] };
  // A pick installing from here (kit.local, the screen's own downloads): redrawn as it goes.
  kit.local?.onPulls?.(() => { if (screen === 'local') draw(); });
  let lastCheckMs = null;

  const getJson = path => fetchImpl(path).then(r => r.json()).catch(() => null);

  async function load() {
    const [conn, plan] = await Promise.all([getJson('/api/connections'), getJson('/api/claude-plan')]);
    if (conn?.accounts) data = conn;
    claude = Boolean(plan?.connected);
    // The engine's whole list can take half a minute the first time: the card says "every provider" until then.
    if (catalogCount == null) {
      void getJson('/api/connections/catalog').then(c => {
        if (Array.isArray(c?.providers)) { catalogCount = c.providers.length; if (screen === 'groups') draw(); }
      });
    }
  }

  const local = () => data?.accounts?.find(a => a.id === 'local') ?? null;
  const connectedNames = () => {
    if (!canAnswer()) return [];
    const names = (data?.accounts ?? []).filter(a => a.connected && a.id !== 'chatgpt').map(a => a.label);
    if (claude) names.unshift('Claude (your plan)');
    for (const k of data?.keys ?? []) if (k.group === 'Chat models' && k.connected && !k.refused) names.push(k.label);
    return names;
  };

  // In Settings the page is not the setup's own: the first drawing takes no focus, a step chosen there does.
  function draw({ focus = !inSettings } = {}) {
    const answerable = canAnswer();
    const way = FREE_WAYS.find(w => w.id === wayId) ?? FREE_WAYS[0];
    const html = {
      wait: () => waitHtml(),
      groups: () => groupsHtml({ local: local(), catalogCount, connected: connectedNames(), answerable, inSettings }),
      free: () => freeHtml({ keys: data?.keys ?? [], answerable, inSettings }),
      key: () => keyHtml(way, { check, keyPage: data?.keys?.find(k => k.id === way.id)?.keyPage ?? '', answerable, inSettings }),
      pay: () => payHtml({ accounts: data?.accounts ?? [], claude, answerable, inSettings }),
      local: () => localHtml({ local: local(), models: localModels, answerable, looking: lookingLocal, ...localInfo, pull: localInfo.picks.map(p => kit.local?.pull?.(p.id)).find(Boolean) ?? null, inSettings }),
      about: () => aboutHtml(),
      ready: () => readyHtml({ ai: aiWords(), about: aboutWords(), checks, all: allChecks }),
    }[screen]();
    $root.querySelector('.fs-body').innerHTML = html;
    // The box again only while there is something to paste: not while asking, not once it answered.
    if (screen === 'key' && !check?.pending && !check?.ok) mountKeyForm(way);
    $root.querySelector('.fs-body h1')?.setAttribute('tabindex', '-1');
    if (focus) $root.querySelector('.fs-body h1')?.focus({ preventScroll: true });
  }

  function aiWords() {
    const name = providerLabel();
    if (!name) return '';
    return lastCheckMs != null ? `${name} · answered in ${(lastCheckMs / 1000).toFixed(1)} s` : name;
  }
  const aboutWords = () => (aboutSaved ? `${aboutSaved} line${aboutSaved === 1 ? '' : 's'} saved` : aboutSkipped ? 'skipped: add it in Settings › Memory' : 'not set');

  function mountKeyForm(way) {
    const slot = $root.querySelector('.fs-key-slot');
    const entry = data?.keys?.find(k => k.id === way.id);
    if (!entry || !slot) return;
    const form = kit.keyForm(entry, {
      saveLabel: 'Check',
      // After a failed check: a new key, never "leave empty to keep it" (the rehearsal, 15 Dec).
      again: Boolean(check && !check.ok),
      onCancel: () => void go('free'),
      onSaved: () => { check = { pending: true }; draw(); },
      onChecked: result => {
        check = result ?? { ok: false, words: 'not checked' };
        if (check.ok) lastCheckMs = check.ms ?? null;
        draw();
      },
    });
    if (form) {
      form.classList.add('fs-key-form');
      // Saving takes ~10 s (the engine reloads its keys): the moving line from the moment Check is pressed, gone
      // again if Settings' own note says the save failed (then the form stays, as in Settings).
      form.addEventListener('submit', () => {
        if (!form.querySelector('input')?.value.trim() || slot.querySelector('.fs-asking')) return;
        const line = document.createElement('p');
        line.className = 'fs-check fs-asking';
        line.setAttribute('role', 'status');
        line.innerHTML = `<span class="fs-dots" aria-hidden="true"><i></i><i></i><i></i></span>${SAVING_KEY_WORDS}`;
        slot.append(line);
        const note = form.querySelector('.conn-note');
        if (note) new MutationObserver((_, watch) => {
          if (/^Saving/.test(note.textContent) || !note.textContent) return;
          line.remove();
          watch.disconnect();
        }).observe(note, { childList: true, characterData: true, subtree: true });
      }, true);
      slot.append(form);
      form.querySelector('input')?.focus();
    }
  }

  async function go(to) {
    check = to === 'key' ? null : check;
    screen = to;
    if (to === 'local') {
      // Read again each time (C3): someone who installed Ollama meanwhile sees it, no restart. That takes a few
      // seconds (measured 4.9 s on a fresh home), so the screen comes at once, saying so.
      lookingLocal = true;
      draw();
      await load();
      lookingLocal = false;
      const [list, here] = local()?.connected ? await Promise.all([getJson('/api/models?provider=ollama'), getJson('/api/local-models')]) : [null, null];
      localModels = localRows(list, here);
      localInfo = { computer: here?.computer?.line ?? '', mac: /macOS/.test(here?.computer?.chips?.[0] ?? ''), picks: (here?.picks ?? []).map(p => ({ id: p.id, size: p.size, bytes: p.bytes, fit: p.fit })) };
    }
    if (to === 'ready') {
      draw();
      // The pickers ride along, as Settings › About's do (rail.mjs): the model row names what will answer.
      const { provider = '', model = '' } = selection();
      const query = new URLSearchParams(Object.entries({ provider, model }).filter(([, v]) => v)).toString();
      checks = (await getJson(`/api/setup${query ? `?${query}` : ''}`))?.checks ?? [];
    }
    draw({ focus: true });
  }

  async function saveAbout() {
    const lines = aboutLines($root.querySelector('[data-fs-about]')?.value);
    const error = $root.querySelector('[data-fs-about-error]');
    for (const [i, text] of lines.entries()) {
      const res = await fetchImpl('/api/memory', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ op: 'remember', text, workspace: 'golaam' }),
      }).then(r => r.json()).catch(() => null);
      if (!res?.ok) {
        aboutSaved += i;
        if (error) { error.hidden = false; error.textContent = `Saved ${i} of ${lines.length} lines; the rest was not: ${res?.error ?? 'Golaam did not answer'}. Press Continue to try them again.`; }
        return;
      }
    }
    aboutSaved += lines.length;
    aboutSkipped = !lines.length;
    void go('ready');
  }

  $root.addEventListener('click', event => {
    const button = event.target.closest('[data-fs]');
    if (!button || !$root.contains(button)) return;
    const what = button.dataset.fs;
    if (what === 'go') {
      if (button.dataset.to === 'key') wayId = button.dataset.id;
      if (button.dataset.to === 'more') return kit.showProviderPicker({ toAccount: () => void go('pay') });
      void go(button.dataset.to);
    } else if (what === 'more') {
      kit.showProviderPicker({ toAccount: () => void go('pay') });
    } else if (what === 'sign-in') {
      // The sign-in decides (sign-in-panel.mjs): one waiting stays, one that stopped starts afresh.
      const wrap = button.closest('.fs-row-wrap')?.querySelector('.fs-slot');
      if (wrap) kit.signIn(button.dataset.id, wrap);
    } else if (what === 'install-local') {
      kit.local?.install?.(button.dataset.model, { useWhenReady: true });
      draw();
    } else if (what === 'cancel-local') {
      kit.local?.cancel?.(button.dataset.model);
    } else if (what === 'all-models') {
      if (!inSettings) close('models');
      kit.local?.openScreen?.();
    } else if (what === 'use-local') {
      pickProvider('ollama', button.dataset.model);
      void go(inSettings ? 'groups' : 'about');
    } else if (what === 'to-about') {
      pickProvider();
      void go('about');
    } else if (what === 'about-skip') {
      aboutSkipped = !aboutSaved;
      void go('ready');
    } else if (what === 'about-save') {
      void saveAbout();
    } else if (what === 'all-checks') {
      allChecks = true;
      draw();
    } else if (what === 'skip' || what === 'start') {
      close(what);
    }
  });
  $root.addEventListener('keydown', event => {
    if (!inSettings && event.key === 'Escape' && screen !== 'wait' && !$root.querySelector('.conn-signin')) close('skip');
  });

  let openedBy = null;
  /** `why`: 'first' (opened by itself while nothing can answer) or 'again' (/setup-golaam, Settings › About). */
  // `ready`: whether the provider list has come; a first open before it waits in "Getting Golaam ready".
  async function open(why = 'again', { ready = why === 'again', to = '' } = {}) {
    if (!$root.hidden) {
      // Asked for (/setup-golaam, a button) while a first open waits: it stays open, whatever the list says.
      if (why === 'again') openedBy = 'again';
      if (screen === 'wait' && ready && data) { screen = 'groups'; draw(); }
      if (to) await go(to);
      return;
    }
    openedBy = why;
    $root.hidden = false;
    document.body.classList.add('fs-open');
    screen = 'wait';
    draw();
    await load();
    if (!$root.hidden && screen === 'wait' && ready) { screen = 'groups'; draw(); }
    // Straight to one step (the Connections card's "Set up Golaam on this computer": 'local').
    if (to && !$root.hidden) await go(to);
  }

  function close(how = 'start') {
    if ($root.hidden) return;
    $root.hidden = true;
    document.body.classList.remove('fs-open');
    onClose({ how, openedBy });
  }

  // Never redraw under a sign-in, or a key being typed: it would vanish.
  const busy = () => Boolean($root.querySelector('.conn-signin, .conn-form input:not(:placeholder-shown)'));

  /** Settings › Accounts & models opened: its cards, read afresh (a step left open there starts again from them). */
  async function show() {
    if (!inSettings || busy()) return;
    if (screen !== 'groups') { screen = 'groups'; check = null; }
    draw();
    await load();
    if (screen === 'groups' && !busy()) draw();
  }

  /** The provider list came (models.mjs onAnswerable): redraw what depends on it; a first open that can answer after all closes. */
  function answerableChanged(yes) {
    if (inSettings) {
      if (!$root.offsetParent || busy() || !['groups', 'free', 'pay'].includes(screen)) return;
      return void load().then(() => { if (!busy()) draw(); });
    }
    if ($root.hidden) return;
    if (yes && openedBy === 'first' && screen === 'wait') return close('answerable');
    if (screen === 'about' || screen === 'ready') return;
    if (busy()) return;
    void load().then(() => { if (screen === 'wait') screen = 'groups'; draw(); });
  }

  return { open, close, show, answerableChanged, isOpen: () => !inSettings && !$root.hidden };
}
