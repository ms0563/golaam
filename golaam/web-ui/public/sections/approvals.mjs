// ─────────────────────────────────────────────────────────────────────────────
// Golaam-Web's questions from a turn: the provider-fallback dialog, the
// approval dialog, and Claude's multiple-choice question cards
// ─────────────────────────────────────────────────────────────────────────────
// Moved out of chat.js (One Road, step 4). The server parks each question
// (routes/approvals.mjs) and sends it on the turn's event stream; the page
// shows it here and posts the answer back.
//
// It is handed what it uses from the page under the names it already used;
// two are functions of the moment: inflight() (is a turn running) and
// videoCostNote (created further down the page). It hands back what the
// stream loop and the keyboard handling call.
// ─────────────────────────────────────────────────────────────────────────────

/** Wires the provider-fallback dialog and the approval dialogs. */
import { permissionWords } from '../tool-views.mjs';
import { emailCardHtml, emailDoneLine } from './send-email.mjs';
import { learnCardHtml, learnDoneLine } from './learn-skill.mjs';
import { factsHtml, holdAsk, keysHint, saysHtml, wake } from './trust.mjs';

/**
 * The asks that are a yes on exact words (routes/opencode-modes.mjs YES_EACH_TIME): an email to send,
 * a skill to keep (board 5.4). One flow for both; each its own words.
 */
const WORD_CARDS = {
  SendEmail: { html: emailCardHtml, done: emailDoneLine, cls: 'perm-card-email', label: 'Golaam asks before sending an email' },
  LearnSkill: { html: learnCardHtml, done: learnDoneLine, cls: 'perm-card-email perm-card-learn', label: 'Golaam asks before learning how you like this done' },
};
import { shortWhen } from './scheduled.mjs';

export function createApprovals({ addProvider = () => {}, $modelSelect, $providerSelect, $permOverlay, $permToolName, $permInput, $permAllow, $permDeny, PROVIDER_KEY, inflight, showThinking, hideThinking, addError, modelKeyFor, loadModels, videoCostNote }) {
  // ---------- the model failed (board "Fallback, compared", OK'd 2026-10-08) ----------
  // The old Golaam's card (its terminal's ProviderFallbackDialog and its web
  // card): nothing is switched until you choose. The others best first; Claude
  // (your plan) and the computer's own models always, greyed when not ready;
  // another model of this provider, listed or typed; add a provider or key
  // while the message waits; retry (with its ready time); cancel; and the old
  // warning about switching mid-task. Your pick becomes your model from then
  // on (the pickers follow). The server (routes/approvals.mjs askFallback)
  // offered exactly these and checks the answer.
  const $fbOverlay = document.getElementById('fb-overlay');
  const $fbTitle = document.getElementById('fb-title');
  const $fbFailed = document.getElementById('fb-failed');
  const $fbCause = document.getElementById('fb-cause');
  const $fbOptions = document.getElementById('fb-options');
  const $fbDismiss = document.getElementById('fb-dismiss');

  function closeFallback() {
    $fbOverlay.hidden = true;
    document.removeEventListener('keydown', onFallbackKey, true);
  }
  function onFallbackKey(e) {
    // Add a provider is open over the card: its keys are its own (Esc closes it, not the card).
    if (document.getElementById('pv-overlay')?.hidden === false) return;
    if (e.key === 'Escape') { e.preventDefault(); answerFallback({ kind: 'cancel' }); return; }
    // 1–9: that row, unless a field is being typed in.
    if (/^[1-9]$/.test(e.key) && !/^(INPUT|SELECT|TEXTAREA)$/.test(document.activeElement?.tagName ?? '')) {
      // Every numbered thing on the card, the "another model" field included (its number goes to the typing box).
      const row = $fbOptions.querySelectorAll('[data-fb-no]')[Number(e.key) - 1];
      if (!row) return;
      e.preventDefault();
      if (row.tagName === 'BUTTON') { if (!row.disabled) row.click(); } else row.querySelector('input')?.focus();
    }
  }

  let fallbackChoiceId = null;

  /** Your pick becomes your model from now on: the pickers follow (rule 7). */
  function syncFallbackSelection(choice) {
    const pick = (select, value) => {
      if (![...select.options].some(o => o.value === value)) select.add(new Option(value, value));
      select.value = value;
    };
    if (choice.kind === 'switch') {
      pick($providerSelect, choice.provider);
      localStorage.setItem(PROVIDER_KEY, choice.provider);
      localStorage.setItem(modelKeyFor(choice.provider), choice.model);
      void loadModels();
    } else if (choice.kind === 'model') {
      pick($modelSelect, choice.model);
      localStorage.setItem(modelKeyFor($providerSelect.value), choice.model);
    }
  }

  async function answerFallback(choice) {
    const id = fallbackChoiceId;
    if (!id) return;
    fallbackChoiceId = null;
    closeFallback();
    try {
      const result = await fetch('/api/provider-fallback/answer', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, choice }),
      }).then(r => r.json());
      if (result.settled) syncFallbackSelection(result.choice ?? choice);
      else addError('That question is no longer open.');
    } catch {
      addError('Could not send the choice.');
    }
  }

  /** A numbered row (1–9 picks it); a greyed one says why and cannot be picked. */
  function addFallbackButton(label, detail, onClick, disabled = false) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'fb-option';
    const n = $fbOptions.querySelectorAll('[data-fb-no]').length + 1;
    b.dataset.fbNo = String(n);
    const name = document.createElement('span');
    name.className = 'fb-option-name';
    name.textContent = n <= 9 ? `${n}  ${label}` : label;
    const go = document.createElement('span');
    go.className = 'fb-option-go';
    go.textContent = detail;
    b.append(name, go);
    if (disabled) b.disabled = true;
    else b.addEventListener('click', onClick);
    $fbOptions.appendChild(b);
  }

  function addFallbackHint(text) {
    const p = document.createElement('p');
    p.className = 'fb-field-hint';
    p.textContent = text;
    $fbOptions.appendChild(p);
  }

  function drawFallback(info) {
    const failed = info.failedLabel ?? 'The model';
    const providerName = info.currentProviderName ?? info.currentProvider ?? 'it';
    $fbTitle.textContent = `${failed} could not answer`;
    // The model is in the title now: its old box stays out of sight.
    $fbFailed.textContent = '';
    $fbFailed.hidden = true;
    const cause = String(info.cause ?? '').trim();
    $fbCause.textContent = `${cause}${cause && !/[.!?]$/.test(cause) ? '.' : ''} Your message was not answered. Nothing has been switched — choose what to do.`.trim();
    $fbOptions.innerHTML = '';
    for (const p of info.providers ?? []) addFallbackButton(`${p.label ?? p.provider} · ${p.model}`, 'switch', () => answerFallback({ kind: 'switch', provider: p.provider, model: p.model }));
    for (const own of [info.claude, info.local]) {
      if (!own) continue;
      addFallbackButton(own.model ? `${own.label} · ${own.model}` : own.label, own.disabled ?? 'switch', () => answerFallback({ kind: 'switch', provider: own.provider, model: own.model }), Boolean(own.disabled || !own.model));
    }
    // Another model of this provider: its list (with how many), or one typed (the old card's "Type a model id…").
    const row = document.createElement('div');
    row.className = 'fb-model-row';
    // Numbered like the rows (board: 5 on the drawn card).
    row.dataset.fbNo = String($fbOptions.querySelectorAll('[data-fb-no]').length + 1);
    const no = document.createElement('span');
    no.className = 'fb-model-no';
    no.textContent = row.dataset.fbNo;
    const select = document.createElement('select');
    select.className = 'fb-model-input';
    select.setAttribute('aria-label', 'Another model');
    select.add(new Option(`Another ${providerName} model (${(info.models ?? []).length})`, ''));
    for (const m of info.models ?? []) select.add(new Option(m, m));
    const typed = document.createElement('input');
    typed.className = 'fb-model-input';
    typed.placeholder = 'or type a model id';
    typed.setAttribute('aria-label', 'A model id');
    const use = document.createElement('button');
    use.className = 'btn';
    use.type = 'button';
    use.textContent = 'Use model';
    use.addEventListener('click', () => {
      const model = typed.value.trim() || select.value;
      if (model) answerFallback({ kind: 'model', model });
    });
    typed.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); use.click(); } });
    row.append(no, select, typed, use);
    $fbOptions.appendChild(row);
    // The message waits: Add a provider opens over the card, and the card refreshes once one is saved (rule 5).
    addFallbackButton('Add a provider or key…', 'your message waits', () => addProvider());
    addFallbackButton(`Retry on ${providerName}`, info.retryAt ? `ready at ${shortWhen(info.retryAt)}` : 'same model', () => answerFallback({ kind: 'retry' }));
    addFallbackButton('Cancel', 'answer nothing', () => answerFallback({ kind: 'cancel' }));
    addFallbackHint('Switching mid-task hands the new model a conversation it didn’t write. For work that must stay exact, finish on this provider or restart the task.');
    addFallbackHint('Your pick becomes your model from now on. Fallbacks (Settings › Accounts & models) are used only where nobody can be asked: the phone, background tasks, bots.');
  }

  function showFallback(info) {
    fallbackChoiceId = info.id;
    drawFallback(info);
    $fbOverlay.hidden = false;
    document.addEventListener('keydown', onFallbackKey, true);
    ($fbOptions.querySelector('button.fb-option:not([disabled])') || $fbDismiss).focus();
  }

  /** A provider or key was saved while the card waited: the card again, with it on. */
  async function refreshFallback() {
    const id = fallbackChoiceId;
    if (!id) return;
    const fresh = await fetch('/api/provider-fallback/refresh', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id }),
    }).then(r => r.json()).catch(() => null);
    if (fresh?.ok && id === fallbackChoiceId) drawFallback(fresh);
  }
  $fbDismiss.addEventListener('click', () => answerFallback({ kind: 'cancel' }));

  /**
   * Show the approval dialog and resolve with the user's answer.
   *
   * The CLI is BLOCKED while this is open — canUseTool() is waiting on an MCP
   * tool that is waiting on this click — so the dialog is modal and offers no
   * way to dismiss it without deciding. Escape denies rather than closing,
   * because a turn left in limbo is worse than an explicit no.
   */
  /* The permission ask in the chat (board 16): the question in words, where the
     conversation explains why, and the exact command or file; the raw input
     under Details. The turn waits on it exactly as it waited on the pop-up,
     and the answer goes back the same way. Left behind as a one-line record. */
  const openPermissionCards = new Map(); // permission id -> finish(behavior, note)
  const ASK_ICON = '<svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 17l6-5-6-5"/><path d="M12 19h8"/></svg>';
  // Escape says no to the newest open ask (sections/trust.mjs, every ask card's one rule).

  /**
   * An email to send (board "Mail at the desk") or a skill to keep (board 5.4): the exact words,
   * a yes / Change it / a no, never "Always allow" (WORD_CARDS). Answers allow, deny or change.
   */
  function askWordsInChat(req, body, kind) {
    const input = req.input && typeof req.input === 'object' ? req.input : {};
    hideThinking(body);
    const card = document.createElement('div');
    card.className = `perm-card ${kind.cls}`;
    card.setAttribute('role', 'group');
    card.setAttribute('aria-label', kind.label);
    card.tabIndex = -1;
    card.innerHTML = kind.html(input);
    body.append(card);
    card.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    // No focus taken, the yes asleep for a moment (sections/trust.mjs).
    wake([card.querySelector('.perm-yes')]);
    return new Promise(resolve => {
      const release = holdAsk(req.id, () => finish('deny'), card.querySelector('.perm-yes'));
      const finish = (behavior, note) => {
        release();
        openPermissionCards.delete(req.id);
        card.classList.add('is-answered');
        card.textContent = '';
        const line = document.createElement('div');
        line.className = 'perm-card-done';
        line.textContent = note ?? kind.done(behavior, input);
        card.append(line);
        if (inflight()) showThinking(body, 'thinking');
        resolve(behavior);
      };
      openPermissionCards.set(req.id, finish);
      card.querySelector('.perm-yes').addEventListener('click', () => finish('allow'));
      card.querySelector('.perm-no').addEventListener('click', () => finish('deny'));
      card.querySelector('.perm-change').addEventListener('click', () => {
        finish('change');
        // Say what to change in the box below.
        document.getElementById('input')?.focus();
      });
    });
  }

  function askPermissionInChat(req, body) {
    if (WORD_CARDS[req.toolName]) return askWordsInChat(req, body, WORD_CARDS[req.toolName]);
    const input = req.input && typeof req.input === 'object' ? req.input : {};
    const words = permissionWords(req.toolName, input);
    hideThinking(body);
    const card = document.createElement('div');
    card.className = 'perm-card';
    card.setAttribute('role', 'group');
    card.setAttribute('aria-label', 'Golaam asks');
    const mode = document.getElementById('mode-select');
    const modeName = mode?.selectedOptions?.[0]?.textContent?.trim();
    // Board 7: the facts Golaam checked (the folder), what the AI says as its own, then the step itself.
    card.innerHTML =
      `<div class="perm-card-head"><span class="perm-card-icon">${ASK_ICON}</span><b class="perm-card-title"></b><span class="perm-card-why"></span></div>` +
      factsHtml([['In', words.folder]]) + saysHtml(words.says) +
      '<p class="perm-card-cost" hidden></p><div class="perm-card-cmd" hidden></div><div class="perm-card-path" hidden></div>' +
      '<pre class="perm-card-raw" hidden></pre>' +
      `<div class="perm-card-foot"><button class="perm-card-details" type="button" aria-expanded="false">Details</button>${keysHint()}<button class="btn perm-no" type="button">Don&rsquo;t</button><button class="btn perm-always" type="button" hidden>Always allow</button><button class="btn primary perm-yes" type="button"></button></div>`;
    card.querySelector('.perm-card-title').textContent = words.title;
    card.querySelector('.perm-card-why').textContent = modeName ? `asks because your mode is \u201c${modeName}\u201d` : '';
    card.querySelector('.perm-yes').textContent = words.go;
    // "Always allow" (board "Batch 3", C): kept as your rule, named here, when the step has a narrow lasting form.
    if (typeof req.always === 'string' && req.always) {
      const always = card.querySelector('.perm-always');
      always.hidden = false;
      always.title = `Always allow: ${req.always}. Kept in Settings › Permissions.`;
    }
    // A paid video leads with its price, as it did in the pop-up.
    if (req.toolName === 'MakeVideo' && input.action !== 'list') {
      const cost = card.querySelector('.perm-card-cost');
      cost.textContent = videoCostNote(input);
      cost.hidden = false;
    }
    if (words.command) {
      const cmd = card.querySelector('.perm-card-cmd');
      cmd.textContent = `$ ${words.command}`;
      cmd.hidden = false;
    }
    if (words.path) {
      const path = card.querySelector('.perm-card-path');
      path.textContent = words.path;
      path.hidden = false;
    }
    const raw = card.querySelector('.perm-card-raw');
    raw.textContent = typeof req.input === 'string' ? req.input : JSON.stringify(req.input ?? {}, null, 2);
    const details = card.querySelector('.perm-card-details');
    // With nothing else to show, the input IS the question: shown from the start.
    if (!words.command && !words.path) {
      raw.hidden = false;
      details.hidden = true;
    }
    details.addEventListener('click', () => {
      raw.hidden = !raw.hidden;
      details.setAttribute('aria-expanded', String(!raw.hidden));
    });
    body.append(card);
    card.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    // No focus taken (an Enter meant for the message box said yes), the yeses asleep for a moment.
    wake([card.querySelector('.perm-yes'), card.querySelector('.perm-always')]);

    return new Promise(resolve => {
      const release = holdAsk(req.id, () => finish('deny'), card.querySelector('.perm-yes'));
      const finish = (behavior, note) => {
        release();
        openPermissionCards.delete(req.id);
        card.classList.add('is-answered');
        card.textContent = '';
        const line = document.createElement('div');
        line.className = 'perm-card-done';
        line.textContent = note ?? (behavior === 'always' ? `Always allowed from now on: ${req.always} (Settings › Permissions)` : `${behavior === 'allow' ? 'Allowed' : 'Not allowed'}: ${words.title.replace(/\?$/, '')}`);
        card.append(line);
        if (inflight()) showThinking(body, 'thinking');
        resolve(behavior);
      };
      openPermissionCards.set(req.id, finish);
      card.querySelector('.perm-yes').addEventListener('click', () => finish('allow'));
      card.querySelector('.perm-no').addEventListener('click', () => finish('deny'));
      card.querySelector('.perm-always').addEventListener('click', () => finish('always'));
    });
  }

  /** A permission the server stopped waiting for (timeout, or the turn ended): denied, and said so. */
  function closePermissionCard(id, message) {
    const finish = openPermissionCards.get(id);
    if (!finish) return false;
    finish('deny', message);
    return true;
  }

  function askPermission(req, body) {
    // In the chat when there is an answer to put it in (board 16); the pop-up otherwise, as before.
    if (body) return askPermissionInChat(req, body);
    $permToolName.textContent = req.toolName ?? 'unknown tool';
    const input = req.input ?? {};
    // Show the arguments, not a summary: "run a Bash command" is not enough to
    // decide on, and the command itself is the whole question. A paid video
    // leads with its price.
    const args = typeof input === 'string' ? input : JSON.stringify(input, null, 2);
    $permInput.textContent = req.toolName === 'MakeVideo' && input.action !== 'list'
      ? `${videoCostNote(input)}\n\n${args}`
      : args;
    $permOverlay.hidden = false;
    // Board 7: Enter never says yes (Ctrl+Enter does, sections/trust.mjs). The focus waits on Deny (a dialog keeps it inside), Allow asleep a moment.
    $permDeny.focus();
    wake([$permAllow]);

    return new Promise(resolve => {
      const release = holdAsk(req.id ?? $permOverlay, () => finish('deny'), $permAllow);
      const finish = behavior => {
        release();
        $permOverlay.hidden = true;
        $permAllow.removeEventListener('click', onAllow);
        $permDeny.removeEventListener('click', onDeny);
        resolve(behavior);
      };
      const onAllow = () => finish('allow');
      const onDeny = () => finish('deny');
      $permAllow.addEventListener('click', onAllow);
      $permDeny.addEventListener('click', onDeny);
    });
  }

  /* Claude's multiple-choice questions (AskUserQuestion), answered in the reply.
     The turn waits on them the way it waits on an approval, but a question is
     part of the conversation, so it sits in the chat rather than in a modal.
     Resolves with { questionText: answer }, or null for Skip. */
  const openQuestionCards = new Map(); // permission id -> finish(answers, note)

  function askQuestions(body, req) {
    const questions = Array.isArray(req.input?.questions) ? req.input.questions : [];
    hideThinking(body);
    const card = document.createElement('div');
    card.className = 'ask-card';
    const picks = questions.map(() => ({ labels: new Set(), other: '' }));
    const answerOf = (question, pick) =>
      question.multiSelect
        ? [...pick.labels, pick.other].filter(Boolean).join(', ')
        : pick.other || [...pick.labels][0] || '';
    const foot = document.createElement('div');
    foot.className = 'ask-foot';
    const skip = document.createElement('button');
    skip.type = 'button';
    skip.className = 'btn ghost';
    skip.textContent = 'Skip';
    const send = document.createElement('button');
    send.type = 'button';
    send.className = 'btn primary';
    send.textContent = 'Answer';
    const note = document.createElement('p');
    note.className = 'panel-hint';
    const refresh = () => {
      send.disabled = !questions.every((question, i) => answerOf(question, picks[i]));
    };

    questions.forEach((question, i) => {
      const block = document.createElement('div');
      block.className = 'ask-question';
      if (question.header) {
        const header = document.createElement('span');
        header.className = 'ask-header';
        header.textContent = question.header;
        block.append(header);
      }
      const text = document.createElement('p');
      text.className = 'ask-text';
      text.textContent = question.question ?? '';
      const options = document.createElement('div');
      options.className = 'ask-options';
      const other = document.createElement('input');
      other.className = 'ask-other';
      other.type = 'text';
      other.placeholder = 'Or type your own answer';
      for (const option of question.options ?? []) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'ask-option';
        button.setAttribute('aria-pressed', 'false');
        const label = document.createElement('strong');
        label.textContent = option.label ?? '';
        button.append(label);
        if (option.description) {
          const description = document.createElement('span');
          description.textContent = option.description;
          button.append(description);
        }
        button.addEventListener('click', () => {
          const pick = picks[i];
          if (question.multiSelect) {
            if (pick.labels.has(option.label)) pick.labels.delete(option.label);
            else pick.labels.add(option.label);
          } else {
            pick.labels = new Set([option.label]);
            pick.other = '';
            other.value = '';
          }
          for (const b of options.querySelectorAll('.ask-option')) {
            b.setAttribute('aria-pressed', String(pick.labels.has(b.querySelector('strong').textContent)));
          }
          refresh();
        });
        options.append(button);
      }
      other.addEventListener('input', () => {
        const pick = picks[i];
        pick.other = other.value.trim();
        // One answer per single-choice question: typing replaces the picked option.
        if (!question.multiSelect && pick.other) {
          pick.labels.clear();
          for (const b of options.querySelectorAll('.ask-option')) b.setAttribute('aria-pressed', 'false');
        }
        refresh();
      });
      block.append(text, options, other);
      card.append(block);
    });
    foot.append(skip, send);
    card.append(foot, note);
    body.append(card);
    refresh();
    card.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    card.querySelector('.ask-option')?.focus();

    return new Promise(resolve => {
      const finish = (answers, message) => {
        openQuestionCards.delete(req.id);
        card.classList.add('is-answered');
        for (const el of card.querySelectorAll('button, input')) el.disabled = true;
        note.textContent = message ?? (answers ? 'Answered.' : 'Skipped.');
        if (inflight()) showThinking(body, 'thinking');
        resolve(answers);
      };
      openQuestionCards.set(req.id, finish);
      send.addEventListener('click', () => {
        const answers = {};
        questions.forEach((question, i) => { answers[question.question] = answerOf(question, picks[i]); });
        finish(answers);
      });
      skip.addEventListener('click', () => finish(null));
    });
  }

  /** A question the server stopped waiting for (timeout, or the turn ended). */
  function closeQuestionCard(id, message) {
    const finish = openQuestionCards.get(id);
    if (!finish) return false;
    finish(null, message);
    return true;
  }

  /** The server gave up on a fallback question: close it if it is the one open. */
  function fallbackResolved(id) {
    if (id === fallbackChoiceId) {
      fallbackChoiceId = null;
      closeFallback();
    }
  }

  return { $fbOverlay, showFallback, refreshFallback, fallbackResolved, askPermission, askQuestions, closeQuestionCard, closePermissionCard };
}
