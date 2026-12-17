// ─────────────────────────────────────────────────────────────────────────────
// Golaam-Web's conversation: messages, streamed replies, tool runs, and what they made
// ─────────────────────────────────────────────────────────────────────────────
// Moved out of chat.js (One Road, step 4). chat.js reads a turn's event stream
// and calls these to draw it: your message, the reply typed out smoothly, each
// run of tool calls folded into one line, an Edit shown as a diff, and the
// pictures and videos a tool made, placed after its run. The copy buttons'
// one listener, and the neutral notice line ("Stopped.", "Mode: …"), are here too.
//
// It is handed the message column and the page's token (pictures and videos
// carry it in their URLs). It gets back the thirteen calls chat.js makes.
// ─────────────────────────────────────────────────────────────────────────────
import {
  escapeHtml,
  renderMarkdown,
} from '../chat-format.mjs';
import { answerAvatar, answerMeta, describeStep, drawToolView, fillToolView, formatDuration, runSummary, speechChunks, speechGroups, STEP_ICONS } from '../tool-views.mjs';
import { TIDIED } from './context.mjs';
import { drawDeskFacts } from './desk-facts.mjs';
import { formCardHtml, parseFilled } from './form-fill.mjs';
import { madeCardHtml, parseMade } from './made-document.mjs';
import { oneTimeAddress } from '../page-token.mjs';

/** The role line of what Golaam said by itself at its desk (board "One Golaam", step 1). */
export const DESK_ROLE = 'golaam · keeping an eye out';

const PHONE_ICON = '<svg viewBox="0 0 24 24" width="11" height="11" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 2L11 13"/><path d="M22 2l-7 20-4-9-9-4 20-7z"/></svg>';

/** Draws the conversation into the message column. */
export function createTranscript({ $messages, token: TOKEN, isAnswering, hints }) {
  // ---------- following the conversation (canvas "Golaam-Web, one look", board 6) ----------
  // It follows new text only while you are at the bottom. Scrolled up to read,
  // it stays put and a button brings you back. Every write used to set
  // scrollTop, once per streamed word, on a scroller with smooth scrolling: a
  // new glide each word, so reading upward was impossible and it stuttered. Now
  // at most one jump per frame, instant; sending or opening a chat always goes down.
  const FOLLOW_PX = 64;
  let following = true;
  let queued = false;
  let jumpTimer = null;
  // The button's glide down: while it runs the page is not at the bottom yet, so it is not "scrolled up".
  let gliding = false;
  const $jump = document.createElement('button');
  $jump.type = 'button';
  $jump.className = 'jump-latest';
  $jump.hidden = true;
  document.body.append($jump);

  const nearBottom = () => $messages.scrollHeight - $messages.scrollTop - $messages.clientHeight <= FOLLOW_PX;
  // You leave the bottom only by moving up. A scroll the page made itself is
  // reported a frame later, when more text may already have arrived below: judged
  // by the distance alone, that read as "scrolled up" and following stopped.
  let lastTop = 0;
  $messages.addEventListener('scroll', () => {
    const top = $messages.scrollTop;
    if (!gliding) {
      if (nearBottom()) {
        following = true;
        hideJump();
      } else if (top < lastTop - 2) {
        following = false;
      }
    }
    lastTop = top;
  }, { passive: true });
  $messages.addEventListener('scrollend', () => {
    if (!gliding) return;
    gliding = false;
    // What arrived during the glide: the rest of the way, at once.
    following = true;
    $messages.scrollTo({ top: $messages.scrollHeight, behavior: 'instant' });
  });

  /** Where the button sits: centred on the conversation, just above the composer. */
  function placeJump() {
    // Nothing below any more (a new chat, another one opened, the answer is on screen): gone.
    if (nearBottom()) {
      following = true;
      hideJump();
      return;
    }
    const column = $messages.getBoundingClientRect();
    const composer = document.getElementById('composer')?.getBoundingClientRect();
    $jump.style.left = `${Math.round(column.left + column.width / 2)}px`;
    $jump.style.bottom = `${Math.round(innerHeight - (composer?.top ?? innerHeight) + 10)}px`;
    const answering = Boolean(isAnswering?.());
    $jump.classList.toggle('is-answering', answering);
    $jump.innerHTML = `<span class="jump-dot" aria-hidden="true"></span>${answering ? 'Golaam is answering' : 'Newer below'} <span aria-hidden="true">↓</span>`;
  }
  function showJump() {
    if (!$jump.hidden) return placeJump();
    placeJump();
    if (following) return;
    $jump.hidden = false;
    // While it shows: its words follow the answer, and its place the composer's height.
    jumpTimer = setInterval(placeJump, 600);
  }
  function hideJump() {
    if ($jump.hidden) return;
    $jump.hidden = true;
    clearInterval(jumpTimer);
  }
  $jump.addEventListener('click', () => {
    following = true;
    gliding = true;
    hideJump();
    $messages.scrollTo({ top: $messages.scrollHeight, behavior: 'smooth' });
    // A browser without scrollend, or a glide cut short: never stuck gliding.
    setTimeout(() => { gliding = false; }, 1200);
  });

  /** Down to the newest, if you are there already (or `force`: you sent, or opened a chat). */
  function scrollToBottom(force = false) {
    if (force === true) {
      following = true;
      hideJump();
    }
    if (!following) {
      showJump();
      return;
    }
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => {
      queued = false;
      if (following && !gliding) $messages.scrollTo({ top: $messages.scrollHeight, behavior: 'instant' });
    });
  }
  function clearEmptyState() {
    const e = $messages.querySelector('.empty-state');
    if (e) e.remove();
  }

  // ---------- message rendering ----------
  function ensureMessagesInner() {
    let inner = $messages.querySelector('.messages-inner');
    if (!inner) {
      inner = document.createElement('div');
      inner.className = 'messages-inner';
      $messages.appendChild(inner);
    }
    return inner;
  }

  /**
   * Copy control for a whole message.
   *
   * An icon rather than a "Copy" label: it sits on every turn, and a word
   * repeated down the column competes with the conversation. It stays invisible
   * until the message is hovered or the button is focused (see .msg-copy in the
   * stylesheet), so the reading surface is unchanged until you reach for it —
   * but focus-visible keeps it reachable by keyboard, which opacity alone would
   * have taken away.
   */
  const COPY_BUTTON = `
      <button class="msg-copy" type="button" title="Copy message" aria-label="Copy message">
        <svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true">
          <rect x="9" y="9" width="11" height="11" rx="2" fill="none" stroke="currentColor" stroke-width="2"/>
          <path d="M5 15V5a2 2 0 012-2h8" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>
        </svg>
        <svg class="tick" viewBox="0 0 24 24" width="14" height="14" aria-hidden="true">
          <path d="M5 13l4 4L19 7" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>
        </svg>
      </button>`;

  /**
   * What a message says, as you read it: its text blocks, not the tool runs
   * folded between them. innerText keeps the line breaks textContent drops, and
   * skips what is not displayed; .is-copying (style.css) hides a code block's
   * language label and Copy button for that moment.
   */
  function messageText(message) {
    message.classList.add('is-copying');
    try {
      return [...message.querySelectorAll('.content')].map(c => c.innerText.trim()).filter(Boolean).join('\n\n');
    } finally {
      message.classList.remove('is-copying');
    }
  }

  // Delegated once on the container: code blocks are re-rendered on every
  // streamed delta, so per-button listeners would be attached and discarded
  // hundreds of times per reply.
  document.addEventListener('click', e => {
    const btn = e.target.closest?.('.code-copy, .msg-copy');
    if (!btn) return;

    const isMessage = btn.classList.contains('msg-copy');
    // A message copy takes the rendered TEXT, not innerHTML: what the user sees
    // is prose, and pasting markup into a chat or an editor is never what they
    // meant. Code blocks inside come through as their own text, which is right.
    const message = isMessage ? btn.closest('.message') : null;
    const source = isMessage
      ? message?.querySelector('.content')
      : btn.closest('.code-block')?.querySelector('code');
    if (!source) return;
    const text = isMessage ? messageText(message) : source.textContent ?? '';

    const idle = isMessage ? '' : 'Copy';
    const flash = (label, ok) => {
      if (!isMessage) btn.textContent = label;
      btn.classList.toggle('copied', ok);
      btn.setAttribute('aria-label', ok ? 'Copied' : 'Copy failed');
      setTimeout(() => {
        if (!isMessage) btn.textContent = idle;
        btn.classList.remove('copied');
        // Back to its own name: "Copy message" on a message's icon; none on a
        // code block's button, whose text ("Copy") names it.
        if (isMessage) btn.setAttribute('aria-label', 'Copy message');
        else btn.removeAttribute('aria-label');
      }, 1400);
    };
    // `.catch` is not optional here: clipboard writes reject for reasons the user
    // cannot see (an unfocused document, a denied permission), and without this
    // the button silently does nothing and reads as broken.
    Promise.resolve(navigator.clipboard?.writeText(text.trim()))
      .then(() => flash('Copied', true))
      .catch(() => flash(isMessage ? '' : 'Press Ctrl+C', false));
  });

  // A code block's wrap switch (board 15): long lines wrap instead of scrolling sideways.
  document.addEventListener('click', e => {
    const btn = e.target.closest?.('.code-wrap');
    if (!btn) return;
    const on = btn.closest('.code-block')?.classList.toggle('is-wrapped') ?? false;
    btn.setAttribute('aria-pressed', String(on));
  });

  // ---------- under each message (board 13B) ----------
  // An answer ends with a quiet line: which model said it and how long it took.
  // Pointing at it shows Copy and Read aloud; your own message shows Copy and
  // Edit and send again.
  const READ_BUTTON = `
        <button class="msg-read" type="button" title="Read aloud" aria-label="Read aloud" aria-pressed="false">
          <svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M11 5L6 9H3v6h3l5 4z"/><path d="M15.5 8.5a5 5 0 0 1 0 7M18.5 5.5a9 9 0 0 1 0 13"/></svg>
        </button>`;
  const EDIT_BUTTON = `
        <button class="msg-edit" type="button" title="Edit and send again" aria-label="Edit and send again">
          <svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/></svg>
        </button>`;

  /** The turn is over, however it ended: the answer's orb stops breathing (board 24). */
  function restAnswer(wrap) {
    wrap?.querySelector('.avatar')?.classList.remove('is-live');
  }

  /** The line under an answer, once its turn is over: the model that said it and how long it took. */
  function finishAnswer(wrap, { model, ms } = {}) {
    const meta = wrap?.querySelector('.msg-meta');
    if (meta) meta.textContent = answerMeta(model, ms);
  }

  // Read aloud. With the voice picked in Settings › Voices when one is picked
  // by name (the server makes it: /api/engines/voice/speak, nothing saved); on
  // Auto, or when that voice cannot speak, with the computer's own voice:
  // free, private, instant. Stop is instant either way: the sound stops and a
  // piece still being made is called off. One message at a time; its button
  // again, or another's, stops it.
  let reading = null; // { btn, stop: AbortController, audio }
  // Settings › Voices says whether a voice is picked (engines.mjs, at load and
  // on each change); until it has, the server is asked.
  let voicePicked = null;
  document.addEventListener('golaam:voice-choice', e => {
    const engine = e.detail?.engine;
    voicePicked = typeof engine === 'string' ? engine !== 'auto' : null;
  });
  /** Paid voices told yes in this visit: each asks once, before anything is spent. */
  const paidOk = new Set();

  function stopReading() {
    if (reading) {
      const { btn, stop, audio } = reading;
      reading = null;
      stop.abort();
      try { audio.pause(); audio.removeAttribute('src'); } catch { /* nothing playing */ }
      btn.classList.remove('is-reading');
      btn.setAttribute('aria-pressed', 'false');
      btn.title = 'Read aloud';
      // An ask left unanswered goes with it.
      btn.closest('.msg-foot')?.querySelector('.msg-voice.is-ask')?.remove();
    }
    try { window.speechSynthesis?.cancel(); } catch { /* no speech here */ }
  }

  /** One quiet line beside the answer's buttons: why the computer's voice read it, or a paid voice's ask. */
  function voiceLine(btn, { ask = false } = {}) {
    const foot = btn.closest('.msg-foot');
    foot?.querySelector('.msg-voice')?.remove();
    const line = document.createElement('span');
    line.className = `msg-voice${ask ? ' is-ask' : ''}`;
    line.setAttribute('role', 'status');
    foot?.insertBefore(line, foot.querySelector('.msg-actions'));
    return line;
  }
  const shortWhy = why => {
    const first = String(why ?? '').split('\n')[0].trim();
    return first.length > 160 ? `${first.slice(0, 157)}…` : first;
  };

  /** A sound with no length, played inside the click: Safari then lets the same element play later, after the voice is made. */
  const SILENCE = (() => {
    const bytes = new Uint8Array(44 + 16);
    const view = new DataView(bytes.buffer);
    const text = (at, s) => [...s].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)));
    text(0, 'RIFF'); view.setUint32(4, 36 + 16, true); text(8, 'WAVEfmt ');
    view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
    view.setUint32(24, 8000, true); view.setUint32(28, 8000, true); view.setUint16(32, 1, true); view.setUint16(34, 8, true);
    text(36, 'data'); view.setUint32(40, 16, true); bytes.fill(128, 44);
    return `data:audio/wav;base64,${btoa(String.fromCharCode(...bytes))}`;
  })();

  function speakWithComputer(session, pieces) {
    if (reading !== session) return;
    if (!window.speechSynthesis || !pieces.length) { stopReading(); return; }
    const voice = pickVoice();
    pieces.forEach((piece, i) => {
      const u = new SpeechSynthesisUtterance(piece);
      if (voice) u.voice = voice;
      if (i === pieces.length - 1) u.onend = () => { if (reading === session) stopReading(); };
      u.onerror = () => { if (reading === session) stopReading(); };
      window.speechSynthesis.speak(u);
    });
  }

  /** One piece in the picked voice: its sound, or what to do instead ({use:'computer', why} / {use:'ask', engine}). */
  async function voicePiece(session, text) {
    const res = await fetch('/api/engines/voice/speak', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text, paid: [...paidOk] }),
      signal: session.stop.signal,
    });
    if (res.ok && (res.headers.get('Content-Type') ?? '').startsWith('audio/')) {
      let voice = '';
      try { voice = decodeURIComponent(res.headers.get('X-Golaam-Voice') ?? ''); } catch { /* unnamed */ }
      return { use: 'engine', url: URL.createObjectURL(await res.blob()), voice };
    }
    const said = await res.json().catch(() => ({}));
    if (!res.ok) return { use: 'computer', why: said.error || `the voice answered ${res.status}` };
    return said;
  }

  /** Plays one made piece to its end; false when it was stopped or could not play. */
  function playPiece(session, url) {
    return new Promise(resolve => {
      const { audio } = session;
      const done = ok => { audio.onended = audio.onerror = null; session.stop.signal.removeEventListener('abort', off); resolve(ok); };
      const off = () => done(false);
      session.stop.signal.addEventListener('abort', off);
      // Only this piece's end: the silence played inside the click may still report its own.
      audio.onended = () => { if (audio.currentSrc === url) done(true); };
      audio.onerror = () => done(false);
      audio.src = url;
      audio.play().catch(() => done(false));
    });
  }

  /** Reads with the picked voice, one piece made ahead while another plays; the computer's voice takes over where it cannot. */
  async function readWithPicked(session, pieces) {
    const groups = speechGroups(pieces);
    const fromHere = i => groups.slice(i).flatMap(g => speechChunks(g));
    const settle = promise => promise.catch(() => ({ use: 'computer', why: 'the voice could not be reached' }));
    let next = settle(voicePiece(session, groups[0]));
    for (let i = 0; i < groups.length; i++) {
      const got = await next;
      if (reading !== session) { if (got.url) URL.revokeObjectURL(got.url); return; }
      if (got.use === 'ask') { askToPay(session, got.engine, pieces); return; }
      if (got.use !== 'engine') {
        if (got.why) voiceLine(session.btn).textContent = `Read by your computer's voice: ${shortWhy(got.why)}`;
        speakWithComputer(session, fromHere(i));
        return;
      }
      next = i + 1 < groups.length ? settle(voicePiece(session, groups[i + 1])) : null;
      if (got.voice) session.btn.title = `Stop reading (${got.voice})`;
      const played = await playPiece(session, got.url);
      URL.revokeObjectURL(got.url);
      if (!played) {
        if (reading !== session) { next?.then(n => n.url && URL.revokeObjectURL(n.url)); return; }
        // The browser would not play it: the computer's voice reads the rest.
        voiceLine(session.btn).textContent = "Read by your computer's voice: this browser would not play the picked voice.";
        next?.then(n => n.url && URL.revokeObjectURL(n.url));
        speakWithComputer(session, fromHere(i));
        return;
      }
    }
    if (reading === session) stopReading();
  }

  /** A paid voice asks once in a visit, saying what it costs and how long this answer is. */
  function askToPay(session, engine, pieces) {
    const chars = pieces.join(' ').length;
    const line = voiceLine(session.btn, { ask: true });
    const words = document.createElement('span');
    words.textContent = `${engine.label} is paid (${engine.cost}). This answer is ${chars.toLocaleString()} characters.`;
    const go = document.createElement('button');
    go.type = 'button';
    go.className = 'context-notice-btn';
    go.textContent = `Read it with ${engine.label}`;
    const mine = document.createElement('button');
    mine.type = 'button';
    mine.className = 'context-notice-btn';
    mine.textContent = "Use my computer's voice";
    go.addEventListener('click', () => {
      line.remove();
      if (reading !== session) return;
      paidOk.add(engine.id);
      readWithPicked(session, pieces);
    });
    mine.addEventListener('click', () => {
      line.remove();
      speakWithComputer(session, pieces);
    });
    line.append(words, go, mine);
    go.focus();
  }
  /** A natural voice for the browser's own language when there is one, else the browser's default. */
  function pickVoice() {
    const voices = window.speechSynthesis?.getVoices?.() ?? [];
    const lang = (navigator.language || '').toLowerCase();
    const same = v => v.lang?.toLowerCase().startsWith(lang.split('-')[0]);
    return voices.find(v => /natural/i.test(v.name) && v.lang?.toLowerCase() === lang)
      ?? voices.find(v => /natural/i.test(v.name) && same(v))
      ?? null;
  }
  document.addEventListener('click', e => {
    const btn = e.target.closest?.('.msg-read');
    if (!btn) return;
    const again = reading?.btn === btn;
    stopReading();
    if (again) return;
    // On Auto with no computer voice, there is nothing to read with.
    if (voicePicked === false && !window.speechSynthesis) return;
    const pieces = speechChunks(messageText(btn.closest('.message')));
    if (!pieces.length) return;
    btn.closest('.msg-foot')?.querySelector('.msg-voice')?.remove();
    const session = { btn, stop: new AbortController(), audio: new Audio() };
    reading = session;
    btn.classList.add('is-reading');
    btn.setAttribute('aria-pressed', 'true');
    btn.title = 'Stop reading';
    // Auto: the computer's voice, at once, as before.
    if (voicePicked === false) { speakWithComputer(session, pieces); return; }
    session.audio.src = SILENCE;
    session.audio.play().catch(() => { /* unlocked or not, the picked voice still tries */ });
    readWithPicked(session, pieces);
  });
  // Edit and send again: your words back in the message box, to change and send.
  document.addEventListener('click', e => {
    const btn = e.target.closest?.('.msg-edit');
    if (!btn) return;
    const $input = document.getElementById('input');
    if (!$input) return;
    $input.value = messageText(btn.closest('.message'));
    $input.dispatchEvent(new Event('input', { bubbles: true }));
    $input.focus();
    $input.setSelectionRange($input.value.length, $input.value.length);
  });

  function addUserMessage(text, attachmentsForDisplay) {
    clearEmptyState();
    const inner = ensureMessagesInner();
    const wrap = document.createElement('div');
    wrap.className = 'message user';
    wrap.innerHTML = `
    <div class="avatar">You</div>
    <div class="bubble">
      <div class="role">you</div>
      <div class="content"></div>
      <div class="attached-list"></div>
      <div class="msg-foot"><span class="msg-actions">${COPY_BUTTON}${EDIT_BUTTON}</span></div>
    </div>
  `;
    wrap.querySelector('.content').innerHTML = renderMarkdown(text);
    if (attachmentsForDisplay && attachmentsForDisplay.length) {
      const al = wrap.querySelector('.attached-list');
      for (const a of attachmentsForDisplay) {
        const chip = document.createElement('span');
        chip.className = 'user-attachment-chip';
        chip.textContent = `📎 ${a.name}`;
        al.appendChild(chip);
      }
    }
    inner.appendChild(wrap);
    // You just sent it: always down, and following again.
    scrollToBottom(true);
    // The page marks it "Not sent" if it could not go (board H4, A2).
    return wrap;
  }

  /** An answer's block. `live`: the turn is running now, so its orb breathes until restAnswer. */
  function addAssistantWrap({ live = false } = {}) {
    clearEmptyState();
    const inner = ensureMessagesInner();
    const wrap = document.createElement('div');
    wrap.className = 'message assistant';
    wrap.innerHTML = `
    ${answerAvatar(live)}
    <div class="bubble">
      <div class="role">golaam</div>
      <div class="body"></div>
      <div class="msg-foot"><span class="msg-meta"></span><span class="msg-actions">${COPY_BUTTON}${READ_BUTTON}</span></div>
    </div>
  `;
    inner.appendChild(wrap);
    scrollToBottom();
    return wrap;
  }

  // ---------- while Golaam works (board 16) ----------
  // The dots at the end of an answer are a live line: what Golaam is doing now
  // (the running step's own words, else "Thinking"), for how long this turn has
  // taken, and Stop, which presses the same Stop as the message box.
  const STOP_ICON = '<svg viewBox="0 0 24 24" width="11" height="11" aria-hidden="true"><rect x="6" y="6" width="12" height="12" rx="2" fill="currentColor"/></svg>';
  // The hint under the thinking line (board "Batch 2, drawn", D): one per answer, never the last one again.
  let lastHint;
  function showHint(bubbleBody, el) {
    if (el.nextElementSibling?.classList.contains('thinking-hint')) return;
    if (!bubbleBody.dataset.hint) bubbleBody.dataset.hint = lastHint = hints.next('page', lastHint);
    const hint = document.createElement('div');
    hint.className = 'thinking-hint';
    hint.textContent = `Tip: ${bubbleBody.dataset.hint}`;
    el.after(hint);
  }
  function showThinking(bubbleBody, label = 'thinking') {
    if (!bubbleBody.dataset.turnStart) bubbleBody.dataset.turnStart = String(Date.now());
    let el = bubbleBody.querySelector('.thinking');
    if (!el) {
      el = document.createElement('div');
      el.className = 'thinking';
      el.innerHTML = `<span class="dots"><span></span><span></span><span></span></span><span class="thinking-label"></span><span class="live-time"></span><button class="live-stop" type="button">${STOP_ICON} Stop</button>`;
      bubbleBody.appendChild(el);
      const tick = () => {
        const time = el.querySelector('.live-time');
        const ms = Date.now() - Number(bubbleBody.dataset.turnStart);
        if (time) time.textContent = formatDuration(ms);
        if (hints && ms >= hints.after) showHint(bubbleBody, el);
      };
      tick();
      el.dataset.timer = String(setInterval(tick, 1000));
    }
    const running = [...bubbleBody.querySelectorAll('.tool-block[data-state="running"]')].pop();
    el.querySelector('.thinking-label').textContent =
      running?.querySelector('.tool-line')?.textContent || (label === 'thinking' ? 'Thinking' : label);
    return el;
  }
  /**
   * The engine trying the model again (break-it M11): the live line names the try, and the line under
   * it (the tip's place, so no tip is shown meanwhile) says why the last one failed. Both go with the
   * live line, when words or a step arrive. The reason is kept on the answer for an empty end.
   */
  function showRetry(bubbleBody, { label, reason }) {
    const el = showThinking(bubbleBody, label);
    let line = el.nextElementSibling?.classList.contains('thinking-hint') ? el.nextElementSibling : null;
    if (reason) {
      if (!line) {
        line = document.createElement('div');
        line.className = 'thinking-hint';
        el.after(line);
      }
      line.textContent = reason;
    }
    return el;
  }
  function hideThinking(bubbleBody) {
    const el = bubbleBody.querySelector('.thinking');
    if (el) {
      clearInterval(Number(el.dataset.timer));
      el.remove();
      bubbleBody.querySelector('.thinking-hint')?.remove();
    }
    closeThought(bubbleBody);
  }
  document.addEventListener('click', e => {
    if (e.target.closest?.('.live-stop')) document.getElementById('stop')?.click();
  });

  /**
   * What the model thought, when it shares it: folded under "Thinking" while it
   * comes, then "Thought for 6s", opened with a click. Shown as plain text: it
   * is the model's working, not its answer.
   */
  function appendThinkingDelta(bubbleBody, text) {
    let el = bubbleBody.querySelector('.thought.is-live');
    if (!el) {
      el = document.createElement('div');
      el.className = 'thought is-live';
      el.dataset.started = String(Date.now());
      el.innerHTML = `<button class="thought-head" type="button" aria-expanded="false"><svg class="chevron" viewBox="0 0 24 24" width="12" height="12" aria-hidden="true"><path d="M9 6l6 6-6 6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg><span class="thought-label">Thinking…</span></button><div class="thought-body"></div>`;
      const head = el.querySelector('.thought-head');
      head.addEventListener('click', () => head.setAttribute('aria-expanded', String(el.classList.toggle('open'))));
      // Above the live line, where the answer continues.
      const live = bubbleBody.querySelector('.thinking');
      if (live) bubbleBody.insertBefore(el, live);
      else bubbleBody.appendChild(el);
    }
    el.querySelector('.thought-body').textContent += text;
    scrollToBottom();
  }
  /** The thinking ended (text, a step, or the turn's end came): "Thought for 6s". */
  function closeThought(bubbleBody) {
    for (const el of bubbleBody.querySelectorAll('.thought.is-live')) {
      el.classList.remove('is-live');
      el.querySelector('.thought-label').textContent = `Thought for ${formatDuration(Date.now() - Number(el.dataset.started))}`;
    }
  }

  function appendAssistantText(bubbleBody, text) {
    hideThinking(bubbleBody);
    const p = document.createElement('div');
    p.className = 'content';
    p.innerHTML = renderMarkdown(text);
    bubbleBody.appendChild(p);
    scrollToBottom();
  }

  // ---------- smooth typing ----------
  // Providers chunk very differently, measured on this machine:
  //   Copilot   52 deltas, ~5 chars each   -> already word-by-word
  //   Anthropic  7 deltas, ~127 chars each -> whole sentences at once
  //
  // Painting each delta as it lands therefore looks smooth on one provider and
  // like text flashing in blocks on another. A small queue drains a few
  // characters per animation frame, so the RATE is set here rather than by
  // whatever the upstream API happened to buffer.
  //
  // This is display-only: it starts when the first delta arrives, never delays
  // it, and drains to empty the moment the turn ends. It cannot slow the CLI, and
  // it cannot make a reply arrive later than its last delta.
  const typeQueues = new Map(); // element -> { pending, raf }

  /**
   * Characters per frame at ~60fps: 3 gives ~180 chars/sec, close to a fast
   * human reading pace.
   *
   * Tuned by measurement, not taste. At 9/frame the queue drained faster than
   * Anthropic delivered — each ~127-char chunk was painted within two frames, so
   * the rendered length went 54 → 94 → 136 in visible steps with plateaus
   * between: exactly the "flashing sentences" this exists to remove. The drain
   * has to be slower than the arrival rate for the gaps to fill in.
   */
  const TYPE_CHARS_PER_FRAME = 3;

  /**
   * Above this many characters queued, catch up instead of typing.
   *
   * Protects the case where slow typing would actually cost the user time — a
   * long reply arriving in one burst, or a tab returning from the background with
   * frames unthrottled. Smoothness is worth a fraction of a second, never
   * several.
   */
  const TYPE_CATCHUP_THRESHOLD = 600;

  function pumpTyping(p) {
    const q = typeQueues.get(p);
    if (!q) return;
    if (q.pending.length === 0) {
      q.raf = null;
      return;
    }
    const take =
      q.pending.length > TYPE_CATCHUP_THRESHOLD
        ? Math.ceil(q.pending.length / 8)
        : TYPE_CHARS_PER_FRAME;
    p.dataset.raw += q.pending.slice(0, take);
    q.pending = q.pending.slice(take);
    p.innerHTML = renderMarkdown(p.dataset.raw);
    scrollToBottom();
    q.raf = requestAnimationFrame(() => pumpTyping(p));
  }

  /** Paint everything still queued, immediately. Called when a turn ends. */
  function flushTyping() {
    for (const [p, q] of typeQueues) {
      if (q.raf) cancelAnimationFrame(q.raf);
      if (q.pending) {
        p.dataset.raw += q.pending;
        p.innerHTML = renderMarkdown(p.dataset.raw);
      }
    }
    typeQueues.clear();
    scrollToBottom();
  }

  /**
   * Append a streamed token to the block it belongs to, creating it on first use.
   *
   * Keyed on the server's block `index` so a turn with two text blocks (before
   * and after a tool call) does not concatenate them into one paragraph.
   *
   * The accumulated raw text is kept on the element and re-rendered each time:
   * markdown cannot be appended incrementally, because a fence or `*` opened by
   * one delta is only closed by a later one, and rendering fragments separately
   * would leave the markup permanently broken.
   */
  function appendAssistantDelta(bubbleBody, index, text) {
    hideThinking(bubbleBody);
    const key = `stream-${index}`;
    let p = bubbleBody.querySelector(`[data-stream="${key}"]`);
    if (!p) {
      p = document.createElement('div');
      p.className = 'content';
      p.dataset.stream = key;
      p.dataset.raw = '';
      bubbleBody.appendChild(p);
    }
    let q = typeQueues.get(p);
    if (!q) {
      q = { pending: '', raf: null };
      typeQueues.set(p, q);
    }
    q.pending += text;
    if (!q.raf) q.raf = requestAnimationFrame(() => pumpTyping(p));
  }

  /**
   * A line diff for Edit-shaped tool calls, or null when the call is not one.
   *
   * Deliberately a plain removed-then-added block rather than a real LCS diff:
   * an Edit replaces one contiguous string with another, so the interesting
   * question is "what went, what came" and a character-level algorithm would add
   * a lot of code to answer a question nobody asked.
   *
   * Capped, because old_string can be an entire file and a thousand-line diff
   * inside a chat bubble helps nobody.
   */
  const DIFF_MAX_LINES = 40;

  function renderEditDiff(name, input) {
    if (!input || typeof input !== 'object') return null;
    const before = input.old_string ?? input.oldText;
    const after = input.new_string ?? input.newText;
    if (typeof before !== 'string' || typeof after !== 'string') return null;
    if (before === after) return null;

    const wrap = document.createElement('div');
    wrap.className = 'tool-diff';

    const addLines = (text, kind, sign) => {
      const lines = text.split('\n');
      const shown = lines.slice(0, DIFF_MAX_LINES);
      for (const line of shown) {
        const row = document.createElement('div');
        row.className = `diff-line ${kind}`;
        const s = document.createElement('span');
        s.className = 'diff-sign';
        s.textContent = sign;
        const c = document.createElement('span');
        // textContent, not innerHTML: this is model-authored file content and the
        // one place a diff renderer would otherwise become an injection vector.
        c.textContent = line;
        row.append(s, c);
        wrap.appendChild(row);
      }
      if (lines.length > shown.length) {
        const more = document.createElement('div');
        more.className = 'diff-line';
        more.textContent = `  … ${lines.length - shown.length} more line(s)`;
        wrap.appendChild(more);
      }
    };

    if (before) addLines(before, 'diff-del', '-');
    if (after) addLines(after, 'diff-add', '+');
    return wrap;
  }

  /** A step's input, for its line of words once its result arrives. */
  const stepInputs = new WeakMap();
  const TICK = '<svg viewBox="0 0 24 24" width="12" height="12" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6L9 17l-5-5"/></svg>';
  const CROSS = '<svg viewBox="0 0 24 24" width="12" height="12" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>';

  /**
   * A step's row in words (board 14A): an icon for its kind, a line a person
   * would write, and how it ended (a tick, "failed", 3 files, +1 -1).
   */
  function paintStep(block, result) {
    const step = describeStep(block.dataset.tool, stepInputs.get(block), result);
    block.querySelector('.tool-ic').innerHTML = STEP_ICONS[step.icon] ?? STEP_ICONS.tool;
    block.querySelector('.tool-line').textContent = step.text;
    const tail = block.querySelector('.tool-tail');
    tail.className = `tool-tail${step.tail ? ` is-${step.tail.tone}` : ''}`;
    tail.textContent = '';
    if (step.tail?.tone === 'counts') {
      const add = document.createElement('span');
      add.className = 'tv-plus';
      add.textContent = `+${step.tail.added}`;
      const del = document.createElement('span');
      del.className = 'tv-minus';
      del.textContent = `−${step.tail.removed}`;
      tail.append(add, ' ', del);
    } else if (step.tail?.tone === 'ok') {
      tail.innerHTML = TICK;
    } else if (step.tail?.tone === 'fail') {
      tail.innerHTML = CROSS;
      tail.append(' failed');
    } else if (step.tail) {
      tail.textContent = step.tail.text;
    }
  }

  function addToolBlock(bubbleBody, callId, name, input, at) {
    hideThinking(bubbleBody);
    const block = document.createElement('div');
    block.className = 'tool-block';
    block.dataset.callId = callId;
    let argsStr;
    try { argsStr = JSON.stringify(input, null, 2); } catch { argsStr = String(input); }
    block.innerHTML = `
    <div class="tool-head" role="button" tabindex="0" aria-expanded="false">
      <span class="tool-ic"></span>
      <span class="tool-line"></span>
      <span class="tool-tail"></span>
      <span class="tool-status visually-hidden">running</span>
      <svg class="chevron" viewBox="0 0 24 24" width="14" height="14"><path d="M9 6l6 6-6 6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>
    </div>
    <div class="tool-body">
      <div class="label">arguments</div>
      <div class="args"></div>
      <div class="label result-label" style="display:none">result</div>
      <div class="result"></div>
    </div>
  `;
    block.querySelector('.args').textContent = argsStr;

    // An Edit reported old_string and new_string as two raw blobs, which is the
    // hardest possible way to see what changed. Shown as a diff, the answer is
    // the colour of the line. Rendered ABOVE the raw arguments rather than
    // instead of them — the exact strings still matter when a match fails.
    const diff = renderEditDiff(name, input);
    if (diff) block.querySelector('.tool-body').prepend(diff);
    // Opened, the step reads as what it is (board 15): a terminal, a file, the
    // files found. The raw arguments and result stay under its "Raw" switch.
    block.dataset.tool = name;
    drawToolView(block, name, input);
    // When it started, for the run's "Worked for 18s": the saved time in a past chat, now in a live one.
    block.dataset.state = 'running';
    block.dataset.started = String((at && Date.parse(at)) || Date.now());
    stepInputs.set(block, input);
    paintStep(block);

    const head = block.querySelector('.tool-head');
    const toggleStep = () => head.setAttribute('aria-expanded', String(block.classList.toggle('open')));
    head.addEventListener('click', toggleStep);
    // A div with role=button is not keyboard-operable on its own.
    head.addEventListener('keydown', e => {
      if (e.target !== head) return;
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggleStep(); }
    });
    toolRunFor(bubbleBody).appendChild(block);
    updateRunSummary(bubbleBody);
    scrollToBottom();
    return block;
  }

  /**
   * The container for a CONSECUTIVE run of tool calls.
   *
   * Fifteen tool calls rendered as fifteen full-width boxes is a wall — it buries
   * the prose around it and turns a reply into a log. Every chat surface that
   * shows tool use collapses a run to a single line ("Ran 3 commands") and lets
   * you open it. The work stays visible and inspectable; it just stops being the
   * loudest thing on screen.
   *
   * A run ends when text arrives, so the shape is: prose → one line → prose →
   * one line → the answer. That is the reading order the model actually produced,
   * which was always there and was drowned out.
   */
  function toolRunFor(bubbleBody) {
    const last = bubbleBody.lastElementChild;
    if (last?.classList.contains('tool-run')) return last.querySelector('.tool-run-body');

    const run = document.createElement('div');
    run.className = 'tool-run';
    run.innerHTML = `
    <div class="tool-run-head" role="button" tabindex="0" aria-expanded="false">
      <span class="tool-run-label"></span>
      <svg class="chevron" viewBox="0 0 24 24" width="13" height="13" aria-hidden="true"><path d="M9 6l6 6-6 6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>
    </div>
    <div class="tool-run-body"></div>`;
    const head = run.querySelector('.tool-run-head');
    const toggle = () => {
      const open = run.classList.toggle('open');
      head.setAttribute('aria-expanded', String(open));
    };
    head.addEventListener('click', toggle);
    // A div with role=button is not keyboard-operable on its own.
    head.addEventListener('keydown', e => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(); }
    });
    bubbleBody.appendChild(run);
    return run.querySelector('.tool-run-body');
  }

  /**
   * Name the run by what it did, the way a person would summarise it.
   *
   * Takes the run itself when known: results arrive out of order and a late one
   * can belong to an earlier run, so assuming "the last run" would leave that
   * group's summary permanently stuck on "running…".
   */
  function updateRunSummary(bubbleBody, runEl) {
    const run = runEl || bubbleBody.querySelector('.tool-run:last-of-type');
    if (!run) return;
    const blocks = [...run.querySelectorAll('.tool-block')];
    const label = run.querySelector('.tool-run-label');
    const errors = blocks.filter(b => b.dataset.state === 'error').length;
    const running = blocks.some(b => b.dataset.state === 'running');
    // "Worked for 18s · 4 steps" (board 14A): from the first step's start to the
    // last one's end, when every step has both. One step names itself instead,
    // "Read discount.ts", which says more.
    const starts = blocks.map(b => Number(b.dataset.started)).filter(Number.isFinite);
    const ends = blocks.map(b => Number(b.dataset.ended)).filter(Number.isFinite);
    const ms = !running && starts.length === blocks.length && ends.length === blocks.length
      ? Math.max(...ends) - Math.min(...starts)
      : null;
    label.textContent = runSummary({
      steps: blocks.length,
      failed: errors,
      running,
      ms,
      single: blocks.length === 1 ? blocks[0].querySelector('.tool-line')?.textContent ?? '' : '',
      // How the one step ended, in words ("2 pages", "+12 −3"); a tick alone, or a failure, adds none.
      tail: blocks.length === 1 && /\bis-(plain|counts)\b/.test(blocks[0].querySelector('.tool-tail')?.className ?? '') ? blocks[0].querySelector('.tool-tail').textContent.trim() : '',
    });
    run.classList.toggle('has-error', errors > 0);
    run.classList.toggle('is-running', running);
  }

  function setToolResult(bubbleBody, callId, content, isError, images, videos, audios, at) {
    // Find the matching tool block (most recent if id unknown)
    let block = null;
    if (callId) block = bubbleBody.querySelector(`.tool-block[data-call-id="${CSS.escape(callId)}"]`);
    if (!block) {
      const blocks = bubbleBody.querySelectorAll('.tool-block');
      block = blocks[blocks.length - 1];
    }
    if (!block) return;
    block.querySelector('.tool-status').textContent = isError ? 'error' : 'done';
    if (isError) block.classList.add('error');
    block.dataset.state = isError ? 'error' : 'done';
    block.dataset.ended = String((at && Date.parse(at)) || Date.now());
    block.querySelector('.result-label').style.display = '';
    const $res = block.querySelector('.result');
    $res.textContent = typeof content === 'string' ? content : JSON.stringify(content, null, 2);
    fillToolView(block, block.dataset.tool, content, isError);
    paintStep(block, { text: $res.textContent, isError: Boolean(isError) });
    if (images && images.length) renderImages(block, images);
    if (videos && videos.length) renderVideos(block, videos);
    if (audios && audios.length) renderAudios(block, audios);
    if (block.dataset.tool === 'FillPdfForm' && !isError) renderFormCard(block, $res.textContent);
    if (block.dataset.tool === 'MakeDocument' && !isError) renderFormCard(block, $res.textContent, { parse: parseMade, html: madeCardHtml });
    // The run's one-line summary carries the running/failed state for the whole
    // group, so it has to be recomputed when any member finishes.
    updateRunSummary(bubbleBody, block.closest('.tool-run'));
  }

  /**
   * A form filled (board 5.2): its card after the run, as a picture is (the
   * result, not a log line behind a chevron). Each value and where it came
   * from, what is left for the user, Open it. One per step, in a chat just
   * run and in one opened again (the same answer's words, form-fill.mjs).
   */
  // A made document (step 8, U8) has the same card, with its own words (made-document.mjs).
  function renderFormCard(block, text, { parse = parseFilled, html = formCardHtml } = {}) {
    const filled = parse(text);
    if (!filled) return;
    const anchor = block.closest('.tool-run') ?? block;
    const id = block.dataset.callId ?? '';
    let card = [...(anchor.parentElement?.querySelectorAll('.form-card') ?? [])].find(c => c.dataset.for === id);
    if (!card) {
      card = document.createElement('div');
      card.className = 'form-card';
      card.dataset.for = id;
      let after = anchor;
      while (after.nextElementSibling?.matches('.run-images, .form-card')) after = after.nextElementSibling;
      after.after(card);
    }
    card.innerHTML = html(filled, escapeHtml);
  }

  /**
   * Show images a tool produced, under its result.
   *
   * The whole point of this feature: /studio writes product photos and the
   * terminal can only print the filename. Paths are server-validated before they
   * arrive here — the browser never decides what is readable — and each is
   * fetched through /api/image rather than file://, which a page cannot load.
   */
  function renderImages(block, paths) {
    // After the run, never inside it. A run's body is collapsed until opened, so
    // a picture placed under its tool result was invisible: the reply showed
    // "Ran 2 tools" and a path, and the picture the user asked for sat behind a
    // chevron (measured — and a lazy <img> in a hidden body never even loads).
    // A picture is the result, not a log line to open.
    const anchor = block.closest('.tool-run') ?? block;
    let strip = anchor.nextElementSibling?.classList.contains('run-images')
      ? anchor.nextElementSibling
      : null;
    if (!strip) {
      strip = document.createElement('div');
      strip.className = 'tool-images run-images';
      anchor.after(strip);
    }
    for (const p of paths) {
      if (strip.querySelector(`[data-path="${CSS.escape(p)}"]`)) continue;
      const fig = document.createElement('figure');
      fig.className = 'tool-image';
      fig.dataset.path = p;

      const img = document.createElement('img');
      img.loading = 'lazy';
      img.alt = p.split(/[\\/]/).pop() ?? 'generated image';
      img.src = `/api/image?path=${encodeURIComponent(p)}&token=${encodeURIComponent(TOKEN)}`;
      // A file deleted between the tool writing it and the browser asking is a
      // real race; say so rather than leaving a broken-image glyph.
      img.addEventListener('error', () => {
        fig.classList.add('missing');
        cap.textContent = `${img.alt} — could not be loaded`;
      });
      // Click opens full size in a new tab. No lightbox: the browser's own image
      // view already zooms, rotates and saves better than anything built here.
      // Never img.src: that carries Golaam's key, and in the app the new tab is
      // your own browser (its command line, its history). A link that opens only
      // this picture, for a minute (security L2).
      img.addEventListener('click', async () => {
        const address = await oneTimeAddress(`/api/image?path=${encodeURIComponent(p)}`, TOKEN);
        if (address) window.open(address, '_blank', 'noopener');
      });

      const cap = document.createElement('figcaption');
      cap.textContent = img.alt;

      fig.append(img, cap);
      strip.appendChild(fig);
    }
    scrollToBottom();
  }

  /**
   * Videos a tool made (MakeVideo, a plugin's download), played where its
   * pictures appear: after the run, never inside it. Paths arrive
   * server-validated, and play through /api/video, which answers Range requests.
   */
  function renderVideos(block, paths) {
    const anchor = block.closest('.tool-run') ?? block;
    let strip = anchor.nextElementSibling?.classList.contains('run-images')
      ? anchor.nextElementSibling
      : null;
    if (!strip) {
      strip = document.createElement('div');
      strip.className = 'tool-images run-images';
      anchor.after(strip);
    }
    for (const p of paths) {
      if (strip.querySelector(`[data-path="${CSS.escape(p)}"]`)) continue;
      const fig = document.createElement('figure');
      fig.className = 'tool-image tool-video';
      fig.dataset.path = p;
      const name = p.split(/[\\/]/).pop() ?? 'video';
      const video = document.createElement('video');
      video.controls = true;
      video.preload = 'metadata';
      video.playsInline = true;
      // The token goes in the URL: a <video> makes its own requests, with none of
      // the headers fetch() sends (see the Renders player).
      video.src = `/api/video?path=${encodeURIComponent(p)}&token=${encodeURIComponent(TOKEN)}`;
      const cap = document.createElement('figcaption');
      cap.textContent = name;
      video.addEventListener('error', () => {
        fig.classList.add('missing');
        cap.textContent = `${name} — could not be played`;
      });
      fig.append(video, cap);
      strip.appendChild(fig);
    }
    scrollToBottom();
  }

  /**
   * Speech a tool made (MakeSpeech, a plugin's file), played where its pictures
   * appear: after the run, never inside it. Paths arrive server-validated, and
   * play through /api/audio, which answers Range requests.
   */
  function renderAudios(block, paths) {
    const anchor = block.closest('.tool-run') ?? block;
    let strip = anchor.nextElementSibling?.classList.contains('run-images')
      ? anchor.nextElementSibling
      : null;
    if (!strip) {
      strip = document.createElement('div');
      strip.className = 'tool-images run-images';
      anchor.after(strip);
    }
    for (const p of paths) {
      if (strip.querySelector(`[data-path="${CSS.escape(p)}"]`)) continue;
      const fig = document.createElement('figure');
      fig.className = 'tool-image tool-audio';
      fig.dataset.path = p;
      const name = p.split(/[\\/]/).pop() ?? 'audio';
      const audio = document.createElement('audio');
      audio.controls = true;
      audio.preload = 'metadata';
      // The token goes in the URL: an <audio> makes its own requests, with none
      // of the headers fetch() sends (see renderVideos).
      audio.src = `/api/audio?path=${encodeURIComponent(p)}&token=${encodeURIComponent(TOKEN)}`;
      const cap = document.createElement('figcaption');
      cap.textContent = name;
      audio.addEventListener('error', () => {
        fig.classList.add('missing');
        cap.textContent = `${name} — could not be played`;
      });
      fig.append(audio, cap);
      strip.appendChild(fig);
    }
    scrollToBottom();
  }

  /**
   * When something fails (board 16): a card with the short line, Details for
   * the whole message when there is more, and Copy error for the whole of it.
   * A provider's full answer can run to many lines; the first says what happened.
   */
  const ERROR_ICON = '<svg viewBox="0 0 24 24" width="13" height="13" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>';
  function addError(msg) {
    const inner = ensureMessagesInner();
    const text = String(msg ?? '').trim() || 'Something went wrong.';
    let short = text.split('\n')[0].trim() || 'Something went wrong.';
    if (short.length > 160) short = `${short.slice(0, 159)}…`;
    const more = text !== short;
    const el = document.createElement('div');
    el.className = 'error-banner error-card';
    el.setAttribute('role', 'alert');
    el.innerHTML = `<div class="error-card-head"><span class="error-card-icon">${ERROR_ICON}</span><span class="error-card-text"></span>` +
      `${more ? '<button class="error-card-btn error-card-details" type="button" aria-expanded="false">Details</button>' : ''}` +
      '<button class="error-card-btn error-card-copy" type="button">Copy error</button></div>' +
      `${more ? '<pre class="error-card-full" hidden></pre>' : ''}`;
    el.querySelector('.error-card-text').textContent = short;
    if (more) {
      const full = el.querySelector('.error-card-full');
      full.textContent = text;
      const details = el.querySelector('.error-card-details');
      details.addEventListener('click', () => {
        full.hidden = !full.hidden;
        details.setAttribute('aria-expanded', String(!full.hidden));
      });
    }
    const copy = el.querySelector('.error-card-copy');
    copy.addEventListener('click', () => {
      Promise.resolve(navigator.clipboard?.writeText(text))
        .then(() => { copy.textContent = 'Copied'; })
        .catch(() => { copy.textContent = 'Press Ctrl+C'; })
        .finally(() => setTimeout(() => { copy.textContent = 'Copy error'; }, 1400));
    });
    inner.appendChild(el);
    scrollToBottom();
  }

  /** Neutral status line — for things that happened on purpose, like Stop. */
  function addNotice(msg) {
    const inner = ensureMessagesInner();
    const el = document.createElement('div');
    el.className = 'notice-banner';
    el.textContent = msg;
    inner.appendChild(el);
    scrollToBottom();
    return el;
  }

  /**
   * A past chat, drawn as it was said (board 12): the same messages, answers
   * and tool steps a live turn draws, from the chat's saved conversation
   * (GET /api/sessions/transcript). A message from the phone says so.
   */
  /** Tool steps drawn as a card of their own (the browser's, board 16), not a plain step. */
  let toolCards = null;
  const setToolCards = cards => { toolCards = cards; };

  function replayTranscript(entries) {
    let body = null;
    // Each answer's line (board 13B): its model, and the time from your message to its last step.
    let asked = null;
    let lastAt = null;
    let model = null;
    // Golaam's desk (board "One Golaam", step 1): an answer to a hidden message of the desk's starts its own
    // message (no message of yours comes before it), with the code's facts under its last words.
    const deskReplies = new Set(entries.filter(e => e.desk && e.reply).map(e => e.reply));
    let reply = null;
    const finish = () => {
      if (!body) return;
      const ms = asked && lastAt ? Date.parse(lastAt) - Date.parse(asked) : null;
      finishAnswer(body.closest('.message'), { model, ms });
    };
    for (const entry of entries) {
      if (entry.kind === 'user') {
        finish();
        asked = entry.at ?? null;
        lastAt = null;
        model = null;
        addUserMessage(entry.text);
        if (entry.phone) {
          const bubble = [...$messages.querySelectorAll('.message.user .bubble')].pop();
          const when = entry.at ? new Date(entry.at).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }) : '';
          bubble?.insertAdjacentHTML('beforeend', `<div class="msg-from-phone">${PHONE_ICON} from your phone${when ? ` · ${escapeHtml(when)}` : ''}</div>`);
        }
        body = null;
        continue;
      }
      // Where Golaam tidied the chat up by itself: the line, as it was shown then (never the summary).
      if (entry.kind === 'tidied') {
        finish();
        body = null;
        addNotice(TIDIED);
        continue;
      }
      if (entry.reply && entry.reply !== reply && (deskReplies.has(entry.reply) || deskReplies.has(reply))) {
        finish();
        body = null;
        asked = null;
      }
      if (entry.reply) reply = entry.reply;
      if (!body) {
        const wrap = addAssistantWrap();
        if (deskReplies.has(reply)) wrap.querySelector('.role').textContent = DESK_ROLE;
        body = wrap.querySelector('.body');
      }
      if (entry.at) lastAt = entry.at;
      if (entry.model) model = entry.model;
      if (entry.kind === 'text') {
        appendAssistantText(body, entry.text);
        if (entry.desk) drawDeskFacts(body, entry.desk);
      } else if (entry.kind === 'tool' && toolCards?.claim(body, entry.id, entry.name, entry.input)) continue;
      else if (entry.kind === 'result' && toolCards?.result(entry.id, entry.text, entry.isError)) continue;
      else if (entry.kind === 'tool') addToolBlock(body, entry.id, entry.name, entry.input, entry.at);
      // Only onto its own step: a result whose step fell outside the replayed part is left out.
      else if (entry.kind === 'result' && body.querySelector(`.tool-block[data-call-id="${CSS.escape(entry.id)}"]`)) setToolResult(body, entry.id, entry.text, entry.isError, undefined, undefined, undefined, entry.at);
    }
    finish();
    // A chat just opened: its newest part.
    scrollToBottom(true);
  }

  return {
    scrollToBottom, ensureMessagesInner, addUserMessage, addAssistantWrap, showThinking, showRetry, hideThinking,
    appendAssistantText, flushTyping, appendAssistantDelta, addToolBlock, setToolResult, addError, addNotice,
    replayTranscript, setToolCards, finishAnswer, stopReading, appendThinkingDelta, restAnswer,
  };
}
