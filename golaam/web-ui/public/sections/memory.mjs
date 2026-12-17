// ─────────────────────────────────────────────────────────────────────────────
// Settings → Memory: what Golaam remembers, and a way to change it
// ─────────────────────────────────────────────────────────────────────────────
// The same memory the terminal uses (routes/memory.mjs runs the CLI's own
// code), in three parts:
//
//   About you           one fact a line, in every chat, folder and model
//   How you like things done  skills kept from chats (board 5.4): Change, Forget
//   Your instructions   ~/.golaam/GOLAAM.md, which the user writes
//   This workspace      the notes kept with one folder
//
// Each fact says where it came from ("Golaam remembered it in chat · Sep 23"),
// read from a hidden line beside it that the model never sees. Facts are
// named to the server by their whole text, so Forget on one line forgets that
// line and nothing that merely resembles it. Forget asks once more first: a
// memory is easy to lose and tedious to teach again.
// ─────────────────────────────────────────────────────────────────────────────

import { escapeHtml } from '../chat-format.mjs';

const EDIT_ICON = '<svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/></svg>';
const FORGET_ICON = '<svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="M19 6l-1 14H6L5 6"/></svg>';

/** "Sep 23" from "2026-09-23", read as a local day (not midnight UTC). */
function shortDay(iso) {
  const [y, m, d] = String(iso || '').split('-').map(Number);
  if (!y || !m || !d) return '';
  return new Date(y, m - 1, d).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

/** Where a fact came from, in words. */
export function factOrigin(fact) {
  const day = shortDay(fact.on);
  if (fact.from === 'chat') return `Golaam remembered it in chat${day ? ` · ${day}` : ''}`;
  if (fact.from === 'settings') return `You wrote it here${day ? ` · ${day}` : ''}`;
  return 'Written into the file by hand';
}

/**
 * One skill under How you like things done (board 5.4): its name, when it is used, where it came
 * from; Change opens its words, Forget asks once more (as a fact's).
 */
export function skillRowHtml(skill, { editing = false, confirming = false } = {}) {
  const name = escapeHtml(skill.name);
  if (editing) {
    return `<li class="memory-row is-editing"><form class="memory-skill-edit" data-skill="${name}">` +
      `<b>${escapeHtml(skill.title)}</b>` +
      `<input type="text" class="memory-input" value="${escapeHtml(skill.when)}" aria-label="When it is used">` +
      `<textarea class="memory-textarea" rows="5" aria-label="How Golaam does it">${escapeHtml(skill.text)}</textarea>` +
      `<div class="memory-actions"><button type="submit" class="btn">Save</button><button type="button" class="btn ghost" data-act="cancel">Cancel</button></div></form></li>`;
  }
  const day = shortDay(skill.on);
  const origin = skill.from === 'chat' ? `Learned in chat${day ? ` · ${day}` : ''}` : `Changed here${day ? ` · ${day}` : ''}`;
  return `<li class="memory-row"><div class="memory-row-text"><span class="memory-fact"><b>${escapeHtml(skill.title)}</b></span>` +
    `<span class="memory-when">${escapeHtml(skill.when)}</span><span class="memory-origin">${escapeHtml(origin)}</span></div>` +
    `<button type="button" class="icon-btn memory-icon" data-act="edit-skill" data-skill="${name}" aria-label="Change: ${escapeHtml(skill.title)}" title="Change">${EDIT_ICON}</button>` +
    (confirming
      ? `<button type="button" class="btn memory-confirm" data-act="forget-skill-yes" data-skill="${name}">Forget it</button>`
      : `<button type="button" class="icon-btn memory-icon" data-act="forget-skill" data-skill="${name}" aria-label="Forget: ${escapeHtml(skill.title)}" title="Forget">${FORGET_ICON}</button>`) +
    `</li>`;
}

/** The part, between About you and Your instructions (board 5.4). `editing`/`confirming`: a skill's name. */
export function waysHtml(ways, { editing = null, confirming = null } = {}) {
  const skills = Array.isArray(ways?.skills) ? ways.skills : [];
  const meta = `used when they fit · ${skills.length} skill${skills.length === 1 ? '' : 's'} · ${(ways?.used ?? 0).toLocaleString('en-US')} of ${(ways?.max ?? 0).toLocaleString('en-US')} characters`;
  const list = skills.length
    ? `<ul class="memory-list">${skills.map(s => skillRowHtml(s, { editing: editing === s.name, confirming: confirming === s.name })).join('')}</ul>`
    : '<p class="memory-empty">Nothing yet. When you correct how Golaam does something for good, it offers to keep it here.</p>';
  return `<div class="memory-group"><div class="memory-head"><h4>How you like things done</h4><span class="memory-meta">${meta}</span></div>${list}</div>`;
}

export function createMemoryPanel({ $root, getWorkspaceId, addError }) {
  let data = null;
  let workspaces = [];
  let workspaceId = null;
  /** The fact being edited, by its text; or 'instructions'. */
  let editing = null;
  /** The row whose Forget is waiting for its second click. */
  let confirming = null;
  let busy = false;
  let note = '';
  /** Why the first read failed, shown in the panel: "Reading memory…" must never be the last word. */
  let loadError = '';

  async function send(request) {
    busy = true;
    render();
    try {
      const res = await fetch('/api/memory', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...request, workspace: workspaceId }),
      }).then(r => r.json());
      if (!res.ok) { addError(res.error || 'Memory could not be changed.'); return false; }
      data = res;
      note = res.change?.message ?? '';
      if (res.change && !res.change.ok) { addError(res.change.message); return false; }
      return true;
    } catch {
      addError('Memory could not be changed.');
      return false;
    } finally {
      busy = false;
      render();
    }
  }

  /** The folder whose notes are on screen, so a failed switch can go back to it. */
  let shownId = null;

  async function load() {
    try {
      const listed = await fetch('/api/workspaces').then(r => r.json());
      // A folder that is gone has no notes to show.
      if (listed.ok) workspaces = listed.workspaces.filter(w => w.exists !== false);
    } catch { /* the default still works */ }
    if (!workspaceId || !workspaces.some(w => w.id === workspaceId)) {
      const current = getWorkspaceId();
      workspaceId = workspaces.some(w => w.id === current) ? current : (workspaces[0]?.id ?? 'golaam');
    }
    try {
      const res = await fetch(`/api/memory?workspace=${encodeURIComponent(workspaceId)}`).then(r => r.json());
      if (res.ok) { data = res; shownId = workspaceId; loadError = ''; }
      else { loadError = res.error || 'Memory could not be read.'; if (data) addError(loadError); workspaceId = shownId ?? workspaceId; }
    } catch {
      loadError = 'Memory could not be read: the server did not answer.';
      if (data) addError(loadError);
      workspaceId = shownId ?? workspaceId;
    }
    render();
  }

  function factRow(fact) {
    const key = `fact:${fact.text}`;
    if (editing === key) {
      return `<li class="memory-row is-editing"><form class="memory-edit" data-fact="${escapeHtml(fact.text)}">` +
        `<input type="text" class="memory-input" value="${escapeHtml(fact.text)}" aria-label="Change this memory" spellcheck="true">` +
        `<button type="submit" class="btn">Save</button><button type="button" class="btn ghost" data-act="cancel">Cancel</button></form></li>`;
    }
    const asking = confirming === key;
    return `<li class="memory-row"><div class="memory-row-text"><span class="memory-fact">${escapeHtml(fact.text)}</span>` +
      `<span class="memory-origin">${escapeHtml(factOrigin(fact))}</span></div>` +
      `<button type="button" class="icon-btn memory-icon" data-act="edit" data-fact="${escapeHtml(fact.text)}" aria-label="Change: ${escapeHtml(fact.text)}" title="Change">${EDIT_ICON}</button>` +
      (asking
        ? `<button type="button" class="btn memory-confirm" data-act="forget-yes" data-fact="${escapeHtml(fact.text)}">Forget it</button>`
        : `<button type="button" class="icon-btn memory-icon" data-act="forget" data-fact="${escapeHtml(fact.text)}" aria-label="Forget: ${escapeHtml(fact.text)}" title="Forget">${FORGET_ICON}</button>`) +
      `</li>`;
  }

  function noteRow(n) {
    const key = `note:${n.line}`;
    const asking = confirming === key;
    const day = shortDay(n.on);
    return `<li class="memory-row"><div class="memory-row-text"><span class="memory-fact">${escapeHtml(n.text)}</span>` +
      `<span class="memory-origin">${day ? `Noted ${escapeHtml(day)}` : 'Noted'}</span></div>` +
      (asking
        ? `<button type="button" class="btn memory-confirm" data-act="forget-note-yes" data-line="${escapeHtml(n.line)}">Forget it</button>`
        : `<button type="button" class="icon-btn memory-icon" data-act="forget-note" data-line="${escapeHtml(n.line)}" aria-label="Forget: ${escapeHtml(n.text)}" title="Forget">${FORGET_ICON}</button>`) +
      `</li>`;
  }

  function instructionsBlock() {
    const text = data.instructions.text;
    const lines = text.trim() ? text.trim().split('\n').length : 0;
    if (editing === 'instructions') {
      return `<form class="memory-instructions-edit"><textarea class="memory-textarea" rows="8" aria-label="Your instructions for every chat" placeholder="How Golaam should work with you. For example: answer briefly; ask before deleting anything.">${escapeHtml(text)}</textarea>` +
        `<div class="memory-actions"><button type="submit" class="btn">Save</button><button type="button" class="btn ghost" data-act="cancel">Cancel</button></div></form>`;
    }
    return `<div class="memory-card"><div class="memory-row-text"><span class="memory-fact">For every chat</span>` +
      `<span class="memory-origin memory-path" title="${escapeHtml(data.instructions.path)}">${escapeHtml(data.instructions.path)} · ${lines ? `${lines} line${lines === 1 ? '' : 's'}` : 'empty'}</span></div>` +
      `<button type="button" class="btn" data-act="edit-instructions">${lines ? 'Edit' : 'Write'}</button></div>`;
  }

  function render() {
    if (!data) {
      $root.innerHTML = loadError
        ? `<p class="memory-off">${escapeHtml(loadError)}</p><div class="memory-actions"><button type="button" class="btn" data-act="retry">Try again</button></div>`
        : '<p class="section-note">Reading memory&hellip;</p>';
      return;
    }
    const { about, work } = data;
    const facts = about.facts.length
      ? `<ul class="memory-list">${about.facts.map(factRow).join('')}</ul>`
      : '<p class="memory-empty">Nothing yet. Tell Golaam something in a chat, or add it here.</p>';
    const notes = work.notes.length
      ? `<ul class="memory-list">${work.notes.map(noteRow).join('')}</ul>`
      : '<p class="memory-empty">No notes for this folder yet.</p>';
    const picker = workspaces.length > 1
      ? `<select class="memory-workspace" aria-label="Which folder's notes">${workspaces.map(w => `<option value="${escapeHtml(w.id)}"${w.id === workspaceId ? ' selected' : ''}>${escapeHtml(w.name)}</option>`).join('')}</select>`
      : `<b>${escapeHtml(workspaces[0]?.name ?? 'Golaam')}</b>`;

    $root.innerHTML =
      (data.enabled ? '' : '<p class="memory-off">Memory is turned off on this machine, so chats are not adding to it. What is here can still be changed.</p>') +
      `<div class="memory-group">` +
        `<div class="memory-head"><h4>About you</h4><span class="memory-meta">every chat, every folder, every model · ${about.used.toLocaleString()} of ${about.max.toLocaleString()} characters</span></div>` +
        facts +
        `<form class="memory-add" data-add="fact"><input type="text" class="memory-input memory-new" placeholder="Remember something about me&hellip;" aria-label="Remember something about me"><button type="submit" class="btn">Remember</button></form>` +
      `</div>` +
      waysHtml(data.ways, { editing: editing?.startsWith('skill:') ? editing.slice(6) : null, confirming: confirming?.startsWith('skill:') ? confirming.slice(6) : null }) +
      `<div class="memory-group">` +
        `<div class="memory-head"><h4>Your instructions</h4><span class="memory-meta">what you write for Golaam to follow</span></div>` +
        instructionsBlock() +
      `</div>` +
      `<div class="memory-group">` +
        `<div class="memory-head"><h4>This workspace</h4>${picker}<span class="memory-meta">notes kept with this folder</span></div>` +
        notes +
        `<form class="memory-add" data-add="note"><input type="text" class="memory-input memory-new" placeholder="Remember something about this folder&hellip;" aria-label="Remember something about this folder"><button type="submit" class="btn">Remember</button></form>` +
      `</div>` +
      `<p class="memory-status" role="status">${escapeHtml(note)}</p>`;

    for (const el of $root.querySelectorAll('button, input, textarea, select')) el.disabled = busy;
    const focus = $root.querySelector('.memory-edit input, .memory-instructions-edit textarea, .memory-skill-edit textarea');
    if (focus && !busy) {
      focus.focus();
      if (focus.tagName === 'INPUT') focus.select();
    }
  }

  $root.addEventListener('click', async event => {
    const button = event.target.closest('button[data-act]');
    if (!button || busy) return;
    const act = button.dataset.act;
    if (act === 'retry') { loadError = ''; render(); await load(); return; }
    if (act === 'edit') { editing = `fact:${button.dataset.fact}`; confirming = null; render(); return; }
    if (act === 'edit-instructions') { editing = 'instructions'; confirming = null; render(); return; }
    if (act === 'cancel') { editing = null; render(); return; }
    if (act === 'forget') { confirming = `fact:${button.dataset.fact}`; render(); $root.querySelector('.memory-confirm')?.focus(); return; }
    if (act === 'forget-note') { confirming = `note:${button.dataset.line}`; render(); $root.querySelector('.memory-confirm')?.focus(); return; }
    if (act === 'forget-yes') { confirming = null; await send({ op: 'forget', fact: button.dataset.fact }); return; }
    if (act === 'forget-note-yes') { confirming = null; await send({ op: 'forgetNote', line: button.dataset.line }); return; }
    // How you like things done (board 5.4).
    if (act === 'edit-skill') { editing = `skill:${button.dataset.skill}`; confirming = null; render(); return; }
    if (act === 'forget-skill') { confirming = `skill:${button.dataset.skill}`; render(); $root.querySelector('.memory-confirm')?.focus(); return; }
    if (act === 'forget-skill-yes') { confirming = null; await send({ op: 'forgetSkill', name: button.dataset.skill }); }
  });

  // A Forget left unanswered goes back to the icon, rather than waiting armed.
  $root.addEventListener('focusout', event => {
    if (confirming && event.target.classList?.contains('memory-confirm') && !$root.contains(event.relatedTarget)) {
      confirming = null;
      render();
    }
  });
  $root.addEventListener('keydown', event => {
    if (event.key === 'Escape' && (editing || confirming)) { editing = null; confirming = null; render(); }
  });

  /** After a change that failed: what was typed goes back where it was, not lost to the redraw. */
  function restore(selector, value) {
    const field = $root.querySelector(selector);
    if (field) field.value = value;
  }

  $root.addEventListener('submit', async event => {
    event.preventDefault();
    const form = event.target;
    if (form.classList.contains('memory-edit')) {
      const text = form.querySelector('input').value;
      if (await send({ op: 'edit', fact: form.dataset.fact, text })) { editing = null; render(); }
      else restore('.memory-edit input', text);
      return;
    }
    if (form.classList.contains('memory-skill-edit')) {
      const when = form.querySelector('input').value;
      const text = form.querySelector('textarea').value;
      if (await send({ op: 'changeSkill', name: form.dataset.skill, when, text })) { editing = null; render(); }
      else { restore('.memory-skill-edit input', when); restore('.memory-skill-edit textarea', text); }
      return;
    }
    if (form.classList.contains('memory-instructions-edit')) {
      const text = form.querySelector('textarea').value;
      if (await send({ op: 'saveInstructions', text })) { editing = null; render(); }
      else restore('.memory-instructions-edit textarea', text);
      return;
    }
    const text = form.querySelector('input')?.value.trim();
    if (!text) return;
    const kind = form.dataset.add;
    if (!(await send({ op: kind === 'note' ? 'rememberNote' : 'remember', text }))) restore(`form[data-add="${kind}"] input`, text);
  });

  $root.addEventListener('change', async event => {
    if (!event.target.classList.contains('memory-workspace')) return;
    workspaceId = event.target.value;
    editing = null;
    confirming = null;
    note = '';
    // Held until the new folder's notes arrive: the old ones under the new name would mislead.
    busy = true;
    render();
    try { await load(); } finally { busy = false; render(); }
  });

  return {
    /** Called when the Memory tab opens: always a fresh read, since a chat may have remembered something since. */
    drawMemory() {
      // The folder of the chat being had now, each time the tab is opened.
      workspaceId = null;
      loadError = '';
      editing = null;
      confirming = null;
      note = '';
      render();
      return load();
    },
  };
}
