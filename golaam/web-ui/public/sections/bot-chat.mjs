// ─────────────────────────────────────────────────────────────────────────────
// Golaam-Web in a bot's chat, or a group's: the top bar, the answers, the room
// ─────────────────────────────────────────────────────────────────────────────
// Board "golaam-next: Bots and dictation" 2-3 (OK'd 2026-10-02), Hermes' Bot
// Mode on golaam-next:
//   a bot's chat   its ONE chat (chat id bot_<name>, routes/bots.mjs): the top
//                  bar says who ("Reya · Researcher ▾": switch bot, back to
//                  your chats), the pickers are locked to the bot's model when
//                  it has one, "Tidy up chat" replaces + New chat (it never
//                  starts over), its routines sit beside it, its answers wear
//                  its face, and a message from another bot shows who sent it.
//   a group        the room (routes/bot-rooms.mjs): its bots' faces in the top
//                  bar, Mode only (each bot answers on its own model), every
//                  line as its bot, "Round 1 of 3", "Noor passed this round",
//                  "needs you", the room settling; @ names one bot.
// chat.js keeps the one send path and the transcript; this module decides what
// a turn carries (botFields) and draws what is a bot's.
// ─────────────────────────────────────────────────────────────────────────────

import { escapeHtml, renderMarkdown } from '../chat-format.mjs';
import { botLabel, faceHtml } from './bots.mjs';
import { enhanceSelect } from './listbox.mjs';
import { attachMenu } from './popup.mjs';
import { everyText, shortWhen } from './scheduled.mjs';

/** "Message from Reya (@reya): text" (golaam/bots/talk.mjs handoffPrefix). */
const HANDOFF_RE = /^Message from ([^(\n]+?) \(@([a-z0-9][a-z0-9_-]*)\):\s*/i;

const SETTLED = {
  quiet: 'A round where every bot passed: the room settles until you write. Up to 3 rounds and 10 messages per message you send; @everyone asks all.',
  cap: 'Ten replies: the room rests here until you write.',
  rounds: 'Three rounds: the room rests here until you write.',
};

/**
 * @param {object} page  what chat.js hands over: the transcript's drawing
 *   (addAssistantWrap, addUserMessage, appendAssistantText, finishAnswer,
 *   showThinking, hideThinking, replayTranscript, addNotice, addError,
 *   scrollToBottom), the pickers and their loader, the composer, the top
 *   bar's own buttons, the token, getBots (the roster) and showSection.
 */
/**
 * Golaam's "Keeping an eye out" card (board "One Golaam", step 1): on or off, what it reads, how often
 * and when, when it last looked and looks next, the briefing; Look now; Settings (Settings › Background).
 * heartbeat: /api/activity/scheduled's; mail: /api/activity/mail's.
 */
export function eyeCardHtml(heartbeat, mail, now = Date.now()) {
  const on = Boolean(heartbeat?.enabled);
  const settings = '<button type="button" class="btn ghost sm" data-open-settings="background">Settings</button>';
  if (!on) {
    return `<div class="bot-eye"><div class="bot-eye-head"><b>Keeping an eye out</b><span class="apps-track-pill">off</span></div><p class="bot-dim">Golaam is not keeping an eye out. Turn it on to have your mail, what you track and your list looked at every few hours.</p><div class="bot-routine-actions">${settings}</div></div>`;
  }
  const hours = heartbeat.activeHours ? `${heartbeat.activeHours.start}–${heartbeat.activeHours.end}` : '';
  const reads = [mail?.account?.address ? `Your mail (${escapeHtml(mail.account.address)})` : 'Your mail: not set', 'what you track', 'your list'].join(', ');
  const last = heartbeat.schedule?.state?.lastRunAt;
  const next = heartbeat.schedule?.nextRunAt;
  const when = [everyText(heartbeat.everyMinutes), hours, last ? `looked ${escapeHtml(shortWhen(last, now))}` : 'not looked yet', next ? `next ${escapeHtml(shortWhen(next, now))}` : ''].filter(Boolean).join(' · ');
  const brief = heartbeat.briefing?.enabled ? `Daily briefing at ${escapeHtml(heartbeat.briefing.at)}, on days with something to say` : 'No daily briefing';
  return `<div class="bot-eye"><div class="bot-eye-head"><b>Keeping an eye out</b><span class="apps-track-pill is-on">on</span></div><p class="bot-dim">${reads} · ${when}</p><p class="bot-dim">${brief}</p><div class="bot-routine-actions"><button type="button" class="btn sm" data-eye-now>Look now</button>${settings}</div></div>`;
}

/**
 * The Routines chip above the message box (board "Titles, panel, theme", 2026-11-26, item 2; round 2, B):
 * the panel beside a bot's chat starts closed, and "Show routines" opens it ("Hide routines" while open),
 * the way a Studio project's chip shows its work. On Golaam's own chat a pill says whether Golaam is
 * keeping an eye out (eyeOn true/false); another bot's has none (undefined).
 */
export function routinesButtonHtml(eyeOn, open = false) {
  const words = `<span>${open ? 'Hide' : 'Show'} <b>routines</b></span>`;
  if (eyeOn === undefined) return words;
  return `${words}<span class="apps-track-pill${eyeOn ? ' is-on' : ''}">eye ${eyeOn ? 'on' : 'off'}</span>`;
}

/** Open or closed, kept on this computer (it was always open, and every chat was narrower for it). */
export const ROUTINES_OPEN_KEY = 'golaamRoutinesOpen';
export function routinesOpen(store = globalThis.localStorage) {
  try { return store?.getItem(ROUTINES_OPEN_KEY) === '1'; } catch { return false; }
}

export function createBotChat(page) {
  const {
    token, $messages, $input, $providerSelect, $modelSelect, $modelControl, $newChatGroup, $workspaceBar,
    addAssistantWrap, addUserMessage, appendAssistantText, finishAnswer, showThinking, hideThinking, restAnswer,
    replayTranscript, addNotice, addError, scrollToBottom, loadModels, getBots, refreshBots, showSection, onLeave, restorePlaceholder,
  } = page;
  const $chip = document.getElementById('bot-chip');
  const $chipBtn = document.getElementById('bot-chip-btn');
  const $chipMenu = document.getElementById('bot-chip-menu');
  const $tidy = document.getElementById('tidy-chat');
  const $routines = document.getElementById('bot-routines');
  const $routinesBar = document.getElementById('routines-bar');
  const $routinesBtn = document.getElementById('bot-routines-btn');
  let eyeFor = null; // the bot eyeOn was read for
  let eyeOn; // Golaam's chat: whether it keeps an eye out (the chip's pill); undefined for another bot
  const $providerControl = $providerSelect.closest('.control');

  let bot = null;    // the bot whose chat this is
  let group = null;  // { name, members: [bot] } when this is a group's room
  let saved = null;  // the pickers as they were before

  const json = async (url, init) => {
    const res = await fetch(url, init);
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.ok === false) throw new Error(data.message || data.error || `HTTP ${res.status}`);
    return data;
  };
  const bots = () => getBots()?.bots ?? [];
  const byName = name => bots().find(b => b.name === name);

  // ---------- the top bar ----------

  function lockPickers(model) {
    saved ??= { provider: $providerSelect.value, model: $modelSelect.value };
    const lock = (select, value, label) => {
      if (![...select.options].some(o => o.value === value)) select.add(new Option(label, value));
      select.value = value;
      select.disabled = true;
      enhanceSelect(select).refresh();
      select.closest('.control')?.classList.add('locked');
      select.closest('.control')?.setAttribute('title', `${botLabel(bot)} uses ${model.provider} · ${model.model}. To change it, edit ${botLabel(bot)} in Bots.`);
    };
    lock($providerSelect, model.provider, model.provider);
    lock($modelSelect, model.model, model.model);
  }

  function unlockPickers() {
    for (const select of [$providerSelect, $modelSelect]) {
      select.disabled = false;
      select.closest('.control')?.classList.remove('locked');
      select.closest('.control')?.removeAttribute('title');
    }
    if (saved) {
      $providerSelect.value = saved.provider;
      saved = null;
      loadModels?.();
    }
    enhanceSelect($providerSelect).refresh();
    enhanceSelect($modelSelect).refresh();
  }

  function setChip(html) {
    $chipBtn.innerHTML = html;
    $chip.hidden = false;
  }

  function chipMenu() {
    $chipMenu.innerHTML = '';
    const item = (html, run) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'bot-menu-item';
      b.setAttribute('role', 'menuitem');
      b.innerHTML = html;
      b.addEventListener('click', () => { chip.close(); run(); });
      $chipMenu.appendChild(b);
    };
    for (const b of bots()) if (!bot || b.name !== bot.name) item(`${faceHtml(b, { size: 18, token })}${escapeHtml(botLabel(b))}${b.title ? ` <span class="bot-dim">· ${escapeHtml(b.title)}</span>` : ''}`, () => openBot(b.name));
    const rule = document.createElement('div');
    rule.className = 'bot-menu-rule';
    $chipMenu.appendChild(rule);
    item('All bots', () => { showSection('bots'); railFor(null); });
    item('Back to your chats', () => leave());
  }
  // The one pop-up (popup.mjs, board "One look, one road", B): a press away or Esc closes it.
  const chip = attachMenu({ button: $chipBtn, menu: $chipMenu, onOpen: async () => chipMenu() });

  /** The rail in a bot's chat or a group's: Bots is where you are (board 2). */
  function railFor(inBots) {
    document.body.classList.toggle('in-bot-chat', !!inBots);
  }

  // ---------- a bot's answers, and a bot writing to it ----------

  /** A bot's face and name on an answer drawn by the transcript. */
  function dress(wrap, who, { working = false } = {}) {
    if (!wrap || !who) return wrap;
    const avatar = wrap.querySelector('.avatar');
    // Golaam's face is the orb every answer already wears.
    if (avatar && !(who.isDefault || who.name === 'golaam')) {
      avatar.className = 'avatar bot-avatar';
      avatar.innerHTML = faceHtml(who, { size: 26, token, working });
    }
    const role = wrap.querySelector('.role');
    if (role) role.innerHTML = `${escapeHtml(botLabel(who))}${who.title ? ` <span class="bot-title">· ${escapeHtml(who.title)}</span>` : ''}`;
    return wrap;
  }

  /** A message another bot sent into this chat: shown as that bot's, not the user's. */
  function dressHandoff(wrap) {
    const content = wrap.querySelector('.content');
    const m = HANDOFF_RE.exec(content?.textContent ?? '');
    if (!m) return;
    const from = byName(m[2].toLowerCase()) ?? { name: m[2].toLowerCase(), face: {} };
    wrap.classList.add('from-bot');
    const avatar = wrap.querySelector('.avatar');
    if (avatar) avatar.innerHTML = faceHtml(from, { size: 26, token });
    const role = wrap.querySelector('.role');
    if (role) role.textContent = `${botLabel(from)}, to ${botLabel(bot)}`;
    content.innerHTML = renderMarkdown(content.textContent.slice(m[0].length));
  }

  function dressAll() {
    if (!bot) return;
    for (const wrap of $messages.querySelectorAll('.message.assistant')) dress(wrap, bot);
    for (const wrap of $messages.querySelectorAll('.message.user')) dressHandoff(wrap);
  }

  // ---------- entering and leaving ----------

  function emptyFor(who) {
    $messages.innerHTML = `<div class="empty-state"><div class="eyebrow">${escapeHtml(botLabel(who))}${who.title ? ` · ${escapeHtml(who.title)}` : ''}</div><h1>${escapeHtml(who.description || `Talk to ${botLabel(who)}.`)}</h1><p>One chat that never starts over. Name another bot with @ to hand it a job.</p></div>`;
  }

  /** Open a bot's one chat (Hermes: click a row). Returns its chat id. */
  async function openBot(name) {
    let fresh;
    try { fresh = (await json(`/api/bots/${encodeURIComponent(name)}`)).bot; }
    catch (err) { addError(err.message); return null; }
    leaveRoom();
    bot = fresh;
    showSection('chat');
    railFor(true);
    setChip(`${faceHtml(bot, { size: 26, token })}<span><b>${escapeHtml(botLabel(bot))}</b>${bot.title ? ` <span class="bot-dim">· ${escapeHtml(bot.title)}</span>` : ''}</span><span class="bot-dim">▾</span>`);
    if (bot.model) lockPickers(bot.model);
    else unlockPickers();
    $providerControl.hidden = false;
    $modelControl.hidden = false;
    $newChatGroup.hidden = true;
    $tidy.hidden = false;
    if ($workspaceBar) $workspaceBar.hidden = true;
    $input.placeholder = `Message ${botLabel(bot)}…   (@name hands a job to another bot)`;
    $messages.innerHTML = '';
    let shown = false;
    if (bot.chat) {
      try {
        const res = await json(`/api/sessions/transcript?id=${encodeURIComponent(bot.chat)}`);
        if (res.entries?.length) { replayTranscript(res.entries); shown = true; }
      } catch { /* a chat that cannot be read starts empty */ }
    }
    if (!shown) emptyFor(bot);
    // Board 2: what this chat is, and whose model answers.
    addNotice(`One continuous chat with ${botLabel(bot)}. It never starts over: “Tidy up chat” shortens what ${botLabel(bot)} carries; the chat stays.`);
    if (bot.model) addNotice(`${botLabel(bot)} uses ${bot.model.model}. To change it, edit ${botLabel(bot)} in Bots.`);
    dressAll();
    showRoutines();
    scrollToBottom?.();
    $input.focus();
    return `bot_${bot.name}`;
  }

  function leaveRoom() {
    group = null;
  }

  /** Back to Golaam's ordinary chats. */
  function leave() {
    bot = null;
    group = null;
    $chip.hidden = true;
    $tidy.hidden = true;
    $newChatGroup.hidden = false;
    $providerControl.hidden = false;
    $modelControl.hidden = false;
    if ($workspaceBar) $workspaceBar.hidden = false;
    restorePlaceholder?.();
    unlockPickers();
    hideRoutines();
    railFor(null);
    onLeave?.();
  }

  $tidy.addEventListener('click', async () => {
    if (!bot) return;
    $tidy.disabled = true;
    try {
      await json(`/api/bots/${encodeURIComponent(bot.name)}/tidy`, { method: 'POST' });
      addNotice(`Tidied up: ${botLabel(bot)} now carries a summary of the chat so far. The chat stays.`);
    } catch (err) { addError(err.message); }
    $tidy.disabled = false;
  });

  // ---------- its routines (board 2) ----------
  // Golaam's own panel opens with what it is keeping an eye on (board "One Golaam", step 1).

  // The panel is open only when the person opened it (routinesOpen); the chip is there in every bot's chat.
  function placeRoutines() {
    const open = Boolean(bot) && routinesOpen();
    $routines.hidden = !open;
    document.body.classList.toggle('with-routines', open);
    $routinesBtn.innerHTML = routinesButtonHtml(eyeOn, open);
    $routinesBtn.setAttribute('aria-pressed', String(open));
  }

  function hideRoutines() {
    $routines.hidden = true;
    $routinesBar.hidden = true;
    document.body.classList.remove('with-routines');
  }

  $routinesBtn.addEventListener('click', () => {
    try { localStorage.setItem(ROUTINES_OPEN_KEY, routinesOpen() ? '0' : '1'); } catch { /* kept for this visit only */ }
    placeRoutines();
  });

  async function showRoutines() {
    if (!bot) return hideRoutines();
    if (bot.name !== eyeFor) { eyeOn = undefined; eyeFor = bot.name; }
    $routinesBar.hidden = false;
    placeRoutines();
    const name = bot.name;
    let list = [];
    try { list = (await json(`/api/bots/${encodeURIComponent(name)}/routines`)).routines ?? []; }
    catch (err) { $routines.innerHTML = `<p class="bot-dim">${escapeHtml(err.message)}</p>`; return; }
    if (!bot || bot.name !== name) return;
    let eye = '';
    if (bot.isDefault) {
      const [scheduled, mail] = await Promise.all([json('/api/activity/scheduled').catch(() => null), json('/api/activity/mail').catch(() => null)]);
      if (!bot || bot.name !== name) return;
      eye = eyeCardHtml(scheduled?.heartbeat, mail);
      eyeOn = Boolean(scheduled?.heartbeat?.enabled);
    }
    placeRoutines();
    $routines.innerHTML = eye + `
      <div class="bot-routines-head"><b>${escapeHtml(botLabel(bot))}'s routines</b><button type="button" class="btn sm bot-routine-new">+ New</button></div>
      ${list.map(r => `<div class="bot-routine" data-id="${escapeHtml(r.id)}"><b>${escapeHtml(r.title)}</b><span>${escapeHtml(r.when ?? '')}${r.enabled === false ? ' · paused' : ''}</span>${r.state?.runs?.[0]?.summary ? `<span>Last run: ${escapeHtml(r.state.runs[0].summary)}</span>` : ''}<div class="bot-routine-actions"><button type="button" class="btn sm" data-act="run">Run now</button><button type="button" class="btn sm" data-act="${r.enabled === false ? 'resume' : 'pause'}">${r.enabled === false ? 'Resume' : 'Pause'}</button><button type="button" class="btn sm" data-act="remove">Remove</button></div></div>`).join('')}
      ${list.length ? '' : '<p class="bot-dim">No routines yet. Ask in the chat ("every Monday at 9, …") or press + New.</p>'}
      <p class="bot-dim">Routines are the same Schedules as in Activity, marked as ${escapeHtml(botLabel(bot))}'s. Each run lands in this chat.</p>`;
    $routines.querySelector('.bot-routine-new').addEventListener('click', () => newRoutineForm());
    $routines.querySelector('[data-eye-now]')?.addEventListener('click', async event => {
      event.currentTarget.disabled = true;
      try { await json('/api/activity/schedules/s_heartbeat/run', { method: 'POST' }); }
      catch (err) { addError(err.message); }
      showRoutines();
    });
    for (const btn of $routines.querySelectorAll('[data-act]')) {
      btn.addEventListener('click', async () => {
        const id = btn.closest('.bot-routine').dataset.id;
        if (btn.dataset.act === 'remove' && !window.confirm('Remove this routine? It will not run again.')) return;
        try {
          await json(`/api/activity/schedules/${encodeURIComponent(id)}/${btn.dataset.act}`, { method: 'POST' });
          showRoutines();
        } catch (err) { addError(err.message); }
      });
    }
  }

  /** "+ New": what it does and when; it runs as this bot. */
  function newRoutineForm() {
    if ($routines.querySelector('.bot-routine-form')) return;
    const form = document.createElement('div');
    form.className = 'bot-routine-form';
    form.innerHTML = `
      <label class="bot-lbl">Title<input class="bot-inp" data-f="title" placeholder="e.g. AI news digest"></label>
      <label class="bot-lbl">What each run does<textarea class="bot-inp" data-f="instructions" rows="3" placeholder="e.g. Summarise this week's AI news with sources"></textarea></label>
      <label class="bot-lbl">When<select class="bot-inp" data-f="when">
        <option value="0 9 * * *">Every day at 9:00</option>
        <option value="0 9 * * 1">Mondays at 9:00</option>
        <option value="0 9 * * 1-5">Weekdays at 9:00</option>
        <option value="0 * * * *">Every hour</option>
        <option value="0 18 * * 5">Fridays at 18:00</option>
      </select></label>
      <div class="bot-routine-actions"><button type="button" class="btn sm primary" data-f="save">Set it up</button><button type="button" class="btn sm" data-f="cancel">Cancel</button></div>`;
    $routines.querySelector('.bot-routines-head').after(form);
    form.querySelector('[data-f="cancel"]').addEventListener('click', () => form.remove());
    form.querySelector('[data-f="save"]').addEventListener('click', async () => {
      const value = f => form.querySelector(`[data-f="${f}"]`).value.trim();
      if (!value('title') || !value('instructions')) { addError('A routine needs a title and what each run does.'); return; }
      try {
        await json(`/api/bots/${encodeURIComponent(bot.name)}/routines`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ title: value('title'), instructions: value('instructions'), cron: value('when') }) });
        showRoutines();
      } catch (err) { addError(err.message); }
    });
  }

  // ---------- a group's room (board 3) ----------

  /** @names in a line, lit as the board draws them. */
  function lightMentions(root) {
    if (!root) return;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const found = [];
    while (walker.nextNode()) {
      const node = walker.currentNode;
      if (/@[a-z0-9][a-z0-9_-]*/i.test(node.nodeValue) && !node.parentElement.closest('code, pre, a, .mention')) found.push(node);
    }
    for (const node of found) {
      const frag = document.createDocumentFragment();
      let last = 0;
      for (const m of node.nodeValue.matchAll(/(^|\s)(@[a-z0-9][a-z0-9_-]*)/gi)) {
        const at = m.index + m[1].length;
        frag.append(node.nodeValue.slice(last, at));
        const span = document.createElement('span');
        span.className = 'mention';
        span.textContent = m[2];
        frag.append(span);
        last = at + m[2].length;
      }
      frag.append(node.nodeValue.slice(last));
      node.replaceWith(frag);
    }
  }

  /** The user's newest line in the room, its @names lit. */
  function lightLastUser() {
    lightMentions([...$messages.querySelectorAll('.message.user .content')].at(-1));
  }

  function roomLine(entry) {
    if (entry.from.kind === 'user') {
      addUserMessage(entry.text, []);
      lightLastUser();
      return;
    }
    const who = byName(entry.from.name) ?? { name: entry.from.name, face: {} };
    const wrap = dress(addAssistantWrap(), who);
    // Board 3: the model on the name line ("Kit · Coder · its model").
    const model = who.model?.model;
    if (model) wrap.querySelector('.role')?.insertAdjacentHTML('beforeend', ` <span class="bot-title">· ${escapeHtml(model)}</span>`);
    const body = wrap.querySelector('.body');
    appendAssistantText(body, entry.text);
    finishAnswer(wrap, {});
    lightMentions(body);
    restAnswer?.(wrap);
    if (/@user\b/i.test(entry.text)) quiet(`${botLabel(who)} needs you`, 'bot-needs-call');
  }

  function quiet(text, cls = 'bot-quiet') {
    const inner = $messages.querySelector('.messages-inner') ?? $messages;
    const el = document.createElement('div');
    el.className = cls;
    el.textContent = text;
    inner.appendChild(el);
    scrollToBottom?.();
  }

  /** Open a group's room: its log, its bots in the top bar; "needs you" is read. */
  async function openGroup(name) {
    let room;
    try { room = await json(`/api/bots/groups/${encodeURIComponent(name)}`); }
    catch (err) { addError(err.message); return; }
    bot = null;
    hideRoutines();
    const members = room.members.map(byName).filter(Boolean);
    group = { name, members };
    showSection('chat');
    // Board 3: Chat stays lit for a group's room.
    railFor(null);
    unlockPickers();
    setChip(`<span class="bot-stack">${members.slice(0, 4).map(m => faceHtml(m, { size: 22, token })).join('')}</span><span><b>${escapeHtml(name)}</b> <span class="bot-dim">· ${members.length} bots</span></span><span class="bot-dim">▾</span>`);
    $providerControl.hidden = true;
    $modelControl.hidden = true;
    // Board 3: + New chat stays; it leaves the room for a chat of your own.
    $newChatGroup.hidden = false;
    $tidy.hidden = true;
    if ($workspaceBar) $workspaceBar.hidden = true;
    $input.placeholder = 'Message the group…   (@name asks one bot, @everyone all)';
    $messages.innerHTML = '';
    if (!room.log.length) $messages.innerHTML = `<div class="empty-state"><div class="eyebrow">${escapeHtml(name)}</div><h1>${escapeHtml(members.map(botLabel).join(', '))}</h1><p>Write to the group: each bot answers or passes, up to three rounds. @ one to ask just them.</p></div>`;
    for (const entry of room.log) roomLine(entry);
    if (members.length < 2) addNotice(`A group chat needs 2 to 6 bots; ${name} has ${members.length}. Move another bot here in Bots.`);
    fetch(`/api/bots/groups/${encodeURIComponent(name)}/seen`, { method: 'POST' }).then(() => refreshBots?.()).catch(() => {});
    $input.focus();
  }

  /**
   * The user's message to the group, and the rounds after it, as they happen.
   * `signal` is the page's Stop. Resolves when the room settles or stops.
   */
  async function sendToGroup(text, { provider, model, permissionMode, signal }) {
    const name = group.name;
    let wrap = null;
    lightLastUser();
    const res = await fetch(`/api/bots/groups/${encodeURIComponent(name)}/send`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, signal,
      body: JSON.stringify({ text, provider, model, permissionMode }),
    });
    if (!res.ok || !res.body) { addError(`HTTP ${res.status}`); return; }
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buf = '';
    const handle = (event, data) => {
      if (event === 'entry') {
        if (wrap) { wrap.remove(); wrap = null; }
        if (data.from.kind !== 'user') roomLine(data);
      } else if (event === 'round') {
        quiet(`Round ${data.round} of ${data.of}`);
      } else if (event === 'thinking') {
        const who = byName(data.member) ?? { name: data.member, face: {} };
        if (wrap) wrap.remove();
        wrap = dress(addAssistantWrap({ live: true }), who, { working: true });
        showThinking(wrap.querySelector('.body'), `${botLabel(who)} is thinking`);
      } else if (event === 'pass') {
        if (wrap) { wrap.remove(); wrap = null; }
        quiet(`${botLabel(byName(data.member) ?? { name: data.member })} passed this round`);
      } else if (event === 'settled') {
        quiet(SETTLED[data.reason] ?? SETTLED.quiet);
      } else if (event === 'error') {
        if (wrap) { wrap.remove(); wrap = null; }
        addError(data.message || 'The group could not answer.');
      } else if (event === 'done') {
        if (wrap) { wrap.remove(); wrap = null; }
        if (data.stopped) quiet('Stopped.');
      }
    };
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        const chunks = buf.split('\n\n');
        buf = chunks.pop() ?? '';
        for (const chunk of chunks) {
          let event = 'message';
          let data = '';
          for (const line of chunk.split('\n')) {
            if (line.startsWith('event: ')) event = line.slice(7).trim();
            else if (line.startsWith('data: ')) data += line.slice(6);
          }
          if (data) { try { handle(event, JSON.parse(data)); } catch { /* one bad line */ } }
        }
      }
    } finally {
      if (wrap) { hideThinking(wrap.querySelector('.body')); wrap.remove(); }
      refreshBots?.();
    }
  }

  function stopGroup() {
    if (group) fetch(`/api/bots/groups/${encodeURIComponent(group.name)}/stop`, { method: 'POST' }).catch(() => {});
  }

  return {
    openBot, openGroup, leave, dress, dressAll, sendToGroup, stopGroup, showRoutines,
    /** What a message carries in a bot's chat. */
    botFields: () => (bot ? { bot: bot.name } : {}),
    current: () => (group ? { kind: 'group', name: group.name, members: group.members } : bot ? { kind: 'bot', bot } : null),
    /** Whose face an answer being written now wears (null: Golaam's orb). */
    answerer: () => bot,
  };
}
