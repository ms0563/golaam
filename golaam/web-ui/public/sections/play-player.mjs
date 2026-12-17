// ─────────────────────────────────────────────────────────────────────────────
// Play v2's player: the whole window, Golaam's controls, and every lesson the
// old player learned
// ─────────────────────────────────────────────────────────────────────────────
// Board "Play v2 board", row 4 (2026-11-19). Written fresh (the user: "make
// this better and however it would be best for Play"); the old player's
// lessons are kept, each marked "lesson N" where it is handled (the list is in
// PROGRESS.md, 2026-11-19). The pure rules live in play-sourcing.mjs and
// play-model.mjs with their tests; whether the controls are on screen is
// play-visibility.mjs, tested, unchanged.
//
// One player at a time (lesson 1): open() closes any open one first, and
// close() takes the stage off the page with every listener it put on the
// document (lesson 2).
// ─────────────────────────────────────────────────────────────────────────────

import { playerPreferenceKey, playerSubtitleKey, secondsLabel, sourceReliabilityKey, streamProxyHeaders, subtitleOptionLabel } from '../chat-format.mjs';
import { createControlVisibility } from '../play-visibility.mjs';
import { h, ICONS } from './play-dom.mjs';
import { endsAtLabel, languageName, leftLabel, subtitleFileToVtt, worthResuming } from './play-model.mjs';
import { failureNote, firstSource, lengthVerdict, nextSource, noteResult, reliabilityScore, sourceName } from './play-sourcing.mjs';

export const SHORTCUTS = [
  ['Space or K', 'play and pause'], ['← →', '10 seconds back or on'], ['↑ ↓', 'volume'], ['Home / End', 'start / end'],
  ['M', 'sound off and on'], ['C', 'subtitles off and on'], ['F', 'full screen'], [', and .', 'slower and faster'],
  ['?', 'this list'], ['Esc', 'close a panel, then the player'],
];
const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2];
const CAPTION_SIZES = { small: 18, normal: 24, large: 34 };
const SLEEP_CHOICES = [0, 15, 30, 45, 60];
const LOOK_KEY = 'golaam-play-look';

function readJson(key, fallback = null) {
  try { return JSON.parse(localStorage.getItem(key) || 'null') ?? fallback; } catch { return fallback; }
}
function writeJson(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* private mode or a full quota: preferences are optional */ }
}
/** Preferences MERGE (lesson 8): an audio choice survives the next volume change. */
function mergeJson(key, changes) {
  if (!key) return;
  const current = readJson(key, {});
  writeJson(key, { ...(current && typeof current === 'object' ? current : {}), ...changes });
}

// What Play remembers about each source, keyed by its URL without the parts
// that change per request (lesson 5).
const reliabilityKey = stream => `golaam-play-source:${sourceReliabilityKey(stream)}`;
export const scoreSource = stream => reliabilityScore(readJson(reliabilityKey(stream)));
const noteSource = (stream, ok) => writeJson(reliabilityKey(stream), noteResult(readJson(reliabilityKey(stream)), ok));

const isDirect = stream => stream?.playability === 'browser' && Boolean(stream.url) && /^https?:\/\//i.test(stream.url);

// HLS's bundle is imported only for an HLS source (lesson 11): a static import
// made the whole page fail when that one file could not be served.
let hlsModule;
const loadHls = () => (hlsModule ??= import('/vendor/hls.min.mjs').then(module => module.default));

const playerDebugAsked = () => { try { return new URLSearchParams(location.search).get('playerDebug') === '1'; } catch { return false; } };

/**
 * @param {{ token: string, saveProgress: (place: object) => void, onClosed?: (info: object) => void, onSourceState?: (info: object) => void }} deps
 */
export function createPlayer({ token, saveProgress = () => {}, onClosed = () => {}, onSourceState = () => {} }) {
  let current = null;
  return {
    /** Open the player over the window. Any player already open closes first (lesson 1). */
    open(options) {
      current?.close('replaced');
      current = buildStage(options);
      return current;
    },
    close() { current?.close('closed'); },
    isOpen: () => Boolean(current && !current.closed),
  };

  function buildStage(opts) {
    const context = opts.context;
    const choices = opts.choices || [];
    const prefKey = playerPreferenceKey({ type: context.type, id: context.id });
    const subKey = playerSubtitleKey({ type: context.type, id: context.id });
    const failed = new Set();
    const pickedByViewer = new Set();
    const skipped = new Map();
    const played = new Set();
    const documentListeners = [];
    const timers = new Set();
    const self = { closed: false, close };

    let stream = null;
    let sourceCleanup = null;
    let hls = null;
    let knownDuration = null;
    let pendingSeek = null;
    let remuxSeek = null;
    let remuxTimer = null;
    let remuxWasPlaying = null;
    let audio = { kind: null, tracks: [], index: 0, choose: null, note: '' };
    let audioProbe = null;
    let quality = null;
    let panelName = null;
    let panelEl = null;
    let lastSaved = 0;
    let seeking = false;
    let sleep = { minutes: 0, at: 0, timer: null };
    let p2pSession = null;
    let lengthNote = '';
    let boost = null;
    let debugOverlay = null;
    let resumeAt = opts.resumeAt;

    const onDocument = (type, handler, options) => {
      document.addEventListener(type, handler, options);
      documentListeners.push([type, handler, options]);
    };
    const later = (fn, ms) => { const id = setTimeout(() => { timers.delete(id); fn(); }, ms); timers.add(id); return id; };
    const cancel = id => { if (id) { clearTimeout(id); timers.delete(id); } };

    /* ---------- the stage ---------- */
    const video = h('video', { preload: 'metadata', playsInline: true });
    const captions = h('div', { class: 'play-caption-overlay', 'aria-live': 'off' });
    const status = h('div', { class: 'play-stage-status', role: 'status', 'aria-live': 'polite', hidden: true });
    const closeButton = h('button', { class: 'pl-btn', type: 'button', 'aria-label': 'Close the player', icon: 'back', on: { click: () => close('closed') } });
    const subLine = h('span');
    const top = h('div', { class: 'play-stage-top' },
      h('div', { class: 'play-stage-title' }, closeButton, h('div', {}, h('strong', { text: context.name || 'Now playing' }), subLine)),
      h('span', { class: 'play-stage-hint', text: 'Esc closes the player' }));
    const seekInput = h('input', { type: 'range', min: '0', max: '1000', step: '1', value: '0', 'aria-label': 'Where in the film' });
    const bufferedBar = h('i', { class: 'is-buffered' });
    const playedBar = h('i', { class: 'is-played' });
    const knob = h('b');
    const timeNow = h('span', { text: '0:00' });
    const timeLeft = h('span');
    const playButton = h('button', { class: 'pl-btn', type: 'button', 'aria-label': 'Play', icon: 'play' });
    const back10 = h('button', { class: 'pl-btn', type: 'button', 'aria-label': 'Back 10 seconds' }, h('span', { class: 'mono', text: '−10' }));
    const fwd10 = h('button', { class: 'pl-btn', type: 'button', 'aria-label': 'On 10 seconds' }, h('span', { class: 'mono', text: '+10' }));
    const muteButton = h('button', { class: 'pl-btn', type: 'button', 'aria-label': 'Sound off', icon: 'sound' });
    const volume = h('input', { class: 'pl-volume', type: 'range', min: '0', max: '100', step: '1', value: '100', 'aria-label': 'Volume' });
    const nextButton = opts.nextUp ? h('button', { class: 'pl-btn', type: 'button', 'aria-label': `Next: ${opts.nextUp.label}`, title: `Next: ${opts.nextUp.label}`, icon: 'nextEpisode', on: { click: () => playNext() } }) : null;
    const subsButton = h('button', { class: 'pl-btn', type: 'button', 'aria-label': 'Subtitles', 'aria-expanded': 'false', icon: 'subtitles', on: { click: () => togglePanel('subtitles') } });
    const sourcesButton = h('button', { class: 'pl-btn', type: 'button', 'aria-label': 'Sources', 'aria-expanded': 'false', icon: 'sources', on: { click: () => togglePanel('sources') } });
    const settingsButton = h('button', { class: 'pl-btn', type: 'button', 'aria-label': 'Settings', 'aria-expanded': 'false', icon: 'settings', on: { click: () => togglePanel('settings') } });
    const pipButton = document.pictureInPictureEnabled
      ? h('button', { class: 'pl-btn', type: 'button', 'aria-label': 'Picture in picture', 'aria-pressed': 'false', icon: 'pip', on: { click: togglePip } })
      : null;
    const fullButton = h('button', { class: 'pl-btn', type: 'button', 'aria-label': 'Full screen', icon: 'fullscreen', on: { click: toggleFullscreen } });
    const panelButtons = { subtitles: subsButton, sources: sourcesButton, settings: settingsButton };

    const bottom = h('div', { class: 'play-stage-bottom' },
      h('div', { class: 'pl-seek' }, seekInput, h('div', { class: 'pl-seek-track' }, bufferedBar, playedBar, knob)),
      h('div', { class: 'pl-times' }, timeNow, timeLeft),
      h('div', { class: 'play-stage-row' },
        h('div', {}, playButton, back10, fwd10, muteButton, volume),
        h('div', {}, nextButton, subsButton, sourcesButton, settingsButton, pipButton, fullButton)));

    const stage = h('div', { class: 'play-stage', role: 'dialog', 'aria-modal': 'true', 'aria-label': `Playing ${context.name || ''}`.trim(), tabindex: '0' },
      video, captions, status, top, bottom);
    document.body.append(stage);
    stage.focus({ preventScroll: true });
    self.stage = stage;
    self.video = video;

    /* ---------- the controls on screen (lesson 3) ---------- */
    // One tested rule (play-visibility.mjs): anything happening shows them; they
    // hide only after quiet, never while paused or while a panel or card is open.
    const holding = () => Boolean(panelEl) || Boolean(stage.querySelector('.play-resume-ask, .play-p2p, .play-shortcut-help'));
    const visibility = createControlVisibility({
      onVisibility: shown => stage.classList.toggle('is-idle', !shown),
      isPaused: () => video.paused,
      isHoldingOpen: holding,
    });
    const reveal = () => visibility.poke();
    // Capture phase, on the document: nothing on the page can swallow it first,
    // and there is no mouseleave hide (the old bug's four rounds).
    for (const type of ['mousemove', 'pointermove', 'pointerdown', 'touchstart', 'wheel']) {
      onDocument(type, () => { if (stage.isConnected) reveal(); }, { capture: true, passive: true });
    }

    /* ---------- preferences: volume, sound, speed (lesson 8), the look ---------- */
    const saved = readJson(prefKey, {}) || {};
    if (Number.isFinite(saved.volume)) video.volume = Math.max(0, Math.min(1, saved.volume));
    if (typeof saved.muted === 'boolean') video.muted = saved.muted;
    if (Number.isFinite(saved.rate)) video.playbackRate = Math.max(0.5, Math.min(2, saved.rate));
    const savePreferences = () => mergeJson(prefKey, { volume: video.volume, muted: video.muted, rate: video.playbackRate });
    const look = { fit: 'original', brightness: 100, boost: 100, ...(readJson(LOOK_KEY, {}) || {}) };
    const applyLook = () => {
      stage.classList.toggle('is-fill', look.fit === 'fill');
      stage.classList.toggle('is-stretch', look.fit === 'stretch');
      video.style.filter = look.brightness !== 100 ? `brightness(${look.brightness / 100})` : '';
      if (look.boost > 100 || boost) setBoost(look.boost);
    };
    const saveLook = () => writeJson(LOOK_KEY, { fit: look.fit, brightness: look.brightness, boost: look.boost });

    /** Volume past 100%: a gain on the page's own copy of the sound (the media is served by Golaam, so the browser allows it). */
    function setBoost(percent) {
      try {
        if (!boost) {
          const AudioContextClass = window.AudioContext || window.webkitAudioContext;
          if (!AudioContextClass) return;
          const context = new AudioContextClass();
          const gain = context.createGain();
          context.createMediaElementSource(video).connect(gain).connect(context.destination);
          boost = { context, gain };
        }
        boost.gain.gain.value = Math.max(1, Math.min(2, percent / 100));
        if (boost.context.state === 'suspended') boost.context.resume().catch(() => {});
      } catch { /* a browser that will not route this element's sound keeps the normal volume */ }
    }

    /* ---------- time, the bar, where you stopped ---------- */
    const mediaDuration = () => {
      if (remuxSeek && knownDuration > 0) return knownDuration;
      return Number.isFinite(video.duration) && video.duration > 0 ? video.duration : (knownDuration || NaN);
    };
    // While a remux is re-opening at a new place, show where it is going (lesson 10).
    const position = () => pendingSeek ?? video.currentTime;

    const shown = { paused: null, silent: null };
    function update() {
      if (!remuxSeek && Number.isFinite(video.duration) && video.duration > 0) knownDuration = video.duration;
      const duration = mediaDuration();
      const now = position();
      const fraction = duration > 0 ? Math.min(1, now / duration) : 0;
      if (!seeking) seekInput.value = String(Math.round(fraction * 1000));
      const bufferedEnd = video.buffered.length ? video.buffered.end(video.buffered.length - 1) : 0;
      playedBar.style.width = `${fraction * 100}%`;
      bufferedBar.style.width = `${duration > 0 ? Math.min(100, bufferedEnd / duration * 100) : 0}%`;
      knob.style.left = `${fraction * 100}%`;
      seekInput.setAttribute('aria-valuetext', `${secondsLabel(now)} of ${secondsLabel(duration)}`);
      timeNow.textContent = secondsLabel(now);
      timeLeft.textContent = duration > 0
        ? [leftLabel(now, duration), `ends at ${endsAtLabel((duration - now) / (video.playbackRate || 1))}`].filter(Boolean).join(' · ')
        : '';
      // Redrawn only when they change: update() runs four times a second.
      if (shown.paused !== video.paused) {
        shown.paused = video.paused;
        playButton.replaceChildren(); playButton.insertAdjacentHTML('afterbegin', video.paused ? ICONS.play : ICONS.pause);
        playButton.setAttribute('aria-label', video.paused ? 'Play' : 'Pause');
      }
      const silent = video.muted || video.volume === 0;
      if (shown.silent !== silent) {
        shown.silent = silent;
        muteButton.replaceChildren(); muteButton.insertAdjacentHTML('afterbegin', silent ? ICONS.muted : ICONS.sound);
        muteButton.setAttribute('aria-label', silent ? 'Sound on' : 'Sound off');
      }
      volume.value = String(Math.round((video.muted ? 0 : video.volume) * 100));
      if (pendingSeek === null && video.currentTime > 8 && Math.abs(video.currentTime - lastSaved) > 10) saveNow();
      debugOverlay?.update();
    }

    /** Where you stopped, to Play's library (play-library.mjs). Near the end it counts as watched there. */
    function saveNow() {
      const time = position();
      const duration = mediaDuration();
      if (!(time > 0)) return;
      lastSaved = video.currentTime;
      saveProgress({
        type: context.titleType, id: context.titleId, name: context.titleName || context.name,
        poster: context.poster, background: context.background, year: context.year,
        videoId: context.videoId || null, season: context.season, episode: context.episode, episodeName: context.episodeName,
        time, duration: Number.isFinite(duration) ? duration : null,
      });
    }

    /** Every seek comes here: the bar, the keys, ±10, media keys, Resume (lesson 10: a remux re-opens). */
    function seekTo(time) {
      const duration = mediaDuration();
      const target = Math.max(0, Number.isFinite(duration) ? Math.min(duration, time) : time);
      if (remuxSeek) remuxSeek(target);
      else video.currentTime = target;
      update();
    }
    const move = amount => { if (Number.isFinite(mediaDuration())) seekTo(position() + amount); };
    const togglePlayback = async () => { try { if (video.paused) await video.play(); else video.pause(); } catch { /* a source may need a direct click */ } };
    const setRate = rate => { video.playbackRate = Math.max(0.5, Math.min(2, rate)); savePreferences(); if (panelName === 'settings') drawPanel(); update(); };
    const setVolume = value => { video.volume = Math.max(0, Math.min(1, value)); video.muted = video.volume === 0; savePreferences(); update(); };

    /* ---------- status in the middle ---------- */
    function setStatus(message = '') {
      status.textContent = message;
      status.hidden = !message;
    }
    function setSubLine() {
      const parts = [context.subtitle, stream ? sourceName(stream) : ''].filter(Boolean);
      subLine.textContent = lengthNote || parts.join(' · ');
    }

    /* ---------- sources: start, fall back, and say where it is (lessons 4-7) ---------- */
    const score = candidate => scoreSource(candidate);
    const directLeft = except => choices.some(other => other !== except && isDirect(other) && !failed.has(other));

    function start() {
      const first = opts.startWith && choices.includes(opts.startWith) ? opts.startWith : firstSource(choices, { failed, score });
      if (opts.startWith) pickedByViewer.add(opts.startWith);
      playSource(first, null);
    }

    /** Play one source. The stage, its controls and its subtitles stay; only the video's source changes (lesson 7). */
    function playSource(next, snapshot) {
      clearCards();
      if (!next) { setStatus('No source can play this. Close the player and choose another add-on or source.'); return; }
      stream = next;
      lengthNote = '';
      setSubLine();
      onSourceState({ stream, state: 'trying' });
      stage.classList.remove('is-embed');
      if (isDirect(next)) return configureDirect(next, snapshot, 0);
      sourceCleanup?.(); sourceCleanup = null;
      if (next.ytId && /^[A-Za-z0-9_-]{11}$/.test(next.ytId)) return showYouTube(next);
      if (next.infoHash) return askPeer(next);
      if (next.externalUrl && /^https?:\/\//i.test(next.externalUrl)) return showCard(next, 'This source opens on its own website.', [
        h('a', { class: 'btn primary', href: next.externalUrl, target: '_blank', rel: 'noopener noreferrer', text: 'Open it' }),
        h('button', { class: 'btn', type: 'button', text: 'Choose another source', on: { click: () => { clearCards(); openPanel('sources'); } } }),
      ]);
      // Lesson 18: say what a source that cannot play here needs.
      const why = next.playability === 'notWebReady' ? 'This source needs its add-on’s resolver or proxy set up before it can play.'
        : next.playability === 'unavailable' ? 'Its add-on says this source is unavailable.'
          : next.compatibility ? `A browser cannot play this source (${next.compatibility}).` : 'A browser cannot play this source.';
      return showCard(next, why, [h('button', { class: 'btn primary', type: 'button', text: 'Choose another source', on: { click: () => { clearCards(); openPanel('sources'); } } })]);
    }

    function onFailure(failedStream, error, recovery = {}) {
      if (self.closed) return;
      failed.add(failedStream);
      noteSource(failedStream, false);
      onSourceState({ stream: failedStream, state: 'failed', error });
      const next = nextSource(choices, failedStream, { failed, score });
      if (panelName === 'sources') drawPanel();
      if (!next) {
        setStatus(`This source failed${error ? ` (${error})` : ''}, and no other direct source is left.`);
        showCard(failedStream, 'Nothing else to try on its own.', [
          h('button', { class: 'btn primary', type: 'button', text: 'Try this source again', on: { click: () => { failed.delete(failedStream); pickedByViewer.add(failedStream); playSource(failedStream, null); } } }),
          h('button', { class: 'btn', type: 'button', text: 'Choose another source', on: { click: () => { clearCards(); openPanel('sources'); } } }),
        ]);
        return;
      }
      setStatus(failureNote(choices, failed));
      playSource(next, Number.isFinite(recovery.time) && recovery.time > 0 ? { time: recovery.time, playing: recovery.playing !== false } : { time: 0, playing: true });
    }

    function pickSource(chosen) {
      pickedByViewer.add(chosen);
      failed.delete(chosen);
      const snapshot = { time: position(), playing: !video.paused || !stream };
      playSource(chosen, isDirect(chosen) ? snapshot : null);
      closePanel();
    }

    /** A direct file or HLS stream, through Golaam's media route. */
    function configureDirect(source, snapshot, audioIndex) {
      sourceCleanup?.();
      if (stream !== source) return;
      // A new source: its own audio tracks and length. The same source opened
      // again (an audio track, a remux seek) keeps them.
      const fresh = source !== audio.source;
      if (fresh) { audio = { kind: null, tracks: [], index: 0, choose: null, note: '', source }; knownDuration = null; quality = null; }
      const isHls = /\.m3u8(?:$|[?#])/i.test(source.url);
      const headers = streamProxyHeaders(source);
      const headerParam = Object.keys(headers).length ? `&proxyHeaders=${encodeURIComponent(JSON.stringify(headers))}` : '';
      // Lesson 10: a chosen audio track is a remux that starts at &start; it cannot be seeked.
      const audioParam = audioIndex > 0 ? `&audio=${audioIndex}${snapshot?.time > 0 ? `&start=${Math.floor(snapshot.time)}` : ''}` : '';
      cancel(remuxTimer);
      pendingSeek = audioIndex > 0 && snapshot?.time > 0 ? snapshot.time : null;
      remuxSeek = audioIndex > 0 ? target => {
        if (pendingSeek === null) remuxWasPlaying = !video.paused && !video.ended;
        pendingSeek = target;
        cancel(remuxTimer);
        // Presses come in bursts; only the last one re-opens the source.
        remuxTimer = later(() => {
          setStatus('Seeking…');
          configureDirect(source, { time: target, playing: remuxWasPlaying ?? true }, audioIndex);
        }, 350);
      } : null;
      if (pendingSeek !== null) {
        const settle = () => {
          if (!(video.currentTime > 0)) return;
          pendingSeek = null; remuxWasPlaying = null;
          video.removeEventListener('timeupdate', settle);
        };
        video.addEventListener('loadeddata', () => video.addEventListener('timeupdate', settle), { once: true });
      }
      const localUrl = `/api/play/media?url=${encodeURIComponent(source.url)}${isHls ? '&playlist=1' : ''}&token=${encodeURIComponent(token)}${headerParam}${audioParam}`;
      let failedHere = false;
      let startupTimer = null;
      const clearStartup = () => { cancel(startupTimer); startupTimer = null; };
      const fail = error => {
        if (failedHere || stream !== source) return;
        failedHere = true;
        clearStartup();
        hls?.destroy(); hls = null;
        onFailure(source, error, { time: position(), playing: !video.paused });
      };
      // Lesson 4: the budget is for SILENCE. 8 s per source (30 s for a remux,
      // which reads the file's index first); any progress starts the clock again.
      const budget = audioIndex > 0 ? 30_000 : 8_000;
      startupTimer = later(() => fail('it did not start in time'), budget);
      const extend = () => { if (failedHere || !startupTimer) return; clearStartup(); startupTimer = later(() => fail('it stopped answering'), budget); };
      const onReady = () => clearStartup();
      const onError = () => fail(video.error?.message || 'the browser could not play it');
      video.addEventListener('canplay', onReady, { once: true });
      video.addEventListener('playing', onReady, { once: true });
      video.addEventListener('loadedmetadata', extend);
      video.addEventListener('progress', extend);
      video.addEventListener('error', onError, { once: true });
      // Where to start: the place a switch or a failure left, else the place
      // the page asked for (kept until something actually plays, so a first
      // source that fails does not lose it).
      const restore = () => {
        const target = snapshot?.time > 0 ? snapshot.time : (Number.isFinite(resumeAt) && resumeAt > 0 ? resumeAt : 0);
        if (audioIndex === 0 && target > 0) video.currentTime = Math.min(target, Number.isFinite(video.duration) ? Math.max(0, video.duration - 0.25) : target);
        if (!snapshot || snapshot.playing) video.play().catch(() => {});
      };
      video.addEventListener('loadedmetadata', restore, { once: true });
      if (fresh) checkLength(source);
      setStatus(snapshot ? '' : 'Loading…');
      if (isHls) {
        loadHls().then(Hls => {
          if (failedHere || stream !== source || self.closed) return;
          if (!Hls.isSupported()) { video.src = localUrl; return; }
          hls = new Hls({ enableWorker: true });
          hls.attachMedia(video);
          let mediaRecovered = false; let networkRecovered = false;
          hls.on(Hls.Events.ERROR, (_event, data) => {
            if (!data?.fatal) return;
            // Lesson 11: one recovery each, then give up on this source.
            if (data.type === Hls.ErrorTypes.MEDIA_ERROR && !mediaRecovered) { mediaRecovered = true; hls.recoverMediaError(); return; }
            if (data.type === Hls.ErrorTypes.NETWORK_ERROR && !networkRecovered) { networkRecovered = true; hls.startLoad(); return; }
            fail(data.details || 'the stream failed');
          });
          watchHls(Hls);
          hls.loadSource(localUrl);
        }).catch(() => { if (!failedHere) video.src = localUrl; /* Safari plays HLS itself */ });
      } else {
        video.src = localUrl;
        if (fresh) probeAudio(source);
      }
      sourceCleanup = () => {
        clearStartup();
        video.removeEventListener('loadedmetadata', extend);
        video.removeEventListener('progress', extend);
        video.removeEventListener('loadedmetadata', restore);
        video.removeEventListener('canplay', onReady);
        video.removeEventListener('playing', onReady);
        video.removeEventListener('error', onError);
        hls?.destroy(); hls = null;
        video.removeAttribute('src');
        video.load();
      };
    }

    /** Lesson 6: a source can play and still be the wrong film; its length gives it away. On the event, never the element's state. */
    function checkLength(source) {
      if (context.titleType !== 'movie' || !(context.runtime > 0)) return;
      video.addEventListener('loadedmetadata', () => {
        if (stream !== source || remuxSeek) return;
        const verdict = lengthVerdict({ duration: video.duration, runtime: context.runtime, type: context.titleType, pickedByViewer: pickedByViewer.has(source), othersLeft: directLeft(source) });
        const found = secondsLabel(video.duration);
        const expected = secondsLabel(context.runtime * 60);
        if (verdict === 'skip') {
          skipped.set(source, `it is ${found} long, and this film runs ${expected}`);
          onFailure(source, 'wrong length', { time: 0, playing: true });
          setStatus(`Skipped ${sourceName(source)}: it is ${found} long, and this film runs ${expected}. It is probably a different video.`);
          later(() => { if (status.textContent.startsWith('Skipped')) setStatus(''); }, 6000);
        } else if (verdict === 'warn') {
          lengthNote = `This video is ${found} long, but the film runs ${expected}. If it is a different film, try another source.`;
          setSubLine();
          onSourceState({ stream: source, state: 'wrong-length', duration: video.duration });
        } else {
          onSourceState({ stream: source, state: 'right-length', duration: video.duration });
        }
      }, { once: true });
    }

    /* ---------- cards over the picture: P2P, links, nothing left ---------- */
    function clearCards() { stage.querySelectorAll('.play-p2p, .play-resume-ask').forEach(node => node.remove()); visibility.refresh(); }
    /** A card over the picture. `about` is a source (named by sourceName) or a heading of its own. */
    function showCard(about, text, buttons) {
      clearCards();
      setStatus('');
      const heading = typeof about === 'string' ? about : sourceName(about);
      stage.append(h('div', { class: 'play-p2p', role: 'group', 'aria-label': heading },
        h('strong', { text: heading }), h('p', { text }), h('div', { class: 'play-actions' }, buttons)));
      visibility.refresh();
    }

    function showYouTube(source) {
      stage.classList.add('is-embed');
      const frame = h('iframe', {
        class: 'play-embed', src: `https://www.youtube-nocookie.com/embed/${encodeURIComponent(source.ytId)}?autoplay=1`, title: source.name || 'YouTube video',
        allow: 'accelerometer; autoplay; clipboard-write; encrypted-media; picture-in-picture', allowfullscreen: true,
        style: { position: 'absolute', inset: '0', width: '100%', height: '100%', border: '0' },
      });
      stage.insertBefore(frame, top);
      sourceCleanup = () => { frame.remove(); stage.classList.remove('is-embed'); };
    }

    /** Lesson 15: peer-to-peer asks first, says what it shares, shows its progress, and stops with the player. */
    function askPeer(source) {
      showCard(source, 'This source is peer-to-peer. Connecting shares this computer’s IP address with the other people sharing the file, and keeps pieces of it here while you watch.', [
        h('button', { class: 'btn primary', type: 'button', text: 'Connect', on: { click: () => connectPeer(source) } }),
        h('button', { class: 'btn', type: 'button', text: 'Choose another source', on: { click: () => { clearCards(); openPanel('sources'); } } }),
      ]);
    }

    async function connectPeer(source) {
      clearCards();
      setStatus('Connecting to peers…');
      try {
        const data = await fetch('/api/play/p2p/start', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ confirmed: true, infoHash: source.infoHash, fileIdx: source.fileIdx, sources: source.sources }),
        }).then(response => response.json());
        if (!data.ok) throw new Error(data.error || data.session?.error || 'Could not connect.');
        p2pSession = data.session.id;
        const deadline = Date.now() + 120_000;
        for (;;) {
          if (self.closed || stream !== source) return;
          const state = await fetch(`/api/play/p2p/status?id=${encodeURIComponent(p2pSession)}`).then(response => response.json());
          if (!state.ok) throw new Error(state.error || 'The connection was lost.');
          if (state.session.state === 'error') throw new Error(state.session.error || 'The peer-to-peer connection failed.');
          if (state.session.state === 'ready') break;
          setStatus(`Finding the file… ${state.session.peers} peer${state.session.peers === 1 ? '' : 's'}`);
          if (Date.now() > deadline) throw new Error('No peer answered within two minutes.');
          await new Promise(resolve => setTimeout(resolve, 1250));
        }
        const src = index => `/api/play/p2p/video?id=${encodeURIComponent(p2pSession)}${index ? `&audio=${encodeURIComponent(index)}` : ''}&token=${encodeURIComponent(token)}`;
        video.src = src(null);
        video.addEventListener('loadedmetadata', () => { if (Number.isFinite(resumeAt) && resumeAt > 0) { seekTo(resumeAt); resumeAt = null; } video.play().catch(() => {}); }, { once: true });
        watchPeerBuffer();
        peerAudio(src);
      } catch (err) {
        setStatus('');
        showCard(source, err.message || 'Could not connect to this peer-to-peer source.', [
          h('button', { class: 'btn primary', type: 'button', text: 'Choose another source', on: { click: () => { clearCards(); openPanel('sources'); } } }),
        ]);
      }
    }

    async function watchPeerBuffer() {
      while (!self.closed && p2pSession && video.readyState < HTMLMediaElement.HAVE_FUTURE_DATA && !video.error) {
        await new Promise(resolve => setTimeout(resolve, 2000));
        try {
          const data = await fetch(`/api/play/p2p/status?id=${encodeURIComponent(p2pSession)}`).then(response => response.json());
          if (!data.ok || data.session.state === 'error') return;
          const session = data.session;
          const rate = session.downloadSpeed ? `${Math.max(1, Math.round(session.downloadSpeed / 1024))} KB/s` : 'waiting for data';
          if (video.readyState < HTMLMediaElement.HAVE_FUTURE_DATA) setStatus(`Buffering ${Math.floor((session.progress || 0) * 100)}% · ${session.peers} peer${session.peers === 1 ? '' : 's'} · ${rate}`);
        } catch { return; }
      }
    }

    async function peerAudio(src) {
      try {
        const data = await fetch(`/api/play/p2p/tracks?id=${encodeURIComponent(p2pSession)}`).then(response => response.json());
        if (!data.ok || (data.tracks || []).length < 2) return;
        const tracks = data.tracks.map(track => ({ label: track.language === 'und' ? 'Unknown language' : languageName(track.language), detail: [track.title, track.codec].filter(Boolean).join(' · '), value: String(track.index), language: track.language }));
        const preferred = readJson(prefKey, {})?.audio;
        const choose = index => {
          const at = position(); const wasPlaying = !video.paused;
          video.src = src(tracks[index].value);
          video.addEventListener('loadedmetadata', () => { video.currentTime = at; if (wasPlaying) video.play().catch(() => {}); }, { once: true });
          audio.index = index;
          mergeJson(prefKey, { audio: tracks[index].language || null });
          if (panelName === 'audio') drawPanel();
        };
        audio = { kind: 'p2p', tracks, index: 0, choose, note: '' };
        const at = preferred ? tracks.findIndex(track => track.language === preferred) : -1;
        if (at > 0) choose(at);
      } catch { /* audio tracks are a nicety, never a reason not to play */ }
    }

    /* ---------- audio tracks (lessons 10, 11) ---------- */
    async function probeAudio(source) {
      const token$ = Symbol('probe');
      audioProbe = token$;
      const headers = streamProxyHeaders(source);
      const headerParam = Object.keys(headers).length ? `&proxyHeaders=${encodeURIComponent(JSON.stringify(headers))}` : '';
      let tracks = [];
      try {
        const data = await fetch(`/api/play/audio-tracks?url=${encodeURIComponent(source.url)}${headerParam}`).then(response => response.json());
        tracks = data.ok ? (data.tracks || []) : [];
      } catch { return; }
      // Only the newest probe draws: a slow probe of a dead source answers after Play has moved on.
      if (self.closed || audioProbe !== token$ || stream !== source) return;
      if (tracks.length < 2) {
        audio = { kind: 'direct', tracks: [], index: 0, choose: null, source, note: tracks.length === 1
          ? `This source has one audio track (${languageName(tracks[0].language)}). Another source may have another language.`
          : 'This source did not say which audio tracks it has.' };
        if (panelName === 'audio') drawPanel();
        return;
      }
      const rows = tracks.map(track => ({
        label: track.title ? `${languageName(track.language)} · ${track.title}` : languageName(track.language),
        detail: [track.codec, track.channels ? `${track.channels} channels` : '', track.default ? 'default' : ''].filter(Boolean).join(' · '),
        language: track.language,
      }));
      const choose = (index, remember = true) => {
        if (audio.index === index) return;
        const snapshot = { time: position(), playing: !video.paused && !video.ended };
        audio.index = index;
        if (remember) mergeJson(prefKey, { audio: rows[index]?.language || null });
        setStatus('Switching the audio track…');
        configureDirect(source, snapshot, index);
        if (index === 0) video.addEventListener('canplay', () => { if (snapshot.time > 0) video.currentTime = snapshot.time; if (snapshot.playing) video.play().catch(() => {}); setStatus(''); }, { once: true });
        if (panelName === 'audio') drawPanel();
      };
      audio = { kind: 'direct', tracks: rows, index: 0, choose, source, note: 'Switching opens the source again on that track and keeps your place. It takes a moment.' };
      // Restored by language, never by position: another source lists its tracks in its own order.
      const preferred = readJson(prefKey, {})?.audio;
      const at = preferred ? rows.findIndex(row => row.language === preferred) : -1;
      if (at > 0) choose(at, false);
      if (panelName === 'audio' || panelName === 'settings') drawPanel();
    }

    function watchHls(Hls) {
      const refresh = () => {
        const tracks = hls?.audioTracks || [];
        if (tracks.length > 1) {
          const rows = tracks.map(track => ({ label: languageName(track.lang) + (track.name ? ` · ${track.name}` : ''), detail: '', language: track.lang }));
          const choose = index => { hls.audioTrack = index; audio.index = index; mergeJson(prefKey, { audio: rows[index]?.language || null }); if (panelName === 'audio') drawPanel(); };
          const preferred = readJson(prefKey, {})?.audio;
          const at = preferred ? rows.findIndex(row => row.language === preferred) : -1;
          if (at >= 0 && audio.kind !== 'hls') hls.audioTrack = at;
          audio = { kind: 'hls', tracks: rows, index: Math.max(0, hls.audioTrack), choose, note: '' };
        }
        const levels = hls?.levels || [];
        quality = levels.length > 1 ? {
          levels: levels.map((level, index) => ({ index, label: level.height ? `${level.height}p` : `${Math.round((level.bitrate || 0) / 1000)} kbps` })),
          get current() { return hls?.autoLevelEnabled ? -1 : hls?.currentLevel ?? -1; },
          choose(index) { if (hls) hls.currentLevel = index; if (panelName === 'quality' || panelName === 'settings') drawPanel(); },
        } : null;
        if (panelName) drawPanel();
      };
      hls.on(Hls.Events.MANIFEST_PARSED, refresh);
      hls.on(Hls.Events.AUDIO_TRACKS_UPDATED, refresh);
      hls.on(Hls.Events.AUDIO_TRACK_SWITCHED, () => { audio.index = hls.audioTrack; if (panelName === 'audio') drawPanel(); });
    }

    /* ---------- subtitles (lesson 12) ---------- */
    // Drawn by Golaam's overlay: tracks run "hidden", so the browser reads the
    // cues and draws nothing; the overlay draws them at the chosen size.
    const subs = { tracks: new Map(), selected: '-1', size: 'normal', offset: 0, applied: new Map(), query: '', open: '' };
    const savedSubs = readJson(subKey, {}) || {};
    subs.size = CAPTION_SIZES[savedSubs.size] ? savedSubs.size : 'normal';
    subs.offset = Number.isFinite(savedSubs.offset) ? savedSubs.offset : 0;
    captions.style.fontSize = `${CAPTION_SIZES[subs.size]}px`;

    const saveSubs = () => {
      const active = subs.tracks.get(subs.selected);
      writeJson(subKey, { identity: active?.identity || null, language: active?.language || null, size: subs.size, offset: subs.offset });
    };
    function renderCaptions() {
      const active = subs.tracks.get(subs.selected)?.element.track.activeCues;
      captions.replaceChildren(...[...(active || [])].map(cue => h('div', { class: 'play-caption-line', text: cue.text || '' })));
    }
    /** Move a track's cues by the timing offset, once per change (cues are only there after the track loads). */
    function applyOffset(key) {
      const entry = subs.tracks.get(key);
      const cues = entry?.element.track.cues;
      if (!cues || !cues.length) return;
      const done = subs.applied.get(key) || 0;
      const delta = subs.offset - done;
      if (!delta) return;
      for (const cue of [...cues]) { cue.startTime = Math.max(0, cue.startTime + delta); cue.endTime = Math.max(0, cue.endTime + delta); }
      subs.applied.set(key, subs.offset);
    }
    function addTrack(subtitle, { identity, language, label, src }) {
      const element = h('track', { kind: 'subtitles', src, srclang: language || 'und', label });
      video.append(element);
      element.track.mode = 'disabled';
      const key = `subtitle-${subs.tracks.size}`;
      subs.tracks.set(key, { element, identity, language: language || 'und', label, unavailable: false });
      element.addEventListener('load', () => { if (subs.selected === key) applyOffset(key); debugOverlay?.update(); });
      element.addEventListener('error', () => {
        subs.tracks.get(key).unavailable = true;
        if (subs.selected === key) chooseSubtitle('-1');
        else if (panelName === 'subtitles') drawPanel();
      });
      element.track.addEventListener('cuechange', () => { renderCaptions(); debugOverlay?.update(); });
      return key;
    }
    function chooseSubtitle(key, { remember = true } = {}) {
      for (const track of video.textTracks) track.mode = 'disabled';
      subs.selected = subs.tracks.has(key) ? key : '-1';
      const chosen = subs.tracks.get(subs.selected);
      if (chosen) { chosen.element.track.mode = 'hidden'; applyOffset(subs.selected); }
      renderCaptions();
      if (remember) saveSubs();
      if (panelName === 'subtitles' || panelName === 'settings') drawPanel();
      debugOverlay?.update();
    }
    const toggleSubtitles = () => chooseSubtitle(subs.selected === '-1' ? ([...subs.tracks].find(([, entry]) => !entry.unavailable)?.[0] ?? '-1') : '-1');

    async function loadSubtitles() {
      let fromAddons = [];
      try {
        const data = await fetch(`/api/play/subtitles?type=${encodeURIComponent(context.type)}&id=${encodeURIComponent(context.id)}`).then(response => response.json());
        if (data.ok) fromAddons = data.subtitles || [];
      } catch { /* subtitle add-ons are optional */ }
      if (self.closed) return;
      const embedded = choices.flatMap(choice => choice.subtitles || []);
      const seen = new Set();
      for (const subtitle of [...embedded, ...fromAddons]) {
        const url = subtitle?.proxiedUrl || subtitle?.url;
        if (!url || seen.has(subtitle.url || url)) continue;
        seen.add(subtitle.url || url);
        addTrack(subtitle, { identity: url, language: subtitle.lang || 'und', label: subtitleOptionLabel(subtitle), src: url });
      }
      // The choice comes back by its identity, else by its language.
      const match = [...subs.tracks].find(([, entry]) => entry.identity === savedSubs.identity)
        || (!savedSubs.identity && savedSubs.language ? [...subs.tracks].find(([, entry]) => entry.language === savedSubs.language) : null);
      if (match) chooseSubtitle(match[0], { remember: false });
      else if (panelName === 'subtitles') drawPanel();
    }

    const fileInput = h('input', { type: 'file', accept: '.vtt,.srt,text/vtt,application/x-subrip', hidden: true });
    stage.append(fileInput);
    fileInput.addEventListener('change', async () => {
      const file = fileInput.files?.[0];
      if (!file) return;
      const src = URL.createObjectURL(new Blob([subtitleFileToVtt(await file.text())], { type: 'text/vtt' }));
      const key = addTrack(null, { identity: `local:${file.name}`, language: 'und', label: file.name, src });
      chooseSubtitle(key);
      fileInput.value = '';
    });

    /* ---------- panels ---------- */
    function togglePanel(name) { if (panelName === name) closePanel(); else openPanel(name); }
    function openPanel(name) {
      panelName = name;
      drawPanel();
      for (const [key, button] of Object.entries(panelButtons)) button.setAttribute('aria-expanded', String(key === name || (key === 'settings' && ['audio', 'quality', 'sleep', 'look'].includes(name))));
      visibility.refresh();
    }
    function closePanel() {
      panelName = null;
      panelEl?.remove(); panelEl = null;
      for (const button of Object.values(panelButtons)) button.setAttribute('aria-expanded', 'false');
      visibility.refresh();
      stage.focus({ preventScroll: true });
    }
    function drawPanel() {
      if (!panelName) return;
      const draw = { settings: settingsPanel, sources: sourcesPanel, subtitles: subtitlesPanel, audio: audioPanel, quality: qualityPanel, sleep: sleepPanel, look: lookPanel }[panelName];
      const next = h('div', { class: 'play-panel', role: 'dialog', 'aria-label': panelName }, draw());
      if (panelEl) panelEl.replaceWith(next); else stage.append(next);
      panelEl = next;
    }
    const backTo = (name, title) => h('h3', {}, h('span', {}, h('button', { class: 'pl-btn', type: 'button', 'aria-label': 'Back', icon: 'back', on: { click: () => openPanel(name) } }), title));
    const seg = (options, isOn, choose, label) => h('div', { class: 'play-seg', role: 'group', 'aria-label': label },
      options.map(([value, text]) => h('button', { type: 'button', 'aria-pressed': String(isOn(value)), text, on: { click: () => choose(value) } })));
    const rowButton = (text, value, onClick) => h('button', { class: 'play-rowbtn', type: 'button', on: { click: onClick } }, h('span', { text }), h('span', { text: value }));
    const choice = (text, detail, checked, onClick, disabled = false) => h('button', { class: 'play-choice', type: 'button', role: 'radio', 'aria-checked': String(checked), disabled, on: { click: onClick } }, h('span', { text }), detail ? h('small', { text: detail }) : null);

    const subtitleNow = () => subs.tracks.get(subs.selected) ? languageName(subs.tracks.get(subs.selected).language) : 'Off';
    const audioNow = () => audio.tracks.length ? audio.tracks[audio.index]?.label.split(' · ')[0] : (audio.note ? '1 track' : '…');
    const qualityNow = () => quality ? (quality.current < 0 ? 'Auto' : quality.levels[quality.current]?.label) : ({ 5: '4K', 4: '1080p', 3: '720p', 1: 'SD' }[stream?.quality] || 'Auto');

    function settingsPanel() {
      const tile = (label, value, onClick) => h('button', { class: 'play-tile', type: 'button', on: { click: onClick } }, h('small', { text: label }), h('strong', { text: value || '—' }));
      return [
        h('div', { class: 'play-tiles' },
          tile('Quality', qualityNow(), () => openPanel(quality ? 'quality' : 'sources')),
          tile('Source', stream ? sourceName(stream).split(' · ')[0] : '—', () => openPanel('sources')),
          tile('Subtitles', subtitleNow(), () => openPanel('subtitles')),
          tile('Audio', audioNow(), () => openPanel('audio'))),
        h('div', { class: 'play-field' }, h('div', { class: 'play-field-head' }, h('span', { text: 'Speed' }), h('span', { text: `${video.playbackRate}×` })),
          seg(SPEEDS.map(rate => [rate, rate === 1 ? '1×' : String(rate)]), rate => video.playbackRate === rate, setRate, 'Speed')),
        h('div', { class: 'play-field' }, h('div', { class: 'play-field-head' }, h('span', { text: 'Fit' }), h('span', { text: { original: 'Original', fill: 'Fill', stretch: 'Stretch' }[look.fit] })),
          seg([['original', 'Original'], ['fill', 'Fill'], ['stretch', 'Stretch']], value => look.fit === value, value => { look.fit = value; applyLook(); saveLook(); drawPanel(); }, 'Fit')),
        rangeField('Volume boost', 100, 200, look.boost, value => { look.boost = value; setBoost(value); saveLook(); }, value => `${value}% (up to 200%)`),
        rangeField('Brightness', 50, 150, look.brightness, value => { look.brightness = value; applyLook(); saveLook(); }, value => `${value}% (up to 150%)`),
        h('div', { class: 'play-rows' },
          rowButton('Sleep timer', sleep.minutes ? `${Math.max(1, Math.round((sleep.at - Date.now()) / 60000))} min left ›` : 'Off ›', () => openPanel('sleep')),
          rowButton('Keyboard shortcuts', '›', () => { closePanel(); toggleHelp(); }),
          rowButton('Details for a bug report', debugOverlay ? 'On' : 'Off', () => { toggleDebug(); drawPanel(); })),
      ];
    }
    function rangeField(label, min, max, value, onInput, describe) {
      const valueText = h('span', { text: describe(value) });
      const input = h('input', { type: 'range', min: String(min), max: String(max), step: '5', value: String(value), 'aria-label': label });
      input.addEventListener('input', () => { const next = Number(input.value); valueText.textContent = describe(next); onInput(next); });
      return h('div', { class: 'play-field' }, h('div', { class: 'play-field-head' }, h('span', { text: label }), valueText), input);
    }
    function sourcesPanel() {
      const rows = choices.map(candidate => {
        const state = candidate === stream ? (failed.has(candidate) ? 'Failed' : 'Playing') : skipped.has(candidate) ? `Skipped: ${skipped.get(candidate)}` : failed.has(candidate) ? 'Failed' : scoreSource(candidate) > 0 ? 'Worked before' : '';
        return choice(sourceName(candidate), state, candidate === stream, () => pickSource(candidate));
      });
      return [backTo('settings', 'Sources'), h('div', { class: 'play-rows', role: 'radiogroup', 'aria-label': 'Sources' }, rows.length ? rows : h('p', { class: 'play-panel-note', text: 'No sources.' })),
        h('p', { class: 'play-panel-note', text: 'Play picks the source that worked before and moves on by itself when one fails. A source you pick here is never skipped for its length.' })];
    }
    function subtitlesPanel() {
      const byLanguage = new Map();
      for (const [key, entry] of subs.tracks) {
        const name = languageName(entry.language);
        if (!byLanguage.has(name)) byLanguage.set(name, []);
        byLanguage.get(name).push([key, entry]);
      }
      const query = subs.query.trim().toLowerCase();
      const languages = [...byLanguage].filter(([name]) => !query || name.toLowerCase().includes(query));
      const search = h('input', { type: 'search', placeholder: 'Search languages', 'aria-label': 'Search languages', value: subs.query });
      search.addEventListener('input', () => { subs.query = search.value; drawPanel(); panelEl?.querySelector('input[type="search"]')?.focus(); });
      const list = [choice('Off', '', subs.selected === '-1', () => chooseSubtitle('-1'))];
      for (const [name, tracks] of languages) {
        const on = tracks.some(([key]) => key === subs.selected);
        if (subs.open === name) {
          list.push(choice(name, 'close ‹', on, () => { subs.open = ''; drawPanel(); }));
          for (const [key, entry] of tracks) list.push(choice(`   ${entry.label}`, entry.unavailable ? 'unavailable' : '', key === subs.selected, () => chooseSubtitle(key), entry.unavailable));
        } else {
          list.push(choice(name, `${tracks.length} ›`, on, () => { if (tracks.length === 1) chooseSubtitle(tracks[0][0]); else { subs.open = name; drawPanel(); } }));
        }
      }
      return [
        h('h3', {}, h('span', { text: 'Subtitles' }), h('button', { class: 'pl-btn', type: 'button', text: 'Size and look ›', on: { click: () => openPanel('look') } })),
        h('div', { class: 'play-rows', role: 'radiogroup', 'aria-label': 'Subtitles' }, list),
        subs.tracks.size > 6 ? search : null,
        subs.tracks.size ? null : h('p', { class: 'play-panel-note', text: 'None from your add-ons for this title. A subtitle add-on in Settings › Play add-ons, or a file of your own, adds some.' }),
        h('div', { class: 'play-rows' }, rowButton('Add a subtitle file (.srt, .vtt)', '›', () => fileInput.click())),
        h('div', { class: 'play-field' }, h('div', { class: 'play-field-head' }, h('span', { text: 'Timing' }), h('span', { text: `${subs.offset > 0 ? '+' : ''}${subs.offset.toFixed(1)} s` })),
          h('div', { class: 'play-panel-pair' },
            h('button', { type: 'button', text: '−0.5 s earlier', on: { click: () => shiftSubtitles(-0.5) } }),
            h('button', { type: 'button', text: '+0.5 s later', on: { click: () => shiftSubtitles(0.5) } })),
          h('p', { class: 'play-panel-note', text: 'Remembered for this title.' })),
      ];
    }
    function shiftSubtitles(by) {
      subs.offset = Math.round((subs.offset + by) * 10) / 10;
      for (const key of subs.tracks.keys()) if (key === subs.selected) applyOffset(key);
      saveSubs();
      renderCaptions();
      drawPanel();
    }
    function lookPanel() {
      return [backTo('subtitles', 'Size and look'),
        h('div', { class: 'play-field' }, h('div', { class: 'play-field-head' }, h('span', { text: 'Size' })),
          seg([['small', 'Small'], ['normal', 'Standard'], ['large', 'Large']], value => subs.size === value, value => { subs.size = value; captions.style.fontSize = `${CAPTION_SIZES[value]}px`; saveSubs(); drawPanel(); }, 'Subtitle size'))];
    }
    function audioPanel() {
      const body = audio.tracks.length
        ? h('div', { class: 'play-rows', role: 'radiogroup', 'aria-label': 'Audio track' }, audio.tracks.map((track, index) => choice(track.label, track.detail, index === audio.index, () => audio.choose?.(index))))
        : null;
      return [backTo('settings', 'Audio'), body, h('p', { class: 'play-panel-note', text: audio.note || (audio.tracks.length ? '' : 'Looking at this source’s audio…') })];
    }
    function qualityPanel() {
      if (!quality) return [backTo('settings', 'Quality'), h('p', { class: 'play-panel-note', text: 'This source comes in one quality. Another source may have another.' })];
      return [backTo('settings', 'Quality'), h('div', { class: 'play-rows', role: 'radiogroup', 'aria-label': 'Quality' },
        choice('Auto', 'follows your connection', quality.current < 0, () => quality.choose(-1)),
        [...quality.levels].reverse().map(level => choice(level.label, '', quality.current === level.index, () => quality.choose(level.index))))];
    }
    function sleepPanel() {
      return [backTo('settings', 'Sleep timer'), h('div', { class: 'play-rows', role: 'radiogroup', 'aria-label': 'Sleep timer' },
        SLEEP_CHOICES.map(minutes => choice(minutes ? `${minutes} minutes` : 'Off', '', sleep.minutes === minutes, () => setSleep(minutes)))),
      h('p', { class: 'play-panel-note', text: 'Play pauses when the time is up. Your place is kept.' })];
    }
    function setSleep(minutes) {
      cancel(sleep.timer);
      sleep = { minutes, at: minutes ? Date.now() + minutes * 60_000 : 0, timer: minutes ? later(() => { video.pause(); saveNow(); setStatus('The sleep timer paused Play. Your place is kept.'); sleep = { minutes: 0, at: 0, timer: null }; }, minutes * 60_000) : null };
      drawPanel();
    }

    /* ---------- help, debug, full screen, picture in picture ---------- */
    function toggleHelp() {
      const open = stage.querySelector('.play-shortcut-help');
      if (open) { open.remove(); visibility.refresh(); return; }
      stage.append(h('div', { class: 'play-shortcut-help', role: 'dialog', 'aria-label': 'Keyboard shortcuts', tabindex: '0' },
        h('strong', { text: 'Keyboard shortcuts' }), h('div', {}, SHORTCUTS.map(([keys, what]) => h('div', {}, h('b', { class: 'mono', text: keys }), ` ${what}`)))));
      visibility.refresh();
    }
    /** Lesson 16: what the player is doing, drawn inside it (devtools cannot open over full screen). */
    function toggleDebug() {
      if (debugOverlay) { debugOverlay.node.remove(); debugOverlay = null; return; }
      const node = h('pre', { class: 'play-player-debug', 'aria-live': 'polite' });
      stage.append(node);
      debugOverlay = {
        node,
        update() {
          const active = subs.tracks.get(subs.selected);
          node.textContent = [
            'Golaam Play: details for a bug report',
            `source: ${stream ? sourceName(stream) : '(none)'} · ${stream?.sourceKind || ''}`,
            `state: ${video.paused ? 'paused' : 'playing'} · ready ${video.readyState} · ${secondsLabel(position())} / ${secondsLabel(mediaDuration())}`,
            `tried: ${failed.size} failed, ${skipped.size} skipped, of ${choices.length}`,
            `controls shown: ${!stage.classList.contains('is-idle')} · full screen: ${document.fullscreenElement === stage}`,
            `subtitle: ${active ? `${active.label} (${active.element.track.mode}, ${active.element.track.activeCues?.length ?? 0} on screen)` : 'off'} · size ${subs.size} · timing ${subs.offset}s`,
            `audio: ${audio.kind || 'unknown'} · ${audio.tracks.length || 1} track(s) · chosen ${audio.index}`,
            `look: fit ${look.fit} · brightness ${look.brightness}% · boost ${look.boost}%`,
          ].join('\n');
        },
      };
      debugOverlay.update();
    }
    if (playerDebugAsked()) toggleDebug();

    async function toggleFullscreen() {
      try {
        if (document.fullscreenElement) await document.exitFullscreen();
        else await stage.requestFullscreen();
      } catch { /* full screen may be turned off in this browser */ }
    }
    onDocument('fullscreenchange', () => {
      const on = document.fullscreenElement === stage;
      fullButton.replaceChildren(); fullButton.insertAdjacentHTML('afterbegin', on ? ICONS.exitFullscreen : ICONS.fullscreen);
      fullButton.setAttribute('aria-label', on ? 'Leave full screen' : 'Full screen');
      reveal();
    });
    async function togglePip() {
      try {
        if (document.pictureInPictureElement) await document.exitPictureInPicture();
        else await video.requestPictureInPicture();
      } catch { /* the browser may refuse until playback starts */ }
    }
    video.addEventListener('enterpictureinpicture', () => pipButton?.setAttribute('aria-pressed', 'true'));
    video.addEventListener('leavepictureinpicture', () => pipButton?.setAttribute('aria-pressed', 'false'));

    /* ---------- the controls' wiring ---------- */
    playButton.addEventListener('click', togglePlayback);
    back10.addEventListener('click', () => move(-10));
    fwd10.addEventListener('click', () => move(10));
    muteButton.addEventListener('click', () => { video.muted = !video.muted; if (!video.muted && video.volume === 0) video.volume = 0.8; savePreferences(); update(); });
    volume.addEventListener('input', () => setVolume(Number(volume.value) / 100));
    seekInput.addEventListener('input', () => {
      seeking = true;
      const target = Number(seekInput.value) / 1000 * (mediaDuration() || 0);
      timeNow.textContent = secondsLabel(target);
      playedBar.style.width = knob.style.left = `${Number(seekInput.value) / 10}%`;
    });
    seekInput.addEventListener('change', () => { seeking = false; if (Number.isFinite(mediaDuration())) seekTo(Number(seekInput.value) / 1000 * mediaDuration()); });
    video.addEventListener('click', () => { if (panelEl) closePanel(); else togglePlayback(); });
    video.addEventListener('dblclick', toggleFullscreen);

    video.addEventListener('loadstart', () => { if (!status.textContent) setStatus('Loading…'); });
    video.addEventListener('waiting', () => setStatus('Buffering…'));
    video.addEventListener('stalled', () => { if (video.readyState < HTMLMediaElement.HAVE_FUTURE_DATA) setStatus('Buffering…'); });
    video.addEventListener('canplay', () => {
      if (stream && !played.has(stream)) { played.add(stream); noteSource(stream, true); }
      if (!/^(Skipped|Source \d|This source)/.test(status.textContent)) setStatus('');
    });
    video.addEventListener('playing', () => { resumeAt = null; if (!/^Skipped/.test(status.textContent)) setStatus(''); report('playing'); update(); reveal(); });
    video.addEventListener('play', () => { report('playing'); update(); reveal(); });
    video.addEventListener('pause', () => { report('paused'); saveNow(); visibility.refresh(); update(); });
    for (const type of ['timeupdate', 'progress', 'durationchange']) video.addEventListener(type, update);
    video.addEventListener('volumechange', update);
    video.addEventListener('ratechange', () => { savePreferences(); update(); });
    video.addEventListener('ended', () => { saveNow(); visibility.refresh(); if (opts.nextUp) showEndCard(); });

    function showEndCard() {
      showCard('The end', `Next: ${opts.nextUp.label}`, [
        h('button', { class: 'btn primary', type: 'button', icon: 'play', text: 'Play next', on: { click: playNext } }),
        h('button', { class: 'btn', type: 'button', text: 'Close', on: { click: () => close('ended') } }),
      ]);
    }
    function playNext() { const next = opts.nextUp; close('next'); next?.play(); }

    // Lesson 13: the keys. Typing in a field is left alone; a focused button keeps Space and Enter for itself.
    stage.addEventListener('keydown', event => {
      const target = event.target;
      if (target.matches?.('input[type="search"], input[type="text"], textarea, select')) { if (event.code === 'Escape') { closePanel(); event.preventDefault(); } return; }
      if (target.matches?.('button, a, input[type="range"]') && ['Space', 'Enter', 'NumpadEnter'].includes(event.code)) return;
      if (target.matches?.('input[type="range"]') && ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.code)) return;
      const keys = {
        Space: togglePlayback, KeyK: togglePlayback,
        ArrowLeft: () => move(-10), ArrowRight: () => move(10),
        ArrowUp: () => setVolume(video.volume + 0.1), ArrowDown: () => setVolume(video.volume - 0.1),
        Home: () => seekTo(0), End: () => { if (Number.isFinite(mediaDuration())) seekTo(mediaDuration()); },
        KeyM: () => { video.muted = !video.muted; savePreferences(); update(); },
        KeyC: toggleSubtitles, KeyF: toggleFullscreen,
        Comma: () => setRate(video.playbackRate - 0.25), Period: () => setRate(video.playbackRate + 0.25),
        Slash: toggleHelp,
        Escape: () => {
          if (stage.querySelector('.play-shortcut-help')) toggleHelp();
          else if (panelEl) closePanel();
          else close('closed');
        },
      };
      const action = keys[event.code];
      if (!action) return;
      event.preventDefault();
      action();
      reveal();
    });

    /* ---------- the system's media keys (lesson 14) ---------- */
    const report = state => { if ('mediaSession' in navigator) navigator.mediaSession.playbackState = state; };
    if ('mediaSession' in navigator) {
      try {
        navigator.mediaSession.metadata = new MediaMetadata({ title: context.name || 'Now playing', artist: 'Golaam Play', artwork: context.poster ? [{ src: context.poster }] : [] });
        navigator.mediaSession.setActionHandler('play', () => video.play().catch(() => {}));
        navigator.mediaSession.setActionHandler('pause', () => video.pause());
        navigator.mediaSession.setActionHandler('seekbackward', () => move(-10));
        navigator.mediaSession.setActionHandler('seekforward', () => move(10));
        navigator.mediaSession.setActionHandler('seekto', details => { if (Number.isFinite(details.seekTime)) seekTo(details.seekTime); });
      } catch { /* an older browser without media keys */ }
    }

    /* ---------- resume (lesson 9), when the page did not already decide ---------- */
    if (resumeAt === undefined && opts.savedPlace && worthResuming(opts.savedPlace.time, opts.savedPlace.duration)) {
      const place = opts.savedPlace;
      resumeAt = null;
      const ask = h('div', { class: 'play-resume-ask', role: 'group', 'aria-label': 'Resume' },
        h('span', { text: `Resume from ${secondsLabel(place.time)}?` }),
        h('button', { class: 'btn primary', type: 'button', text: 'Resume', on: { click: () => { ask.remove(); seekTo(place.time); video.play().catch(() => {}); visibility.refresh(); } } }),
        h('button', { class: 'btn', type: 'button', text: 'Start over', on: { click: () => { ask.remove(); seekTo(0); visibility.refresh(); } } }));
      stage.append(ask);
    }

    /* ---------- closing ---------- */
    function close(reason = 'closed') {
      if (self.closed) return;
      saveNow();
      self.closed = true;
      for (const [type, handler, options] of documentListeners) document.removeEventListener(type, handler, options);
      documentListeners.length = 0;
      for (const id of timers) clearTimeout(id);
      timers.clear();
      visibility.destroy();
      sourceCleanup?.();
      video.pause();
      if (p2pSession) fetch(`/api/play/p2p?id=${encodeURIComponent(p2pSession)}`, { method: 'DELETE' }).catch(() => {});
      boost?.context.close().catch(() => {});
      if (document.pictureInPictureElement === video) document.exitPictureInPicture().catch(() => {});
      if (document.fullscreenElement === stage) document.exitFullscreen().catch(() => {});
      if ('mediaSession' in navigator) {
        try { for (const action of ['play', 'pause', 'seekbackward', 'seekforward', 'seekto']) navigator.mediaSession.setActionHandler(action, null); } catch { /* nothing to undo */ }
      }
      stage.remove();
      opts.opener?.focus?.({ preventScroll: true });
      onClosed({ context, reason, stream });
    }

    applyLook();
    update();
    setSubLine();
    start();
    loadSubtitles();
    reveal();
    return self;
  }
}
