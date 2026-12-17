// ─────────────────────────────────────────────────────────────────────────────
// Settings → Browser (boards 19 and 22)
// ─────────────────────────────────────────────────────────────────────────────
// Golaam's own browser: which one it is and whether it runs (Show it opens the
// live panel beside the chat; in its own window, Open it brings the window),
// how it shows (inside Golaam or in its own window), the sites you signed in to yourself (Sign out of any), the rules it
// keeps, and one button that forgets every sign-in and site data. ChatGPT
// Web's browser is a profile of its own and is untouched by any of this.
// Read and changed through /api/browser (routes/browser.mjs).
// ─────────────────────────────────────────────────────────────────────────────

import { escapeHtml } from '../chat-format.mjs';

/** ChatGPT Web's sign-in, as golaamBrowser.ts names it (board 24). */
export const CHATGPT_SITE = 'chatgpt.com';

const svg = (d, s = 14) => `<svg viewBox="0 0 24 24" width="${s}" height="${s}" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
const GLOBE = svg('<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/>', 16);
const HAND = svg('<path d="M18 11V6a2 2 0 0 0-4 0v5M14 10V4a2 2 0 0 0-4 0v6M10 10.5V6a2 2 0 0 0-4 0v8"/><path d="M18 8a2 2 0 1 1 4 0v6a8 8 0 0 1-8 8h-2c-2.8 0-4.5-.9-6-2.4l-3.6-3.6a2 2 0 0 1 2.8-2.8L7 15"/>', 13);
const CHECK = svg('<path d="M20 6L9 17l-5-5"/>', 14);
const GLOBE_SMALL =svg('<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/>', 13);
const LOCK = svg('<rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>', 13);

/** "today", "yesterday", "3 days ago", else the date, as board 19 writes when a site was signed in to. */
export function signedInWhen(at, now = Date.now()) {
  const day = d => new Date(d).setHours(0, 0, 0, 0);
  const days = Math.round((day(now) - day(at)) / 86_400_000);
  if (days <= 0) return 'today';
  if (days === 1) return 'yesterday';
  if (days < 7) return `${days} days ago`;
  return new Date(at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

/** What the status row says under the browser's name. */
export function browserState(info) {
  if (!info.running) return 'Not running · starts when Golaam browses';
  if (info.mode === 'inside') {
    if (info.inControl) return 'Inside Golaam · you’re in control';
    return `Running inside Golaam · no window · closes when neither Golaam nor ChatGPT Web has used it for ${info.idleMinutes} minutes`;
  }
  if (info.inControl) return 'On your screen · you’re in control';
  return `Running, off-screen · closes after ${info.idleMinutes} idle minutes`;
}

/** One choice of how it shows (board 22). */
const modeChoice = (mode, on, title, sub) => `<button type="button" class="browser-mode${on ? ' is-on' : ''}" role="radio" aria-checked="${on}" data-browser-mode="${mode}"><span class="browser-mode-mark"></span><span><span class="browser-mode-title">${title}</span><span class="browser-mode-sub">${sub}</span></span></button>`;

/** One choice of extensions and account (board 19), drawn as the choices of how it shows. */
const cleanChoice = (clean, on, title, sub) => `<button type="button" class="browser-mode${on ? ' is-on' : ''}" role="radio" aria-checked="${on}" data-browser-clean="${clean ? 'on' : 'off'}"><span class="browser-mode-mark"></span><span><span class="browser-mode-title">${title}</span><span class="browser-mode-sub">${sub}</span></span></button>`;

/**
 * Board 19's "Now:" line: what the browser really has, from its profile and
 * how it was started, and when a change takes effect.
 */
export function cleanNow(info) {
  const now = info.now ?? { startedClean: false, signedIn: false, extensions: 0 };
  const account = now.signedIn ? 'signed in to a browser account' : 'not signed in to any browser account';
  const quiet = info.running ? now.startedClean : info.clean;
  const extensions = quiet ? 'no extensions' : `${now.extensions} extension${now.extensions === 1 ? '' : 's'}${info.running ? ' on' : ''}`;
  let line = `Now: ${account} · ${extensions}`;
  if (info.running && info.clean !== now.startedClean) line += info.clean ? ' · clean from its next start' : ' · your browser’s own from its next start';
  else if (info.clean && now.signedIn) line += ' · its next start is on a fresh profile, your sign-ins carried';
  return line;
}

/**
 * @param {{ $root: HTMLElement, addError?: (m: string) => void, showBrowser?: () => void, onMode?: (mode: string) => void }} deps
 *   showBrowser: the live panel beside the chat; onMode: the chat's cards follow a change.
 */
/** The page's intro, when it must say something else than its own words: in the Golaam app, the browser is the app's (decision 0002). */
export function browserIntro(info) {
  if (!info?.app) return null;
  return 'Golaam’s own browser, for reading pages and doing things on sites. It is the Golaam app’s own browser, apart from your everyday one. ChatGPT Web answers through it too.';
}

/**
 * Board "App browser panel" 5, in the app: the sites whose sign-ins did not come over from the browser
 * before it (carried at its first start), to sign in to again; the one being signed in to says so.
 */
export function signInAgainHtml(sites = [], signing = '') {
  if (!sites.length) return '';
  const rows = sites.map(site =>
    `<div class="browser-site"><span class="browser-site-name"><span class="browser-site-host">${escapeHtml(site)}</span>${site === CHATGPT_SITE ? '<span class="browser-site-also"> · ChatGPT Web answers through it</span>' : ''}</span>` +
    (site === signing
      ? '<span class="browser-signing"><span class="conn-signing-dot"></span>Signing in, on the right</span>'
      : `<button type="button" class="browser-ghost" data-sign-in-again="${escapeHtml(site)}">Sign in</button>`) +
    '</div>').join('');
  return `<div class="browser-settings-head">Sign in again</div>` +
    `<div class="browser-sites"><div class="browser-sites-note">Golaam’s browser now lives in the app. Your sign-ins came over from the browser Golaam used before; these did not. Sign in to them once here.</div>${rows}</div>`;
}

/**
 * `signIn`: the browser panel's sign-in beside this page (board 23; open, end, isOpen).
 * `signInAccount(id)`: an account's own sign-in in Connections (ChatGPT's, which reads its models too).
 */
export function createBrowserSettings({ $root, addError, showBrowser, onMode, signIn, signInAccount }) {
  let busy = false;
  /** The site being signed in to again (board 5), and what was last drawn. */
  let signing = '';
  let last = null;

  async function call(path, init) {
    const res = await fetch(path, init).then(r => r.json());
    if (!res.ok) throw new Error(res.error || 'Golaam’s browser did not answer.');
    return res;
  }

  function render(info) {
    last = info;
    if (signing && !(info.signInAgain ?? []).includes(signing)) signing = '';
    const intro = browserIntro(info);
    const $intro = $root.closest('.settings-panel')?.querySelector('.section-note');
    if (intro && $intro) $intro.textContent = intro;
    const name = info.name ? `${info.name}${info.version ? ` ${info.version}` : ''}` : 'No browser found';
    const sites = info.signIns.length
      ? info.signIns.map(s => `<div class="browser-site"><span class="browser-site-lock">${LOCK}</span><span class="browser-site-name"><span class="browser-site-host">${escapeHtml(s.site)}</span>${s.site === CHATGPT_SITE ? '<span class="browser-site-tag">ChatGPT Web answers through this</span>' : ''}</span><span class="browser-site-when">${escapeHtml(signedInWhen(s.at))}</span><button type="button" class="browser-ghost" data-sign-out="${escapeHtml(s.site)}">Sign out</button></div>`).join('')
      : '<div class="browser-site is-empty">None yet. When a site needs you, Golaam opens it in its browser for you to sign in, once.</div>';
    // "Always on this site", shown and undoable (board 11A). Saved from the chat's
    // ask card; before this it was kept but shown nowhere.
    const always = info.alwaysSites ?? [];
    const alwaysRows = always.length
      ? `<div class="browser-sites-note">You said “Always on this site” for these. Here, and on their subdomains, it acts without asking in a chat. Everywhere else it asks.</div>` +
        always.map(site => `<div class="browser-site"><span class="browser-site-lock is-always">${CHECK}</span><span class="browser-site-name"><span class="browser-site-host">${escapeHtml(site)}</span></span><span class="browser-site-when">and its subdomains</span><button type="button" class="browser-ghost" data-ask-again="${escapeHtml(site)}">Ask again</button></div>`).join('')
      : '<div class="browser-site is-empty">Nowhere. It asks before clicking or typing on any site.</div>';
    $root.innerHTML =
      signInAgainHtml(info.app ? info.signInAgain ?? [] : [], signing) +
      `<div class="browser-status"><span class="browser-card-icon">${GLOBE}</span><div class="browser-status-text"><div class="browser-status-name">${escapeHtml(name)}</div><div class="browser-status-state">${escapeHtml(info.name ? browserState(info) : 'Install Microsoft Edge, Google Chrome or Brave.')}</div></div>${info.name ? (info.mode === 'inside' ? `<button type="button" class="browser-ghost" data-browser-reveal>${GLOBE_SMALL} Show it</button>` : `<button type="button" class="browser-ghost" data-browser-open>${HAND} Open it</button>`) : ''}</div>` +
      `<div class="browser-settings-head">How it shows</div>` +
      `<div class="browser-modes" role="radiogroup" aria-label="How it shows">${modeChoice('inside', info.mode === 'inside', 'Inside Golaam', 'Beside the chat, live. No window, nothing in the taskbar. Take control right there.')}${modeChoice('window', info.mode === 'window', 'In its own window', 'The way it was: a separate Edge window. For a site that refuses the inside view.')}</div>` +
      // Board 19: a clean browser, or the user's browser's own extensions and account.
      `<div class="browser-settings-head">Extensions and your account</div>` +
      `<div class="browser-modes" role="radiogroup" aria-label="Extensions and your account">` +
        cleanChoice(true, info.clean !== false, 'A clean browser <span class="browser-site-tag">recommended</span>', 'No extensions, not signed in to any browser account, nothing synced in or out. Its own profile, like the rest of Golaam: no welcome pages, lighter to run.') +
        cleanChoice(false, info.clean === false, 'Use my browser’s extensions and account', 'Signed in and synced like your everyday browser: your extensions run in it, and what it saves can sync to your account.') +
      `</div>` +
      `<div class="browser-now">${escapeHtml(cleanNow(info))}</div>` +
      `<div class="browser-forget-note">Changing it restarts Golaam’s browser once, when nothing is using it. A browser that was signed in starts on a fresh profile of its own: the sites you signed in to come with it, ChatGPT included, and the old profile is kept as a backup.</div>` +
      `<div class="browser-settings-head">Signed in on</div>` +
      `<div class="browser-sites"><div class="browser-sites-note">You signed in to these yourself, in Golaam’s browser. Golaam can use them; it never sees the passwords.</div>${sites}</div>` +
      `<div class="browser-settings-head">Clicks and types without asking on</div>` +
      `<div class="browser-sites">${alwaysRows}</div>` +
      `<div class="browser-settings-head">What it may do</div>` +
      `<div class="browser-rules">` +
      `<div class="browser-rule"><span>Read pages</span><span>Always.</span></div>` +
      `<div class="browser-rule"><span>Click and type</span><span>In a chat, as your mode says${always.length ? ' (without asking on the sites above)' : ''}. In the background and from the phone, it always asks, with a picture.</span></div>` +
      `<div class="browser-rule"><span>Never</span><span>Your home network, this computer, or Golaam itself. Passwords: you type them.</span></div>` +
      `<div class="browser-rule"><span>Downloads</span><span class="browser-rule-path">${escapeHtml(info.downloadsShort ?? info.downloads)}</span></div>` +
      `</div>` +
      `<div><button type="button" class="browser-danger" data-browser-forget>Forget every sign-in and site data</button><div class="browser-forget-note">ChatGPT Web is signed out too; sign in again from Accounts &amp; models.</div></div>`;
  }

  async function draw() {
    try {
      render(await call('/api/browser/info'));
    } catch (error) {
      $root.innerHTML = `<p class="section-note">${escapeHtml(error.message)}</p>`;
    }
  }

  /**
   * Sign in again (board 5): the site's page beside this one, handed to you; Done notes it and it leaves
   * the list. ChatGPT's goes its own way in Connections, which also reads which models the account has.
   */
  async function signInAgain(site) {
    signing = site;
    if (last) render(last);
    const done = () => { signing = ''; void draw(); };
    if (site === CHATGPT_SITE) {
      if (!signInAccount?.('chatgpt')) { done(); addError?.('ChatGPT’s sign-in is in Settings › Accounts & models.'); return; }
      // It ends by itself once ChatGPT answers signed in; the list follows.
      const follow = setInterval(() => { if (!signIn?.isOpen()) { clearInterval(follow); done(); } }, 3000);
      return;
    }
    const step = s => call(`/api/browser/sign-in?site=${encodeURIComponent(site)}&step=${s}`, { method: 'POST' });
    try {
      await step('open');
    } catch (error) {
      done();
      addError?.(`Golaam’s browser: ${error.message}`);
      return;
    }
    signIn?.open({
      site,
      // Done is at once (measured: noting it and closing its tab took 16 s to show): the panel goes and the
      // site leaves the card now; Golaam notes it behind, and the list is read again after.
      onDone: async () => {
        signIn.end();
        signing = '';
        if (last) render({ ...last, signInAgain: (last.signInAgain ?? []).filter(s => s !== site) });
        await step('done').catch(() => {});
        void draw();
      },
      onCancel: async () => { await step('cancel').catch(() => {}); done(); },
    });
  }

  $root.addEventListener('click', async e => {
    const hit = sel => e.target.closest(sel);
    if (busy) return;
    if (hit('[data-browser-reveal]')) { showBrowser?.(); return; }
    const again = hit('[data-sign-in-again]')?.dataset.signInAgain;
    if (again) { if (!signing) void signInAgain(again); return; }
    const open = hit('[data-browser-open]');
    const out = hit('[data-sign-out]');
    const forget = hit('[data-browser-forget]');
    const mode = hit('[data-browser-mode]:not(.is-on)')?.dataset.browserMode;
    const clean = hit('[data-browser-clean]:not(.is-on)')?.dataset.browserClean;
    const askAgain = hit('[data-ask-again]')?.dataset.askAgain;
    if (!open && !out && !forget && !mode && !clean && !askAgain) return;
    if (forget && !confirm('Forget every sign-in and site data in Golaam’s browser? You will sign in to those sites again when Golaam needs them. ChatGPT Web is signed out too.')) return;
    busy = true;
    try {
      if (open) await call('/api/browser/control?take=1', { method: 'POST' });
      else if (mode) {
        await call(`/api/browser/mode?to=${mode}`, { method: 'POST' });
        onMode?.(mode);
      } else if (clean) await call(`/api/browser/clean?to=${clean}`, { method: 'POST' });
      else if (askAgain) await call(`/api/browser/sites/ask-again?host=${encodeURIComponent(askAgain)}`, { method: 'POST' });
      else if (out) await call(`/api/browser/sign-out?site=${encodeURIComponent(out.dataset.signOut)}`, { method: 'POST' });
      else await call('/api/browser/forget', { method: 'POST' });
    } catch (error) {
      addError?.(`Golaam’s browser: ${error.message}`);
    } finally {
      busy = false;
      void draw();
    }
  });

  return { draw };
}
