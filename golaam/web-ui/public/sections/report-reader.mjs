// ─────────────────────────────────────────────────────────────────────────────
// A research report to read (board "Reading a research report", R1b; then "Report in its card")
// ─────────────────────────────────────────────────────────────────────────────
// "Read it" (sections/research.mjs, sections/activity.mjs, Applications) opens the report
// inside its own card, with the reading view's look (the user, after trying a
// full-window view: "A, with B's design"): its sections listed on the left to
// jump between, the text beside them, each source number a small link that names its
// source and opens it (R2a), the sources at the end. At the top: Ask about this
// (a new chat with the same words the terminal puts in its box), Copy, Save.
// Close or Esc folds it back. The drawing of the report itself: report.mjs (reportHtml,
// handed in by chat.js as `draw`).
// ─────────────────────────────────────────────────────────────────────────────
import { attachMenu } from './popup.mjs';
import { escapeHtml } from '../chat-format.mjs';
import { fitLongTitles } from './long-title.mjs';
import { inlineSpans, markdownBlocks } from '../markdown-blocks.mjs';

const when = ms => (ms ? new Date(ms).toLocaleDateString('en', { month: 'short', day: 'numeric' }) : '');

/** The words "Ask about this" puts in a new chat's box: the terminal's own (golaam/terminal, "a"). */
export const askAboutText = job => `Read my research report "${job.topic}" (${job.report}) and `;
/** Two ticked in the library (board "After a research is done"): the same words, for both. */
export const askAboutTwo = (a, b) => `Read my research reports "${a.topic}" (${a.report}) and "${b.topic}" (${b.report}), and `;

/** The sections that can be dug into (board "After a research is done"): their words; not the title, nor a list of sources. */
export function digSections(md) {
  return markdownBlocks(md).blocks
    .filter(b => b.type === 'heading' && (b.level === 2 || b.level === 3))
    .map(b => inlineSpans(b.text).map(s => s.text).join('').trim())
    .filter(t => t && !/^(sources|references|bibliography)$/i.test(t));
}

/** "CJP what is it 2026.md": the topic, as a file name. */
export const saveName = topic => `${String(topic ?? 'report').replace(/[^\p{L}\p{N} _-]+/gu, ' ').replace(/\s+/g, ' ').trim() || 'report'}.md`;

// ── Save as PDF, Word or Markdown (board "Save as PDF, Word or Markdown") ──

const SAVE_KINDS = [
  { as: 'pdf', name: 'PDF', note: 'about 20 s the first time' },
  { as: 'docx', name: 'Word (.docx)', note: '' },
  { as: 'md', name: 'Markdown (.md)', note: '' },
];
/** The kinds, then the look (for PDF and Word), the one picked marked. */
export function saveMenuHtml(looks, picked) {
  return SAVE_KINDS.map(k => `<button type="button" class="rr-save-kind" data-rr-as="${k.as}"><span>${k.name}</span><small>${k.note}</small></button>`).join('')
    + '<p class="rr-save-label">Look</p>'
    + looks.map(l => `<button type="button" class="rr-save-look" data-rr-look="${escapeHtml(l.id)}" aria-pressed="${l.id === picked}">${l.id === picked ? '●' : '○'} ${escapeHtml(l.name)}</button>`).join('');
}
const plural = (n, one) => `${n} ${one}${n === 1 ? '' : 's'}`;
/** What happened, in a line: ok when nothing is amiss. */
export function savedLine(r) {
  if (!r?.ok) return { ok: false, text: r?.error || 'It could not be saved.' };
  if (r.pages === undefined) return { ok: true, text: `✓ ${r.name}` };
  const missing = r.missingHeadings ?? [];
  const chars = r.missingChars ?? [];
  const said = [
    missing.length ? `${plural(missing.length, 'heading')} not found in it (${missing.join(', ')})` : '',
    chars.length ? `${plural(chars.length, 'character')} no font here has (${chars.join(' ')})` : '',
  ].filter(Boolean);
  return { ok: !said.length, text: `✓ ${r.name}, ${plural(r.pages, 'page')}: ${said.length ? said.join(' · ') : 'checked, every heading in it'}` };
}
// ── Keep me updated (board "After a research is done", A2a) ──
export const UPDATE_EVERY = [
  { every: 'week', name: 'Every week', when: 'Mondays 08:00' },
  { every: 'month', name: 'Every month', when: 'the 1st, 08:00' },
  { every: 'off', name: 'Off', when: '' },
];
/** Every week, every month, off; the one set marked. */
export function updatesMenuHtml(current) {
  const now = current === 'week' || current === 'month' ? current : 'off';
  return UPDATE_EVERY.map(u => `<button type="button" class="rr-save-look" data-rr-every="${u.every}" aria-pressed="${u.every === now}">${u.every === now ? '●' : '○'} ${u.name}${u.when ? ` <small>${u.when}</small>` : ''}</button>`).join('');
}

// ── Make ▾ (board "After a research is done", A1a) ──
export const MAKE_SHAPES = [
  { shape: 'slides', name: 'Slides', note: 'PDF and PowerPoint' },
  { shape: 'spoken', name: 'Spoken summary', note: "in Studio's voice" },
  { shape: 'phone', name: 'Send to my phone', note: 'the summary and the PDF' },
  { shape: 'paper', name: 'A paper draft from it', note: 'an outline for your OK first' },
];
/** The shapes; send to my phone only with Telegram connected. */
export function makeMenuHtml(phone) {
  return MAKE_SHAPES.filter(m => phone || m.shape !== 'phone')
    .map(m => `<button type="button" class="rr-save-kind" data-rr-make="${m.shape}"><span>${m.name}</span><small>${escapeHtml(m.note)}</small></button>`).join('');
}

const LOOK_KEY = 'golaamSaveLook';
const remembered = () => {
  try {
    return localStorage.getItem(LOOK_KEY) || 'academic';
  } catch {
    return 'academic';
  }
};

export function readerHtml(job, md, renderMarkdown, draw) {
  const { html, contents, sources } = draw(md, renderMarkdown);
  const n = sources.size;
  const meta = ['research', when(job.started), n ? `${n} source${n === 1 ? '' : 's'}` : ''].filter(Boolean).join(' · ');
  const jump = contents.map(c => `<a href="#${c.id}" data-rr-jump="${c.id}">${escapeHtml(c.title)}${/^sources$/i.test(c.title) && n ? ` (${n})` : ''}</a>`).join('');
  return '<div class="rr-top">'
    + `<div class="rr-head"><div class="rr-title long-title" data-long-title="${escapeHtml(job.dir ?? job.topic ?? '')}">${escapeHtml(job.topic ?? '')}</div><div class="rr-meta">${escapeHtml(meta)}</div></div>`
    + '<div class="rr-actions">'
    + (job.report ? '<button type="button" class="btn primary" data-rr="ask">Ask about this</button>' : '')
    + '<button type="button" class="btn" data-rr="copy">Copy</button>'
    + '<button type="button" class="btn" data-rr="save" aria-expanded="false">Save as ▾</button>'
    + (job.dir ? '<button type="button" class="btn" data-rr="make" aria-expanded="false">Make ▾</button><button type="button" class="btn" data-rr="updates" aria-expanded="false">Keep me updated ▾</button>' : '')
    + '<button type="button" class="btn" data-rr="close" aria-label="Close the report" title="Close (Esc)">Close</button>'
    + '</div>'
    + '<div class="rr-save gl-menu" role="menu" hidden></div><div class="rr-save gl-menu rr-updates" role="menu" hidden></div><div class="rr-save gl-menu rr-make" role="menu" hidden></div><p class="rr-saved" hidden></p></div>'
    + `<div class="rr-body"><nav class="rr-contents" aria-label="Sections">${jump}</nav><article class="rr-text">${html}</article></div>`;
}

/**
 * The report inside a card (board "Report in its card"): mount(host, job, md, onClose)
 * draws it in that element; Close or Esc calls onClose, which draws the plain card again.
 * Research's list and Activity's details each keep which report is open, so a redraw of
 * theirs mounts it again. One open at a time for Esc: the last one mounted.
 */
/** What the line says while a shape is made, on both screens (the terminal's toast too). Slides: board "Make slides", S1a. */
export const MAKING = { slides: 'Writing the slides · 1 AI call · about a minute', spoken: 'Speaking the summary…', phone: 'Sending to your phone…', paper: 'Starting a paper draft…' };

export function createReportReader({ renderMarkdown, draw, onAsk, addNotice = () => {}, addError = () => {}, onChanged = () => {} }) {
  let open = null;
  const titlesOpen = new Set(); // which long headings someone opened (long-title.mjs)
  function mount($host, job, md, onClose) {
    $host.innerHTML = readerHtml(job, md, renderMarkdown, draw);
    fitLongTitles($host, titlesOpen);
    // "⤷ Dig deeper" beside each section it can be dug into (a run's own report only).
    if (job?.dir) {
      const sections = new Set(digSections(md));
      for (const h of $host.querySelectorAll('.rr-text h1, .rr-text h2, .rr-text h3, .rr-text h4, .rr-text h5')) {
        const text = h.textContent.trim();
        if (!sections.has(text)) continue;
        const dig = document.createElement('button');
        dig.type = 'button';
        dig.className = 'link-btn rr-dig';
        dig.dataset.rrDig = text;
        dig.textContent = '⤷ Dig deeper';
        dig.setAttribute('aria-label', `Dig deeper: ${text}`);
        h.append(' ', dig);
      }
    }
    $host.classList.add('report-card');
    const menuFor = (act, selector, onOpen) => {
      const button = $host.querySelector(`[data-rr="${act}"]`);
      const menu = $host.querySelector(selector);
      return button && menu ? attachMenu({ button, menu, onOpen }) : null;
    };
    $host._menus = {
      save: menuFor('save', '.rr-save:not(.rr-updates):not(.rr-make)', () => drawSave($host, job)),
      make: menuFor('make', '.rr-make', async () => {
        // Its shapes at once (the one pop-up shows at once); Send to my phone only when Telegram is
        // connected and a phone paired, added when it says so.
        const $make = $host.querySelector('.rr-make');
        $make.innerHTML = makeMenuHtml(false);
        let phone = false;
        try {
          const t = await (await fetch('/api/activity/telegram')).json();
          phone = Boolean(t.status?.connected && t.status?.owner);
        } catch {
          /* not shown */
        }
        if (phone) $make.innerHTML = makeMenuHtml(true);
      }),
      updates: menuFor('updates', '.rr-updates', async () => {
        $host.querySelector('.rr-updates').innerHTML = updatesMenuHtml(job.updates);
        // Opened from Activity, the run's setting is not known yet: the research list says it.
        if (!('updates' in job)) {
          try {
            job.updates = ((await (await fetch('/api/research')).json()).jobs ?? []).find(j => j.dir === job.dir)?.updates;
          } catch {
            /* shown as off; choosing sets it either way */
          }
        }
        $host.querySelector('.rr-updates').innerHTML = updatesMenuHtml(job.updates);
      }),
    };
    const close = () => { if (open?.$host === $host) open = null; onClose(); };
    open = { $host, close };
    // A property, not a listener: a host mounted again does not answer twice.
    $host.onclick = async e => {
      const to = e.target.closest?.('[data-rr-jump]');
      if (to) {
        e.preventDefault();
        $host.querySelector(`#${CSS.escape(to.dataset.rrJump)}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        return;
      }
      const dig = e.target.closest?.('[data-rr-dig]');
      if (dig) {
        const section = dig.dataset.rrDig;
        dig.disabled = true;
        try {
          const res = await fetch(`/api/research/deeper?${new URLSearchParams({ from: job.dir, section })}`, { method: 'POST' });
          const answer = await res.json().catch(() => ({}));
          if (!res.ok || answer.ok === false) throw new Error(answer.error || String(res.status));
          addNotice(`Digging deeper: ${section}. It runs in the background; its card is in Research.`);
          onChanged();
        } catch (err) {
          addError(`It could not dig deeper: ${err.message}`);
        } finally {
          dig.disabled = false;
        }
        return;
      }
      const act = e.target.closest?.('[data-rr]')?.dataset.rr;
      if (act === 'close') close();
      else if (act === 'ask') { close(); onAsk(askAboutText(job)); }
      else if (act === 'copy') {
        try { await navigator.clipboard.writeText(md); addNotice('The report is copied.'); } catch { addError('The report could not be copied here.'); }
      }
      const shape = e.target.closest?.('[data-rr-make]')?.dataset.rrMake;
      if (shape) await make($host, job, shape);
      const every = e.target.closest?.('[data-rr-every]')?.dataset.rrEvery;
      if (every) {
        $host._menus?.updates?.close({ focus: true });
        try {
          const res = await fetch(`/api/research/updates?${new URLSearchParams({ dir: job.dir, every })}`, { method: 'POST' });
          const answer = await res.json().catch(() => ({}));
          if (!res.ok || answer.ok === false) throw new Error(answer.error || String(res.status));
          job.updates = every === 'off' ? undefined : every;
          addNotice(every === 'off' ? 'No longer kept up to date.' : `Kept up to date ${every === 'week' ? 'every week (Mondays 08:00)' : 'every month (the 1st, 08:00)'}: Activity → Coming shows it. You hear only when something is new.`);
          onChanged();
        } catch (err) {
          addError(`It could not be set: ${err.message}`);
        }
      }
      const look = e.target.closest?.('[data-rr-look]')?.dataset.rrLook;
      if (look) {
        try { localStorage.setItem(LOOK_KEY, look); } catch { /* this session only */ }
        await drawSave($host, job);
      }
      const as = e.target.closest?.('[data-rr-as]')?.dataset.rrAs;
      if (as) await save($host, job, md, as);
    };
  }

  // ── Save as ▾ ──
  let looks = null;
  async function drawSave($host, job) {
    if (!looks) {
      // The kinds at once (the one pop-up shows at once); the looks below them once they are known.
      $host.querySelector('.rr-save').innerHTML = saveMenuHtml([], '').replace('<p class="rr-save-label">Look</p>', '');
      try {
        looks = (await (await fetch('/api/research/looks')).json()).looks ?? null;
      } catch {
        looks = null;
      }
    }
    const $menu = $host.querySelector('.rr-save');
    // PDF and Word are made from a run's folder; without one, Markdown only.
    $menu.innerHTML = job?.dir && looks ? saveMenuHtml(looks, remembered()) : saveMenuHtml([], '').replace(/<button[^>]*data-rr-as="(pdf|docx)"[\s\S]*?<\/button>/g, '').replace('<p class="rr-save-label">Look</p>', '');
  }
  /** One kind, saved: Markdown as it is; PDF and Word made by the server, then saved from it. */
  async function save($host, job, md, as) {
    const $line = $host.querySelector('.rr-saved');
    $host._menus?.save?.close({ focus: true });
    const download = (href, name) => {
      const a = document.createElement('a');
      a.href = href;
      a.download = name;
      document.body.append(a);
      a.click();
      a.remove();
    };
    if (as === 'md') {
      const url = URL.createObjectURL(new Blob([md], { type: 'text/markdown' }));
      download(url, saveName(job?.topic));
      setTimeout(() => URL.revokeObjectURL(url), 5000);
      // Its own line, never the one left by an earlier save.
      $line.hidden = false;
      $line.textContent = savedLine({ ok: true, name: saveName(job?.topic) }).text;
      $line.className = 'rr-saved is-ok';
      return;
    }
    const query = new URLSearchParams({ dir: job.dir, as, look: remembered() });
    $line.hidden = false;
    $line.className = 'rr-saved';
    $line.textContent = as === 'pdf' ? 'Making the PDF… (about 20 s the first time)' : 'Making the Word file…';
    let result;
    try {
      result = await (await fetch(`/api/research/document?${query}`, { method: 'POST' })).json();
    } catch {
      result = { ok: false, error: 'The page could not reach Golaam.' };
    }
    const line = savedLine(result);
    $line.textContent = line.text;
    $line.className = `rr-saved ${line.ok ? 'is-ok' : 'is-warn'}`;
    // Fetched by the page (its own requests carry Golaam's token; a plain link would not), then saved.
    if (result?.ok) {
      try {
        const res = await fetch(`/api/research/document?${query}`);
        if (!res.ok) throw new Error(String(res.status));
        const url = URL.createObjectURL(await res.blob());
        download(url, result.name);
        setTimeout(() => URL.revokeObjectURL(url), 5000);
      } catch {
        $line.textContent = `${line.text} · it was made, but could not be saved here: try again`;
        $line.className = 'rr-saved is-warn';
      }
    }
  }
  /** One shape made by the server; slides and the spoken summary then saved from it, as Save as does. */
  async function make($host, job, shape) {
    $host._menus?.make?.close({ focus: true });
    const $line = $host.querySelector('.rr-saved');
    $line.hidden = false;
    $line.className = 'rr-saved';
    $line.textContent = MAKING[shape];
    let result;
    try {
      result = await (await fetch(`/api/research/make?${new URLSearchParams({ dir: job.dir, shape })}`, { method: 'POST' })).json();
    } catch {
      result = { ok: false, error: 'The page could not reach Golaam.' };
    }
    $line.textContent = result.ok ? result.line : result.error || 'It could not be made.';
    $line.className = `rr-saved ${result.ok ? 'is-ok' : 'is-warn'}`;
    if (!result.ok) return;
    if (shape === 'paper') return onChanged();
    // What was made, fetched by the page (its requests carry Golaam's token) and saved.
    for (const file of result.files ?? []) {
      const ext = file.split('.').pop();
      try {
        const res = await fetch(`/api/research/made?${new URLSearchParams({ dir: job.dir, shape, ext })}`);
        if (!res.ok) continue;
        const url = URL.createObjectURL(await res.blob());
        const a = document.createElement('a');
        a.href = url;
        a.download = saveName(job.topic).replace(/\.md$/, `.${ext}`);
        document.body.append(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 5000);
      } catch {
        /* the line says it was made; Make again saves it again */
      }
    }
  }
  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape' || !open || !open.$host.isConnected) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    open.close();
  }, true);
  return { mount };
}
