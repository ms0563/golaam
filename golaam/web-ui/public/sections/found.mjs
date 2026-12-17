// ─────────────────────────────────────────────────────────────────────────────
// Applications: "Found for you" (board "Applications: find, check, track", 3.1,
// step 4): the words both screens show, and the page's block
// ─────────────────────────────────────────────────────────────────────────────
// Options are a research run of kind "options" (src/commands/research/
// options.ts), so they come with Research's own run list (GET /api/research),
// their cards with them (options.json, every check already done by Golaam:
// each sentence on its page, "Can you apply?" only with its sentence, a
// passed deadline closed, warning signs). Open to you first, then unclear;
// not open to you and closed after, greyed, with the sentence (A6a). "Not for
// me" hides a card (POST /api/research/dismiss, kept in its run's folder).
// The terminal's /applications uses foundSummary() too.
// ─────────────────────────────────────────────────────────────────────────────
import { attachMenu } from './popup.mjs';

/** The options runs and people runs (board "Prepare", 3) in a run list, newest first; a later look with nothing new is not shown (step 4e: only new ones). */
export function foundOf(jobs) {
  return (jobs ?? []).filter(j => (j.kind === 'options' || j.kind === 'people') && !(j.status === 'done' && j.options?.update && !j.options.update.fresh)).sort((a, b) => (b.started ?? 0) - (a.started ?? 0));
}

/** Keep looking (step 4e, A5a): Research's "keep me updated" on this search, weekly or monthly. */
export function keepLooking(job) {
  const every = job.updates === 'week' ? 'every week (Mondays 08:00)' : job.updates === 'month' ? 'every month (the 1st, 08:00)' : '';
  return { label: 'Keep looking ▾', state: every ? `Looking again ${every}: only new ones are shown.` : '' };
}

const APPLY = {
  yes: { mark: '✓', word: 'Yes' },
  unclear: { mark: '?', word: 'Unclear' },
  no: { mark: '✗', word: 'No' },
};
const shortDay = at => new Date(at).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
const longDay = iso => new Date(`${iso}T12:00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
function left(iso, today) {
  const days = Math.round((new Date(`${iso}T12:00:00`) - new Date(today.getFullYear(), today.getMonth(), today.getDate(), 12)) / 86_400_000);
  return days < 0 ? 'Closed' : days === 0 ? 'today' : days === 1 ? 'tomorrow' : `in ${days} days`;
}
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** A tracked card's checklist (board "Prepare"): its step numbers are its schedule's (schedules.ts cardFollowSteps). */
// A document (board "Prepare", 4): "Write the …" asks /prepare for it, for this option, its page, its folder
// (the listing's: studies.ts documentsOf, the one list of kinds); drafted once its PDF is there.
function checklistOf(c, done, today, documents) {
  const asks = (c.asks ?? []).filter(a => a.text).slice(0, 10);
  const docOf = a => {
    const k = documents?.kinds?.find(k => k.file === a.doc);
    return k ? { doc: { file: k.file, words: k.words, drafted: k.drafted, write: [`/prepare ${k.words}`, c.name, c.url ? `page ${c.url}` : '', `save to ${documents.folder}`].filter(Boolean).join(' · ') } } : {};
  };
  const items = asks.map((a, i) => ({ n: i + 1, text: a.text, quote: a.quote ?? '', note: a.quote && !a.confirmed ? 'not found on the page' : '', done: done.has(i + 1), ...docOf(a) }));
  const n = asks.length + 1;
  items.push({ n, text: c.deadline?.by ? `Apply by ${longDay(c.deadline.by)}` : 'Apply', quote: '', note: c.deadline?.by ? (c.closed ? 'Closed' : left(c.deadline.by, today)) : '', done: done.has(n) });
  return { done: `${items.filter(i => i.done).length} of ${items.length} done`, items };
}

const siteOf = url => {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
};

/**
 * A person to write to (board "Prepare", 3), as the board draws them: where, what they work on, their recent
 * papers (each confirmed in two databases, or said not), why they match you with the paper it rests on, their
 * page on their institution's own site; Draft an email's words (a draft in Your mail's Drafts, never sent; the text without
 * a mailbox); written to, one step: a reply from them, its follow-up day.
 */
function personCard(p, job, today) {
  const confirmed = p.papers.filter(x => x.confirmed).length;
  const site = siteOf(p.homepage);
  const paper = p.papers[p.whyPaper - 1] ?? p.papers[0];
  const where = p.page ? `Their email address only from their own page: ${p.page}.` : `Find their email address only on their institution's site, ${site || 'its own website'}.`;
  const tracked = (job.tracked ?? []).includes(p.name);
  const by = job.trackBy?.[p.name];
  return {
    name: p.name,
    about: [p.institution, p.topics?.[0]].filter(Boolean).join(' · '),
    url: p.page || '',
    tracked,
    person: {
      worksOn: p.worksOn,
      papers: [...p.papers.map(x => x.year).filter(Boolean), confirmed === p.papers.length ? '✓ confirmed in two databases' : `${confirmed} of ${p.papers.length} confirmed in two databases`].join(' · '),
      why: p.why,
      whyPaper: paper?.title ?? '',
      page: p.page,
      pageNote: p.page ? '' : `none found on ${site || "their institution's site"}`,
      draft: `Draft an email to ${p.name} (${p.institution}) in my Drafts, and never send it: I want to ask about a PhD with them. Mention their paper "${paper?.title ?? ''}" (${paper?.year ?? ''}) and what I have done, from my profile; nothing about me that is not there. Under 200 words. Address them by the title and name their own page gives, never Mr or Ms (never guess anyone's gender). ${where} If no mailbox is set, give me the text to copy.`,
    },
    checklist: tracked ? { done: `${(job.ticked?.[p.name] ?? []).includes(1) ? 1 : 0} of 1 done`, items: [{ n: 1, text: `A reply from ${p.name}`, quote: '', note: by ? `no reply yet? a follow-up on ${longDay(by)}` : '', done: (job.ticked?.[p.name] ?? []).includes(1) }] } : null,
  };
}

/** A people run in words: its heading, its people, the counts line. */
function peopleSummary(job, heading, today) {
  const dismissed = new Set(job.dismissed ?? []);
  const all = job.people?.people ?? [];
  if (!all.length) return { heading, working: 'Done, but no one who matches was found: read it for what was looked for.', cards: [], counts: '' };
  const cards = all.filter(p => !dismissed.has(p.name)).map(p => personCard(p, job, today));
  const set = all.filter(p => dismissed.has(p.name)).length;
  const counts = [`${cards.length} ${cards.length === 1 ? 'person' : 'people'} · from their own papers`, set ? `${set} not for you` : ''].filter(Boolean).join(' · ');
  return { heading: `${heading} · ${cards.length}`, working: '', cards, counts };
}

/** One options run in words: its heading, its cards in order, the counts line; or how it stands. */
export function foundSummary(job, today = new Date()) {
  // The block says "Found for you" already (found live: it read twice); each search names what was asked.
  // A later look (step 4e) names the search as it was asked, and since when it shows what is new.
  const later = job.options?.update;
  const asked = String(job.topic ?? '').replace(/ \(update\)$/, '');
  const heading = later ? `"${asked}" · new since ${shortDay(`${later.since}T12:00:00`)}` : `"${asked}" · ${shortDay(job.started ?? Date.now())}`;
  const none = working => ({ heading, working, cards: [], counts: '' });
  if (job.status === 'running' || job.status === 'queued') return none(['Working on it', job.stage, 'Activity shows what it reads'].filter(Boolean).join(' · '));
  if (job.status === 'failed') return none(`It did not finish: ${job.error ?? 'no reason was given.'}`);
  if (job.status === 'stopped') return none('Stopped, as you asked.');
  if (job.kind === 'people') return peopleSummary(job, heading, today);
  const all = job.options?.cards ?? [];
  if (!all.length) return none('Done, but no options could be listed: read it for what was found.');
  const dismissed = new Set(job.dismissed ?? []);
  const tracked = new Set(job.tracked ?? []);
  const checked = shortDay(job.started ?? Date.now());
  // A later look: only its new cards.
  const shown = all.filter(c => !dismissed.has(c.name) && (!later || c.fresh)).map(c => {
    const a = APPLY[c.canApply] ?? APPLY.unclear;
    return {
      name: c.name,
      about: [c.level, c.where].filter(Boolean).join(' · '),
      url: c.url,
      greyed: c.canApply === 'no' || Boolean(c.closed),
      apply: { ...a, state: c.canApply, quote: c.why?.quote ?? '', note: c.why?.confirmed ? (c.sourceKind === 'official' ? 'found on the official page' : 'found on its page') : c.why?.quote ? 'not found on the page' : 'the page does not say' },
      funding: c.funding?.text ?? '',
      deadline: c.deadline?.by ? { by: c.deadline.by, day: longDay(c.deadline.by), left: c.closed ? 'Closed' : left(c.deadline.by, today), closed: Boolean(c.closed), unchecked: !c.deadline.checked } : null,
      source: [c.sourceKind === 'official' ? 'Official page' : c.sourceKind ? `${c.sourceKind} page` : 'Its page', c.trust, `checked ${checked}`].filter(Boolean).join(' · '),
      warnings: c.warnings ?? [],
      tracked: tracked.has(c.name),
      // Board "Prepare": tracked, its checklist from its page, ticked as you go; applying last, by its deadline.
      checklist: tracked.has(c.name) ? checklistOf(c, new Set(job.ticked?.[c.name] ?? []), today, job.documents?.[c.name]) : null,
      // Open to you, then unclear; warning signs after the clean ones (found live: an agent's "Guaranteed
      // scholarship" sat above an honest Unclear); not open to you and closed last, greyed.
      order: c.closed || c.canApply === 'no' ? 3 : (c.warnings ?? []).length ? 2 : c.canApply === 'yes' ? 0 : 1,
    };
  });
  const cards = shown.map((c, i) => ({ c, i })).sort((x, y) => x.c.order - y.c.order || x.i - y.i).map(({ c }) => c);
  const n = state => all.filter(c => !dismissed.has(c.name) && (!later || c.fresh) && !c.closed && c.canApply === state).length;
  const counts = [
    n('yes') ? `✓ ${n('yes')} open to you` : '',
    n('unclear') ? `? ${n('unclear')} unclear` : '',
    n('no') ? `✗ ${n('no')} not open to you` : '',
    shown.filter(c => c.deadline?.closed).length ? `${shown.filter(c => c.deadline?.closed).length} closed` : '',
    shown.filter(c => c.warnings.length).length ? `⚠ ${shown.filter(c => c.warnings.length).length} with warning signs` : '',
    dismissed.size && !later ? `${all.filter(c => dismissed.has(c.name)).length} not for you` : '',
  ].filter(Boolean).join(' · ');
  return { heading: `${heading} · ${shown.length}`, working: '', cards, counts };
}

/** The page's block. reportReader: the one every research report uses; activeSection(): polls only while open. */
export function createFound({ host, block, reportReader, activeSection = () => '', fetcher = fetch, unchecked = { words: 'date unchecked', why: '' }, onTracked = () => {}, putInBox = () => {} }) {
  if (!host) return { refresh() {} };
  let timer = null;
  let reading = null;
  const el = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  };
  /** A row of one of its ▾ menus: what it does, and a quiet note after (the list's rows; style.css .gl-menu-item). */
  const menuItem = (words, note = '') => {
    const b = el('button', 'gl-menu-item');
    b.type = 'button';
    b.setAttribute('role', 'menuitem');
    b.append(el('span', '', words));
    if (note) b.append(el('small', '', note));
    return b;
  };
  /** A file the page fetched, saved (as the report reader's Save as saves its own). */
  const saveFile = (blob, name) => {
    const url = URL.createObjectURL(blob);
    const a = el('a');
    a.href = url;
    a.download = name;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  };
  /**
   * A person (board "Prepare", 3), as drawn: where; Works on, Recent papers, Why you, Their page; Draft an email
   * (its words in the box below, B1a), I wrote to them (a follow-up in 10 days), Their page ↗, Not for me.
   */
  const personEl = (job, c) => {
    const card = el('div', 'apps-found-card');
    const head = el('div', 'apps-found-head');
    head.append(el('span', 'apps-found-name', c.name));
    if (c.about) head.append(el('span', 'apps-found-about', `· ${c.about}`));
    card.append(head);
    const dl = el('dl', 'apps-found-kv');
    if (c.person.worksOn) row(dl, 'Works on', c.person.worksOn);
    row(dl, 'Recent papers', c.person.papers);
    const why = [c.person.why];
    if (c.person.whyPaper) why.push(el('span', 'apps-found-note', ` · their paper: `), el('q', 'apps-found-quote', c.person.whyPaper));
    row(dl, 'Why you', ...why);
    if (c.person.page) {
      const a = el('a', '', c.person.page.replace(/^https?:\/\//, ''));
      a.href = c.person.page;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      row(dl, 'Their page', a);
    } else row(dl, 'Their page', el('span', 'apps-found-note', c.person.pageNote));
    card.append(dl);
    if (c.checklist) {
      for (const item of c.checklist.items) {
        const tick = el('label', 'apps-found-tick');
        const box = el('input');
        box.type = 'checkbox';
        box.checked = item.done;
        box.addEventListener('change', async () => {
          box.disabled = true;
          try {
            await fetcher(`/api/research/step?${new URLSearchParams({ dir: job.dir, n: String(item.n), done: box.checked ? '1' : '0', name: c.name })}`, { method: 'POST' });
          } catch { /* the next refresh shows how it stands */ }
          onTracked();
          void refresh();
        });
        const words = el('span', 'apps-found-tick-words', item.text);
        if (item.note) words.append(el('span', 'apps-found-note', ` · ${item.note}`));
        tick.append(box, words);
        card.append(tick);
      }
    }
    const actions = el('div', 'apps-road-actions');
    const draft = el('button', 'btn primary', 'Draft an email');
    draft.type = 'button';
    draft.title = 'Puts it in the box below; press Enter. A draft in your Drafts folder (Settings › Your mail), never sent; the text to copy without a mailbox.';
    draft.addEventListener('click', () => putInBox(c.person.draft));
    const wrote = el('button', 'btn ghost', c.tracked ? 'Stop tracking' : 'I wrote to them');
    wrote.type = 'button';
    wrote.title = c.tracked ? '' : 'Tracked: a reminder in 10 days to follow up if there is no reply, in Activity and on your phone';
    wrote.addEventListener('click', async () => {
      wrote.disabled = true;
      try {
        await fetcher(`/api/research/track?${new URLSearchParams({ dir: job.dir, name: c.name, on: c.tracked ? '0' : '1' })}`, { method: 'POST' });
      } catch { /* the next refresh shows how it stands */ }
      onTracked();
      void refresh();
    });
    actions.append(draft, wrote);
    if (c.person.page) {
      const open = el('a', 'btn ghost', 'Their page ↗');
      open.href = c.person.page;
      open.target = '_blank';
      open.rel = 'noopener noreferrer';
      actions.append(open);
    }
    const not = el('button', 'btn ghost', 'Not for me');
    not.type = 'button';
    not.addEventListener('click', async () => {
      not.disabled = true;
      try {
        await fetcher(`/api/research/dismiss?${new URLSearchParams({ dir: job.dir, name: c.name, on: '1' })}`, { method: 'POST' });
      } catch { /* the next refresh shows how it stands */ }
      void refresh();
    });
    actions.append(not);
    card.append(actions);
    return card;
  };
  const row = (dl, label, ...value) => {
    dl.append(el('dt', '', label));
    const dd = el('dd');
    dd.append(...value);
    dl.append(dd);
  };

  function draw(runs) {
    if (block) block.hidden = !runs.length;
    if (reading) return; // a run open in its reader stays as it is
    if (host.querySelector('.gl-menu:not([hidden])')) return; // and a menu open stays open: the next refresh draws it
    host.textContent = '';
    for (const job of runs.slice(0, 4)) {
      const s = foundSummary(job);
      const run = el('div', 'apps-found-run');
      run.append(el('div', 'apps-found-heading', s.heading));
      if (s.working) run.append(el('div', 'apps-road-working', s.working));
      for (const c of s.cards) {
        if (c.person) {
          run.append(personEl(job, c));
          continue;
        }
        const card = el('div', `apps-found-card${c.greyed ? ' is-greyed' : ''}`);
        const head = el('div', 'apps-found-head');
        head.append(el('span', 'apps-found-name', c.name));
        if (c.about) head.append(el('span', 'apps-found-about', `· ${c.about}`));
        card.append(head);
        const dl = el('dl', 'apps-found-kv');
        const apply = [el('span', `apps-found-apply is-${c.apply.state}`, `${c.apply.mark} ${c.apply.word}`)];
        if (c.apply.quote) apply.push(' ', el('q', 'apps-found-quote', c.apply.quote));
        apply.push(el('span', 'apps-found-note', ` · ${c.apply.note}`));
        row(dl, 'Can you apply?', ...apply);
        if (c.funding) row(dl, 'Funding', c.funding);
        if (c.deadline) {
          const when = [el('b', '', c.deadline.day), ` · ${c.deadline.left}`];
          if (c.deadline.unchecked && !c.deadline.closed) {
            const mark = el('span', 'apps-road-unc', unchecked.words);
            mark.title = unchecked.why;
            when.push(' ', mark);
          }
          row(dl, 'Deadline', ...when);
        }
        row(dl, 'Source', c.source);
        card.append(dl);
        for (const w of c.warnings) card.append(el('div', 'apps-found-warn', `⚠ ${w}`));
        // Board "Prepare": tracked, what to send, ticked as you go (its schedule's steps; Done on the phone ticks too).
        if (c.checklist) {
          card.append(el('div', 'apps-found-heading', `What to send · ${c.checklist.done}`));
          for (const item of c.checklist.items) {
            const row = el('label', 'apps-found-tick');
            const box = el('input');
            box.type = 'checkbox';
            box.id = `found-${job.id}-${c.name.replace(/\W+/g, '-')}-${item.n}`;
            box.checked = item.done;
            box.addEventListener('change', async () => {
              box.disabled = true;
              try {
                await fetcher(`/api/research/step?${new URLSearchParams({ dir: job.dir, n: String(item.n), done: box.checked ? '1' : '0', name: c.name })}`, { method: 'POST' });
              } catch { /* the next refresh shows how it stands */ }
              onTracked();
              void refresh();
            });
            const words = el('span', 'apps-found-tick-words', item.text);
            if (item.quote) words.append(' ', el('q', 'apps-found-quote', item.quote));
            if (item.note) words.append(el('span', 'apps-found-note', ` · ${item.note}`));
            if (item.doc?.drafted) words.append(' · ', el('span', 'apps-found-drafted', 'drafted'));
            row.append(box, words);
            card.append(row);
          }
        }
        const actions = el('div', 'apps-road-actions');
        // Board "Prepare" (4): each document still to send: its /prepare in the box below, as Job search's steps do
        // (board "One look, one road", B1a); the family's primary (B: gold was no kind of the family).
        for (const item of c.checklist?.items ?? []) {
          if (!item.doc || item.done) continue;
          const write = el('button', 'btn primary', `Write the ${item.doc.words}`);
          write.type = 'button';
          write.title = item.doc.drafted ? 'Drafted already: this writes it again' : 'Puts it in the box below; press Enter to start';
          write.addEventListener('click', () => putInBox(item.doc.write));
          actions.append(write);
        }
        // Track it (step 4): into Tracking, its deadline reminded 30, 7 and 1 day before, on the phone too.
        const track = el('button', c.tracked ? 'btn ghost' : 'btn primary', c.tracked ? 'Stop tracking' : 'Track it');
        track.type = 'button';
        track.addEventListener('click', async () => {
          track.disabled = true;
          try {
            await fetcher(`/api/research/track?${new URLSearchParams({ dir: job.dir, name: c.name, on: c.tracked ? '0' : '1' })}`, { method: 'POST' });
          } catch { /* the next refresh shows how it stands */ }
          onTracked();
          void refresh();
        });
        actions.append(track);
        // Add to my calendar ▾ (board "Prepare", P1a): its dates as a file any calendar opens; with Google
        // Calendar connected on Plugins, a chat that puts them in with its tools (the engine's own MCP).
        // The one pop-up (board "One look, one road", B): it floats under its button; a press away or Esc closes it.
        const scheduleId = job.trackIds?.[c.name];
        if (c.tracked && scheduleId && c.deadline?.by && !c.deadline.closed) {
          const anchor = el('span', 'gl-menu-anchor');
          const add = el('button', 'btn ghost', 'Add to my calendar ▾');
          add.type = 'button';
          const menu = el('div', 'gl-menu');
          menu.setAttribute('role', 'menu');
          menu.hidden = true;
          const calendar = attachMenu({
            button: add,
            menu,
            onOpen: async () => {
              if (menu.childElementCount) return;
              const file = menuItem('Save the dates', 'a calendar file');
              // Fetched by the page and saved, as Save as does (its requests carry Golaam's token; a plain link would not).
              file.addEventListener('click', async () => {
                calendar.close({ focus: true });
                try {
                  const res = await fetcher(`/api/applications/calendar.ics?${new URLSearchParams({ schedule: scheduleId })}`);
                  if (res.ok) saveFile(await res.blob(), 'golaam-dates.ics');
                } catch { /* nothing saved; try again */ }
              });
              menu.append(file);
              let google = null;
              try { google = ((await (await fetcher('/api/connections')).json()).services ?? []).find(s => s.id === 'google-calendar'); } catch { /* the file is enough */ }
              if (google?.connected) {
                const put = menuItem('Put its date in Google Calendar', 'in the box below');
                put.addEventListener('click', () => {
                  calendar.close();
                  putInBox(`Add this to my Google Calendar with its tools, as an all-day event with a reminder the day before: "Apply: ${c.name}" on ${c.deadline.by}${c.url ? `, with its page ${c.url}` : ''}. Change nothing else.`);
                });
                menu.append(put);
              } else menu.append(el('div', 'gl-menu-note', 'Google Calendar: connect it in Settings › Plugins to put dates straight in.'));
            },
          });
          anchor.append(add, menu);
          actions.append(anchor);
        }
        if (c.url) {
          // A button's look, no underline; ↗: it opens in a new tab.
          const open = el('a', 'btn ghost', 'Open the page ↗');
          open.href = c.url;
          open.target = '_blank';
          open.rel = 'noopener noreferrer';
          actions.append(open);
        }
        const not = el('button', 'btn ghost', 'Not for me');
        not.type = 'button';
        not.addEventListener('click', async () => {
          not.disabled = true;
          try {
            await fetcher(`/api/research/dismiss?${new URLSearchParams({ dir: job.dir, name: c.name, on: '1' })}`, { method: 'POST' });
          } catch { /* the next refresh shows how it stands */ }
          void refresh();
        });
        actions.append(not);
        if (c.tracked) actions.append(el('span', 'apps-road-note', c.deadline ? 'Tracking: reminders 30, 7 and 1 day before, in Activity and on your phone.' : 'Tracking: no deadline given to remind you of.'));
        card.append(actions);
        run.append(card);
      }
      if (s.counts || (job.status === 'done' && !job.options?.update)) {
        const counts = el('div', 'apps-found-counts', s.counts);
        // Keep looking ▾ (step 4e, A5a): on the search itself, weekly or monthly; later looks show only new ones.
        // Not for people yet: what is new is marked against an earlier search's cards, which only options have (options.ts markNew).
        if (job.status === 'done' && !job.options?.update && job.kind !== 'people') {
          const k = keepLooking(job);
          const anchor = el('span', 'gl-menu-anchor');
          const more = el('button', 'btn ghost apps-found-keep', k.label);
          more.type = 'button';
          const menu = el('div', 'gl-menu');
          menu.setAttribute('role', 'menu');
          menu.hidden = true;
          const keep = attachMenu({ button: more, menu });
          for (const [every, words, when] of [['week', 'Every week', 'Mondays 08:00'], ['month', 'Every month', 'the 1st, 08:00'], ['off', 'Stop looking', '']]) {
            if (every === 'off' && !job.updates) continue;
            const b = menuItem(words, when);
            b.setAttribute('aria-pressed', String(job.updates === every));
            b.addEventListener('click', async () => {
              keep.close({ focus: true });
              try {
                await fetcher(`/api/research/updates?${new URLSearchParams({ dir: job.dir, every })}`, { method: 'POST' });
              } catch { /* the next refresh shows how it stands */ }
              void refresh();
            });
            menu.append(b);
          }
          anchor.append(more, menu);
          if (s.counts) counts.append(' · ');
          counts.append(anchor);
          run.append(counts);
          if (k.state) run.append(el('div', 'apps-road-note', k.state));
        } else run.append(counts);
      }
      if (job.status === 'done') {
        const actions = el('div', 'apps-road-actions');
        const read = el('button', 'btn ghost', 'Read it');
        read.type = 'button';
        read.addEventListener('click', async () => {
          try {
            const res = await fetcher(`/api/research/report?dir=${encodeURIComponent(job.dir)}`);
            if (!res.ok) return;
            const md = await res.text();
            reading = job.dir;
            host.textContent = '';
            const open = el('div', 'apps-road-open');
            host.append(open);
            reportReader.mount(open, job, md, () => { reading = null; void refresh(); });
          } catch { /* the block stays as it was */ }
        });
        actions.append(read);
        run.append(actions);
      }
      host.append(run);
    }
  }

  async function refresh() {
    try {
      const a = await (await fetcher('/api/research')).json();
      const runs = foundOf(a.jobs);
      draw(runs);
      clearTimeout(timer);
      // While one works and the section is open, look again now and then.
      if (runs.some(j => j.status === 'running' || j.status === 'queued')) timer = setTimeout(() => { if (activeSection() === 'jobs') void refresh(); }, 8000);
    } catch { /* keep what is drawn */ }
  }

  return { refresh };
}
