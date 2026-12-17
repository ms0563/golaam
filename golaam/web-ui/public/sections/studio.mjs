// ─────────────────────────────────────────────────────────────────────────────
// Golaam-Web's Studio: its renders list, and its settings
// (slice 4b: the list shows only what is still rendering or failed, in the
// Library's "Rendering now"; a finished video is in the Library's own list,
// which onFinished refreshes. The settings sit folded in the Desk's Defaults.)
// ─────────────────────────────────────────────────────────────────────────────
// Moved out of chat.js (One Road, step 4). The settings do not go through the
// prompt: they are POSTed to the file studio/helpers/prefs.py reads. The
// labels it shows (render states, voices) are in chat-format.mjs, tested there.
//
// The page hands it the token that its video URLs must carry, and gets
// refreshRenders back, for opening the Studio section.
// ─────────────────────────────────────────────────────────────────────────────
import { renderStateLabel, voiceLabel } from '../chat-format.mjs';

/**
 * Draws Studio's renders and its settings.
 * @param {{ token: string }} page
 */
export function createStudio({ token: TOKEN, onFinished = () => {} }) {
  let doneBefore = -1;
  // ---------- renders (studio) ----------

  // Poll only while something is running. A finished list does not change on its
  // own, and a timer firing against a static file is pure waste.
  const RENDER_POLL_MS = 2500;
  let renderTimer = null;

  const $studioRenders = document.getElementById('studio-renders');
  const $studioClear = document.getElementById('studio-clear-renders');
  const $studioRendering = document.getElementById('studio-rendering');
  const $railStudioDot = document.getElementById('rail-studio-dot');

  function drawRenders(jobs) {
    // The dot appears ONLY while something is in flight. The floating dock this
    // replaces was visible on every load whether or not it had anything to say.
    const running = jobs.filter(j => j.state === 'running').length;
    if ($railStudioDot) $railStudioDot.hidden = running === 0;

    // A video that finished joins the Library's list: tell it once, when it does.
    const done = jobs.filter(j => j.state === 'done').length;
    if (doneBefore >= 0 && done !== doneBefore) onFinished();
    doneBefore = done;

    if (!$studioRenders) return;
    if ($studioClear) $studioClear.hidden = jobs.length === 0;
    // Only what is still being made, or failed (its error is shown): a
    // finished one is a tile in the Library, in Made's one list.
    jobs = jobs.filter(j => j.state !== 'done');
    if ($studioRendering) $studioRendering.hidden = jobs.length === 0;

    if (!jobs.length) {
      $studioRenders.innerHTML =
        '<p class="section-empty">No renders yet. <code>/studio-video</code> turns '
        + 'your product photos into a short; <code>/studio-short</code> makes one '
        + 'about a topic.</p>';
      return;
    }

    $studioRenders.textContent = '';
    for (const job of jobs) {
      const card = document.createElement('div');
      card.className = 'render-card';

      const head = document.createElement('div');
      head.className = 'render-card-head';
      const name = document.createElement('span');
      name.className = 'render-name';
      name.textContent = job.id;
      name.title = job.dir;                        // full path is too long to show
      const state = document.createElement('span');
      state.className = `render-state ${job.state}`;
      state.textContent = renderStateLabel(job);
      head.append(name, state);
      card.append(head);

      if (job.state === 'running') {
        const bar = document.createElement('div');
        bar.className = 'render-bar';
        const fill = document.createElement('i');
        // Real progress when the job knows its finished length; otherwise hold
        // low rather than inventing a percentage.
        const pct = job.expectedSeconds && job.renderedSeconds
          ? Math.min(99, Math.round((job.renderedSeconds / job.expectedSeconds) * 100))
          : 8;
        fill.style.width = `${pct}%`;
        bar.append(fill);
        card.append(bar);
      }

      // Only a finished render has a playable file: ffmpeg writes the container
      // as it encodes, so a stopped job's output.mp4 has no moov atom and a
      // <video> pointed at it shows a broken player rather than an error.
      if (job.state === 'done' && job.output) {
        const video = document.createElement('video');
        video.controls = true;
        video.preload = 'metadata';
        // The token goes in the URL: a <video> issues its own requests outside
        // fetch(), so it carries none of the headers the rest of the client
        // sends — the server answered 401 and the element reported it as
        // "MEDIA_ELEMENT_ERROR: Format error", which reads as a corrupt file.
        video.src = `/api/render/video?path=${encodeURIComponent(job.output)}`
          + `&token=${encodeURIComponent(TOKEN)}`;
        card.append(video);
      }

      if (job.state === 'failed' && job.error) {
        const err = document.createElement('pre');
        err.className = 'render-error';
        err.textContent = job.error;               // ffmpeg's own stderr, not markup
        card.append(err);
      }

      // WHERE THE FILE IS, in the open. This was a tooltip, and a tooltip is
      // invisible to someone whose actual question is "where did my video go" —
      // a real user finished two videos and could not find either. Clicking
      // copies the folder, because the next thing anyone does with a path is
      // paste it somewhere.
      if (job.dir) {
        const where = document.createElement('button');
        where.type = 'button';
        where.className = 'render-path';
        where.textContent = job.dir;
        where.title = 'Click to copy this folder path';
        where.addEventListener('click', async () => {
          try {
            await navigator.clipboard.writeText(job.dir);
            const was = where.textContent;
            where.textContent = 'copied';
            setTimeout(() => { where.textContent = was; }, 1200);
          } catch {
            // Clipboard needs a secure context; the path is on screen regardless,
            // so select it rather than failing silently.
            const range = document.createRange();
            range.selectNodeContents(where);
            getSelection()?.removeAllRanges();
            getSelection()?.addRange(range);
          }
        });
        card.append(where);
      }
      $studioRenders.append(card);
    }
  }

  async function refreshRenders() {
    try {
      const res = await fetch('/api/renders');
      const { jobs } = await res.json();
      drawRenders(jobs ?? []);
      scheduleRenderPoll(jobs ?? []);
    } catch {
      // Same posture as usage: keep the last known list rather than an error.
    }
  }

  function scheduleRenderPoll(jobs) {
    clearTimeout(renderTimer);
    // Poll while a render runs, wherever the user is — the rail dot is the point
    // of the badge, and it cannot light up if nothing is watching.
    if (jobs.some(j => j.state === 'running')) {
      renderTimer = setTimeout(refreshRenders, RENDER_POLL_MS);
    }
  }

  $studioClear?.addEventListener('click', async () => {
    // Clears the LIST, never the files. Renders live beside the user's photos
    // and deleting those is not this button's business — the index is just a
    // record of where they went.
    try {
      await fetch('/api/renders/clear', { method: 'POST' });
      drawRenders([]);
    } catch {
      /* leave the list as it was */
    }
  });

  // A render started in this session lights the dot without the user opening
  // anything; one from a previous session appears on load.
  refreshRenders();

  /* ---------- Studio settings ---------- */
  /* These do NOT go through the prompt. The browser POSTs them to a file that
     studio/helpers/prefs.py reads, because a /studio-short run reaches the
     helpers by way of the model — and a setting that depends on the model
     remembering it is a setting that silently fails. Explicit flags the model
     passes still win; prefs only fill in what nobody asked for. */

  /* The voice list comes from edge-tts itself — 47 English voices across 14
     locales — not from a hardcoded eight. The old list was US and UK only,
     which quietly told every other English speaker Golaam had nothing for them.

     Nothing is downloaded: edge-tts streams synthesis per request, so the list
     is purely about what a picker can hold. */

  const $studioVoice = document.getElementById('studio-voice');
  const $studioVoicePlay = document.getElementById('studio-voice-play');
  const $studioAspect = document.getElementById('studio-aspect');
  const $studioMaxClip = document.getElementById('studio-maxclip');
  const $studioTransition = document.getElementById('studio-transition');
  const $studioMusicVol = document.getElementById('studio-musicvol');
  const $studioFit = document.getElementById('studio-fit');
  const $studioShadow = document.getElementById('studio-shadow');
  const $studioScale = document.getElementById('studio-scale');
  const $studioCapScale = document.getElementById('studio-capscale');
  const $studioCapPos = document.getElementById('studio-cappos');
  const $studioCapColour = document.getElementById('studio-capcolour');
  const $studioCapBox = document.getElementById('studio-capbox');
  const $studioHint = document.getElementById('studio-hint');

  const DEFAULT_VOICE = 'en-US-AndrewMultilingualNeural';

  /** "en-US-AndrewMultilingualNeural" -> "Andrew". The name is the only part
      anyone reads; the locale is already the group heading. */
  async function fillStudioVoices() {
    if (!$studioVoice) return;
    let data;
    try {
      data = await (await fetch('/api/studio/voices')).json();
    } catch {
      data = null;
    }
    $studioVoice.textContent = '';

    if (!data?.ok || !data.voices?.length) {
      // Offline, or studio not provisioned. One workable option beats an empty
      // select that looks broken — and the default is the one that works.
      const opt = document.createElement('option');
      opt.value = DEFAULT_VOICE;
      opt.textContent = 'Andrew — US, warm (default)';
      $studioVoice.append(opt);
      return;
    }

    // Grouped by locale, and the user's own accent is not buried under 17
    // American voices: US first because it is the default, then the rest
    // alphabetically by the name a person would recognise.
    const groups = new Map();
    for (const v of data.voices) {
      if (!groups.has(v.locale_name)) groups.set(v.locale_name, []);
      groups.get(v.locale_name).push(v);
    }
    const names = [...groups.keys()].sort((a, b) => {
      const us = 'English (United States)';
      if (a === us) return -1;
      if (b === us) return 1;
      return a.localeCompare(b);
    });
    for (const localeName of names) {
      const group = document.createElement('optgroup');
      group.label = localeName;
      for (const v of groups.get(localeName)) {
        const opt = document.createElement('option');
        opt.value = v.name;
        opt.textContent = voiceLabel(v);
        group.append(opt);
      }
      $studioVoice.append(group);
    }
    $studioVoice.value = DEFAULT_VOICE;
  }

  /* Hearing it is the whole point. A name cannot tell you that
     en-GB-SoniaNeural and en-GB-LibbyNeural sound nothing alike, and
     MoneyPrinterTurbo has a Preview button for exactly this reason.

     The sample sentence is fixed, so the server can cache it per voice —
     measured 5.6s the first time a voice is heard, 0.7s after. */
  let voiceAudio = null;

  async function playVoiceSample() {
    const voice = $studioVoice?.value;
    if (!voice || !$studioVoicePlay) return;

    // A second click while one is loading should stop it, not queue another.
    if (voiceAudio) {
      voiceAudio.pause();
      voiceAudio = null;
    }
    $studioVoicePlay.classList.add('is-loading');
    $studioVoicePlay.disabled = true;
    try {
      const url = `/api/studio/voice-sample?voice=${encodeURIComponent(voice)}`
        + `&token=${encodeURIComponent(TOKEN)}`;
      // Fetched rather than assigned straight to src: that way a failure is an
      // error we can report, not a silently dead play button.
      const res = await fetch(url);
      if (!res.ok) throw new Error(String(res.status));
      const blob = await res.blob();
      voiceAudio = new Audio(URL.createObjectURL(blob));
      voiceAudio.addEventListener('ended', () => {
        $studioVoicePlay.classList.remove('is-playing');
      });
      $studioVoicePlay.classList.add('is-playing');
      await voiceAudio.play();
    } catch {
      $studioVoicePlay.title = 'Could not load a sample — is studio set up?';
    } finally {
      $studioVoicePlay.classList.remove('is-loading');
      $studioVoicePlay.disabled = false;
    }
  }

  $studioVoicePlay?.addEventListener('click', playVoiceSample);

  function currentStudioPrefs() {
    const [width, height] = ($studioAspect?.value ?? '1080x1920').split('x').map(Number);
    return {
      voice: $studioVoice?.value,
      width, height,
      max_clip: Number($studioMaxClip?.value ?? 4),
      transition: $studioTransition?.value,
      music_volume: Number($studioMusicVol?.value ?? 0.18),
      fit: $studioFit?.value,
      shadow: $studioShadow?.value,
      scale: Number($studioScale?.value ?? 0.55),
      font_scale: Number($studioCapScale?.value ?? 1),
      caption_position: $studioCapPos?.value,
      caption_colour: $studioCapColour?.value,
      // A checkbox would be one more shape in a row of selects; the two states
      // are named instead, and the server takes a real boolean.
      caption_box: $studioCapBox?.value === '1',
    };
  }

  async function saveStudioPrefs() {
    drawStudioHint();
    try {
      await fetch('/api/studio/prefs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(currentStudioPrefs()),
      });
    } catch {
      /* the selects still work this session; the next change retries */
    }
  }

  async function loadStudioPrefs() {
    // Awaited: the list is fetched, and setting a saved voice before the
    // options exist would silently select nothing.
    await fillStudioVoices();
    try {
      const saved = await (await fetch('/api/studio/prefs')).json();
      if (saved.voice && $studioVoice) {
        if (![...$studioVoice.options].some(o => o.value === saved.voice)) {
          // A voice saved from another locale filter, or one Microsoft has
          // since renamed. Keep it selectable rather than silently swapping
          // the user's choice for the default.
          const opt = document.createElement('option');
          opt.value = saved.voice;
          opt.textContent = `${saved.voice} — saved`;
          $studioVoice.append(opt);
        }
        $studioVoice.value = saved.voice;
      }
      if (saved.width && saved.height && $studioAspect) {
        const combo = `${saved.width}x${saved.height}`;
        if ([...$studioAspect.options].some(o => o.value === combo)) {
          $studioAspect.value = combo;
        }
      }
      const set = ($el, v) => {
        if ($el && v !== undefined && v !== null
            && [...$el.options].some(o => Number(o.value) === Number(v) || o.value === v)) {
          $el.value = String(v);
        }
      };
      set($studioMaxClip, saved.max_clip);
      set($studioTransition, saved.transition);
      set($studioMusicVol, saved.music_volume);
      set($studioFit, saved.fit);
      set($studioShadow, saved.shadow);
      set($studioScale, saved.scale);
      set($studioCapScale, saved.font_scale);
      set($studioCapPos, saved.caption_position);
      set($studioCapColour, saved.caption_colour);
      if ($studioCapBox && typeof saved.caption_box === 'boolean') {
        $studioCapBox.value = saved.caption_box ? '1' : '0';
      }
    } catch {
      /* no file yet — the markup defaults are the right answer */
    }
    drawStudioHint();
  }

  /** Say what these change, and — as with research — that there is no button. */
  function drawStudioHint() {
    if (!$studioHint) return;
    const aspectWord = { '1080x1920': 'portrait 9:16', '1920x1080': 'landscape 16:9',
                         '1080x1080': 'square 1:1' }[$studioAspect?.value] ?? 'portrait 9:16';
    const voice = ($studioVoice?.value ?? '').split('-').slice(2).join('-')
      .replace(/MultilingualNeural|Neural/, '') || 'Andrew';
    const music = Number($studioMusicVol?.value ?? 0.18);
    const capSize = { '0.85': 'small', '1': 'default size', '1.2': 'large',
                      '1.45': 'extra large' }[$studioCapScale?.value] ?? 'default size';
    const capWhere = { bottom: 'bottom', center: 'middle', top: 'top' }[$studioCapPos?.value] ?? 'bottom';
    $studioHint.textContent =
      `Defaults for the next run: ${aspectWord}, ${voice}'s voice, cuts up to `
      + `${$studioMaxClip?.value ?? 4}s`
      + (music === 0 ? ', no music' : `, music at ${Math.round(music * 100)}%`)
      + `. Images: ${$studioFit?.value === 'cover' ? 'crop to fill' : 'pad to fit'}, `
      + `${$studioShadow?.value === 'none' ? 'no shadow' : 'soft shadow'}, product at `
      + `${Math.round(Number($studioScale?.value ?? 0.55) * 100)}% of frame. `
      + `Captions: ${capSize} at the ${capWhere}`
      + ($studioCapBox?.value === '1' ? ', on a filled box. ' : '. ')
      + 'Type a /studio command below to use them — anything the run asks for '
      + 'explicitly still wins.';
  }

  for (const $el of [$studioVoice, $studioAspect, $studioMaxClip, $studioTransition,
                     $studioMusicVol, $studioFit, $studioShadow, $studioScale,
                     $studioCapScale, $studioCapPos, $studioCapColour, $studioCapBox]) {
    $el?.addEventListener('change', saveStudioPrefs);
  }
  loadStudioPrefs();

  return { refreshRenders };
}
