// ─────────────────────────────────────────────────────────────────────────────
// Golaam-Web's Settings, and the status bar that opens it
// ─────────────────────────────────────────────────────────────────────────────
// Moved out of chat.js (One Road, step 4). Settings is one page of tabs under
// four headings (Connect, What Golaam uses, How Golaam works, This computer),
// and the last one chosen is remembered. The status bar along the bottom holds
// the usage meters, the connections count with its card, and Settings' gear.
//
// It is handed the mode picker and its storage key (Settings → Permissions is
// the same setting), the rail's showSection and drawSetup, the usage strip's
// two calls, and Connections' and Play's refresh. It gets back refreshSettings,
// syncDefaultModeSetting and toggleConnPop.
// SETTINGS_TABS, which is only data, is exported for settings.test.mjs.
// ─────────────────────────────────────────────────────────────────────────────

// Settings' tabs, in order. index.html has a button and a panel for each.
export const SETTINGS_TABS = ['accounts', 'phone', 'mail', 'plugins', 'keys', 'addons', 'pictures', 'videos', 'voices', 'browser', 'memory', 'background', 'permissions', 'look', 'usage', 'storage', 'about'];

// Settings' pages without a tab of their own, and the tab they belong to (lit while one is open). Models for
// this computer (board "models for this computer"; sections/local-models.mjs) is under Accounts & models.
export const SUB_PANELS = { 'local-models': 'accounts' };

/** The tab a name opens: one Settings had before it was grouped opens where its first part went. */
export function settingsTabFor(name) {
  if (name === 'connections') return 'accounts';
  return SETTINGS_TABS.includes(name) || name in SUB_PANELS ? name : 'accounts';
}

/** Settings, and the status bar along the bottom. */
export function createSettings({ $modeSelect, MODE_KEY, showSection, drawSetup, drawSettingsUsage, drawStorage, drawMemory, drawBackground, drawMail, drawBrowserSettings, drawTelegram, drawLocalModels, drawAccounts, toggleUsagePanel, refreshConnections, refreshPlay }) {
  /* ---------- settings ----------
     One page for what configures Golaam rather than being one of its features:
     connections, the picture engine, the permission mode, usage, and this
     machine's setup. Opened from the status bar: its gear, and the connections
     card's "All connections and settings". */
  const SETTINGS_TAB_KEY = 'golaam:settingsTab';

  function selectSettingsTab(name) {
    const tab = settingsTabFor(name);
    const lit = SUB_PANELS[tab] ?? tab;
    for (const button of document.querySelectorAll('.settings-tab')) {
      const on = button.dataset.tab === lit;
      button.classList.toggle('is-active', on);
      button.setAttribute('aria-selected', String(on));
    }
    for (const panel of document.querySelectorAll('.settings-panel')) {
      panel.hidden = panel.dataset.tab !== tab;
    }
    revealTab();
    try { localStorage.setItem(SETTINGS_TAB_KEY, tab); } catch { /* private window */ }
    // Accounts & models opens with the setup's own cards (board "Setup on one road", C1 A), read afresh.
    if (tab === 'accounts') drawAccounts?.();
    if (tab === 'local-models') { drawLocalModels?.(); document.querySelector('.settings-panels')?.scrollTo?.(0, 0); }
    if (tab === 'usage') drawSettingsUsage();
    if (tab === 'storage') drawStorage?.();
    if (tab === 'memory') drawMemory?.();
    if (tab === 'background') drawBackground?.();
    if (tab === 'mail') drawMail?.();
    if (tab === 'browser') drawBrowserSettings?.();
    if (tab === 'phone') drawTelegram?.();
    if (tab === 'about') drawSetup(document.getElementById('settings-setup'), null);
  }

  /** On a small screen the tabs are one row you swipe (canvas "Golaam-Web, one
   *  look", board 8A): the chosen one is brought into sight within the row, a
   *  frame later so Settings is drawn. Not scrollIntoView, which would move the
   *  page too. On a wide screen the row does not scroll and this does nothing. */
  function revealTab() {
    requestAnimationFrame(() => {
      const row = document.querySelector('.settings-tabs');
      const on = row?.querySelector('.settings-tab.is-active');
      if (!row || !on || row.scrollWidth <= row.clientWidth) return;
      const r = row.getBoundingClientRect(), t = on.getBoundingClientRect();
      row.scrollLeft += t.left - r.left - (row.clientWidth - t.width) / 2;
    });
  }

  function refreshSettings() {
    let tab = 'accounts';
    try { tab = localStorage.getItem(SETTINGS_TAB_KEY) || tab; } catch { /* private window */ }
    selectSettingsTab(tab);
    refreshConnections();
    refreshPlay();   // the add-on list
    syncDefaultModeSetting();
  }

  function openSettings(tab) {
    showSection('settings');
    if (tab) selectSettingsTab(tab);
  }

  document.querySelector('.settings-tabs')?.addEventListener('click', event => {
    const button = event.target.closest('.settings-tab');
    if (button) selectSettingsTab(button.dataset.tab);
  });
  // "Change in Settings" links, such as Studio's line about pictures.
  document.addEventListener('click', event => {
    const link = event.target.closest('[data-open-settings]');
    if (link) openSettings(link.dataset.openSettings);
  });

  // Permissions: the header's Mode picker and this are one setting, so a chat's
  // mode and the one new chats start in can never disagree.
  const $settingsMode = document.getElementById('settings-default-mode');
  function syncDefaultModeSetting() {
    if ($settingsMode) $settingsMode.value = $modeSelect.value;
  }
  $settingsMode?.addEventListener('change', () => {
    $modeSelect.value = $settingsMode.value;
    localStorage.setItem(MODE_KEY, $settingsMode.value);
  });

  // Look: the theme (look.js shows it; Golaam's home keeps it, routes/look.mjs, so the page in a
  // browser and the app agree). This browser's copy painted the first frame; Golaam's home has the say.
  const look = window.golaamLook;
  const $theme = document.getElementById('settings-theme');
  if (look && $theme) {
    $theme.value = look.saved();
    const show = theme => { $theme.value = look.apply(theme); look.remember($theme.value); };
    fetch('/api/look').then(r => r.json()).then(r => { if (r?.ok && r.theme !== look.saved()) show(r.theme); }).catch(() => {});
    $theme.addEventListener('change', async () => {
      show($theme.value);
      try {
        const r = await fetch('/api/look', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ theme: $theme.value }) }).then(res => res.json());
        if (!r?.ok) throw new Error(r?.error || 'not kept');
      } catch { /* shown on this screen; Golaam's home did not keep it */ }
    });
    // "Same as this computer": the computer switching light or dark is followed at once (its bar colour too).
    window.matchMedia?.('(prefers-color-scheme: light)').addEventListener?.('change', () => { if (look.saved() === 'system') look.apply('system'); });
  }

  /* ---------- status bar ----------
     One thin line along the bottom edge: how much of the plan is used, and what
     is connected. Not who is answering — the top bar already says that, and a
     screen that says it twice wastes the line. The meters open the usage card;
     the count opens a short list of connections; the gear opens Settings. */
  const $statusConnections = document.getElementById('status-connections');
  const $connPop = document.getElementById('conn-pop');
  // Always shown now, so the layout always keeps room for it.
  document.body.classList.add('has-usage-strip');


  function toggleConnPop(force) {
    if (!$connPop) return;
    const open = force ?? $connPop.hidden;
    if (open === !$connPop.hidden) return;
    if (open) toggleUsagePanel(false);   // one card open at a time
    $connPop.hidden = !open;
    $statusConnections?.setAttribute('aria-expanded', String(open));
    if (open) refreshConnections();
  }

  $statusConnections?.addEventListener('click', event => {
    event.stopPropagation();
    toggleConnPop();
  });
  document.getElementById('status-settings')?.addEventListener('click', () => {
    toggleConnPop(false);
    openSettings();
  });
  document.getElementById('conn-pop-open')?.addEventListener('click', () => {
    toggleConnPop(false);
    openSettings();
  });
  // A row of the card, or what needs you: straight to its page.
  $connPop?.addEventListener('click', event => {
    const go = event.target.closest('[data-conn-tab]');
    if (!go) return;
    toggleConnPop(false);
    openSettings(go.dataset.connTab);
  });
  document.addEventListener('click', event => {
    if ($connPop && !$connPop.hidden && !$connPop.contains(event.target)) toggleConnPop(false);
  });
  document.addEventListener('keydown', event => {
    // The key is used: the chat's Esc then stops no answer (break-it H1).
    if (event.key === 'Escape' && $connPop && !$connPop.hidden) { event.preventDefault(); toggleConnPop(false); }
  });

  return { refreshSettings, syncDefaultModeSetting, toggleConnPop, openSettings };
}
