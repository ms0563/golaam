// ─────────────────────────────────────────────────────────────────────────────
// Golaam-Web's dictation: the microphone button and the ctrl+shift+space chord
// ─────────────────────────────────────────────────────────────────────────────
// golaam-next (board "Bots and dictation", 4; the user's choice, 2026-10-02):
// the browser's own speech recognition (the Web Speech API). Nothing to
// install: Edge sends the voice to Microsoft, Chrome to Google, to turn it
// into text (said once in Settings > About). A browser without it (Firefox)
// shows no mic; the chord there says once how to use the computer's own
// dictation. The old Golaam's local engine (a Python daemon behind
// /api/voice) is not brought over.
//
// What stays the old Golaam's: the button and hold-to-talk on
// Ctrl+Shift+Space, the text lands in the composer and is NEVER sent, it is
// added to a draft rather than replacing it, nothing starts over an open
// question or menu. New: the words appear as they are heard, grey until the
// browser settles them.
//
// It is handed, under the names it already used: the composer ($input) and
// autoresize for it; the three overlays that must not be dictated over
// ($cmdMenu, $permOverlay, $fbOverlay); and addError and addNotice.
// ─────────────────────────────────────────────────────────────────────────────

/** The browser's speech recognition, or null when it has none (Firefox). */
export function speechRecognizer(win = globalThis) {
  return win?.SpeechRecognition || win?.webkitSpeechRecognition || null;
}

/** Dictated text added to a draft: never replacing it, one space between. */
export function joinText(existing, added) {
  const text = String(added ?? '').trim();
  if (!text) return existing;
  const joiner = existing && !/\s$/.test(existing) ? ' ' : '';
  return existing + joiner + text;
}

/** What to say when the browser has no dictation of its own. */
export function noDictationHint(platform = '') {
  if (/mac/i.test(platform)) return 'This browser has no dictation. Press the dictation key (or Fn twice) to use your Mac\'s own.';
  if (/win/i.test(platform)) return 'This browser has no dictation. Press Win+H to use Windows\' own.';
  return 'This browser has no dictation. Edge and Chrome have it, or use your computer\'s own dictation.';
}

/** The page's words for a recognition error, or null for one that is not worth a word. */
export function speechErrorText(code) {
  switch (code) {
    case 'not-allowed':
    case 'service-not-allowed':
      return 'Microphone permission was denied. Allow it in the address bar to dictate.';
    case 'audio-capture':
      return 'No microphone was found, or another app holds it.';
    case 'network':
      return 'The browser\'s speech service could not be reached (it needs the internet).';
    case 'language-not-supported':
      return 'The browser\'s speech service does not support your browser\'s language.';
    case 'no-speech':
      return 'No speech was heard.';
    default:
      return null; // aborted: we stopped it ourselves
  }
}

/**
 * One listening session over a SpeechRecognition constructor. `onUpdate`
 * gets {final, interim} as words arrive; `onDone(final)` once it ends, with
 * everything the browser settled; `onError(code)` for a failure.
 */
export function createListener({ Recognition, lang, onUpdate, onDone, onError }) {
  const rec = new Recognition();
  rec.continuous = true;
  rec.interimResults = true;
  // The browser's own language, never one Golaam chooses. Left unset, Chrome
  // takes the page's lang ("en"), whatever the person speaks.
  if (lang) rec.lang = lang;
  const settled = [];
  let interim = '';
  let ended = false;
  rec.onresult = event => {
    interim = '';
    for (let i = event.resultIndex; i < event.results.length; i++) {
      const result = event.results[i];
      const said = result[0]?.transcript ?? '';
      if (result.isFinal) settled[i] = said;
      else interim += said;
    }
    onUpdate?.({ final: settled.filter(Boolean).join(' ').replace(/\s+/g, ' ').trim(), interim: interim.trim() });
  };
  rec.onerror = event => onError?.(event?.error ?? 'unknown');
  rec.onend = () => {
    if (ended) return;
    ended = true;
    // Words still grey when it stopped are kept: they are what was heard.
    const final = [...settled.filter(Boolean), interim].join(' ').replace(/\s+/g, ' ').trim();
    onDone?.(final);
  };
  return {
    start() { rec.start(); },
    stop() { try { rec.stop(); } catch { rec.onend?.(); } },
  };
}

/**
 * Wires the microphone button and the dictation chord.
 * @param {{
 *   $input: HTMLTextAreaElement, $cmdMenu: HTMLElement, $permOverlay: HTMLElement, $fbOverlay: HTMLElement,
 *   addError: (text: string) => void, addNotice: (text: string) => void, autoresize: () => void,
 * }} page
 */
export function createDictation({ $input, $cmdMenu, $permOverlay, $fbOverlay, addError, addNotice, autoresize }) {
  const $mic = document.getElementById('mic');
  const Recognition = speechRecognizer(window);

  // The live words: a copy of the composer's text drawn over it while
  // listening, so the part still being heard can be grey (a textarea has one
  // colour). The textarea keeps the real draft.
  let $live = null;
  let listener = null;
  let base = '';
  let hinted = false;

  function setMicState(state) {
    if (!$mic) return;
    $mic.dataset.state = state; // idle | recording
    $mic.classList.toggle('recording', state === 'recording');
    const label = state === 'recording' ? 'Stop dictating' : 'Dictate';
    $mic.title = state === 'idle' ? 'Dictate (or hold Ctrl+Shift+Space)' : label;
    $mic.setAttribute('aria-label', label);
  }

  function showLive(final, interim) {
    if (!$live) {
      $live = document.createElement('div');
      $live.className = 'dictation-live';
      $live.setAttribute('aria-hidden', 'true');
      $input.after($live);
    }
    const style = getComputedStyle($input);
    Object.assign($live.style, {
      left: `${$input.offsetLeft}px`, top: `${$input.offsetTop}px`,
      width: `${$input.offsetWidth}px`, height: `${$input.offsetHeight}px`,
      padding: style.padding, lineHeight: style.lineHeight,
    });
    $live.replaceChildren(
      document.createTextNode(joinText(base, final)),
      Object.assign(document.createElement('span'), { className: 'dictation-heard', textContent: interim ? `${joinText(base, final) ? ' ' : ''}${interim}` : '' }),
    );
    $input.classList.add('dictating');
    $live.scrollTop = $live.scrollHeight;
  }

  function hideLive() {
    $input.classList.remove('dictating');
    $live?.remove();
    $live = null;
  }

  function start() {
    if (listener || !Recognition) return;
    base = $input.value;
    setMicState('recording');
    listener = createListener({
      Recognition,
      lang: navigator.language,
      onUpdate: ({ final, interim }) => showLive(final, interim),
      onError: code => {
        const text = speechErrorText(code);
        if (!text) return;
        (code === 'no-speech' ? addNotice : addError)(text);
      },
      onDone: final => {
        listener = null;
        hideLive();
        setMicState('idle');
        // Never sent: it lands in the box, after whatever was already typed.
        $input.value = joinText(base, final);
        autoresize();
        $input.focus();
        $input.setSelectionRange($input.value.length, $input.value.length);
      },
    });
    try {
      listener.start();
    } catch (err) {
      listener = null;
      setMicState('idle');
      addError(`Could not start dictation: ${err?.message || err}`);
    }
  }

  function stop() {
    listener?.stop();
  }

  if ($mic && Recognition) {
    $mic.hidden = false;
    $mic.addEventListener('click', () => (listener ? stop() : start()));
  }

  /**
   * Push-to-talk on Ctrl+Shift+Space (the old Golaam's chord). With the
   * modifiers held the chord types nothing, so the composer needs no guarding.
   * e.code, not e.key: with Ctrl+Shift held `key` varies by browser and layout.
   */
  let talkHeld = false;
  const isTalkChord = e => e.code === 'Space' && e.ctrlKey && e.shiftKey && !e.altKey && !e.metaKey;

  document.addEventListener('keydown', e => {
    if (talkHeld || e.repeat || !isTalkChord(e)) return;
    if (!$permOverlay.hidden || !$fbOverlay.hidden || !$cmdMenu.hidden) return;
    e.preventDefault();
    if (!Recognition) {
      // Said once: a browser without dictation of its own.
      if (!hinted) addNotice(noDictationHint(navigator.userAgentData?.platform || navigator.platform || ''));
      hinted = true;
      return;
    }
    talkHeld = true;
    start();
  });

  document.addEventListener('keyup', e => {
    if (!talkHeld) return;
    // Releasing EITHER modifier ends it, not just Space.
    if (e.code !== 'Space' && e.key !== 'Control' && e.key !== 'Shift') return;
    talkHeld = false;
    stop();
  });

  // A chord whose keyup lands in another window would otherwise listen forever.
  window.addEventListener('blur', () => {
    if (talkHeld) { talkHeld = false; stop(); }
  });
}
