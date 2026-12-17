// ─────────────────────────────────────────────────────────────────────────────
// Golaam-Web's rail and sections: which one is showing, and what each shows
// ─────────────────────────────────────────────────────────────────────────────
// Moved out of chat.js (One Road, step 4). A section is data: an entry in
// SECTION_DEFS plus a <section> in index.html. Opening one fills in its command
// chips, the setup rows that would stop it working, and its note, then asks
// Studio, Reach, Play or Settings to refresh.
//
// It is handed the message column, the composer and autoresize (a chip puts
// its command in the box), and the four sections' refresh calls. It gets back
// showSection, drawSetup (Settings → About draws every row), a getter for the
// section showing, and forgetSetupChecks (a changed key can change the rows).
// SECTION_DEFS, which is only data, is exported for rail.test.mjs.
// ─────────────────────────────────────────────────────────────────────────────

// Which setup checks each sector depends on. detectSetupState() reports the
// whole machine; a section header should show only the rows that would stop
// THAT sector working, or every section looks identical.
export const SECTION_DEFS = {
  chat: null,                       // the transcript itself, no panel

  // golaam-next: named helpers, each with its own chat (sections/bots.mjs; Hermes' Bot Mode).
  bots: { setupIds: [], commands: [] },

  studio: {
    setupIds: ['pictures', 'studio', 'studio-video'],
    commands: [
      ['/studio-setup', 'Install the tools, build your shop profile'],
      ['/studio', 'Photos to post-ready images, end to end'],
      ['/studio-video', 'Your product photos become a short'],
      ['/studio-short', 'A topic becomes a reel'],
      ['/studio-clean', 'Remove backgrounds'],
      ['/studio-compose', 'Put the real product in a scene'],
      ['/studio-generate', 'Generate a whole image from a description'],
      ['/studio-inspect', 'Check images against the checklist'],
      ['/studio-caption', 'Captions, descriptions, hashtags'],
      ['/studio-size', 'Resize for each platform'],
      ['/studio-outcome', 'Record what actually performed'],
    ],
  },

  jobs: {
    setupIds: ['python', 'jobsearch'],
    commands: [
      ['/setup', 'Build your candidate profile'],
      ['/scrape', 'Find new postings that match you'],
      ['/rank', 'Triage what was found into a shortlist'],
      ['/apply', 'Draft, review and finish an application'],
      ['/interview', 'Prepare for one you were called to'],
      ['/upskill', 'What to learn, from the gaps in real postings'],
      ['/outcome', 'Record how an application went'],
      ['/expand', 'Pull competencies out of your documents'],
      ['/html-report', 'A dashboard of everything tracked'],
      ['/add-portal', 'Teach it a job board for your market'],
      ['/add-template', 'Register your own CV or letter template'],
      ['/gmail-sync', 'Update statuses from your inbox'],
      ['/notion-sync', 'Push the shortlist to Notion'],
      ['/reset', 'Clear the profile and start again'],
    ],
  },

  reach: {
    setupIds: ['reach'],
    commands: [
      ['/reach', 'Read anything on the internet, through whatever route works'],
      ['/reach-doctor', 'What can be reached right now, and through what'],
    ],
    // golaam-next: /research works from the page (chat.js turns it into a job,
    // routes/research.mjs), so the old "terminal only" caveat is gone.
    note:
      'Type /research and a topic: it runs in the background, even if you close '
      + 'this tab, and its report shows here.',
  },

  play: { setupIds: [], commands: [] },

  // Not a feature, so not on the rail: the status bar's gear opens it.
  settings: { setupIds: [], commands: [] },
  // Opened from the Activity pill's card, not the rail: it is where the pill leads.
  activity: { setupIds: [], commands: [] },
};

/** The rail, and what each section shows. */
export function createRail({ $messages, $input, autoresize, refreshRenders, refreshResearch, refreshPlay, refreshSettings, refreshActivity, refreshBots, refreshJobs, currentSelection }) {
  // ---------- the rail, and sections ----------
  //
  // One button per sector, and a section that REPLACES the transcript rather
  // than covering it — so the composer never moves and you can still type while
  // looking at your work. Chat is a destination like any other, so returning is
  // one click rather than a close button hunted for in a corner.
  //
  // Odysseus does the same thing with a 1,550-line modalManager that also
  // handles minimise-to-dock, rail resizing and a registry of 17 overlays. The
  // idea transfers; that implementation would be a third of this whole file.
  // What is left is the part that matters: ONE registry, so a section's button,
  // panel and content live together and cannot drift apart.
  //
  // A section is DATA. Adding one is an entry in SECTION_DEFS plus a <section>
  // in index.html — no new rendering code, which is the whole reason the second,
  // third and fourth cost almost nothing after the first.

  const $rail = document.getElementById('rail');

  let activeSection = 'chat';
  // Who wants to know the section changed (chat.js: Off the record's switch belongs to Chat).
  const watchers = [];

  function showSection(name) {
    if (!(name in SECTION_DEFS)) return;
    activeSection = name;

    for (const key of Object.keys(SECTION_DEFS)) {
      const panel = document.getElementById(`section-${key}`);
      if (!panel) continue;
      const showing = key === name;
      panel.hidden = !showing;
      if (showing) {
        // Restart the entrance on every open. Removing the class and forcing a
        // reflow before re-adding it is what makes the animation replay — a
        // class that is already present does not re-trigger.
        panel.classList.remove('is-entering');
        void panel.offsetWidth;
        panel.classList.add('is-entering');
        // Drop the class once the longest stagger (540ms delay + 260ms) has
        // run, so the entrance rules stop applying at all. Leaving them on
        // means every later change to a row or chip re-enters from opacity 0 —
        // a render finishing would make the whole list flicker.
        clearTimeout(panel._enterTimer);
        panel._enterTimer = setTimeout(
          () => panel.classList.remove('is-entering'), 900);
      } else {
        panel.classList.remove('is-entering');
      }
    }
    // The transcript is a panel too; it just already existed.
    if ($messages) $messages.hidden = name !== 'chat';

    for (const btn of $rail?.querySelectorAll('.rail-btn') ?? []) {
      btn.classList.toggle('is-active', btn.dataset.section === name);
    }
    // Settings has no rail button: the status bar's gear shows it is open.
    document.getElementById('status-settings')?.classList.toggle('is-active', name === 'settings');
    document.getElementById('activity-pill')?.classList.toggle('is-active', name === 'activity');
    if (SECTION_DEFS[name]) fillSection(name);
    for (const watch of watchers) watch(name);
  }

  $rail?.addEventListener('click', e => {
    const btn = e.target.closest('.rail-btn');
    if (btn?.dataset.section) showSection(btn.dataset.section);
  });

  // ---------- filling a section ----------

  // Cached across opens: the setup probes shell out to `where ffmpeg` and
  // friends, and re-running them every time a section is opened would make the
  // rail feel slow for information that changes on the order of days.
  let setupChecksPromise = null;

  function loadSetupChecks(force = false) {
    if (force || !setupChecksPromise) {
      // The pickers ride along, because Settings -> About reports which model
      // will answer and the page's answer is the dropdowns', not the CLI's
      // saved one. Without them the row named whatever `golaam` would use in a
      // terminal -- measured: the picker read claude-opus-5 while About read
      // claude-sonnet-4-5-20250929, on the same screen.
      const selection = currentSelection?.() ?? {};
      const query = new URLSearchParams();
      if (selection.provider) query.set('provider', selection.provider);
      if (selection.model) query.set('model', selection.model);
      const qs = query.toString();
      setupChecksPromise = fetch(`/api/setup${qs ? `?${qs}` : ''}`)
        .then(r => r.json())
        .then(d => {
          const checks = d.checks ?? [];
          // An empty answer is a slow first probe, not a machine with nothing on
          // it — detectSetupState() takes ~14s and the server may still have
          // been running it. Forget the promise so the next open asks again
          // rather than latching "no rows" for the life of the page.
          if (!checks.length) setupChecksPromise = null;
          return checks;
        })
        .catch(() => {
          setupChecksPromise = null;
          return [];             // reference material: keep going without it
        });
    }
    return setupChecksPromise;
  }

  function drawCommands(host, commands) {
    if (!host || host.childElementCount) return;   // built once
    for (const [cmd, why] of commands) {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'chip';
      chip.textContent = cmd;
      chip.title = why;
      chip.addEventListener('click', () => putInBox(cmd));
      host.append(chip);
    }
  }

  // Put it in the composer rather than sending it: every one of these
  // wants an argument, and a command that fires on click would run the
  // wrong thing confidently.
  //
  // And STAY on this section. Jumping to chat took the page out from under
  // someone who had just clicked something on it — you decide when to
  // leave. The composer is on screen in every section, so the command is
  // visible in the box whether or not the transcript is.
  // The chips, Job search's step buttons and every button that needs a chat share it (board "One look,
  // one road", B1a: Ask about this, Write the …, the box's Start for a job, a date into Google Calendar).
  function putInBox(cmd) {
    $input.value = /\s$/.test(cmd) ? cmd : cmd + ' ';
    $input.focus();
    autoresize();          // also sets the send button's disabled state
  }

  async function drawSetup(host, wantedIds) {
    if (!host) return;
    const checks = await loadSetupChecks();
    // null means every check: Settings → About is /setup-golaam in full.
    const rows = wantedIds ? checks.filter(c => wantedIds.includes(c.id)) : checks;
    if (!rows.length) return;                      // leave whatever was there

    host.textContent = '';
    for (const c of rows) {
      const row = document.createElement('div');
      row.className = 'setup-row';
      const name = document.createElement('span');
      name.className = 'setup-name';
      name.textContent = c.label;
      const detail = document.createElement('span');
      detail.className = 'setup-detail';
      detail.textContent = c.detail ?? '';
      const status = document.createElement('span');
      status.className = `setup-status ${c.status}`;
      status.textContent = c.status;
      row.append(name, detail, status);
      host.append(row);
    }
  }

  function fillSection(name) {
    const def = SECTION_DEFS[name];
    if (!def) return;
    drawCommands(document.getElementById(`${name}-commands`), def.commands);
    drawSetup(document.getElementById(`${name}-setup`), def.setupIds);
    // A section may carry a caveat about what does NOT work here. Saying it is
    // better than listing a chip that would return an empty reply — the trap
    // that made local-jsx commands read as "slash commands are broken".
    const note = document.getElementById(`${name}-note`);
    if (note && def.note) note.textContent = def.note;
    if (name === 'studio') refreshRenders();       // artifacts
    if (name === 'reach') refreshResearch();
    if (name === 'play') refreshPlay();
    if (name === 'settings') refreshSettings();
    if (name === 'activity') refreshActivity?.();
    if (name === 'bots') refreshBots?.();
    if (name === 'jobs') refreshJobs?.(putInBox);
  }

  return {
    showSection,
    putInBox,
    drawSetup,
    activeSection: () => activeSection,
    watchSection: fn => { watchers.push(fn); },
    forgetSetupChecks: () => { setupChecksPromise = null; },
  };
}
